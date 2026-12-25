import { Router, Response, NextFunction } from 'express';
import crypto from 'crypto';
import { z } from 'zod';
import { authenticate, AuthenticatedRequest } from '../../middleware/auth';
import { requireModerator } from '../../middleware/rbac';
import { validateBody } from '../../middleware/validate';
import { SupportTicket } from '../../models/SupportTicket';
import { ForbiddenError, NotFoundError } from '../../utils/errors';

const router = Router();

router.get('/my', authenticate, async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  try {
    const tickets = await SupportTicket.find({ userId: req.user!.id }).sort({
      updatedAt: -1,
    });
    res.json({ success: true, data: tickets });
  } catch (err) {
    next(err);
  }
});

router.post(
  '/',
  authenticate,
  validateBody(
    z.object({
      category: z.enum([
        'registration',
        'payment',
        'result_dispute',
        'account',
        'technical',
        'other',
      ]),
      subject: z.string().min(4).max(160),
      message: z.string().min(5),
      priority: z.enum(['low', 'medium', 'high']).default('medium'),
      matchId: z.string().optional(),
      tournamentId: z.string().optional(),
    })
  ),
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const ticket = await SupportTicket.create({
        ticketCode: 'TKT-' + crypto.randomBytes(3).toString('hex').toUpperCase(),
        userId: req.user!.id,
        category: req.body.category,
        subject: req.body.subject,
        priority: req.body.priority,
        matchId: req.body.matchId,
        tournamentId: req.body.tournamentId,
        messages: [
          {
            senderId: req.user!.id,
            senderRole: 'player',
            message: req.body.message,
          },
        ],
      });
      res.status(201).json({ success: true, data: ticket });
    } catch (err) {
      next(err);
    }
  }
);

router.post(
  '/:id/reply',
  authenticate,
  validateBody(z.object({ message: z.string().min(1) })),
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const ticket = await SupportTicket.findById(req.params.id);
      if (!ticket) throw new NotFoundError('Ticket not found');

      const isStaff = ['moderator', 'finance_admin', 'tournament_manager', 'super_admin'].includes(
        req.user!.role
      );
      if (!isStaff && ticket.userId.toString() !== req.user!.id) {
        throw new ForbiddenError('Not authorized to reply to this ticket');
      }

      ticket.messages.push({
        senderId: req.user!.id as unknown as typeof ticket.userId,
        senderRole: isStaff ? 'staff' : 'player',
        message: req.body.message,
        createdAt: new Date(),
      });
      if (isStaff && ticket.status === 'open') {
        ticket.status = 'in_review';
      }
      await ticket.save();
      res.json({ success: true, data: ticket });
    } catch (err) {
      next(err);
    }
  }
);

router.patch(
  '/:id/status',
  authenticate,
  requireModerator,
  validateBody(z.object({ status: z.enum(['open', 'in_review', 'resolved', 'closed']) })),
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const ticket = await SupportTicket.findByIdAndUpdate(
        req.params.id,
        { $set: { status: req.body.status } },
        { new: true }
      );
      if (!ticket) throw new NotFoundError('Ticket not found');
      res.json({ success: true, data: ticket });
    } catch (err) {
      next(err);
    }
  }
);

export default router;
