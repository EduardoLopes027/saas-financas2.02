BEGIN;

ALTER TABLE finflow_private.transactions ADD COLUMN IF NOT EXISTS is_recurring boolean NOT NULL DEFAULT false;
ALTER TABLE finflow_private.transactions
  DROP CONSTRAINT IF EXISTS transactions_check1,
  ADD CONSTRAINT transactions_check1 CHECK ((installments IS NULL AND installment_number IS NULL AND NOT is_recurring)
    OR (installments IS NOT NULL AND installment_number IS NOT NULL
      AND installment_number >= 1 AND (is_recurring OR installment_number <= installments) AND recurrence IS NULL));

COMMIT;
