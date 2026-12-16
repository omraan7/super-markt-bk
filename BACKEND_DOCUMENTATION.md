# Supermarket Backend — API & Integration Documentation

> **Audience:** a developer or AI agent who must integrate with this backend **without access to its source code**.
> **Scope:** documents only what is implemented. Nothing here is a plan. Where something does **not** exist, this document says so (see [§14](#14-known-limitations-and-not-implemented)).
> **How this was produced:** written from the actual source (routers, controllers, DTO schemas, services, Prisma schema, middleware, OpenAPI generator). Every JSON example in this document is a **real response captured from the running application** against a real PostgreSQL database (UUIDs and timestamps are real values from that run; JWTs are shortened to `<JWT>`).

## Table of contents

1. [Project overview](#1-project-overview)
2. [Complete API reference](#2-complete-api-reference)
3. [Authentication](#3-authentication)
4. [Categories](#4-categories)
5. [Products and variants](#5-products-and-variants)
6. [Inventory](#6-inventory)
7. [Store settings](#7-store-settings)
8. [Image uploads](#8-image-uploads)
9. [Public storefront APIs](#9-public-storefront-apis)
10. [Response and error formats](#10-response-and-error-formats)
11. [TypeScript data models](#11-typescript-data-models)
12. [Practical API examples](#12-practical-api-examples)
13. [Setup and configuration](#13-setup-and-configuration)
14. [Known limitations and not implemented](#14-known-limitations-and-not-implemented)
15. [Appendix: validation cheat sheet](#15-appendix-validation-cheat-sheet)

---

## 1. Project overview

### 1.1 What the backend is

A REST/JSON backend for **one physical supermarket in Egypt**. It is a **product catalog and storefront**, not an e-commerce system. Two kinds of consumers exist:

| Consumer | Access | What they can do |
|---|---|---|
| **Customers (storefront)** | Public endpoints, no login | Browse active categories and products, search, filter, sort, paginate, view product details and images, view featured products, read the store's contact info/branch details. |
| **The administrator** | A **single** admin account, JWT login | Manage categories, products, variants, images, stock (inventory), featured products and store settings. Change e-mail/password with e-mail OTP. |

**Explicitly NOT part of this backend** (there are no endpoints or fields for them): shopping cart, orders, checkout, payments, delivery, customer accounts/registration/login, customer order history, sales statistics, a promotions/coupons module, multi-branch support, WhatsApp Business API. WhatsApp "click to chat" is a **frontend-only** concern; the backend only stores the WhatsApp number (see §7). Prices are in **Egyptian pounds (EGP)**; the currency is not included in any response.

### 1.2 Technology

| Area | Choice |
|---|---|
| Runtime | Node.js ≥ 20 (ESM, TypeScript strict, `NodeNext`) |
| HTTP framework | Express **5** |
| Database | PostgreSQL (extension `pg_trgm` for name search) via Prisma ORM 6 |
| Validation | Zod 4 (body, params, query, environment) |
| Dependency injection | tsyringe (single composition root, Symbol tokens) |
| Auth | JWT (HS256, `jsonwebtoken`), passwords hashed with bcrypt (`bcryptjs`, cost 12) |
| Images | Cloudinary (behind an `ImageService` interface) |
| E-mail | Nodemailer over SMTP (OTP e-mails only) |
| Uploads | multer (memory storage) |
| Security middleware | Helmet, CORS (single allowed origin), `express-rate-limit` (in-memory) |
| API docs | Swagger UI at `/docs`, OpenAPI 3.1 JSON at `/docs/openapi.json` |
| Not used | Redis (not needed), sessions/cookies, refresh tokens |

### 1.3 Architecture (request flow)

```
HTTP request
  → Helmet / CORS / JSON body parser (limit 100 kb)
  → /api/v1 router
      → general rate limiter (all /api/v1 routes)
      → feature router (auth | category | product | inventory | store)
          → [route-specific rate limiter(s)]
          → [auth middleware on every /admin/* route except login, forgot-password, reset-password]
          → validate() (Zod: params, query, body)   → 400 VALIDATION_ERROR on failure
          → controller → service (business rules) → repository (Prisma)
  → success: { success: true, data, meta? }
  → any thrown error → global error handler → { success: false, error: { code, message, details? } }
```

Each feature (`auth`, `category`, `product`, `inventory`, `store`) is organised as `router → controller → dto (Zod) → service → repo (Prisma)`. Admin and public routes of one feature live in the same router file.

### 1.4 Folder structure

```
supermarket-backend/
├── package.json  tsconfig.json  .env.example  README.md
├── prisma/
│   ├── schema.prisma
│   ├── seed.ts                      # creates the single admin
│   └── migrations/                  # init + custom SQL (CHECK constraints, pg_trgm index)
├── scripts/
│   ├── smoke.ts                     # HTTP checks with a stubbed DB
│   └── integration.ts               # end-to-end checks on a real test database
└── src/
    ├── server.ts                    # startup, DB connect, graceful shutdown
    ├── app.ts                       # Express app: middleware, docs, routers, 404, error handler
    ├── lib/
    │   ├── config/env.ts            # Zod-validated environment
    │   ├── db/database.ts           # Prisma client factory
    │   ├── di/{tokenSingleton,container}.ts
    │   ├── error/{AppError/AppError.ts, globalError.ts}
    │   ├── middleware/{auth.middleware,rateLimit,upload}.ts
    │   ├── swagger/openapi.ts       # OpenAPI document generator
    │   ├── utils/{asyncHandler,response}.ts
    │   └── validation/validation.ts # validate() middleware + shared schemas
    ├── pkg/
    │   ├── mail/{mail,templates}.ts
    │   └── storage/{cloudinary,image.interface}.ts
    └── app/
        ├── auth/       router · controller · dto · service(auth, otp, token) · repo(admin, otp) · model
        ├── category/   router · controller · dto · service · repo · categoryInterface
        ├── product/    router · controller · dto · service · repo · model · productInterface   (variants live here)
        ├── inventory/  router · controller · dto · service · repo · model · inventoryInterface
        └── store/      router · controller · dto · service · repo · model · storeInterface
```

### 1.5 Base URL and route prefixes

The backend does not know its own public URL. In local development it listens on `http://localhost:3000` (`PORT`, default `3000`). In this document `{BASE}` means that origin.

| Prefix | Purpose | Auth |
|---|---|---|
| `{BASE}/api/v1/…` | The whole JSON API (all endpoints in §2) | per endpoint |
| `{BASE}/api/v1/admin/…` | Administrator endpoints | **Bearer JWT required**, except `login`, `forgot-password`, `reset-password` |
| `{BASE}/api/v1/categories`, `/products`, `/products/featured`, `/products/:id`, `/store` | Public storefront endpoints | none |
| `{BASE}/health` | Liveness check → `{"status":"ok"}` (**not** wrapped in the standard envelope, **not** under `/api/v1`) | none |
| `{BASE}/docs` | Swagger UI | none |
| `{BASE}/docs/openapi.json` | OpenAPI 3.1 document (42 operations) | none |

Every path in §2 is written relative to `{BASE}/api/v1` and also shows the full path.

### 1.6 Public vs protected routes at a glance

| # | Method | Path (after `/api/v1`) | Access |
|---|---|---|---|
| 1 | GET | `/categories` | **Public** |
| 2 | GET | `/products` | **Public** |
| 3 | GET | `/products/featured` | **Public** |
| 4 | GET | `/products/:id` | **Public** |
| 5 | GET | `/store` | **Public** |
| 6 | POST | `/admin/auth/login` | **Public** (admin login) |
| 7 | POST | `/admin/auth/forgot-password` | **Public** |
| 8 | POST | `/admin/auth/reset-password` | **Public** |
| 9 | GET | `/admin/auth/me` | 🔒 Admin |
| 10 | POST | `/admin/auth/change-password/request` | 🔒 Admin |
| 11 | POST | `/admin/auth/change-password/confirm` | 🔒 Admin |
| 12 | POST | `/admin/auth/change-email/request` | 🔒 Admin |
| 13 | POST | `/admin/auth/change-email/confirm` | 🔒 Admin |
| 14 | GET | `/admin/categories` | 🔒 Admin |
| 15 | POST | `/admin/categories` | 🔒 Admin |
| 16 | GET | `/admin/categories/:id` | 🔒 Admin |
| 17 | PATCH | `/admin/categories/:id` | 🔒 Admin |
| 18 | PATCH | `/admin/categories/:id/status` | 🔒 Admin |
| 19 | DELETE | `/admin/categories/:id` | 🔒 Admin |
| 20 | PUT | `/admin/categories/:id/image` | 🔒 Admin (multipart) |
| 21 | DELETE | `/admin/categories/:id/image` | 🔒 Admin |
| 22 | GET | `/admin/products` | 🔒 Admin |
| 23 | POST | `/admin/products` | 🔒 Admin |
| 24 | GET | `/admin/products/:id` | 🔒 Admin |
| 25 | PATCH | `/admin/products/:id` | 🔒 Admin |
| 26 | DELETE | `/admin/products/:id` | 🔒 Admin (**archives**, does not hard-delete) |
| 27 | POST | `/admin/products/:id/restore` | 🔒 Admin |
| 28 | PATCH | `/admin/products/:id/status` | 🔒 Admin |
| 29 | PATCH | `/admin/products/:id/featured` | 🔒 Admin |
| 30 | POST | `/admin/products/:id/images` | 🔒 Admin (multipart) |
| 31 | DELETE | `/admin/products/:id/images/:imageId` | 🔒 Admin |
| 32 | POST | `/admin/products/:id/variants` | 🔒 Admin |
| 33 | PATCH | `/admin/products/:id/variants/:variantId` | 🔒 Admin |
| 34 | DELETE | `/admin/products/:id/variants/:variantId` | 🔒 Admin |
| 35 | PUT | `/admin/products/:id/variants/:variantId/image` | 🔒 Admin (multipart) |
| 36 | DELETE | `/admin/products/:id/variants/:variantId/image` | 🔒 Admin |
| 37 | POST | `/admin/inventory/adjust` | 🔒 Admin |
| 38 | GET | `/admin/inventory/movements` | 🔒 Admin |
| 39 | GET | `/admin/store` | 🔒 Admin |
| 40 | PUT | `/admin/store` | 🔒 Admin |
| 41 | PUT | `/admin/store/:kind` (`logo` \| `cover`) | 🔒 Admin (multipart) |
| 42 | DELETE | `/admin/store/:kind` | 🔒 Admin |

That is **42 API operations** (5 public storefront + 3 public auth + 34 admin-protected), plus `/health`, `/docs`, `/docs/openapi.json`.

### 1.7 Global conventions (apply to every endpoint)

* **Content type.** JSON endpoints require `Content-Type: application/json`. Upload endpoints require `multipart/form-data` (§8). Responses are `application/json; charset=utf-8`, except `DELETE /admin/categories/:id` which returns **`204` with an empty body**.
* **Identifiers** are UUID strings (v4). All `:id`, `:imageId`, `:variantId` path params and every `*Id` field must be valid UUIDs, otherwise `400 VALIDATION_ERROR`.
* **Timestamps** are ISO-8601 UTC strings with milliseconds, e.g. `"2026-12-11T08:28:49.232Z"`.
* **Money and quantities are JSON numbers** (not strings). See §11.2.
* **Partial updates.** `PATCH` and `PUT /admin/store` update only the fields you send. A field you omit is unchanged. `null` clears a nullable field (`description`, `barcode`, `oldPrice`, `facebookUrl`, `instagramUrl`).
* **Unknown fields are silently ignored** in request bodies and query strings (they are stripped, not rejected). The one exception is `businessHours`, which rejects unknown day keys.
* **Success envelope:** `{ "success": true, "data": … }`, plus `"meta"` on paginated lists. **Error envelope:** `{ "success": false, "error": { "code", "message", "details"? } }` (full catalog in §10).
* **CORS.** Only the single origin configured in `FRONTEND_URL` is allowed (scheme + host + port must match exactly, no trailing slash). Allowed methods `GET, POST, PUT, PATCH, DELETE`; allowed request headers `Content-Type, Authorization`. `FRONTEND_URL` may list several origins separated by commas. Credentials are allowed (`Access-Control-Allow-Credentials: true`) for those origins only, so the httpOnly login cookie (§3.1) can be used. Browsers on any other origin are blocked.
* **Auth.** Protected endpoints accept the JWT either as `Authorization: Bearer <JWT>` or as the httpOnly login cookie `sm_token` (see §3).
* **Rate-limit headers** are sent on every `/api/v1` response (§3.9).
* **Security headers** (Helmet) are sent, including `Content-Security-Policy`, `X-Content-Type-Options: nosniff`, `Strict-Transport-Security`, `Cross-Origin-Resource-Policy: same-origin`. They do not interfere with normal `fetch`/XHR calls from the allowed origin. Product/category/store images are served by **Cloudinary**, not by this API.
* **JSON body limit:** 100 kB (larger → `413 PAYLOAD_TOO_LARGE`, message `Request body too large`).

---

## 2. Complete API reference

**Reading guide.** `🔒` = requires `Authorization: Bearer <JWT>`. Paths are relative to `{BASE}/api/v1`. "Errors" lists the endpoint-specific errors; the following apply to **every** endpoint and are not repeated:

* `429 RATE_LIMITED` – general limit exceeded (1000 requests / 15 min / IP), plus any stricter limiter noted on the endpoint.
* `500 INTERNAL_ERROR` – unexpected server failure.
* On every 🔒 endpoint: `401 UNAUTHORIZED` – missing `Authorization: Bearer` header (`"Authentication required"`), or token invalid / expired / revoked (`"Invalid or expired token"`).
* On every endpoint with a UUID path parameter: `400 VALIDATION_ERROR` when the id is not a UUID (`details[].path` = `params.id`, message `Invalid UUID`).
* On every endpoint with a JSON body: `400 VALIDATION_ERROR` for rule violations (`details` lists each violation, §10.3); `400 BAD_REQUEST` (`"Invalid request"`) when the body is not valid JSON; `413 PAYLOAD_TOO_LARGE` above 100 kB.

All admin responses that return a product return the complete **`AdminProduct`** object (§11.4), so the client can replace its cached copy with the response.

### 2.1 Public storefront endpoints (no authentication)

These return only what customers may see: no stock quantities, no inactive/archived items, no internal ids of images in the cloud provider, no admin fields. Visibility rules are in §9.1.

#### 2.1.1 `GET /categories` — list active categories

* **URL:** `{BASE}/api/v1/categories`
* **Auth:** none · **Headers:** none required
* **Purpose:** categories for navigation. Only `isActive = true`, ordered by `displayOrder` ascending then `name` ascending. Not paginated. Does not include counts.
* **Params:** none
* **Success `200`:** `data` = `PublicCategory[]` (empty array if none)

```json
{
  "success": true,
  "data": [
    {
      "id": "a6634c1b-c8f5-4b25-9619-b13f7fef27c9",
      "name": "Grocery",
      "description": null,
      "imageUrl": null
    },
    {
      "id": "e273ecca-1ccd-4cae-a858-bc2bb9cbbdf1",
      "name": "Drinks",
      "description": "Beverages",
      "imageUrl": "https://res.cloudinary.com/demo/image/upload/v170000002/supermarket/categories/img2.png"
    }
  ]
}
```

* **Errors:** none specific.

#### 2.1.2 `GET /products` — list/search/filter/sort products

* **URL:** `{BASE}/api/v1/products`
* **Auth:** none
* **Purpose:** the storefront product listing (all filters are optional and combinable).
* **Query parameters:**

| Name | Type | Default | Rules / behaviour |
|---|---|---|---|
| `search` | string | – | Trimmed, 1–100 chars. Case-insensitive **substring** match on the product **name** only (not description, SKU, barcode or variant names). |
| `categoryId` | UUID | – | Only products of this category. |
| `available` | `"true"` \| `"false"` | – | `true` → only products with `inStock = true`. `false` is accepted but means **no filter** (it does *not* mean "only unavailable"). |
| `discounted` | `"true"` \| `"false"` | – | `true` → only products with `isDiscounted = true`. `false` = no filter. |
| `sort` | `"price_asc"` \| `"price_desc"` | name A→Z | Sorts by the product's displayed price (lowest active variant price for variant products). Without `sort`, results are ordered by `name` ascending. Ties are broken by `id`. |
| `page` | integer ≥ 1 | `1` | 1-based page number. |
| `limit` | integer 1–100 | `20` | Page size. |

* **Success `200`:** `data` = `PublicProductListItem[]`, `meta` = pagination. A page beyond the last returns `data: []`. `meta.totalPages` is at least `1`, even when `total` is `0`.

```json
{
  "success": true,
  "data": [
    {
      "id": "82385442-89d4-4d53-b72f-5ce97f74a67e",
      "name": "Coca-Cola",
      "unit": "LITER",
      "hasVariants": true,
      "price": 8,
      "oldPrice": null,
      "isDiscounted": true,
      "inStock": true,
      "category": {
        "id": "e273ecca-1ccd-4cae-a858-bc2bb9cbbdf1",
        "name": "Drinks"
      },
      "image": "https://res.cloudinary.com/demo/image/upload/v170000003/supermarket/products/img3.png",
      "variants": [
        {
          "id": "e01cb21a-7f9f-43db-8d2a-4f0e4cbad2ff",
          "name": "500 ml",
          "price": 8,
          "oldPrice": null,
          "inStock": true,
          "imageUrl": null
        },
        {
          "id": "f835c4a3-6165-433e-82c2-5baa1c4eb1c2",
          "name": "1 Liter",
          "price": 15,
          "oldPrice": 20,
          "inStock": true,
          "imageUrl": null
        },
        {
          "id": "b6b0d892-17ba-4ade-a0ed-9a263d0ec3b8",
          "name": "2 Liters",
          "price": 24,
          "oldPrice": 30,
          "inStock": true,
          "imageUrl": null
        }
      ]
    },
    {
      "id": "62e514eb-fab3-476d-b7eb-bc6dbb191acc",
      "name": "Fresh Milk 1L",
      "unit": "PIECE",
      "hasVariants": false,
      "price": 40,
      "oldPrice": null,
      "isDiscounted": false,
      "inStock": true,
      "category": {
        "id": "a6634c1b-c8f5-4b25-9619-b13f7fef27c9",
        "name": "Grocery"
      },
      "image": null,
      "variants": []
    },
    {
      "id": "14200daa-3513-4b1f-a10a-2bd7097b7380",
      "name": "Sugar (loose)",
      "unit": "KG",
      "hasVariants": false,
      "price": 32.5,
      "oldPrice": null,
      "isDiscounted": false,
      "inStock": true,
      "category": {
        "id": "a6634c1b-c8f5-4b25-9619-b13f7fef27c9",
        "name": "Grocery"
      },
      "image": null,
      "variants": []
    }
  ],
  "meta": {
    "page": 1,
    "limit": 3,
    "total": 3,
    "totalPages": 1
  }
}
```

Filtered example — `GET /products?discounted=true&available=true&sort=price_asc&categoryId=e273ecca-1ccd-4cae-a858-bc2bb9cbbdf1`:

```json
{
  "success": true,
  "data": [
    {
      "id": "82385442-89d4-4d53-b72f-5ce97f74a67e",
      "name": "Coca-Cola",
      "unit": "LITER",
      "hasVariants": true,
      "price": 8,
      "oldPrice": null,
      "isDiscounted": true,
      "inStock": true,
      "category": {
        "id": "e273ecca-1ccd-4cae-a858-bc2bb9cbbdf1",
        "name": "Drinks"
      },
      "image": "https://res.cloudinary.com/demo/image/upload/v170000003/supermarket/products/img3.png",
      "variants": [
        {
          "id": "e01cb21a-7f9f-43db-8d2a-4f0e4cbad2ff",
          "name": "500 ml",
          "price": 8,
          "oldPrice": null,
          "inStock": true,
          "imageUrl": null
        },
        {
          "id": "f835c4a3-6165-433e-82c2-5baa1c4eb1c2",
          "name": "1 Liter",
          "price": 15,
          "oldPrice": 20,
          "inStock": true,
          "imageUrl": null
        },
        {
          "id": "b6b0d892-17ba-4ade-a0ed-9a263d0ec3b8",
          "name": "2 Liters",
          "price": 24,
          "oldPrice": 30,
          "inStock": true,
          "imageUrl": null
        }
      ]
    }
  ],
  "meta": {
    "page": 1,
    "limit": 20,
    "total": 1,
    "totalPages": 1
  }
}
```

No match (`GET /products?search=zzzzzz`):

```json
{
  "success": true,
  "data": [],
  "meta": {
    "page": 1,
    "limit": 20,
    "total": 0,
    "totalPages": 1
  }
}
```

* **Errors:** `400 VALIDATION_ERROR` for an invalid query value. Example for `?limit=500&sort=newest&available=maybe`:

```json
{
  "success": false,
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Validation failed",
    "details": [
      {
        "path": "query.available",
        "message": "Invalid option: expected one of \"true\"|\"false\""
      },
      {
        "path": "query.sort",
        "message": "Invalid option: expected one of \"price_asc\"|\"price_desc\""
      },
      {
        "path": "query.limit",
        "message": "Too big: expected number to be <=100"
      }
    ]
  }
}
```

#### 2.1.3 `GET /products/featured` — featured products

* **URL:** `{BASE}/api/v1/products/featured`
* **Auth:** none
* **Purpose:** products the admin marked as featured, same visibility rules as the listing. Ordered by `featuredOrder` ascending (**products without an order come last**), then `name`. Not paginated and **no `meta`**.
* **Query:** `limit` — integer 1–50, default `12`.
* **Success `200`:** `data` = `PublicProductListItem[]`

```json
{
  "success": true,
  "data": [
    {
      "id": "82385442-89d4-4d53-b72f-5ce97f74a67e",
      "name": "Coca-Cola",
      "unit": "LITER",
      "hasVariants": true,
      "price": 8,
      "oldPrice": null,
      "isDiscounted": true,
      "inStock": true,
      "category": {
        "id": "e273ecca-1ccd-4cae-a858-bc2bb9cbbdf1",
        "name": "Drinks"
      },
      "image": "https://res.cloudinary.com/demo/image/upload/v170000003/supermarket/products/img3.png",
      "variants": [
        {
          "id": "e01cb21a-7f9f-43db-8d2a-4f0e4cbad2ff",
          "name": "500 ml",
          "price": 8,
          "oldPrice": null,
          "inStock": true,
          "imageUrl": null
        },
        {
          "id": "f835c4a3-6165-433e-82c2-5baa1c4eb1c2",
          "name": "1 Liter",
          "price": 15,
          "oldPrice": 20,
          "inStock": true,
          "imageUrl": null
        },
        {
          "id": "b6b0d892-17ba-4ade-a0ed-9a263d0ec3b8",
          "name": "2 Liters",
          "price": 24,
          "oldPrice": 30,
          "inStock": true,
          "imageUrl": null
        }
      ]
    },
    {
      "id": "62e514eb-fab3-476d-b7eb-bc6dbb191acc",
      "name": "Fresh Milk 1L",
      "unit": "PIECE",
      "hasVariants": false,
      "price": 40,
      "oldPrice": null,
      "isDiscounted": false,
      "inStock": true,
      "category": {
        "id": "a6634c1b-c8f5-4b25-9619-b13f7fef27c9",
        "name": "Grocery"
      },
      "image": null,
      "variants": []
    }
  ]
}
```

* **Errors:** `400 VALIDATION_ERROR` (`limit` out of range).

#### 2.1.4 `GET /products/:id` — product details

* **URL:** `{BASE}/api/v1/products/{id}`
* **Auth:** none · **Path:** `id` (UUID)
* **Purpose:** full product page data: list fields **plus** `description`, `sku`, `barcode` and the complete `images` array. Variants are the **active** ones (and out-of-stock ones only if the product's `showWhenOutOfStock` is true), cheapest first.
* **Success `200`:** `data` = `PublicProductDetail`

Product with variants and images:

```json
{
  "success": true,
  "data": {
    "id": "82385442-89d4-4d53-b72f-5ce97f74a67e",
    "name": "Coca-Cola",
    "unit": "LITER",
    "hasVariants": true,
    "price": 8,
    "oldPrice": null,
    "isDiscounted": true,
    "inStock": true,
    "category": {
      "id": "e273ecca-1ccd-4cae-a858-bc2bb9cbbdf1",
      "name": "Drinks"
    },
    "image": "https://res.cloudinary.com/demo/image/upload/v170000003/supermarket/products/img3.png",
    "variants": [
      {
        "id": "e01cb21a-7f9f-43db-8d2a-4f0e4cbad2ff",
        "name": "500 ml",
        "price": 8,
        "oldPrice": null,
        "inStock": true,
        "imageUrl": null
      },
      {
        "id": "f835c4a3-6165-433e-82c2-5baa1c4eb1c2",
        "name": "1 Liter",
        "price": 15,
        "oldPrice": 20,
        "inStock": true,
        "imageUrl": null
      },
      {
        "id": "b6b0d892-17ba-4ade-a0ed-9a263d0ec3b8",
        "name": "2 Liters",
        "price": 24,
        "oldPrice": 30,
        "inStock": true,
        "imageUrl": null
      }
    ],
    "description": "Carbonated soft drink",
    "sku": null,
    "barcode": null,
    "images": [
      {
        "id": "b36249b2-78f7-4269-8dc8-4e7c06235744",
        "url": "https://res.cloudinary.com/demo/image/upload/v170000003/supermarket/products/img3.png"
      },
      {
        "id": "5450c92d-43ef-48c1-b2ab-404905009944",
        "url": "https://res.cloudinary.com/demo/image/upload/v170000004/supermarket/products/img4.png"
      }
    ]
  }
}
```

Simple product:

```json
{
  "success": true,
  "data": {
    "id": "62e514eb-fab3-476d-b7eb-bc6dbb191acc",
    "name": "Fresh Milk 1L",
    "unit": "PIECE",
    "hasVariants": false,
    "price": 40,
    "oldPrice": null,
    "isDiscounted": false,
    "inStock": true,
    "category": {
      "id": "a6634c1b-c8f5-4b25-9619-b13f7fef27c9",
      "name": "Grocery"
    },
    "image": null,
    "variants": [],
    "description": "Full-fat milk",
    "sku": "MILK-1L",
    "barcode": "6221234567890",
    "images": []
  }
}
```

* **Errors:** `404 NOT_FOUND` `"Product not found"` — returned for a non-existent id **and** for any product that is not publicly visible (inactive, archived, inactive category, hidden because out of stock). The API deliberately does not distinguish these.

```json
{
  "success": false,
  "error": {
    "code": "NOT_FOUND",
    "message": "Product not found"
  }
}
```

#### 2.1.5 `GET /store` — supermarket info

* **URL:** `{BASE}/api/v1/store`
* **Auth:** none
* **Purpose:** contact information and branch details (single branch). If settings were never saved, defaults are returned: `name: "Supermarket"`, empty strings for `address`, `phone`, `whatsapp`, `businessHours: {}`, and `null` links/images.
* **Success `200`:** `data` = `StoreSettings`

```json
{
  "success": true,
  "data": {
    "name": "Al Amal Supermarket",
    "address": "12 El Tahrir St, Dokki, Giza",
    "phone": "+20 2 3335 1234",
    "whatsapp": "+201001234567",
    "businessHours": {
      "fri": "14:00-23:00",
      "mon": "09:00-23:00",
      "sat": "09:00-23:00",
      "sun": "09:00-23:00",
      "thu": "09:00-23:00",
      "tue": "09:00-23:00",
      "wed": "09:00-23:00"
    },
    "facebookUrl": "https://facebook.com/alamal.market",
    "instagramUrl": "https://instagram.com/alamal.market",
    "logoUrl": null,
    "coverUrl": "https://res.cloudinary.com/demo/image/upload/v170000008/supermarket/store/img8.png"
  }
}
```

Before the admin has saved anything:

```json
{
  "success": true,
  "data": {
    "name": "Supermarket",
    "address": "",
    "phone": "",
    "whatsapp": "",
    "businessHours": {},
    "facebookUrl": null,
    "instagramUrl": null,
    "logoUrl": null,
    "coverUrl": null
  }
}
```

* **Errors:** none specific.

---

### 2.2 Authentication endpoints

Concepts (JWT, OTP rules, invalidation, rate limits) are in §3. Request/response shapes:

#### 2.2.1 `POST /admin/auth/login`

* **URL:** `{BASE}/api/v1/admin/auth/login` · **Auth:** none · **Headers:** `Content-Type: application/json`
* **Purpose:** exchange admin credentials for a JWT.
* **Body:**

| Field | Type | Required | Rules |
|---|---|---|---|
| `email` | string | yes | Trimmed and lower-cased; must be a valid e-mail, max 254 chars. |
| `password` | string | yes | 1–200 chars (no strength rule on login). |

* **Success `200`:**

```json
{
  "success": true,
  "data": {
    "token": "<JWT>",
    "admin": {
      "id": "2500358c-3d1f-4275-bdcf-4f6c225fa7c7",
      "email": "admin@example.com"
    }
  }
}
```

`data.token` is the JWT. The response has **no** `expiresIn` field; read the `exp` claim from the token (default lifetime 24 h, §3.2).

* **Errors:**
  * `401 INVALID_CREDENTIALS` `"Invalid email or password"` — wrong e-mail **or** wrong password (indistinguishable by design).
  * `400 VALIDATION_ERROR`
  * `429 RATE_LIMITED` — **5 failed attempts / 15 min / IP** (successful logins are not counted).

```json
{
  "success": false,
  "error": {
    "code": "INVALID_CREDENTIALS",
    "message": "Invalid email or password"
  }
}
```

```json
{
  "success": false,
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Validation failed",
    "details": [
      {
        "path": "body.email",
        "message": "Invalid email address"
      },
      {
        "path": "body.password",
        "message": "Invalid input: expected string, received undefined"
      }
    ]
  }
}
```

#### 2.2.2 `GET /admin/auth/me` 🔒

* **Purpose:** return the authenticated admin; useful to validate a stored token on app start.
* **Success `200`:**

```json
{
  "success": true,
  "data": {
    "id": "2500358c-3d1f-4275-bdcf-4f6c225fa7c7",
    "email": "admin@example.com"
  }
}
```

* **Errors:** `401 UNAUTHORIZED`:

```json
{
  "success": false,
  "error": {
    "code": "UNAUTHORIZED",
    "message": "Authentication required"
  }
}
```

```json
{
  "success": false,
  "error": {
    "code": "UNAUTHORIZED",
    "message": "Invalid or expired token"
  }
}
```

#### 2.2.3 `POST /admin/auth/forgot-password`

* **Auth:** none · **Purpose:** e-mail a 6-digit reset code to the admin address.
* **Body:** `{ "email": string }` (same e-mail rules as login).
* **Success `200`** — **always the same response**, whether or not the e-mail belongs to the admin, whether or not a code was actually sent (also during the 60-second cooldown, or if e-mail delivery failed):

```json
{
  "success": true,
  "data": {
    "message": "If the account exists, a verification code has been sent"
  }
}
```

* **Errors:** `400 VALIDATION_ERROR`; `429 RATE_LIMITED` (**3 requests / 15 min / IP**, shared with the other OTP-request endpoints; plus the 5 / 15 min password-reset limiter).

#### 2.2.4 `POST /admin/auth/reset-password`

* **Auth:** none · **Purpose:** set a new password using the e-mailed code. Does **not** log in and returns no token.
* **Body:**

| Field | Type | Required | Rules |
|---|---|---|---|
| `email` | string | yes | as above |
| `otp` | string | yes | exactly 6 digits (`^\d{6}$`) — send as a **string** |
| `newPassword` | string | yes | ≥ 8 chars, ≤ 72 **bytes** (UTF-8), must contain at least one letter (A–Z/a–z) **and** one digit |

* **Success `200`:**

```json
{
  "success": true,
  "data": {
    "message": "Password has been reset"
  }
}
```

All existing tokens stop working immediately (§3.7). Log in again with the new password.

* **Errors:**
  * `400 OTP_INVALID` `"Invalid or expired verification code"` — wrong, expired, already used, superseded by a newer code, or unknown e-mail (same response for all).
  * `400 VALIDATION_ERROR`
  * `429 RATE_LIMITED` — 5 failed verifications / 15 min / IP (shared with the other confirm endpoints) and 5 requests / 15 min / IP (password-reset limiter).

```json
{
  "success": false,
  "error": {
    "code": "OTP_INVALID",
    "message": "Invalid or expired verification code"
  }
}
```

#### 2.2.5 `POST /admin/auth/change-password/request` 🔒

* **Purpose:** e-mail a 6-digit code to the **current** admin e-mail. No body.
* **Success `200`:**

```json
{
  "success": true,
  "data": {
    "message": "A verification code has been sent to your email"
  }
}
```

* **Errors:** `429 OTP_COOLDOWN` (a code was issued less than 60 s ago); `429 RATE_LIMITED` (3 / 15 min / IP); `502 MAIL_FAILED` (`"Could not send the verification email"`, the code is discarded so the admin can retry immediately).

```json
{
  "success": false,
  "error": {
    "code": "OTP_COOLDOWN",
    "message": "Please wait 60 seconds before requesting another code"
  }
}
```

#### 2.2.6 `POST /admin/auth/change-password/confirm` 🔒

* **Body:** `{ "otp": string(6 digits), "newPassword": string }` (same password rules as §2.2.4).
* **Success `200`:** a **fresh token** (the old one is now revoked) — the client must replace its stored token:

```json
{
  "success": true,
  "data": {
    "token": "<JWT>",
    "admin": {
      "id": "2500358c-3d1f-4275-bdcf-4f6c225fa7c7",
      "email": "admin@example.com"
    }
  }
}
```

* **Errors:** `400 OTP_INVALID`; `400 OTP_ATTEMPTS_EXCEEDED` (only possible under parallel guessing; see §3.5); `400 VALIDATION_ERROR`; `429 RATE_LIMITED` (5 failed / 15 min / IP).

```json
{
  "success": false,
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Validation failed",
    "details": [
      {
        "path": "body.newPassword",
        "message": "Password must be at least 8 characters"
      },
      {
        "path": "body.newPassword",
        "message": "Password must contain a letter and a number"
      }
    ]
  }
}
```

#### 2.2.7 `POST /admin/auth/change-email/request` 🔒

* **Purpose:** e-mail a code to the **new** address (proves ownership of it).
* **Body:** `{ "newEmail": string }` (trimmed, lower-cased, valid e-mail ≤ 254).
* **Success `200`:**

```json
{
  "success": true,
  "data": {
    "message": "A verification code has been sent to the new email address"
  }
}
```

* **Errors:** `400 BAD_REQUEST` `"New email is the same as the current email"`; `409 CONFLICT` `"Email is already in use"`; `429 OTP_COOLDOWN`; `429 RATE_LIMITED`; `502 MAIL_FAILED`; `400 VALIDATION_ERROR`.

#### 2.2.8 `POST /admin/auth/change-email/confirm` 🔒

* **Body:** `{ "otp": string(6 digits) }`
* **Success `200`:** fresh token and the new e-mail (old token revoked):

```json
{
  "success": true,
  "data": {
    "token": "<JWT>",
    "admin": {
      "id": "2500358c-3d1f-4275-bdcf-4f6c225fa7c7",
      "email": "owner@example.com"
    }
  }
}
```

* **Errors:** `400 OTP_INVALID`; `409 CONFLICT` (address taken in the meantime); `400 VALIDATION_ERROR`; `429 RATE_LIMITED`.

---

### 2.3 Admin — categories (🔒 all)

Data structure, rules and behaviour: §4.

#### 2.3.1 `GET /admin/categories`

* **Purpose:** all categories, active and inactive, with `productCount` (counts **all** products of the category including inactive and archived ones). Ordered by `displayOrder` ascending then `name`. Not paginated.
* **Success `200`:** `data` = `AdminCategory[]`

```json
{
  "success": true,
  "data": [
    {
      "id": "adcd0d0a-c0fa-47db-92d5-6bdbe8c4b2c8",
      "name": "Seasonal",
      "description": null,
      "imageUrl": null,
      "isActive": false,
      "displayOrder": 0,
      "createdAt": "2026-12-11T08:28:49.030Z",
      "updatedAt": "2026-12-11T08:28:49.030Z",
      "productCount": 0
    },
    {
      "id": "e273ecca-1ccd-4cae-a858-bc2bb9cbbdf1",
      "name": "Drinks",
      "description": "Soft drinks, juices and water",
      "imageUrl": null,
      "isActive": true,
      "displayOrder": 1,
      "createdAt": "2026-12-11T08:28:48.940Z",
      "updatedAt": "2026-12-11T08:28:48.940Z",
      "productCount": 0
    },
    {
      "id": "a6634c1b-c8f5-4b25-9619-b13f7fef27c9",
      "name": "Grocery",
      "description": null,
      "imageUrl": null,
      "isActive": true,
      "displayOrder": 2,
      "createdAt": "2026-12-11T08:28:49.020Z",
      "updatedAt": "2026-12-11T08:28:49.020Z",
      "productCount": 0
    }
  ]
}
```

#### 2.3.2 `POST /admin/categories`

* **Body:**

| Field | Type | Required | Rules |
|---|---|---|---|
| `name` | string | yes | trimmed, 1–100 chars; **unique** (exact match, case-sensitive) |
| `description` | string \| null | no | trimmed, max 1000 |
| `displayOrder` | integer | no (default `0`) | 0–100000 |
| `isActive` | boolean | no (default `true`) | |

* **Success `201`:** `data` = `AdminCategory`

```json
{
  "success": true,
  "data": {
    "id": "e273ecca-1ccd-4cae-a858-bc2bb9cbbdf1",
    "name": "Drinks",
    "description": "Soft drinks, juices and water",
    "imageUrl": null,
    "isActive": true,
    "displayOrder": 1,
    "createdAt": "2026-12-11T08:28:48.940Z",
    "updatedAt": "2026-12-11T08:28:48.940Z",
    "productCount": 0
  }
}
```

* **Errors:** `409 CONFLICT` `"A record with the same unique value already exists"` (duplicate name); `400 VALIDATION_ERROR`.

```json
{
  "success": false,
  "error": {
    "code": "CONFLICT",
    "message": "A record with the same unique value already exists"
  }
}
```

```json
{
  "success": false,
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Validation failed",
    "details": [
      {
        "path": "body.name",
        "message": "Too small: expected string to have >=1 characters"
      },
      {
        "path": "body.displayOrder",
        "message": "Too small: expected number to be >=0"
      }
    ]
  }
}
```

#### 2.3.3 `GET /admin/categories/:id`

* **Success `200`:** `data` = `AdminCategory`

```json
{
  "success": true,
  "data": {
    "id": "e273ecca-1ccd-4cae-a858-bc2bb9cbbdf1",
    "name": "Drinks",
    "description": "Soft drinks, juices and water",
    "imageUrl": null,
    "isActive": true,
    "displayOrder": 1,
    "createdAt": "2026-12-11T08:28:48.940Z",
    "updatedAt": "2026-12-11T08:28:48.940Z",
    "productCount": 0
  }
}
```

* **Errors:** `404 NOT_FOUND` `"Category not found"`.

```json
{
  "success": false,
  "error": {
    "code": "NOT_FOUND",
    "message": "Category not found"
  }
}
```

#### 2.3.4 `PATCH /admin/categories/:id`

* **Body:** any subset (at least one field) of `name`, `description` (null clears), `displayOrder`, `isActive` — same rules as create. Empty body → `400 VALIDATION_ERROR` `"At least one field is required"`.
* **Success `200`:** `data` = `AdminCategory`

Request:

```json
{
  "description": "Beverages",
  "displayOrder": 3
}
```

Response:

```json
{
  "success": true,
  "data": {
    "id": "e273ecca-1ccd-4cae-a858-bc2bb9cbbdf1",
    "name": "Drinks",
    "description": "Beverages",
    "imageUrl": null,
    "isActive": true,
    "displayOrder": 3,
    "createdAt": "2026-12-11T08:28:48.940Z",
    "updatedAt": "2026-12-11T08:28:49.050Z",
    "productCount": 0
  }
}
```

* **Errors:** `404 NOT_FOUND`; `409 CONFLICT` (name taken); `400 VALIDATION_ERROR`.

#### 2.3.5 `PATCH /admin/categories/:id/status`

* **Purpose:** activate / deactivate (convenience; same effect as patching `isActive`).
* **Body:** `{ "isActive": boolean }` (required).
* **Success `200`:** `data` = `AdminCategory`

```json
{
  "success": true,
  "data": {
    "id": "e273ecca-1ccd-4cae-a858-bc2bb9cbbdf1",
    "name": "Drinks",
    "description": "Beverages",
    "imageUrl": null,
    "isActive": true,
    "displayOrder": 3,
    "createdAt": "2026-12-11T08:28:48.940Z",
    "updatedAt": "2026-12-11T08:28:49.063Z",
    "productCount": 0
  }
}
```

* **Errors:** `404 NOT_FOUND`; `400 VALIDATION_ERROR`.

#### 2.3.6 `DELETE /admin/categories/:id`

* **Purpose:** permanently delete an **empty** category.
* **Success `204`:** empty body (no JSON). The category image is removed from Cloudinary after the database delete.
* **Errors:** `404 NOT_FOUND`; `409 CONFLICT` if **any** product (active, inactive or archived) still references it:

```json
{
  "success": false,
  "error": {
    "code": "CONFLICT",
    "message": "Category still has products. Move or archive them, or deactivate the category instead"
  }
}
```

#### 2.3.7 `PUT /admin/categories/:id/image` (multipart)

* **Purpose:** upload or **replace** the category image. Field `image` (single file). Details/limits: §8.
* **Success `200`:** `data` = `AdminCategory` with the new `imageUrl`.

```json
{
  "success": true,
  "data": {
    "id": "e273ecca-1ccd-4cae-a858-bc2bb9cbbdf1",
    "name": "Drinks",
    "description": "Beverages",
    "imageUrl": "https://res.cloudinary.com/demo/image/upload/v170000001/supermarket/categories/img1.png",
    "isActive": true,
    "displayOrder": 3,
    "createdAt": "2026-12-11T08:28:48.940Z",
    "updatedAt": "2026-12-11T08:28:49.075Z",
    "productCount": 0
  }
}
```

* **Errors:** `404 NOT_FOUND`; upload errors in §8.4 (`400 INVALID_FILE_TYPE`, `400 INVALID_UPLOAD`, `400 BAD_REQUEST`, `413 PAYLOAD_TOO_LARGE`, `502 IMAGE_UPLOAD_FAILED`).

#### 2.3.8 `DELETE /admin/categories/:id/image`

* **Purpose:** remove the image (sets `imageUrl` to `null`, deletes the file from Cloudinary).
* **Success `200`:** `data` = `AdminCategory`

```json
{
  "success": true,
  "data": {
    "id": "e273ecca-1ccd-4cae-a858-bc2bb9cbbdf1",
    "name": "Drinks",
    "description": "Beverages",
    "imageUrl": null,
    "isActive": true,
    "displayOrder": 3,
    "createdAt": "2026-12-11T08:28:48.940Z",
    "updatedAt": "2026-12-11T08:28:49.084Z",
    "productCount": 0
  }
}
```

* **Errors:** `404 NOT_FOUND`. (Calling it when there is no image is not an error.)

---

### 2.4 Admin — products and variants (🔒 all)

Data structure, product modes, price/stock rules: §5.

#### 2.4.1 `GET /admin/products` — list

* **Query:**

| Name | Type | Default | Behaviour |
|---|---|---|---|
| `search` | string 1–100 | – | case-insensitive substring of `name` |
| `categoryId` | UUID | – | |
| `isActive` | `"true"`\|`"false"` | – | here `false` **is** a filter (only inactive) |
| `archived` | `"true"`\|`"false"` | `false` | `false` → only non-archived; `true` → only archived |
| `page`, `limit` | integers | `1`, `20` (max 100) | |

Ordered by `createdAt` descending. Includes inactive products, out-of-stock products and all variants (active or not).

* **Success `200`:** `data` = `AdminProduct[]`, `meta` = pagination.

```json
{
  "success": true,
  "data": [
    {
      "id": "14200daa-3513-4b1f-a10a-2bd7097b7380",
      "name": "Sugar (loose)",
      "description": null,
      "category": {
        "id": "a6634c1b-c8f5-4b25-9619-b13f7fef27c9",
        "name": "Grocery"
      },
      "isActive": true,
      "archivedAt": null,
      "showWhenOutOfStock": true,
      "hasVariants": false,
      "sku": "SUGAR-KG",
      "barcode": null,
      "unit": "KG",
      "price": 32.5,
      "oldPrice": null,
      "quantity": 18.25,
      "isFeatured": false,
      "featuredOrder": null,
      "displayPrice": 32.5,
      "isDiscounted": false,
      "inStock": true,
      "createdAt": "2026-12-11T08:28:49.314Z",
      "updatedAt": "2026-12-11T08:28:49.329Z",
      "images": [],
      "variants": []
    }
  ],
  "meta": {
    "page": 1,
    "limit": 2,
    "total": 3,
    "totalPages": 2
  }
}
```
(request was `GET /admin/products?limit=2&page=1`; only the first of the two returned items is shown, `meta` is the real value)

#### 2.4.2 `POST /admin/products` — create

Creates either a **simple product** or a **product with variants** (decided by whether `variants` is sent; it cannot be changed later, §5.2).

* **Body (all fields):**

| Field | Type | Required | Rules |
|---|---|---|---|
| `name` | string | yes | trimmed, 1–200 |
| `description` | string \| null | no | trimmed, max 5000 |
| `categoryId` | UUID | yes | must exist (`400 BAD_REQUEST "Category does not exist"`); may be an inactive category |
| `unit` | enum | no (default `PIECE`) | `PIECE` `PACK` `BOX` `KG` `GRAM` `LITER` |
| `isActive` | boolean | no (default `true`) | |
| `showWhenOutOfStock` | boolean | no (default `true`) | §5.7 |
| `sku` | string | **simple only – required** | trimmed 1–64; unique across **all** products and variants |
| `barcode` | string | simple only – optional | trimmed 1–64; unique among products |
| `price` | number | **simple only – required** | > 0, ≤ 99,999,999.99, max 2 decimals |
| `oldPrice` | number \| null | simple only – optional | same format; must be **greater than** `price` |
| `quantity` | number | simple only – optional (default 0) | initial stock; 0–9,999,999.999, max 3 decimals; whole number for `PIECE`/`PACK`/`BOX` |
| `variants` | array (1–50) | variant products – required | each item below. When present, `sku`, `barcode`, `price`, `oldPrice`, `quantity` **must not** be sent. |

Each **variant** item: `name` (trimmed 1–100, unique within the product, case-insensitive in the request), `sku` (as above), `price` (required), `oldPrice` (null/omitted/greater than `price`), `quantity` (default 0, initial stock), `isActive` (default `true`). SKUs must be unique within the request.

Initial stock greater than 0 is recorded as an inventory movement (`type: "ADD"`, `reason: "Initial stock"`).

* **Success `201`:** `data` = `AdminProduct`

Simple product — request / response:

```json
{
  "name": "Fresh Milk 1L",
  "description": "Full-fat pasteurized milk",
  "categoryId": "a6634c1b-c8f5-4b25-9619-b13f7fef27c9",
  "unit": "PIECE",
  "sku": "MILK-1L",
  "barcode": "6221234567890",
  "price": 42,
  "oldPrice": 48,
  "quantity": 30
}
```

```json
{
  "success": true,
  "data": {
    "id": "62e514eb-fab3-476d-b7eb-bc6dbb191acc",
    "name": "Fresh Milk 1L",
    "description": "Full-fat pasteurized milk",
    "category": {
      "id": "a6634c1b-c8f5-4b25-9619-b13f7fef27c9",
      "name": "Grocery"
    },
    "isActive": true,
    "archivedAt": null,
    "showWhenOutOfStock": true,
    "hasVariants": false,
    "sku": "MILK-1L",
    "barcode": "6221234567890",
    "unit": "PIECE",
    "price": 42,
    "oldPrice": 48,
    "quantity": 30,
    "isFeatured": false,
    "featuredOrder": null,
    "displayPrice": 42,
    "isDiscounted": true,
    "inStock": true,
    "createdAt": "2026-12-11T08:28:49.232Z",
    "updatedAt": "2026-12-11T08:28:49.242Z",
    "images": [],
    "variants": []
  }
}
```

Product with variants — request / response:

```json
{
  "name": "Coca-Cola",
  "description": "Carbonated soft drink",
  "categoryId": "e273ecca-1ccd-4cae-a858-bc2bb9cbbdf1",
  "unit": "LITER",
  "variants": [
    {
      "name": "1 Liter",
      "sku": "COLA-1L",
      "price": 15,
      "oldPrice": 20,
      "quantity": 24
    },
    {
      "name": "2 Liters",
      "sku": "COLA-2L",
      "price": 25,
      "quantity": 0
    }
  ]
}
```

```json
{
  "success": true,
  "data": {
    "id": "82385442-89d4-4d53-b72f-5ce97f74a67e",
    "name": "Coca-Cola",
    "description": "Carbonated soft drink",
    "category": {
      "id": "e273ecca-1ccd-4cae-a858-bc2bb9cbbdf1",
      "name": "Drinks"
    },
    "isActive": true,
    "archivedAt": null,
    "showWhenOutOfStock": true,
    "hasVariants": true,
    "sku": null,
    "barcode": null,
    "unit": "LITER",
    "price": null,
    "oldPrice": null,
    "quantity": 0,
    "isFeatured": false,
    "featuredOrder": null,
    "displayPrice": 15,
    "isDiscounted": true,
    "inStock": true,
    "createdAt": "2026-12-11T08:28:49.266Z",
    "updatedAt": "2026-12-11T08:28:49.272Z",
    "images": [],
    "variants": [
      {
        "id": "f835c4a3-6165-433e-82c2-5baa1c4eb1c2",
        "name": "1 Liter",
        "sku": "COLA-1L",
        "price": 15,
        "oldPrice": 20,
        "quantity": 24,
        "imageUrl": null,
        "isActive": true,
        "createdAt": "2026-12-11T08:28:49.266Z",
        "updatedAt": "2026-12-11T08:28:49.266Z"
      },
      {
        "id": "b6b0d892-17ba-4ade-a0ed-9a263d0ec3b8",
        "name": "2 Liters",
        "sku": "COLA-2L",
        "price": 25,
        "oldPrice": null,
        "quantity": 0,
        "imageUrl": null,
        "isActive": true,
        "createdAt": "2026-12-11T08:28:49.266Z",
        "updatedAt": "2026-12-11T08:28:49.266Z"
      }
    ]
  }
}
```

Fractional stock for a weight unit (`KG`):

```json
{
  "success": true,
  "data": {
    "id": "14200daa-3513-4b1f-a10a-2bd7097b7380",
    "name": "Sugar (loose)",
    "description": null,
    "category": {
      "id": "a6634c1b-c8f5-4b25-9619-b13f7fef27c9",
      "name": "Grocery"
    },
    "isActive": true,
    "archivedAt": null,
    "showWhenOutOfStock": true,
    "hasVariants": false,
    "sku": "SUGAR-KG",
    "barcode": null,
    "unit": "KG",
    "price": 32.5,
    "oldPrice": null,
    "quantity": 18.25,
    "isFeatured": false,
    "featuredOrder": null,
    "displayPrice": 32.5,
    "isDiscounted": false,
    "inStock": true,
    "createdAt": "2026-12-11T08:28:49.314Z",
    "updatedAt": "2026-12-11T08:28:49.329Z",
    "images": [],
    "variants": []
  }
}
```

* **Errors:**

| Status / code | When | Example message |
|---|---|---|
| `400 VALIDATION_ERROR` | any field rule; variants combined with `price`/`sku`/…; missing `sku`/`price` on a simple product; `oldPrice` ≤ `price`; duplicate variant SKUs/names | see below |
| `400 BAD_REQUEST` | category does not exist; fractional quantity for a whole-number unit | `Category does not exist` · `Quantity must be a whole number for unit PIECE` |
| `409 CONFLICT` | SKU already used by a product or variant; duplicate barcode (generic message) | `SKU is already in use` |

```json
{
  "success": false,
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Validation failed",
    "details": [
      {
        "path": "body.price",
        "message": "Not allowed on a product with variants; set it on the variants"
      }
    ]
  }
}
```

```json
{
  "success": false,
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Validation failed",
    "details": [
      {
        "path": "body.sku",
        "message": "sku is required for a product without variants"
      },
      {
        "path": "body.price",
        "message": "price is required for a product without variants"
      }
    ]
  }
}
```

```json
{
  "success": false,
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Validation failed",
    "details": [
      {
        "path": "body.oldPrice",
        "message": "oldPrice must be greater than price"
      }
    ]
  }
}
```

```json
{
  "success": false,
  "error": {
    "code": "CONFLICT",
    "message": "SKU is already in use"
  }
}
```

```json
{
  "success": false,
  "error": {
    "code": "BAD_REQUEST",
    "message": "Quantity must be a whole number for unit PIECE"
  }
}
```

```json
{
  "success": false,
  "error": {
    "code": "BAD_REQUEST",
    "message": "Category does not exist"
  }
}
```

#### 2.4.3 `GET /admin/products/:id`

* **Success `200`:** `data` = `AdminProduct` (any state, including archived).

```json
{
  "success": true,
  "data": {
    "id": "82385442-89d4-4d53-b72f-5ce97f74a67e",
    "name": "Coca-Cola",
    "description": "Carbonated soft drink",
    "category": {
      "id": "e273ecca-1ccd-4cae-a858-bc2bb9cbbdf1",
      "name": "Drinks"
    },
    "isActive": true,
    "archivedAt": null,
    "showWhenOutOfStock": true,
    "hasVariants": true,
    "sku": null,
    "barcode": null,
    "unit": "LITER",
    "price": null,
    "oldPrice": null,
    "quantity": 0,
    "isFeatured": false,
    "featuredOrder": null,
    "displayPrice": 15,
    "isDiscounted": true,
    "inStock": true,
    "createdAt": "2026-12-11T08:28:49.266Z",
    "updatedAt": "2026-12-11T08:28:49.272Z",
    "images": [],
    "variants": [
      {
        "id": "f835c4a3-6165-433e-82c2-5baa1c4eb1c2",
        "name": "1 Liter",
        "sku": "COLA-1L",
        "price": 15,
        "oldPrice": 20,
        "quantity": 24,
        "imageUrl": null,
        "isActive": true,
        "createdAt": "2026-12-11T08:28:49.266Z",
        "updatedAt": "2026-12-11T08:28:49.266Z"
      },
      {
        "id": "b6b0d892-17ba-4ade-a0ed-9a263d0ec3b8",
        "name": "2 Liters",
        "sku": "COLA-2L",
        "price": 25,
        "oldPrice": null,
        "quantity": 0,
        "imageUrl": null,
        "isActive": true,
        "createdAt": "2026-12-11T08:28:49.266Z",
        "updatedAt": "2026-12-11T08:28:49.266Z"
      }
    ]
  }
}
```

* **Errors:** `404 NOT_FOUND` `"Product not found"`.

#### 2.4.4 `PATCH /admin/products/:id` — update

* **Body:** any subset (≥ 1 field) of `name`, `description` (null clears), `categoryId`, `unit`, `isActive`, `showWhenOutOfStock`, `sku`, `barcode` (null clears), `price`, `oldPrice` (null clears) — rules as in create.
* **Not updatable here:** stock (use §6), variants (use §2.4.10–2.4.12), images, featured flag (`/featured`), archived state. Fields not listed are ignored.
* **Rules:**
  * Archived product → `409`.
  * **Product with variants:** `price`, `oldPrice`, `sku`, `barcode` are rejected with `400 BAD_REQUEST` (`"Product has variants. Set price on the variants instead"`).
  * `oldPrice` is validated against the **resulting** price: the new/kept `oldPrice` must be greater than the new/kept `price`.
  * Changing `unit` to `PIECE`/`PACK`/`BOX` fails with `400` if the product (or any variant) currently holds fractional stock.
* **Success `200`:** `data` = `AdminProduct`

```json
{
  "price": 40,
  "oldPrice": 48,
  "description": "Full-fat milk"
}
```

```json
{
  "success": true,
  "data": {
    "id": "62e514eb-fab3-476d-b7eb-bc6dbb191acc",
    "name": "Fresh Milk 1L",
    "description": "Full-fat milk",
    "category": {
      "id": "a6634c1b-c8f5-4b25-9619-b13f7fef27c9",
      "name": "Grocery"
    },
    "isActive": true,
    "archivedAt": null,
    "showWhenOutOfStock": true,
    "hasVariants": false,
    "sku": "MILK-1L",
    "barcode": "6221234567890",
    "unit": "PIECE",
    "price": 40,
    "oldPrice": 48,
    "quantity": 30,
    "isFeatured": false,
    "featuredOrder": null,
    "displayPrice": 40,
    "isDiscounted": true,
    "inStock": true,
    "createdAt": "2026-12-11T08:28:49.232Z",
    "updatedAt": "2026-12-11T08:28:49.368Z",
    "images": [],
    "variants": []
  }
}
```

Clearing a discount (`{"oldPrice": null}`) makes `isDiscounted` false:

```json
{
  "oldPrice": null
}
```

* **Errors:** `404 NOT_FOUND`; `409 CONFLICT` (archived: `"Product is archived. Restore it first"`; SKU in use); `400 BAD_REQUEST`; `400 VALIDATION_ERROR`.

```json
{
  "success": false,
  "error": {
    "code": "BAD_REQUEST",
    "message": "Product has variants. Set price on the variants instead"
  }
}
```

```json
{
  "success": false,
  "error": {
    "code": "BAD_REQUEST",
    "message": "oldPrice must be greater than price"
  }
}
```

```json
{
  "success": false,
  "error": {
    "code": "CONFLICT",
    "message": "Product is archived. Restore it first"
  }
}
```

#### 2.4.5 `DELETE /admin/products/:id` — archive

* **Purpose:** **soft delete**. Sets `archivedAt`, `isActive = false`, `isFeatured = false`, `featuredOrder = null`. The product disappears from the storefront and from the default admin list; its data, images and stock history remain. There is no hard-delete endpoint.
* **Success `200`:** `data` = `AdminProduct` (with `archivedAt` set). Archiving an already-archived product is a no-op that returns the product.
* **Errors:** `404 NOT_FOUND`.

```json
{
  "success": true,
  "data": {
    "id": "62e514eb-fab3-476d-b7eb-bc6dbb191acc",
    "name": "Fresh Milk 1L",
    "description": "Full-fat milk",
    "category": {
      "id": "a6634c1b-c8f5-4b25-9619-b13f7fef27c9",
      "name": "Grocery"
    },
    "isActive": false,
    "archivedAt": "2026-12-11T08:28:49.851Z",
    "showWhenOutOfStock": true,
    "hasVariants": false,
    "sku": "MILK-1L",
    "barcode": "6221234567890",
    "unit": "PIECE",
    "price": 40,
    "oldPrice": null,
    "quantity": 22,
    "isFeatured": false,
    "featuredOrder": null,
    "displayPrice": 40,
    "isDiscounted": false,
    "inStock": true,
    "createdAt": "2026-12-11T08:28:49.232Z",
    "updatedAt": "2026-12-11T08:28:49.853Z",
    "images": [],
    "variants": []
  }
}
```

#### 2.4.6 `POST /admin/products/:id/restore`

* **Purpose:** clear `archivedAt`. The product stays **inactive** and **not featured**; activate it with §2.4.7.
* **Success `200`:** `data` = `AdminProduct` · **Errors:** `404 NOT_FOUND`.
* Archived products can be listed with `GET /admin/products?archived=true`.

#### 2.4.7 `PATCH /admin/products/:id/status`

* **Body:** `{ "isActive": boolean }` (required) · **Success `200`:** `data` = `AdminProduct`
* **Errors:** `404 NOT_FOUND`; `409 CONFLICT` if archived; `400 VALIDATION_ERROR`.

#### 2.4.8 `PATCH /admin/products/:id/featured`

* **Body:**

| Field | Type | Required | Rules |
|---|---|---|---|
| `isFeatured` | boolean | yes | |
| `featuredOrder` | integer \| null | no | 0–100000. Lower numbers appear first. Ignored (set to `null`) when `isFeatured` is `false`. If omitted/`null` while featuring, the product is featured **without an order** and sorts after ordered ones. |

* **Success `200`:** `data` = `AdminProduct`. A featured product appears in `GET /products/featured` only while it is publicly visible.

```json
{
  "isFeatured": true,
  "featuredOrder": 1
}
```

* **Errors:** `404 NOT_FOUND`; `409 CONFLICT` if archived; `400 VALIDATION_ERROR`.

#### 2.4.9 `POST /admin/products/:id/images` (multipart) / `DELETE /admin/products/:id/images/:imageId`

* **Upload:** field `images`, 1–4 files per request, **max 4 images per product in total**. New images are appended (positions continue after the highest existing one). Details: §8.
* **Success `201`:** `data` = `AdminProduct` with the updated `images` array.

`data` is the full `AdminProduct`; its `images` array after uploading two files to a product that had none:

```json
[
  {
    "id": "b36249b2-78f7-4269-8dc8-4e7c06235744",
    "url": "https://res.cloudinary.com/demo/image/upload/v170000003/supermarket/products/img3.png",
    "position": 0
  },
  {
    "id": "5450c92d-43ef-48c1-b2ab-404905009944",
    "url": "https://res.cloudinary.com/demo/image/upload/v170000004/supermarket/products/img4.png",
    "position": 1
  }
]
```

* **Delete success `200`:** `data` = `AdminProduct` (image removed, file deleted from Cloudinary).
* **Errors:** `404 NOT_FOUND` (product or `Image not found`); `409 CONFLICT` if archived; `400 BAD_REQUEST` when the limit would be exceeded (nothing is uploaded in that case); upload errors §8.4.

```json
{
  "success": false,
  "error": {
    "code": "BAD_REQUEST",
    "message": "A product can have at most 4 images (it has 2)"
  }
}
```

#### 2.4.10 `POST /admin/products/:id/variants` — add a variant

* **Body:** same fields as a variant item in §2.4.2 (`name`, `sku`, `price`, `oldPrice?`, `quantity?`, `isActive?`).
* **Allowed only** for products created **with** variants.
* **Success `201`:** `data` = `AdminProduct` (full product with the new variant, derived fields recalculated).

```json
{
  "name": "500 ml",
  "sku": "COLA-500",
  "price": 8,
  "quantity": 48
}
```

```json
{
  "success": true,
  "data": {
    "id": "82385442-89d4-4d53-b72f-5ce97f74a67e",
    "name": "Coca-Cola",
    "description": "Carbonated soft drink",
    "category": {
      "id": "e273ecca-1ccd-4cae-a858-bc2bb9cbbdf1",
      "name": "Drinks"
    },
    "isActive": true,
    "archivedAt": null,
    "showWhenOutOfStock": true,
    "hasVariants": true,
    "sku": null,
    "barcode": null,
    "unit": "LITER",
    "price": null,
    "oldPrice": null,
    "quantity": 0,
    "isFeatured": true,
    "featuredOrder": 1,
    "displayPrice": 8,
    "isDiscounted": true,
    "inStock": true,
    "createdAt": "2026-12-11T08:28:49.266Z",
    "updatedAt": "2026-12-11T08:28:49.488Z",
    "images": [
      {
        "id": "b36249b2-78f7-4269-8dc8-4e7c06235744",
        "url": "https://res.cloudinary.com/demo/image/upload/v170000003/supermarket/products/img3.png",
        "position": 0
      },
      {
        "id": "5450c92d-43ef-48c1-b2ab-404905009944",
        "url": "https://res.cloudinary.com/demo/image/upload/v170000004/supermarket/products/img4.png",
        "position": 1
      }
    ],
    "variants": [
      {
        "id": "f835c4a3-6165-433e-82c2-5baa1c4eb1c2",
        "name": "1 Liter",
        "sku": "COLA-1L",
        "price": 15,
        "oldPrice": 20,
        "quantity": 24,
        "imageUrl": null,
        "isActive": true,
        "createdAt": "2026-12-11T08:28:49.266Z",
        "updatedAt": "2026-12-11T08:28:49.266Z"
      },
      {
        "id": "b6b0d892-17ba-4ade-a0ed-9a263d0ec3b8",
        "name": "2 Liters",
        "sku": "COLA-2L",
        "price": 25,
        "oldPrice": null,
        "quantity": 0,
        "imageUrl": null,
        "isActive": true,
        "createdAt": "2026-12-11T08:28:49.266Z",
        "updatedAt": "2026-12-11T08:28:49.266Z"
      },
      {
        "id": "e01cb21a-7f9f-43db-8d2a-4f0e4cbad2ff",
        "name": "500 ml",
        "sku": "COLA-500",
        "price": 8,
        "oldPrice": null,
        "quantity": 48,
        "imageUrl": null,
        "isActive": true,
        "createdAt": "2026-12-11T08:28:49.480Z",
        "updatedAt": "2026-12-11T08:28:49.480Z"
      }
    ]
  }
}
```

* **Errors:** `400 BAD_REQUEST` `"This product was created without variants"`; `400 VALIDATION_ERROR` (incl. `oldPrice` ≤ `price`); `409 CONFLICT` (SKU in use; variant name already exists on this product — generic message; archived product); `404 NOT_FOUND`.

```json
{
  "success": false,
  "error": {
    "code": "BAD_REQUEST",
    "message": "This product was created without variants"
  }
}
```

#### 2.4.11 `PATCH /admin/products/:id/variants/:variantId`

* **Body:** any subset (≥ 1) of `name`, `sku`, `price`, `oldPrice` (null clears), `isActive`. **Stock cannot be changed here** (§6). `oldPrice` is checked against the resulting price.
* **Success `200`:** `data` = `AdminProduct`. Deactivating/reactivating a variant or changing prices recalculates `displayPrice`, `isDiscounted`, `inStock`.

```json
{
  "price": 24,
  "oldPrice": 30
}
```

* **Errors:** `404 NOT_FOUND` (`Product not found` / `Variant not found`); `400 BAD_REQUEST` (`oldPrice must be greater than price`; product has no variants); `409 CONFLICT`; `400 VALIDATION_ERROR`.

#### 2.4.12 `DELETE /admin/products/:id/variants/:variantId`

* **Success `200`:** `data` = `AdminProduct`. The variant's image is removed from Cloudinary.
* **Errors:** `400 BAD_REQUEST` if it is the **only remaining variant** — active or inactive, all variants are counted (`"A product with variants needs at least one variant. Deactivate or archive the product instead"`); `409 CONFLICT` if the variant has **any stock history** (every variant created with stock has an "Initial stock" movement, so this is the usual case) — deactivate it instead; `404 NOT_FOUND`.

```json
{
  "success": false,
  "error": {
    "code": "CONFLICT",
    "message": "This variant has stock history and cannot be deleted. Deactivate it instead"
  }
}
```

#### 2.4.13 `PUT /admin/products/:id/variants/:variantId/image` (multipart) / `DELETE …/image`

* **Upload:** field `image` (single file), replaces the existing variant image. **Success `200`:** `data` = `AdminProduct` (the variant's `imageUrl` is set). **Delete success `200`:** `imageUrl` becomes `null`.
* **Errors:** `404 NOT_FOUND`; `400 BAD_REQUEST` (product has no variants); upload errors §8.4.

---

### 2.5 Admin — inventory (🔒 all)

Rules and structures: §6.

#### 2.5.1 `POST /admin/inventory/adjust`

* **Body:**

| Field | Type | Required | Rules |
|---|---|---|---|
| `productId` | UUID | exactly one of `productId` / `variantId` | simple products only |
| `variantId` | UUID | exactly one of the two | |
| `type` | `"ADD"` \| `"REMOVE"` \| `"CORRECTION"` | yes | |
| `quantity` | number | yes | 0–9,999,999.999, max 3 decimals. For `ADD`/`REMOVE` the amount to add/remove (**must be > 0**). For `CORRECTION` the **new total quantity** (0 allowed). |
| `reason` | string | yes | trimmed, 3–200 chars |

* **Success `201`:** `data` = `InventoryMovement`. The response describes the movement; it does **not** return the product. Re-fetch the product to see the new `quantity`/`inStock`.

```json
{
  "variantId": "b6b0d892-17ba-4ade-a0ed-9a263d0ec3b8",
  "type": "ADD",
  "quantity": 36,
  "reason": "Supplier delivery #1042"
}
```

```json
{
  "success": true,
  "data": {
    "id": "1215ed15-5be8-4cc4-9e36-b8c92a208145",
    "type": "ADD",
    "previousQty": 0,
    "newQty": 36,
    "diff": 36,
    "reason": "Supplier delivery #1042",
    "adminId": "2500358c-3d1f-4275-bdcf-4f6c225fa7c7",
    "createdAt": "2026-12-11T08:28:49.628Z",
    "product": null,
    "variant": {
      "id": "b6b0d892-17ba-4ade-a0ed-9a263d0ec3b8",
      "name": "2 Liters",
      "productId": "82385442-89d4-4d53-b72f-5ce97f74a67e",
      "productName": "Coca-Cola"
    }
  }
}
```

On a simple product:

```json
{
  "success": true,
  "data": {
    "id": "841b4fd8-b0a6-454f-9600-a1fea3c5d143",
    "type": "REMOVE",
    "previousQty": 30,
    "newQty": 24,
    "diff": -6,
    "reason": "Expired stock",
    "adminId": "2500358c-3d1f-4275-bdcf-4f6c225fa7c7",
    "createdAt": "2026-12-11T08:28:49.661Z",
    "product": {
      "id": "62e514eb-fab3-476d-b7eb-bc6dbb191acc",
      "name": "Fresh Milk 1L"
    },
    "variant": null
  }
}
```

```json
{
  "success": true,
  "data": {
    "id": "5b2a56e7-d12f-44d1-afe4-07aa0d5cc88d",
    "type": "CORRECTION",
    "previousQty": 24,
    "newQty": 22,
    "diff": -2,
    "reason": "Monthly stock count",
    "adminId": "2500358c-3d1f-4275-bdcf-4f6c225fa7c7",
    "createdAt": "2026-12-11T08:28:49.681Z",
    "product": {
      "id": "62e514eb-fab3-476d-b7eb-bc6dbb191acc",
      "name": "Fresh Milk 1L"
    },
    "variant": null
  }
}
```

* **Errors:**

| Status / code | When | Message |
|---|---|---|
| `400 VALIDATION_ERROR` | both or neither id; `ADD`/`REMOVE` with quantity ≤ 0; bad types | `Provide exactly one of productId or variantId` · `quantity must be greater than 0 for ADD and REMOVE` |
| `400 BAD_REQUEST` | `REMOVE` more than available; `productId` of a product that has variants; fractional quantity for `PIECE`/`PACK`/`BOX` | `Not enough stock. Available: 22` · `This product has variants. Adjust the stock of a variant instead` · `Quantity must be a whole number for unit PIECE` |
| `404 NOT_FOUND` | unknown product/variant | `Product not found` / `Variant not found` |
| `409 CONFLICT` | archived product; two admins changed the same stock at once | `Product is archived` · `Stock was changed by someone else. Please retry` |

```json
{
  "success": false,
  "error": {
    "code": "BAD_REQUEST",
    "message": "Not enough stock. Available: 22"
  }
}
```

```json
{
  "success": false,
  "error": {
    "code": "BAD_REQUEST",
    "message": "This product has variants. Adjust the stock of a variant instead"
  }
}
```

```json
{
  "success": false,
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Validation failed",
    "details": [
      {
        "path": "body.productId",
        "message": "Provide exactly one of productId or variantId"
      }
    ]
  }
}
```

```json
{
  "success": false,
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Validation failed",
    "details": [
      {
        "path": "body.quantity",
        "message": "quantity must be greater than 0 for ADD and REMOVE"
      }
    ]
  }
}
```

```json
{
  "success": false,
  "error": {
    "code": "BAD_REQUEST",
    "message": "Quantity must be a whole number for unit PIECE"
  }
}
```

#### 2.5.2 `GET /admin/inventory/movements`

* **Query:**

| Name | Type | Behaviour |
|---|---|---|
| `productId` | UUID | movements of that product **and of all its variants** |
| `variantId` | UUID | movements of one variant |
| `type` | `ADD`\|`REMOVE`\|`CORRECTION` | |
| `from`, `to` | date / date-time | inclusive bounds on `createdAt` (ISO strings, e.g. `2026-12-01` or `2026-12-01T00:00:00Z`; invalid dates → `400`) |
| `page`, `limit` | integers | `1`, `20` (max 100) |

Newest first. Initial-stock movements created with products/variants are included.

* **Success `200`:** `data` = `InventoryMovement[]`, `meta` = pagination.

```json
{
  "success": true,
  "data": [
    {
      "id": "1215ed15-5be8-4cc4-9e36-b8c92a208145",
      "type": "ADD",
      "previousQty": 0,
      "newQty": 36,
      "diff": 36,
      "reason": "Supplier delivery #1042",
      "adminId": "2500358c-3d1f-4275-bdcf-4f6c225fa7c7",
      "createdAt": "2026-12-11T08:28:49.628Z",
      "product": null,
      "variant": {
        "id": "b6b0d892-17ba-4ade-a0ed-9a263d0ec3b8",
        "name": "2 Liters",
        "productId": "82385442-89d4-4d53-b72f-5ce97f74a67e",
        "productName": "Coca-Cola"
      }
    },
    {
      "id": "beb2b80a-c059-41b9-8cf3-ca7133c5fa4b",
      "type": "ADD",
      "previousQty": 0,
      "newQty": 48,
      "diff": 48,
      "reason": "Initial stock",
      "adminId": "2500358c-3d1f-4275-bdcf-4f6c225fa7c7",
      "createdAt": "2026-12-11T08:28:49.481Z",
      "product": null,
      "variant": {
        "id": "e01cb21a-7f9f-43db-8d2a-4f0e4cbad2ff",
        "name": "500 ml",
        "productId": "82385442-89d4-4d53-b72f-5ce97f74a67e",
        "productName": "Coca-Cola"
      }
    }
  ],
  "meta": {
    "page": 1,
    "limit": 3,
    "total": 3,
    "totalPages": 1
  }
}
```

```json
{
  "success": true,
  "data": [
    {
      "id": "5b2a56e7-d12f-44d1-afe4-07aa0d5cc88d",
      "type": "CORRECTION",
      "previousQty": 24,
      "newQty": 22,
      "diff": -2,
      "reason": "Monthly stock count",
      "adminId": "2500358c-3d1f-4275-bdcf-4f6c225fa7c7",
      "createdAt": "2026-12-11T08:28:49.681Z",
      "product": {
        "id": "62e514eb-fab3-476d-b7eb-bc6dbb191acc",
        "name": "Fresh Milk 1L"
      },
      "variant": null
    }
  ],
  "meta": {
    "page": 1,
    "limit": 20,
    "total": 1,
    "totalPages": 1
  }
}
```

* **Errors:** `400 VALIDATION_ERROR`.

---

### 2.6 Admin — store settings (🔒 all)

Rules and structures: §7.

#### 2.6.1 `GET /admin/store`

* **Success `200`:** `data` = `StoreSettings` (identical shape and content to the public `GET /store`; no extra admin fields).

```json
{
  "success": true,
  "data": {
    "name": "Al Amal Supermarket",
    "address": "12 El Tahrir St, Dokki, Giza",
    "phone": "+20 2 3335 1234",
    "whatsapp": "+201001234567",
    "businessHours": {
      "fri": "14:00-23:00",
      "mon": "09:00-23:00",
      "sat": "09:00-23:00",
      "sun": "09:00-23:00",
      "thu": "09:00-23:00",
      "tue": "09:00-23:00",
      "wed": "09:00-23:00"
    },
    "facebookUrl": "https://facebook.com/alamal.market",
    "instagramUrl": "https://instagram.com/alamal.market",
    "logoUrl": null,
    "coverUrl": "https://res.cloudinary.com/demo/image/upload/v170000008/supermarket/store/img8.png"
  }
}
```

#### 2.6.2 `PUT /admin/store` — update (partial)

* **Body:** any subset (≥ 1 field) of:

| Field | Type | Rules |
|---|---|---|
| `name` | string | trimmed 1–120 |
| `address` | string | trimmed 1–300 |
| `phone` | string | trimmed; regex `^\+?[0-9\s-]{7,20}$` (optional `+`, digits, spaces, hyphens) |
| `whatsapp` | string | trimmed; regex `^\+?[0-9]{8,15}$` (optional `+`, **digits only**, country code included) |
| `businessHours` | object | keys only from `sat sun mon tue wed thu fri` (any subset); each value a trimmed string 1–60 chars. **Replaces the whole object** (not merged). Unknown keys → `400`. |
| `facebookUrl` | string \| null | valid URL, must start with `https://`, ≤ 300; `null` clears |
| `instagramUrl` | string \| null | same |

Despite using `PUT`, omitted fields are **kept**. Logo/cover are changed through §2.6.3.

* **Success `200`:** `data` = `StoreSettings`

```json
{
  "name": "Al Amal Supermarket",
  "address": "12 El Tahrir St, Dokki, Giza",
  "phone": "+20 2 3335 1234",
  "whatsapp": "+201001234567",
  "businessHours": {
    "sat": "09:00-23:00",
    "sun": "09:00-23:00",
    "mon": "09:00-23:00",
    "tue": "09:00-23:00",
    "wed": "09:00-23:00",
    "thu": "09:00-23:00",
    "fri": "14:00-23:00"
  },
  "facebookUrl": "https://facebook.com/alamal.market",
  "instagramUrl": "https://instagram.com/alamal.market"
}
```

```json
{
  "success": true,
  "data": {
    "name": "Al Amal Supermarket",
    "address": "12 El Tahrir St, Dokki, Giza",
    "phone": "+20 2 3335 1234",
    "whatsapp": "+201001234567",
    "businessHours": {
      "fri": "14:00-23:00",
      "mon": "09:00-23:00",
      "sat": "09:00-23:00",
      "sun": "09:00-23:00",
      "thu": "09:00-23:00",
      "tue": "09:00-23:00",
      "wed": "09:00-23:00"
    },
    "facebookUrl": "https://facebook.com/alamal.market",
    "instagramUrl": "https://instagram.com/alamal.market",
    "logoUrl": null,
    "coverUrl": null
  }
}
```

* **Errors:** `400 VALIDATION_ERROR`:

```json
{
  "success": false,
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Validation failed",
    "details": [
      {
        "path": "body.whatsapp",
        "message": "Invalid WhatsApp number (digits only, with country code)"
      },
      {
        "path": "body.businessHours",
        "message": "Unrecognized key: \"monday\""
      },
      {
        "path": "body.facebookUrl",
        "message": "URL must use https"
      }
    ]
  }
}
```

```json
{
  "success": false,
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Validation failed",
    "details": [
      {
        "path": "body",
        "message": "At least one field is required"
      }
    ]
  }
}
```

#### 2.6.3 `PUT /admin/store/:kind` (multipart) and `DELETE /admin/store/:kind`

* **Path:** `kind` ∈ `logo` | `cover` (anything else → `400 VALIDATION_ERROR`, `params.kind`).
* **Upload:** field `image` (single file); replaces the existing one. **Success `200`:** `data` = `StoreSettings` with `logoUrl` or `coverUrl` set. **Delete success `200`:** that URL becomes `null`.
* **Errors:** upload errors §8.4.

```json
{
  "success": false,
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Validation failed",
    "details": [
      {
        "path": "params.kind",
        "message": "Invalid option: expected one of \"logo\"|\"cover\""
      }
    ]
  }
}
```

---

### 2.7 Utility endpoints (outside the envelope)

| Endpoint | Response |
|---|---|
| `GET {BASE}/health` | `200` `{"status":"ok"}` — no `success` wrapper, not rate-limited. |
| `GET {BASE}/docs` | Swagger UI (HTML). |
| `GET {BASE}/docs/openapi.json` | OpenAPI 3.1 document. |
| any unknown route | `404 NOT_FOUND`, message `Route {METHOD} {path} not found`, e.g. `Route GET /api/v1/does-not-exist not found`. |

---

## 3. Authentication

### 3.1 Model

* There is exactly **one administrator account**. There is **no public registration**, no employee accounts, no roles, and no customer authentication of any kind.
* The account is created out-of-band by the seed script (`npm run seed`, §13.4). There is no API endpoint to create or delete an admin.
* Authentication is **stateless JWT**. The token can be sent in two ways:

* **Cookie (browsers):** `login`, `change-password/confirm` and `change-email/confirm` also set an **httpOnly** cookie named `sm_token` (`Secure` in production, `SameSite=Lax` by default, `Path=/`, lifetime = the token's lifetime). The browser sends it automatically and JavaScript cannot read it. `POST /admin/auth/logout` clears it; `reset-password` clears it too.
* **Header (API clients, Swagger):** `Authorization: Bearer <JWT>`; the token is still returned in the body of the responses above. The header wins when both are present.
* **Cookie-only mode (browser frontends):** send the request header `X-Auth-Mode: cookie` on `login`, `change-password/confirm` and `change-email/confirm`. The cookie is set as usual, but `data.token` is **left out of the response body**, so page JavaScript never receives the JWT. Without the header the response is unchanged (existing clients keep working).

**CSRF protection:** when a request is authenticated by the cookie and its method is not `GET`/`HEAD`/`OPTIONS`, the `Origin` header must be one of the `FRONTEND_URL` origins, otherwise `403 FORBIDDEN`. Header-authenticated requests are not affected.

There are no sessions and no refresh tokens. To revoke tokens server-side, change the password or e-mail (§3.7). Cookie options: `COOKIE_SAMESITE` (`lax` default, `strict`, `none`) and optional `COOKIE_DOMAIN` (§13.1).

**Recommended deployment (Vercel, two projects):** the frontend proxies `/api/v1/*` to this API, so the cookie is first-party for the frontend's domain and works in every browser.

#### `POST /admin/auth/logout`

No body, no authentication needed. Clears the login cookie. `200` `{ "success": true, "data": { "message": "Logged out" } }`. (It does not revoke the token itself; a stolen token stays valid until it expires or the password/e-mail changes.)

### 3.2 JWT structure and expiration

Algorithm **HS256**. Real decoded example:

```jsonc
// header
{"alg": "HS256", "typ": "JWT"}

// payload  (exp - iat = 24 hours)
{
  "tokenVersion": 0,
  "iat": 1796977727,
  "exp": 1797064127,
  "sub": "2500358c-3d1f-4275-bdcf-4f6c225fa7c7"
}
```

| Claim | Meaning |
|---|---|
| `sub` | the admin's id (UUID) |
| `tokenVersion` | integer snapshot of the admin's `tokenVersion` at signing time (see §3.7) |
| `iat` / `exp` | issued-at / expiry, Unix seconds. Lifetime = `JWT_EXPIRES_IN`, **default `24h`** (the example above lasts exactly 24 h). |

The token carries no e-mail or role. After `exp` the token is rejected with `401`; the admin must log in again (there is no refresh mechanism). Clients can read `exp` locally (base64-decode the payload) to know when to ask for a new login.

### 3.3 Login flow

1. `POST /admin/auth/login` with `{ email, password }` → `200 { token, admin: { id, email } }`.
2. Browsers: nothing to store, the `sm_token` cookie was set by the response. API clients: keep `data.token`.
3. Send it on every admin request: the cookie (automatic) or `Authorization: Bearer <token>`.
4. Optionally call `GET /admin/auth/me` to verify a stored token on application start (`200` = still valid, `401` = log in again).

### 3.4 How requests are authenticated

Every 🔒 endpoint runs the same middleware, in this order:

1. The header must be `Authorization: Bearer <token>` — otherwise `401 UNAUTHORIZED`, message **`Authentication required`**.
2. The JWT signature (HS256 only) and `exp` are verified — otherwise `401`, message **`Invalid or expired token`**.
3. The admin identified by `sub` is **loaded from the database** on every request. If the admin does not exist → `401 Invalid or expired token`.
4. The token's `tokenVersion` must equal the admin's current `tokenVersion` in the database → otherwise `401 Invalid or expired token`.

There is **no 403** in this API (a single admin has no permission levels). All authentication/authorization failures are `401`. Recommended client behaviour: on any `401` from an admin endpoint, discard the token and show the login screen.

### 3.5 OTP rules (change password, change e-mail, forgot password)

| Property | Value |
|---|---|
| Format | 6 digits, sent by e-mail, **never returned by the API and never logged** |
| Storage | only a keyed hash (HMAC-SHA256) is stored |
| Validity | **10 minutes** |
| Resend cooldown | **60 seconds** per purpose (`429 OTP_COOLDOWN`, message `Please wait N seconds before requesting another code`). Enforced in the database logic, independent of IP rate limits. |
| Attempts | **max 5** verification attempts per code. The 5th wrong attempt invalidates the code; afterwards any attempt returns `400 OTP_INVALID` — request a new code. (`400 OTP_ATTEMPTS_EXCEEDED` appears only when more than 5 guesses race in parallel.) |
| Single use | a code works once; after success it can never be reused |
| Supersede | requesting a new code **invalidates all older unused codes** of the same purpose |
| Purposes | `RESET_PASSWORD`, `CHANGE_PASSWORD`, `CHANGE_EMAIL` (independent of each other) |
| E-mail content | subject `Your verification code`; text states the purpose, the code and "expires in 10 minutes" |
| Failure to send | `502 MAIL_FAILED` (authenticated flows). The code is discarded, so retrying is allowed immediately. |

Sample e-mail body (plain-text part):

```
Use this code to confirm your new email address: 460445

It expires in 10 minutes. If you did not request it, you can ignore this email.
```

### 3.6 The three OTP flows

**A. Forgot password (not logged in)**

1. `POST /admin/auth/forgot-password { email }` → always `200` with the generic message.
2. Admin reads the code from e-mail.
3. `POST /admin/auth/reset-password { email, otp, newPassword }` → `200`.
4. All previous tokens are revoked. The response has no token → call `login`.

**B. Change password (logged in)**

1. `POST /admin/auth/change-password/request` (no body) → code e-mailed to the **current** address.
2. `POST /admin/auth/change-password/confirm { otp, newPassword }` → `200` with **a new token**. The current password is **not** asked for; the OTP is the proof.
3. Replace the stored token with `data.token`; the old one is already invalid.

**C. Change e-mail (logged in)**

1. `POST /admin/auth/change-email/request { newEmail }` → code e-mailed to the **new** address (the current e-mail is unchanged until confirmation).
2. `POST /admin/auth/change-email/confirm { otp }` → `200` with the new `admin.email` and **a new token**.
3. Replace the stored token. From now on login uses the new e-mail.

### 3.7 Token invalidation behaviour

The admin row has an integer `tokenVersion` (starts at `0`). It is **incremented** whenever the password **or** the e-mail changes (`reset-password`, `change-password/confirm`, `change-email/confirm`). A token is valid only while its `tokenVersion` equals the stored one, so **all previously issued tokens become invalid immediately** after any of those operations, on every device. Flows B and C return a freshly signed token for the current session; flow A does not.

### 3.8 Passwords

* Hashed with bcrypt (cost 12).
* New passwords (reset/change): ≥ 8 characters, ≤ 72 **bytes** UTF-8, at least one ASCII letter **and** one digit. Violations → `400 VALIDATION_ERROR` with messages such as `Password must be at least 8 characters` and `Password must contain a letter and a number`.
* Login performs a constant-effort hash comparison even when the e-mail is unknown, and returns the same `INVALID_CREDENTIALS` for both cases.

### 3.9 Rate limits

Limits are per client IP, 15-minute windows, **in-memory** (reset when the server restarts; not shared across instances). Exceeding returns `429` with code `RATE_LIMITED`.

| Limiter | Limit | Counts | Applied to |
|---|---|---|---|
| general | 1000 / 15 min | every request | **all** `/api/v1/*` routes (not `/health`, not `/docs`) |
| login | **5** / 15 min | **failed** requests only (status ≥ 400) | `POST /admin/auth/login` |
| OTP request | **3** / 15 min | every request | `forgot-password`, `change-password/request`, `change-email/request` (**one shared counter**) |
| OTP verify | **5** / 15 min | **failed** requests only | `reset-password`, `change-password/confirm`, `change-email/confirm` (**one shared counter**) |
| password reset | **5** / 15 min | every request | `forgot-password`, `reset-password` (shared) |

A request must pass every limiter attached to its route (e.g. `forgot-password` passes general + OTP-request + password-reset). The business limits in §3.5 (cooldown, 5 attempts) apply **in addition** and regardless of IP.

Response headers on every `/api/v1` response (IETF draft-6 style): `RateLimit-Limit`, `RateLimit-Remaining`, `RateLimit-Reset` (seconds until the window resets), `RateLimit-Policy` (e.g. `5;w=900`). On `429` there is also `Retry-After` (seconds). The headers describe the **last** limiter evaluated for that route.

```
HTTP/1.1 429 Too Many Requests
Retry-After: 899
RateLimit-Policy: 5;w=900
Content-Type: application/json; charset=utf-8
```

```json
{
  "success": false,
  "error": {
    "code": "RATE_LIMITED",
    "message": "Too many requests, please try again later"
  }
}
```

When the server runs behind a reverse proxy, the real client IP is read from `X-Forwarded-For` only if `TRUST_PROXY_HOPS` is set (§13.1); otherwise all users behind the proxy would share one counter.

---

## 4. Categories

### 4.1 Data structure

Categories are a **flat list** (no parent/child). Two shapes exist:

**`PublicCategory`** (storefront) — `id`, `name`, `description`, `imageUrl`.

**`AdminCategory`** (admin) — all of the above plus `isActive`, `displayOrder`, `productCount`, `createdAt`, `updatedAt`.

| Field | Type | Notes |
|---|---|---|
| `id` | UUID string | |
| `name` | string | 1–100 chars, **unique** (exact, case-sensitive) |
| `description` | string \| null | ≤ 1000 chars |
| `imageUrl` | string \| null | Cloudinary HTTPS URL; the provider's internal id is never exposed |
| `isActive` | boolean | default `true` (admin only) |
| `displayOrder` | integer | 0–100000, default `0`; **lower = earlier** (admin only in output) |
| `productCount` | integer | number of products in the category, **all states** (admin only) |
| `createdAt`, `updatedAt` | ISO string | admin only |

### 4.2 Operations

| Operation | Endpoint |
|---|---|
| List active (public) | `GET /categories` |
| List all (admin) | `GET /admin/categories` |
| Get one | `GET /admin/categories/:id` |
| Create | `POST /admin/categories` |
| Update name / description / order / status | `PATCH /admin/categories/:id` |
| Activate / deactivate | `PATCH /admin/categories/:id/status` (or `isActive` in the PATCH above) |
| Upload / replace image | `PUT /admin/categories/:id/image` |
| Remove image | `DELETE /admin/categories/:id/image` |
| Delete (only when empty) | `DELETE /admin/categories/:id` |

Ordering everywhere: `displayOrder` ascending, then `name` ascending.

### 4.3 Active / inactive behaviour

* Inactive categories are **not** returned by `GET /categories`.
* Products of an inactive category are **hidden from every public endpoint** (`/products`, `/products/featured`, `/products/:id` → 404) even though the products themselves are active. Reactivating the category makes them visible again.
* Admin endpoints always see everything.
* A product can be assigned to an inactive category.

### 4.4 Image handling

One image per category (`imageUrl`). `PUT …/image` (multipart field `image`) uploads a new file and **replaces** the previous one (the old file is deleted from Cloudinary after the database update succeeds). `DELETE …/image` removes it. Full rules: §8.

### 4.5 Deletion restrictions

`DELETE /admin/categories/:id` is a **hard delete** and is refused with `409 CONFLICT` while **any** product (active, inactive or archived) is assigned to the category. To hide a category without deleting it, deactivate it. There is no "move all products" endpoint; reassign each product with `PATCH /admin/products/:id { categoryId }`.

---

## 5. Products and variants

### 5.1 Product data structure

The admin sees **`AdminProduct`**, the storefront sees **`PublicProductListItem`** / **`PublicProductDetail`** (a deliberately reduced view: no stock numbers, no `isActive`, no archive info). Full TypeScript types: §11.

**`AdminProduct` fields**

| Field | Type | Notes |
|---|---|---|
| `id` | UUID | |
| `name` | string | 1–200 |
| `description` | string \| null | ≤ 5000 |
| `category` | `{ id, name }` | the category object (there is **no** top-level `categoryId` in responses; send `categoryId` when writing) |
| `isActive` | boolean | admin on/off switch |
| `archivedAt` | ISO string \| null | non-null = archived (soft-deleted) |
| `showWhenOutOfStock` | boolean | §5.7 |
| `hasVariants` | boolean | fixed at creation |
| `sku` | string \| null | simple products only (`null` when `hasVariants`) |
| `barcode` | string \| null | simple products only |
| `unit` | `PIECE`\|`PACK`\|`BOX`\|`KG`\|`GRAM`\|`LITER` | unit of sale (applies to all variants) |
| `price` | number \| null | current price; `null` when `hasVariants` |
| `oldPrice` | number \| null | previous price; `null` when `hasVariants` or no discount |
| `quantity` | number | stock of a simple product; **always `0` when `hasVariants`** (stock lives on the variants) |
| `isFeatured` | boolean | |
| `featuredOrder` | integer \| null | |
| `displayPrice` | number | derived, §5.7 |
| `isDiscounted` | boolean | derived |
| `inStock` | boolean | derived |
| `images` | `{ id, url, position }[]` | 0–4, ordered by `position` |
| `variants` | `AdminVariant[]` | empty for simple products |
| `createdAt`, `updatedAt` | ISO string | |

### 5.2 Simple products vs products with variants

The mode is chosen **when the product is created** and **cannot be changed** afterwards (to switch, create a new product and archive the old one).

| | Simple product | Product with variants |
|---|---|---|
| Created with | `sku`, `price`, optional `oldPrice`/`barcode`/`quantity` | `variants: [...]` (and none of those fields) |
| `hasVariants` | `false` | `true` |
| Price / old price | on the product | on **each variant** |
| SKU | on the product (barcode too) | on **each variant** (no barcode on variants) |
| Stock | `product.quantity`, adjusted with `productId` | `variant.quantity`, adjusted with `variantId`; parent `quantity` is always `0` |
| `variants` array | `[]` | 1–50 entries; at least one must always remain |
| Editing price/SKU on the product via PATCH | allowed | **rejected** `400` |
| Add/edit/delete variants endpoints | rejected `400 "This product was created without variants"` | allowed |

Examples: Coca-Cola → variants `1 Liter`, `2 Liters`; Rice → `1 KG`, `5 KG`, `10 KG`; Milk (single size) → simple product.

### 5.3 Variant data structure

**`AdminVariant`** (inside `AdminProduct.variants`, ordered by creation time)

| Field | Type | Notes |
|---|---|---|
| `id` | UUID | |
| `name` | string | 1–100, unique within the product (e.g. `"1 Liter"`) |
| `sku` | string | 1–64, unique across all products and variants |
| `price` | number | > 0, max 2 decimals |
| `oldPrice` | number \| null | greater than `price` when set |
| `quantity` | number | stock; changed only via inventory |
| `imageUrl` | string \| null | optional variant image |
| `isActive` | boolean | inactive variants are hidden from the storefront and ignored by the derived fields |
| `createdAt`, `updatedAt` | ISO string | |

**`PublicVariant`** (storefront) — `id`, `name`, `price`, `oldPrice`, `inStock`, `imageUrl` (no SKU, no quantity, no `isActive`), ordered by **price ascending**.

### 5.4 CRUD operations

| Operation | Endpoint |
|---|---|
| Create (simple or with variants) | `POST /admin/products` |
| List / get | `GET /admin/products`, `GET /admin/products/:id` |
| Update | `PATCH /admin/products/:id` |
| "Delete" = archive / restore | `DELETE /admin/products/:id` / `POST /admin/products/:id/restore` |
| Activate / deactivate | `PATCH /admin/products/:id/status` |
| Featured on/off + order | `PATCH /admin/products/:id/featured` |
| Images | `POST /admin/products/:id/images`, `DELETE /admin/products/:id/images/:imageId` |
| Add / update / delete variant | `POST` / `PATCH` / `DELETE /admin/products/:id/variants[/:variantId]` |
| Variant image | `PUT` / `DELETE /admin/products/:id/variants/:variantId/image` |
| Stock | `POST /admin/inventory/adjust` (§6) |

An **archived** product rejects every modification with `409 "Product is archived. Restore it first"` (restore is the only allowed action), is hidden from the storefront and from the default admin list (`?archived=true` lists them).

### 5.5 `price` and `oldPrice` (discounts)

There is **no promotions system**. A discount is simply an `oldPrice` higher than the current `price`.

* Example: `oldPrice: 20`, `price: 15` → show 15 EGP with 20 EGP struck through.
* Rule: when `oldPrice` is provided it must be **strictly greater** than `price` (equal or lower → `400`). Applies to products and, independently, to each variant.
* Remove a discount with `oldPrice: null`.
* Raising the price above an existing `oldPrice` is rejected the same way (the check uses the resulting values) — clear or raise `oldPrice` in the same request.
* `price` is always > 0; there are no free items.
* Public responses expose `price` and `oldPrice`. For a **variant** product the top-level `oldPrice` is **always `null`**; use each variant's own `price`/`oldPrice`, and the top-level `price` is the lowest active variant price ("from X").

### 5.6 SKU, barcode and units

* **SKU:** required for simple products and for every variant. Unique across the whole catalogue (a product SKU cannot equal a variant SKU). Duplicate → `409 "SKU is already in use"`. Comparison is exact (case-sensitive).
* **Barcode:** optional, simple products only, unique among products (duplicate → `409` with the generic message `A record with the same unique value already exists`). Variants have no barcode.
* **Unit** (`unit`, one per product, applies to its variants): `PIECE`, `PACK`, `BOX`, `KG`, `GRAM`, `LITER`. Labels are not provided by the API (map them in the UI).
* **Quantities:** `PIECE`, `PACK`, `BOX` accept **whole numbers only**; `KG`, `GRAM`, `LITER` accept up to **3 decimals** (e.g. `18.25`).

### 5.7 Availability and stock: `displayPrice`, `isDiscounted`, `inStock`, `showWhenOutOfStock`

Three derived fields are stored on the product and **recalculated automatically** (same database transaction) on every create, update, variant change and stock adjustment. They cannot be written directly.

| Field | Simple product | Product with variants |
|---|---|---|
| `displayPrice` | `price` | the **minimum `price` among ACTIVE variants** (`0` if there is no active variant) |
| `isDiscounted` | `oldPrice` is set and `> price` | **any ACTIVE variant** has `oldPrice > price` |
| `inStock` | `quantity > 0` | **any ACTIVE variant** has `quantity > 0` |

Inactive variants are ignored by all three. Stock level is not considered for `displayPrice` or `isDiscounted` (see the quirk below).

**`showWhenOutOfStock`** (boolean, default `true`, set per product) controls storefront visibility of unavailable items:

* `true` → an out-of-stock product (`inStock: false`) is **still listed**, and its out-of-stock variants are still returned, each marked `inStock: false`. The UI should show an "out of stock" state.
* `false` → an out-of-stock product is **hidden** from all public endpoints (the detail endpoint returns `404`); and when the product is visible, its variants with zero stock are **omitted** from `variants`.

The public `available=true` filter uses `inStock`.

> **Quirk (by design, document it in the UI logic):** `price` (= `displayPrice`) and `isDiscounted` are computed from all *active* variants regardless of stock. With `showWhenOutOfStock: false`, the displayed "from" price can therefore belong to a variant that is not in the returned `variants` list, and `isDiscounted` can be `true` because of such a variant.

Inventory only changes through the inventory endpoints (and initial stock at creation); nothing in the storefront changes stock.

### 5.8 Product and variant images

* Product: **0–4 images**, each `{ id, url, position }` (admin) / `{ id, url }` (public detail). Public list items carry only `image` = URL of the first image (or `null`).
* Variant: **one optional image**, `imageUrl`.
* Endpoints, field names, limits, error cases: §8. Images cannot be reordered (they keep upload order; delete and re-upload to change).

### 5.9 Featured products

Admin: `PATCH /admin/products/:id/featured { isFeatured, featuredOrder? }`. Public: `GET /products/featured`. There is **no automatic best-seller logic**; the frontend may label this list "Featured" or "Best sellers" as it wishes. Ordering: `featuredOrder` ascending, products with `null` order last, then name. A featured product that becomes hidden (inactive, archived, category inactive, out of stock with `showWhenOutOfStock: false`) simply stops appearing; archiving also clears the featured flag.

### 5.10 Lifecycle summary

`create` → (`isActive` on/off) → `archive` (hidden, restorable, history kept) → `restore` (inactive, not featured) → activate. Products are never physically deleted by the API.

---

## 6. Inventory

Stock is managed **manually** by the admin. There are no orders, so stock never changes automatically.

### 6.1 Operation: `POST /admin/inventory/adjust`

| `type` | `quantity` means | New quantity |
|---|---|---|
| `ADD` | amount received (> 0) | previous + quantity |
| `REMOVE` | amount removed (> 0) | previous − quantity (**400 if it would go below 0**) |
| `CORRECTION` | the **new absolute quantity** (≥ 0) | quantity (e.g. after a stock count) |

Target: exactly one of `productId` (simple product) or `variantId`. Details, examples and errors: §2.5.1.

### 6.2 What happens, atomically

In **one database transaction**: the stock row is updated, an `InventoryMovement` record is written, and the product's `inStock` is recalculated. The update is conditional on the quantity that was read, so two simultaneous adjustments cannot both apply on stale data (the loser gets `409 "Stock was changed by someone else. Please retry"` — re-read and retry). The database additionally forbids negative stock and malformed movements.

### 6.3 Movement structure (`InventoryMovement`)

| Field | Type | Notes |
|---|---|---|
| `id` | UUID | |
| `type` | `ADD`\|`REMOVE`\|`CORRECTION` | |
| `previousQty` | number | stock before |
| `newQty` | number | stock after |
| `diff` | number | `newQty − previousQty` (negative for removals) |
| `reason` | string | 3–200 chars; initial stock uses `"Initial stock"` |
| `adminId` | UUID | who did it (there is one admin) |
| `createdAt` | ISO string | |
| `product` | `{ id, name }` \| null | set for simple-product movements |
| `variant` | `{ id, name, productId, productName }` \| null | set for variant movements |

Exactly one of `product` / `variant` is non-null (enforced by a database CHECK constraint).

### 6.4 Rules and restrictions

* **Products with variants** cannot be adjusted at product level (`400 "This product has variants. Adjust the stock of a variant instead"`). Their parent `quantity` is always `0`; the variants hold the stock.
* Archived product → `409 "Product is archived"`. Unknown id → `404`.
* **Inactive variants can still be adjusted** (no check).
* Whole-number units reject fractional quantities.
* `ADD`/`REMOVE` with `quantity ≤ 0` → `400`; `CORRECTION` to `0` is allowed.
* Movements are an append-only log: there is **no endpoint to edit or delete movements**.
* Initial stock sent at product/variant creation is logged as an `ADD` movement with reason `Initial stock`.
* History: `GET /admin/inventory/movements` (filters in §2.5.2). There is no endpoint for "current stock of everything"; read `quantity` from `GET /admin/products` and variants. There is no low-stock alert endpoint.

---

## 7. Store settings

A **single record** for the single branch. It always exists logically: if never saved, defaults are returned.

### 7.1 Structure (`StoreSettings`)

Identical in `GET /store` (public) and `GET /admin/store` / the admin write responses:

| Field | Type | Notes |
|---|---|---|
| `name` | string | default `"Supermarket"` until set |
| `address` | string | branch address, free text (default `""`) |
| `phone` | string | default `""`; format §2.6.2 |
| `whatsapp` | string | number for click-to-chat, default `""` |
| `businessHours` | `Partial<Record<"sat"\|"sun"\|"mon"\|"tue"\|"wed"\|"thu"\|"fri", string>>` | default `{}` |
| `facebookUrl` | string \| null | `https://…` |
| `instagramUrl` | string \| null | `https://…` |
| `logoUrl` | string \| null | |
| `coverUrl` | string \| null | |

The provider ids of the logo/cover are never exposed. Because defaults are empty strings, a UI should treat `""` as "not configured".

### 7.2 Operations

| Operation | Endpoint |
|---|---|
| Read (public) | `GET /store` |
| Read (admin) | `GET /admin/store` |
| Update text fields / hours / links | `PUT /admin/store` (partial) |
| Upload / replace logo or cover | `PUT /admin/store/logo`, `PUT /admin/store/cover` (multipart `image`) |
| Remove logo or cover | `DELETE /admin/store/logo`, `DELETE /admin/store/cover` |

### 7.3 Business hours format

`businessHours` is an object keyed by three-letter lowercase day codes **`sat sun mon tue wed thu fri`**. Each value is a **free-text string** (1–60 chars); the backend does **not** parse it. The convention used in the examples is `"HH:MM-HH:MM"` (24-hour clock) or `"closed"`, but any text is accepted. Days may be missing (= not specified). Updating `businessHours` **replaces the entire object**, so send all days you want to keep. **Key order in responses is not guaranteed** (PostgreSQL JSONB sorts keys: in the example response they come back as `fri, mon, sat, sun, thu, tue, wed`), so iterate the days in your own order. 

### 7.4 Phone and WhatsApp

* `phone`: displayed contact number; accepts an optional leading `+`, digits, spaces and hyphens, 7–20 characters (e.g. `+20 2 3335 1234`, `19000`).
* `whatsapp`: optional `+` followed by **8–15 digits only** (no spaces/hyphens), including the country code (e.g. `+201001234567`). It is intended for a `https://wa.me/<digits>` link, which the **frontend** builds (strip the `+`). The backend neither sends WhatsApp messages nor integrates with the WhatsApp Business API.

### 7.5 Social links

`facebookUrl`, `instagramUrl`: valid URLs that start with `https://` (≤ 300 chars), or `null`. Domains are not checked.

### 7.6 Logo and cover

Each is a single Cloudinary URL. Upload replaces the previous file (old file deleted after the database update). Rules and errors: §8.

---

## 8. Image uploads

Images are stored in **Cloudinary** (HTTPS URLs of the form `https://res.cloudinary.com/<cloud>/image/upload/…`). The API returns only the URL; the cloud provider's internal id is never exposed. The backend does **no resizing, cropping or format conversion** — it stores the uploaded file as-is. Upload size/type limits below are enforced by the backend before anything is sent to Cloudinary.

### 8.1 All upload and image-removal endpoints

| Purpose | Method & URL | Multipart field | Files | Success |
|---|---|---|---|---|
| Category image (upload **or replace**) | `PUT /admin/categories/:id/image` | `image` | exactly 1 | `200` `AdminCategory` |
| Category image remove | `DELETE /admin/categories/:id/image` | – | – | `200` `AdminCategory` |
| Product images (add) | `POST /admin/products/:id/images` | `images` (repeat the field per file) | 1–4 per request, **max 4 per product in total** | `201` `AdminProduct` |
| Product image remove | `DELETE /admin/products/:id/images/:imageId` | – | – | `200` `AdminProduct` |
| Variant image (upload **or replace**) | `PUT /admin/products/:id/variants/:variantId/image` | `image` | exactly 1 | `200` `AdminProduct` |
| Variant image remove | `DELETE /admin/products/:id/variants/:variantId/image` | – | – | `200` `AdminProduct` |
| Store logo / cover (upload **or replace**) | `PUT /admin/store/logo` · `PUT /admin/store/cover` | `image` | exactly 1 | `200` `StoreSettings` |
| Store logo / cover remove | `DELETE /admin/store/logo` · `DELETE /admin/store/cover` | – | – | `200` `StoreSettings` |

There are exactly **four** upload endpoints (category, product, variant, store). All require `Authorization: Bearer <JWT>`.

### 8.2 Request format

* `Content-Type: multipart/form-data` — when using `fetch` + `FormData` or axios, **do not set the header manually** (the boundary must be generated by the client).
* **Allowed file types:** `image/jpeg`, `image/png`, `image/webp` only. The declared MIME type **and** the file's real signature (magic bytes) are checked, so a renamed text/PDF file is rejected even with an `image/png` label.
* **Max size:** **4 MB per file** (4 × 1024 × 1024 bytes, below Vercel's 4.5 MB request limit). The whole file is buffered in memory.
* **Max files per request:** 4 (the `images` endpoint); the single-file endpoints accept exactly one file in field `image`.
* A wrong field name, or more files than allowed, gives `400 INVALID_UPLOAD`. No file at all (or a JSON body) gives `400 BAD_REQUEST "No image file provided"`.

```bash
# single image (category)
curl -X PUT {BASE}/api/v1/admin/categories/<id>/image \
  -H "Authorization: Bearer $TOKEN" \
  -F "image=@./drinks.png"

# several product images in one request (repeat the field)
curl -X POST {BASE}/api/v1/admin/products/<id>/images \
  -H "Authorization: Bearer $TOKEN" \
  -F "images=@./front.jpg" -F "images=@./back.jpg"
```

```js
// browser
const form = new FormData();
files.forEach(f => form.append('images', f));          // product images
// form.append('image', file);                         // category / variant / store
await fetch(`${BASE}/api/v1/admin/products/${id}/images`, {
  method: 'POST',
  headers: { Authorization: `Bearer ${token}` },       // no Content-Type here
  body: form,
});
```

### 8.3 Behaviour

* **Replace** (`PUT` endpoints): the new file is uploaded first, the database is updated, and only then is the old file deleted from Cloudinary. If the database step fails, the newly uploaded file is deleted, so no inconsistent record or orphan is left. Old-file deletion failures are logged but do not fail the request.
* **Product images (`POST`)**: all files of the request are uploaded; if one upload fails, the others uploaded in that request are removed and nothing is saved. The 4-image limit is checked before uploading (so over-limit requests upload nothing) and again inside the database transaction. New images get increasing `position` values after the existing ones. There is no endpoint to reorder.
* **Remove** (`DELETE`): the database row/URL is removed, then the Cloudinary file is deleted (best effort).
* Removing an image that is not there is not an error for the `…/image` DELETEs; `DELETE …/images/:imageId` returns `404 "Image not found"` for an unknown id.
* Archived product → image changes return `409 "Product is archived. Restore it first"`.
* Deleting a category/variant also deletes its image from Cloudinary.

Upload response examples (the response is always the updated parent object):

Category image uploaded:

```json
{
  "success": true,
  "data": {
    "id": "e273ecca-1ccd-4cae-a858-bc2bb9cbbdf1",
    "name": "Drinks",
    "description": "Beverages",
    "imageUrl": "https://res.cloudinary.com/demo/image/upload/v170000001/supermarket/categories/img1.png",
    "isActive": true,
    "displayOrder": 3,
    "createdAt": "2026-12-11T08:28:48.940Z",
    "updatedAt": "2026-12-11T08:28:49.075Z",
    "productCount": 0
  }
}
```

Product images added (`data.images` shown; `data` is the full `AdminProduct`):

```json
[
  {
    "id": "b36249b2-78f7-4269-8dc8-4e7c06235744",
    "url": "https://res.cloudinary.com/demo/image/upload/v170000003/supermarket/products/img3.png",
    "position": 0
  },
  {
    "id": "5450c92d-43ef-48c1-b2ab-404905009944",
    "url": "https://res.cloudinary.com/demo/image/upload/v170000004/supermarket/products/img4.png",
    "position": 1
  }
]
```

Store logo uploaded:

```json
{
  "success": true,
  "data": {
    "name": "Al Amal Supermarket",
    "address": "12 El Tahrir St, Dokki, Giza",
    "phone": "+20 2 3335 1234",
    "whatsapp": "+201001234567",
    "businessHours": {
      "fri": "14:00-23:00",
      "mon": "09:00-23:00",
      "sat": "09:00-23:00",
      "sun": "09:00-23:00",
      "thu": "09:00-23:00",
      "tue": "09:00-23:00",
      "wed": "09:00-23:00"
    },
    "facebookUrl": "https://facebook.com/alamal.market",
    "instagramUrl": "https://instagram.com/alamal.market",
    "logoUrl": "https://res.cloudinary.com/demo/image/upload/v170000007/supermarket/store/img7.png",
    "coverUrl": null
  }
}
```

Image removed (store logo):

```json
{
  "success": true,
  "data": {
    "name": "Al Amal Supermarket",
    "address": "12 El Tahrir St, Dokki, Giza",
    "phone": "+20 2 3335 1234",
    "whatsapp": "+201001234567",
    "businessHours": {
      "fri": "14:00-23:00",
      "mon": "09:00-23:00",
      "sat": "09:00-23:00",
      "sun": "09:00-23:00",
      "thu": "09:00-23:00",
      "tue": "09:00-23:00",
      "wed": "09:00-23:00"
    },
    "facebookUrl": "https://facebook.com/alamal.market",
    "instagramUrl": "https://instagram.com/alamal.market",
    "logoUrl": null,
    "coverUrl": "https://res.cloudinary.com/demo/image/upload/v170000008/supermarket/store/img8.png"
  }
}
```

### 8.4 Upload-related errors

| Status | `code` | `message` | When |
|---|---|---|---|
| 400 | `INVALID_FILE_TYPE` | `Only JPEG, PNG or WebP images are allowed` | declared MIME type not allowed |
| 400 | `INVALID_FILE_TYPE` | `File content is not a valid image` | MIME type OK but the content is not a JPEG/PNG/WebP |
| 400 | `INVALID_UPLOAD` | `Invalid file upload (max 4 images, field name must match)` | wrong field name, too many files in the request, or several files on a single-file endpoint |
| 400 | `BAD_REQUEST` | `No image file provided` | multipart request without a file, or non-multipart request |
| 400 | `BAD_REQUEST` | `A product can have at most 4 images (it has N)` | product images limit would be exceeded (nothing uploaded) |
| 413 | `PAYLOAD_TOO_LARGE` | `Image is too large (max 4 MB)` | a file larger than 4 MB |
| 404 | `NOT_FOUND` | `Category not found` / `Product not found` / `Variant not found` / `Image not found` | target does not exist (checked before uploading) |
| 409 | `CONFLICT` | `Product is archived. Restore it first` | archived product |
| 502 | `IMAGE_UPLOAD_FAILED` | `Image upload failed` | Cloudinary rejected/failed the upload; nothing was saved |

```json
{
  "success": false,
  "error": {
    "code": "INVALID_UPLOAD",
    "message": "Invalid file upload (max 4 images, field name must match)"
  }
}
```

```json
{
  "success": false,
  "error": {
    "code": "INVALID_FILE_TYPE",
    "message": "File content is not a valid image"
  }
}
```

```json
{
  "success": false,
  "error": {
    "code": "INVALID_FILE_TYPE",
    "message": "Only JPEG, PNG or WebP images are allowed"
  }
}
```

```json
{
  "success": false,
  "error": {
    "code": "PAYLOAD_TOO_LARGE",
    "message": "Image is too large (max 4 MB)"
  }
}
```

---

## 9. Public storefront APIs

Five endpoints are used by the customer site: `GET /categories`, `GET /products`, `GET /products/featured`, `GET /products/:id` and `GET /store` (plus the `GET /health` liveness check). They need no authentication and never expose admin data (no quantities, SKU of variants, `isActive`, archive state, provider ids).

### 9.1 What the storefront can see (visibility rule)

A product appears in **any** public endpoint only if **all** of these hold:

1. `isActive` is true;
2. it is **not archived**;
3. its **category is active**;
4. it is in stock **or** its `showWhenOutOfStock` is true (§5.7);
5. if it has variants, **at least one variant is active**.

Otherwise `GET /products/:id` returns `404` and it is absent from lists. A variant is returned only if it is active and (it is in stock or the product's `showWhenOutOfStock` is true).

### 9.2 Categories

`GET /categories` → `PublicCategory[]`: `id`, `name`, `description`, `imageUrl`; active only; ordered by `displayOrder` then `name`; no pagination, no product counts. A category with no visible products is still listed.

### 9.3 Products (list)

`GET /products` returns `PublicProductListItem[]` + `meta`:

| Field | Meaning |
|---|---|
| `id`, `name`, `unit` | basics (`unit` is the enum, e.g. `LITER`) |
| `hasVariants` | whether prices/stock are per variant |
| `price` | current price; for variant products the **lowest active variant price** |
| `oldPrice` | previous price for simple products (`null` if none); **always `null` for variant products** |
| `isDiscounted` | product (or any active variant) has a valid discount (§5.7) |
| `inStock` | product (or any active variant) has stock |
| `category` | `{ id, name }` |
| `image` | URL of the first image or `null` |
| `variants` | `PublicVariant[]` (empty for simple products), cheapest first |

The list does **not** include `description`, `sku`, `barcode` or the full image list — fetch those from the detail endpoint.

### 9.4 Product details

`GET /products/:id` → `PublicProductDetail` = list fields + `description`, `sku`, `barcode`, `images: { id, url }[]` (ordered by position, up to 4). `404` when not visible.

### 9.5 Featured products

`GET /products/featured?limit=` → `PublicProductListItem[]` (no `meta`). Order: admin-defined `featuredOrder` ascending, unordered last, then name. Default 12, max 50.

### 9.6 Search

`GET /products?search=<text>`: case-insensitive **substring** match on the product **name** (trimmed, 1–100 chars). Backed by a trigram index. Notes:

* Matches the product name only — not variant names, description, SKU or barcode.
* Case-insensitivity applies to Latin letters. Arabic text is matched as stored: **no normalisation** of diacritics, alef forms (أ/إ/ا) or ta marbuta; the exact characters must appear.
* Wildcard characters typed by the user (`%`, `_`) are treated as plain text.
* No relevance ranking: results follow the normal sort (name, or price).
* Combine freely with all other filters.

### 9.7 Filters

| Query | Behaviour |
|---|---|
| `categoryId=<uuid>` | one category (an unknown/inactive category simply yields an empty list) |
| `available=true` | only `inStock` products (`available=false` = no filter) |
| `discounted=true` | only `isDiscounted` products (`discounted=false` = no filter) |

All filters combine with AND.

### 9.8 Sorting

`sort=price_asc` / `price_desc` sorts by the displayed price (`price`). For variant products this is the lowest active variant price. Default (no `sort`): alphabetical by name. There is no other sort option (no newest, no popularity, no discount-percentage sort).

### 9.9 Pagination

`page` (≥ 1, default 1) and `limit` (1–100, default 20). `meta` = `{ page, limit, total, totalPages }`, where `total` is the number of matching products and `totalPages = max(1, ceil(total/limit))`. A page past the end returns an empty `data` array with the same `meta`. Only `GET /products` is paginated (plus admin lists). Categories and featured products are not.

### 9.10 Store information

`GET /store` → `StoreSettings` (§7): name, address, phone, WhatsApp number, business hours, social links, logo and cover URLs. There is exactly one branch. Defaults (empty strings, `{}`/`null`) are returned until the admin configures it.

### 9.11 Caching

The API sets **no `Cache-Control` headers**. Public data changes when the admin edits it; clients decide their own caching.

---

## 10. Response and error formats

### 10.1 Success

```ts
// single object or array
{ "success": true, "data": <T> }

// paginated lists (GET /products, GET /admin/products, GET /admin/inventory/movements)
{ "success": true, "data": <T[]>, "meta": { "page": 1, "limit": 20, "total": 57, "totalPages": 3 } }
```

Status codes: `200` for reads/updates/deletes returning data, `201` for creations (`POST /admin/categories`, `POST /admin/products`, `POST …/variants`, `POST …/images`, `POST /admin/inventory/adjust`), **`204` with no body** for `DELETE /admin/categories/:id`. Actions that have nothing to return (OTP requests, forgot/reset password) return `200` with `data: { "message": "…" }`.

### 10.2 Errors — structure

```ts
{
  "success": false,
  "error": {
    "code": string,        // stable machine-readable code (catalog below)
    "message": string,     // human-readable English text, safe to show to the admin
    "details"?: ValidationIssue[]   // only for code VALIDATION_ERROR
  }
}
```

`message` texts are meant for developers/admins; show your own localized text to customers. Use `code` (and the HTTP status) for logic.

### 10.3 Validation errors (`400 VALIDATION_ERROR`)

`message` is always `"Validation failed"`. `details` is an array with **one entry per violation**; `path` is the location prefixed by the part of the request (`body.`, `query.`, `params.`) — nested fields use dots and array indices (`body.variants.0.price`):

```json
{
  "success": false,
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Validation failed",
    "details": [
      {
        "path": "body.price",
        "message": "Not allowed on a product with variants; set it on the variants"
      }
    ]
  }
}
```

```json
{
  "success": false,
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Validation failed",
    "details": [
      {
        "path": "params.id",
        "message": "Invalid UUID"
      }
    ]
  }
}
```

Message wording comes from the validator (e.g. `Invalid UUID`, `Too small: expected number to be >0`, `Invalid input: expected number, received string`, `At most 2 decimal places`, `Too big: expected string to have <=100 characters`, custom ones like `oldPrice must be greater than price`). Treat `path` as the reliable part for mapping errors to form fields. Several violations may be returned at once.

An object-level rule failure (e.g. empty update body) has `path: "body"`:

```json
{
  "success": false,
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Validation failed",
    "details": [
      {
        "path": "body",
        "message": "At least one field is required"
      }
    ]
  }
}
```

Notes:
* Money fields must be JSON **numbers** (`"price": "10"` is rejected).
* Unknown properties are ignored, not errors.
* An invalid date in `from`/`to` of the movements endpoint returns `400` with `path: "query.from"` (the message text is not user-friendly: `Invalid input: expected date, received Date`).

### 10.4 Status code catalog

| Status | `code` values | Meaning / when |
|---|---|---|
| **400** | `VALIDATION_ERROR` | request failed Zod validation (details included) |
| | `BAD_REQUEST` | business-rule violation or malformed request: `Invalid request` (broken JSON), `Category does not exist`, `oldPrice must be greater than price`, `Not enough stock. Available: N`, `Quantity must be a whole number for unit X`, product/variant mode mismatches, `No image file provided`, image-count limit, `New email is the same as the current email`, last-variant deletion |
| | `OTP_INVALID` | wrong / expired / used / superseded / unknown-account OTP |
| | `OTP_ATTEMPTS_EXCEEDED` | more than 5 attempts (parallel guessing) |
| | `INVALID_FILE_TYPE`, `INVALID_UPLOAD` | upload problems (§8.4) |
| **401** | `UNAUTHORIZED` | missing/invalid/expired/revoked token (`Authentication required` · `Invalid or expired token`) |
| | `INVALID_CREDENTIALS` | wrong login (`Invalid email or password`) |
| **403** | – | **never returned** (single admin, no permission levels) |
| **404** | `NOT_FOUND` | unknown/hidden resource or unknown route: `Category not found`, `Product not found`, `Variant not found`, `Image not found`, `Route GET /x not found` |
| **409** | `CONFLICT` | duplicate unique value (`A record with the same unique value already exists`: category name, barcode, variant name per product), `SKU is already in use`, `Email is already in use`, `Category still has products. …`, `Product is archived` / `Product is archived. Restore it first`, `This variant has stock history and cannot be deleted. …`, `Stock was changed by someone else. Please retry` |
| **413** | `PAYLOAD_TOO_LARGE` | JSON body > 100 kB (`Request body too large`) or image > 4 MB (`Image is too large (max 4 MB)`) |
| **429** | `RATE_LIMITED` | `Too many requests, please try again later` (headers: `Retry-After`, `RateLimit-*`) |
| | `OTP_COOLDOWN` | `Please wait N seconds before requesting another code` |
| **500** | `INTERNAL_ERROR` | unexpected failure; message is always `Internal server error` |
| **502** | `MAIL_FAILED` | `Could not send the verification email` (OTP e-mail could not be sent) |
| | `IMAGE_UPLOAD_FAILED` | `Image upload failed` (Cloudinary failure) |

### 10.5 Examples

`401` (no token):

```json
{
  "success": false,
  "error": {
    "code": "UNAUTHORIZED",
    "message": "Authentication required"
  }
}
```

`404` (unknown route):

```json
{
  "success": false,
  "error": {
    "code": "NOT_FOUND",
    "message": "Route GET /api/v1/does-not-exist not found"
  }
}
```

`404` (unknown resource):

```json
{
  "success": false,
  "error": {
    "code": "NOT_FOUND",
    "message": "Category not found"
  }
}
```

`409`:

```json
{
  "success": false,
  "error": {
    "code": "CONFLICT",
    "message": "Category still has products. Move or archive them, or deactivate the category instead"
  }
}
```

`409` (duplicate SKU):

```json
{
  "success": false,
  "error": {
    "code": "CONFLICT",
    "message": "SKU is already in use"
  }
}
```

`400` (broken JSON):

```json
{
  "success": false,
  "error": {
    "code": "BAD_REQUEST",
    "message": "Invalid request"
  }
}
```

`413` (JSON body over 100 kB):

```json
{
  "success": false,
  "error": {
    "code": "PAYLOAD_TOO_LARGE",
    "message": "Request body too large"
  }
}
```

`429` (login limiter) — see also §3.9:

```json
{
  "success": false,
  "error": {
    "code": "RATE_LIMITED",
    "message": "Too many requests, please try again later"
  }
}
```

`429` (OTP cooldown):

```json
{
  "success": false,
  "error": {
    "code": "OTP_COOLDOWN",
    "message": "Please wait 60 seconds before requesting another code"
  }
}
```

`500` (format from the error handler; not triggered during documentation capture):

```json
{ "success": false, "error": { "code": "INTERNAL_ERROR", "message": "Internal server error" } }
```

When the server runs with `NODE_ENV=development` an extra `error.stack` string is included in `500` responses; in production and test it is never included, and internal details are never exposed.

### 10.6 Endpoint-specific differences (summary)

| Endpoint | Difference |
|---|---|
| `DELETE /admin/categories/:id` | `204`, empty body |
| `GET /health` | `{"status":"ok"}`, no envelope |
| `POST /admin/auth/forgot-password` | same `200` response for any e-mail; delivery/cooldown errors are hidden |
| `POST /admin/auth/login` | `401 INVALID_CREDENTIALS` identical for unknown e-mail and wrong password |
| `POST /admin/auth/reset-password` | unknown e-mail → `OTP_INVALID` (never "not found") |
| `POST /admin/auth/change-*/confirm` | response includes a **new token** |
| `GET /products/featured` | list **without** `meta` |
| `GET /products/:id` | `404` also for hidden-but-existing products |
| `GET /admin/categories`, `GET /categories` | lists **without** `meta` (not paginated) |
| `POST /admin/inventory/adjust` | returns the movement, **not** the product |
| `PUT /admin/store` | `PUT` with partial-update semantics |

---

## 11. TypeScript data models

These types describe the **JSON that actually travels over the wire** (not Prisma models). They were compiled against real captured responses to confirm that field names, nullability and value types match.

### 11.1 How the API serialises values

| Concept | In JSON | Notes |
|---|---|---|
| IDs | string (UUID) | |
| Dates | string, ISO-8601 UTC with ms (`"2026-12-11T08:28:49.232Z"`) | `createdAt`, `updatedAt`, `archivedAt` |
| `null` | explicit `null` for nullable fields | nullable fields are **always present** (never omitted) in responses |
| Enums | uppercase strings (`"PIECE"`, `"ADD"`) | `businessHours` day keys are lowercase |
| Booleans | `true` / `false` | |

### 11.2 Decimal values (money and quantities)

The database stores money as `DECIMAL(10,2)` and quantities as `DECIMAL(10,3)`, but **the API never returns raw Prisma/Decimal objects**: every value is converted to a plain **JSON number** before sending (so `price` is `15`, `32.5`, `18.25` — **not** `"15.00"`).

* Money: at most 2 decimals; quantities: at most 3. Integer values appear without decimals (`15`, not `15.00`). Format with `Intl.NumberFormat('ar-EG' | 'en-EG', { style: 'currency', currency: 'EGP' })` or similar on the client.
* Numbers are well within double-precision accuracy (max 99,999,999.99 for money, 9,999,999.999 for quantities).
* Requests must also send **numbers** (not strings) for `price`, `oldPrice`, `quantity`; `"10"` is rejected with `400`.
* No endpoint returns a raw Prisma model. The only objects whose shape equals a database row are small ones (e.g. category fields), and they too contain only plain values.

### 11.3 Types

<!-- TYPES-START -->
```ts
/* ===== Primitives ===== */
export type Uuid = string;
export type IsoDateTime = string; // e.g. "2026-12-11T08:28:49.232Z"

export type ProductUnit = 'PIECE' | 'PACK' | 'BOX' | 'KG' | 'GRAM' | 'LITER';
export type MovementType = 'ADD' | 'REMOVE' | 'CORRECTION';
export type BusinessDay = 'sat' | 'sun' | 'mon' | 'tue' | 'wed' | 'thu' | 'fri';
export type BusinessHours = Partial<Record<BusinessDay, string>>; // free text, e.g. "09:00-23:00" | "closed"

/* ===== Envelopes ===== */
export interface PaginationMeta {
  page: number;
  limit: number;
  total: number;
  totalPages: number; // >= 1
}
export interface ApiSuccess<T> { success: true; data: T }
export interface ApiPaginated<T> { success: true; data: T[]; meta: PaginationMeta }

export type ErrorCode =
  | 'VALIDATION_ERROR' | 'BAD_REQUEST' | 'UNAUTHORIZED' | 'INVALID_CREDENTIALS'
  | 'NOT_FOUND' | 'CONFLICT' | 'PAYLOAD_TOO_LARGE' | 'RATE_LIMITED'
  | 'OTP_INVALID' | 'OTP_ATTEMPTS_EXCEEDED' | 'OTP_COOLDOWN'
  | 'INVALID_FILE_TYPE' | 'INVALID_UPLOAD' | 'IMAGE_UPLOAD_FAILED' | 'MAIL_FAILED'
  | 'INTERNAL_ERROR';       // 'FORBIDDEN' exists in the code but is never returned

export interface ValidationIssue {
  path: string;     // e.g. "body.price", "query.limit", "params.id", "body.variants.0.sku"
  message: string;
}
export interface ApiError {
  success: false;
  error: {
    code: ErrorCode;
    message: string;
    details?: ValidationIssue[]; // only when code === 'VALIDATION_ERROR'
    stack?: string;              // only when the server runs with NODE_ENV=development (500s)
  };
}
export type ApiResponse<T> = ApiSuccess<T> | ApiError;

/* ===== Auth ===== */
export interface AdminIdentity { id: Uuid; email: string }
export interface AuthResult { token: string; admin: AdminIdentity }   // login, change-password/confirm, change-email/confirm
export interface MessageResult { message: string }                    // OTP requests, forgot/reset password

/* ===== Categories ===== */
export interface PublicCategory {
  id: Uuid;
  name: string;
  description: string | null;
  imageUrl: string | null;
}
export interface AdminCategory extends PublicCategory {
  isActive: boolean;
  displayOrder: number;
  productCount: number; // all products of the category, any state
  createdAt: IsoDateTime;
  updatedAt: IsoDateTime;
}

/* ===== Products: public (storefront) ===== */
export interface PublicVariant {
  id: Uuid;
  name: string;
  price: number;
  oldPrice: number | null;
  inStock: boolean;
  imageUrl: string | null;
}
export interface PublicProductListItem {
  id: Uuid;
  name: string;
  unit: ProductUnit;
  hasVariants: boolean;
  price: number;             // lowest active variant price when hasVariants
  oldPrice: number | null;   // always null when hasVariants
  isDiscounted: boolean;
  inStock: boolean;
  category: { id: Uuid; name: string };
  image: string | null;      // first image URL
  variants: PublicVariant[]; // [] for simple products; cheapest first
}
export interface PublicProductDetail extends PublicProductListItem {
  description: string | null;
  sku: string | null;        // null when hasVariants
  barcode: string | null;
  images: { id: Uuid; url: string }[]; // 0..4, ordered
}

/* ===== Products: admin ===== */
export interface AdminVariant {
  id: Uuid;
  name: string;
  sku: string;
  price: number;
  oldPrice: number | null;
  quantity: number;
  imageUrl: string | null;
  isActive: boolean;
  createdAt: IsoDateTime;
  updatedAt: IsoDateTime;
}
export interface AdminProduct {
  id: Uuid;
  name: string;
  description: string | null;
  category: { id: Uuid; name: string };
  isActive: boolean;
  archivedAt: IsoDateTime | null;
  showWhenOutOfStock: boolean;
  hasVariants: boolean;
  sku: string | null;        // null when hasVariants
  barcode: string | null;    // null when hasVariants
  unit: ProductUnit;
  price: number | null;      // null when hasVariants
  oldPrice: number | null;   // null when hasVariants or no discount
  quantity: number;          // 0 when hasVariants (stock is on the variants)
  isFeatured: boolean;
  featuredOrder: number | null;
  displayPrice: number;      // derived
  isDiscounted: boolean;     // derived
  inStock: boolean;          // derived
  images: { id: Uuid; url: string; position: number }[];
  variants: AdminVariant[];  // [] for simple products
  createdAt: IsoDateTime;
  updatedAt: IsoDateTime;
}

/* ===== Inventory ===== */
export interface InventoryMovement {
  id: Uuid;
  type: MovementType;
  previousQty: number;
  newQty: number;
  diff: number;              // newQty - previousQty
  reason: string;
  adminId: Uuid;
  createdAt: IsoDateTime;
  product: { id: Uuid; name: string } | null;                                  // simple-product movement
  variant: { id: Uuid; name: string; productId: Uuid; productName: string } | null; // variant movement
}

/* ===== Store ===== */
export interface StoreSettings {
  name: string;
  address: string;
  phone: string;
  whatsapp: string;
  businessHours: BusinessHours;
  facebookUrl: string | null;
  instagramUrl: string | null;
  logoUrl: string | null;
  coverUrl: string | null;
}

/* ===== Request bodies ===== */
export interface LoginRequest { email: string; password: string }
export interface ForgotPasswordRequest { email: string }
export interface ResetPasswordRequest { email: string; otp: string; newPassword: string }
export interface ConfirmChangePasswordRequest { otp: string; newPassword: string }
export interface RequestChangeEmailRequest { newEmail: string }
export interface ConfirmChangeEmailRequest { otp: string }

export interface CreateCategoryRequest {
  name: string;
  description?: string | null;
  displayOrder?: number;   // default 0
  isActive?: boolean;      // default true
}
export type UpdateCategoryRequest = Partial<CreateCategoryRequest>; // at least one field
export interface StatusRequest { isActive: boolean }

export interface CreateVariantRequest {
  name: string;
  sku: string;
  price: number;
  oldPrice?: number | null;
  quantity?: number;       // initial stock, default 0
  isActive?: boolean;      // default true
}
interface CreateProductBase {
  name: string;
  description?: string | null;
  categoryId: Uuid;
  unit?: ProductUnit;               // default 'PIECE'
  isActive?: boolean;               // default true
  showWhenOutOfStock?: boolean;     // default true
}
export interface CreateSimpleProductRequest extends CreateProductBase {
  sku: string;
  barcode?: string;
  price: number;
  oldPrice?: number | null;
  quantity?: number;                // initial stock
}
export interface CreateVariantProductRequest extends CreateProductBase {
  variants: CreateVariantRequest[]; // 1..50
  // sku, barcode, price, oldPrice, quantity must NOT be sent
}
export type CreateProductRequest = CreateSimpleProductRequest | CreateVariantProductRequest;

export interface UpdateProductRequest {   // at least one field; price/oldPrice/sku/barcode rejected when hasVariants
  name?: string;
  description?: string | null;
  categoryId?: Uuid;
  unit?: ProductUnit;
  isActive?: boolean;
  showWhenOutOfStock?: boolean;
  sku?: string;
  barcode?: string | null;
  price?: number;
  oldPrice?: number | null;
}
export interface UpdateVariantRequest {   // at least one field
  name?: string;
  sku?: string;
  price?: number;
  oldPrice?: number | null;
  isActive?: boolean;
}
export interface FeaturedRequest { isFeatured: boolean; featuredOrder?: number | null }

export type AdjustStockRequest = {
  type: MovementType;
  quantity: number;   // ADD/REMOVE: amount (>0); CORRECTION: new total (>=0)
  reason: string;     // 3..200 chars
} & ({ productId: Uuid; variantId?: never } | { variantId: Uuid; productId?: never });

export interface UpdateStoreRequest {      // at least one field
  name?: string;
  address?: string;
  phone?: string;
  whatsapp?: string;
  businessHours?: BusinessHours;           // replaces the whole object
  facebookUrl?: string | null;
  instagramUrl?: string | null;
}

/* ===== Query parameters (all values are sent as strings in the URL) ===== */
export interface PublicProductsQuery {
  search?: string;
  categoryId?: Uuid;
  available?: 'true' | 'false';
  discounted?: 'true' | 'false';
  sort?: 'price_asc' | 'price_desc';
  page?: number;   // default 1
  limit?: number;  // default 20, max 100
}
export interface AdminProductsQuery {
  search?: string;
  categoryId?: Uuid;
  isActive?: 'true' | 'false';
  archived?: 'true' | 'false'; // default 'false'
  page?: number;
  limit?: number;
}
export interface MovementsQuery {
  productId?: Uuid;
  variantId?: Uuid;
  type?: MovementType;
  from?: string; // ISO date or date-time
  to?: string;
  page?: number;
  limit?: number;
}

/* ===== Endpoint → response type map ===== */
// GET  /categories                         ApiSuccess<PublicCategory[]>
// GET  /products                           ApiPaginated<PublicProductListItem>
// GET  /products/featured                  ApiSuccess<PublicProductListItem[]>
// GET  /products/:id                       ApiSuccess<PublicProductDetail>
// GET  /store                              ApiSuccess<StoreSettings>
// POST /admin/auth/login                   ApiSuccess<AuthResult>
// GET  /admin/auth/me                      ApiSuccess<AdminIdentity>
// POST /admin/auth/forgot-password | reset-password | change-password/request | change-email/request   ApiSuccess<MessageResult>
// POST /admin/auth/change-password/confirm | change-email/confirm     ApiSuccess<AuthResult>
// GET  /admin/categories                   ApiSuccess<AdminCategory[]>
// POST|GET|PATCH /admin/categories[/:id[/status]], PUT|DELETE /admin/categories/:id/image    ApiSuccess<AdminCategory>
// DELETE /admin/categories/:id             204 (no body)
// GET  /admin/products                     ApiPaginated<AdminProduct>
// every other /admin/products/** endpoint ApiSuccess<AdminProduct>
// POST /admin/inventory/adjust             ApiSuccess<InventoryMovement>
// GET  /admin/inventory/movements          ApiPaginated<InventoryMovement>
// GET|PUT /admin/store, PUT|DELETE /admin/store/:kind     ApiSuccess<StoreSettings>
```
<!-- TYPES-END -->

---

## 12. Practical API examples

All examples use `{BASE}` = `http://localhost:3000` and a shell variable `TOKEN` holding the JWT. Responses are real captures. IDs in later examples refer to the objects created in earlier ones.

### 12.1 Login and first authenticated call

```bash
curl -s {BASE}/api/v1/admin/auth/login \
  -H 'Content-Type: application/json' \
  -d '{"email":"admin@example.com","password":"ChangeMe-Strong-Pass-123"}'
```

```json
{
  "success": true,
  "data": {
    "token": "<JWT>",
    "admin": {
      "id": "2500358c-3d1f-4275-bdcf-4f6c225fa7c7",
      "email": "admin@example.com"
    }
  }
}
```

```bash
curl -s {BASE}/api/v1/admin/auth/me -H "Authorization: Bearer $TOKEN"
```

```json
{
  "success": true,
  "data": {
    "id": "2500358c-3d1f-4275-bdcf-4f6c225fa7c7",
    "email": "admin@example.com"
  }
}
```

### 12.2 Change password with e-mail OTP

```bash
# 1) e-mail a code to the current admin address
curl -s -X POST {BASE}/api/v1/admin/auth/change-password/request -H "Authorization: Bearer $TOKEN"
# 2) confirm with the code from the e-mail; response contains the NEW token
curl -s -X POST {BASE}/api/v1/admin/auth/change-password/confirm \
  -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d '{"otp":"482913","newPassword":"Another-Strong-Pass-9"}'
```

Step 1 response:

```json
{
  "success": true,
  "data": {
    "message": "A verification code has been sent to your email"
  }
}
```

Step 2 response (store `data.token`, discard the old one):

```json
{
  "success": true,
  "data": {
    "token": "<JWT>",
    "admin": {
      "id": "2500358c-3d1f-4275-bdcf-4f6c225fa7c7",
      "email": "admin@example.com"
    }
  }
}
```

Change e-mail is the same pattern: `change-email/request {"newEmail": …}` (code goes to the new address), then `change-email/confirm {"otp": …}`:

```json
{
  "success": true,
  "data": {
    "token": "<JWT>",
    "admin": {
      "id": "2500358c-3d1f-4275-bdcf-4f6c225fa7c7",
      "email": "owner@example.com"
    }
  }
}
```

Forgot password (not logged in): `forgot-password {"email"}` → `reset-password {"email","otp","newPassword"}` → `login`.

### 12.3 Categories

```bash
curl -s -X POST {BASE}/api/v1/admin/categories -H "Authorization: Bearer $TOKEN" \
  -H 'Content-Type: application/json' \
  -d '{"name":"Drinks","description":"Soft drinks, juices and water","displayOrder":1}'
```

```json
{
  "success": true,
  "data": {
    "id": "e273ecca-1ccd-4cae-a858-bc2bb9cbbdf1",
    "name": "Drinks",
    "description": "Soft drinks, juices and water",
    "imageUrl": null,
    "isActive": true,
    "displayOrder": 1,
    "createdAt": "2026-12-11T08:28:48.940Z",
    "updatedAt": "2026-12-11T08:28:48.940Z",
    "productCount": 0
  }
}
```

Upload its image and list all categories (admin view):

```bash
curl -s -X PUT {BASE}/api/v1/admin/categories/<categoryId>/image -H "Authorization: Bearer $TOKEN" -F "image=@./drinks.png"
curl -s {BASE}/api/v1/admin/categories -H "Authorization: Bearer $TOKEN"
```

```json
{
  "success": true,
  "data": [
    {
      "id": "adcd0d0a-c0fa-47db-92d5-6bdbe8c4b2c8",
      "name": "Seasonal",
      "description": null,
      "imageUrl": null,
      "isActive": false,
      "displayOrder": 0,
      "createdAt": "2026-12-11T08:28:49.030Z",
      "updatedAt": "2026-12-11T08:28:49.030Z",
      "productCount": 0
    },
    {
      "id": "e273ecca-1ccd-4cae-a858-bc2bb9cbbdf1",
      "name": "Drinks",
      "description": "Soft drinks, juices and water",
      "imageUrl": null,
      "isActive": true,
      "displayOrder": 1,
      "createdAt": "2026-12-11T08:28:48.940Z",
      "updatedAt": "2026-12-11T08:28:48.940Z",
      "productCount": 0
    },
    {
      "id": "a6634c1b-c8f5-4b25-9619-b13f7fef27c9",
      "name": "Grocery",
      "description": null,
      "imageUrl": null,
      "isActive": true,
      "displayOrder": 2,
      "createdAt": "2026-12-11T08:28:49.020Z",
      "updatedAt": "2026-12-11T08:28:49.020Z",
      "productCount": 0
    }
  ]
}
```

### 12.4 Simple product (with images)

```bash
curl -s -X POST {BASE}/api/v1/admin/products -H "Authorization: Bearer $TOKEN" \
  -H 'Content-Type: application/json' -d '{
    "name":"Fresh Milk 1L","description":"Full-fat pasteurized milk",
    "categoryId":"<groceryCategoryId>","unit":"PIECE",
    "sku":"MILK-1L","barcode":"6221234567890","price":42,"oldPrice":48,"quantity":30 }'
```

```json
{
  "success": true,
  "data": {
    "id": "62e514eb-fab3-476d-b7eb-bc6dbb191acc",
    "name": "Fresh Milk 1L",
    "description": "Full-fat pasteurized milk",
    "category": {
      "id": "a6634c1b-c8f5-4b25-9619-b13f7fef27c9",
      "name": "Grocery"
    },
    "isActive": true,
    "archivedAt": null,
    "showWhenOutOfStock": true,
    "hasVariants": false,
    "sku": "MILK-1L",
    "barcode": "6221234567890",
    "unit": "PIECE",
    "price": 42,
    "oldPrice": 48,
    "quantity": 30,
    "isFeatured": false,
    "featuredOrder": null,
    "displayPrice": 42,
    "isDiscounted": true,
    "inStock": true,
    "createdAt": "2026-12-11T08:28:49.232Z",
    "updatedAt": "2026-12-11T08:28:49.242Z",
    "images": [],
    "variants": []
  }
}
```

Add a photo (`images` field; repeat it for up to 4):

```bash
curl -s -X POST {BASE}/api/v1/admin/products/<productId>/images -H "Authorization: Bearer $TOKEN" -F "images=@./milk.jpg"
```

```json
{
  "success": true,
  "data": {
    "id": "62e514eb-fab3-476d-b7eb-bc6dbb191acc",
    "name": "Fresh Milk 1L",
    "description": "Full-fat milk",
    "category": {
      "id": "a6634c1b-c8f5-4b25-9619-b13f7fef27c9",
      "name": "Grocery"
    },
    "isActive": true,
    "archivedAt": null,
    "showWhenOutOfStock": true,
    "hasVariants": false,
    "sku": "MILK-1L",
    "barcode": "6221234567890",
    "unit": "PIECE",
    "price": 40,
    "oldPrice": null,
    "quantity": 30,
    "isFeatured": true,
    "featuredOrder": null,
    "displayPrice": 40,
    "isDiscounted": false,
    "inStock": true,
    "createdAt": "2026-12-11T08:28:49.232Z",
    "updatedAt": "2026-12-11T08:28:49.427Z",
    "images": [
      {
        "id": "266ccb0d-f7e8-4b4d-9c55-178c8382d375",
        "url": "https://res.cloudinary.com/demo/image/upload/v170000005/supermarket/products/img5.png",
        "position": 0
      }
    ],
    "variants": []
  }
}
```

### 12.5 Product with variants

```bash
curl -s -X POST {BASE}/api/v1/admin/products -H "Authorization: Bearer $TOKEN" \
  -H 'Content-Type: application/json' -d '{
    "name":"Coca-Cola","description":"Carbonated soft drink","categoryId":"<drinksCategoryId>","unit":"LITER",
    "variants":[
      {"name":"1 Liter","sku":"COLA-1L","price":15,"oldPrice":20,"quantity":24},
      {"name":"2 Liters","sku":"COLA-2L","price":25,"quantity":0}
    ]}'
```

```json
{
  "success": true,
  "data": {
    "id": "82385442-89d4-4d53-b72f-5ce97f74a67e",
    "name": "Coca-Cola",
    "description": "Carbonated soft drink",
    "category": {
      "id": "e273ecca-1ccd-4cae-a858-bc2bb9cbbdf1",
      "name": "Drinks"
    },
    "isActive": true,
    "archivedAt": null,
    "showWhenOutOfStock": true,
    "hasVariants": true,
    "sku": null,
    "barcode": null,
    "unit": "LITER",
    "price": null,
    "oldPrice": null,
    "quantity": 0,
    "isFeatured": false,
    "featuredOrder": null,
    "displayPrice": 15,
    "isDiscounted": true,
    "inStock": true,
    "createdAt": "2026-12-11T08:28:49.266Z",
    "updatedAt": "2026-12-11T08:28:49.272Z",
    "images": [],
    "variants": [
      {
        "id": "f835c4a3-6165-433e-82c2-5baa1c4eb1c2",
        "name": "1 Liter",
        "sku": "COLA-1L",
        "price": 15,
        "oldPrice": 20,
        "quantity": 24,
        "imageUrl": null,
        "isActive": true,
        "createdAt": "2026-12-11T08:28:49.266Z",
        "updatedAt": "2026-12-11T08:28:49.266Z"
      },
      {
        "id": "b6b0d892-17ba-4ade-a0ed-9a263d0ec3b8",
        "name": "2 Liters",
        "sku": "COLA-2L",
        "price": 25,
        "oldPrice": null,
        "quantity": 0,
        "imageUrl": null,
        "isActive": true,
        "createdAt": "2026-12-11T08:28:49.266Z",
        "updatedAt": "2026-12-11T08:28:49.266Z"
      }
    ]
  }
}
```

Add a variant later (response is the whole updated product):

```json
{
  "name": "500 ml",
  "sku": "COLA-500",
  "price": 8,
  "quantity": 48
}
```

Change a variant's price (`PATCH /admin/products/<id>/variants/<variantId>`):

```json
{
  "price": 24,
  "oldPrice": 30
}
```

### 12.6 Featured products

```bash
curl -s -X PATCH {BASE}/api/v1/admin/products/<productId>/featured -H "Authorization: Bearer $TOKEN" \
  -H 'Content-Type: application/json' -d '{"isFeatured":true,"featuredOrder":1}'
```

Then the storefront list:

```json
{
  "success": true,
  "data": [
    {
      "id": "82385442-89d4-4d53-b72f-5ce97f74a67e",
      "name": "Coca-Cola",
      "unit": "LITER",
      "hasVariants": true,
      "price": 8,
      "oldPrice": null,
      "isDiscounted": true,
      "inStock": true,
      "category": {
        "id": "e273ecca-1ccd-4cae-a858-bc2bb9cbbdf1",
        "name": "Drinks"
      },
      "image": "https://res.cloudinary.com/demo/image/upload/v170000003/supermarket/products/img3.png",
      "variants": [
        {
          "id": "e01cb21a-7f9f-43db-8d2a-4f0e4cbad2ff",
          "name": "500 ml",
          "price": 8,
          "oldPrice": null,
          "inStock": true,
          "imageUrl": null
        },
        {
          "id": "f835c4a3-6165-433e-82c2-5baa1c4eb1c2",
          "name": "1 Liter",
          "price": 15,
          "oldPrice": 20,
          "inStock": true,
          "imageUrl": null
        },
        {
          "id": "b6b0d892-17ba-4ade-a0ed-9a263d0ec3b8",
          "name": "2 Liters",
          "price": 24,
          "oldPrice": 30,
          "inStock": true,
          "imageUrl": null
        }
      ]
    },
    {
      "id": "62e514eb-fab3-476d-b7eb-bc6dbb191acc",
      "name": "Fresh Milk 1L",
      "unit": "PIECE",
      "hasVariants": false,
      "price": 40,
      "oldPrice": null,
      "isDiscounted": false,
      "inStock": true,
      "category": {
        "id": "a6634c1b-c8f5-4b25-9619-b13f7fef27c9",
        "name": "Grocery"
      },
      "image": null,
      "variants": []
    }
  ]
}
```

### 12.7 Inventory

```bash
curl -s -X POST {BASE}/api/v1/admin/inventory/adjust -H "Authorization: Bearer $TOKEN" \
  -H 'Content-Type: application/json' \
  -d '{"variantId":"<variantId>","type":"ADD","quantity":36,"reason":"Supplier delivery #1042"}'
```

```json
{
  "success": true,
  "data": {
    "id": "1215ed15-5be8-4cc4-9e36-b8c92a208145",
    "type": "ADD",
    "previousQty": 0,
    "newQty": 36,
    "diff": 36,
    "reason": "Supplier delivery #1042",
    "adminId": "2500358c-3d1f-4275-bdcf-4f6c225fa7c7",
    "createdAt": "2026-12-11T08:28:49.628Z",
    "product": null,
    "variant": {
      "id": "b6b0d892-17ba-4ade-a0ed-9a263d0ec3b8",
      "name": "2 Liters",
      "productId": "82385442-89d4-4d53-b72f-5ce97f74a67e",
      "productName": "Coca-Cola"
    }
  }
}
```

Correct a simple product after a stock count (quantity = the **new total**):

```json
{
  "productId": "62e514eb-fab3-476d-b7eb-bc6dbb191acc",
  "type": "CORRECTION",
  "quantity": 22,
  "reason": "Monthly stock count"
}
```

```json
{
  "success": true,
  "data": {
    "id": "5b2a56e7-d12f-44d1-afe4-07aa0d5cc88d",
    "type": "CORRECTION",
    "previousQty": 24,
    "newQty": 22,
    "diff": -2,
    "reason": "Monthly stock count",
    "adminId": "2500358c-3d1f-4275-bdcf-4f6c225fa7c7",
    "createdAt": "2026-12-11T08:28:49.681Z",
    "product": {
      "id": "62e514eb-fab3-476d-b7eb-bc6dbb191acc",
      "name": "Fresh Milk 1L"
    },
    "variant": null
  }
}
```

History of a product including its variants:

```bash
curl -s "{BASE}/api/v1/admin/inventory/movements?productId=<productId>&limit=3" -H "Authorization: Bearer $TOKEN"
```

```json
{
  "success": true,
  "data": [
    {
      "id": "1215ed15-5be8-4cc4-9e36-b8c92a208145",
      "type": "ADD",
      "previousQty": 0,
      "newQty": 36,
      "diff": 36,
      "reason": "Supplier delivery #1042",
      "adminId": "2500358c-3d1f-4275-bdcf-4f6c225fa7c7",
      "createdAt": "2026-12-11T08:28:49.628Z",
      "product": null,
      "variant": {
        "id": "b6b0d892-17ba-4ade-a0ed-9a263d0ec3b8",
        "name": "2 Liters",
        "productId": "82385442-89d4-4d53-b72f-5ce97f74a67e",
        "productName": "Coca-Cola"
      }
    },
    {
      "id": "beb2b80a-c059-41b9-8cf3-ca7133c5fa4b",
      "type": "ADD",
      "previousQty": 0,
      "newQty": 48,
      "diff": 48,
      "reason": "Initial stock",
      "adminId": "2500358c-3d1f-4275-bdcf-4f6c225fa7c7",
      "createdAt": "2026-12-11T08:28:49.481Z",
      "product": null,
      "variant": {
        "id": "e01cb21a-7f9f-43db-8d2a-4f0e4cbad2ff",
        "name": "500 ml",
        "productId": "82385442-89d4-4d53-b72f-5ce97f74a67e",
        "productName": "Coca-Cola"
      }
    },
    {
      "id": "2b16e856-c6a7-46d0-be14-0d6e14bae6ca",
      "type": "ADD",
      "previousQty": 0,
      "newQty": 24,
      "diff": 24,
      "reason": "Initial stock",
      "adminId": "2500358c-3d1f-4275-bdcf-4f6c225fa7c7",
      "createdAt": "2026-12-11T08:28:49.269Z",
      "product": null,
      "variant": {
        "id": "f835c4a3-6165-433e-82c2-5baa1c4eb1c2",
        "name": "1 Liter",
        "productId": "82385442-89d4-4d53-b72f-5ce97f74a67e",
        "productName": "Coca-Cola"
      }
    }
  ],
  "meta": {
    "page": 1,
    "limit": 3,
    "total": 3,
    "totalPages": 1
  }
}
```

### 12.8 Store settings

```bash
curl -s -X PUT {BASE}/api/v1/admin/store -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' -d @store.json
curl -s -X PUT {BASE}/api/v1/admin/store/logo -H "Authorization: Bearer $TOKEN" -F "image=@./logo.png"
```

`store.json`:

```json
{
  "name": "Al Amal Supermarket",
  "address": "12 El Tahrir St, Dokki, Giza",
  "phone": "+20 2 3335 1234",
  "whatsapp": "+201001234567",
  "businessHours": {
    "sat": "09:00-23:00",
    "sun": "09:00-23:00",
    "mon": "09:00-23:00",
    "tue": "09:00-23:00",
    "wed": "09:00-23:00",
    "thu": "09:00-23:00",
    "fri": "14:00-23:00"
  },
  "facebookUrl": "https://facebook.com/alamal.market",
  "instagramUrl": "https://instagram.com/alamal.market"
}
```

`GET /store` after the settings above were saved and a cover image was uploaded (the logo had been removed again, hence `logoUrl: null`):

```json
{
  "success": true,
  "data": {
    "name": "Al Amal Supermarket",
    "address": "12 El Tahrir St, Dokki, Giza",
    "phone": "+20 2 3335 1234",
    "whatsapp": "+201001234567",
    "businessHours": {
      "fri": "14:00-23:00",
      "mon": "09:00-23:00",
      "sat": "09:00-23:00",
      "sun": "09:00-23:00",
      "thu": "09:00-23:00",
      "tue": "09:00-23:00",
      "wed": "09:00-23:00"
    },
    "facebookUrl": "https://facebook.com/alamal.market",
    "instagramUrl": "https://instagram.com/alamal.market",
    "logoUrl": null,
    "coverUrl": "https://res.cloudinary.com/demo/image/upload/v170000008/supermarket/store/img8.png"
  }
}
```

### 12.9 Typical storefront calls

| Screen | Request |
|---|---|
| Header/menu | `GET /categories` |
| Home – featured | `GET /products/featured?limit=8` |
| Home – offers | `GET /products?discounted=true&available=true&sort=price_asc&limit=12` |
| Category page, page 2 | `GET /products?categoryId=<id>&page=2&limit=20` |
| Search box | `GET /products?search=milk&limit=10` |
| Product page | `GET /products/<id>` |
| Footer / contact page | `GET /store` |

Search example response:

```json
{
  "success": true,
  "data": [
    {
      "id": "62e514eb-fab3-476d-b7eb-bc6dbb191acc",
      "name": "Fresh Milk 1L",
      "unit": "PIECE",
      "hasVariants": false,
      "price": 40,
      "oldPrice": null,
      "isDiscounted": false,
      "inStock": true,
      "category": {
        "id": "a6634c1b-c8f5-4b25-9619-b13f7fef27c9",
        "name": "Grocery"
      },
      "image": null,
      "variants": []
    }
  ],
  "meta": {
    "page": 1,
    "limit": 20,
    "total": 1,
    "totalPages": 1
  }
}
```

### 12.10 Hiding, archiving and restoring a product

```bash
curl -s -X PATCH   {BASE}/api/v1/admin/products/<id>/status  -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' -d '{"isActive":false}'  # hide only
curl -s -X DELETE  {BASE}/api/v1/admin/products/<id>         -H "Authorization: Bearer $TOKEN"                                                     # archive (soft delete)
curl -s -X POST    {BASE}/api/v1/admin/products/<id>/restore -H "Authorization: Bearer $TOKEN"                                                     # bring back (inactive)
curl -s            "{BASE}/api/v1/admin/products?archived=true" -H "Authorization: Bearer $TOKEN"                                                  # list archived
```

---

## 13. Setup and configuration

### 13.1 Environment variables

All are validated at startup; on error the process exits and prints the offending variable **names**.

| Variable | Required | Default | Meaning |
|---|---|---|---|
| `NODE_ENV` | no | `development` | `development` \| `test` \| `production`. Only affects whether `500` responses include a stack trace (development only) and Prisma log level. |
| `PORT` | no | `3000` | HTTP port |
| `DATABASE_URL` | **yes** | – | PostgreSQL URL, e.g. `postgresql://user:pass@localhost:5432/supermarket?schema=public` |
| `JWT_SECRET` | **yes** | – | ≥ 32 characters. Signs JWTs and keys the OTP hash. Changing it logs everyone out and invalidates pending OTPs. |
| `JWT_EXPIRES_IN` | no | `24h` | token lifetime (e.g. `12h`, `7d`) |
| `ADMIN_INITIAL_EMAIL` | seed only | – | e-mail of the single admin |
| `ADMIN_INITIAL_PASSWORD` | seed only | – | ≥ 8 chars, ≤ 72 bytes |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD` | **yes** | – | SMTP server (port 465 = implicit TLS) |
| `SMTP_FROM` | **yes** | – | sender, e.g. `"Supermarket <no-reply@example.com>"` |
| `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET` | **yes** | – | image storage |
| `FRONTEND_URL` | **yes** | – | allowed frontend origin(s), comma separated; used for CORS and the cookie CSRF check; normalised to scheme+host+port |
| `COOKIE_SAMESITE` | no | `lax` | `lax` \| `strict` \| `none` (`none` forces `Secure`; only for direct cross-site browser calls) |
| `COOKIE_DOMAIN` | no | – | optional `Domain` attribute of the login cookie |
| `TRUST_PROXY_HOPS` | no | `0` | number of reverse proxies in front of the app (see below) |

Proxy note: behind Nginx/Render/etc. set `TRUST_PROXY_HOPS=1` (the number of trusted proxies) so rate limits use the real client IP; keep `0` when the app is exposed directly. If you terminate uploads at a proxy, allow request bodies of at least ~17 MB (4 × 4 MB images).

### 13.2 Database setup

Requires PostgreSQL ≥ 13 and permission to create the `pg_trgm` extension (a trusted extension; a normal database owner can).

```bash
createdb supermarket
cp .env.example .env            # set DATABASE_URL and the other variables
npm install
npx prisma migrate deploy       # production / first setup (dev: npx prisma migrate dev)
```

### 13.3 Migrations

`prisma/migrations/`:

1. `20261210000000_init` — tables, enums, foreign keys, indexes (including `pg_trgm` and the GIN trigram index on `Product.name`).
2. `20261210000100_search_index_and_constraints` — custom SQL: `CHECK` constraints (every inventory movement references exactly one of product/variant; stock never negative; single-row store settings) and idempotent `CREATE EXTENSION`/index statements.

### 13.4 Seeding the admin

```bash
npm run seed    # reads ADMIN_INITIAL_EMAIL / ADMIN_INITIAL_PASSWORD
```

Creates the single admin only if none exists; never overwrites. Store settings need no seeding (a default record is created on first read).

### 13.5 Running

```bash
npm run dev                          # development, auto-reload
npm run build && npm start           # production (node dist/server.js)
npm run typecheck                    # TypeScript check
npm run smoke                        # HTTP checks with a stubbed DB
DATABASE_URL=postgresql://…/supermarket_test npm run test:integration   # end-to-end tests (WIPES the *test* database)
```

On `SIGINT`/`SIGTERM` the server stops accepting connections, closes idle ones, disconnects Prisma and exits (forced exit after 10 s).

### 13.6 URLs

| What | URL |
|---|---|
| API base | `{BASE}/api/v1` |
| Health | `{BASE}/health` |
| Swagger UI | `{BASE}/docs` |
| OpenAPI JSON | `{BASE}/docs/openapi.json` |

---

## 14. Known limitations and not implemented

**Intentionally out of scope (no endpoints, no fields):** customer accounts/registration/login, cart, orders, checkout, payments, delivery, order history, sales statistics/automatic best-seller calculation, promotions/coupon system (discounts are only `oldPrice`), multi-branch, roles/employees (one admin), WhatsApp Business API (frontend builds `wa.me` links), push/e-mail notifications other than OTP e-mails, webhooks, real-time updates.

**Not implemented (could reasonably be expected, but is not there):**

* No logout/refresh-token endpoints; a token stays valid until `exp` unless the password or e-mail changes.
* No endpoint to create/delete/list admins; no audit log other than inventory movements.
* Changing the password does not ask for the current password (the e-mail OTP is the proof).
* A product cannot be switched between simple and variant mode after creation.
* No hard delete of products (archive only); variants with stock history cannot be deleted (only deactivated); categories can be deleted only when empty.
* No bulk operations, import/export, or batch price/stock update; no endpoint to reorder featured products in one call (set each product's `featuredOrder`) and none to reorder product images or categories in bulk (`displayOrder` is set per category).
* Inventory movements cannot be edited or deleted; the adjust endpoint returns the movement, not the updated product. No low-stock report or "current stock overview" endpoint.
* Public listing: only name sort (default) and price sort; no price-range filter, no multi-category filter, no "newest"/"popular" sort, no pagination for categories/featured, no autocomplete endpoint.
* Search: product **name only**, substring match; no fuzzy matching, no ranking, **no Arabic normalisation**.
* Product details are fetched by id only (no slug).
* Categories are a flat list (no hierarchy).
* One language per text field (no translations); currency is implicitly EGP and absent from responses; `unit` is returned as an enum code, labels must be supplied by the client.
* `businessHours` values are free text and are not validated or interpreted; key order in responses is not guaranteed.
* Derived price/discount fields ignore stock (see the quirk in §5.7): with `showWhenOutOfStock: false`, `price`/`isDiscounted` may reflect a variant that is not in the returned `variants` list.
* Rate limiting is in-memory: counters reset on restart and are not shared between instances; the backend is designed for a **single instance**. Shared mobile-carrier IPs share one counter (the general limit is deliberately high).
* Error `message` strings are English only.
* The `FORBIDDEN` code exists internally but no endpoint returns 403.
* The `message` for an invalid date in `GET /admin/inventory/movements` is a validator message (`expected date, received Date`) rather than a friendly text.
* No `Cache-Control` headers are set by the API.

**Verification status (for integrators):** the API was exercised end-to-end against a real PostgreSQL database with an automated suite (47 checks: authentication/OTP, categories, products and variants, inventory incl. database constraints and a concurrency test, public filters/sorting/pagination, uploads, store settings, rate limits) and an HTTP-level suite (20 checks). E-mail delivery (SMTP) and Cloudinary were replaced by in-memory fakes in those runs, so real SMTP delivery and real Cloudinary uploads were **not** exercised by the automated tests.

---

## 15. Appendix: validation cheat sheet

| Field | Rule |
|---|---|
| any `*Id`, `:id` | UUID |
| `email`, `newEmail` | trimmed, lower-cased, valid e-mail, ≤ 254 |
| login `password` | 1–200 chars |
| `newPassword` | ≥ 8 chars, ≤ 72 bytes, ≥ 1 letter and ≥ 1 digit |
| `otp` | string, exactly 6 digits |
| category `name` | trimmed 1–100, unique (case-sensitive) |
| category `description` | trimmed ≤ 1000, nullable |
| category `displayOrder` | integer 0–100000 |
| product `name` | trimmed 1–200 |
| product `description` | trimmed ≤ 5000, nullable |
| `unit` | `PIECE` `PACK` `BOX` `KG` `GRAM` `LITER` |
| `sku` | trimmed 1–64, unique across products and variants |
| `barcode` | trimmed 1–64, unique among products, nullable on update |
| `price`, `oldPrice` | number, > 0, ≤ 99,999,999.99, ≤ 2 decimals; `oldPrice` > `price` |
| `quantity` (create) / inventory `quantity` | number, 0–9,999,999.999, ≤ 3 decimals; whole number for `PIECE`/`PACK`/`BOX` |
| `variants` (create) | array of 1–50; unique SKUs and names within the request |
| variant `name` | trimmed 1–100, unique per product |
| `featuredOrder` | integer 0–100000 or `null` |
| inventory `reason` | trimmed 3–200 |
| store `name` | trimmed 1–120 |
| store `address` | trimmed 1–300 |
| `phone` | `^\+?[0-9\s-]{7,20}$` |
| `whatsapp` | `^\+?[0-9]{8,15}$` |
| `businessHours` | keys ⊂ {sat, sun, mon, tue, wed, thu, fri}; values trimmed 1–60 |
| `facebookUrl`, `instagramUrl` | valid URL starting with `https://`, ≤ 300, nullable |
| uploads | JPEG/PNG/WebP, ≤ 4 MB each, ≤ 4 files (`images`), 4 images per product |
| list `page` / `limit` | integer ≥ 1 / 1–100 (defaults 1 / 20) |
| `featured` `limit` | 1–50 (default 12) |
| `search` | trimmed 1–100 |
| JSON body | ≤ 100 kB |
