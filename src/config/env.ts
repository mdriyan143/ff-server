import crypto from 'crypto';
import dotenv from 'dotenv';
import { z } from 'zod';

dotenv.config();

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().default(5000),
  CLIENT_URL: z.string().default('http://localhost:3000'),
  MONGODB_URI: z.string().default('mongodb://localhost:27017/ff_tour_bd'),
  USE_IN_MEMORY_DB: z
    .string()
    .optional()
    .transform((v) => v === 'true'),
  JWT_ACCESS_SECRET: z
    .string()
    .min(16)
    .optional(),
  JWT_REFRESH_SECRET: z
    .string()
    .min(16)
    .optional(),
  JWT_ACCESS_EXPIRES_IN: z.string().default('15m'),
  JWT_REFRESH_EXPIRES_IN: z.string().default('7d'),
  CLOUDINARY_CLOUD_NAME: z.string().optional().default(''),
  CLOUDINARY_API_KEY: z.string().optional().default(''),
  CLOUDINARY_API_SECRET: z.string().optional().default(''),
  PAYMENT_PROVIDER: z.string().default('sslcommerz_sandbox'),
  // Shared secret the payment gateway relay must send with /payments/verify-callback
  PAYMENT_CALLBACK_SECRET: z.string().optional().default(''),
  // Number of reverse proxies in front of the API (needed for per-client rate limits)
  TRUST_PROXY: z.coerce.number().int().min(0).optional(),
  SSLCOMMERZ_STORE_ID: z.string().optional().default(''),
  SSLCOMMERZ_STORE_PASSWD: z.string().optional().default(''),
  SSLCOMMERZ_IS_LIVE: z
    .string()
    .optional()
    .transform((v) => v === 'true'),
  SMTP_HOST: z.string().optional().default(''),
  SMTP_PORT: z.coerce.number().default(587),
  SMTP_USER: z.string().optional().default(''),
  SMTP_PASS: z.string().optional().default(''),
  EMAIL_FROM: z.string().default('noreply@fftourbd.com'),
  BOOTSTRAP_ADMIN_EMAIL: z.string().email().default('admin@fftourbd.com'),
  BOOTSTRAP_ADMIN_PASSWORD: z.string().optional().default(''),
  BOOTSTRAP_ADMIN_NAME: z.string().default('Super Admin'),
  // Temporary switch: reset the BOOTSTRAP_ADMIN_* account on the next start
  // Keep free practice matches listed while true
  SEED_SAMPLE: z
    .string()
    .optional()
    .transform((v) => v === 'true'),
  RESET_ADMIN: z
    .string()
    .optional()
    .transform((v) => v === 'true'),
});

const parsed = envSchema.safeParse(process.env);
if (!parsed.success) {
  console.error('Invalid environment configuration:', parsed.error.flatten().fieldErrors);
  throw new Error('Invalid environment configuration');
}

const data = parsed.data;

// Secrets that were committed to this repository must never be used again.
const PUBLIC_SECRETS = [
  'dev-access-secret-ff-tour-bd-2026-change-in-prod',
  'dev-refresh-secret-ff-tour-bd-2026-change-in-prod',
];

function resolveJwtSecret(name: string, value: string | undefined): string {
  if (data.NODE_ENV === 'production') {
    if (!value || value.length < 32 || PUBLIC_SECRETS.includes(value)) {
      throw new Error(`${name} must be set to a private random value of at least 32 characters`);
    }
    return value;
  }
  // Outside production an unset (or publicly known) secret becomes a random one
  return value && !PUBLIC_SECRETS.includes(value) ? value : crypto.randomBytes(48).toString('hex');
}

export const env = {
  ...data,
  JWT_ACCESS_SECRET: resolveJwtSecret('JWT_ACCESS_SECRET', data.JWT_ACCESS_SECRET),
  JWT_REFRESH_SECRET: resolveJwtSecret('JWT_REFRESH_SECRET', data.JWT_REFRESH_SECRET),
  TRUST_PROXY: data.TRUST_PROXY ?? (data.NODE_ENV === 'production' ? 1 : 0),
};
