// The community sets migration (20261219120000_community_sets) on data that
// existed before it. Builds its own throwaway database on the local test
// server, separate from mpt_test and the test template: replays the earlier
// migrations, adds a small made-up collection, runs the sets migration, and
// checks that the sets, their pins and everyone's collections come through.
// Needs psql on the PATH (it runs the migration files as they are, which
// Prisma can't: they hold several statements each).
import { execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PrismaClient } from '@prisma/client';

const HOST = 'postgresql://stephanochatham@localhost:5433';
const DB = 'mpt_test_sets_history';
const SETS_MIGRATION = '20261219120000_community_sets';
const MIGRATIONS_DIR = path.join(__dirname, '..', 'prisma', 'migrations');

const migrations = fs.readdirSync(MIGRATIONS_DIR, { withFileTypes: true })
  .filter((d) => d.isDirectory()).map((d) => d.name).sort();
const before = migrations.filter((m) => m < SETS_MIGRATION);
const after = migrations.filter((m) => m > SETS_MIGRATION);

function psql(args: string[]) {
  execFileSync('psql', ['-X', '-q', '-v', 'ON_ERROR_STOP=1', '-d', `${HOST}/${DB}`, ...args], {
    env: { PATH: process.env.PATH ?? '', NODE_ENV: 'test' }, // nothing else, so no PG* settings leak in
    stdio: ['ignore', 'ignore', 'pipe'],
  });
}
const runMigration = (name: string) => psql(['-f', path.join(MIGRATIONS_DIR, name, 'migration.sql')]);

// Two tables the history expects but never creates: Prisma's own migrations
// table, and PasswordResetToken, which the first database got from
// "prisma db push" before it had migrations (see the README). Structure only.
const BOOTSTRAP = `
CREATE SCHEMA extensions;
CREATE TABLE "_prisma_migrations" (id varchar(36) PRIMARY KEY, checksum varchar(64) NOT NULL,
  finished_at timestamptz, migration_name varchar(255) NOT NULL, logs text, rolled_back_at timestamptz,
  started_at timestamptz NOT NULL DEFAULT now(), applied_steps_count integer NOT NULL DEFAULT 0);
CREATE TABLE "PasswordResetToken" (id text PRIMARY KEY, email text NOT NULL, token text NOT NULL UNIQUE,
  "expiresAt" timestamp(3) NOT NULL, "createdAt" timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP);`;

// Made-up data. Pin ids don't follow title order, so the test can tell
// ordering by title from ordering by id. Titles share one letter case, so
// the order doesn't depend on the database's collation.
const FIXTURE = `
INSERT INTO "User" (id, name, email, "hashedPassword", "updatedAt") VALUES
  ('u_owner',  'Fixture Owner',  'owner@example.test',  'x', now()),
  ('u_wish',   'Fixture Wisher', 'wish@example.test',   'x', now()),
  ('u_merged', 'Fixture Merged', 'merged@example.test', 'x', now()),
  ('u_none',   'Fixture None',   'none@example.test',   'x', now());
INSERT INTO "Pin" (id, title, "createdById", "updatedAt", status) VALUES
  ('p_05', 'Castle',   'u_owner', now(), 'APPROVED'),
  ('p_03', 'Anchor',   'u_owner', now(), 'APPROVED'),
  ('p_04', 'Balloon',  'u_owner', now(), 'APPROVED'),
  ('p_01', 'Balloon',  'u_owner', now(), 'APPROVED'),
  ('p_02', 'Pinecone', 'u_owner', now(), 'APPROVED'),
  ('p_06', 'Dune',     'u_owner', now(), 'APPROVED'),
  ('p_07', 'Lantern',  'u_owner', now(), 'APPROVED'),
  ('p_08', 'Lantern',  'u_owner', now(), 'APPROVED'),
  ('p_09', 'Loose',    'u_owner', now(), 'APPROVED');
UPDATE "Pin" SET "duplicateOfId" = 'p_07' WHERE id = 'p_08';
INSERT INTO "Set" (id, name, year, notes, "updatedAt") VALUES
  ('s_alpha', 'Fixture Alpha', 2020, 'first',  now()),
  ('s_beta',  'Fixture Beta',  NULL, NULL,     now()),
  ('s_gamma', 'Fixture Gamma', 2021, NULL,     now()),
  ('s_empty', 'Fixture Empty', NULL, 'no pins', now());
INSERT INTO "PinOnSet" ("pinId", "setId") VALUES
  ('p_05', 's_alpha'), ('p_03', 's_alpha'), ('p_04', 's_alpha'), ('p_01', 's_alpha'),
  ('p_02', 's_beta'), ('p_06', 's_beta'), ('p_03', 's_beta'),
  ('p_07', 's_gamma'), ('p_08', 's_gamma');
INSERT INTO "CollectionItem" (id, "userId", "pinId", kind, quantity, notes, "updatedAt") VALUES
  ('c_1', 'u_owner',  'p_03', 'OWNED',    2, 'in Alpha and Beta', now()),
  ('c_2', 'u_owner',  'p_05', 'OWNED',    1, NULL, now()),
  ('c_3', 'u_owner',  'p_09', 'OWNED',    1, 'in no set', now()),
  ('c_4', 'u_wish',   'p_07', 'WISHLIST', 1, NULL, now()),
  ('c_5', 'u_merged', 'p_08', 'OWNED',    1, 'merged duplicate', now()),
  ('c_6', 'u_owner',  'p_07', 'WISHLIST', 1, NULL, now());`;

