-- The Organization base plan now covers 20 people instead of 10.
--
-- New organizations get 20 seats from the column default. Trials that were created with the old
-- default of 10 and have no subscription are raised to match. Subscribed organizations are not
-- touched here: their seat count is the included people plus the extra-people add-on, and the
-- next webhook or the reconcile job recomputes it from Dodo. Organizations an operator set by
-- hand (a seat limit other than 10) are left alone.
ALTER TABLE "organization_billing" ALTER COLUMN "seatLimit" SET DEFAULT 20;

UPDATE "organization_billing"
SET "seatLimit" = 20
WHERE "planTier" = 'TRIAL'
  AND "seatLimit" = 10
  AND "dodoSubscriptionId" IS NULL;
