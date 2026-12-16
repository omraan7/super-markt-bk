import type { Request, Response } from 'express';
import { inject, injectable } from 'tsyringe';
import { TOKENS } from '../../../lib/di/tokenSingleton.js';
import { requireAdminId } from '../../../lib/middleware/auth.middleware.js';
import { sendSuccess } from '../../../lib/utils/response.js';
import type { InventoryService } from '../service/inventory.service.js';
import type { AdjustStockDto } from '../dto/inventory.dto.js';
import type { MovementFilters } from '../inventoryInterface/inventory.interface.js';

@injectable()
export class InventoryController {
  constructor(@inject(TOKENS.InventoryService) private readonly service: InventoryService) {}

  adjust = async (req: Request, res: Response) => {
    sendSuccess(res, await this.service.adjust(requireAdminId(req), req.body as AdjustStockDto), 201);
  };

  listMovements = async (req: Request, res: Response) => {
    const { items, meta } = await this.service.listMovements(req.query as unknown as MovementFilters);
    sendSuccess(res, items, 200, meta);
  };
}
