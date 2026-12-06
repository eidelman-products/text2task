CREATE TABLE public.ai_credit_grants (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.users (id) ON DELETE CASCADE,
  pack text NOT NULL,
  amount integer NOT NULL,
  remaining integer NOT NULL CHECK (remaining BETWEEN 0 AND amount),
  purchased_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL CHECK (expires_at > purchased_at),
  creem_order_id text NOT NULL UNIQUE,
  creem_checkout_id text NOT NULL UNIQUE,
  creem_transaction_id text UNIQUE,
  status text NOT NULL CHECK (status IN ('active', 'refunded')),
  CHECK ((pack = 'credits_100' AND amount = 100) OR (pack = 'credits_300' AND amount = 300)),
  CHECK (status <> 'refunded' OR remaining = 0),
  UNIQUE (id, user_id)
);

ALTER TABLE public.ai_credit_grants ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.ai_credit_grants FROM PUBLIC, anon, authenticated, service_role;
CREATE INDEX ai_credit_grants_user_expiry_idx ON public.ai_credit_grants (user_id, expires_at, id)
  WHERE status = 'active' AND remaining > 0;

ALTER TABLE public.ai_action_usage ADD UNIQUE (id, user_id);
CREATE INDEX ai_action_usage_pro_period_idx ON public.ai_action_usage (user_id, reserved_at)
  WHERE plan = 'pro' AND status IN ('reserved', 'confirmed')
    AND action NOT IN ('suggest_task', 'suggest_batch');

CREATE TABLE public.ai_credit_consumptions (
  action_usage_id uuid PRIMARY KEY,
  grant_id uuid NOT NULL,
  user_id uuid NOT NULL,
  FOREIGN KEY (action_usage_id, user_id) REFERENCES public.ai_action_usage (id, user_id) ON DELETE CASCADE,
  FOREIGN KEY (grant_id, user_id) REFERENCES public.ai_credit_grants (id, user_id) ON DELETE CASCADE
);

ALTER TABLE public.ai_credit_consumptions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.ai_credit_consumptions FROM PUBLIC, anon, authenticated, service_role;
CREATE INDEX ai_credit_consumptions_grant_idx ON public.ai_credit_consumptions (grant_id, user_id);

-- Creem can deliver a successful refund before it delivers checkout.completed.
CREATE TABLE public.ai_credit_refund_references (
  provider_reference text PRIMARY KEY
);

ALTER TABLE public.ai_credit_refund_references ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.ai_credit_refund_references FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.process_ai_credit_payment(
  p_order_id text, p_checkout_id text, p_transaction_id text,
  p_refund boolean, p_user_id uuid DEFAULT NULL, p_pack text DEFAULT NULL,
  p_purchased_at timestamptz DEFAULT NULL
)
RETURNS text
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
DECLARE
  v_reference text;
  v_references text[];
  v_grant public.ai_credit_grants%ROWTYPE;
  v_amount integer;
