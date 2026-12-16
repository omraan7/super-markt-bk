# Supermarket Backend (Egypt)

Backend for a single-branch supermarket **catalog and storefront**. Customers browse; the owner manages
everything through one admin account. There is no cart, no orders, no payments, no delivery and no
customer accounts. WhatsApp click-to-chat is handled by the frontend.

> **Integrating a frontend or another service?** Read [`BACKEND_DOCUMENTATION.md`](./BACKEND_DOCUMENTATION.md): every endpoint, request/response shape, error format, TypeScript types and examples.

**Stack:** Node.js (≥ 20), Express 5, TypeScript (strict, ESM / NodeNext), PostgreSQL, Prisma 6, Zod 4,
tsyringe (DI), Cloudinary, Nodemailer (SMTP), bcryptjs, JWT. No Redis.

## Quick start

```bash
npm install
cp .env.example .env            # then edit it (see "Environment" below)
npx prisma migrate deploy       # applies the migrations to an empty PostgreSQL database
npm run seed                    # creates the single admin account
npm run dev                     # http://localhost:3000
```

- Health check: `GET /health`
- Interactive API docs (Swagger UI): `http://localhost:3000/docs` (raw spec: `/docs/openapi.json`)
- API base path: `/api/v1`

For development with schema changes use `npx prisma migrate dev` instead of `migrate deploy`.
Production: `npm run build` then `npm start` (run `npx prisma migrate deploy` on each release).

## Environment

Copy `.env.example` to `.env`. All variables are validated with Zod at startup; the server exits with a list of
the invalid variable **names** (never values) if something is wrong.

| Variable | Purpose |
|---|---|
| `NODE_ENV`, `PORT` | Runtime mode and port |
| `DATABASE_URL` | PostgreSQL connection string |
| `JWT_SECRET` | ≥ 32 random chars (`openssl rand -hex 32`). Also keys the OTP hash |
| `JWT_EXPIRES_IN` | Admin token lifetime, default `24h` |
| `ADMIN_INITIAL_EMAIL`, `ADMIN_INITIAL_PASSWORD` | Used **only** by `npm run seed` |
| `SMTP_HOST/PORT/USER/PASSWORD/FROM` | Sends OTP e-mails (port 465 = TLS, otherwise STARTTLS if offered) |
| `CLOUDINARY_CLOUD_NAME/API_KEY/API_SECRET` | Image storage |
| `FRONTEND_URL` | Allowed frontend origin(s) for CORS and the cookie origin check (comma separated) |
| `COOKIE_SAMESITE`, `COOKIE_DOMAIN` | Login cookie options (see "Cookie authentication") |
| `TRUST_PROXY_HOPS` | Number of trusted reverse-proxy hops (`0` if none). See "Rate limiting" |

Never commit `.env`. It is in `.gitignore`.

## Migrations and seed

`prisma/migrations/` contains two migrations:

1. `20261210000000_init`: all tables, enums, foreign keys, indexes (including the `pg_trgm` extension and the GIN
   trigram index on `Product.name`).
2. `20261210000100_search_index_and_constraints`: **custom SQL** for what Prisma's schema language cannot express:
   - `CHECK` that every inventory movement targets **exactly one** of `productId` / `variantId`
   - `CHECK`s that stock (product, variant, movement) is never negative
   - `CHECK` that `StoreSettings` is a single row
   - idempotent `CREATE EXTENSION pg_trgm` and trigram index (safe on a fresh database)

The trigram index is also declared in `schema.prisma` (`postgresqlExtensions` preview feature) so Prisma never
tries to drop it. The PostgreSQL user that runs migrations must be allowed to create the `pg_trgm` extension
(it is a trusted extension on PostgreSQL ≥ 13, so a normal database owner can).

`npm run seed` creates the admin from `ADMIN_INITIAL_EMAIL` / `ADMIN_INITIAL_PASSWORD`. It never overwrites an
existing admin, so it is safe to re-run. Change the password after the first login (see below). Store settings are
created automatically (with empty defaults) the first time they are read.

## Authentication (single admin)

