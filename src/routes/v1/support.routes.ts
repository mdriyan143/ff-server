import { Router, Response, NextFunction } from 'express';
import crypto from 'crypto';
import { z } from 'zod';
import { authenticate, AuthenticatedRequest } from '../../middleware/auth';
import { requireModerator } from '../../middleware/rbac';
import { validateBody } from '../../middleware/validate';
import { SupportTicket, ISupportTicket } from '../../models/SupportTicket';
import { User } from '../../models/User';
import { recordAdminAction } from '../../services/auditService';
import { createNotification } from '../../services/notificationService';
import { ForbiddenError, NotFoundError } from '../../utils/errors';

const router = Router();

/*
 * Chat view: everything a player and the staff wrote to each other, oldest first.
 * Messages are still stored in tickets, so older tickets show up in the same chat.
 */
const chatBody = z.object({ message: z.string().trim().min(1).max(1000) });

const toChat = (tickets: ISupportTicket[]) =>
  tickets
    .flatMap((t) => t.messages)
    .map((m) => ({ senderRole: m.senderRole, message: m.message, createdAt: m.createdAt }))
    .sort((a, b) => +new Date(a.createdAt) - +new Date(b.createdAt))
    .slice(-200);

async function addToChat(userId: string, senderId: string, senderRole: 'player' | 'staff', message: string) {
  const entry = { senderId, senderRole, message, createdAt: new Date() };
  const updated = await SupportTicket.findOneAndUpdate(
    { userId, status: { $ne: 'closed' } },
    { $push: { messages: entry }, $set: { status: senderRole === 'player' ? 'open' : 'in_review' } },
    { sort: { updatedAt: -1 } }
  );
  if (updated) return;
  await SupportTicket.create({
    ticketCode: 'TKT-' + crypto.randomBytes(4).toString('hex').toUpperCase(),
    userId,
    category: 'other',
    subject: 'Support chat',
    status: senderRole === 'player' ? 'open' : 'in_review',
    messages: [entry],
  });
}

const chatOf = async (userId: string) => toChat(await SupportTicket.find({ userId }));

router.get('/chat', authenticate, async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  try {
    res.json({ success: true, data: await chatOf(req.user!.id) });
  } catch (err) {
    next(err);
  }
});

router.post(
  '/chat',
  authenticate,
  validateBody(chatBody),
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      await addToChat(req.user!.id, req.user!.id, 'player', req.body.message);
      res.status(201).json({ success: true, data: await chatOf(req.user!.id) });
    } catch (err) {
      next(err);
    }
  }
);

router.get('/inbox', authenticate, requireModerator, async (_req, res: Response, next: NextFunction) => {
  try {
    const rows = await SupportTicket.aggregate([
      { $unwind: '$messages' },
      { $sort: { 'messages.createdAt': 1 } },
      { $group: { _id: '$userId', last: { $last: '$messages' } } },
      { $sort: { 'last.createdAt': -1 } },
      { $limit: 100 },
    ]);
    const users = await User.find({ _id: { $in: rows.map((r) => r._id) } }).select('username email');
    const byId = new Map(users.map((u) => [u._id.toString(), u]));
    res.json({
      success: true,
      data: rows.map((r) => ({
        userId: r._id,
        username: byId.get(String(r._id))?.username ?? 'Deleted user',
        email: byId.get(String(r._id))?.email ?? '',
        lastMessage: r.last.message,
        lastAt: r.last.createdAt,
        needsReply: r.last.senderRole === 'player',
      })),
    });
  } catch (err) {
    next(err);
  }
});

const userParam = (req: AuthenticatedRequest) => {
  const id = String(req.params.userId);
  if (!/^[a-f0-9]{24}$/i.test(id)) throw new NotFoundError('Conversation not found');
  return id;
};

router.get(
  '/inbox/:userId',
  authenticate,
  requireModerator,
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      res.json({ success: true, data: await chatOf(userParam(req)) });
    } catch (err) {
      next(err);
    }
  }
);

router.post(
  '/inbox/:userId',
  authenticate,
  requireModerator,
  validateBody(chatBody),
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const userId = userParam(req);
      if (!(await User.exists({ _id: userId }))) throw new NotFoundError('User not found');
      await addToChat(userId, req.user!.id, 'staff', req.body.message);
      await createNotification({
        userId,
        type: 'support',
        title: 'Support replied',
        message: req.body.message.slice(0, 120),
        link: '/support',
      });
      res.status(201).json({ success: true, data: await chatOf(userId) });
    } catch (err) {
      next(err);
    }
  }
);

router.delete(
  '/inbox/:userId',
  authenticate,
  requireModerator,
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const userId = userParam(req);
      const { deletedCount } = await SupportTicket.deleteMany({ userId });
      await recordAdminAction({
        actorId: req.user!.id,
        actorRole: req.user!.role,
        action: 'DELETE_SUPPORT_HISTORY',
        entityType: 'User',
        entityId: userId,
      });
      res.json({ success: true, data: { deletedCount } });
    } catch (err) {
      next(err);
    }
  }
);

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
