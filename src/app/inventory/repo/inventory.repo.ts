import { Prisma, type PrismaClient } from '@prisma/client';
import { inject, injectable } from 'tsyringe';
import type { DbClient } from '../../../lib/db/database.js';
import { TOKENS } from '../../../lib/di/tokenSingleton.js';
import type { MovementFilters } from '../inventoryInterface/inventory.interface.js';

const movementSelect = {
  id: true,
  type: true,
  previousQty: true,
  newQty: true,
  diff: true,
  reason: true,
  adminId: true,
  createdAt: true,
  product: { select: { id: true, name: true } },
  variant: { select: { id: true, name: true, product: { select: { id: true, name: true } } } },
} satisfies Prisma.InventoryMovementSelect;

export type MovementRow = Prisma.InventoryMovementGetPayload<{ select: typeof movementSelect }>;

@injectable()
export class InventoryRepo {
  constructor(@inject(TOKENS.Prisma) private readonly prisma: PrismaClient) {}

  transaction<T>(fn: (tx: DbClient) => Promise<T>): Promise<T> {
    return this.prisma.$transaction(fn);
  }

  findProductStock(id: string, db: DbClient) {
    return db.product.findUnique({
      where: { id },
      select: { id: true, quantity: true, unit: true, hasVariants: true, archivedAt: true },
    });
  }

  findVariantStock(id: string, db: DbClient) {
    return db.productVariant.findUnique({
      where: { id },
      select: {
        id: true,
        productId: true,
        quantity: true,
        product: { select: { unit: true, archivedAt: true } },
      },
    });
  }

  /**
   * Optimistic update: only succeeds if the quantity is still what we read.
   * Protects against two admins adjusting the same stock at the same moment.
   */
  async setProductQuantity(id: string, expected: Prisma.Decimal, next: Prisma.Decimal, db: DbClient) {
    const r = await db.product.updateMany({ where: { id, quantity: expected }, data: { quantity: next } });
    return r.count === 1;
  }

  async setVariantQuantity(id: string, expected: Prisma.Decimal, next: Prisma.Decimal, db: DbClient) {
    const r = await db.productVariant.updateMany({ where: { id, quantity: expected }, data: { quantity: next } });
    return r.count === 1;
  }

  createMovement(data: Prisma.InventoryMovementUncheckedCreateInput, db: DbClient) {
    return db.inventoryMovement.create({ data, select: movementSelect });
  }

  async listMovements(f: MovementFilters): Promise<{ rows: MovementRow[]; total: number }> {
    const where: Prisma.InventoryMovementWhereInput = {
      ...(f.variantId && { variantId: f.variantId }),
      // A product filter also includes movements of that product's variants.
      ...(f.productId && { OR: [{ productId: f.productId }, { variant: { productId: f.productId } }] }),
      ...(f.type && { type: f.type }),
      ...((f.from || f.to) && { createdAt: { ...(f.from && { gte: f.from }), ...(f.to && { lte: f.to }) } }),
    };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.inventoryMovement.findMany({
        where,
        select: movementSelect,
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        skip: (f.page - 1) * f.limit,
        take: f.limit,
      }),
      this.prisma.inventoryMovement.count({ where }),
    ]);
    return { rows, total };
  }
}
