import { z, type ZodType } from 'zod';
import {
  confirmChangeEmailSchema,
  confirmChangePasswordSchema,
  forgotPasswordSchema,
  loginSchema,
  requestChangeEmailSchema,
  resetPasswordSchema,
} from '../../app/auth/dto/auth.dto.js';
import {
  categoryStatusSchema,
  createCategorySchema,
  updateCategorySchema,
} from '../../app/category/dto/category.dto.js';
import {
  createProductSchema,
  createVariantSchema,
  productFeaturedSchema,
  productStatusSchema,
  updateProductSchema,
  updateVariantSchema,
} from '../../app/product/dto/product.dto.js';
import { adjustStockSchema } from '../../app/inventory/dto/inventory.dto.js';
import { updateStoreSchema } from '../../app/store/dto/store.dto.js';

// The spec is generated from the same Zod schemas the API validates with, so docs cannot drift
// from the real request bodies. Query parameters are described by hand (they use coercion).

type Json = Record<string, unknown>;
interface Param {
  name: string;
  required?: boolean;
  description?: string;
  schema: Json;
}
interface Route {
  method: 'get' | 'post' | 'put' | 'patch' | 'delete';
  path: string; // OpenAPI style: /admin/products/{id}
  tag: string;
  summary: string;
  auth?: boolean;
  body?: ZodType | 'image' | 'images';
  query?: Param[];
  status?: number; // success status (default 200)
  rateLimited?: boolean;
  requestExample?: unknown;
  responseExample?: unknown;
}

const jsonSchema = (schema: ZodType): Json => {
  const out = z.toJSONSchema(schema, { io: 'input', unrepresentable: 'any' }) as Json;
  delete out.$schema;
  return out;
};

const str = { type: 'string' };
const uuid = { type: 'string', format: 'uuid' };
const page: Param[] = [
  { name: 'page', schema: { type: 'integer', minimum: 1, default: 1 } },
  { name: 'limit', schema: { type: 'integer', minimum: 1, maximum: 100, default: 20 } },
];

const id = '/{id}';
const exampleProduct = {
  id: '3f1c2b0e-8c1d-4c8e-9a52-1d2f6a7b9c10',
  name: 'Coca-Cola',
  unit: 'LITER',
  hasVariants: true,
  price: 15,
  oldPrice: null,
  isDiscounted: true,
  inStock: true,
  category: { id: 'b1a5f0f2-6f2e-4f55-8a53-0c9f7c1e2d34', name: 'Drinks' },
  image: 'https://res.cloudinary.com/demo/image/upload/coke.jpg',
  variants: [
    { id: '5d0a8c1e-2b3f-4a6d-9e7c-1f2a3b4c5d6e', name: '1 Liter', price: 15, oldPrice: 20, inStock: true, imageUrl: null },
    { id: '6e1b9d2f-3c4a-4b7e-8f8d-2a3b4c5d6e7f', name: '2 Liters', price: 25, oldPrice: null, inStock: true, imageUrl: null },
  ],
};

