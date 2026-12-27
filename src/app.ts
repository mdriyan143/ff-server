import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import morgan from 'morgan';
import cookieParser from 'cookie-parser';
import swaggerUi from 'swagger-ui-express';
import { env } from './config/env';
import { swaggerDocument } from './config/swagger';
import { connectDB, supportsTransactions } from './config/db';
import { autoBootstrap } from './services/bootstrapService';
import { ensureSampleMatches } from './services/sampleService';
import { apiRateLimiter } from './middleware/rateLimiter';
import { errorHandler } from './middleware/errorHandler';
import v1Routes from './routes/v1';

export function createApp() {
  const app = express();

  // Flat query strings only, so ?status[$ne]=x cannot become a Mongo operator
  app.set('query parser', 'simple');
  app.set('trust proxy', env.TRUST_PROXY);

  app.use(helmet());
  app.use(
    cors({
      origin: env.CLIENT_URL,
      credentials: true,
    })
  );
  app.use(express.json({ limit: '1mb' }));
  app.use(express.urlencoded({ extended: true }));
  app.use(cookieParser());

  if (env.NODE_ENV !== 'test') {
    app.use(morgan('dev'));
  }

  app.use('/api', apiRateLimiter);
  app.use('/api/docs', swaggerUi.serve, swaggerUi.setup(swaggerDocument));
  app.use('/api/v1', v1Routes);

  app.use((_req, res) => {
    res.status(404).json({
      success: false,
      error: { code: 'NOT_FOUND', message: 'Endpoint not found' },
    });
  });

  app.use(errorHandler);
  return app;
}

let ready: Promise<void> | null = null;

// Serverless hosts never run server.ts, so connect on the first request
function ensureDatabase(): Promise<void> {
  ready ??= (async () => {
    await connectDB();
    if (env.NODE_ENV === 'production' && !(await supportsTransactions())) {
      throw new Error('Production requires a MongoDB replica set or Atlas cluster (transactions)');
    }
    // A failed setup must not take the API down
    await autoBootstrap().catch((err) => console.error('Automatic setup failed:', err));
    if (env.SEED_SAMPLE) {
      await ensureSampleMatches().catch((err) => console.error('Sample matches failed:', err));
    }
  })().catch((err) => {
    ready = null; // try again on the next request
    throw err;
  });
  return ready;
}

/** Vercel entry point: it needs a default export. server.ts uses createApp() instead. */
const handler = express();
handler.set('query parser', 'simple');
handler.use(cors({ origin: env.CLIENT_URL, credentials: true }));
handler.use(async (_req, res, next) => {
  try {
    await ensureDatabase();
    next();
  } catch (err) {
    console.error('Database connection failed:', err);
    res.status(503).json({
      success: false,
      error: { code: 'DATABASE_UNAVAILABLE', message: 'Database is unavailable' },
    });
  }
});
handler.use(createApp());

export default handler;
