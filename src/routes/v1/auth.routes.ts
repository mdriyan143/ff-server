import { Router, Request, Response, NextFunction } from 'express';
import bcrypt from 'bcryptjs';
import crypto from 'crypto';
import { z } from 'zod';
import { User } from '../../models/User';
import { UserProfile } from '../../models/UserProfile';
import { validateBody } from '../../middleware/validate';
import { authenticate, AuthenticatedRequest } from '../../middleware/auth';
import { authRateLimiter } from '../../middleware/rateLimiter';
import {
  hashToken,
  signAccessToken,
  signRefreshToken,
  verifyRefreshToken,
} from '../../utils/jwt';
import { AppError, ConflictError, UnauthorizedError } from '../../utils/errors';
import { ensureWallet, creditWallet } from '../../services/walletService';
import { runInTransaction } from '../../utils/transactions';

const router = Router();

const registerSchema = z.object({
  username: z.string().min(3).max(30).regex(/^[a-zA-Z0-9_]+$/),
  email: z.string().email(),
  password: z.string().min(8).max(100),
  inGameName: z.string().min(2).max(40),
  freeFireUid: z.string().regex(/^[0-9]{6,15}$/, 'Free Fire UID must be 6-15 digits'),
  phone: z.string().optional(),
  referralCode: z.string().optional(),
});

const loginSchema = z.object({
  emailOrUsername: z.string().min(2),
  password: z.string().min(1),
});

router.post(
  '/register',
  authRateLimiter,
  validateBody(registerSchema),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const body = req.body as z.infer<typeof registerSchema>;
      const existingUser = await User.findOne({
        $or: [{ email: body.email.toLowerCase() }, { username: body.username }],
      });
      if (existingUser) {
        throw new ConflictError('Email or username is already registered');
      }

      const existingUid = await UserProfile.findOne({ freeFireUid: body.freeFireUid });
      if (existingUid) {
        throw new ConflictError('This Free Fire UID is already linked to an account');
      }

      let referredByUserId: string | undefined;
      if (body.referralCode) {
        const referrer = await User.findOne({
          referralCode: body.referralCode.toUpperCase(),
        });
        if (referrer) {
          referredByUserId = referrer._id.toString();
        }
      }

      const passwordHash = await bcrypt.hash(body.password, 12);
      const myReferralCode =
        body.username.slice(0, 4).toUpperCase() +
        crypto.randomBytes(2).toString('hex').toUpperCase();

      const { user, profile } = await runInTransaction(async (session) => {
        const [createdUser] = await User.create(
          [
            {
              username: body.username,
              email: body.email.toLowerCase(),
              passwordHash,
              role: 'player',
              status: 'active',
              referralCode: myReferralCode,
              referredBy: referredByUserId,
            },
          ],
          { session: session ?? undefined }
        );

        const [createdProfile] = await UserProfile.create(
          [
            {
              userId: createdUser._id,
              inGameName: body.inGameName,
              freeFireUid: body.freeFireUid,
              phone: body.phone,
              region: 'BD',
            },
          ],
          { session: session ?? undefined }
        );

        await ensureWallet(createdUser._id.toString(), session);

        if (referredByUserId) {
          await creditWallet({
            userId: referredByUserId,
            amount: 10,
            type: 'referral_bonus',
            idempotencyKey: `referral:${createdUser._id.toString()}`,
            description: `Referral bonus for inviting ${createdUser.username}`,
            referenceType: 'User',
            referenceId: createdUser._id.toString(),
            session,
          });
        }

        return { user: createdUser, profile: createdProfile };
      });

      const accessToken = signAccessToken({
        sub: user._id.toString(),
        role: user.role,
        username: user.username,
      });
      const { token: refreshToken } = signRefreshToken(user._id.toString());
      user.refreshTokenHashes = [hashToken(refreshToken)];
      user.lastLoginAt = new Date();
      await user.save();

      res.status(201).json({
        success: true,
        data: {
          accessToken,
          refreshToken,
          user: {
            id: user._id,
            username: user.username,
            email: user.email,
            role: user.role,
            referralCode: user.referralCode,
            profile,
          },
        },
      });
    } catch (err) {
      next(err);
    }
  }
);

