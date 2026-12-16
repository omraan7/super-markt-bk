import { Prisma } from '@prisma/client';
import { inject, injectable } from 'tsyringe';
import type { DbClient } from '../../../lib/db/database.js';
import { TOKENS } from '../../../lib/di/tokenSingleton.js';
import { AppError } from '../../../lib/error/AppError/AppError.js';
import { buildMeta } from '../../../lib/validation/validation.js';
import type { ImageService, UploadedImage } from '../../../pkg/storage/image.interface.js';
import type {
  AdminRow,
  ProductRepo,
  PublicDetailRow,
  PublicListRow,
  WritableProduct,
} from '../repo/product.repo.js';
import {
  MAX_PRODUCT_IMAGES,
  assertQuantityFitsUnit,
  isVisibleWhenStocked,
  isWholeUnit,
} from '../model/product.model.js';
import type {
  AdminProduct,
  AdminProductFilters,
  PublicProductDetail,
  PublicProductFilters,
  PublicProductListItem,
  PublicVariant,
} from '../productInterface/product.interface.js';
import type {
  CreateProductDto,
  CreateVariantDto,
  ProductFeaturedDto,
  UpdateProductDto,
  UpdateVariantDto,
} from '../dto/product.dto.js';

const num = (d: Prisma.Decimal) => d.toNumber();
const numOrNull = (d: Prisma.Decimal | null) => (d ? d.toNumber() : null);

// ---- Mappers (pure, no queries) ---------------------------------------------------

function toPublicListItem(row: PublicListRow): PublicProductListItem {
  const variants: PublicVariant[] = row.variants
    .filter((v) => isVisibleWhenStocked(row.showWhenOutOfStock, v.quantity))
    .map((v) => ({
      id: v.id,
      name: v.name,
      price: num(v.price),
      oldPrice: numOrNull(v.oldPrice),
      inStock: v.quantity.gt(0),
      imageUrl: v.imageUrl,
    }));

  return {
    id: row.id,
    name: row.name,
    unit: row.unit,
    hasVariants: row.hasVariants,
    price: row.hasVariants ? num(row.displayPrice) : num(row.price ?? row.displayPrice),
    oldPrice: row.hasVariants ? null : numOrNull(row.oldPrice),
    isDiscounted: row.isDiscounted,
    inStock: row.inStock,
    category: row.category,
    image: row.images[0]?.url ?? null,
    variants,
  };
}

function toPublicDetail(row: PublicDetailRow): PublicProductDetail {
  return {
    ...toPublicListItem(row as unknown as PublicListRow),
    image: row.images[0]?.url ?? null,
    description: row.description,
    sku: row.sku,
    barcode: row.barcode,
    images: row.images,
  };
}

function toAdminProduct(row: AdminRow): AdminProduct {
  return {
    ...row,
    price: numOrNull(row.price),
    oldPrice: numOrNull(row.oldPrice),
    quantity: num(row.quantity),
    displayPrice: num(row.displayPrice),
    variants: row.variants.map((v) => ({
      ...v,
      price: num(v.price),
      oldPrice: numOrNull(v.oldPrice),
      quantity: num(v.quantity),
    })),
  };
}

@injectable()
export class ProductService {
  constructor(
    @inject(TOKENS.ProductRepo) private readonly repo: ProductRepo,
    @inject(TOKENS.Image) private readonly images: ImageService,
  ) {}

  // ==== Public ===================================================================

  async listPublic(filters: PublicProductFilters) {
    const { rows, total } = await this.repo.listPublic(filters);
    return { items: rows.map(toPublicListItem), meta: buildMeta(filters.page, filters.limit, total) };
  }

  async listFeatured(limit: number) {
    return (await this.repo.listFeatured(limit)).map(toPublicListItem);
  }

  async getPublic(id: string): Promise<PublicProductDetail> {
    const row = await this.repo.findPublicById(id);
    if (!row) throw AppError.notFound('Product not found');
    return toPublicDetail(row);
  }

  // ==== Admin: read ==============================================================