BEGIN
  IF p_refund IS NULL OR coalesce(p_order_id, p_checkout_id, p_transaction_id) IS NULL
     OR (p_order_id IS NOT NULL AND p_order_id !~ '^ord_[A-Za-z0-9_-]{1,160}$')
     OR (p_checkout_id IS NOT NULL AND p_checkout_id !~ '^ch_[A-Za-z0-9_-]{1,160}$')
     OR (p_transaction_id IS NOT NULL AND p_transaction_id !~ '^tran_[A-Za-z0-9_-]{1,160}$')
     OR current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION 'Invalid credit payment';
  END IF;

  v_references := array_remove(ARRAY[p_order_id, p_checkout_id, p_transaction_id], NULL);
  -- Take locks in one order across paid/refund deliveries, then lock the user.
  FOR v_reference IN SELECT ref FROM unnest(v_references) AS ref ORDER BY ref LOOP
    PERFORM pg_advisory_xact_lock(hashtextextended(v_reference, 61205));
  END LOOP;

  SELECT g.* INTO v_grant FROM public.ai_credit_grants AS g
    WHERE g.creem_order_id = p_order_id OR g.creem_checkout_id = p_checkout_id
       OR g.creem_transaction_id = p_transaction_id;
  IF FOUND THEN
    IF (p_order_id IS NOT NULL AND p_order_id <> v_grant.creem_order_id)
       OR (p_checkout_id IS NOT NULL AND p_checkout_id <> v_grant.creem_checkout_id)
       OR (p_transaction_id IS NOT NULL AND v_grant.creem_transaction_id IS NOT NULL
           AND p_transaction_id <> v_grant.creem_transaction_id)
       OR (NOT p_refund AND (p_user_id IS DISTINCT FROM v_grant.user_id
           OR p_pack IS DISTINCT FROM v_grant.pack)) THEN
      RAISE EXCEPTION 'Conflicting credit payment references';
    END IF;
    PERFORM 1 FROM public.users WHERE id = v_grant.user_id FOR NO KEY UPDATE;
    IF NOT FOUND THEN RETURN 'missing_user'; END IF;
    UPDATE public.ai_credit_grants
      SET status = CASE WHEN p_refund THEN 'refunded' ELSE status END,
          remaining = CASE WHEN p_refund THEN 0 ELSE remaining END,
          creem_transaction_id = coalesce(creem_transaction_id, p_transaction_id)
      WHERE id = v_grant.id;
    RETURN CASE WHEN p_refund THEN 'refunded' ELSE 'duplicate' END;
  END IF;

  IF p_refund THEN
    INSERT INTO public.ai_credit_refund_references (provider_reference)
      SELECT unnest(v_references) ON CONFLICT DO NOTHING;
    RETURN 'refund_recorded';
  END IF;

  v_amount := CASE p_pack WHEN 'credits_100' THEN 100 WHEN 'credits_300' THEN 300 END;
  IF v_amount IS NULL OR p_user_id IS NULL OR p_order_id IS NULL OR p_checkout_id IS NULL
     OR p_purchased_at IS NULL OR NOT isfinite(p_purchased_at)
     OR p_purchased_at > clock_timestamp() + interval '5 minutes' THEN
    RAISE EXCEPTION 'Invalid credit grant';
  END IF;
  PERFORM 1 FROM public.users WHERE id = p_user_id FOR NO KEY UPDATE;
  IF NOT FOUND THEN RETURN 'missing_user'; END IF;

  SELECT CASE WHEN EXISTS (
    SELECT 1 FROM public.ai_credit_refund_references WHERE provider_reference = ANY(v_references)
  ) THEN 'refunded' ELSE 'active' END INTO v_grant.status;
  INSERT INTO public.ai_credit_grants (
    user_id, pack, amount, remaining, purchased_at, expires_at,
    creem_order_id, creem_checkout_id, creem_transaction_id, status
  ) VALUES (
    p_user_id, p_pack, v_amount, CASE WHEN v_grant.status = 'active' THEN v_amount ELSE 0 END,
    p_purchased_at, ((p_purchased_at AT TIME ZONE 'UTC') + interval '12 months') AT TIME ZONE 'UTC',
    p_order_id, p_checkout_id, p_transaction_id, v_grant.status
  );
  RETURN v_grant.status;
END;
$$;

REVOKE ALL ON FUNCTION public.process_ai_credit_payment(text, text, text, boolean, uuid, text, timestamptz)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.process_ai_credit_payment(text, text, text, boolean, uuid, text, timestamptz)
  TO service_role;