- `POST /api/v1/admin/auth/login` returns a JWT (HS256). Send it as `Authorization: Bearer <token>`.
- The token contains the admin id and `tokenVersion`. **On every admin request** the middleware verifies the
  signature and expiry, loads the admin from PostgreSQL and rejects the token if the admin no longer exists or
  `tokenVersion` differs. Changing the password or e-mail increments `tokenVersion`, which instantly invalidates
  all older tokens. Those two endpoints return a fresh token.
- OTP flows (change password, change e-mail, forgot/reset password):
  6-digit code, 10 min expiry, stored only as an HMAC-SHA256 hash, 60 s resend cooldown, max 5 attempts, single use,
  a new code invalidates older ones, never returned in a response and never logged. Change-e-mail sends the code
  to the **new** address. Forgot-password always returns the same response, whether or not the e-mail exists.

## API overview

Public (`/api/v1`): `GET /categories`, `GET /products` (query: `search`, `categoryId`, `available`, `discounted`,
`sort=price_asc|price_desc`, `page`, `limit`), `GET /products/featured`, `GET /products/:id`, `GET /store`.

Admin (`/api/v1/admin`, Bearer token): `auth/*`, `categories`, `products` (+ `variants`, `images`, `status`, `featured`,
`restore`), `inventory/adjust`, `inventory/movements`, `store` (+ `store/logo`, `store/cover`).
The full list with schemas is in Swagger (`/docs`).

Responses: `{ "success": true, "data": ..., "meta": { page, limit, total, totalPages } }` or
`{ "success": false, "error": { "code", "message", "details?" } }`.

### Examples

```bash
# Login
curl -s localhost:3000/api/v1/admin/auth/login -H 'content-type: application/json' \
  -d '{"email":"admin@example.com","password":"ChangeMe-Strong-Pass-123"}'
# -> {"success":true,"data":{"token":"<jwt>","admin":{"id":"…","email":"admin@example.com"}}}

# Create a category, then a product with variants
curl -s localhost:3000/api/v1/admin/categories -H "authorization: Bearer $TOKEN" \
  -H 'content-type: application/json' -d '{"name":"Drinks"}'

curl -s localhost:3000/api/v1/admin/products -H "authorization: Bearer $TOKEN" \
  -H 'content-type: application/json' -d '{
    "name":"Coca-Cola","categoryId":"<category id>","unit":"LITER",
    "variants":[
      {"name":"1 Liter","sku":"COLA-1","price":15,"oldPrice":20,"quantity":24},
      {"name":"2 Liters","sku":"COLA-2","price":25,"quantity":12}
    ]}'

# Add stock to a variant (a movement record is written in the same transaction)
curl -s localhost:3000/api/v1/admin/inventory/adjust -H "authorization: Bearer $TOKEN" \
  -H 'content-type: application/json' \
  -d '{"variantId":"<variant id>","type":"ADD","quantity":24,"reason":"Supplier delivery"}'

# Upload product images (max 4 per product; JPEG/PNG/WebP, 4 MB each)
curl -s localhost:3000/api/v1/admin/products/<id>/images -H "authorization: Bearer $TOKEN" \
  -F images=@front.jpg -F images=@back.jpg

# Storefront: discounted, available products, cheapest first
curl -s 'localhost:3000/api/v1/products?discounted=true&available=true&sort=price_asc&limit=10'
# -> {"success":true,"data":[{"id":"…","name":"Coca-Cola","price":15,"isDiscounted":true,"inStock":true,
#      "variants":[{"name":"1 Liter","price":15,"oldPrice":20,"inStock":true},…]}],
#     "meta":{"page":1,"limit":10,"total":1,"totalPages":1}}
```

## Business rules worth knowing

- **Variants.** A product is created either *simple* (own SKU, price, stock) or *with variants* (each variant has its own
  SKU, price, old price, stock, optional image). The parent of a variant product cannot hold price, SKU or stock, and the
  mode cannot be switched later (create a new product instead). Changing prices/status of variants is `PATCH .../variants/:id`;
  **stock only changes through the inventory endpoints** (initial stock at creation is recorded as a movement too).