const routes: Route[] = [
  // ---- Public --------------------------------------------------------------
  { method: 'get', path: '/categories', tag: 'Storefront', summary: 'List active categories' },
  {
    method: 'get',
    path: '/products',
    tag: 'Storefront',
    summary: 'List products (search, filter, sort, paginate)',
    query: [
      { name: 'search', description: 'Case-insensitive match on product name', schema: str },
      { name: 'categoryId', schema: uuid },
      { name: 'available', description: 'true = only in-stock products', schema: { type: 'string', enum: ['true', 'false'] } },
      { name: 'discounted', description: 'true = only discounted products', schema: { type: 'string', enum: ['true', 'false'] } },
      { name: 'sort', schema: { type: 'string', enum: ['price_asc', 'price_desc'] } },
      ...page,
    ],
    responseExample: {
      success: true,
      data: [exampleProduct],
      meta: { page: 1, limit: 20, total: 1, totalPages: 1 },
    },
  },
  {
    method: 'get',
    path: '/products/featured',
    tag: 'Storefront',
    summary: 'Featured products (admin-defined order)',
    query: [{ name: 'limit', schema: { type: 'integer', minimum: 1, maximum: 50, default: 12 } }],
  },
  { method: 'get', path: '/products/{id}', tag: 'Storefront', summary: 'Product details with images and active variants' },
  { method: 'get', path: '/store', tag: 'Storefront', summary: 'Supermarket contact info and branch details' },

  // ---- Admin auth -----------------------------------------------------------
  {
    method: 'post',
    path: '/admin/auth/login',
    tag: 'Admin auth',
    summary: 'Log in (5 failed attempts / 15 min / IP)',
    body: loginSchema,
    rateLimited: true,
    requestExample: { email: 'admin@example.com', password: 'ChangeMe-Strong-Pass-123' },
    responseExample: {
      success: true,
      data: { token: '<jwt>', admin: { id: 'a1b2c3d4-0000-4000-8000-000000000000', email: 'admin@example.com' } },
    },
  },
  {
    method: 'post',
    path: '/admin/auth/logout',
    tag: 'Admin auth',
    summary: 'Log out (clears the httpOnly login cookie)',
    responseExample: { success: true, data: { message: 'Logged out' } },
  },
  { method: 'get', path: '/admin/auth/me', tag: 'Admin auth', summary: 'Current admin', auth: true },
  {
    method: 'post',
    path: '/admin/auth/forgot-password',
    tag: 'Admin auth',
    summary: 'E-mail a reset code (always returns the same response)',
    body: forgotPasswordSchema,
    rateLimited: true,
  },
  {
    method: 'post',
    path: '/admin/auth/reset-password',
    tag: 'Admin auth',
    summary: 'Reset the password with the e-mailed code',
    body: resetPasswordSchema,
    rateLimited: true,
  },
  {
    method: 'post',
    path: '/admin/auth/change-password/request',
    tag: 'Admin auth',
    summary: 'E-mail a code to the current address',
    auth: true,
    rateLimited: true,
  },
  {
    method: 'post',
    path: '/admin/auth/change-password/confirm',
    tag: 'Admin auth',
    summary: 'Change the password. Returns a new token (old tokens stop working)',
    auth: true,
    body: confirmChangePasswordSchema,
    rateLimited: true,
  },
  {
    method: 'post',
    path: '/admin/auth/change-email/request',
    tag: 'Admin auth',
    summary: 'E-mail a code to the NEW address',
    auth: true,
    body: requestChangeEmailSchema,
    rateLimited: true,
  },
  {
    method: 'post',
    path: '/admin/auth/change-email/confirm',
    tag: 'Admin auth',
    summary: 'Change the e-mail. Returns a new token (old tokens stop working)',
    auth: true,
    body: confirmChangeEmailSchema,
    rateLimited: true,
  },

  // ---- Admin categories -----------------------------------------------------------
  { method: 'get', path: '/admin/categories', tag: 'Admin categories', summary: 'List all categories with product counts', auth: true },
  { method: 'post', path: '/admin/categories', tag: 'Admin categories', summary: 'Create a category', auth: true, status: 201, body: createCategorySchema },
  { method: 'get', path: `/admin/categories${id}`, tag: 'Admin categories', summary: 'Get a category', auth: true },
  { method: 'patch', path: `/admin/categories${id}`, tag: 'Admin categories', summary: 'Update name, description, order or status', auth: true, body: updateCategorySchema },
  { method: 'patch', path: `/admin/categories${id}/status`, tag: 'Admin categories', summary: 'Activate / deactivate', auth: true, body: categoryStatusSchema },
  { method: 'delete', path: `/admin/categories${id}`, tag: 'Admin categories', summary: '409 if the category still has products', auth: true, status: 204 },
  { method: 'put', path: `/admin/categories${id}/image`, tag: 'Admin categories', summary: 'Upload or replace the image (field "image")', auth: true, body: 'image' },
  { method: 'delete', path: `/admin/categories${id}/image`, tag: 'Admin categories', summary: 'Remove the image', auth: true },

  // ---- Admin products -----------------------------------------------------------
  {
    method: 'get',
    path: '/admin/products',
    tag: 'Admin products',
    summary: 'List products (admin view with stock)',
    auth: true,
    query: [
      { name: 'search', schema: str },
      { name: 'categoryId', schema: uuid },
      { name: 'isActive', schema: { type: 'string', enum: ['true', 'false'] } },
      { name: 'archived', description: 'true = list archived products', schema: { type: 'string', enum: ['true', 'false'], default: 'false' } },
      ...page,
    ],
  },
  {
    method: 'post',
    path: '/admin/products',
    tag: 'Admin products',
    summary: 'Create a product (simple, or with variants)',
    auth: true,
    status: 201,
    body: createProductSchema,
    requestExample: {
      name: 'Rice',
      categoryId: 'b1a5f0f2-6f2e-4f55-8a53-0c9f7c1e2d34',
      unit: 'KG',
      variants: [
        { name: '1 KG', sku: 'RICE-1', price: 30, oldPrice: 35, quantity: 50 },
        { name: '5 KG', sku: 'RICE-5', price: 140, quantity: 20 },
      ],
    },
  },
  { method: 'get', path: `/admin/products${id}`, tag: 'Admin products', summary: 'Get a product', auth: true },
  { method: 'patch', path: `/admin/products${id}`, tag: 'Admin products', summary: 'Update a product', auth: true, body: updateProductSchema },
  { method: 'delete', path: `/admin/products${id}`, tag: 'Admin products', summary: 'Archive (soft delete)', auth: true },
  { method: 'post', path: `/admin/products${id}/restore`, tag: 'Admin products', summary: 'Restore an archived product', auth: true },
  { method: 'patch', path: `/admin/products${id}/status`, tag: 'Admin products', summary: 'Activate / deactivate', auth: true, body: productStatusSchema },
  { method: 'patch', path: `/admin/products${id}/featured`, tag: 'Admin products', summary: 'Set featured flag and display order', auth: true, body: productFeaturedSchema },
  { method: 'post', path: `/admin/products${id}/images`, tag: 'Admin products', summary: 'Add up to 4 images in total (field "images")', auth: true, status: 201, body: 'images' },
  { method: 'delete', path: `/admin/products${id}/images/{imageId}`, tag: 'Admin products', summary: 'Delete an image', auth: true },
  { method: 'post', path: `/admin/products${id}/variants`, tag: 'Admin products', summary: 'Add a variant', auth: true, status: 201, body: createVariantSchema },
  { method: 'patch', path: `/admin/products${id}/variants/{variantId}`, tag: 'Admin products', summary: 'Update a variant (stock changes go through inventory)', auth: true, body: updateVariantSchema },
  { method: 'delete', path: `/admin/products${id}/variants/{variantId}`, tag: 'Admin products', summary: 'Delete a variant (not allowed if it has stock history or is the last one)', auth: true },
  { method: 'put', path: `/admin/products${id}/variants/{variantId}/image`, tag: 'Admin products', summary: 'Upload or replace the variant image', auth: true, body: 'image' },
  { method: 'delete', path: `/admin/products${id}/variants/{variantId}/image`, tag: 'Admin products', summary: 'Remove the variant image', auth: true },

  // ---- Admin inventory ----------------------------------------------------------
  {
    method: 'post',
    path: '/admin/inventory/adjust',
    tag: 'Admin inventory',
    summary: 'Add / remove stock or correct the quantity',
    auth: true,
    status: 201,
    body: adjustStockSchema,
    requestExample: { variantId: '9c2d1f4e-7a3b-4c55-8e21-5b6a7c8d9e0f', type: 'ADD', quantity: 24, reason: 'Delivery from supplier' },
  },
  {
    method: 'get',
    path: '/admin/inventory/movements',
    tag: 'Admin inventory',
    summary: 'Stock movement history',
    auth: true,
    query: [
      { name: 'productId', description: 'Includes the product’s variants', schema: uuid },
      { name: 'variantId', schema: uuid },
      { name: 'type', schema: { type: 'string', enum: ['ADD', 'REMOVE', 'CORRECTION'] } },
      { name: 'from', schema: { type: 'string', format: 'date-time' } },
      { name: 'to', schema: { type: 'string', format: 'date-time' } },
      ...page,
    ],
  },

  // ---- Admin store -------------------------------------------------------------
  { method: 'get', path: '/admin/store', tag: 'Admin store', summary: 'Get store settings', auth: true },
  { method: 'put', path: '/admin/store', tag: 'Admin store', summary: 'Update store settings (only the fields you send)', auth: true, body: updateStoreSchema },
  { method: 'put', path: '/admin/store/{kind}', tag: 'Admin store', summary: 'Upload logo or cover (kind = logo | cover)', auth: true, body: 'image' },
  { method: 'delete', path: '/admin/store/{kind}', tag: 'Admin store', summary: 'Remove logo or cover', auth: true },
];

