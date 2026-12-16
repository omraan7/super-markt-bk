export interface PublicCategory {
  id: string;
  name: string;
  description: string | null;
  imageUrl: string | null;
}

export interface AdminCategory extends PublicCategory {
  isActive: boolean;
  displayOrder: number;
  productCount: number;
  createdAt: Date;
  updatedAt: Date;
}

export interface CategoryWriteData {
  name?: string;
  description?: string | null;
  displayOrder?: number;
  isActive?: boolean;
  imageUrl?: string | null;
  imagePublicId?: string | null;
}
