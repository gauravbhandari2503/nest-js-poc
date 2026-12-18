-- A membership remembers the plan's length from the day it was bought.
-- No memberships can exist yet (buying them arrives with this change), so the temporary
-- default only satisfies NOT NULL and is dropped at once.
ALTER TABLE "customer_memberships" ADD COLUMN "duration_days" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "customer_memberships" ALTER COLUMN "duration_days" DROP DEFAULT;
