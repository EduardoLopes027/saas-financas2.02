BEGIN;

CREATE TABLE IF NOT EXISTS finflow_private.cards (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id integer NOT NULL REFERENCES finflow_private.users(id) ON DELETE CASCADE,
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  brand text NOT NULL CHECK (length(brand) BETWEEN 1 AND 40),
  last_4_digits text NOT NULL CHECK (last_4_digits ~ '^[0-9]{4}$'),
  credit_limit bigint NOT NULL CHECK (credit_limit BETWEEN 0 AND 999999999999),
  limit_alert_percent integer NOT NULL CHECK (limit_alert_percent BETWEEN 0 AND 100),
  closing_day integer NOT NULL CHECK (closing_day BETWEEN 1 AND 31),
  due_day integer NOT NULL CHECK (due_day BETWEEN 1 AND 31),
  card_theme text NOT NULL CHECK (card_theme IN (
    'purple','navy','green','red','rose',
    'nubank','inter','itau','mercadopago','santander','caixa','picpay','c6'
  )),
  is_locked boolean NOT NULL DEFAULT false,
  active boolean NOT NULL DEFAULT true,
  UNIQUE (user_id, id)
);
COMMENT ON COLUMN finflow_private.cards.credit_limit IS 'Integer BRL cents';

ALTER TABLE finflow_private.transactions ADD COLUMN IF NOT EXISTS card_id integer;
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conrelid = 'finflow_private.transactions'::regclass
      AND conname = 'transactions_card_owner_fk'
  ) THEN
    ALTER TABLE finflow_private.transactions ADD CONSTRAINT transactions_card_owner_fk
      FOREIGN KEY (user_id, card_id) REFERENCES finflow_private.cards(user_id, id)
      ON DELETE SET NULL (card_id);
    ALTER TABLE finflow_private.transactions ADD CONSTRAINT transactions_card_charge_check
      CHECK (card_id IS NULL OR (type = 'Despesa' AND payment_method IS NOT DISTINCT FROM 'Cartão de crédito'));
  END IF;
END $$;
CREATE INDEX IF NOT EXISTS transactions_user_card_date
  ON finflow_private.transactions(user_id, card_id, date) WHERE card_id IS NOT NULL;
ALTER TABLE finflow_private.cards ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS cards_runtime ON finflow_private.cards;
CREATE POLICY cards_runtime ON finflow_private.cards TO finflow_runtime
  USING (user_id::text = current_setting('finflow.card_user_id', true))
  WITH CHECK (user_id::text = current_setting('finflow.card_user_id', true));
REVOKE ALL ON finflow_private.cards FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON finflow_private.cards TO finflow_runtime;
GRANT USAGE ON SEQUENCE finflow_private.cards_id_seq TO finflow_runtime;

COMMIT;
