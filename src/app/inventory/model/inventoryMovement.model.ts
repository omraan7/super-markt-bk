import { Prisma, type MovementType } from '@prisma/client';
import { AppError } from '../../../lib/error/AppError/AppError.js';

/**
 * ADD / REMOVE: `amount` is the change. CORRECTION: `amount` is the new absolute quantity.
 * Never returns a negative quantity.
 */
export function computeNewQuantity(type: MovementType, previous: Prisma.Decimal, amount: number): Prisma.Decimal {
  const value = new Prisma.Decimal(amount);
  switch (type) {
    case 'ADD':
      return previous.plus(value);
    case 'REMOVE': {
      const next = previous.minus(value);
      if (next.isNegative()) {
        throw AppError.badRequest(`Not enough stock. Available: ${previous.toString()}`);
      }
      return next;
    }
    case 'CORRECTION':
      return value;
  }
}
