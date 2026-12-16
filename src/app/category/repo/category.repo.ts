import type { Prisma, PrismaClient } from '@prisma/client';
import { inject, injectable } from 'tsyringe';
import { TOKENS } from '../../../lib/di/tokenSingleton.js';
import type { CategoryWriteData } from '../categoryInterface/category.interface.js';

const publicSelect = { id: true, name: true, description: true, imageUrl: true } satisfies Prisma.CategorySelect;

const adminSelect = {
  ...publicSelect,
  imagePublicId: true,
  isActive: true,
  displayOrder: true,
  createdAt: true,
  updatedAt: true,
  _count: { select: { products: true } }, // computed in the same query, no per-row lookups
} satisfies Prisma.CategorySelect;

const order = [{ displayOrder: 'asc' }, { name: 'asc' }] satisfies Prisma.CategoryOrderByWithRelationInput[];

@injectable()
export class CategoryRepo {
  constructor(@inject(TOKENS.Prisma) private readonly prisma: PrismaClient) {}

  listPublic() {
    return this.prisma.category.findMany({ where: { isActive: true }, select: publicSelect, orderBy: order });
  }

  listAdmin() {
    return this.prisma.category.findMany({ select: adminSelect, orderBy: order });
  }

  findAdminById(id: string) {
    return this.prisma.category.findUnique({ where: { id }, select: adminSelect });
  }

  create(data: Prisma.CategoryCreateInput) {
    return this.prisma.category.create({ data, select: adminSelect });
  }

  update(id: string, data: CategoryWriteData) {
    return this.prisma.category.update({ where: { id }, data, select: adminSelect });
  }

  delete(id: string) {
    return this.prisma.category.delete({ where: { id } });
  }

  countProducts(id: string) {
    return this.prisma.product.count({ where: { categoryId: id } });
  }
}
