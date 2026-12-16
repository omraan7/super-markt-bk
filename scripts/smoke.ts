// HTTP-layer smoke test with a STUB database (no PostgreSQL / Prisma engine needed).
// It checks routing, validation, auth, rate limiting, uploads, docs and error format.
// It does NOT test real SQL. Run: npx tsx scripts/smoke.ts
import 'reflect-metadata';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import type { PrismaClient } from '@prisma/client';

process.env.NODE_ENV = 'test';
process.env.DATABASE_URL ??= 'postgresql://x:x@localhost:5432/x';
process.env.JWT_SECRET ??= 'x'.repeat(40);
process.env.SMTP_HOST ??= 'localhost';
process.env.SMTP_PORT ??= '2525';
process.env.SMTP_USER ??= 'u';
process.env.SMTP_PASSWORD ??= 'p';
process.env.SMTP_FROM ??= 'a@b.com';
process.env.CLOUDINARY_CLOUD_NAME ??= 'c';
process.env.CLOUDINARY_API_KEY ??= 'k';
process.env.CLOUDINARY_API_SECRET ??= 's';
process.env.FRONTEND_URL ??= 'http://localhost:5173/';

const { buildContainer } = await import('../src/lib/di/container.js');
const { createApp } = await import('../src/app.js');
const { TokenService } = await import('../src/app/auth/service/token.service.js');
const { TOKENS } = await import('../src/lib/di/tokenSingleton.js');

let adminTokenVersion = 3;
const admin = { id: '11111111-1111-4111-8111-111111111111', email: 'admin@example.com' };

// Stub: only what the tests touch. Anything else throws, so accidental DB use is visible.
const stub = {
  admin: {
    findUnique: async ({ where }: { where: { id?: string } }) =>
      where.id === admin.id ? { ...admin, tokenVersion: adminTokenVersion } : null,
  },
  category: { findMany: async () => [{ id: 'c1', name: 'Drinks', description: null, imageUrl: null }] },
} as unknown as PrismaClient;

const container = buildContainer(stub);
const server = createApp(container).listen(0);
const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

const results: string[] = [];
async function check(name: string, fn: () => Promise<void>) {
  try {
    await fn();
    results.push(`PASS  ${name}`);
  } catch (e) {
    results.push(`FAIL  ${name}: ${(e as Error).message}`);
    process.exitCode = 1;
  }
}
const call = (path: string, init?: RequestInit) => fetch(base + path, init);
const json = (body: unknown): RequestInit => ({
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(body),
});

const tokens = container.resolve<InstanceType<typeof TokenService>>(TOKENS.TokenService);
const goodToken = () => tokens.sign({ id: admin.id, tokenVersion: adminTokenVersion });