-- Internal projections are executable only by their owner (the public RPCs run as that owner).
CREATE FUNCTION public.ai_pro_quota_period(p_user_id uuid, p_now timestamptz)
RETURNS TABLE (starts_at timestamptz, ends_at timestamptz)
LANGUAGE sql
STABLE
SET search_path = pg_catalog
AS $$
  WITH billing_period AS (
    SELECT b.current_period_start AS starts_at, b.current_period_end AS ends_at
    FROM public.billing_subscriptions AS b
    JOIN public.users AS u ON u.id = b.user_id
    WHERE b.user_id = p_user_id AND b.plan = 'pro'
      AND (u.creem_subscription_id IS NULL OR b.provider_subscription_id = u.creem_subscription_id)
      AND isfinite(b.current_period_start) AND isfinite(b.current_period_end)
      AND b.current_period_start <= p_now AND p_now < b.current_period_end
  ), verified_creem_period AS (
    SELECT e.current_period_start_at AS starts_at, e.current_period_end_at AS ends_at
    FROM public.users AS u
    JOIN public.creem_webhook_events AS e ON e.resolved_user_id = u.id
      AND e.subscription_id = u.creem_subscription_id
    WHERE u.id = p_user_id AND e.processing_status = 'processed'
      AND e.webhook_action IN ('grant_pro', 'trial_pro', 'sync_subscription', 'scheduled_cancel')
      AND isfinite(e.current_period_start_at) AND isfinite(e.current_period_end_at)
      AND e.current_period_start_at <= p_now AND p_now < e.current_period_end_at
    ORDER BY e.provider_state_updated_at DESC, e.provider_event_created_at DESC, e.id
    LIMIT 1
  ), fallback AS (
    SELECT date_trunc('month', p_now AT TIME ZONE 'UTC') AS month_start
  )
  SELECT * FROM billing_period
  UNION ALL
  SELECT * FROM verified_creem_period WHERE NOT EXISTS (SELECT 1 FROM billing_period)
  UNION ALL
  SELECT month_start AT TIME ZONE 'UTC', (month_start + interval '1 month') AT TIME ZONE 'UTC'
    FROM fallback WHERE NOT EXISTS (SELECT 1 FROM billing_period)
      AND NOT EXISTS (SELECT 1 FROM verified_creem_period);
$$;
REVOKE ALL ON FUNCTION public.ai_pro_quota_period(uuid, timestamptz) FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.ai_plan_quota_used(p_user_id uuid, p_plan text, p_now timestamptz, p_starts_at timestamptz, p_ends_at timestamptz, p_include_reserved boolean DEFAULT true)
RETURNS bigint
LANGUAGE sql
STABLE
SET search_path = pg_catalog
AS $$
  SELECT CASE WHEN p_plan = 'free' THEN (
    SELECT greatest(coalesce(u.extract_count, 0), 0) FROM public.users AS u WHERE u.id = p_user_id
  ) ELSE 0 END + count(*)
  FROM public.ai_action_usage AS a
  WHERE a.user_id = p_user_id AND a.plan = p_plan
    AND a.action NOT IN ('suggest_task', 'suggest_batch')
    AND (a.status = 'confirmed' OR (p_include_reserved AND a.status = 'reserved' AND a.expires_at > p_now))
    AND ((p_plan = 'free' AND a.status = 'reserved')
         OR (p_plan = 'pro' AND a.reserved_at >= p_starts_at AND a.reserved_at < p_ends_at))
    AND NOT EXISTS (SELECT 1 FROM public.ai_credit_consumptions AS c WHERE c.action_usage_id = a.id);
$$;
REVOKE ALL ON FUNCTION public.ai_plan_quota_used(uuid, text, timestamptz, timestamptz, timestamptz, boolean)
  FROM PUBLIC, anon, authenticated, service_role;

-- Ledger remaining is reduced on confirmation. Live reservations hold one unit each.
-- Releasing or expiring a reservation makes the same pack's unit available immediately.
CREATE FUNCTION public.ai_available_credit_grants(p_user_id uuid, p_now timestamptz)
RETURNS TABLE (id uuid, expires_at timestamptz, available bigint)
LANGUAGE sql
STABLE
SET search_path = pg_catalog
AS $$
  SELECT g.id, g.expires_at, g.remaining - held.units
  FROM public.ai_credit_grants AS g
  CROSS JOIN LATERAL (
    SELECT count(*) AS units FROM public.ai_credit_consumptions AS c
    JOIN public.ai_action_usage AS a ON a.id = c.action_usage_id
    WHERE c.grant_id = g.id AND c.user_id = g.user_id
      AND a.status = 'reserved' AND a.expires_at > p_now
  ) AS held
  WHERE g.user_id = p_user_id AND g.status = 'active' AND g.remaining > 0
    AND g.expires_at > p_now AND g.remaining > held.units;
