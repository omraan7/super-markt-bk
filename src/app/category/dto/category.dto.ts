import { z } from 'zod';

const name = z.string().trim().min(1).max(100);
const description = z.string().trim().max(1000);
const displayOrder = z.number().int().min(0).max(100_000);

export const createCategorySchema = z.object({
  name,
  description: description.nullable().optional(),
  displayOrder: displayOrder.default(0),
  isActive: z.boolean().default(true),
});

export const updateCategorySchema = z
  .object({
    name: name.optional(),
    description: description.nullable().optional(),
    displayOrder: displayOrder.optional(),
    isActive: z.boolean().optional(),
  })
  .refine((v) => Object.keys(v).length > 0, 'At least one field is required');

export const categoryStatusSchema = z.object({ isActive: z.boolean() });

export type CreateCategoryDto = z.infer<typeof createCategorySchema>;
export type UpdateCategoryDto = z.infer<typeof updateCategorySchema>;
