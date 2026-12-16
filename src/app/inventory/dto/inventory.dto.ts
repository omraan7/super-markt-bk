import { z } from 'zod';
import { paginationQuery, quantitySchema } from '../../../lib/validation/validation.js';

const movementType = z.enum(['ADD', 'REMOVE', 'CORRECTION']);

export const adjustStockSchema = z
  .object({
    productId: z.uuid().optional(),
    variantId: z.uuid().optional(),
    type: movementType,
    // ADD / REMOVE: amount to add or remove. CORRECTION: the new total quantity.
    quantity: quantitySchema,
    reason: z.string().trim().min(3).max(200),
  })
  .refine((v) => (v.productId === undefined) !== (v.variantId === undefined), {
    message: 'Provide exactly one of productId or variantId',
    path: ['productId'],
  })
  .refine((v) => v.type === 'CORRECTION' || v.quantity > 0, {
    message: 'quantity must be greater than 0 for ADD and REMOVE',
    path: ['quantity'],
  });

export const movementsQuery = z.object({
  productId: z.uuid().optional(),
  variantId: z.uuid().optional(),
  type: movementType.optional(),
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
  ...paginationQuery,
});

export type AdjustStockDto = z.infer<typeof adjustStockSchema>;
