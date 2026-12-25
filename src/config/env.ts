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
    .default('dev-access-secret-ff-tour-bd-2026-change-in-prod'),
  JWT_REFRESH_SECRET: z
    .string()
    .min(16)
    .default('dev-refresh-secret-ff-tour-bd-2026-change-in-prod'),
  JWT_ACCESS_EXPIRES_IN: z.string().default('15m'),
  JWT_REFRESH_EXPIRES_IN: z.string().default('7d'),
  CLOUDINARY_CLOUD_NAME: z.string().optional().default(''),
  CLOUDINARY_API_KEY: z.string().optional().default(''),
  CLOUDINARY_API_SECRET: z.string().optional().default(''),
  PAYMENT_PROVIDER: z.string().default('sslcommerz_sandbox'),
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
  BOOTSTRAP_ADMIN_PASSWORD: z.string().default('Admin@FFTourBD2026!'),
  BOOTSTRAP_ADMIN_NAME: z.string().default('Super Admin'),
});

const parsed = envSchema.safeParse(process.env);
if (!parsed.success) {
  console.error('Invalid environment configuration:', parsed.error.flatten().fieldErrors);
  throw new Error('Invalid environment configuration');
}

export const env = parsed.data;
