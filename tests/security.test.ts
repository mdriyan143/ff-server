import { describe, it, expect, vi, afterEach } from 'vitest';
import request from 'supertest';

process.env.PAYMENT_CALLBACK_SECRET = 'smoke-callback-secret-123456';

const load = async () => ({
  app: (await import('../src/app')).createApp(),
  Payment: (await import('../src/models/Payment')).Payment,
  UserProfile: (await import('../src/models/UserProfile')).UserProfile,
  Tournament: (await import('../src/models/Tournament')).Tournament,
});

afterEach(() => vi.restoreAllMocks());

describe('security checks (no database)', () => {
  it('rejects the payment callback without the secret, before touching data', async () => {
    const { app, Payment } = await load();
    const find = vi.spyOn(Payment, 'findById');
    const body = { paymentId: 'a'.repeat(24), gatewayTransactionId: 'TRX12345', status: 'VALID' };
    expect((await request(app).post('/api/v1/payments/verify-callback').send(body)).status).toBe(401);
    const wrong = await request(app).post('/api/v1/payments/verify-callback').set('x-callback-secret', 'nope').send(body);
    expect(wrong.status).toBe(401);
    expect(find).not.toHaveBeenCalled();
  });

  it('public player lists select no phone or full name', async () => {
    const { app, UserProfile } = await load();
    for (const url of ['/api/v1/users/top-players', '/api/v1/leaderboards/players']) {
      const chain: any = { select: vi.fn(() => chain), populate: () => chain, sort: () => chain, limit: async () => [] };
      vi.spyOn(UserProfile, 'find').mockReturnValue(chain);
      expect((await request(app).get(url)).status).toBe(200);
      expect(chain.select.mock.calls[0][0]).not.toMatch(/phone|fullName/);
    }
  });

  it('ignores query operators and hides drafts from the public', async () => {
    const { app, Tournament } = await load();
    const chain: any = { populate: () => chain, sort: () => chain, skip: () => chain, limit: async () => [] };
    const find = vi.spyOn(Tournament, 'find').mockReturnValue(chain);
    vi.spyOn(Tournament, 'countDocuments').mockResolvedValue(0 as never);
    await request(app).get('/api/v1/tournaments?status=draft&includeAll=true&search[$ne]=x&search=(a%2B)%2B');
    const filter = find.mock.calls[0][0] as any;
    expect(filter.status).toEqual({ $nin: ['draft', 'archived'] });
    expect(filter.title.$regex).toBe('\\(a\\+\\)\\+');
  });

  it('refuses to start in production without private JWT secrets', async () => {
    for (const secret of [undefined, 'dev-access-secret-ff-tour-bd-2026-change-in-prod']) {
      vi.resetModules();
      vi.stubEnv('NODE_ENV', 'production');
      vi.stubEnv('JWT_ACCESS_SECRET', secret as string);
      await expect(import('../src/config/env')).rejects.toThrow(/JWT_ACCESS_SECRET/);
    }
    vi.unstubAllEnvs();
  });
});