router.post(
  '/login',
  authRateLimiter,
  validateBody(loginSchema),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { emailOrUsername, password } = req.body as z.infer<typeof loginSchema>;
      const user = await User.findOne({
        $or: [
          { email: emailOrUsername.toLowerCase() },
          { username: emailOrUsername },
        ],
      }).select('+passwordHash +refreshTokenHashes');

      if (!user) {
        throw new UnauthorizedError('Invalid credentials');
      }
      const valid = await bcrypt.compare(password, user.passwordHash);
      if (!valid) {
        throw new UnauthorizedError('Invalid credentials');
      }
      if (user.status !== 'active') {
        throw new AppError(`Account is ${user.status}`, 403, 'ACCOUNT_RESTRICTED');
      }

      const accessToken = signAccessToken({
        sub: user._id.toString(),
        role: user.role,
        username: user.username,
      });
      const { token: refreshToken } = signRefreshToken(user._id.toString());

      user.refreshTokenHashes = [
        ...(user.refreshTokenHashes || []).slice(-4),
        hashToken(refreshToken),
      ];
      user.lastLoginAt = new Date();
      await user.save();

      const profile = await UserProfile.findOne({ userId: user._id });

      res.json({
        success: true,
        data: {
          accessToken,
          refreshToken,
          user: {
            id: user._id,
            username: user.username,
            email: user.email,
            role: user.role,
            referralCode: user.referralCode,
            profile,
          },
        },
      });
    } catch (err) {
      next(err);
    }
  }
);

router.post('/refresh', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const refreshToken = req.body?.refreshToken as string | undefined;
    if (!refreshToken) {
      throw new UnauthorizedError('Refresh token required');
    }

    const payload = verifyRefreshToken(refreshToken);
    const tokenHash = hashToken(refreshToken);
    const user = await User.findById(payload.sub).select('+refreshTokenHashes');

    if (!user || !user.refreshTokenHashes.includes(tokenHash)) {
      throw new UnauthorizedError('Invalid refresh token');
    }
    if (user.status !== 'active') {
      throw new UnauthorizedError('Account is not active');
    }

    const newAccessToken = signAccessToken({
      sub: user._id.toString(),
      role: user.role,
      username: user.username,
    });
    const { token: newRefreshToken } = signRefreshToken(user._id.toString());

    // Atomic swap, so one refresh token can only be used once
    const rotated = await User.updateOne(
      { _id: user._id, refreshTokenHashes: tokenHash },
      { $set: { 'refreshTokenHashes.$': hashToken(newRefreshToken) } }
    );
    if (rotated.modifiedCount !== 1) {
      throw new UnauthorizedError('Invalid refresh token');
    }

    res.json({
      success: true,
      data: {
        accessToken: newAccessToken,
        refreshToken: newRefreshToken,
      },
    });
  } catch (err) {
    next(new UnauthorizedError('Invalid or expired refresh token'));
  }
});

// Holding the refresh token is enough to revoke it, even after the access token expired
router.post('/logout', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const refreshToken = req.body?.refreshToken;
    if (typeof refreshToken === 'string' && refreshToken) {
      const tokenHash = hashToken(refreshToken);
      await User.updateOne(
        { refreshTokenHashes: tokenHash },
        { $pull: { refreshTokenHashes: tokenHash } }
      );
    }
    res.json({ success: true, message: 'Logged out successfully' });
  } catch (err) {
    next(err);
  }
});

router.get('/me', authenticate, async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  try {
    const user = await User.findById(req.user!.id);
    const profile = await UserProfile.findOne({ userId: req.user!.id });
    res.json({
      success: true,
      data: { user, profile },
    });
  } catch (err) {
    next(err);
  }
});

export default router;