$$;
REVOKE ALL ON FUNCTION public.ai_available_credit_grants(uuid, timestamptz)
  FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.reserve_ai_action(
  p_user_id uuid, p_action text, p_request_id uuid, p_units integer,
  p_free_lifetime_limit integer, p_free_suggestions_daily_limit integer,
  p_pro_daily_limit integer, p_pro_monthly_limit integer, p_lease_ms integer
)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
DECLARE
  v_plan text;
  v_now timestamptz;
  v_day date;
  v_period_start timestamptz;
  v_period_end timestamptz;
  v_grant_id uuid;
  v_limit integer;
  v_bucket text;
  v_used bigint;
  v_suggestion boolean := p_action IN ('suggest_task', 'suggest_batch');
  v_status text;
  v_id uuid;
BEGIN
  IF p_user_id IS NULL OR p_request_id IS NULL OR p_action IS NULL OR p_units IS NULL
     OR p_action NOT IN ('extract_text', 'extract_image', 'analyze_text', 'analyze_image',
                         'analyze_share_message', 'suggest_task', 'suggest_batch')
     OR p_units < 1 OR (p_action <> 'suggest_batch' AND p_units <> 1) THEN
    RAISE EXCEPTION 'Invalid AI quota reservation';
  END IF;

  -- The S05 signature stays callable by app versions already in flight.
  p_pro_monthly_limit := coalesce(p_pro_monthly_limit, 300);
  IF p_free_lifetime_limit IS NULL OR p_free_lifetime_limit < 1
     OR p_free_suggestions_daily_limit IS NULL OR p_free_suggestions_daily_limit < 1
     OR p_pro_daily_limit IS NULL OR p_pro_daily_limit < 1
     OR (p_pro_monthly_limit IS NOT NULL AND p_pro_monthly_limit < 1)
     OR p_lease_ms IS NULL OR p_lease_ms < 1 THEN
    RAISE EXCEPTION 'Invalid AI quota configuration';
  END IF;

  -- Each statement after the lock must see the preceding holder's commits.
  IF current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION 'AI quota requires read committed isolation';
  END IF;

  SELECT CASE WHEN u.plan = 'pro' OR u.subscription_status = 'active' THEN 'pro' ELSE 'free' END
  INTO v_plan
  FROM public.users AS u WHERE u.id = p_user_id
  FOR NO KEY UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('status', 'missing_user');
  END IF;

  v_now := clock_timestamp();
  v_day := (v_now AT TIME ZONE 'UTC')::date;
  UPDATE public.ai_action_usage SET status = 'expired', finished_at = v_now
    WHERE user_id = p_user_id AND status = 'reserved' AND expires_at <= v_now;

  SELECT a.status INTO v_status FROM public.ai_action_usage AS a
    WHERE a.user_id = p_user_id AND a.action = p_action AND a.request_id = p_request_id
      AND a.status IN ('reserved', 'confirmed');
  IF FOUND THEN
    RETURN jsonb_build_object('status', v_status);
  END IF;

  IF v_plan = 'pro' THEN
    SELECT coalesce(sum(units), 0) INTO v_used FROM public.ai_action_usage
      WHERE user_id = p_user_id AND quota_day = v_day AND status IN ('reserved', 'confirmed');
    IF v_used + p_units > p_pro_daily_limit THEN
      RETURN jsonb_build_object('status', 'limited', 'plan', v_plan, 'bucket', 'pro_daily',
        'used', v_used, 'limit', p_pro_daily_limit, 'remaining', greatest(p_pro_daily_limit - v_used, 0));
    END IF;
  END IF;

  IF v_suggestion AND v_plan = 'free' THEN
    SELECT coalesce(sum(units), 0) INTO v_used FROM public.ai_action_usage
      WHERE user_id = p_user_id AND quota_day = v_day AND status IN ('reserved', 'confirmed')
        AND action IN ('suggest_task', 'suggest_batch');
    IF v_used + p_units > p_free_suggestions_daily_limit THEN
      RETURN jsonb_build_object('status', 'limited', 'plan', v_plan, 'bucket', 'free_suggestions_daily',
        'used', v_used, 'limit', p_free_suggestions_daily_limit, 'remaining', greatest(p_free_suggestions_daily_limit - v_used, 0));
    END IF;
  ELSIF NOT v_suggestion THEN
    IF v_plan = 'pro' THEN
      SELECT starts_at, ends_at INTO v_period_start, v_period_end FROM public.ai_pro_quota_period(p_user_id, v_now);
      v_bucket := 'pro_monthly';
      v_limit := p_pro_monthly_limit;
    ELSE
      v_bucket := 'free_lifetime';
      v_limit := p_free_lifetime_limit;
    END IF;

    v_used := public.ai_plan_quota_used(p_user_id, v_plan, v_now, v_period_start, v_period_end);
    IF v_used >= v_limit THEN
      SELECT g.id INTO v_grant_id FROM public.ai_available_credit_grants(p_user_id, v_now) AS g
        ORDER BY g.expires_at, g.id LIMIT 1;
      IF NOT FOUND THEN
        RETURN jsonb_build_object('status', 'limited', 'plan', v_plan, 'bucket', v_bucket, 'used', v_used,
          'limit', v_limit, 'remaining', 0);
      END IF;
    END IF;
  END IF;

  INSERT INTO public.ai_action_usage
    (user_id, request_id, action, plan, units, status, quota_day, reserved_at, expires_at)
  VALUES (p_user_id, p_request_id, p_action, v_plan, p_units, 'reserved', v_day,
          v_now, v_now + p_lease_ms * interval '1 millisecond')
  RETURNING id INTO v_id;
  IF v_grant_id IS NOT NULL THEN
    INSERT INTO public.ai_credit_consumptions (action_usage_id, grant_id, user_id)
      VALUES (v_id, v_grant_id, p_user_id);
  END IF;
  RETURN jsonb_build_object('status', 'admitted', 'id', v_id);