  async listAdmin(filters: AdminProductFilters) {
    const { rows, total } = await this.repo.listAdmin(filters);
    return { items: rows.map(toAdminProduct), meta: buildMeta(filters.page, filters.limit, total) };
  }

  async getAdmin(id: string): Promise<AdminProduct> {
    const row = await this.repo.findAdminById(id);
    if (!row) throw AppError.notFound('Product not found');
    return toAdminProduct(row);
  }

  // ==== Admin: helpers ===========================================================

  /** Loads a product for modification: 404 if missing, 409 if archived. */
  private async getWritable(id: string): Promise<WritableProduct> {
    const product = await this.repo.findForWrite(id);
    if (!product) throw AppError.notFound('Product not found');
    if (product.archivedAt) throw AppError.conflict('Product is archived. Restore it first');
    return product;
  }

  private async assertCategory(categoryId: string) {
    if (!(await this.repo.categoryExists(categoryId))) throw AppError.badRequest('Category does not exist');
  }

  private async assertSkusFree(
    skus: string[],
    exclude: { productId?: string; variantId?: string },
    db: DbClient,
  ) {
    if (await this.repo.skuTaken(skus, exclude, db)) throw AppError.conflict('SKU is already in use');
  }

  // ==== Admin: products ==========================================================

  async create(adminId: string, dto: CreateProductDto): Promise<AdminProduct> {
    await this.assertCategory(dto.categoryId);

    const variants = dto.variants;
    if (variants) {
      variants.forEach((v) => assertQuantityFitsUnit(dto.unit, v.quantity));
    } else {
      assertQuantityFitsUnit(dto.unit, dto.quantity ?? 0);
    }

    const base: Prisma.ProductCreateInput = {
      name: dto.name,
      description: dto.description ?? null,
      category: { connect: { id: dto.categoryId } },
      unit: dto.unit,
      isActive: dto.isActive,
      showWhenOutOfStock: dto.showWhenOutOfStock,
      hasVariants: variants !== undefined,
      ...(variants
        ? {
            variants: {
              create: variants.map((v) => ({
                name: v.name,
                sku: v.sku,
                price: v.price,
                oldPrice: v.oldPrice ?? null,
                quantity: v.quantity,
                isActive: v.isActive,
              })),
            },
          }
        : {
            sku: dto.sku,
            barcode: dto.barcode,
            price: dto.price,
            oldPrice: dto.oldPrice ?? null,
            quantity: dto.quantity ?? 0,
          }),
    };

    const id = await this.repo.transaction(async (tx) => {
      await this.assertSkusFree(variants ? variants.map((v) => v.sku) : [dto.sku as string], {}, tx);

      const product = await this.repo.create(base, tx);

      // Initial stock is recorded like any other stock change (one batch insert).
      const movements: Prisma.InventoryMovementCreateManyInput[] = [];
      const initial = (qty: Prisma.Decimal) => ({
        type: 'ADD' as const,
        previousQty: 0,
        newQty: qty,
        diff: qty,
        reason: 'Initial stock',
        adminId,
      });
      if (product.quantity.gt(0)) movements.push({ productId: product.id, ...initial(product.quantity) });
      for (const v of product.variants) {
        if (v.quantity.gt(0)) movements.push({ variantId: v.id, ...initial(v.quantity) });
      }
      if (movements.length > 0) await this.repo.createInitialMovements(movements, tx);

      await this.repo.recalculateDerived(product.id, tx);
      return product.id;
    });

    return this.getAdmin(id);
  }

