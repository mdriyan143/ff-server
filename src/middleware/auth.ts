import { NextFunction, Request, Response } from 'express';
import { isTokenError, verifyAccessToken } from '../utils/jwt';
import { UnauthorizedError } from '../utils/errors';
import { User, UserRole } from '../models/User';

export interface AuthenticatedRequest extends Request {
  user?: {
    id: string;
    role: UserRole;
    username: string;
  };
}

export async function authenticate(
  req: AuthenticatedRequest,
  _res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const authHeader = req.headers.authorization;
    const token =
      authHeader && authHeader.startsWith('Bearer ')
        ? authHeader.slice(7)
        : (req.cookies?.accessToken as string | undefined);

    if (!token) {
      throw new UnauthorizedError('Access token missing');
    }

    const payload = verifyAccessToken(token);
    const user = await User.findById(payload.sub).select('role status username');
    if (!user) {
      throw new UnauthorizedError('User no longer exists');
    }
    if (user.status !== 'active') {
      throw new UnauthorizedError(`Account is ${user.status}`);
    }

    req.user = {
      id: user._id.toString(),
      role: user.role,
      username: user.username,
    };
    next();
  } catch (err) {
    // A database failure must not look like a bad token, or the app logs the player out
    next(isTokenError(err) ? new UnauthorizedError('Invalid or expired access token') : err);
  }
}

export async function optionalAuthenticate(
  req: AuthenticatedRequest,
  _res: Response,
  next: NextFunction
): Promise<void> {
  const authHeader = req.headers.authorization;
  const token =
    authHeader && authHeader.startsWith('Bearer ')
      ? authHeader.slice(7)
      : (req.cookies?.accessToken as string | undefined);

  if (!token) {
    return next();
  }

  try {
    const payload = verifyAccessToken(token);
    const user = await User.findById(payload.sub).select('role status username');
    if (user && user.status === 'active') {
      req.user = {
        id: user._id.toString(),
        role: user.role,
        username: user.username,
      };
    }
  } catch {
    // Ignore invalid optional token
  }
  next();
}
