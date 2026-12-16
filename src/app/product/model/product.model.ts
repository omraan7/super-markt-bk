import { Prisma, type ProductUnit } from '@prisma/client';
import { AppError } from '../../../lib/error/AppError/AppError.js';

export const MAX_PRODUCT_IMAGES = 4;

// Units sold in whole numbers cannot have fractional stock.
const WHOLE_UNITS: ReadonlySet<ProductUnit> = new Set<ProductUnit>(['PIECE', 'PACK', 'BOX']);

export function assertQuantityFitsUnit(unit: ProductUnit, quantity: Prisma.Decimal.Value): void {
  if (WHOLE_UNITS.has(unit) && !new Prisma.Decimal(quantity).isInteger()) {
    throw AppError.badRequest(`Quantity must be a whole number for unit ${unit}`);
  }
}

export const isWholeUnit = (unit: ProductUnit) => WHOLE_UNITS.has(unit);

type Money = Prisma.Decimal | number | null | undefined;

/** A valid discount: an old price that is strictly greater than the current price. */
export function isValidDiscount(price: Money, oldPrice: Money): boolean {
  if (price == null || oldPrice == null) return false;
  return new Prisma.Decimal(oldPrice).gt(price);
}

interface PricedItem {
  price: Money;
  oldPrice: Money;
  quantity: Prisma.Decimal | number;
}

export interface DerivedProductFields {
  displayPrice: Prisma.Decimal;
  isDiscounted: boolean;
  inStock: boolean;
}

/**
 * Single source of truth for the denormalized fields.
 * - no variants: the product's own price / discount / stock
 * - variants: minimum price, any discount, any stock, over ACTIVE variants only
 */
export function computeDerived(input: {
  hasVariants: boolean;
  price: Money;
  oldPrice: Money;
  quantity: Prisma.Decimal | number;
  activeVariants: PricedItem[];
}): DerivedProductFields {
  if (!input.hasVariants) {
    return {
      displayPrice: new Prisma.Decimal(input.price ?? 0),
      isDiscounted: isValidDiscount(input.price, input.oldPrice),
      inStock: new Prisma.Decimal(input.quantity).gt(0),
    };
  }

  const prices = input.activeVariants.map((v) => new Prisma.Decimal(v.price ?? 0));
  return {
    displayPrice: prices.length ? Prisma.Decimal.min(...prices) : new Prisma.Decimal(0),
    isDiscounted: input.activeVariants.some((v) => isValidDiscount(v.price, v.oldPrice)),
    inStock: input.activeVariants.some((v) => new Prisma.Decimal(v.quantity).gt(0)),
  };
}

/** Shared visibility rule for products and variants on the storefront. */
export function isVisibleWhenStocked(showWhenOutOfStock: boolean, quantity: Prisma.Decimal): boolean {
  return showWhenOutOfStock || quantity.gt(0);
}
