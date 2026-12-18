-- A menu item's name is unique among the company's live items with the same scope:
-- company-wide (theater_id is null) or one theater. Ignores case; a deleted item frees its name.
-- Prisma cannot express this index. Guarded by test/food/food.e2e-spec.ts.
CREATE UNIQUE INDEX "food_items_name_per_scope"
  ON "food_items" ("company_id", lower("name"), COALESCE("theater_id", '00000000-0000-0000-0000-000000000000'::uuid))
  WHERE "deleted_at" IS NULL;
