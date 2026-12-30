import nodemailer from 'nodemailer';
import { env } from '../config/env';

export const emailEnabled = () => Boolean(env.SMTP_HOST && env.SMTP_USER && env.SMTP_PASS);

export async function sendEmail(message: { to: string; subject: string; text: string }): Promise<void> {
  const transport = nodemailer.createTransport({
    host: env.SMTP_HOST,
    port: env.SMTP_PORT,
    secure: env.SMTP_PORT === 465,
    requireTLS: env.SMTP_PORT !== 465,
    auth: { user: env.SMTP_USER, pass: env.SMTP_PASS },
    // Fail well before the serverless request times out
    connectionTimeout: 8000,
    socketTimeout: 8000,
  });
  // Gmail only sends as the signed-in address, so that is the default sender
  const from = process.env.EMAIL_FROM || `E-SPORTS Hub <${env.SMTP_USER}>`;
  await transport.sendMail({ from, ...message });
}
