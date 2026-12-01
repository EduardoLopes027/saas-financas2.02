BEGIN;

-- Series must remain valid when deleting a card detaches its transactions.
ALTER TABLE finflow_private.transactions
  DROP CONSTRAINT transactions_installments_check,
  ADD CONSTRAINT transactions_installments_check CHECK (installments BETWEEN 2 AND 120);

COMMIT;
