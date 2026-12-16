import type { BusinessHours } from '../model/store.model.js';

export type StoreImageKind = 'logo' | 'cover';

export interface PublicStoreSettings {
  name: string;
  address: string;
  phone: string;
  whatsapp: string;
  businessHours: BusinessHours;
  facebookUrl: string | null;
  instagramUrl: string | null;
  logoUrl: string | null;
  coverUrl: string | null;
}
