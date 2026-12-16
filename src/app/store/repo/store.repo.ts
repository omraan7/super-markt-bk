import type { Prisma, PrismaClient } from '@prisma/client';
import { inject, injectable } from 'tsyringe';
import { TOKENS } from '../../../lib/di/tokenSingleton.js';
import { DEFAULT_STORE_SETTINGS } from '../model/store.model.js';

@injectable()
export class StoreRepo {
  constructor(@inject(TOKENS.Prisma) private readonly prisma: PrismaClient) {}

  /** Single-row table: creates the default row on first read. */
  get() {
    return this.prisma.storeSettings.upsert({
      where: { id: 1 },
      update: {},
      create: DEFAULT_STORE_SETTINGS,
    });
  }

  async update(data: Prisma.StoreSettingsUpdateInput) {
    await this.get(); // make sure the row exists
    return this.prisma.storeSettings.update({ where: { id: 1 }, data });
  }
}
