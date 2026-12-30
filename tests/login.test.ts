import { describe, it, expect, vi, afterEach } from 'vitest';
import request from 'supertest';
import bcrypt from 'bcryptjs';

const load = async () => ({
  app: (await import('../src/app')).createApp(),
  User: (await import('../src/models/User')).User,
  UserProfile: (await import('../src/models/UserProfile')).UserProfile,
});

const account = async () => ({
  _id: 'a'.repeat(24),
  username: 'rafi',
  email: 'rafi@example.com',
  role: 'player',
  status: 'active',
  passwordHash: await bcrypt.hash('secret-pass', 4),
  refreshTokenHashes: [] as string[],
  save: vi.fn(async () => undefined),
});

const byName = (User: any, matches: unknown[]) => {
  vi.spyOn(User, 'findOne').mockReturnValue({ select: async () => null } as never);
  const chain: any = { collation: () => chain, limit: () => chain, select: async () => matches };
  vi.spyOn(User, 'find').mockReturnValue(chain);
};

const login = (app: any, password = 'secret-pass') =>
  request(app).post('/api/v1/auth/login').send({ emailOrUsername: ' Rafi ', password });

afterEach(() => vi.restoreAllMocks());

describe('username login (no database)', () => {
  it('accepts a different capital letter when only one player fits', async () => {
    const { app, User, UserProfile } = await load();
    byName(User, [await account()]);
    vi.spyOn(UserProfile, 'findOne').mockResolvedValue(null as never);
    expect((await login(app)).status).toBe(200);
  });

  it('still needs the right password, and refuses when two names fit', async () => {
    const { app, User } = await load();
    byName(User, [await account()]);
    expect((await login(app, 'wrong')).status).toBe(401);
    byName(User, [await account(), await account()]);
    expect((await login(app)).status).toBe(401);
  });
});
