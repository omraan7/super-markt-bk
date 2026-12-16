// End-to-end test against a REAL PostgreSQL database (tables must already be migrated).
// Only e-mail and Cloudinary are replaced by in-memory fakes. It WIPES all tables first,
// so it refuses to run unless the database name contains "test".
//
//   DATABASE_URL=postgresql://user:pass@localhost:5432/supermarket_test npx tsx scripts/integration.ts
//
// (USE_PG_ADAPTER=1 runs Prisma without its Rust engine; only needed where engines can't be downloaded.)
import 'reflect-metadata';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import bcrypt from 'bcryptjs';
import { PrismaClient } from '@prisma/client';

const dbUrl = process.env.DATABASE_URL;
if (!dbUrl || !/test/i.test(new URL(dbUrl).pathname)) {
  console.error('Refusing to run: DATABASE_URL must point to a database whose name contains "test".');
  process.exit(1);
}
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET ??= 'integration-test-secret-'.padEnd(40, 'x');
process.env.SMTP_HOST ??= 'localhost';
process.env.SMTP_PORT ??= '2525';
process.env.SMTP_USER ??= 'u';
process.env.SMTP_PASSWORD ??= 'p';
process.env.SMTP_FROM ??= 'shop@example.com';
process.env.CLOUDINARY_CLOUD_NAME ??= 'c';
process.env.CLOUDINARY_API_KEY ??= 'k';
process.env.CLOUDINARY_API_SECRET ??= 's';
process.env.FRONTEND_URL ??= 'http://localhost:5173';
process.env.TRUST_PROXY_HOPS = '1'; // lets each request use its own fake IP via X-Forwarded-For

const logOpts = { log: [{ emit: 'event', level: 'query' }] } as const;
let prisma: PrismaClient;
if (process.env.USE_PG_ADAPTER === '1') {
  const { PrismaPg } = await import('@prisma/adapter-pg' as string);
  prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: dbUrl }), ...logOpts } as never);
} else {
  prisma = new PrismaClient(logOpts as never);
}
let queryCount = 0;
(prisma as unknown as { $on: (e: string, cb: () => void) => void }).$on('query', () => queryCount++);

const { buildContainer } = await import('../src/lib/di/container.js');
const { createApp } = await import('../src/app.js');
const { TOKENS } = await import('../src/lib/di/tokenSingleton.js');

// ---- fakes ---------------------------------------------------------------------
const mails: { to: string; text: string }[] = [];
const lastCode = () => /\b(\d{6})\b/.exec(mails.at(-1)!.text)![1]!;
let uploadSeq = 0;
const liveImages = new Set<string>();
const fakeImages = {
  upload: async () => {
    const n = ++uploadSeq;
    liveImages.add(`pid-${n}`);
    return { url: `https://img.test/${n}.png`, publicId: `pid-${n}` };
  },
  delete: async (id?: string | null) => void (id && liveImages.delete(id)),
  deleteMany: async (ids: (string | null | undefined)[]) => ids.forEach((i) => i && liveImages.delete(i)),
};

