import type { Request, Response } from 'express';
import { inject, injectable } from 'tsyringe';
import { TOKENS } from '../../../lib/di/tokenSingleton.js';
import { AppError } from '../../../lib/error/AppError/AppError.js';
import { requireAdminId } from '../../../lib/middleware/auth.middleware.js';
import { sendSuccess } from '../../../lib/utils/response.js';
import type { ProductService } from '../service/product.service.js';
import type {
  AdminProductFilters,
  PublicProductFilters,
} from '../productInterface/product.interface.js';
import type {
  CreateProductDto,
  CreateVariantDto,
  ProductFeaturedDto,
  UpdateProductDto,
  UpdateVariantDto,
} from '../dto/product.dto.js';

const params = (req: Request) => req.params as { id: string; imageId: string; variantId: string };

@injectable()
export class ProductController {
  constructor(@inject(TOKENS.ProductService) private readonly service: ProductService) {}

  // ---- Public ---------------------------------------------------------------

  listPublic = async (req: Request, res: Response) => {
    const { items, meta } = await this.service.listPublic(req.query as unknown as PublicProductFilters);
    sendSuccess(res, items, 200, meta);
  };

  featured = async (req: Request, res: Response) => {
    const { limit } = req.query as unknown as { limit: number };
    sendSuccess(res, await this.service.listFeatured(limit));
  };

  getPublic = async (req: Request, res: Response) => {
    sendSuccess(res, await this.service.getPublic(params(req).id));
  };

  // ---- Admin: products --------------------------------------------------------

  listAdmin = async (req: Request, res: Response) => {
    const { items, meta } = await this.service.listAdmin(req.query as unknown as AdminProductFilters);
    sendSuccess(res, items, 200, meta);
  };

  getAdmin = async (req: Request, res: Response) => {
    sendSuccess(res, await this.service.getAdmin(params(req).id));
  };

  create = async (req: Request, res: Response) => {
    sendSuccess(res, await this.service.create(requireAdminId(req), req.body as CreateProductDto), 201);
  };

  update = async (req: Request, res: Response) => {
    sendSuccess(res, await this.service.update(params(req).id, req.body as UpdateProductDto));
  };

  archive = async (req: Request, res: Response) => {
    sendSuccess(res, await this.service.archive(params(req).id));
  };

  restore = async (req: Request, res: Response) => {
    sendSuccess(res, await this.service.restore(params(req).id));
  };

  setStatus = async (req: Request, res: Response) => {
    sendSuccess(res, await this.service.setStatus(params(req).id, (req.body as { isActive: boolean }).isActive));
  };

  setFeatured = async (req: Request, res: Response) => {
    sendSuccess(res, await this.service.setFeatured(params(req).id, req.body as ProductFeaturedDto));
  };

  // ---- Admin: images ----------------------------------------------------------

  addImages = async (req: Request, res: Response) => {
    const files = Array.isArray(req.files) ? req.files : [];
    if (files.length === 0) throw AppError.badRequest('Image files are required (field "images")');
    sendSuccess(res, await this.service.addImages(params(req).id, files.map((f) => f.buffer)), 201);
  };

  removeImage = async (req: Request, res: Response) => {
    const { id, imageId } = params(req);
    sendSuccess(res, await this.service.removeImage(id, imageId));
  };

  // ---- Admin: variants --------------------------------------------------------

  createVariant = async (req: Request, res: Response) => {
    sendSuccess(
      res,
      await this.service.createVariant(requireAdminId(req), params(req).id, req.body as CreateVariantDto),
      201,
    );
  };

  updateVariant = async (req: Request, res: Response) => {
    const { id, variantId } = params(req);
    sendSuccess(res, await this.service.updateVariant(id, variantId, req.body as UpdateVariantDto));
  };

  deleteVariant = async (req: Request, res: Response) => {
    const { id, variantId } = params(req);
    sendSuccess(res, await this.service.deleteVariant(id, variantId));
  };

  setVariantImage = async (req: Request, res: Response) => {
    if (!req.file) throw AppError.badRequest('Image file is required (field "image")');
    const { id, variantId } = params(req);
    sendSuccess(res, await this.service.setVariantImage(id, variantId, req.file.buffer));
  };

  removeVariantImage = async (req: Request, res: Response) => {
    const { id, variantId } = params(req);
    sendSuccess(res, await this.service.removeVariantImage(id, variantId));
  };
}
