-- Discount coupons for Moyasar package checkout.
-- percent or fixed amount, one use per student, 100% allowed (free activation path).
CREATE TABLE IF NOT EXISTS public.discount_coupons (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL,
  name text NOT NULL DEFAULT '',
  discount_type text NOT NULL CHECK (discount_type IN ('percent','amount')),
  discount_value numeric(10,2) NOT NULL CHECK (discount_value > 0),
  max_redemptions integer CHECK (max_redemptions IS NULL OR max_redemptions > 0),
  redeemed_count integer NOT NULL DEFAULT 0,
  expires_at timestamptz,
  is_active boolean NOT NULL DEFAULT true,
  plan_ids uuid[],
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT discount_coupons_percent_range CHECK (discount_type <> 'percent' OR discount_value <= 100)
);
CREATE UNIQUE INDEX IF NOT EXISTS discount_coupons_code_upper_key ON public.discount_coupons (upper(code));

CREATE TABLE IF NOT EXISTS public.discount_coupon_redemptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  coupon_id uuid NOT NULL REFERENCES public.discount_coupons(id) ON DELETE CASCADE,
  user_id uuid NOT NULL,
  order_id uuid,
  discount_amount numeric(10,2) NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (coupon_id, user_id)
);

ALTER TABLE public.discount_coupons ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.discount_coupon_redemptions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Admins manage discount coupons" ON public.discount_coupons;
CREATE POLICY "Admins manage discount coupons" ON public.discount_coupons FOR ALL TO authenticated
  USING (public.has_role(auth.uid(), 'admin') OR public.has_permission(auth.uid(), 'manage_coupons'))
  WITH CHECK (public.has_role(auth.uid(), 'admin') OR public.has_permission(auth.uid(), 'manage_coupons'));

DROP POLICY IF EXISTS "Admins view discount coupon redemptions" ON public.discount_coupon_redemptions;
CREATE POLICY "Admins view discount coupon redemptions" ON public.discount_coupon_redemptions FOR SELECT TO authenticated
  USING (public.has_role(auth.uid(), 'admin') OR public.has_permission(auth.uid(), 'manage_coupons'));

-- Records a redemption once the order is paid (or free). Atomic, idempotent per student.
-- Returns true when counted. Service role only.
CREATE OR REPLACE FUNCTION public.redeem_coupon(p_coupon_id uuid, p_user_id uuid, p_order_id uuid, p_discount numeric)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog', 'public'
AS $fn$
DECLARE v_new uuid; v_c public.discount_coupons%ROWTYPE;
BEGIN
  SELECT * INTO v_c FROM public.discount_coupons WHERE id = p_coupon_id FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
  IF v_c.max_redemptions IS NOT NULL AND v_c.redeemed_count >= v_c.max_redemptions THEN RETURN false; END IF;
  INSERT INTO public.discount_coupon_redemptions(coupon_id, user_id, order_id, discount_amount)
  VALUES (p_coupon_id, p_user_id, p_order_id, COALESCE(p_discount, 0))
  ON CONFLICT (coupon_id, user_id) DO NOTHING
  RETURNING id INTO v_new;
  IF v_new IS NULL THEN RETURN false; END IF;
  UPDATE public.discount_coupons SET redeemed_count = redeemed_count + 1 WHERE id = p_coupon_id;
  RETURN true;
END;
$fn$;
REVOKE ALL ON FUNCTION public.redeem_coupon(uuid, uuid, uuid, numeric) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.redeem_coupon(uuid, uuid, uuid, numeric) TO service_role;
