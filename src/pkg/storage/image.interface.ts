export interface UploadedImage {
  url: string;
  publicId: string;
}

// Business logic depends only on this interface, so Cloudinary can be swapped for S3 later.
export interface ImageService {
  upload(file: Buffer, folder: string): Promise<UploadedImage>;
  /** Best-effort cleanup: never throws. */
  delete(publicId: string | null | undefined): Promise<void>;
  deleteMany(publicIds: Array<string | null | undefined>): Promise<void>;
}
