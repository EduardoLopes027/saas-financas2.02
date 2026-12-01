BEGIN;

ALTER TABLE finflow_private.transactions ADD COLUMN IF NOT EXISTS installment_group_id uuid;
CREATE INDEX IF NOT EXISTS transactions_user_installment_group
  ON finflow_private.transactions(user_id, installment_group_id, installment_number)
  WHERE installment_group_id IS NOT NULL;

COMMIT;