await check('GET /health', async () => {
  const r = await call('/health');
  assert.equal(r.status, 200);
  assert.deepEqual(await r.json(), { status: 'ok' });
});
await check('security headers (helmet) present', async () => {
  const r = await call('/health');
  assert.ok(r.headers.get('x-content-type-options'));
  assert.equal(r.headers.get('x-powered-by'), null);
});
await check('unknown route -> 404 in standard error format', async () => {
  const r = await call('/api/v1/nope');
  assert.equal(r.status, 404);
  const b = (await r.json()) as { success: boolean; error: { code: string } };
  assert.equal(b.success, false);
  assert.equal(b.error.code, 'NOT_FOUND');
});
await check('public categories route reaches the service', async () => {
  const r = await call('/api/v1/categories');
  assert.equal(r.status, 200);
  const b = (await r.json()) as { data: unknown[] };
  assert.equal(b.data.length, 1);
});
await check('invalid query on /products -> 400 VALIDATION_ERROR', async () => {
  const r = await call('/api/v1/products?limit=1000&sort=bogus');
  assert.equal(r.status, 400);
  const b = (await r.json()) as { error: { code: string; details: { path: string }[] } };
  assert.equal(b.error.code, 'VALIDATION_ERROR');
  assert.ok(b.error.details.some((d) => d.path === 'query.limit'));
});
await check('invalid uuid param -> 400', async () => {
  assert.equal((await call('/api/v1/products/not-a-uuid')).status, 400);
});
await check('malformed JSON -> 400, not 500', async () => {
  const r = await call('/api/v1/admin/auth/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: '{bad',
  });
  assert.equal(r.status, 400);
});
await check('login validates body', async () => {
  assert.equal((await call('/api/v1/admin/auth/login', json({ email: 'x' }))).status, 400);
});
await check('admin route without token -> 401', async () => {
  assert.equal((await call('/api/v1/admin/products')).status, 401);
});
await check('admin route with garbage token -> 401', async () => {
  const r = await call('/api/v1/admin/categories', { headers: { authorization: 'Bearer abc.def.ghi' } });
  assert.equal(r.status, 401);
});
await check('valid token passes the auth middleware (tokenVersion matches)', async () => {
  const r = await call('/api/v1/admin/auth/me', { headers: { authorization: `Bearer ${goodToken()}` } });
  assert.equal(r.status, 200);
  const b = (await r.json()) as { data: { email: string } };
  assert.equal(b.data.email, admin.email);
});
await check('login cookie authenticates GET requests', async () => {
  const r = await call('/api/v1/admin/auth/me', { headers: { cookie: `sm_token=${goodToken()}` } });
  assert.equal(r.status, 200);
});
await check('cookie auth: POST without allowed Origin -> 403 (CSRF protection)', async () => {
  const init = { ...json({ newEmail: 'new@example.com' }), headers: { 'content-type': 'application/json', cookie: `sm_token=${goodToken()}` } };
  assert.equal((await call('/api/v1/admin/auth/change-email/request', init)).status, 403);
  const evil = { ...init, headers: { ...init.headers, origin: 'https://evil.example' } };
  assert.equal((await call('/api/v1/admin/auth/change-email/request', evil)).status, 403);
});
await check('cookie auth: POST from the allowed frontend origin passes the auth check', async () => {
  const init = { ...json({}), headers: { 'content-type': 'application/json', cookie: `sm_token=${goodToken()}`, origin: 'http://localhost:5173' } };
  const r = await call('/api/v1/admin/auth/change-email/request', init);
  assert.notEqual(r.status, 401);
  assert.notEqual(r.status, 403); // it stops later, at body validation
});
await check('logout clears the httpOnly cookie', async () => {
  const r = await call('/api/v1/admin/auth/logout', { method: 'POST' });
  assert.equal(r.status, 200);
  const cookie = r.headers.get('set-cookie') ?? '';
  assert.match(cookie, /sm_token=;/);
  assert.match(cookie, /HttpOnly/i);
});
await check('token with OLD tokenVersion is rejected', async () => {
  const old = goodToken();
  adminTokenVersion += 1; // simulates a password / email change
  const r = await call('/api/v1/admin/auth/me', { headers: { authorization: `Bearer ${old}` } });
  assert.equal(r.status, 401);
});
await check('token for a deleted admin is rejected', async () => {
  const ghost = tokens.sign({ id: '22222222-2222-4222-8222-222222222222', tokenVersion: 0 });
  const r = await call('/api/v1/admin/auth/me', { headers: { authorization: `Bearer ${ghost}` } });
  assert.equal(r.status, 401);
});
await check('product creation body validated (variants + parent price rejected)', async () => {
  const r = await call('/api/v1/admin/products', {
    ...json({
      name: 'Rice',
      categoryId: '33333333-3333-4333-8333-333333333333',
      price: 10,
      variants: [{ name: '1KG', sku: 'R1', price: 5 }],
    }),
    headers: { 'content-type': 'application/json', authorization: `Bearer ${tokens.sign({ id: admin.id, tokenVersion: adminTokenVersion })}` },
  });
  assert.equal(r.status, 400);
});
await check('oldPrice must be greater than price', async () => {
  const r = await call('/api/v1/admin/products', {
    ...json({ name: 'Milk', categoryId: '33333333-3333-4333-8333-333333333333', sku: 'M1', price: 20, oldPrice: 15 }),
    headers: { 'content-type': 'application/json', authorization: `Bearer ${tokens.sign({ id: admin.id, tokenVersion: adminTokenVersion })}` },
  });
  assert.equal(r.status, 400);
});
await check('inventory adjust requires exactly one target', async () => {
  const r = await call('/api/v1/admin/inventory/adjust', {
    ...json({ type: 'ADD', quantity: 5, reason: 'delivery' }),
    headers: { 'content-type': 'application/json', authorization: `Bearer ${tokens.sign({ id: admin.id, tokenVersion: adminTokenVersion })}` },
  });
  assert.equal(r.status, 400);
});
await check('upload rejects a non-image file', async () => {
  const form = new FormData();
  form.append('image', new Blob([Buffer.from('not an image')], { type: 'image/png' }), 'x.png');
  const r = await call('/api/v1/admin/store/logo', {
    method: 'PUT',
    headers: { authorization: `Bearer ${tokens.sign({ id: admin.id, tokenVersion: adminTokenVersion })}` },
    body: form,
  });
  assert.equal(r.status, 400); // fake signature caught before any upload
});
await check('OpenAPI JSON is served and lists the main paths', async () => {
  const r = await call('/docs/openapi.json');
  assert.equal(r.status, 200);
  const spec = (await r.json()) as { openapi: string; paths: Record<string, unknown> };
  assert.equal(spec.openapi, '3.1.0');
  for (const p of ['/products', '/admin/products/{id}', '/admin/inventory/adjust', '/store']) {
    assert.ok(spec.paths[p], `missing ${p}`);
  }
});
await check('Swagger UI page is served', async () => {
  const r = await call('/docs/');
  assert.equal(r.status, 200);
  assert.match(await r.text(), /swagger/i);
});
await check('login rate limit: 6th failed attempt -> 429 with standard headers', async () => {
  // The stub has no admin for this e-mail, so each attempt is a failed login.
  let last = 0;
  let headers: Headers | undefined;
  for (let i = 0; i < 6; i++) {
    const r = await call('/api/v1/admin/auth/login', json({ email: 'nobody@example.com', password: 'wrong-pass1' }));
    last = r.status;
    headers = r.headers;
  }
  assert.equal(last, 429);
  assert.ok(headers?.get('ratelimit') || headers?.get('ratelimit-limit'));
  assert.equal(headers?.get('x-ratelimit-limit'), null);
});

server.close();
console.log(results.join('\n'));
console.log(process.exitCode ? '\nSOME CHECKS FAILED' : `\nAll ${results.length} checks passed`);
process.exit(process.exitCode ?? 0);
