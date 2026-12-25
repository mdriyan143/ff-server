import { connectDB, disconnectDB } from '../config/db';
import { seedDatabaseIfEmpty } from './seedData';

async function run() {
  await connectDB();
  await seedDatabaseIfEmpty();
  console.log('Seed completed successfully.');
  console.log('Demo Admin: admin@fftourbd.com / Admin@FFTourBD2026!');
  console.log('Demo Player: rafi@fftourbd.com / Player@1234');
  await disconnectDB();
}

run().catch((err) => {
  console.error('Seed failed:', err);
  process.exit(1);
});