  async update(id: string, dto: UpdateProductDto): Promise<AdminProduct> {
    const existing = await this.getWritable(id);
    if (dto.categoryId) await this.assertCategory(dto.categoryId);

    if (existing.hasVariants) {
      const forbidden = (['price', 'oldPrice', 'sku', 'barcode'] as const).filter((f) => dto[f] !== undefined);
      if (forbidden.length > 0) {
        throw AppError.badRequest(`Product has variants. Set ${forbidden.join(', ')} on the variants instead`);
      }
    } else {
      // Validate the discount against the merged values.
      const price = dto.price ?? (existing.price ? existing.price.toNumber() : undefined);
      const oldPrice = dto.oldPrice === undefined ? numOrNull(existing.oldPrice) : dto.oldPrice;
      if (price !== undefined && oldPrice !== null && oldPrice <= price) {
        throw AppError.badRequest('oldPrice must be greater than price');
      }
    }

    // Changing to a whole-number unit requires whole-number stock everywhere.
    if (dto.unit && isWholeUnit(dto.unit)) {
      const quantities = [existing.quantity, ...existing.variants.map((v) => v.quantity)];
      quantities.forEach((q) => assertQuantityFitsUnit(dto.unit!, q));
    }

    const { categoryId, ...rest } = dto;
    const data: Prisma.ProductUpdateInput = {
      ...rest,
      ...(categoryId && { category: { connect: { id: categoryId } } }),
    };

    await this.repo.transaction(async (tx) => {
      if (dto.sku) await this.assertSkusFree([dto.sku], { productId: id }, tx);
      await this.repo.update(id, data, tx);
      await this.repo.recalculateDerived(id, tx);
    });
    return this.getAdmin(id);
  }

  async archive(id: string): Promise<AdminProduct> {
    const product = await this.repo.findForWrite(id);
    if (!product) throw AppError.notFound('Product not found');
    if (!product.archivedAt) {
      await this.repo.update(id, {
        archivedAt: new Date(),
        isActive: false,
        isFeatured: false,
        featuredOrder: null,
      });
    }
    return this.getAdmin(id);
  }

  /** Brings an archived product back (it stays inactive until the admin activates it). */
  async restore(id: string): Promise<AdminProduct> {
    if (!(await this.repo.findForWrite(id))) throw AppError.notFound('Product not found');
    await this.repo.update(id, { archivedAt: null });
    return this.getAdmin(id);
  }

  async setStatus(id: string, isActive: boolean): Promise<AdminProduct> {
    await this.getWritable(id);
    await this.repo.update(id, { isActive });
    return this.getAdmin(id);
  }

  async setFeatured(id: string, dto: ProductFeaturedDto): Promise<AdminProduct> {
    await this.getWritable(id);
    await this.repo.update(id, {
      isFeatured: dto.isFeatured,
      featuredOrder: dto.isFeatured ? (dto.featuredOrder ?? null) : null,
    });
    return this.getAdmin(id);
  }

  // ==== Admin: product images ======================================================

  async addImages(id: string, files: Buffer[]): Promise<AdminProduct> {
    await this.getWritable(id);
    const current = await this.repo.imageStats(id);
    if (current.count + files.length > MAX_PRODUCT_IMAGES) {
      throw AppError.badRequest(`A product can have at most ${MAX_PRODUCT_IMAGES} images (it has ${current.count})`);
    }

    // Upload first; if any upload or the DB write fails, remove everything uploaded in this call.
    const results = await Promise.allSettled(files.map((f) => this.images.upload(f, 'products')));
    const uploaded = results.flatMap((r) => (r.status === 'fulfilled' ? [r.value] : []));
    const failed = results.find((r): r is PromiseRejectedResult => r.status === 'rejected');
    if (failed) {
      await this.images.deleteMany(uploaded.map((u) => u.publicId));
      throw failed.reason;
    }

    try {
      await this.repo.transaction(async (tx) => {
        const stats = await this.repo.imageStats(id, tx); // re-check inside the transaction
        if (stats.count + uploaded.length > MAX_PRODUCT_IMAGES) {
          throw AppError.badRequest(`A product can have at most ${MAX_PRODUCT_IMAGES} images`);
        }
        await this.repo.createImages(id, uploaded, stats.nextPosition, tx);
      });
    } catch (error) {
      await this.images.deleteMany(uploaded.map((u) => u.publicId));
      throw error;
    }
    return this.getAdmin(id);
  }

  async removeImage(id: string, imageId: string): Promise<AdminProduct> {
    await this.getWritable(id);
    const image = await this.repo.findImage(id, imageId);
    if (!image) throw AppError.notFound('Image not found');
    await this.repo.deleteImage(imageId);
    await this.images.delete(image.publicId); // after the DB commit
    return this.getAdmin(id);
  }

  // ==== Admin: variants ==========================================================

