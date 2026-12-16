import type { StoreSettings } from '@prisma/client';
import { inject, injectable } from 'tsyringe';
import { TOKENS } from '../../../lib/di/tokenSingleton.js';
import type { ImageService } from '../../../pkg/storage/image.interface.js';
import type { BusinessHours } from '../model/store.model.js';
import type { PublicStoreSettings, StoreImageKind } from '../storeInterface/store.interface.js';
import type { StoreRepo } from '../repo/store.repo.js';
import type { UpdateStoreDto } from '../dto/store.dto.js';

function toPublic(s: StoreSettings): PublicStoreSettings {
  return {
    name: s.name,
    address: s.address,
    phone: s.phone,
    whatsapp: s.whatsapp,
    businessHours: s.businessHours as BusinessHours,
    facebookUrl: s.facebookUrl,
    instagramUrl: s.instagramUrl,
    logoUrl: s.logoUrl,
    coverUrl: s.coverUrl,
  };
}

@injectable()
export class StoreService {
  constructor(
    @inject(TOKENS.StoreRepo) private readonly repo: StoreRepo,
    @inject(TOKENS.Image) private readonly images: ImageService,
  ) {}

  async get() {
    return toPublic(await this.repo.get());
  }

  async update(dto: UpdateStoreDto) {
    return toPublic(await this.repo.update(dto));
  }

  async setImage(kind: StoreImageKind, file: Buffer) {
    const current = await this.repo.get();
    const oldPublicId = kind === 'logo' ? current.logoPublicId : current.coverPublicId;

    const uploaded = await this.images.upload(file, 'store');
    let updated;
    try {
      updated = await this.repo.update(
        kind === 'logo'
          ? { logoUrl: uploaded.url, logoPublicId: uploaded.publicId }
          : { coverUrl: uploaded.url, coverPublicId: uploaded.publicId },
      );
    } catch (error) {
      await this.images.delete(uploaded.publicId);
      throw error;
    }
    await this.images.delete(oldPublicId);
    return toPublic(updated);
  }

  async removeImage(kind: StoreImageKind) {
    const current = await this.repo.get();
    const oldPublicId = kind === 'logo' ? current.logoPublicId : current.coverPublicId;
    const updated = await this.repo.update(
      kind === 'logo'
        ? { logoUrl: null, logoPublicId: null }
        : { coverUrl: null, coverPublicId: null },
    );
    await this.images.delete(oldPublicId);
    return toPublic(updated);
  }
}
