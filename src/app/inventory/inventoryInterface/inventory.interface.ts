import type { MovementType } from '@prisma/client';

export interface MovementView {
  id: string;
  type: MovementType;
  previousQty: number;
  newQty: number;
  diff: number;
  reason: string;
  adminId: string;
  createdAt: Date;
  product: { id: string; name: string } | null;
  variant: { id: string; name: string; productId: string; productName: string } | null;
}

export interface MovementFilters {
  productId?: string;
  variantId?: string;
  type?: MovementType;
  from?: Date;
  to?: Date;
  page: number;
  limit: number;
}
