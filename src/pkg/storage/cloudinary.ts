import { v2 as cloudinary } from 'cloudinary';
import { injectable } from 'tsyringe';
import { env } from '../../lib/config/env.js';
import { AppError } from '../../lib/error/AppError/AppError.js';
import type { ImageService, UploadedImage } from './image.interface.js';

@injectable()
export class CloudinaryImageService implements ImageService {
  constructor() {
    cloudinary.config({
      cloud_name: env.CLOUDINARY_CLOUD_NAME,
      api_key: env.CLOUDINARY_API_KEY,
      api_secret: env.CLOUDINARY_API_SECRET,
      secure: true,
    });
  }

  upload(file: Buffer, folder: string): Promise<UploadedImage> {
    return new Promise((resolve, reject) => {
      const stream = cloudinary.uploader.upload_stream(
        { folder: `supermarket/${folder}`, resource_type: 'image' },
        (error, result) => {
          if (error || !result) {
            console.error('Cloudinary upload failed:', error?.message);
            return reject(new AppError(502, 'Image upload failed', 'IMAGE_UPLOAD_FAILED'));
          }
          resolve({ url: result.secure_url, publicId: result.public_id });
        },
      );
      stream.end(file);
    });
  }

  async delete(publicId: string | null | undefined): Promise<void> {
    if (!publicId) return;
    try {
      await cloudinary.uploader.destroy(publicId);
    } catch (error) {
      console.error('Cloudinary delete failed:', publicId, error instanceof Error ? error.message : error);
    }
  }

  async deleteMany(publicIds: Array<string | null | undefined>): Promise<void> {
    await Promise.allSettled(publicIds.map((id) => this.delete(id)));
  }
}
