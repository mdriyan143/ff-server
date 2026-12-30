import { describe, it, expect, vi, afterEach } from 'vitest';
import request from 'supertest';
import bcrypt from 'bcryptjs';
import nodemailer from 'nodemailer';

process.env.SMTP_HOST = 'smtp.example.com';
process.env.SMTP_USER = 'mailer@example.com';
process.env.SMTP_PASS = 'app-password';

const load = async () => ({
  app: (await import('../src/app')).createApp(),
  User: (await import('../src/models/User')).User,
  hashToken: (await import('../src/utils/jwt')).hashToken,
});

const mail = () => {
  const sendMail = vi.fn(async (_message: { to: string; text: string }) => ({}));
  vi.spyOn(nodemailer, 'createTransport').mockReturnValue({ sendMail } as never);
  return sendMail;
};

afterEach(() => vi.restoreAllMocks());

describe('forgot password (no database)', () => {
  it('emails a link and stores only the hash of its token', async () => {
    const { app, User, hashToken } = await load();
    const send = mail();
    const update = vi.spyOn(User, 'findOneAndUpdate').mockResolvedValue({ email: 'a@b.com', username: 'a' } as never);
    const res = await request(app).post('/api/v1/auth/forgot-password').send({ email: 'A@B.com' });
    expect(res.status).toBe(200);
    const token = send.mock.calls[0][0].text.match(/reset-password#token=([a-f0-9]{64})/)![1];
    const [filter, change] = update.mock.calls[0] as any;
    expect(filter).toMatchObject({ email: 'a@b.com', role: 'player', status: 'active' });
    expect(change.$set.resetTokenHash).toBe(hashToken(token));
    expect(JSON.stringify(change)).not.toContain(token);
    expect(JSON.stringify(res.body)).not.toContain(token);
  });

  it('answers the same for an unknown address or a failed send', async () => {
    const { app, User } = await load();
    const send = mail();
    vi.spyOn(User, 'findOneAndUpdate').mockResolvedValueOnce(null as never).mockResolvedValueOnce({ email: 'a@b.com' } as never);
    const unknown = await request(app).post('/api/v1/auth/forgot-password').send({ email: 'no@b.com' });
    expect(send).not.toHaveBeenCalled();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    send.mockRejectedValueOnce(new Error('smtp down'));
    const failed = await request(app).post('/api/v1/auth/forgot-password').send({ email: 'a@b.com' });
    expect(failed.status).toBe(200);
    expect(failed.body).toEqual(unknown.body);
  });

  it('sets the new password once and ends every session', async () => {
    const { app, User, hashToken } = await load();
    const token = 'ab'.repeat(32);
    const update = vi.spyOn(User, 'findOneAndUpdate').mockResolvedValueOnce({} as never).mockResolvedValueOnce(null as never);
    const body = { token, password: 'new-password' };
    expect((await request(app).post('/api/v1/auth/reset-password').send(body)).status).toBe(200);
    const [filter, change] = update.mock.calls[0] as any;
    expect(filter.resetTokenHash).toBe(hashToken(token));
    expect(filter.resetTokenExpires.$gt).toBeInstanceOf(Date);
    expect(change.$set.refreshTokenHashes).toEqual([]);
    expect(change.$unset).toHaveProperty('resetTokenHash');
    expect(await bcrypt.compare('new-password', change.$set.passwordHash)).toBe(true);
    const again = await request(app).post('/api/v1/auth/reset-password').send(body);
    expect(again.body.error.code).toBe('INVALID_RESET_LINK');
  }, 20000);

  it('rejects a short password or a malformed token before touching data', async () => {
    const { app, User } = await load();
    const update = vi.spyOn(User, 'findOneAndUpdate');
    expect((await request(app).post('/api/v1/auth/reset-password').send({ token: 'ab'.repeat(32), password: 'short' })).status).toBe(400);
    expect((await request(app).post('/api/v1/auth/reset-password').send({ token: { $ne: null }, password: 'long-enough' })).status).toBe(400);
    expect(update).not.toHaveBeenCalled();
  });
});
