import { inject, injectable } from 'tsyringe';
import { TOKENS } from '../../../lib/di/tokenSingleton.js';
import { AppError } from '../../../lib/error/AppError/AppError.js';
import type { ImageService } from '../../../pkg/storage/image.interface.js';
import type { CategoryRepo } from '../repo/category.repo.js';
import type { AdminCategory } from '../categoryInterface/category.interface.js';
import type { CreateCategoryDto, UpdateCategoryDto } from '../dto/category.dto.js';

type AdminRow = NonNullable<Awaited<ReturnType<CategoryRepo['findAdminById']>>>;

function toAdminCategory(row: AdminRow): AdminCategory {
  const { _count, imagePublicId: _ignored, ...rest } = row;
  return { ...rest, productCount: _count.products };
}

@injectable()
export class CategoryService {
  constructor(
    @inject(TOKENS.CategoryRepo) private readonly repo: CategoryRepo,
    @inject(TOKENS.Image) private readonly images: ImageService,
  ) {}

  listPublic() {
    return this.repo.listPublic();
  }

  async listAdmin() {
    return (await this.repo.listAdmin()).map(toAdminCategory);
  }

  private async getOrFail(id: string): Promise<AdminRow> {
    const category = await this.repo.findAdminById(id);
    if (!category) throw AppError.notFound('Category not found');
    return category;
  }

  async getAdmin(id: string) {
    return toAdminCategory(await this.getOrFail(id));
  }

  async create(dto: CreateCategoryDto) {
    return toAdminCategory(await this.repo.create(dto));
  }

  async update(id: string, dto: UpdateCategoryDto) {
    await this.getOrFail(id);
    return toAdminCategory(await this.repo.update(id, dto));
  }

  async delete(id: string): Promise<void> {
    const category = await this.getOrFail(id);
    if ((await this.repo.countProducts(id)) > 0) {
      throw AppError.conflict('Category still has products. Move or archive them, or deactivate the category instead');
    }
    await this.repo.delete(id);
    await this.images.delete(category.imagePublicId); // after the DB commit
  }

  /** Upload first, then save. If saving fails the new upload is removed; the old image goes last. */
  async setImage(id: string, file: Buffer) {
    const category = await this.getOrFail(id);
    const uploaded = await this.images.upload(file, 'categories');
    let updated;
    try {
      updated = await this.repo.update(id, { imageUrl: uploaded.url, imagePublicId: uploaded.publicId });
    } catch (error) {
      await this.images.delete(uploaded.publicId);
      throw error;
    }
    await this.images.delete(category.imagePublicId);
    return toAdminCategory(updated);
  }

  async removeImage(id: string) {
    const category = await this.getOrFail(id);
    const updated = await this.repo.update(id, { imageUrl: null, imagePublicId: null });
    await this.images.delete(category.imagePublicId);
    return toAdminCategory(updated);
  }
}
