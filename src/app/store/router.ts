import { Router } from 'express';
import type { DependencyContainer } from 'tsyringe';
import { createAuthMiddleware } from '../../lib/middleware/auth.middleware.js';
import { uploadSingleImage } from '../../lib/middleware/upload.js';
import { asyncHandler } from '../../lib/utils/asyncHandler.js';
import { validate } from '../../lib/validation/validation.js';
import { StoreController } from './controller/store.controller.js';
import { storeImageParams, updateStoreSchema } from './dto/store.dto.js';

export function createStoreRouter(container: DependencyContainer): Router {
  const router = Router();
  const c = container.resolve(StoreController);

  // Public
  router.get('/store', asyncHandler(c.get));

  // Admin
  const admin = Router();
  admin.use(createAuthMiddleware(container));
  admin.get('/', asyncHandler(c.get));
  admin.put('/', validate({ body: updateStoreSchema }), asyncHandler(c.update));
  admin.put(
    '/:kind',
    validate({ params: storeImageParams }),
    ...uploadSingleImage('image'),
    asyncHandler(c.setImage),
  );
  admin.delete('/:kind', validate({ params: storeImageParams }), asyncHandler(c.removeImage));
  router.use('/admin/store', admin);

  return router;
}
