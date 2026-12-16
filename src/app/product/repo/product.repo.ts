import { Prisma, type PrismaClient } from '@prisma/client';
import { inject, injectable } from 'tsyringe';
import type { DbClient } from '../../../lib/db/database.js';
import { TOKENS } from '../../../lib/di/tokenSingleton.js';
import { computeDerived } from '../model/product.model.js';
import type { AdminProductFilters, PublicProductFilters } from '../productInterface/product.interface.js';

// Every listing is ONE findMany plus ONE count. Prisma loads each relation (category, images,
// variants) with a single batched query for the whole page, never one query per product.

export const publicListSelect = {
  id: true,
  name: true,
  unit: true,
  hasVariants: true,
  price: true,
  oldPrice: true,
  displayPrice: true,
  isDiscounted: true,
  inStock: true,
  showWhenOutOfStock: true,
  category: { select: { id: true, name: true } },
  images: { select: { url: true }, orderBy: { position: 'asc' }, take: 1 },
  variants: {
    where: { isActive: true },
    select: { id: true, name: true, price: true, oldPrice: true, quantity: true, imageUrl: true },
    orderBy: { price: 'asc' },
  },
} satisfies Prisma.ProductSelect;

export const publicDetailSelect = {
  ...publicListSelect,
  description: true,
  sku: true,
  barcode: true,
  images: { select: { id: true, url: true }, orderBy: { position: 'asc' } },
} satisfies Prisma.ProductSelect;

export const adminSelect = {
  id: true,
  name: true,
  description: true,
  category: { select: { id: true, name: true } },
  isActive: true,
  archivedAt: true,
  showWhenOutOfStock: true,
  hasVariants: true,
  sku: true,
  barcode: true,
  unit: true,
  price: true,
  oldPrice: true,
  quantity: true,
  isFeatured: true,
  featuredOrder: true,
  displayPrice: true,
  isDiscounted: true,
  inStock: true,
  createdAt: true,
  updatedAt: true,
  images: { select: { id: true, url: true, position: true }, orderBy: { position: 'asc' } },
  variants: {
    select: {
      id: true,
      name: true,
      sku: true,
      price: true,
      oldPrice: true,
      quantity: true,
      imageUrl: true,
      isActive: true,
      createdAt: true,
      updatedAt: true,
    },
    orderBy: { createdAt: 'asc' },
  },
} satisfies Prisma.ProductSelect;

const writeSelect = {
  id: true,
  hasVariants: true,
  archivedAt: true,
  unit: true,
  price: true,
  oldPrice: true,
  quantity: true,
  variants: { select: { id: true, quantity: true } },
} satisfies Prisma.ProductSelect;

export type PublicListRow = Prisma.ProductGetPayload<{ select: typeof publicListSelect }>;
export type PublicDetailRow = Prisma.ProductGetPayload<{ select: typeof publicDetailSelect }>;
export type AdminRow = Prisma.ProductGetPayload<{ select: typeof adminSelect }>;
export type WritableProduct = Prisma.ProductGetPayload<{ select: typeof writeSelect }>;

// What the storefront may show: active, not archived, in an active category, with at least one
// active variant when it has variants, and respecting showWhenOutOfStock.
const publicVisible: Prisma.ProductWhereInput = {
  isActive: true,
  archivedAt: null,
  category: { isActive: true },
  AND: [
    { OR: [{ inStock: true }, { showWhenOutOfStock: true }] },
    { OR: [{ hasVariants: false }, { variants: { some: { isActive: true } } }] },
  ],
};

const nameContains = (search: string): Prisma.ProductWhereInput => ({
  name: { contains: search, mode: 'insensitive' }, // ILIKE, served by the pg_trgm GIN index
});

@injectable()
export class ProductRepo {
  constructor(@inject(TOKENS.Prisma) private readonly prisma: PrismaClient) {}

  transaction<T>(fn: (tx: DbClient) => Promise<T>): Promise<T> {
    return this.prisma.$transaction(fn);
  }

  // ---- Public ---------------------------------------------------------------

  async listPublic(f: PublicProductFilters): Promise<{ rows: PublicListRow[]; total: number }> {
    const where: Prisma.ProductWhereInput = {
      ...publicVisible,
      ...(f.categoryId && { categoryId: f.categoryId }),
      ...(f.available && { inStock: true }),
      ...(f.discounted && { isDiscounted: true }),
      ...(f.search && nameContains(f.search)),
    };
    const orderBy: Prisma.ProductOrderByWithRelationInput[] =
      f.sort === 'price_asc'
        ? [{ displayPrice: 'asc' }, { id: 'asc' }]
        : f.sort === 'price_desc'
          ? [{ displayPrice: 'desc' }, { id: 'asc' }]
          : [{ name: 'asc' }, { id: 'asc' }];

    const [rows, total] = await this.prisma.$transaction([
      this.prisma.product.findMany({
        where,
        select: publicListSelect,
        orderBy,
        skip: (f.page - 1) * f.limit,
        take: f.limit,
      }),
      this.prisma.product.count({ where }),
    ]);
    return { rows, total };
  }

