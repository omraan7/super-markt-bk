import 'reflect-metadata';
import type { PrismaClient } from '@prisma/client';
import { env } from './lib/config/env.js';
import { buildContainer } from './lib/di/container.js';
import { TOKENS } from './lib/di/tokenSingleton.js';
import { createApp } from './app.js';

async function main() {
  const container = buildContainer();
  const prisma = container.resolve<PrismaClient>(TOKENS.Prisma);

  await prisma.$connect();
  console.log('Database connected');

  const app = createApp(container);
  const server = app.listen(env.PORT, () => {
    console.log(`Server listening on port ${env.PORT} (${env.NODE_ENV})`);
  });

  let shuttingDown = false;
  const shutdown = async (reason: string, exitCode = 0) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`Shutting down (${reason})...`);

    // Force exit if connections do not drain in time.
    setTimeout(() => process.exit(1), 10_000).unref();

    server.close(async () => {
      try {
        await prisma.$disconnect();
      } finally {
        process.exit(exitCode);
      }
    });
    server.closeIdleConnections();
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('unhandledRejection', (reason) => {
    console.error('Unhandled rejection:', reason);
    void shutdown('unhandledRejection', 1);
  });
  process.on('uncaughtException', (error) => {
    console.error('Uncaught exception:', error);
    void shutdown('uncaughtException', 1);
  });
}

main().catch((error) => {
  console.error('Failed to start server:', error);
  process.exit(1);
});
