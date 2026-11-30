BEGIN;

ALTER TABLE finflow_private.cards
  DROP CONSTRAINT cards_card_theme_check,
  ADD CONSTRAINT cards_card_theme_check CHECK (card_theme IN (
    'purple','navy','green','red','rose',
    'nubank','inter','itau','mercadopago','santander','caixa','picpay','c6'
  ));

COMMIT;
