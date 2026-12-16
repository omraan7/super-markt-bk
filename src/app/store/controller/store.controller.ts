import type { Request, Response } from 'express';
import { inject, injectable } from 'tsyringe';
import { TOKENS } from '../../../lib/di/tokenSingleton.js';
import { AppError } from '../../../lib/error/AppError/AppError.js';
import { sendSuccess } from '../../../lib/utils/response.js';
import type { StoreService } from '../service/store.service.js';
import type { UpdateStoreDto } from '../dto/store.dto.js';
import type { StoreImageKind } from '../storeInterface/store.interface.js';

const kindOf = (req: Request) => (req.params as { kind: StoreImageKind }).kind;

@injectable()
export class StoreController {
  constructor(@inject(TOKENS.StoreService) private readonly service: StoreService) {}

  get = async (_req: Request, res: Response) => {
    sendSuccess(res, await this.service.get());
  };

  update = async (req: Request, res: Response) => {
    sendSuccess(res, await this.service.update(req.body as UpdateStoreDto));
  };

  setImage = async (req: Request, res: Response) => {
    if (!req.file) throw AppError.badRequest('Image file is required (field "image")');
    sendSuccess(res, await this.service.setImage(kindOf(req), req.file.buffer));
  };

  removeImage = async (req: Request, res: Response) => {
    sendSuccess(res, await this.service.removeImage(kindOf(req)));
  };
}
