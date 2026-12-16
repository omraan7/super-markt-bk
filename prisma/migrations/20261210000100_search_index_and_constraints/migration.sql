-- Custom SQL migration: trigram search + database-level constraints.
-- Prisma's schema language cannot express CHECK constraints. The extension and index
-- statements are idempotent, so this migration is safe on any database state.

CREATE EXTENSION IF NOT EXISTS pg_trgm;

CREATE INDEX IF NOT EXISTS "Product_name_trgm_idx"
  ON "Product" USING GIN ("name" gin_trgm_ops);

-- Every movement targets exactly ONE of: product OR variant (never both, never neither).
ALTER TABLE "InventoryMovement"
  ADD CONSTRAINT "InventoryMovement_single_target_chk"
  CHECK (num_nonnulls("productId", "variantId") = 1);

-- Stock can never be negative.
ALTER TABLE "InventoryMovement"
  ADD CONSTRAINT "InventoryMovement_qty_chk"
  CHECK ("previousQty" >= 0 AND "newQty" >= 0);

ALTER TABLE "Product"
  ADD CONSTRAINT "Product_quantity_chk" CHECK ("quantity" >= 0);

ALTER TABLE "ProductVariant"
  ADD CONSTRAINT "ProductVariant_quantity_chk" CHECK ("quantity" >= 0);

-- StoreSettings is a single-row table.
ALTER TABLE "StoreSettings"
  ADD CONSTRAINT "StoreSettings_singleton_chk" CHECK ("id" = 1);
