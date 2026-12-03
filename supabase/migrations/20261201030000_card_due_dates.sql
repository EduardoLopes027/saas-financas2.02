ALTER TABLE finflow_private.transactions
  ADD COLUMN IF NOT EXISTS date_is_card_due boolean NOT NULL DEFAULT false;
