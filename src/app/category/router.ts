import { Router } from 'express';
import type { DependencyContainer } from 'tsyringe';
import { createAuthMiddleware } from '../../lib/middleware/auth.middleware.js';
import { uploadSingleImage } from '../../lib/middleware/upload.js';
import { asyncHandler } from '../../lib/utils/asyncHandler.js';
import { idParams, validate } from '../../lib/validation/validation.js';
import { CategoryController } from './controller/category.controller.js';
import {
  categoryStatusSchema,
  createCategorySchema,
  updateCategorySchema,
} from './dto/category.dto.js';

export function createCategoryRouter(container: DependencyContainer): Router {
  const router = Router();
  const c = container.resolve(CategoryController);

  // Public
  router.get('/categories', asyncHandler(c.listPublic));

  // Admin
  const admin = Router();
  admin.use(createAuthMiddleware(container));
  admin.get('/', asyncHandler(c.listAdmin));
  admin.post('/', validate({ body: createCategorySchema }), asyncHandler(c.create));
  admin.get('/:id', validate({ params: idParams }), asyncHandler(c.getAdmin));
  admin.patch('/:id', validate({ params: idParams, body: updateCategorySchema }), asyncHandler(c.update));
  admin.patch(
    '/:id/status',
    validate({ params: idParams, body: categoryStatusSchema }),
    asyncHandler(c.updateStatus),
  );
  admin.delete('/:id', validate({ params: idParams }), asyncHandler(c.delete));
  admin.put('/:id/image', validate({ params: idParams }), ...uploadSingleImage('image'), asyncHandler(c.setImage));
  admin.delete('/:id/image', validate({ params: idParams }), asyncHandler(c.removeImage));
  router.use('/admin/categories', admin);

  return router;
}
