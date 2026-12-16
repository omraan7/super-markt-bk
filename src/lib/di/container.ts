import 'reflect-metadata';
import type { PrismaClient } from '@prisma/client';
import { container as rootContainer, type DependencyContainer } from 'tsyringe';
import { createPrismaClient } from '../db/database.js';
import { TOKENS } from './tokenSingleton.js';
import { MailService } from '../../pkg/mail/mail.js';
import { CloudinaryImageService } from '../../pkg/storage/cloudinary.js';
import type { ImageService } from '../../pkg/storage/image.interface.js';
import { AdminRepo } from '../../app/auth/repo/admin.repo.js';
import { OtpRepo } from '../../app/auth/repo/otp.repo.js';
import { TokenService } from '../../app/auth/service/token.service.js';
import { OtpService } from '../../app/auth/service/otp.service.js';
import { AuthService } from '../../app/auth/service/auth.service.js';
import { CategoryRepo } from '../../app/category/repo/category.repo.js';
import { CategoryService } from '../../app/category/service/category.service.js';
import { ProductRepo } from '../../app/product/repo/product.repo.js';
import { ProductService } from '../../app/product/service/product.service.js';
import { InventoryRepo } from '../../app/inventory/repo/inventory.repo.js';
import { InventoryService } from '../../app/inventory/service/inventory.service.js';
import { StoreRepo } from '../../app/store/repo/store.repo.js';
import { StoreService } from '../../app/store/service/store.service.js';

// Single composition root. Every provider is registered here exactly once, as a singleton.
// Injectable classes use @injectable() plus @inject(TOKENS.X) on every constructor parameter
// (works with tsx, which does not emit decorator metadata, and with tsc alike).
// Controllers are not registered: each router resolves its controller once at startup.
export function buildContainer(prisma: PrismaClient = createPrismaClient()): DependencyContainer {
  const c = rootContainer.createChildContainer();

  // Shared providers
  c.registerInstance(TOKENS.Prisma, prisma);
  c.registerSingleton(TOKENS.Mail, MailService);
  c.registerSingleton<ImageService>(TOKENS.Image, CloudinaryImageService);

  // Auth
  c.registerSingleton(TOKENS.AdminRepo, AdminRepo);
  c.registerSingleton(TOKENS.OtpRepo, OtpRepo);
  c.registerSingleton(TOKENS.TokenService, TokenService);
  c.registerSingleton(TOKENS.OtpService, OtpService);
  c.registerSingleton(TOKENS.AuthService, AuthService);

  // Category
  c.registerSingleton(TOKENS.CategoryRepo, CategoryRepo);
  c.registerSingleton(TOKENS.CategoryService, CategoryService);

  // Product
  c.registerSingleton(TOKENS.ProductRepo, ProductRepo);
  c.registerSingleton(TOKENS.ProductService, ProductService);

  // Inventory
  c.registerSingleton(TOKENS.InventoryRepo, InventoryRepo);
  c.registerSingleton(TOKENS.InventoryService, InventoryService);

  // Store
  c.registerSingleton(TOKENS.StoreRepo, StoreRepo);
  c.registerSingleton(TOKENS.StoreService, StoreService);

  return c;
}
