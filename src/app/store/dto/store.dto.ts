import { z } from 'zod';
import { BUSINESS_DAYS } from '../model/store.model.js';

const socialUrl = z
  .url()
  .max(300)
  .refine((u) => u.startsWith('https://'), 'URL must use https');

export const updateStoreSchema = z
  .object({
    name: z.string().trim().min(1).max(120),
    address: z.string().trim().min(1).max(300),
    phone: z.string().trim().regex(/^\+?[0-9\s-]{7,20}$/, 'Invalid phone number'),
    // Digits with optional leading +, as used by wa.me links.
    whatsapp: z.string().trim().regex(/^\+?[0-9]{8,15}$/, 'Invalid WhatsApp number (digits only, with country code)'),
    businessHours: z.partialRecord(z.enum(BUSINESS_DAYS), z.string().trim().min(1).max(60)),
    facebookUrl: socialUrl.nullable(),
    instagramUrl: socialUrl.nullable(),
  })
  .partial()
  .refine((v) => Object.keys(v).length > 0, 'At least one field is required');

export const storeImageParams = z.object({ kind: z.enum(['logo', 'cover']) });

export type UpdateStoreDto = z.infer<typeof updateStoreSchema>;
