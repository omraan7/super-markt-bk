// All dependency-injection tokens live here.
export const TOKENS = {
  // Shared providers
  Prisma: Symbol('Prisma'),
  Mail: Symbol('Mail'),
  Image: Symbol('Image'),

  // Auth
  AdminRepo: Symbol('AdminRepo'),
  OtpRepo: Symbol('OtpRepo'),
  TokenService: Symbol('TokenService'),
  OtpService: Symbol('OtpService'),
  AuthService: Symbol('AuthService'),

  // Category
  CategoryRepo: Symbol('CategoryRepo'),
  CategoryService: Symbol('CategoryService'),

  // Product
  ProductRepo: Symbol('ProductRepo'),
  ProductService: Symbol('ProductService'),

  // Inventory
  InventoryRepo: Symbol('InventoryRepo'),
  InventoryService: Symbol('InventoryService'),

  // Store
  StoreRepo: Symbol('StoreRepo'),
  StoreService: Symbol('StoreService'),
} as const;
