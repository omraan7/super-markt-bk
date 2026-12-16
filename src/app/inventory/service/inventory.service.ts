import type { Prisma } from '@prisma/client';
import { inject, injectable } from 'tsyringe';
import { TOKENS } from '../../../lib/di/tokenSingleton.js';
import { AppError } from '../../../lib/error/AppError/AppError.js';
import { buildMeta } from '../../../lib/validation/validation.js';
import { assertQuantityFitsUnit } from '../../product/model/product.model.js';
import type { ProductRepo } from '../../product/repo/product.repo.js';
import type { InventoryRepo, MovementRow } from '../repo/inventory.repo.js';
import { computeNewQuantity } from '../model/inventoryMovement.model.js';
import type { MovementFilters, MovementView } from '../inventoryInterface/inventory.interface.js';
import type { AdjustStockDto } from '../dto/inventory.dto.js';

function toView(m: MovementRow): MovementView {
  return {
    id: m.id,
    type: m.type,
    previousQty: m.previousQty.toNumber(),
    newQty: m.newQty.toNumber(),
    diff: m.diff.toNumber(),
    reason: m.reason,
    adminId: m.adminId,
    createdAt: m.createdAt,
    product: m.product,
    variant: m.variant
      ? { id: m.variant.id, name: m.variant.name, productId: m.variant.product.id, productName: m.variant.product.name }
      : null,
  };
}

@injectable()
export class InventoryService {
  constructor(
    @inject(TOKENS.InventoryRepo) private readonly repo: InventoryRepo,
    @inject(TOKENS.ProductRepo) private readonly productRepo: ProductRepo,
  ) {}

  /**
   * Stock change + movement record + product denormalized fields, all in ONE transaction.
   * Inventory only changes through this method (and the initial stock at creation): never from customers.
   */
  async adjust(adminId: string, dto: AdjustStockDto): Promise<MovementView> {
    return this.repo.transaction(async (tx) => {
      let productId: string;
      let previous: Prisma.Decimal;
      let unit;

      if (dto.productId) {
        const product = await this.repo.findProductStock(dto.productId, tx);
        if (!product) throw AppError.notFound('Product not found');
        if (product.archivedAt) throw AppError.conflict('Product is archived');
        if (product.hasVariants) {
          throw AppError.badRequest('This product has variants. Adjust the stock of a variant instead');
        }
        productId = product.id;
        previous = product.quantity;
        unit = product.unit;
      } else {
        const variant = await this.repo.findVariantStock(dto.variantId as string, tx);
        if (!variant) throw AppError.notFound('Variant not found');
        if (variant.product.archivedAt) throw AppError.conflict('Product is archived');
        productId = variant.productId;
        previous = variant.quantity;
        unit = variant.product.unit;
      }

      const next = computeNewQuantity(dto.type, previous, dto.quantity);
      assertQuantityFitsUnit(unit, next);

      const applied = dto.productId
        ? await this.repo.setProductQuantity(dto.productId, previous, next, tx)
        : await this.repo.setVariantQuantity(dto.variantId as string, previous, next, tx);
      if (!applied) throw AppError.conflict('Stock was changed by someone else. Please retry');

      const movement = await this.repo.createMovement(
        {
          productId: dto.productId ?? null,
          variantId: dto.variantId ?? null,
          type: dto.type,
          previousQty: previous,
          newQty: next,
          diff: next.minus(previous),
          reason: dto.reason,
          adminId,
        },
        tx,
      );

      await this.productRepo.recalculateDerived(productId, tx);
      return toView(movement);
    });
  }

  async listMovements(filters: MovementFilters) {
    const { rows, total } = await this.repo.listMovements(filters);
    return { items: rows.map(toView), meta: buildMeta(filters.page, filters.limit, total) };
  }
}
