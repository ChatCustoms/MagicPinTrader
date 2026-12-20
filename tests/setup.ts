// Runs in every test file before anything else.
import { afterAll, beforeAll, vi } from 'vitest';
import { prisma } from '@/lib/prisma';

// Refuse to run against anything but the local test database
const url = process.env.DATABASE_URL ?? '';
if (!/^postgresql:\/\/[^@]+@localhost:5433\/mpt_test$/.test(url)) {
  throw new Error('Tests must use the local mpt_test database');
}

// Routes call auth(); tests choose who is signed in with signInAs()
vi.mock('@/lib/auth', () => ({ auth: vi.fn() }));

beforeAll(async () => {
  const [{ db }] = await prisma.$queryRaw<{ db: string }[]>`SELECT current_database() AS db`;
  if (db !== 'mpt_test') throw new Error(`Connected to ${db}, expected mpt_test`);
});

afterAll(async () => {
  await prisma.$disconnect();
});