const errorResponse = (description: string) => ({
  description,
  content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } },
});

function pathParams(path: string): Json[] {
  return [...path.matchAll(/\{(\w+)\}/g)].map((m) => ({
    name: m[1],
    in: 'path',
    required: true,
    schema: m[1] === 'kind' ? { type: 'string', enum: ['logo', 'cover'] } : uuid,
  }));
}

function buildOperation(r: Route): Json {
  const status = r.status ?? 200;
  const parameters = [
    ...pathParams(r.path),
    ...(r.query ?? []).map((q) => ({ name: q.name, in: 'query', required: q.required ?? false, description: q.description, schema: q.schema })),
  ];

  const op: Json = {
    operationId: `${r.method}${r.path.replace(/\{(\w+)\}/g, '_$1').replace(/[^A-Za-z0-9_]+/g, '_')}`,
    tags: [r.tag],
    summary: r.summary,
    ...(parameters.length > 0 && { parameters }),
    security: r.auth ? [{ bearerAuth: [] }, { cookieAuth: [] }] : [], // [] = explicitly public
  };

  if (r.body === 'image' || r.body === 'images') {
    const field = r.body === 'image' ? { type: 'string', format: 'binary' } : { type: 'array', items: { type: 'string', format: 'binary' } };
    op.requestBody = {
      required: true,
      content: { 'multipart/form-data': { schema: { type: 'object', required: [r.body], properties: { [r.body]: field } } } },
    };
  } else if (r.body) {
    op.requestBody = {
      required: true,
      content: {
        'application/json': { schema: jsonSchema(r.body), ...(r.requestExample !== undefined && { example: r.requestExample }) },
      },
    };
  }

  const responses: Record<string, unknown> =
    status === 204
      ? { 204: { description: 'Deleted' } }
      : {
          [status]: {
            description: 'Success',
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/Success' },
                ...(r.responseExample !== undefined && { example: r.responseExample }),
              },
            },
          },
        };

  if (r.body || r.query) responses['400'] = errorResponse('Validation failed');
  if (r.auth) responses['401'] = errorResponse('Missing, invalid or expired token');
  if (r.path.includes('{')) responses['404'] = errorResponse('Not found');
  if (r.rateLimited) responses['429'] = errorResponse('Rate limit exceeded');
  op.responses = responses;
  return op;
}

