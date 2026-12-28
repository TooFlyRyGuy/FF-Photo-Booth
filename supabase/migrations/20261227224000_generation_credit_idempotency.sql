-- Ignore a repeated account charge or unlimited usage log for the same returned image.
-- Callers that omit p_image_id keep the previous charge-every-time behavior.
-- A charge that never succeeded is not recorded, so a later retry can still charge.
-- finish_event_credit_reservation is unchanged: a second finish cannot settle the same reservation twice.

CREATE TABLE IF NOT EXISTS public.generation_credit_charges (
  image_id text NOT NULL,
  charge_source text NOT NULL,
  owner_id uuid NOT NULL,
  amount integer NOT NULL,
  reservation_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (image_id, charge_source, owner_id),
  CONSTRAINT generation_credit_charges_source_check
    CHECK (charge_source IN ('account', 'unlimited')),
  CONSTRAINT generation_credit_charges_image_id_check
    CHECK (char_length(image_id) BETWEEN 1 AND 200),
  CONSTRAINT generation_credit_charges_amount_check
    CHECK (amount BETWEEN 1 AND 4)
);

ALTER TABLE public.generation_credit_charges ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.generation_credit_charges FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.generation_credit_charges TO service_role;

DROP FUNCTION IF EXISTS public.consume_credit(uuid, integer, text);
DROP FUNCTION IF EXISTS public.consume_credit(uuid, integer);

CREATE FUNCTION public.consume_credit(
  p_user_id uuid,
  p_amount integer DEFAULT 1,
  p_image_id text DEFAULT NULL
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_event integer;
  v_sub integer;
  v_pur integer;
  v_take_event integer;
  v_take_sub integer;
  v_take_pur integer;
  v_left integer;
  v_image_id text;
BEGIN
  -- Booth photos cost 1, 2 or 4 credits (1K / 2K / 4K).
  IF p_user_id IS NULL OR p_amount IS NULL OR p_amount < 1 OR p_amount > 4 THEN
    RETURN false;
  END IF;

  v_image_id := NULLIF(btrim(COALESCE(p_image_id, '')), '');
  IF v_image_id IS NOT NULL THEN
    IF char_length(v_image_id) > 200 THEN
      RETURN false;
    END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended(v_image_id || ':account:' || p_user_id::text, 0));
    IF EXISTS (
      SELECT 1
      FROM public.generation_credit_charges
      WHERE image_id = v_image_id
        AND charge_source = 'account'
        AND owner_id = p_user_id
    ) THEN
      RETURN true;
    END IF;
  END IF;

  SELECT GREATEST(COALESCE(event_credits, 0), 0),
         GREATEST(COALESCE(subscription_credits, 0), 0),
         GREATEST(COALESCE(purchased_credits, 0), 0)
    INTO v_event, v_sub, v_pur
    FROM public.user_credits
   WHERE user_id = p_user_id
   FOR UPDATE;

  -- Not enough in total: change nothing (no partial drain).
  IF NOT FOUND OR v_event + v_sub + v_pur < p_amount THEN
    RETURN false;
  END IF;

  v_left := p_amount;
  v_take_event := LEAST(v_event, v_left);  v_left := v_left - v_take_event;
  v_take_sub   := LEAST(v_sub, v_left);    v_left := v_left - v_take_sub;
  v_take_pur   := v_left;

  UPDATE public.user_credits
     SET event_credits = v_event - v_take_event,
         subscription_credits = v_sub - v_take_sub,
         purchased_credits = v_pur - v_take_pur,
         updated_at = now()
   WHERE user_id = p_user_id;

  INSERT INTO public.credit_ledger (user_id, source, amount, balance_after, metadata)
  VALUES (p_user_id, 'consumption', -p_amount, v_event + v_sub + v_pur - p_amount,
          jsonb_build_object(
            'from_event', v_take_event,
            'from_subscription', v_take_sub,
            'from_purchased', v_take_pur,
            'image_id', v_image_id
          ));

  IF v_image_id IS NOT NULL THEN
    INSERT INTO public.generation_credit_charges (image_id, charge_source, owner_id, amount)
    VALUES (v_image_id, 'account', p_user_id, p_amount);
  END IF;

  RETURN true;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.consume_credit(uuid, integer, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.consume_credit(uuid, integer, text) TO anon, authenticated, service_role;

DROP FUNCTION IF EXISTS public.log_bypassed_event_credit_usage(uuid, integer, text);
DROP FUNCTION IF EXISTS public.log_bypassed_event_credit_usage(uuid, integer);

CREATE FUNCTION public.log_bypassed_event_credit_usage(
  p_event_id uuid,
  p_amount integer,
  p_image_id text DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_user uuid;
  v_bypass boolean;
  v_balance integer;
  v_rid uuid := gen_random_uuid();
  v_image_id text;
  v_existing uuid;
BEGIN
  IF p_event_id IS NULL OR p_amount IS NULL OR p_amount < 1 OR p_amount > 4 THEN
    RETURN NULL;
  END IF;

  SELECT e.user_id, COALESCE(e.unlimited_credits, false)
  INTO v_user, v_bypass
  FROM public.events e
  WHERE e.id = p_event_id;

  IF NOT FOUND OR NOT v_bypass THEN
    RETURN NULL;
  END IF;

  v_image_id := NULLIF(btrim(COALESCE(p_image_id, '')), '');
  IF v_image_id IS NOT NULL THEN
    IF char_length(v_image_id) > 200 THEN
      RETURN NULL;
    END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended(v_image_id || ':unlimited:' || p_event_id::text, 0));
    SELECT reservation_id
      INTO v_existing
      FROM public.generation_credit_charges
     WHERE image_id = v_image_id
       AND charge_source = 'unlimited'
       AND owner_id = p_event_id;
    IF FOUND THEN
      RETURN COALESCE(v_existing, v_rid);
    END IF;
  END IF;

  INSERT INTO public.event_credit_usage (
    event_id, reservation_id, amount, status, counted, completed_at
  ) VALUES (
    p_event_id, v_rid, p_amount, 'consumed', false, now()
  );

  SELECT COALESCE(subscription_credits, 0)
       + COALESCE(purchased_credits, 0)
       + COALESCE(event_credits, 0)
  INTO v_balance
  FROM public.user_credits
  WHERE user_id = v_user;

  INSERT INTO public.credit_ledger (user_id, source, amount, balance_after, metadata)
  VALUES (
    v_user,
    'consumption',
    0,
    COALESCE(v_balance, 0),
    jsonb_build_object(
      'unlimited_credits', true,
      'event_id', p_event_id,
      'would_have_charged', p_amount,
      'image_id', v_image_id
    )
  );

  IF v_image_id IS NOT NULL THEN
    INSERT INTO public.generation_credit_charges (image_id, charge_source, owner_id, amount, reservation_id)
    VALUES (v_image_id, 'unlimited', p_event_id, p_amount, v_rid);
  END IF;

  RETURN v_rid;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.log_bypassed_event_credit_usage(uuid, integer, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.log_bypassed_event_credit_usage(uuid, integer, text) TO anon, authenticated, service_role;