const container = buildContainer(prisma);
container.registerInstance(TOKENS.Mail, { send: async (m: { to: string; text: string }) => void mails.push(m) });
container.registerInstance(TOKENS.Image, fakeImages);
const server = createApp(container).listen(0);
const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1`;

// ---- helpers --------------------------------------------------------------------
let ipSeq = 0;
interface Opts { token?: string; body?: unknown; form?: FormData; ip?: string; cookie?: string; origin?: string; cookieMode?: boolean }
async function api(method: string, path: string, o: Opts = {}) {
  const headers: Record<string, string> = { 'x-forwarded-for': o.ip ?? `10.1.${Math.floor(++ipSeq / 250)}.${ipSeq % 250}` };
  if (o.token) headers.authorization = `Bearer ${o.token}`;
  if (o.cookie) headers.cookie = `sm_token=${o.cookie}`;
  if (o.origin) headers.origin = o.origin;
  if (o.cookieMode) headers['x-auth-mode'] = 'cookie';
  if (o.body !== undefined) headers['content-type'] = 'application/json';
  const res = await fetch(base + path, {
    method,
    headers,
    body: o.form ?? (o.body !== undefined ? JSON.stringify(o.body) : undefined),
  });
  const text = await res.text();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const json: any = text ? JSON.parse(text) : null;
  return { status: res.status, json, data: json?.data, headers: res.headers };
}
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
const pngForm = (field = 'image', n = 1) => {
  const f = new FormData();
  for (let i = 0; i < n; i++) f.append(field, new Blob([PNG], { type: 'image/png' }), `p${i}.png`);
  return f;
};

const results: string[] = [];
let failures = 0;
async function check(name: string, fn: () => Promise<void>) {
  try {
    await fn();
    results.push(`PASS  ${name}`);
  } catch (e) {
    failures++;
    results.push(`FAIL  ${name}\n        ${(e as Error).message.split('\n')[0]}`);
  }
}
const sql = (q: string) => prisma.$queryRawUnsafe<Record<string, unknown>[]>(q);
const rejects = async (q: string) => {
  try {
    await prisma.$executeRawUnsafe(q);
  } catch (e) {
    return (e as Error).message;
  }
  return null;
};

// ---- reset + seed admin ----------------------------------------------------------
await prisma.$executeRawUnsafe(
  'TRUNCATE "InventoryMovement","ProductImage","ProductVariant","Product","Category","Otp","Admin","StoreSettings" RESTART IDENTITY CASCADE',
);
await prisma.admin.create({
  data: { email: 'admin@example.com', passwordHash: await bcrypt.hash('Original-Pass-1', 4) },
});

let token = '';
const login = async (email: string, password: string) => api('POST', '/admin/auth/login', { body: { email, password } });
/** The value of the sm_token cookie set by a response ('' when it was cleared, null when not set). */
const cookieValue = (r: { headers: Headers }) => {
  const m = /(?:^|,\s*)sm_token=([^;]*)/.exec(r.headers.get('set-cookie') ?? '');
  return m ? decodeURIComponent(m[1]!) : null;
};

// =============================== AUTH ==================================================
await check('login: wrong password 401, correct password returns JWT', async () => {
  assert.equal((await login('admin@example.com', 'Wrong-Pass-1')).status, 401);
  const ok = await login('admin@example.com', 'Original-Pass-1');
  assert.equal(ok.status, 200);
  token = ok.data.token;
  assert.ok(token.split('.').length === 3);
});
await check('login sets the httpOnly auth cookie (same JWT, Path=/, SameSite=Lax, lifetime = token lifetime)', async () => {
  const ok = await login('admin@example.com', 'Original-Pass-1');
  const setCookie = ok.headers.get('set-cookie') ?? '';
  assert.equal(cookieValue(ok), ok.data.token);
  assert.match(setCookie, /HttpOnly/i);
  assert.match(setCookie, /Path=\//);
  assert.match(setCookie, /SameSite=Lax/i);
  const claims = JSON.parse(Buffer.from(ok.data.token.split('.')[1], 'base64url').toString()) as { exp: number; iat: number };
  const maxAge = Number(/Max-Age=(\d+)/i.exec(setCookie)?.[1]);
  assert.ok(Math.abs(maxAge - (claims.exp - claims.iat)) <= 2, `Max-Age ${maxAge} vs token lifetime ${claims.exp - claims.iat}`);
  assert.ok(!/Domain=/i.test(setCookie));
  // a failed login must not set a cookie
  assert.equal(cookieValue(await login('admin@example.com', 'Wrong-Pass-1')), null);
});
await check('X-Auth-Mode: cookie keeps the JWT out of the body (cookie still set); other clients still get token', async () => {
  const web = await api('POST', '/admin/auth/login', { body: { email: 'admin@example.com', password: 'Original-Pass-1' }, cookieMode: true });
  assert.equal(web.status, 200);
  assert.equal(web.data.token, undefined);
  assert.equal(web.data.admin.email, 'admin@example.com');
  assert.ok(cookieValue(web), 'cookie must still be set');
  assert.ok(!JSON.stringify(web.json).includes(cookieValue(web)!), 'JWT must not appear anywhere in the body');
  const plain = await api('POST', '/admin/auth/login', { body: { email: 'admin@example.com', password: 'Original-Pass-1' } });
  assert.ok(plain.data.token);
});
await check('GET /admin/auth/me with valid token', async () => {
  assert.equal((await api('GET', '/admin/auth/me', { token })).data.email, 'admin@example.com');
});

const oldToken = token;
await check('forgot-password: same generic answer for unknown and known e-mail; OTP e-mailed, never in response', async () => {
  const a = await api('POST', '/admin/auth/forgot-password', { body: { email: 'nobody@example.com' } });
  const before = mails.length;
  const b = await api('POST', '/admin/auth/forgot-password', { body: { email: 'admin@example.com' } });
  assert.equal(a.status, 200);
  assert.equal(b.status, 200);
  assert.deepEqual(a.data, b.data);
  assert.equal(mails.length, before + 1);
  assert.equal(mails.at(-1)!.to, 'admin@example.com');
  assert.ok(!JSON.stringify(b.json).includes(lastCode()));
});
await check('OTP is stored hashed (HMAC), not in plain text', async () => {
  const [row] = await sql('SELECT "codeHash" FROM "Otp" ORDER BY "createdAt" DESC LIMIT 1');
  assert.match(String(row!.codeHash), /^[0-9a-f]{64}$/);
  assert.notEqual(row!.codeHash, lastCode());
});
await check('resend cooldown: immediate second request sends nothing (still generic 200)', async () => {
  const before = mails.length;
  const r = await api('POST', '/admin/auth/forgot-password', { body: { email: 'admin@example.com' } });
  assert.equal(r.status, 200);
  assert.equal(mails.length, before);
});
await check('reset-password: wrong code 400; right code 200; OTP cannot be reused', async () => {
  const code = lastCode();
  const wrong = code === '000000' ? '111111' : '000000';
  const body = { email: 'admin@example.com', otp: wrong, newPassword: 'Second-Pass-2' };
  assert.equal((await api('POST', '/admin/auth/reset-password', { body })).status, 400);
  const ok = await api('POST', '/admin/auth/reset-password', { body: { ...body, otp: code } });
  assert.equal(ok.status, 200);
  assert.equal(cookieValue(ok), '', 'reset-password must clear the auth cookie');
  const reuse = await api('POST', '/admin/auth/reset-password', { body: { ...body, otp: code, newPassword: 'Third-Pass-3' } });
  assert.equal(reuse.status, 400);
});
await check('tokenVersion: token issued BEFORE the password reset is now rejected', async () => {
  assert.equal((await api('GET', '/admin/auth/me', { token: oldToken })).status, 401);
});
await check('login works with the new password only', async () => {
  assert.equal((await login('admin@example.com', 'Original-Pass-1')).status, 401);
  const ok = await login('admin@example.com', 'Second-Pass-2');
  assert.equal(ok.status, 200);
  token = ok.data.token;
});
await check('change-password: max 5 attempts, then even the right code is refused', async () => {
  await api('POST', '/admin/auth/change-password/request', { token });
  const code = lastCode();
  const wrong = code === '000000' ? '111111' : '000000';
  for (let i = 0; i < 5; i++) {
    const r = await api('POST', '/admin/auth/change-password/confirm', { token, body: { otp: wrong, newPassword: 'Fourth-Pass-4' } });
    assert.equal(r.status, 400);
  }
  const late = await api('POST', '/admin/auth/change-password/confirm', { token, body: { otp: code, newPassword: 'Fourth-Pass-4' } });
  assert.equal(late.status, 400);
});
await check('change-password: cooldown 429; after cooldown a new OTP invalidates the old one', async () => {
  const early = await api('POST', '/admin/auth/change-password/request', { token });
  assert.equal(early.status, 429);
  assert.equal(early.json.error.code, 'OTP_COOLDOWN');
  await sql(`UPDATE "Otp" SET "createdAt" = now() - interval '2 minutes'`); // simulate waiting
  const oldCode = lastCode();
  assert.equal((await api('POST', '/admin/auth/change-password/request', { token })).status, 200);
  const newCode = lastCode();
  const [{ n }] = (await sql(`SELECT count(*)::int AS n FROM "Otp" WHERE purpose='CHANGE_PASSWORD' AND "usedAt" IS NULL`)) as [{ n: number }];
  assert.equal(n, 1); // exactly one active OTP
  if (oldCode !== newCode) {
    const stale = await api('POST', '/admin/auth/change-password/confirm', { token, body: { otp: oldCode, newPassword: 'Fourth-Pass-4' } });
    assert.equal(stale.status, 400);
  }
});
await check('change-password: OTP expiry enforced', async () => {
  await sql(`UPDATE "Otp" SET "expiresAt" = now() - interval '1 minute' WHERE "usedAt" IS NULL`);
  const r = await api('POST', '/admin/auth/change-password/confirm', { token, body: { otp: lastCode(), newPassword: 'Fourth-Pass-4' } });
  assert.equal(r.status, 400);
});
await check('change-password: success returns a fresh token; old token dies; DB tokenVersion incremented', async () => {
  await sql(`UPDATE "Otp" SET "createdAt" = now() - interval '2 minutes'`);
  await api('POST', '/admin/auth/change-password/request', { token });
  const [{ v: before }] = (await sql('SELECT "tokenVersion" AS v FROM "Admin"')) as [{ v: number }];
  const r = await api('POST', '/admin/auth/change-password/confirm', { token, body: { otp: lastCode(), newPassword: 'Fourth-Pass-4' } });
  assert.equal(r.status, 200);
  assert.equal(cookieValue(r), r.data.token, 'change-password/confirm must refresh the cookie');
  const [{ v: after }] = (await sql('SELECT "tokenVersion" AS v FROM "Admin"')) as [{ v: number }];
  assert.equal(after, before + 1);
  assert.equal((await api('GET', '/admin/auth/me', { token })).status, 401);
  token = r.data.token;
  assert.equal((await api('GET', '/admin/auth/me', { token })).status, 200);
});
await check('change-email: OTP goes to the NEW address; confirm switches login e-mail', async () => {
  const req = await api('POST', '/admin/auth/change-email/request', { token, body: { newEmail: 'Owner@Example.com' } });
  assert.equal(req.status, 200);
  assert.equal(mails.at(-1)!.to, 'owner@example.com');
  const r = await api('POST', '/admin/auth/change-email/confirm', { token, body: { otp: lastCode() } });
  assert.equal(r.status, 200);
  assert.equal(r.data.admin.email, 'owner@example.com');
  assert.equal(cookieValue(r), r.data.token, 'change-email/confirm must refresh the cookie');
  token = r.data.token;
  assert.equal((await login('admin@example.com', 'Fourth-Pass-4')).status, 401);
  assert.equal((await login('owner@example.com', 'Fourth-Pass-4')).status, 200);
});

// ============================== COOKIE AUTH + CSRF =====================================
const GOOD_ORIGIN = 'http://localhost:5173';
await check('cookie auth: GET /me works with the cookie alone; garbage cookie -> 401; Bearer still works', async () => {
  assert.equal((await api('GET', '/admin/auth/me', { cookie: token })).data.email, 'owner@example.com');
  assert.equal((await api('GET', '/admin/auth/me', { cookie: 'garbage' })).status, 401);
  assert.equal((await api('GET', '/admin/auth/me', { token })).status, 200);
  assert.equal((await api('GET', '/admin/auth/me')).status, 401);
});
await check('cookie auth: Bearer header wins over a bad cookie; bad Bearer is not rescued by a good cookie', async () => {
  assert.equal((await api('GET', '/admin/auth/me', { token, cookie: 'garbage' })).status, 200);
  assert.equal((await api('GET', '/admin/auth/me', { token: 'garbage', cookie: token })).status, 401);
});
await check('CSRF: cookie-authenticated writes need an allowed Origin (403 without / with a foreign one)', async () => {
  const body = { name: 'Cookie test category' };
  assert.equal((await api('POST', '/admin/categories', { cookie: token, body })).status, 403);
  assert.equal((await api('POST', '/admin/categories', { cookie: token, body, origin: 'https://evil.example' })).status, 403);
  assert.equal((await api('POST', '/admin/categories', { cookie: token, body, origin: GOOD_ORIGIN + '.evil.example' })).status, 403);
  const [{ n }] = (await sql(`SELECT count(*)::int AS n FROM "Category" WHERE name = 'Cookie test category'`)) as [{ n: number }];
  assert.equal(n, 0, 'a rejected request must not write anything');
});
await check('CSRF: allowed Origin + cookie can write (POST, PATCH, DELETE); multipart upload too', async () => {
  const created = await api('POST', '/admin/categories', { cookie: token, origin: GOOD_ORIGIN, body: { name: 'Cookie test category' } });
  assert.equal(created.status, 201);
  const id = created.data.id as string;
  assert.equal((await api('PATCH', `/admin/categories/${id}`, { cookie: token, origin: GOOD_ORIGIN, body: { description: 'x' } })).status, 200);
  assert.equal((await api('PUT', `/admin/categories/${id}/image`, { cookie: token, origin: GOOD_ORIGIN, form: pngForm() })).status, 200);
  assert.equal((await api('PUT', `/admin/categories/${id}/image`, { cookie: token, form: pngForm() })).status, 403);
  assert.equal((await api('DELETE', `/admin/categories/${id}`, { cookie: token })).status, 403);
  assert.equal((await api('DELETE', `/admin/categories/${id}`, { cookie: token, origin: GOOD_ORIGIN })).status, 204);
});
await check('compat: Bearer clients do not need an Origin header (existing API clients keep working)', async () => {
  const created = await api('POST', '/admin/categories', { token, body: { name: 'Bearer test category' } });
  assert.equal(created.status, 201);
  assert.equal((await api('DELETE', `/admin/categories/${created.data.id}`, { token })).status, 204);
});
await check('CORS: allowed origin gets credentials; foreign origin gets no CORS headers', async () => {
  const ok = await fetch(base + '/categories', { headers: { origin: GOOD_ORIGIN } });
  assert.equal(ok.headers.get('access-control-allow-origin'), GOOD_ORIGIN);
  assert.equal(ok.headers.get('access-control-allow-credentials'), 'true');
  const bad = await fetch(base + '/categories', { headers: { origin: 'https://evil.example' } });
  assert.equal(bad.headers.get('access-control-allow-origin'), null);
});
await check('logout: clears the cookie; the JWT itself stays valid until expiry (documented)', async () => {
  const r = await api('POST', '/admin/auth/logout');
  assert.equal(r.status, 200);
  assert.equal(cookieValue(r), '');
  assert.match(r.headers.get('set-cookie') ?? '', /Expires=Thu, 01 Jan 1970|Max-Age=0/i);
  assert.equal((await api('GET', '/admin/auth/me', { token })).status, 200);
});

// ============================== CATEGORIES ============================================
let catDrinks = '', catFood = '', catEmpty = '';
await check('categories: create, duplicate name 409, validation', async () => {
  const a = await api('POST', '/admin/categories', { token, body: { name: 'Drinks', displayOrder: 2 } });
  const b = await api('POST', '/admin/categories', { token, body: { name: 'Food', displayOrder: 1 } });
  const c = await api('POST', '/admin/categories', { token, body: { name: 'Empty', isActive: false } });
  assert.deepEqual([a.status, b.status, c.status], [201, 201, 201]);
  [catDrinks, catFood, catEmpty] = [a.data.id, b.data.id, c.data.id];
  assert.equal((await api('POST', '/admin/categories', { token, body: { name: 'Drinks' } })).status, 409);
  assert.equal((await api('POST', '/admin/categories', { token, body: { name: '' } })).status, 400);
});
await check('categories: public list = active only, ordered by displayOrder', async () => {
  const r = await api('GET', '/categories');
  assert.deepEqual(r.data.map((c: { name: string }) => c.name), ['Food', 'Drinks']);
  assert.ok(!('isActive' in r.data[0]) && !('imagePublicId' in r.data[0]));
});
await check('categories: image upload, replace (old one removed), remove', async () => {
  const up = await api('PUT', `/admin/categories/${catFood}/image`, { token, form: pngForm() });
  assert.equal(up.status, 200);
  assert.ok(up.data.imageUrl);
  const live1 = liveImages.size;
  const rep = await api('PUT', `/admin/categories/${catFood}/image`, { token, form: pngForm() });
  assert.equal(rep.status, 200);
  assert.equal(liveImages.size, live1); // one added, one removed
  assert.equal((await api('DELETE', `/admin/categories/${catFood}/image`, { token })).data.imageUrl, null);
  assert.equal(liveImages.size, live1 - 1);
});

// ============================== PRODUCTS ==============================================
const P = (token_: string, body: unknown) => api('POST', '/admin/products', { token: token_, body });
let milk: any, cola: any, rice: any;
await check('products: simple product, derived fields + initial-stock movement', async () => {
  const r = await P(token, { name: 'Milk', categoryId: catFood, sku: 'MILK-1', price: 20, oldPrice: 25, quantity: 10 });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  milk = r.data;
  assert.equal(milk.displayPrice, 20);
  assert.equal(milk.isDiscounted, true);
  assert.equal(milk.inStock, true);
  const [{ n }] = (await sql(`SELECT count(*)::int AS n FROM "InventoryMovement" WHERE "productId"='${milk.id}'`)) as [{ n: number }];
  assert.equal(n, 1);
});
await check('products: variants — displayPrice = min active variant, discount/stock from variants', async () => {
  const r = await P(token, {
    name: 'Coca-Cola',
    categoryId: catDrinks,
    unit: 'LITER',
    variants: [
      { name: '2 Liters', sku: 'COLA-2', price: 25, quantity: 0 },
      { name: '1 Liter', sku: 'COLA-1', price: 15, oldPrice: 20, quantity: 5 },
    ],
  });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  cola = r.data;
  assert.equal(cola.displayPrice, 15);
  assert.equal(cola.isDiscounted, true);
  assert.equal(cola.inStock, true);
  assert.equal(cola.price, null);
  assert.equal(cola.variants.length, 2);
});
await check('products: validation & uniqueness rules', async () => {
  assert.equal((await P(token, { name: 'X', categoryId: catFood, sku: 'MILK-1', price: 5 })).status, 409); // product SKU
  assert.equal((await P(token, { name: 'Y', categoryId: catFood, sku: 'COLA-1', price: 5 })).status, 409); // SKU used by a variant
  assert.equal((await P(token, { name: 'Z', categoryId: catFood, sku: 'Z1', price: 5, quantity: 1.5 })).status, 400); // PIECE needs whole qty
  assert.equal((await P(token, { name: 'W', categoryId: catFood, sku: 'W1', price: 5, oldPrice: 5 })).status, 400);
  assert.equal((await P(token, { name: 'V', categoryId: '99999999-9999-4999-8999-999999999999', sku: 'V1', price: 5 })).status, 400);
  const kg = await P(token, { name: 'Sugar', categoryId: catFood, sku: 'SUG-1', price: 30, unit: 'KG', quantity: 2.5 });
  assert.equal(kg.status, 201); // fractional OK for KG
  assert.equal(kg.data.quantity, 2.5);
});
await check('products: parent price/stock cannot be edited when product has variants', async () => {
  const r = await api('PATCH', `/admin/products/${cola.id}`, { token, body: { price: 1 } });
  assert.equal(r.status, 400);
  const ok = await api('PATCH', `/admin/products/${cola.id}`, { token, body: { description: 'Soft drink' } });
  assert.equal(ok.status, 200);
});
await check('products: variants where every variant is out of stock; showWhenOutOfStock respected', async () => {
  const hidden = await P(token, {
    name: 'Rice', categoryId: catFood, unit: 'KG', showWhenOutOfStock: false,
    variants: [{ name: '1 KG', sku: 'RICE-1', price: 30 }, { name: '5 KG', sku: 'RICE-5', price: 140 }],
  });
  rice = hidden.data;
  assert.equal(rice.inStock, false);
  const list = await api('GET', '/products?search=rice');
  assert.equal(list.data.length, 0); // hidden: out of stock + showWhenOutOfStock=false
  await api('PATCH', `/admin/products/${rice.id}`, { token, body: { showWhenOutOfStock: true } });
  const shown = await api('GET', '/products?search=rice');
  assert.equal(shown.data.length, 1);
  assert.equal(shown.data[0].inStock, false);
});

// ============================== INVENTORY =============================================
const cola1 = () => cola.variants.find((v: any) => v.sku === 'COLA-1').id as string;
const cola2 = () => cola.variants.find((v: any) => v.sku === 'COLA-2').id as string;
const adjust = (body: unknown) => api('POST', '/admin/inventory/adjust', { token, body });
await check('inventory: ADD / REMOVE / CORRECTION record previous, new, diff', async () => {
  const add = await adjust({ variantId: cola2(), type: 'ADD', quantity: 10, reason: 'Supplier delivery' });
  assert.equal(add.status, 201, JSON.stringify(add.json));
  assert.deepEqual([add.data.previousQty, add.data.newQty, add.data.diff], [0, 10, 10]);
  const rem = await adjust({ variantId: cola2(), type: 'REMOVE', quantity: 3, reason: 'Damaged bottles' });
  assert.deepEqual([rem.data.previousQty, rem.data.newQty, rem.data.diff], [10, 7, -3]);
  const cor = await adjust({ variantId: cola2(), type: 'CORRECTION', quantity: 6, reason: 'Stock count' });
  assert.deepEqual([cor.data.previousQty, cor.data.newQty, cor.data.diff], [7, 6, -1]);
});
await check('inventory: cannot go negative; must target exactly one of product/variant', async () => {
  assert.equal((await adjust({ variantId: cola2(), type: 'REMOVE', quantity: 100, reason: 'too much' })).status, 400);
  assert.equal((await adjust({ type: 'ADD', quantity: 1, reason: 'no target' })).status, 400);
  assert.equal((await adjust({ productId: milk.id, variantId: cola2(), type: 'ADD', quantity: 1, reason: 'both' })).status, 400);
  assert.equal((await adjust({ productId: cola.id, type: 'ADD', quantity: 1, reason: 'parent of variants' })).status, 400);
});
await check('inventory: stock + movement are atomic and product fields recalculated', async () => {
  const out = await adjust({ productId: milk.id, type: 'CORRECTION', quantity: 0, reason: 'Sold out' });
  assert.equal(out.status, 201);
  assert.equal((await api('GET', `/admin/products/${milk.id}`, { token })).data.inStock, false);
  await adjust({ productId: milk.id, type: 'ADD', quantity: 4, reason: 'Restock' });
  const p = (await api('GET', `/admin/products/${milk.id}`, { token })).data;
  assert.equal(p.quantity, 4);
  assert.equal(p.inStock, true);
  // quantity always equals the last movement's newQty
  const [row] = await sql(`SELECT "newQty"::float AS q FROM "InventoryMovement" WHERE "productId"='${milk.id}' ORDER BY "createdAt" DESC, id LIMIT 1`);
  assert.equal(row!.q, 4);
});
await check('inventory: concurrent REMOVEs cannot oversell (one wins, stock stays valid)', async () => {
  await adjust({ productId: milk.id, type: 'CORRECTION', quantity: 10, reason: 'Reset for race test' });
  const [a, b] = await Promise.all([
    adjust({ productId: milk.id, type: 'REMOVE', quantity: 8, reason: 'Race A' }),
    adjust({ productId: milk.id, type: 'REMOVE', quantity: 8, reason: 'Race B' }),
  ]);
  assert.deepEqual([a.status, b.status].sort(), [201, a.status === 201 && b.status === 201 ? 0 : [a.status, b.status].find((s) => s !== 201)!].sort());
  assert.equal([a.status, b.status].filter((s) => s === 201).length, 1);
  assert.equal((await api('GET', `/admin/products/${milk.id}`, { token })).data.quantity, 2);
});
await check('inventory: whole-number units reject fractional stock', async () => {
  assert.equal((await adjust({ productId: milk.id, type: 'ADD', quantity: 0.5, reason: 'fraction' })).status, 400);
});
await check('inventory: movement history (filter by product includes its variants), paginated', async () => {
  const r = await api('GET', `/admin/inventory/movements?productId=${cola.id}&limit=2`, { token });
  assert.equal(r.status, 200);
  assert.ok(r.data.length <= 2 && r.json.meta.total >= 4);
  assert.ok(r.data.every((m: any) => m.variant?.productId === cola.id));
});
await check('DB CHECK: movement with BOTH product and variant is rejected', async () => {
  const msg = await rejects(`INSERT INTO "InventoryMovement"(id,"productId","variantId",type,"previousQty","newQty",diff,reason,"adminId") SELECT 'x1','${milk.id}','${cola1()}','ADD',0,1,1,'t',id FROM "Admin" LIMIT 1`);
  assert.match(msg ?? '', /single_target_chk/);
});
await check('DB CHECK: movement with NEITHER product nor variant is rejected', async () => {
  const msg = await rejects(`INSERT INTO "InventoryMovement"(id,type,"previousQty","newQty",diff,reason,"adminId") SELECT 'x2','ADD',0,1,1,'t',id FROM "Admin" LIMIT 1`);
  assert.match(msg ?? '', /single_target_chk/);
});
await check('DB CHECK: negative stock rejected on product, variant and movement', async () => {
  assert.match((await rejects(`UPDATE "Product" SET quantity = -1 WHERE id='${milk.id}'`)) ?? '', /quantity_chk/);
  assert.match((await rejects(`UPDATE "ProductVariant" SET quantity = -1 WHERE id='${cola1()}'`)) ?? '', /quantity_chk/);
  assert.match((await rejects(`INSERT INTO "InventoryMovement"(id,"productId",type,"previousQty","newQty",diff,reason,"adminId") SELECT 'x3','${milk.id}','ADD',0,-1,-1,'t',id FROM "Admin" LIMIT 1`)) ?? '', /qty_chk/);
});

// ============================== VARIANTS ==============================================
await check('variants: deactivating the cheapest variant recalculates displayPrice', async () => {
  assert.equal((await api('GET', `/admin/products/${cola.id}`, { token })).data.displayPrice, 15);
  const r = await api('PATCH', `/admin/products/${cola.id}/variants/${cola1()}`, { token, body: { isActive: false } });
  assert.equal(r.status, 200);
  assert.equal(r.data.displayPrice, 25);
  assert.equal(r.data.isDiscounted, false); // the only discounted variant is inactive
  const pub = await api('GET', `/products/${cola.id}`);
  assert.equal(pub.data.variants.length, 1); // inactive variant hidden
  await api('PATCH', `/admin/products/${cola.id}/variants/${cola1()}`, { token, body: { isActive: true } });
});
await check('variants: add variant with initial stock; price rule; delete rules', async () => {
  const bad = await api('POST', `/admin/products/${cola.id}/variants`, { token, body: { name: '500ml', sku: 'COLA-05', price: 10, oldPrice: 8 } });
  assert.equal(bad.status, 400);
  const add = await api('POST', `/admin/products/${cola.id}/variants`, { token, body: { name: '500ml', sku: 'COLA-05', price: 8, quantity: 12 } });
  assert.equal(add.status, 201);
  assert.equal(add.data.displayPrice, 8);
  const vid = add.data.variants.find((v: any) => v.sku === 'COLA-05').id;
  assert.equal((await api('DELETE', `/admin/products/${cola.id}/variants/${vid}`, { token })).status, 409); // has stock history
  const fresh = await api('POST', `/admin/products/${cola.id}/variants`, { token, body: { name: 'Temp', sku: 'COLA-T', price: 9 } });
  const tid = fresh.data.variants.find((v: any) => v.sku === 'COLA-T').id;
  assert.equal((await api('DELETE', `/admin/products/${cola.id}/variants/${tid}`, { token })).status, 200);
  cola = (await api('GET', `/admin/products/${cola.id}`, { token })).data;
});
await check('variants: variant endpoints rejected for a product without variants', async () => {
  const r = await api('POST', `/admin/products/${milk.id}/variants`, { token, body: { name: 'x', sku: 'X-1', price: 3 } });
  assert.equal(r.status, 400);
});

// ============================== PUBLIC LISTING ========================================
await check('public: search is case-insensitive; no admin fields leak', async () => {
  const r = await api('GET', '/products?search=COCA');
  assert.equal(r.data.length, 1);
  const item = r.data[0];
  for (const k of ['quantity', 'archivedAt', 'isActive', 'featuredOrder', 'displayPrice', 'showWhenOutOfStock']) {
    assert.ok(!(k in item), `leaked ${k}`);
  }
  assert.ok(item.variants.every((v: any) => !('quantity' in v) && !('sku' in v)));
});
await check('public: filter by category, available, discounted', async () => {
  assert.deepEqual((await api('GET', `/products?categoryId=${catDrinks}`)).data.map((p: any) => p.name), ['Coca-Cola']);
  const avail = (await api('GET', '/products?available=true')).data.map((p: any) => p.name);
  assert.ok(avail.includes('Milk') && !avail.includes('Rice'));
  const disc = (await api('GET', '/products?discounted=true')).data.map((p: any) => p.name);
  assert.ok(disc.includes('Milk') && disc.includes('Coca-Cola'));
});
await check('public: sort by price asc / desc (variant products sort by lowest price)', async () => {
  const asc = (await api('GET', '/products?sort=price_asc')).data.map((p: any) => p.price);
  const desc = (await api('GET', '/products?sort=price_desc')).data.map((p: any) => p.price);
  assert.deepEqual(asc, [...asc].sort((a, b) => a - b));
  assert.deepEqual(desc, [...desc].sort((a, b) => b - a));
  assert.ok(asc.length >= 4);
});
await check('public: pagination meta', async () => {
  const r = await api('GET', '/products?limit=2&page=2');
  assert.equal(r.data.length, 2);
  assert.equal(r.json.meta.page, 2);
  assert.ok(r.json.meta.total >= 4 && r.json.meta.totalPages >= 2);
});
await check('public: inactive category hides its products; inactive product hidden', async () => {
  await api('PATCH', `/admin/categories/${catDrinks}/status`, { token, body: { isActive: false } });
  assert.equal((await api('GET', '/products?search=coca')).data.length, 0);
  assert.equal((await api('GET', `/products/${cola.id}`)).status, 404);
  await api('PATCH', `/admin/categories/${catDrinks}/status`, { token, body: { isActive: true } });
  await api('PATCH', `/admin/products/${milk.id}/status`, { token, body: { isActive: false } });
  assert.equal((await api('GET', '/products?search=milk')).data.length, 0);
  await api('PATCH', `/admin/products/${milk.id}/status`, { token, body: { isActive: true } });
});
await check('N+1: query count per listing is constant, independent of page size', async () => {
  for (let i = 0; i < 12; i++) {
    await P(token, { name: `Bulk ${i}`, categoryId: catFood, sku: `BULK-${i}`, price: 5 + i, quantity: 1,
      ...(i % 2 ? {} : {}) });
  }
  await P(token, { name: 'Bulk V', categoryId: catFood, variants: [{ name: 'a', sku: 'BV-a', price: 3, quantity: 1 }, { name: 'b', sku: 'BV-b', price: 4, quantity: 1 }] });
  const count = async (qs: string) => {
    queryCount = 0;
    const r = await api('GET', `/products?${qs}`);
    assert.equal(r.status, 200);
    return { queries: queryCount, items: r.data.length };
  };
  const small = await count('limit=2');
  const large = await count('limit=20');
  assert.ok(large.items > small.items, 'page sizes differ');
  assert.equal(large.queries, small.queries, `queries grew with page size: ${small.queries} -> ${large.queries}`);
  assert.ok(large.queries <= 6, `expected a handful of queries, got ${large.queries}`);
  results.push(`      (listing used ${large.queries} SQL queries for ${large.items} products, ${small.queries} for ${small.items})`);
});

// ============================== FEATURED ==============================================
await check('featured: manual order, only visible products, archived products disappear', async () => {
  await api('PATCH', `/admin/products/${milk.id}/featured`, { token, body: { isFeatured: true, featuredOrder: 2 } });
  await api('PATCH', `/admin/products/${cola.id}/featured`, { token, body: { isFeatured: true, featuredOrder: 1 } });
  assert.deepEqual((await api('GET', '/products/featured')).data.map((p: any) => p.name), ['Coca-Cola', 'Milk']);
  assert.equal((await api('DELETE', `/admin/products/${milk.id}`, { token })).status, 200); // archive
  assert.deepEqual((await api('GET', '/products/featured')).data.map((p: any) => p.name), ['Coca-Cola']);
  assert.equal((await api('GET', `/products/${milk.id}`)).status, 404);
  const archived = (await api('GET', '/admin/products?archived=true', { token })).data;
  assert.ok(archived.some((p: any) => p.id === milk.id && p.isFeatured === false));
  assert.equal((await api('PATCH', `/admin/products/${milk.id}`, { token, body: { name: 'Milk 2' } })).status, 409);
  assert.equal((await api('POST', `/admin/products/${milk.id}/restore`, { token })).status, 200);
});
await check('categories: delete blocked while products exist (409), allowed when empty (204)', async () => {
  assert.equal((await api('DELETE', `/admin/categories/${catFood}`, { token })).status, 409);
  assert.equal((await api('DELETE', `/admin/categories/${catEmpty}`, { token })).status, 204);
});

// ============================== IMAGES ================================================
await check('product images: max 4 enforced without uploading extra files', async () => {
  const r1 = await api('POST', `/admin/products/${cola.id}/images`, { token, form: pngForm('images', 3) });
  assert.equal(r1.status, 201);
  assert.equal(r1.data.images.length, 3);
  const before = liveImages.size;
  const r2 = await api('POST', `/admin/products/${cola.id}/images`, { token, form: pngForm('images', 2) });
  assert.equal(r2.status, 400);
  assert.equal(liveImages.size, before); // nothing uploaded / nothing leaked
  const r3 = await api('POST', `/admin/products/${cola.id}/images`, { token, form: pngForm('images', 1) });
  assert.equal(r3.data.images.length, 4);
  const imgId = r3.data.images[0].id;
  const del = await api('DELETE', `/admin/products/${cola.id}/images/${imgId}`, { token });
  assert.equal(del.data.images.length, 3);
  assert.equal(liveImages.size, before + 1 - 1);
  const pub = await api('GET', `/products/${cola.id}`);
  assert.equal(pub.data.images.length, 3);
  assert.ok(!('publicId' in pub.data.images[0]));
});
await check('image uploads reject text files disguised as PNG and wrong content types', async () => {
  const f = new FormData();
  f.append('images', new Blob(['hello'], { type: 'image/png' }), 'x.png');
  assert.equal((await api('POST', `/admin/products/${cola.id}/images`, { token, form: f })).status, 400);
  const g = new FormData();
  g.append('images', new Blob([PNG], { type: 'application/pdf' }), 'x.pdf');
  assert.equal((await api('POST', `/admin/products/${cola.id}/images`, { token, form: g })).status, 400);
});
await check('variant image upload / remove cleans up storage', async () => {
  const v = cola.variants[0].id;
  const before = liveImages.size;
  const up = await api('PUT', `/admin/products/${cola.id}/variants/${v}/image`, { token, form: pngForm() });
  assert.equal(up.status, 200);
  assert.equal(liveImages.size, before + 1);
  await api('DELETE', `/admin/products/${cola.id}/variants/${v}/image`, { token });
  assert.equal(liveImages.size, before);
});

// ============================== STORE =================================================
await check('store: default row created on first read; update; validation; images', async () => {
  const first = await api('GET', '/store');
  assert.equal(first.status, 200);
  assert.deepEqual(first.data.businessHours, {});
  const up = await api('PUT', '/admin/store', { token, body: {
    name: 'Al Amal Market', address: '12 El Tahrir St, Cairo', phone: '+20 2 2345 6789', whatsapp: '+201001234567',
    businessHours: { sat: '09:00-23:00', fri: 'closed' }, facebookUrl: 'https://facebook.com/alamal',
  } });
  assert.equal(up.status, 200, JSON.stringify(up.json));
  assert.equal((await api('GET', '/store')).data.businessHours.fri, 'closed');
  assert.equal((await api('PUT', '/admin/store', { token, body: { whatsapp: 'abc' } })).status, 400);
  assert.equal((await api('PUT', '/admin/store', { token, body: { facebookUrl: 'http://insecure.example' } })).status, 400);
  const logo = await api('PUT', '/admin/store/logo', { token, form: pngForm() });
  assert.ok(logo.data.logoUrl);
  assert.ok(!('logoPublicId' in (await api('GET', '/store')).data));
  assert.equal((await api('PUT', '/admin/store/banner', { token, form: pngForm() })).status, 400);
});
await check('admin endpoints all reject missing tokens', async () => {
  for (const [m, p] of [['GET', '/admin/products'], ['POST', '/admin/categories'], ['POST', '/admin/inventory/adjust'], ['PUT', '/admin/store'], ['GET', '/admin/inventory/movements']]) {
    assert.equal((await api(m!, p!)).status, 401, `${m} ${p}`);
  }
});

// ============================== RATE LIMITS ===========================================
await check('rate limits: login (5 failures), OTP request (3), OTP verify (5)', async () => {
  const ip = '203.0.113.7';
  const statuses: number[] = [];
  for (let i = 0; i < 6; i++) statuses.push((await api('POST', '/admin/auth/login', { ip, body: { email: 'owner@example.com', password: 'Wrong-Pass-9' } })).status);
  assert.deepEqual(statuses, [401, 401, 401, 401, 401, 429]);
  // successful logins from another IP are not counted as failures
  const ip2 = '203.0.113.8';
  for (let i = 0; i < 8; i++) assert.equal((await api('POST', '/admin/auth/login', { ip: ip2, body: { email: 'owner@example.com', password: 'Fourth-Pass-4' } })).status, 200);

  const ip3 = '203.0.113.9';
  const otp: number[] = [];
  for (let i = 0; i < 4; i++) otp.push((await api('POST', '/admin/auth/forgot-password', { ip: ip3, body: { email: 'owner@example.com' } })).status);
  assert.deepEqual(otp, [200, 200, 200, 429]);

  const ip4 = '203.0.113.10';
  const verify: number[] = [];
  for (let i = 0; i < 6; i++) verify.push((await api('POST', '/admin/auth/change-password/confirm', { ip: ip4, token, body: { otp: '123456', newPassword: 'Fifth-Pass-5' } })).status);
  assert.equal(verify[5], 429);
  const limited = await api('POST', '/admin/auth/login', { ip, body: { email: 'owner@example.com', password: 'x' } });
  assert.equal(limited.json.error.code, 'RATE_LIMITED');
  assert.ok(limited.headers.get('retry-after'));
});

server.close();
await prisma.$disconnect();
console.log(results.join('\n'));
console.log(failures ? `\n${failures} CHECK(S) FAILED` : `\nAll checks passed`);
process.exit(failures ? 1 : 0);
