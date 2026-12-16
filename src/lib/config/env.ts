import 'dotenv/config';
import { z } from 'zod';

const envSchema = z.object({
  // On Vercel the default is production, so a forgotten NODE_ENV can never expose stack traces or non-Secure cookies.
  NODE_ENV: z.enum(['development', 'test', 'production']).default(process.env.VERCEL ? 'production' : 'development'),
  PORT: z.coerce.number().int().positive().default(3000),

  DATABASE_URL: z.string().min(1),

  JWT_SECRET: z.string().min(32, 'JWT_SECRET must be at least 32 characters'),
  JWT_EXPIRES_IN: z.string().default('24h'),

  // Only used by the seed script, so optional at server runtime.
  ADMIN_INITIAL_EMAIL: z.email().optional(),
  ADMIN_INITIAL_PASSWORD: z.string().min(8).optional(),

  SMTP_HOST: z.string().min(1),
  SMTP_PORT: z.coerce.number().int().positive(),
  SMTP_USER: z.string().min(1),
  SMTP_PASSWORD: z.string().min(1),
  SMTP_FROM: z.string().min(1),

  CLOUDINARY_CLOUD_NAME: z.string().min(1),
  CLOUDINARY_API_KEY: z.string().min(1),
  CLOUDINARY_API_SECRET: z.string().min(1),

  // One or more frontend origins, comma separated (e.g. your custom domain and the *.vercel.app one).
  // Normalized to origins (no path / trailing slash) so they match the browser's Origin header.
  FRONTEND_URL: z
    .string()
    .min(1)
    .transform((value) => value.split(',').map((v) => v.trim()).filter(Boolean))
    .pipe(z.array(z.url()).min(1))
    .transform((urls) => urls.map((u) => new URL(u).origin)),

  // Login cookie. Keep 'lax' when the frontend proxies /api/v1 (the recommended Vercel setup).
  // Use 'none' only if the browser calls this API directly from another site (needs HTTPS).
  COOKIE_SAMESITE: z.enum(['lax', 'strict', 'none']).default('lax'),
  COOKIE_DOMAIN: z.string().min(1).optional(),

  // Number of trusted reverse-proxy hops. 0 = not behind a proxy.
  TRUST_PROXY_HOPS: z.coerce.number().int().min(0).default(0),
});

function loadEnv() {
  const result = envSchema.safeParse(process.env);
  if (!result.success) {
    // Print only variable names and messages, never values.
    console.error('Invalid environment configuration:');
    for (const issue of result.error.issues) {
      console.error(`  - ${issue.path.join('.')}: ${issue.message}`);
    }
    process.exit(1);
  }
  return result.data;
}

export const env = loadEnv();
export type Env = typeof env;
