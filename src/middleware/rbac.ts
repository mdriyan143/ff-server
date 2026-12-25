import { NextFunction, Response } from 'express';
import { UserRole } from '../models/User';
import { ForbiddenError, UnauthorizedError } from '../utils/errors';
import { AuthenticatedRequest } from './auth';

export const ADMIN_ROLES: UserRole[] = [
  'moderator',
  'finance_admin',
  'tournament_manager',
  'super_admin',
];

export function requireRoles(...allowedRoles: UserRole[]) {
  return (req: AuthenticatedRequest, _res: Response, next: NextFunction): void => {
    if (!req.user) {
      return next(new UnauthorizedError('Authentication required'));
    }
    if (!allowedRoles.includes(req.user.role)) {
      return next(
        new ForbiddenError(
          `Role '${req.user.role}' is not authorized for this action`
        )
      );
    }
    next();
  };
}

export const requirePlayer = requireRoles(
  'player',
  'moderator',
  'finance_admin',
  'tournament_manager',
  'super_admin'
);
export const requireModerator = requireRoles(
  'moderator',
  'tournament_manager',
  'super_admin'
);
export const requireTournamentManager = requireRoles(
  'tournament_manager',
  'super_admin'
);
export const requireFinanceAdmin = requireRoles('finance_admin', 'super_admin');
export const requireSuperAdmin = requireRoles('super_admin');
export const requireAnyAdmin = requireRoles(...ADMIN_ROLES);
