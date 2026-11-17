-- CreateEnum
CREATE TYPE "membership_opt_out_status" AS ENUM ('PENDING', 'APPROVED', 'REJECTED');

-- AlterTable
ALTER TABLE "company_membership_offers" ADD COLUMN     "terminated_at" TIMESTAMPTZ(3);

-- CreateTable
CREATE TABLE "membership_opt_out_requests" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "offer_id" UUID NOT NULL,
    "requested_by" UUID NOT NULL,
    "reason" TEXT,
    "status" "membership_opt_out_status" NOT NULL DEFAULT 'PENDING',
    "decided_by" UUID,
    "decided_at" TIMESTAMPTZ(3),
    "decision_note" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "membership_opt_out_requests_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "membership_opt_out_requests_company_id_status_idx" ON "membership_opt_out_requests"("company_id", "status");

-- CreateIndex
CREATE INDEX "membership_opt_out_requests_offer_id_idx" ON "membership_opt_out_requests"("offer_id");

-- CreateIndex
CREATE INDEX "membership_opt_out_requests_requested_by_idx" ON "membership_opt_out_requests"("requested_by");

-- CreateIndex
CREATE INDEX "membership_opt_out_requests_decided_by_idx" ON "membership_opt_out_requests"("decided_by");

-- CreateIndex
CREATE INDEX "membership_opt_out_requests_status_created_at_idx" ON "membership_opt_out_requests"("status", "created_at" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "company_membership_offers_company_id_id_key" ON "company_membership_offers"("company_id", "id");

-- AddForeignKey
ALTER TABLE "membership_opt_out_requests" ADD CONSTRAINT "membership_opt_out_requests_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "membership_opt_out_requests" ADD CONSTRAINT "membership_opt_out_requests_company_id_offer_id_fkey" FOREIGN KEY ("company_id", "offer_id") REFERENCES "company_membership_offers"("company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "membership_opt_out_requests" ADD CONSTRAINT "membership_opt_out_requests_requested_by_fkey" FOREIGN KEY ("requested_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "membership_opt_out_requests" ADD CONSTRAINT "membership_opt_out_requests_decided_by_fkey" FOREIGN KEY ("decided_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- ---------------------------------------------------------------------------
-- Hand-written constraints
-- ---------------------------------------------------------------------------

-- A company has at most one open opt-out request per offer.
CREATE UNIQUE INDEX "membership_opt_out_requests_one_pending_per_offer"
  ON "membership_opt_out_requests" ("offer_id")
  WHERE "status" = 'PENDING';

-- A request is either undecided, or decided by someone at some time.
ALTER TABLE "membership_opt_out_requests"
  ADD CONSTRAINT "membership_opt_out_requests_decision_consistent" CHECK (
    ("status" = 'PENDING' AND "decided_by" IS NULL AND "decided_at" IS NULL)
    OR ("status" <> 'PENDING' AND "decided_by" IS NOT NULL AND "decided_at" IS NOT NULL)
  );
