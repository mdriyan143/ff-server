import { describe, it, expect, vi, afterEach } from 'vitest';
import request from 'supertest';
import bcrypt from 'bcryptjs';
import { OAuth2Client } from 'google-auth-library';

process.env.GOOGLE_CLIENT_ID = 'test-client.apps.googleusercontent.com';

const load = async () => ({
  app: (await import('../src/app')).createApp(),
  User: (await import('../src/models/User')).User,
  UserProfile: (await import('../src/models/UserProfile')).UserProfile,
});

const googleSays = (payload: object) =>
  vi.spyOn(OAuth2Client.prototype, 'verifyIdToken').mockResolvedValue({ getPayload: () => payload } as never);
const identity = { sub: 'g-1', email: 'Rafi@gmail.com', email_verified: true, name: 'Rafi' };
const credential = 'x'.repeat(40);

/** findOne(...).select(...) returning each result in turn */
const lookups = (User: any, ...results: unknown[]) => {
  const spy = vi.spyOn(User, 'findOne');
  for (const r of results) spy.mockReturnValueOnce({ select: async () => r } as never);
  return spy;
};

const account = async (extra: object = {}) => ({
  _id: 'a'.repeat(24),
  username: 'rafi',
  email: 'rafi@gmail.com',
  role: 'player',
  status: 'active',
  passwordHash: await bcrypt.hash('secret-pass', 4),
  googleId: undefined as string | undefined,
  refreshTokenHashes: [] as string[],
  save: vi.fn(async () => undefined),
  ...extra,
});

const post = (app: any, body: object = {}) => request(app).post('/api/v1/auth/google').send({ credential, ...body });

afterEach(() => vi.restoreAllMocks());

describe('Google sign-in (no database)', () => {
  it('tells the website which client id to use', async () => {
    const { app } = await load();
    const res = await request(app).get('/api/v1/auth/config');
    expect(res.body.data.googleClientId).toBe(process.env.GOOGLE_CLIENT_ID);
  });

  it('rejects a token Google does not accept, without touching users', async () => {
    const { app, User } = await load();
    const find = vi.spyOn(User, 'findOne');
    vi.spyOn(OAuth2Client.prototype, 'verifyIdToken').mockRejectedValue(new Error('Wrong recipient') as never);
    expect((await post(app)).status).toBe(401);
    expect(find).not.toHaveBeenCalled();
  });

  it('checks the token against our own client id and needs a verified email', async () => {
    const { app, User } = await load();
    const verify = googleSays({ ...identity, email_verified: false });
    const find = vi.spyOn(User, 'findOne');
    expect((await post(app)).status).toBe(401);
    expect(verify).toHaveBeenCalledWith({ idToken: credential, audience: process.env.GOOGLE_CLIENT_ID });
    expect(find).not.toHaveBeenCalled();
  });

  it('never signs in staff accounts', async () => {
    const { app, User } = await load();
    googleSays(identity);
    lookups(User, await account({ role: 'super_admin', googleId: 'g-1' }));
    const res = await post(app);
    expect(res.status).toBe(403);
    expect(res.body.data).toBeUndefined();
  });

  it('blocks banned players', async () => {
    const { app, User } = await load();
    googleSays(identity);
    lookups(User, await account({ status: 'banned', googleId: 'g-1' }));
    expect((await post(app)).status).toBe(403);
  });

  const other = { ...identity, email: 'rafi@example.com' };

  it('asks for the password when Google does not run the mailbox', async () => {
    const { app, User } = await load();
    googleSays(other);
    const user = await account({ email: 'rafi@example.com' });
    lookups(User, null, user);
    expect((await post(app)).body.error.code).toBe('PASSWORD_REQUIRED');
    lookups(User, null, user);
    expect((await post(app, { password: 'guess' })).status).toBe(401);
    expect(user.save).not.toHaveBeenCalled();
    expect(user.googleId).toBeUndefined();
  });

  it('connects such an account with the right password and keeps that password', async () => {
    const { app, User, UserProfile } = await load();
    googleSays(other);
    const user = await account({ email: 'rafi@example.com' });
    lookups(User, null, user);
    vi.spyOn(UserProfile, 'findOne').mockResolvedValue(null as never);
    const res = await post(app, { password: 'secret-pass' });
    expect(res.body.data.passwordCleared).toBe(false);
    expect(await bcrypt.compare('secret-pass', user.passwordHash)).toBe(true);
    expect(user.googleId).toBe('g-1');
  });

  it('lets a Gmail owner in without a password, and locks out the old one', async () => {
    const { app, User, UserProfile } = await load();
    googleSays(identity);
    const user = await account({ refreshTokenHashes: ['someone-elses-session'] });
    const find = lookups(User, null, user);
    vi.spyOn(UserProfile, 'findOne').mockResolvedValue(null as never);
    const res = await post(app);
    expect(res.status).toBe(200);
    expect(res.body.data.passwordCleared).toBe(true);
    expect(await bcrypt.compare('secret-pass', user.passwordHash)).toBe(false);
    expect(user.refreshTokenHashes).toHaveLength(1);
    expect(user.refreshTokenHashes).not.toContain('someone-elses-session');
    expect(find.mock.calls[1][0]).toEqual({ email: 'rafi@gmail.com' });
  }, 20000);

  it('asks a new player for game details before creating anything', async () => {
    const { app, User } = await load();
    googleSays(identity);
    lookups(User, null, null);
    const create = vi.spyOn(User, 'create');
    const res = await post(app);
    expect(res.body.data).toEqual({ needsProfile: true, email: 'rafi@gmail.com' });
    expect(create).not.toHaveBeenCalled();
  });
});

describe('session errors (no database)', () => {
  it('does not report a database failure as a bad token', async () => {
    const { app, User } = await load();
    const { signRefreshToken, signAccessToken } = await import('../src/utils/jwt');
    const id = 'a'.repeat(24);
    vi.spyOn(User, 'findById').mockReturnValue({
      select: async () => {
        throw new Error('database down');
      },
    } as never);
    const refresh = await request(app).post('/api/v1/auth/refresh').send({ refreshToken: signRefreshToken(id).token });
    expect(refresh.status).toBe(500);
    const token = signAccessToken({ sub: id, role: 'player', username: 'x' });
    const me = await request(app).get('/api/v1/auth/me').set('Authorization', `Bearer ${token}`);
    expect(me.status).toBe(500);
  });

  it('still answers 401 for a bad token', async () => {
    const { app } = await load();
    expect((await request(app).post('/api/v1/auth/refresh').send({ refreshToken: 'junk' })).status).toBe(401);
    expect((await request(app).get('/api/v1/auth/me').set('Authorization', 'Bearer junk')).status).toBe(401);
  });
});