END;
$$;


CREATE OR REPLACE FUNCTION public.finish_ai_action(p_user_id uuid, p_id uuid, p_success boolean, p_provider_calls jsonb)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
DECLARE
  v_usage public.ai_action_usage%ROWTYPE;
  v_now timestamptz;
  v_extract_count integer;
  v_credit_grant_id uuid;
BEGIN
  IF p_user_id IS NULL OR p_id IS NULL OR p_success IS NULL
     OR current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION 'Invalid AI quota settlement';
  END IF;
  IF jsonb_typeof(p_provider_calls) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'Invalid AI provider usage';
  END IF;

  PERFORM 1 FROM public.users WHERE id = p_user_id FOR NO KEY UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('status', 'missing');
  END IF;
  SELECT * INTO v_usage FROM public.ai_action_usage WHERE id = p_id AND user_id = p_user_id
    FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('status', 'missing');
  END IF;

  IF jsonb_array_length(p_provider_calls) > (CASE WHEN v_usage.action = 'analyze_image' THEN 2 ELSE 1 END) THEN
    RAISE EXCEPTION 'Invalid AI provider call count';
  END IF;
  v_now := clock_timestamp();
  IF v_usage.status = 'reserved' THEN
    IF v_usage.expires_at <= v_now THEN
      v_usage.status := 'expired';
    ELSIF NOT p_success THEN
      v_usage.status := 'released';
    ELSE
      v_usage.status := 'confirmed';

      SELECT grant_id INTO v_credit_grant_id FROM public.ai_credit_consumptions WHERE action_usage_id = p_id;
      IF FOUND THEN
        UPDATE public.ai_credit_grants SET remaining = remaining - 1
          WHERE id = v_credit_grant_id AND status = 'active';
      ELSIF v_usage.plan = 'free' AND v_usage.action NOT IN ('suggest_task', 'suggest_batch') THEN
        UPDATE public.users SET extract_count = greatest(coalesce(extract_count, 0), 0) + v_usage.units
          WHERE id = p_user_id;
      END IF;
      IF v_usage.action IN ('extract_text', 'extract_image') THEN
        UPDATE public.users SET successful_extract_count = successful_extract_count + 1,
          last_extract_at = v_now
          WHERE id = p_user_id;
      END IF;
    END IF;
    UPDATE public.ai_action_usage SET status = v_usage.status, finished_at = v_now WHERE id = p_id;
  END IF;

  -- Record provider receipts even when model output failed validation or the lease expired.
  -- A retried settlement preserves the first recorded receipt for each call.
  INSERT INTO public.ai_action_provider_usage
    (action_usage_id, call_index, model, input_tokens, cached_input_tokens, output_tokens)
  SELECT p_id, item.ordinality::smallint, u.model, u.input_tokens, u.cached_input_tokens, u.output_tokens
  FROM jsonb_array_elements(p_provider_calls) WITH ORDINALITY AS item(value, ordinality)
  CROSS JOIN LATERAL jsonb_to_record(item.value) AS u(
    model text, input_tokens bigint, cached_input_tokens bigint, output_tokens bigint
  )
  ON CONFLICT (action_usage_id, call_index) DO NOTHING;

  SELECT greatest(coalesce(extract_count, 0), 0) INTO v_extract_count
    FROM public.users WHERE id = p_user_id;
  RETURN jsonb_build_object(
    'status', v_usage.status, 'plan', v_usage.plan, 'extract_count', v_extract_count,
    'first_extract', v_usage.status = 'confirmed'
      AND v_usage.action IN ('extract_text', 'extract_image')
      AND (SELECT successful_extract_count = 1 FROM public.users WHERE id = p_user_id)
  );
