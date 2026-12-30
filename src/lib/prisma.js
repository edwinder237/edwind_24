import { PrismaClient } from '@prisma/client';
import { softDeleteMiddleware } from './prisma/softDelete.js';
import { OMITTED_FIELDS } from './prisma/omittedFields.js';

const globalForPrisma = globalThis;

if (!globalForPrisma.prisma) {
  const client = new PrismaClient({ omit: OMITTED_FIELDS });
  client.$use(softDeleteMiddleware);
  globalForPrisma.prisma = client;
}

const prisma = globalForPrisma.prisma;

export default prisma;
