import { PrismaClient } from '@prisma/client';
import { databaseAddress } from './localDatabase.mjs';

/** The made-up data. take.mjs works on a copy of it, so it stays as it was made. */
export const DATA = 'edwind_pictures';

/** Runs `work` with a connection to one database of the local server. */
export async function withDatabase(server, name, work) {
  const db = new PrismaClient({ datasourceUrl: databaseAddress(server, name) });
  try {
    return await work(db);
  } finally {
    await db.$disconnect();
  }
}

const onServer = (server, statement) => withDatabase(server, new URL(server).pathname.slice(1) || 'postgres', (db) => db.$executeRawUnsafe(statement));

export const createDatabase = (server, name, copyOf) => onServer(server, `CREATE DATABASE "${name}"${copyOf ? ` TEMPLATE "${copyOf}"` : ''}`);

/** Only ever called with a database the same run created. */
export const dropDatabase = (server, name) => onServer(server, `DROP DATABASE "${name}" WITH (FORCE)`);
