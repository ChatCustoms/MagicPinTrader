// Makes a fresh "mpt_test" database from a local template before the tests.
import fs from 'fs';
import path from 'path';
import { PrismaClient } from '@prisma/client';

const HOST = 'postgresql://stephanochatham@localhost:5433';
const TEMPLATE = process.env.TEST_TEMPLATE_DB ?? 'mpt_test_template';

export default async function setup() {
  if (!/^[a-z_][a-z0-9_]*$/.test(TEMPLATE)) throw new Error('Bad TEST_TEMPLATE_DB name');
  const admin = new PrismaClient({ datasourceUrl: `${HOST}/postgres` });
  try {
    await admin.$executeRawUnsafe('DROP DATABASE IF EXISTS mpt_test');
    await admin.$executeRawUnsafe(`CREATE DATABASE mpt_test TEMPLATE ${TEMPLATE}`);
    // pgvector lives in the "extensions" schema, as on Supabase, whose
    // connections have it on the search path; a database copy doesn't keep that
    await admin.$executeRawUnsafe(`ALTER DATABASE mpt_test SET search_path = "$user", public, extensions`);
  } finally {
    await admin.$disconnect();
  }

  // The template must have every migration in prisma/migrations applied
  const test = new PrismaClient({ datasourceUrl: `${HOST}/mpt_test` });
  try {
    const applied = await test.$queryRaw<{ n: bigint }[]>`
      SELECT count(*) AS n FROM "_prisma_migrations" WHERE "finished_at" IS NOT NULL AND "rolled_back_at" IS NULL`;
    const expected = fs.readdirSync(path.join(__dirname, '..', 'prisma', 'migrations'), { withFileTypes: true })
      .filter((d) => d.isDirectory()).length;
    if (Number(applied[0].n) !== expected) {
      throw new Error(`${TEMPLATE} has ${applied[0].n} of ${expected} migrations; run "npx prisma migrate deploy" on it first`);
    }
  } finally {
    await test.$disconnect();
  }
}
