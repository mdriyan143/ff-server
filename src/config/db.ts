import mongoose from 'mongoose';
import { env } from './env';

let memoryReplSet: { getUri: () => string; stop: () => Promise<boolean | void> } | null = null;

export async function connectDB(uriOverride?: string): Promise<void> {
  if (mongoose.connection.readyState === 1) {
    return;
  }

  let uri = uriOverride || env.MONGODB_URI;

  if (!uriOverride && (env.USE_IN_MEMORY_DB || env.NODE_ENV === 'test')) {
    const { MongoMemoryReplSet } = await import('mongodb-memory-server');
    const repl = await MongoMemoryReplSet.create({
      replSet: { count: 1, storageEngine: 'wiredTiger' },
    });
    memoryReplSet = repl;
    uri = repl.getUri();
  }

  mongoose.set('strictQuery', true);
  await mongoose.connect(uri);
}

export async function disconnectDB(): Promise<void> {
  await mongoose.disconnect();
  if (memoryReplSet) {
    await memoryReplSet.stop();
    memoryReplSet = null;
  }
}

export async function supportsTransactions(): Promise<boolean> {
  try {
    const admin = mongoose.connection.db?.admin();
    if (!admin) return false;
    const info = await admin.command({ hello: 1 });
    return Boolean(info.setName) || info.msg === 'isdbgrid';
  } catch {
    return false;
  }
}