- **Discounts.** No promotions module: set `oldPrice` greater than `price`. Validated for products and variants.
- **Derived fields** on `Product`, recalculated in the same transaction as every relevant change (single function,
  `computeDerived`):
  `displayPrice` = own price, or the lowest price among *active* variants; `isDiscounted` = own or any active variant has
  `oldPrice > price`; `inStock` = own stock > 0, or any active variant has stock > 0.
- **Storefront visibility.** A product is public when it is active, not archived, its category is active, and
  (it is in stock **or** `showWhenOutOfStock`) and, for variant products, at least one variant is active. Inactive
  variants are never returned; out-of-stock variants follow the product's `showWhenOutOfStock`.
- **Deleting.** `DELETE /admin/products/:id` **archives** (hidden, restorable with `POST .../restore`). A category with
  products cannot be deleted (409) - deactivate it. A variant with stock history cannot be deleted - deactivate it.
- **Whole-number units.** `PIECE`, `PACK`, `BOX` reject fractional quantities; `KG`, `GRAM`, `LITER` allow 3 decimals.
- **Inventory safety.** Adjustments run in one Prisma transaction (stock row + movement + derived fields). The stock
  update is conditional on the quantity that was read, so two simultaneous adjustments cannot both succeed on stale
  data (the loser gets 409). The database refuses negative stock and malformed movements.
- **Images.** `ImageService` interface (`pkg/storage/image.interface.ts`) with a Cloudinary implementation, so S3 can
  replace it without touching business code. Flow: upload → database write → on database failure the new upload is
  deleted; old images are deleted only after the database commit succeeds.

## Rate limiting

`express-rate-limit`, **in-memory** store (counters reset when the server restarts and are not shared between
instances - fine for one instance; do not scale horizontally without changing the store).
Per IP, per 15 minutes: login **5 failed** attempts (successful logins are not counted) · OTP requests **3** ·
OTP verification **5 failed** attempts · forgot/reset password **5** · all other API routes **1000**
(generous because mobile carriers in Egypt share IPs between many customers). HTTP 429 with the standard error
format and `RateLimit-*` / `Retry-After` headers. The OTP cooldown and attempt limits in the database apply
independently of these IP limits.

**Behind a reverse proxy** (Nginx, Render, Railway …) set `TRUST_PROXY_HOPS` to the number of proxies (usually `1`);
otherwise every visitor looks like the proxy's IP and shares one limit. Leave it at `0` when the app is exposed directly,
otherwise clients could spoof their IP with `X-Forwarded-For`.

## Performance notes (no N+1)

Every listing is one `findMany` + one `count`. Prisma loads relations (category, first image, variants) with one
batched query per relation for the whole page, never per row. Measured: a product listing issues the same 6 SQL
statements for 2 products and for 17 products (`scripts/integration.ts`). Filtering and sorting use the denormalized
columns (`displayPrice`, `isDiscounted`, `inStock`, `isFeatured`) so they are plain indexed `WHERE` / `ORDER BY`;
name search uses the `pg_trgm` GIN index. Page size is capped at 100.

## Project layout

```
prisma/            schema.prisma, migrations/, seed.ts
scripts/           smoke.ts (HTTP checks, stub DB), integration.ts (full flows on a real test DB)
src/
  server.ts app.ts
  lib/             config/env, db, di (tokens + container), error, middleware (auth, rateLimit, upload),
                   utils, validation, swagger/openapi
  pkg/             mail (nodemailer), storage (ImageService + Cloudinary)
  app/             auth, category, product (incl. variants), inventory, store
                   each: controller/ dto/ repo/ service/ router.ts (+ model/ and *Interface/ where useful)
```

Dependency injection: one composition root (`lib/di/container.ts`), Symbol tokens in `lib/di/tokenSingleton.ts`.
Repositories and services are singletons registered with `registerSingleton`; every class uses `@injectable()` and
`@inject(TOKENS.X)` on each constructor parameter. Controllers are resolved once per router. Routers are factories:
`createXRouter(container)`.

## Tests

