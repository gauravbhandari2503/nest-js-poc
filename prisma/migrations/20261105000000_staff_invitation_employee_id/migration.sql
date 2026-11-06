-- An invitation carries the employee ID the company chose for the hire (null = bmt_<user id>).
ALTER TABLE "staff_invitations" ADD COLUMN "employee_id" TEXT;

-- The worker issues the token when it sends the email, so a new invitation has none yet.
ALTER TABLE "staff_invitations" ALTER COLUMN "token_hash" DROP NOT NULL;
