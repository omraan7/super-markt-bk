import type { Request, Response } from 'express';
import { inject, injectable } from 'tsyringe';
import { TOKENS } from '../../../lib/di/tokenSingleton.js';
import { AppError } from '../../../lib/error/AppError/AppError.js';
import { sendSuccess } from '../../../lib/utils/response.js';
import type { CategoryService } from '../service/category.service.js';
import type { CreateCategoryDto, UpdateCategoryDto } from '../dto/category.dto.js';

const idOf = (req: Request) => (req.params as { id: string }).id;

@injectable()
export class CategoryController {
  constructor(@inject(TOKENS.CategoryService) private readonly service: CategoryService) {}

  listPublic = async (_req: Request, res: Response) => {
    sendSuccess(res, await this.service.listPublic());
  };

  listAdmin = async (_req: Request, res: Response) => {
    sendSuccess(res, await this.service.listAdmin());
  };

  getAdmin = async (req: Request, res: Response) => {
    sendSuccess(res, await this.service.getAdmin(idOf(req)));
  };

  create = async (req: Request, res: Response) => {
    sendSuccess(res, await this.service.create(req.body as CreateCategoryDto), 201);
  };

  update = async (req: Request, res: Response) => {
    sendSuccess(res, await this.service.update(idOf(req), req.body as UpdateCategoryDto));
  };

  updateStatus = async (req: Request, res: Response) => {
    sendSuccess(res, await this.service.update(idOf(req), req.body as { isActive: boolean }));
  };

  delete = async (req: Request, res: Response) => {
    await this.service.delete(idOf(req));
    res.status(204).end();
  };

  setImage = async (req: Request, res: Response) => {
    if (!req.file) throw AppError.badRequest('Image file is required (field "image")');
    sendSuccess(res, await this.service.setImage(idOf(req), req.file.buffer));
  };

  removeImage = async (req: Request, res: Response) => {
    sendSuccess(res, await this.service.removeImage(idOf(req)));
  };
}