export function buildOpenApiSpec(): Json {
  const paths: Record<string, Record<string, unknown>> = {};
  for (const r of routes) {
    (paths[r.path] ??= {})[r.method] = buildOperation(r);
  }

  return {
    openapi: '3.1.0',
    info: {
      title: 'Supermarket API',
      version: '1.0.0',
      description:
        'Catalog backend for a single-branch supermarket (Egypt). Prices are in EGP. ' +
        'All responses use { success, data, meta? } or { success: false, error: { code, message, details? } }.',
    },
    servers: [{ url: '/api/v1' }],
    tags: ['Storefront', 'Admin auth', 'Admin categories', 'Admin products', 'Admin inventory', 'Admin store'].map((name) => ({ name })),
    paths,
    components: {
      securitySchemes: {
        bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' },
        cookieAuth: { type: 'apiKey', in: 'cookie', name: 'sm_token' },
      },
      schemas: {
        Success: {
          type: 'object',
          required: ['success', 'data'],
          properties: {
            success: { type: 'boolean', const: true },
            data: {},
            meta: {
              type: 'object',
              properties: {
                page: { type: 'integer' },
                limit: { type: 'integer' },
                total: { type: 'integer' },
                totalPages: { type: 'integer' },
              },
            },
          },
        },
        Error: {
          type: 'object',
          required: ['success', 'error'],
          properties: {
            success: { type: 'boolean', const: false },
            error: {
              type: 'object',
              required: ['code', 'message'],
              properties: { code: str, message: str, details: {} },
            },
          },
        },
      },
    },
  };
}