  listFeatured(limit: number): Promise<PublicListRow[]> {
    return this.prisma.product.findMany({
      where: { ...publicVisible, isFeatured: true },
      select: publicListSelect,
      orderBy: [{ featuredOrder: { sort: 'asc', nulls: 'last' } }, { name: 'asc' }],
      take: limit,
    });
  }

  findPublicById(id: string): Promise<PublicDetailRow | null> {
    return this.prisma.product.findFirst({ where: { id, ...publicVisible }, select: publicDetailSelect });
  }

  // ---- Admin ----------------------------------------------------------------

  async listAdmin(f: AdminProductFilters): Promise<{ rows: AdminRow[]; total: number }> {
    const where: Prisma.ProductWhereInput = {
      archivedAt: f.archived ? { not: null } : null,
      ...(f.isActive !== undefined && { isActive: f.isActive }),
      ...(f.categoryId && { categoryId: f.categoryId }),
      ...(f.search && nameContains(f.search)),
    };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.product.findMany({
        where,
        select: adminSelect,
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        skip: (f.page - 1) * f.limit,
        take: f.limit,
      }),
      this.prisma.product.count({ where }),
    ]);
    return { rows, total };
  }

  findAdminById(id: string, db: DbClient = this.prisma): Promise<AdminRow | null> {
    return db.product.findUnique({ where: { id }, select: adminSelect });
  }

  findForWrite(id: string, db: DbClient = this.prisma): Promise<WritableProduct | null> {
    return db.product.findUnique({ where: { id }, select: writeSelect });
  }

  async categoryExists(id: string): Promise<boolean> {
    return (await this.prisma.category.count({ where: { id } })) > 0;
  }

  create(data: Prisma.ProductCreateInput, db: DbClient) {
    return db.product.create({
      data,
      select: { id: true, quantity: true, variants: { select: { id: true, sku: true, quantity: true } } },
    });
  }

  update(id: string, data: Prisma.ProductUpdateInput, db: DbClient = this.prisma) {
    return db.product.update({ where: { id }, data, select: { id: true } });
  }

  /** True when any of the SKUs is already used by a product or a variant (other than the excluded ones). */
  async skuTaken(
    skus: string[],
    exclude: { productId?: string; variantId?: string },
    db: DbClient,
  ): Promise<boolean> {
    const [product, variant] = await Promise.all([
      db.product.findFirst({
        where: { sku: { in: skus }, ...(exclude.productId && { id: { not: exclude.productId } }) },
        select: { id: true },
      }),
      db.productVariant.findFirst({
        where: { sku: { in: skus }, ...(exclude.variantId && { id: { not: exclude.variantId } }) },
        select: { id: true },
      }),
    ]);
    return product !== null || variant !== null;
  }

  createInitialMovements(rows: Prisma.InventoryMovementCreateManyInput[], db: DbClient) {
    return db.inventoryMovement.createMany({ data: rows });
  }

  /**
   * Recalculates displayPrice / isDiscounted / inStock from the current rows.
   * Must be called inside the same transaction as any price, stock, variant or status change.
   */
  async recalculateDerived(productId: string, db: DbClient): Promise<void> {
    const p = await db.product.findUniqueOrThrow({
      where: { id: productId },
      select: {
        hasVariants: true,
        price: true,
        oldPrice: true,
        quantity: true,
        variants: { where: { isActive: true }, select: { price: true, oldPrice: true, quantity: true } },
      },
    });
    const { variants, ...own } = p;
    await db.product.update({
      where: { id: productId },
      data: computeDerived({ ...own, activeVariants: variants }),
    });
  }

  // ---- Images ---------------------------------------------------------------

  async imageStats(productId: string, db: DbClient = this.prisma): Promise<{ count: number; nextPosition: number }> {
    const agg = await db.productImage.aggregate({
      where: { productId },
      _count: { _all: true },
      _max: { position: true },
    });
    return { count: agg._count._all, nextPosition: (agg._max.position ?? -1) + 1 };
  }

  createImages(
    productId: string,
    images: { url: string; publicId: string }[],
    startPosition: number,
    db: DbClient,
  ) {
    return db.productImage.createMany({
      data: images.map((img, i) => ({ productId, ...img, position: startPosition + i })),
    });
  }

  findImage(productId: string, imageId: string) {
    return this.prisma.productImage.findFirst({ where: { id: imageId, productId } });
  }

  deleteImage(imageId: string) {
    return this.prisma.productImage.delete({ where: { id: imageId } });
  }

  // ---- Variants -------------------------------------------------------------

  findVariant(productId: string, variantId: string, db: DbClient = this.prisma) {
    return db.productVariant.findFirst({ where: { id: variantId, productId } });
  }

  createVariant(data: Prisma.ProductVariantUncheckedCreateInput, db: DbClient) {
    return db.productVariant.create({ data, select: { id: true, quantity: true } });
  }

  updateVariant(id: string, data: Prisma.ProductVariantUpdateInput, db: DbClient = this.prisma) {
    return db.productVariant.update({ where: { id }, data });
  }

  countVariants(productId: string, db: DbClient) {
    return db.productVariant.count({ where: { productId } });
  }

  countVariantMovements(variantId: string, db: DbClient) {
    return db.inventoryMovement.count({ where: { variantId } });
  }

  deleteVariant(id: string, db: DbClient) {
    return db.productVariant.delete({ where: { id } });
  }
}