let db: PrismaClient;
const rows = (sql: string) => db.$queryRawUnsafe<Record<string, unknown>[]>(sql);
const snapshot = (table: string) => rows(`SELECT to_jsonb(t) AS row FROM "${table}" t ORDER BY 1`);
let pinsBefore: unknown, itemsBefore: unknown, usersBefore: unknown, linksBefore: unknown;

describe('the community sets migration on existing data', () => {
  beforeAll(async () => {
    const admin = new PrismaClient({ datasourceUrl: `${HOST}/postgres` });
    try {
      await admin.$executeRawUnsafe(`DROP DATABASE IF EXISTS ${DB}`);
      await admin.$executeRawUnsafe(`CREATE DATABASE ${DB} TEMPLATE template0`);
      await admin.$executeRawUnsafe(`ALTER DATABASE ${DB} SET search_path = "$user", public, extensions`);
    } finally {
      await admin.$disconnect();
    }
    db = new PrismaClient({ datasourceUrl: `${HOST}/${DB}` });
    const [{ name }] = await db.$queryRaw<{ name: string }[]>`SELECT current_database() AS name`;
    if (name !== DB) throw new Error(`Connected to ${name}, expected ${DB}`);

    psql(['-c', BOOTSTRAP]);
    for (const m of before) runMigration(m);
    psql(['-c', FIXTURE]);
    [pinsBefore, itemsBefore, usersBefore] = await Promise.all(['Pin', 'CollectionItem', 'User'].map(snapshot));
    linksBefore = await rows(`SELECT "pinId", "setId" FROM "PinOnSet" ORDER BY 1, 2`);
    runMigration(SETS_MIGRATION);
  }, 120_000);

  afterAll(async () => {
    await db?.$disconnect();
    const admin = new PrismaClient({ datasourceUrl: `${HOST}/postgres` });
    try {
      await admin.$executeRawUnsafe(`DROP DATABASE IF EXISTS ${DB}`);
    } finally {
      await admin.$disconnect();
    }
  });

  it('replays the migrations before it', () => {
    expect(before.length).toBeGreaterThan(10);
    expect(before.at(-1)).toBe('20261213120000_email_alerts');
  });

  it('keeps every set, approved, with no contributor', async () => {
    const sets = await rows(`SELECT id, name, year, notes, status::text, "createdById", "moderatedById",
      category::text, "coverPinId" FROM "Set" ORDER BY id`);
    expect(sets).toEqual([
      { id: 's_alpha', name: 'Fixture Alpha', year: 2020, notes: 'first', status: 'APPROVED', createdById: null, moderatedById: null, category: null, coverPinId: null },
      { id: 's_beta', name: 'Fixture Beta', year: null, notes: null, status: 'APPROVED', createdById: null, moderatedById: null, category: null, coverPinId: null },
      { id: 's_empty', name: 'Fixture Empty', year: null, notes: 'no pins', status: 'APPROVED', createdById: null, moderatedById: null, category: null, coverPinId: null },
      { id: 's_gamma', name: 'Fixture Gamma', year: 2021, notes: null, status: 'APPROVED', createdById: null, moderatedById: null, category: null, coverPinId: null },
    ]);
  });

  it('starts sets made afterwards as pending', async () => {
    await db.$executeRawUnsafe(`INSERT INTO "Set" (id, name, "updatedAt") VALUES ('s_new', 'Fixture New', now())`);
    const [row] = await rows(`SELECT status::text FROM "Set" WHERE id = 's_new'`);
    expect(row.status).toBe('PENDING');
    await db.$executeRawUnsafe(`DELETE FROM "Set" WHERE id = 's_new'`);
  });

  it('keeps every pin in its sets, numbered 1, 2, 3... by title', async () => {
    const links = await rows(`SELECT "pinId", "setId" FROM "PinOnSet" ORDER BY 1, 2`);
    expect(links).toEqual(linksBefore);
    const positions = await rows(`SELECT "setId", "pinId", position FROM "PinOnSet" ORDER BY 1, 3`);
    expect(positions).toEqual([
      // Anchor, Balloon (p_01 before p_04: same title, so by id), Balloon, Castle
      { setId: 's_alpha', pinId: 'p_03', position: 1 },
      { setId: 's_alpha', pinId: 'p_01', position: 2 },
      { setId: 's_alpha', pinId: 'p_04', position: 3 },
      { setId: 's_alpha', pinId: 'p_05', position: 4 },
      // Anchor, Dune, Pinecone
      { setId: 's_beta', pinId: 'p_03', position: 1 },
      { setId: 's_beta', pinId: 'p_06', position: 2 },
      { setId: 's_beta', pinId: 'p_02', position: 3 },
      // Lantern, Lantern: by id
      { setId: 's_gamma', pinId: 'p_07', position: 1 },
      { setId: 's_gamma', pinId: 'p_08', position: 2 },
    ]);
  });

  it('adds to My Sets only the sets where someone owns an unmerged pin', async () => {
    // Not: wishlist items, a merged duplicate, a pin in no set, or the empty set
    const mySets = await rows(`SELECT "userId", "setId" FROM "UserSet" ORDER BY 1, 2`);
    expect(mySets).toEqual([
      { userId: 'u_owner', setId: 's_alpha' },
      { userId: 'u_owner', setId: 's_beta' },
    ]);
  });

  it('leaves pins, collections and accounts as they were', async () => {
    expect(await snapshot('Pin')).toEqual(pinsBefore);
    expect(await snapshot('CollectionItem')).toEqual(itemsBefore);
    expect(await snapshot('User')).toEqual(usersBefore);
  });

  it('keeps all of it through every later migration', async () => {
    const keep = async () => ({
      sets: await rows(`SELECT id, name, status::text, "createdById" FROM "Set" ORDER BY id`),
      links: await rows(`SELECT "setId", "pinId", position FROM "PinOnSet" ORDER BY 1, 2`),
      mySets: await rows(`SELECT "userId", "setId" FROM "UserSet" ORDER BY 1, 2`),
      items: await rows(`SELECT id, "userId", "pinId", kind::text, quantity, notes FROM "CollectionItem" ORDER BY id`),
      pins: await rows(`SELECT id, title, "duplicateOfId" FROM "Pin" ORDER BY id`),
    });
    const was = await keep();
    expect(after.length).toBeGreaterThan(0);
    for (const m of after) runMigration(m);
    expect(await keep()).toEqual(was);
  }, 120_000);
});
