import { Router, Request, Response, NextFunction } from 'express';
import bcrypt from 'bcryptjs';
import crypto from 'crypto';
import { z } from 'zod';
import { IUser, User } from '../../models/User';
import { UserProfile } from '../../models/UserProfile';
import { validateBody } from '../../middleware/validate';
import { authenticate, AuthenticatedRequest } from '../../middleware/auth';
import { authRateLimiter, loginRateLimiter } from '../../middleware/rateLimiter';
import { env } from '../../config/env';
import { verifyGoogleCredential } from '../../services/googleAuthService';
import { createPlayer } from '../../services/playerService';
import { emailEnabled } from '../../services/emailService';
import { requestPasswordReset, resetPassword } from '../../services/passwordResetService';
import {
  hashToken,
  isTokenError,
  signAccessToken,
  signRefreshToken,
  verifyRefreshToken,
} from '../../utils/jwt';
import { AppError, ConflictError, UnauthorizedError } from '../../utils/errors';

const router = Router();

/** MongoDB comparison that ignores upper and lower case. */
const ANY_CASE = { locale: 'en', strength: 2 };

/** Issues a new token pair and keeps the five most recent sessions. */
async function sendSession(res: Response, user: IUser, profile: unknown, status = 200, extra: object = {}) {
  const accessToken = signAccessToken({
    sub: user._id.toString(),
    role: user.role,
    username: user.username,
  });
  const { token: refreshToken } = signRefreshToken(user._id.toString());

  user.refreshTokenHashes = [...(user.refreshTokenHashes || []).slice(-4), hashToken(refreshToken)];
  user.lastLoginAt = new Date();
  await user.save();

  res.status(status).json({
    success: true,
    data: {
      accessToken,
      refreshToken,
      ...extra,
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
}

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
      // "Rafi" and "rafi" must not be two different players
      if (existingUser || (await User.exists({ username: body.username }).collation(ANY_CASE))) {
        throw new ConflictError('Email or username is already registered');
      }

      const passwordHash = await bcrypt.hash(body.password, 12);
      const { user, profile } = await createPlayer({ ...body, passwordHash });

      await sendSession(res, user, profile, 201);
    } catch (err) {
      next(err);
    }
  }
);

router.post(
  '/login',
  loginRateLimiter,
  validateBody(loginSchema),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { emailOrUsername, password } = req.body as z.infer<typeof loginSchema>;
      const identifier = emailOrUsername.trim();
      const secrets = '+passwordHash +refreshTokenHashes';
      let user = await User.findOne({
        $or: [{ email: identifier.toLowerCase() }, { username: identifier }],
      }).select(secrets);
      if (!user) {
        // Phone keyboards capitalise the first letter. Only when exactly one name fits
        const matches = await User.find({ username: identifier }).collation(ANY_CASE).limit(2).select(secrets);
        if (matches.length === 1) user = matches[0];
      }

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

      await sendSession(res, user, await UserProfile.findOne({ userId: user._id }));
    } catch (err) {
      next(err);
    }
  }
);

// The website asks which sign-in options to show
router.get('/config', (_req: Request, res: Response) => {
  res.json({
    success: true,
    data: { googleClientId: env.GOOGLE_CLIENT_ID || null, passwordReset: emailEnabled() },
  });
});

router.post(
  '/forgot-password',
  authRateLimiter,
  validateBody(z.object({ email: z.string().trim().email().max(254) })),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      if (!emailEnabled()) {
        throw new AppError('Password reset by email is not set up', 503, 'EMAIL_DISABLED');
      }
      // The same answer whether or not the address has an account
      try {
        await requestPasswordReset(req.body.email);
      } catch (err) {
        console.error('Password reset email failed:', err);
      }
      res.json({ success: true, data: { sent: true } });
    } catch (err) {
      next(err);
    }
  }
);

router.post(
  '/reset-password',
  authRateLimiter,
  validateBody(z.object({ token: z.string().regex(/^[a-f0-9]{64}$/), password: z.string().min(8).max(100) })),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      await resetPassword(req.body.token, req.body.password);
      res.json({ success: true, data: { reset: true } });
    } catch (err) {
      next(err);
    }
  }
);

const googleSchema = z.object({
  credential: z.string().min(20).max(4096),
  // Only asked when Google does not run the mailbox (not Gmail or Workspace)
  password: z.string().min(1).max(100).optional(),
  // Needed once, to create a new player
  inGameName: z.string().trim().min(2).max(40).optional(),
  freeFireUid: z.string().regex(/^[0-9]{6,15}$/, 'Free Fire UID must be 6-15 digits').optional(),
  referralCode: z.string().max(30).optional(),
});

// Random and never shown: such an account signs in with Google until a password is reset
const randomPasswordHash = () => bcrypt.hash(crypto.randomBytes(48).toString('hex'), 12);

async function freeUsername(email: string): Promise<string> {
  const base = email.split('@')[0].replace(/[^a-zA-Z0-9_]/g, '').slice(0, 20);
  const name = base.length >= 3 ? base : 'player';
  if (name === base && !(await User.exists({ username: name }))) return name;
  return `${name}_${crypto.randomBytes(3).toString('hex')}`;
}

router.post(
  '/google',
  loginRateLimiter,
  validateBody(googleSchema),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const body = req.body as z.infer<typeof googleSchema>;
      const google = await verifyGoogleCredential(body.credential);

      const fields = '+googleId +passwordHash +refreshTokenHashes';
      const user = ((await User.findOne({ googleId: google.googleId }).select(fields)) ??
        (await User.findOne({ email: google.email }).select(fields))) as IUser | null;

      if (user) {
        // Staff accounts control money and matches: password sign-in only
        if (user.role !== 'player') {
          throw new AppError('Staff accounts must sign in with a password', 403, 'GOOGLE_NOT_ALLOWED');
        }
        if (user.status !== 'active') {
          throw new AppError(`Account is ${user.status}`, 403, 'ACCOUNT_RESTRICTED');
        }
        let passwordCleared = false;
        if (user.googleId !== google.googleId) {
          if (user.googleId) {
            throw new ConflictError('This email is connected to a different Google account');
          }
          if (google.ownsEmail) {
            // Registration never verified this email, so someone else may have set the
            // password. The mailbox owner takes over: old password and sessions stop working
            user.passwordHash = await randomPasswordHash();
            user.refreshTokenHashes = [];
            user.resetTokenHash = undefined;
            user.resetTokenExpires = undefined;
            passwordCleared = true;
          } else {
            if (!body.password) {
              throw new AppError(
                'This email already has an account. Enter its password to connect Google.',
                409,
                'PASSWORD_REQUIRED'
              );
            }
            if (!(await bcrypt.compare(body.password, user.passwordHash))) {
              throw new UnauthorizedError('Wrong password');
            }
          }
          user.googleId = google.googleId;
        }
        const profile = await UserProfile.findOne({ userId: user._id });
        return await sendSession(res, user, profile, 200, { passwordCleared });
      }

      if (!body.inGameName || !body.freeFireUid) {
        return res.json({ success: true, data: { needsProfile: true, email: google.email } });
      }

      const created = await createPlayer({
        username: await freeUsername(google.email),
        email: google.email,
        passwordHash: await randomPasswordHash(),
        googleId: google.googleId,
        inGameName: body.inGameName,
        freeFireUid: body.freeFireUid,
        referralCode: body.referralCode,
      });
      await sendSession(res, created.user, created.profile, 201);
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
    // Only a bad token ends the session; a server problem can be retried
    next(isTokenError(err) ? new UnauthorizedError('Invalid or expired refresh token') : err);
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
