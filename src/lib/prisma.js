import { PrismaClient } from '@prisma/client';
import { keepDeletedRecords } from './prisma/softDelete.js';
import { OMITTED_FIELDS } from './prisma/omittedFields.js';
import { outliveClosedConnections } from './prisma/closedConnections.js';

const globalForPrisma = globalThis;

if (!globalForPrisma.prisma) {
  globalForPrisma.prisma = outliveClosedConnections(new PrismaClient({ omit: OMITTED_FIELDS })).$extends(keepDeletedRecords);
}

const prisma = globalForPrisma.prisma;

export default prisma;
