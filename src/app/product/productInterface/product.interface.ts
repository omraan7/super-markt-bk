import type { ProductUnit } from '@prisma/client';

export interface PublicVariant {
  id: string;
  name: string;
  price: number;
  oldPrice: number | null;
  inStock: boolean;
  imageUrl: string | null;
}

export interface PublicProductListItem {
  id: string;
  name: string;
  unit: ProductUnit;
  hasVariants: boolean;
  /** Current price, or the lowest active variant price when the product has variants. */
  price: number;
  oldPrice: number | null;
  isDiscounted: boolean;
  inStock: boolean;
  category: { id: string; name: string };
  image: string | null;
  variants: PublicVariant[];
}

export interface PublicProductDetail extends PublicProductListItem {
  description: string | null;
  sku: string | null;
  barcode: string | null;
  images: { id: string; url: string }[];
}

export interface AdminVariant {
  id: string;
  name: string;
  sku: string;
  price: number;
  oldPrice: number | null;
  quantity: number;
  imageUrl: string | null;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface AdminProduct {
  id: string;
  name: string;
  description: string | null;
  category: { id: string; name: string };
  isActive: boolean;
  archivedAt: Date | null;
  showWhenOutOfStock: boolean;
  hasVariants: boolean;
  sku: string | null;
  barcode: string | null;
  unit: ProductUnit;
  price: number | null;
  oldPrice: number | null;
  quantity: number;
  isFeatured: boolean;
  featuredOrder: number | null;
  displayPrice: number;
  isDiscounted: boolean;
  inStock: boolean;
  images: { id: string; url: string; position: number }[];
  variants: AdminVariant[];
  createdAt: Date;
  updatedAt: Date;
}

export interface PublicProductFilters {
  search?: string;
  categoryId?: string;
  available?: boolean;
  discounted?: boolean;
  sort?: 'price_asc' | 'price_desc';
  page: number;
  limit: number;
}

export interface AdminProductFilters {
  search?: string;
  categoryId?: string;
  isActive?: boolean;
  archived: boolean;
  page: number;
  limit: number;
}