```bash
npm run typecheck
npm run smoke                   # HTTP checks with a stubbed database (no PostgreSQL needed)
DATABASE_URL=postgresql://user:pass@localhost:5432/supermarket_test npm run test:integration
```

`test:integration` runs 47 end-to-end checks (auth/OTP, categories, products and variants, inventory, database
constraints, concurrency, public filters, query counts, images, store, rate limits) against a **real** PostgreSQL
database whose name contains `test`; it **wipes all tables** first. Apply the migrations to that database before
running it. E-mail and Cloudinary are replaced by in-memory fakes.

## Known limitations

- Single instance only (in-memory rate limits).
- No refresh tokens: the admin logs in again after `JWT_EXPIRES_IN`.
- Product images cannot be re-ordered (they keep upload order).
- One language per text field; currency is EGP and not stored.

## Cookie authentication

`POST /api/v1/admin/auth/login` sets an **httpOnly** cookie `sm_token` (the JWT). Admin endpoints accept that cookie **or**
`Authorization: Bearer <jwt>`. Logout: `POST /api/v1/admin/auth/logout`. For requests authenticated by the cookie that change
data, the `Origin` header must be one of the `FRONTEND_URL` origins (CSRF protection). Details: `BACKEND_DOCUMENTATION.md` §3.1.

## Deploy to Vercel (backend project)

This project is ready for Vercel: `api/index.js` is the serverless entry, `vercel.json` sends every request to it, and the
build (`prisma generate && tsc`) creates `dist/`.

1. **Database.** Create a hosted PostgreSQL (Neon, Supabase, Vercel Postgres...). It must allow the `pg_trgm` extension.
   Use the **pooled** connection string as `DATABASE_URL` on Vercel (Neon: the host with `-pooler`; add `?pgbouncer=true&connection_limit=1`
   if the provider needs it).
2. **Migrate + seed once, from your computer** with the **direct** (non-pooled) connection string:
   ```bash
   DATABASE_URL="<direct url>" npx prisma migrate deploy
   DATABASE_URL="<direct url>" ADMIN_INITIAL_EMAIL=you@example.com ADMIN_INITIAL_PASSWORD='Strong-Pass-123' npm run seed
   ```
3. Push this folder to a Git repository and import it in Vercel (Framework preset: **Other**).
4. **Environment variables** (Project Settings > Environment Variables): `DATABASE_URL`, `JWT_SECRET`,
   `JWT_EXPIRES_IN`, `SMTP_*`, `CLOUDINARY_*`, `FRONTEND_URL` (your frontend address, e.g. `https://your-shop.vercel.app`,
   no trailing slash; comma separated if you have several), `TRUST_PROXY_HOPS=1`. Leave `COOKIE_SAMESITE` as `lax`.
   Do **not** add `NODE_ENV` yourself: on Vercel the app already runs in production mode (`VERCEL` is detected), and a project-level
   `NODE_ENV=production` can stop Vercel from installing the build tools (`prisma`, `typescript`) it needs.
5. Deploy, then open `https://your-backend.vercel.app/health` (it must return `{"status":"ok"}`).

Limits on Vercel: request bodies are limited to 4.5 MB (so images are limited to 4 MB, one image per request is recommended);
rate-limit counters are in memory and are per serverless instance, so treat them as best-effort; `/docs` (Swagger UI) may not
render on Vercel, but `/docs/openapi.json` works.

### Checks you can run

```bash
npx tsc --noEmit                      # types
npx tsx scripts/smoke.ts              # 24 checks, no database needed
npm run test:cookies                  # prints the Set-Cookie attributes for the current NODE_ENV
# real PostgreSQL (EMPTY test database!, it truncates all tables):
DATABASE_URL=postgresql://... npx tsx scripts/integration.ts
```

### After the first deploy, verify the client IP seen by the rate limiter
The frontend proxies requests to this API, so the API may see the frontend's address instead of each visitor's. Rate limits
(login: 5 failed / 15 min per IP) would then be shared by everyone. Check once: from two different networks, make 6 wrong logins
on the admin page; if the second network is also blocked, all visitors share one address.