  private async getWritableVariantProduct(id: string): Promise<WritableProduct> {
    const product = await this.getWritable(id);
    if (!product.hasVariants) {
      throw AppError.badRequest('This product was created without variants');
    }
    return product;
  }

  async createVariant(adminId: string, productId: string, dto: CreateVariantDto): Promise<AdminProduct> {
    const product = await this.getWritableVariantProduct(productId);
    assertQuantityFitsUnit(product.unit, dto.quantity);

    await this.repo.transaction(async (tx) => {
      await this.assertSkusFree([dto.sku], {}, tx);
      const variant = await this.repo.createVariant(
        {
          productId,
          name: dto.name,
          sku: dto.sku,
          price: dto.price,
          oldPrice: dto.oldPrice ?? null,
          quantity: dto.quantity,
          isActive: dto.isActive,
        },
        tx,
      );
      if (variant.quantity.gt(0)) {
        await this.repo.createInitialMovements(
          [
            {
              variantId: variant.id,
              type: 'ADD',
              previousQty: 0,
              newQty: variant.quantity,
              diff: variant.quantity,
              reason: 'Initial stock',
              adminId,
            },
          ],
          tx,
        );
      }
      await this.repo.recalculateDerived(productId, tx);
    });
    return this.getAdmin(productId);
  }

  async updateVariant(productId: string, variantId: string, dto: UpdateVariantDto): Promise<AdminProduct> {
    await this.getWritableVariantProduct(productId);
    const variant = await this.repo.findVariant(productId, variantId);
    if (!variant) throw AppError.notFound('Variant not found');

    const price = dto.price ?? variant.price.toNumber();
    const oldPrice = dto.oldPrice === undefined ? numOrNull(variant.oldPrice) : dto.oldPrice;
    if (oldPrice !== null && oldPrice <= price) throw AppError.badRequest('oldPrice must be greater than price');

    await this.repo.transaction(async (tx) => {
      if (dto.sku) await this.assertSkusFree([dto.sku], { variantId }, tx);
      await this.repo.updateVariant(variantId, dto, tx);
      await this.repo.recalculateDerived(productId, tx);
    });
    return this.getAdmin(productId);
  }

  async deleteVariant(productId: string, variantId: string): Promise<AdminProduct> {
    await this.getWritableVariantProduct(productId);
    const variant = await this.repo.findVariant(productId, variantId);
    if (!variant) throw AppError.notFound('Variant not found');

    await this.repo.transaction(async (tx) => {
      if ((await this.repo.countVariants(productId, tx)) <= 1) {
        throw AppError.badRequest('A product with variants needs at least one variant. Deactivate or archive the product instead');
      }
      if ((await this.repo.countVariantMovements(variantId, tx)) > 0) {
        throw AppError.conflict('This variant has stock history and cannot be deleted. Deactivate it instead');
      }
      await this.repo.deleteVariant(variantId, tx);
      await this.repo.recalculateDerived(productId, tx);
    });
    await this.images.delete(variant.imagePublicId);
    return this.getAdmin(productId);
  }

  async setVariantImage(productId: string, variantId: string, file: Buffer): Promise<AdminProduct> {
    await this.getWritableVariantProduct(productId);
    const variant = await this.repo.findVariant(productId, variantId);
    if (!variant) throw AppError.notFound('Variant not found');

    const uploaded: UploadedImage = await this.images.upload(file, 'variants');
    try {
      await this.repo.updateVariant(variantId, { imageUrl: uploaded.url, imagePublicId: uploaded.publicId });
    } catch (error) {
      await this.images.delete(uploaded.publicId);
      throw error;
    }
    await this.images.delete(variant.imagePublicId);
    return this.getAdmin(productId);
  }

  async removeVariantImage(productId: string, variantId: string): Promise<AdminProduct> {
    await this.getWritableVariantProduct(productId);
    const variant = await this.repo.findVariant(productId, variantId);
    if (!variant) throw AppError.notFound('Variant not found');
    await this.repo.updateVariant(variantId, { imageUrl: null, imagePublicId: null });
    await this.images.delete(variant.imagePublicId);
    return this.getAdmin(productId);
  }
}