END;
$$;


CREATE FUNCTION public.get_ai_usage_summary(p_user_id uuid, p_free_limit integer, p_pro_limit integer)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
DECLARE
  v_now timestamptz := statement_timestamp();
  v_plan text;
  v_start timestamptz;
  v_end timestamptz;
  v_limit integer;
  v_used bigint;
  v_committed_used bigint;
  v_credit_balance bigint;
  v_credit_expiry timestamptz;
BEGIN
  IF p_free_limit IS NULL OR p_free_limit < 1 OR p_pro_limit IS NULL OR p_pro_limit < 1 THEN
    RAISE EXCEPTION 'Invalid AI quota configuration';
  END IF;

  SELECT CASE WHEN u.plan = 'pro' OR u.subscription_status = 'active' THEN 'pro' ELSE 'free' END
    INTO v_plan FROM public.users AS u WHERE u.id = p_user_id;
  IF NOT FOUND THEN RETURN NULL; END IF;

  IF v_plan = 'pro' THEN
    SELECT starts_at, ends_at INTO v_start, v_end FROM public.ai_pro_quota_period(p_user_id, v_now);
    v_limit := p_pro_limit;
  ELSE
    v_limit := p_free_limit;
  END IF;

  v_used := public.ai_plan_quota_used(p_user_id, v_plan, v_now, v_start, v_end);
  v_committed_used := public.ai_plan_quota_used(p_user_id, v_plan, v_now, v_start, v_end, false);
  SELECT coalesce(sum(available), 0), min(expires_at) INTO v_credit_balance, v_credit_expiry
    FROM public.ai_available_credit_grants(p_user_id, v_now);

  RETURN jsonb_build_object('plan', v_plan, 'used', v_committed_used, 'allowance', v_limit,
    'resetAt', v_end, 'creditBalance', v_credit_balance, 'nearestExpiry', v_credit_expiry,
    'actionsLeft', greatest(v_limit - v_used, 0) + v_credit_balance);
END;
$$;
REVOKE ALL ON FUNCTION public.get_ai_usage_summary(uuid, integer, integer) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_ai_usage_summary(uuid, integer, integer) TO service_role;
