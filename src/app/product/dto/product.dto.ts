import { z } from 'zod';
import { booleanQuery, moneySchema, paginationQuery, quantitySchema } from '../../../lib/validation/validation.js';

const unit = z.enum(['PIECE', 'PACK', 'BOX', 'KG', 'GRAM', 'LITER']);
const name = z.string().trim().min(1).max(200);
const description = z.string().trim().max(5000);
const sku = z.string().trim().min(1).max(64);
const barcode = z.string().trim().min(1).max(64);

const oldPriceIsHigher = (v: { price?: number; oldPrice?: number | null }) =>
  v.oldPrice == null || v.price == null || v.oldPrice > v.price;
const OLD_PRICE_MESSAGE = 'oldPrice must be greater than price';

// ---- Variants ---------------------------------------------------------------

export const createVariantSchema = z
  .object({
    name: z.string().trim().min(1).max(100),
    sku,
    price: moneySchema,
    oldPrice: moneySchema.nullable().optional(),
    quantity: quantitySchema.default(0), // initial stock (recorded as an inventory movement)
    isActive: z.boolean().default(true),
  })
  .refine(oldPriceIsHigher, { message: OLD_PRICE_MESSAGE, path: ['oldPrice'] });

export const updateVariantSchema = z
  .object({
    name: z.string().trim().min(1).max(100),
    sku,
    price: moneySchema,
    oldPrice: moneySchema.nullable(),
    isActive: z.boolean(),
  })
  .partial()
  .refine((v) => Object.keys(v).length > 0, 'At least one field is required')
  .refine(oldPriceIsHigher, { message: OLD_PRICE_MESSAGE, path: ['oldPrice'] });

// ---- Products ---------------------------------------------------------------

export const createProductSchema = z
  .object({
    name,
    description: description.nullable().optional(),
    categoryId: z.uuid(),
    unit: unit.default('PIECE'),
    isActive: z.boolean().default(true),
    showWhenOutOfStock: z.boolean().default(true),
    // Simple product (no variants)
    sku: sku.optional(),
    barcode: barcode.optional(),
    price: moneySchema.optional(),
    oldPrice: moneySchema.nullable().optional(),
    quantity: quantitySchema.optional(), // initial stock
    // Product with variants: price, SKU and stock live on the variants
    variants: z.array(createVariantSchema).min(1).max(50).optional(),
  })
  .superRefine((v, ctx) => {
    const fail = (message: string, path: string) => ctx.addIssue({ code: 'custom', message, path: [path] });

    if (v.variants) {
      const parentFields = ['sku', 'barcode', 'price', 'oldPrice', 'quantity'] as const;
      for (const field of parentFields) {
        if (v[field] !== undefined) fail('Not allowed on a product with variants; set it on the variants', field);
      }
      if (new Set(v.variants.map((x) => x.sku)).size !== v.variants.length) fail('Variant SKUs must be unique', 'variants');
      if (new Set(v.variants.map((x) => x.name.toLowerCase())).size !== v.variants.length) {
        fail('Variant names must be unique', 'variants');
      }
    } else {
      if (!v.sku) fail('sku is required for a product without variants', 'sku');
      if (v.price === undefined) fail('price is required for a product without variants', 'price');
      if (!oldPriceIsHigher(v)) fail(OLD_PRICE_MESSAGE, 'oldPrice');
    }
  });

export const updateProductSchema = z
  .object({
    name,
    description: description.nullable(),
    categoryId: z.uuid(),
    unit,
    isActive: z.boolean(),
    showWhenOutOfStock: z.boolean(),
    sku,
    barcode: barcode.nullable(),
    price: moneySchema,
    oldPrice: moneySchema.nullable(),
  })
  .partial()
  .refine((v) => Object.keys(v).length > 0, 'At least one field is required')
  .refine(oldPriceIsHigher, { message: OLD_PRICE_MESSAGE, path: ['oldPrice'] });

export const productStatusSchema = z.object({ isActive: z.boolean() });

export const productFeaturedSchema = z.object({
  isFeatured: z.boolean(),
  featuredOrder: z.number().int().min(0).max(100_000).nullable().optional(),
});

// ---- Params & queries -----------------------------------------------------------

export const productImageParams = z.object({ id: z.uuid(), imageId: z.uuid() });
export const variantParams = z.object({ id: z.uuid(), variantId: z.uuid() });

const search = z.string().trim().min(1).max(100);

export const publicProductsQuery = z.object({
  search: search.optional(),
  categoryId: z.uuid().optional(),
  available: booleanQuery.optional(),
  discounted: booleanQuery.optional(),
  sort: z.enum(['price_asc', 'price_desc']).optional(),
  ...paginationQuery,
});

export const featuredQuery = z.object({ limit: z.coerce.number().int().min(1).max(50).default(12) });

export const adminProductsQuery = z.object({
  search: search.optional(),
  categoryId: z.uuid().optional(),
  isActive: booleanQuery.optional(),
  archived: booleanQuery.default(false),
  ...paginationQuery,
});

export type CreateProductDto = z.infer<typeof createProductSchema>;
export type UpdateProductDto = z.infer<typeof updateProductSchema>;
export type CreateVariantDto = z.infer<typeof createVariantSchema>;
export type UpdateVariantDto = z.infer<typeof updateVariantSchema>;
export type ProductFeaturedDto = z.infer<typeof productFeaturedSchema>;
