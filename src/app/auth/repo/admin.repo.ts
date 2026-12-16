import type { PrismaClient } from '@prisma/client';
import { inject, injectable } from 'tsyringe';
import type { DbClient } from '../../../lib/db/database.js';
import { TOKENS } from '../../../lib/di/tokenSingleton.js';
import type { AdminWithVersion } from '../authInterface/auth.interface.js';

@injectable()
export class AdminRepo {
  constructor(@inject(TOKENS.Prisma) private readonly prisma: PrismaClient) {}

  findById(id: string): Promise<AdminWithVersion | null> {
    return this.prisma.admin.findUnique({
      where: { id },
      select: { id: true, email: true, tokenVersion: true },
    });
  }

  findByEmail(email: string) {
    return this.prisma.admin.findUnique({
      where: { email },
      select: { id: true, email: true, tokenVersion: true, passwordHash: true },
    });
  }

  /** Sets a new password and bumps tokenVersion, which invalidates every existing token. */
  updatePassword(id: string, passwordHash: string, db: DbClient = this.prisma): Promise<AdminWithVersion> {
    return db.admin.update({
      where: { id },
      data: { passwordHash, tokenVersion: { increment: 1 } },
      select: { id: true, email: true, tokenVersion: true },
    });
  }

  updateEmail(id: string, email: string, db: DbClient = this.prisma): Promise<AdminWithVersion> {
    return db.admin.update({
      where: { id },
      data: { email, tokenVersion: { increment: 1 } },
      select: { id: true, email: true, tokenVersion: true },
    });
  }

  /** Runs several writes atomically. */
  transaction<T>(fn: (tx: DbClient) => Promise<T>): Promise<T> {
    return this.prisma.$transaction(fn);
  }
}
