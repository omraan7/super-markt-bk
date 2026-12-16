export const BUSINESS_DAYS = ['sat', 'sun', 'mon', 'tue', 'wed', 'thu', 'fri'] as const;
export type BusinessDay = (typeof BUSINESS_DAYS)[number];

// Example: { sat: "09:00-23:00", fri: "closed" }
export type BusinessHours = Partial<Record<BusinessDay, string>>;

// Used the first time settings are read, so the public endpoint never fails on a fresh database.
export const DEFAULT_STORE_SETTINGS = {
  id: 1,
  name: 'Supermarket',
  address: '',
  phone: '',
  whatsapp: '',
  businessHours: {} as BusinessHours,
};
