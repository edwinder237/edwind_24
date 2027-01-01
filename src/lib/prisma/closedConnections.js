/**
 * Connections that the database has closed: after a restart, or when it ends a transaction that stood still.
 *
 * Each costs the question that meets it an error, P1017. And it isn't always gone then. The client (6.11.1) throws a
 * connection away when a statement fails that was prepared on it before; when a new one can't be prepared, it puts it
 * back. So it fails one request after the other, until the client looks at it again after 15 seconds. The first question
 * of every request is who is signed in, so that was 15 seconds of "try again" for everybody.
 *
 * The beginning of a transaction does throw it away. So here, with the shared client (lib/prisma.js):
 *
 * - A question that was running when the database ended its connection gets another error, 57P01. It counts the same.
 * - After such an error, empty transactions begin until one works: then no closed connection is waiting any more.
 * - A question that only reads is asked again. A change isn't, because it may have arrived, and neither is a raw question,
 *   because it may be one: the caller gets the error.
 * - When no connection can be had nothing is asked again either, so nobody waits for that twice.
 * - In a transaction nothing is done: it is over, and its beginning has looked at the connection already.
 */
import { READS } from './softDelete.js';

/** More than any pool has: the client opens two for each processor, and one */
const MOST_CONNECTIONS = 100;
/** Other requests can put a closed one back in the meantime */
const MOST_TRIES = 3;

/** "Ended by an administrator", as a restart does it. The client knows no code of its own for it, so it stands in the text only */
const ENDED_MEANWHILE = /PostgresError \{ code: "57P01"/;

/** @param {unknown} error */
const isClosed = (error) => error instanceof Error && (('code' in error && error.code === 'P1017') || ENDED_MEANWHILE.test(error.message));

/**
 * @param {import('@prisma/client').PrismaClient<any>} client
 * @returns {Promise<boolean>} True when there is a connection that works
 */
async function throwOutClosed(client) {
  for (let count = 0; count < MOST_CONNECTIONS; count += 1) {
    try {
      await client.$transaction(async () => {});
      return true;
    } catch (error) {
      if (!isClosed(error)) return false;
    }
  }
  return false;
}

/** @param {import('@prisma/client').PrismaClient<any>} client */
export const outliveClosedConnections = (client) => client.$extends({
  name: 'outliveClosedConnections',
  query: {
    async $allOperations(asked) {
      const { operation, args, query } = asked;
      // What the client knows of the question itself. Without it, as after an update of the client, it counts as one in a transaction
      const internal = '__internalParams' in asked ? asked.__internalParams : undefined;
      const isAlone = internal !== undefined && !(/** @type {{ transaction?: unknown }} */ (internal)).transaction;
      for (let tries = 1; ; tries += 1) {
        try {
          return await query(args);
        } catch (error) {
          if (!isAlone || !isClosed(error)) throw error;
          const isBack = await throwOutClosed(client);
          if (!isBack || !READS.has(operation) || tries === MOST_TRIES) throw error;
        }
      }
    }
  }
});
