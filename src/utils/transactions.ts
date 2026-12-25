import mongoose, { ClientSession } from 'mongoose';
import { supportsTransactions } from '../config/db';

let txSupportedCache: boolean | null = null;

export async function runInTransaction<T>(
  fn: (session: ClientSession | null) => Promise<T>
): Promise<T> {
  if (txSupportedCache === null) {
    txSupportedCache = await supportsTransactions();
  }

  if (!txSupportedCache) {
    return fn(null);
  }

  const session = await mongoose.startSession();
  try {
    let result!: T;
    await session.withTransaction(async () => {
      result = await fn(session);
    });
    return result;
  } finally {
    await session.endSession();
  }
}

export function resetTxSupportCache(): void {
  txSupportedCache = null;
}
