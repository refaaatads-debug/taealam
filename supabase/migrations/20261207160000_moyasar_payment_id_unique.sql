BEGIN;
-- One Moyasar payment id can belong to at most one order (idempotent crediting, replay safety).
CREATE UNIQUE INDEX IF NOT EXISTS payment_records_moyasar_payment_id_uniq
  ON public.payment_records ((metadata->>'moyasar_payment_id'))
  WHERE metadata ? 'moyasar_payment_id';
COMMIT;
