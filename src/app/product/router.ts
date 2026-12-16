import { Router } from 'express';
import type { DependencyContainer } from 'tsyringe';
import { createAuthMiddleware } from '../../lib/middleware/auth.middleware.js';
import { uploadImages, uploadSingleImage } from '../../lib/middleware/upload.js';
import { asyncHandler } from '../../lib/utils/asyncHandler.js';
import { idParams, validate } from '../../lib/validation/validation.js';
import { ProductController } from './controller/product.controller.js';
import {
  adminProductsQuery,
  createProductSchema,
  createVariantSchema,
  featuredQuery,
  productFeaturedSchema,
  productImageParams,
  productStatusSchema,
  publicProductsQuery,
  updateProductSchema,
  updateVariantSchema,
  variantParams,
} from './dto/product.dto.js';
import { MAX_PRODUCT_IMAGES } from './model/product.model.js';

export function createProductRouter(container: DependencyContainer): Router {
  const router = Router();
  const c = container.resolve(ProductController);

  // Public. "/featured" must be declared before "/:id".
  router.get('/products/featured', validate({ query: featuredQuery }), asyncHandler(c.featured));
  router.get('/products', validate({ query: publicProductsQuery }), asyncHandler(c.listPublic));
  router.get('/products/:id', validate({ params: idParams }), asyncHandler(c.getPublic));

  // Admin
  const admin = Router();
  admin.use(createAuthMiddleware(container));

  admin.get('/', validate({ query: adminProductsQuery }), asyncHandler(c.listAdmin));
  admin.post('/', validate({ body: createProductSchema }), asyncHandler(c.create));
  admin.get('/:id', validate({ params: idParams }), asyncHandler(c.getAdmin));
  admin.patch('/:id', validate({ params: idParams, body: updateProductSchema }), asyncHandler(c.update));
  admin.delete('/:id', validate({ params: idParams }), asyncHandler(c.archive));
  admin.post('/:id/restore', validate({ params: idParams }), asyncHandler(c.restore));
  admin.patch('/:id/status', validate({ params: idParams, body: productStatusSchema }), asyncHandler(c.setStatus));
  admin.patch(
    '/:id/featured',
    validate({ params: idParams, body: productFeaturedSchema }),
    asyncHandler(c.setFeatured),
  );

  admin.post(
    '/:id/images',
    validate({ params: idParams }),
    ...uploadImages('images', MAX_PRODUCT_IMAGES),
    asyncHandler(c.addImages),
  );
  admin.delete('/:id/images/:imageId', validate({ params: productImageParams }), asyncHandler(c.removeImage));

  admin.post('/:id/variants', validate({ params: idParams, body: createVariantSchema }), asyncHandler(c.createVariant));
  admin.patch(
    '/:id/variants/:variantId',
    validate({ params: variantParams, body: updateVariantSchema }),
    asyncHandler(c.updateVariant),
  );
  admin.delete('/:id/variants/:variantId', validate({ params: variantParams }), asyncHandler(c.deleteVariant));
  admin.put(
    '/:id/variants/:variantId/image',
    validate({ params: variantParams }),
    ...uploadSingleImage('image'),
    asyncHandler(c.setVariantImage),
  );
  admin.delete(
    '/:id/variants/:variantId/image',
    validate({ params: variantParams }),
    asyncHandler(c.removeVariantImage),
  );

  router.use('/admin/products', admin);
  return router;
}
