import { PrismaClient, type Prisma } from '@prisma/client';
import { env } from '../config/env.js';

// Repositories accept either the normal client or a transaction client.
export type DbClient = Prisma.TransactionClient;

export function createPrismaClient(): PrismaClient {
  return new PrismaClient({
    log: env.NODE_ENV === 'development' ? ['warn', 'error'] : ['error'],
  });
}
