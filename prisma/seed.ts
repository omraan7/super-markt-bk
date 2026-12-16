import 'dotenv/config';
import bcrypt from 'bcryptjs';
import { PrismaClient } from '@prisma/client';
import { z } from 'zod';

// Creates the single admin account from ADMIN_INITIAL_EMAIL / ADMIN_INITIAL_PASSWORD.
// Safe to run more than once: an existing admin is never modified or duplicated.
const input = z
  .object({
    ADMIN_INITIAL_EMAIL: z.email(),
    ADMIN_INITIAL_PASSWORD: z
      .string()
      .min(8)
      .refine((p) => Buffer.byteLength(p) <= 72, 'must be at most 72 bytes'),
  })
  .safeParse(process.env);

if (!input.success) {
  console.error('Seed needs valid ADMIN_INITIAL_EMAIL and ADMIN_INITIAL_PASSWORD in .env:');
  for (const issue of input.error.issues) console.error(`  - ${issue.path.join('.')}: ${issue.message}`);
  process.exit(1);
}

const prisma = new PrismaClient();

async function main() {
  if ((await prisma.admin.count()) > 0) {
    console.log('An admin account already exists. Nothing to do.');
    return;
  }
  const email = input.data!.ADMIN_INITIAL_EMAIL.toLowerCase();
  const passwordHash = await bcrypt.hash(input.data!.ADMIN_INITIAL_PASSWORD, 12);
  await prisma.admin.create({ data: { email, passwordHash } });
  console.log(`Admin account created for ${email}`);
}

main()
  .catch((error) => {
    console.error('Seed failed:', error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
