import { Router } from 'express';
import type { DependencyContainer } from 'tsyringe';
import { createAuthMiddleware } from '../../lib/middleware/auth.middleware.js';
import { asyncHandler } from '../../lib/utils/asyncHandler.js';
import { validate } from '../../lib/validation/validation.js';
import { InventoryController } from './controller/inventory.controller.js';
import { adjustStockSchema, movementsQuery } from './dto/inventory.dto.js';

export function createInventoryRouter(container: DependencyContainer): Router {
  const router = Router();
  const c = container.resolve(InventoryController);

  const admin = Router();
  admin.use(createAuthMiddleware(container));
  admin.post('/adjust', validate({ body: adjustStockSchema }), asyncHandler(c.adjust));
  admin.get('/movements', validate({ query: movementsQuery }), asyncHandler(c.listMovements));
  router.use('/admin/inventory', admin);

  return router;
}
