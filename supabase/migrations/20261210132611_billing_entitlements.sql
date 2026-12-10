BEGIN;

ALTER TABLE public.billing_checkout_attempts
  DROP CONSTRAINT billing_checkout_attempts_intent_check,
  ADD CONSTRAINT billing_checkout_attempts_intent_check CHECK (intent IN ('upgrade_pro', 'credits_100', 'credits_300')),
  ADD COLUMN provider_checkout_id text UNIQUE,
  ADD COLUMN provider_order_id text UNIQUE,
  ADD COLUMN provider_transaction_id text UNIQUE,
  ADD COLUMN provider_subscription_id text UNIQUE,
  ADD COLUMN provider_closed_at timestamptz;

ALTER TABLE public.billing_subscriptions
  ADD COLUMN provider_mode text CHECK (provider_mode IN ('test', 'prod')),
  ADD COLUMN provider_started_at timestamptz,
  ADD COLUMN next_charge_at timestamptz,
  ADD COLUMN last_payment_amount integer CHECK (last_payment_amount >= 0),
  ADD COLUMN last_payment_currency text CHECK (last_payment_currency ~ '^[A-Z]{3}$'),
  ADD CHECK ((last_payment_amount IS NULL) = (last_payment_currency IS NULL));

CREATE TABLE text2task_private.complimentary_pro_grants (
  user_id uuid PRIMARY KEY REFERENCES public.users(id) ON DELETE CASCADE,
  granted_at timestamptz NOT NULL,
  granted_by uuid NOT NULL,
  expires_at timestamptz CHECK (expires_at > granted_at),
  revoked_at timestamptz CHECK (revoked_at >= granted_at),
  revoked_by uuid,
  CHECK ((revoked_at IS NULL) = (revoked_by IS NULL))
);

CREATE TABLE text2task_private.complimentary_pro_audit (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id uuid NOT NULL,
  actor_id uuid NOT NULL,
  action text NOT NULL CHECK (action IN ('grant', 'extend', 'revoke', 'convert')),
  changed_at timestamptz NOT NULL,
  expires_at timestamptz
);
ALTER TABLE text2task_private.complimentary_pro_grants ENABLE ROW LEVEL SECURITY;
ALTER TABLE text2task_private.complimentary_pro_audit ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE text2task_private.complimentary_pro_grants, text2task_private.complimentary_pro_audit
  FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.change_complimentary_pro(
  p_user_id uuid, p_actor_id uuid, p_action text, p_expires_at timestamptz DEFAULT NULL
) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v_now timestamptz := clock_timestamp();
  v_user public.users%ROWTYPE;
  v_grant text2task_private.complimentary_pro_grants%ROWTYPE;
BEGIN
  IF p_actor_id IS NULL OR p_action IS NULL OR p_action NOT IN ('grant', 'extend', 'revoke', 'convert')
    OR (p_expires_at IS NOT NULL AND (NOT isfinite(p_expires_at) OR p_expires_at <= v_now))
    OR (p_action IN ('revoke', 'convert') AND p_expires_at IS NOT NULL) THEN
    RETURN false;
  END IF;

  SELECT * INTO v_user FROM public.users WHERE id = p_user_id FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
  SELECT * INTO v_grant FROM text2task_private.complimentary_pro_grants WHERE user_id = p_user_id;

  IF p_action = 'convert' THEN
    IF EXISTS (SELECT 1 FROM text2task_private.complimentary_pro_audit WHERE user_id = p_user_id AND action = 'convert') THEN
      RETURN true;
    END IF;
    IF v_grant.user_id IS NOT NULL OR v_user.plan IS DISTINCT FROM 'pro'
      OR v_user.creem_customer_id IS NOT NULL OR v_user.creem_subscription_id IS NOT NULL
      OR v_user.billing_last_event_id IS NOT NULL OR v_user.pro_current_period_end IS NOT NULL
      OR EXISTS (SELECT 1 FROM public.billing_subscriptions WHERE user_id = p_user_id)
      OR EXISTS (SELECT 1 FROM public.creem_webhook_events
        WHERE resolved_user_id = p_user_id OR internal_user_id_candidate = p_user_id) THEN
      RETURN false;
    END IF;
    UPDATE public.users SET plan = 'free', subscription_status = NULL,
      pro_started_at = NULL, cancel_at_period_end = false WHERE id = p_user_id;
  END IF;

  IF p_action IN ('grant', 'convert') THEN
    IF v_grant.user_id IS NOT NULL AND v_grant.revoked_at IS NULL
      AND (v_grant.expires_at IS NULL OR v_grant.expires_at > v_now) THEN RETURN false; END IF;
    INSERT INTO text2task_private.complimentary_pro_grants (user_id, granted_at, granted_by, expires_at)
    VALUES (p_user_id, v_now, p_actor_id, p_expires_at)
    ON CONFLICT (user_id) DO UPDATE SET granted_at = excluded.granted_at, granted_by = excluded.granted_by,
      expires_at = excluded.expires_at, revoked_at = NULL, revoked_by = NULL;
  ELSIF p_action = 'extend' THEN
    IF v_grant.revoked_at IS NOT NULL OR v_grant.expires_at IS NULL
      OR (p_expires_at IS NOT NULL AND p_expires_at <= v_grant.expires_at) THEN RETURN false; END IF;
    UPDATE text2task_private.complimentary_pro_grants SET expires_at = p_expires_at WHERE user_id = p_user_id;
  ELSE
    IF v_grant.user_id IS NULL OR v_grant.revoked_at IS NOT NULL THEN RETURN false; END IF;
    UPDATE text2task_private.complimentary_pro_grants SET revoked_at = v_now, revoked_by = p_actor_id
      WHERE user_id = p_user_id;
  END IF;

  INSERT INTO text2task_private.complimentary_pro_audit (user_id, actor_id, action, changed_at, expires_at)
    VALUES (p_user_id, p_actor_id, p_action, v_now,
      CASE WHEN p_action = 'revoke' THEN v_grant.expires_at ELSE p_expires_at END);
  RETURN true;
END;
$$;

-- The signed ledger is the compatibility source until the canonical snapshot is populated.
-- A legacy unlinked Pro marker preserves access until the audited conversion.
CREATE FUNCTION public.resolve_billing_entitlement(p_user_id uuid, p_now timestamptz)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  WITH account AS (
    SELECT u.id, u.creem_subscription_id, u.creem_customer_id,
      (u.plan = 'pro' OR u.subscription_status = 'active') AS legacy_pro,
      u.subscription_status AS legacy_status, u.cancel_at_period_end AS legacy_cancel,
      g.user_id IS NOT NULL AS has_grant,
      g.user_id IS NOT NULL AND g.revoked_at IS NULL
        AND (g.expires_at IS NULL OR p_now < g.expires_at) AS complimentary,
      g.expires_at,
      b.provider_subscription_id IS NOT NULL AS canonical,
      b.plan = 'pro' AND (NOT b.cancel_at_period_end OR b.current_period_end IS NULL
        OR p_now < b.current_period_end) AS canonical_pro,
      b.provider_mode, b.status, b.provider_started_at, b.current_period_start, b.current_period_end,
      b.next_charge_at, b.last_payment_amount, b.last_payment_currency, b.cancel_at_period_end
    FROM public.users u
    LEFT JOIN text2task_private.complimentary_pro_grants g ON g.user_id = u.id
    LEFT JOIN public.billing_subscriptions b ON b.user_id = u.id AND b.provider = 'creem'
      AND b.provider_mode IS NOT NULL
      AND b.provider_subscription_id = u.creem_subscription_id AND b.provider_customer_id = u.creem_customer_id
    WHERE u.id = p_user_id
  ), entitlement AS (
    SELECT a.*,
      CASE
        WHEN a.creem_subscription_id IS NOT NULL AND
          CASE WHEN a.canonical THEN a.canonical_pro ELSE a.legacy_pro END THEN 'paid'
        WHEN a.complimentary THEN 'complimentary'
        WHEN NOT a.has_grant AND a.legacy_pro AND a.creem_subscription_id IS NULL THEN 'legacy'
        ELSE 'free'
      END AS source,
      coalesce(a.status, a.legacy_status) AS effective_status,
      coalesce(a.cancel_at_period_end, a.legacy_cancel, false) AS will_end
    FROM account a
  ), period AS (
    SELECT e.*,
      CASE WHEN e.source = 'paid' AND e.current_period_start <= p_now AND p_now < e.current_period_end
        AND isfinite(e.current_period_start) AND isfinite(e.current_period_end)
        THEN e.current_period_start ELSE old.starts_at END AS starts_at,
      CASE WHEN e.source = 'paid' AND e.current_period_start <= p_now AND p_now < e.current_period_end
        AND isfinite(e.current_period_start) AND isfinite(e.current_period_end)
        THEN e.current_period_end ELSE old.ends_at END AS ends_at
    FROM entitlement e
    LEFT JOIN LATERAL (
      SELECT w.current_period_start_at AS starts_at, w.current_period_end_at AS ends_at
      FROM public.creem_webhook_events w
      WHERE e.source = 'paid' AND w.resolved_user_id = e.id AND w.subscription_id = e.creem_subscription_id
        AND w.processing_status = 'processed'
        AND w.webhook_action IN ('grant_pro', 'trial_pro', 'sync_subscription', 'scheduled_cancel')
        AND isfinite(w.current_period_start_at) AND isfinite(w.current_period_end_at)
        AND w.current_period_start_at <= p_now AND p_now < w.current_period_end_at
      ORDER BY w.provider_state_updated_at DESC, w.provider_event_created_at DESC, w.id
      LIMIT 1
    ) old ON NOT e.canonical OR e.current_period_start IS NULL OR e.current_period_end IS NULL
  )
  SELECT jsonb_build_object(
    'plan', CASE WHEN source = 'free' THEN 'free' ELSE 'pro' END, 'source', source,
    'accessEndsAt', CASE WHEN source = 'complimentary' THEN expires_at WHEN source = 'paid' AND will_end
      THEN coalesce(current_period_end, ends_at) END,
    'periodStart', CASE WHEN source <> 'free' THEN coalesce(starts_at,
      date_trunc('month', p_now AT TIME ZONE 'UTC') AT TIME ZONE 'UTC') END,
    'periodEnd', CASE WHEN source <> 'free' THEN coalesce(ends_at,
      (date_trunc('month', p_now AT TIME ZONE 'UTC') + interval '1 month') AT TIME ZONE 'UTC') END,
    'renewsAt', CASE WHEN source = 'paid' AND NOT will_end AND next_charge_at > p_now
      AND effective_status IN ('active', 'paid', 'trialing') THEN next_charge_at END,
    'startedAt', CASE WHEN source = 'paid' THEN provider_started_at END,
    'lastPaymentAmount', CASE WHEN source = 'paid' THEN last_payment_amount END,
    'lastPaymentCurrency', CASE WHEN source = 'paid' THEN last_payment_currency END,
    'status', CASE WHEN source = 'paid' THEN effective_status END,
    'willEnd', source = 'paid' AND will_end,
    'customerId', CASE WHEN source = 'paid' THEN creem_customer_id END,
    'subscriptionId', CASE WHEN source = 'paid' THEN creem_subscription_id END,
    'mode', provider_mode
  ) FROM period;
$$;

CREATE OR REPLACE FUNCTION public.ai_pro_quota_period(p_user_id uuid, p_now timestamptz)
RETURNS TABLE (starts_at timestamptz, ends_at timestamptz)
LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT (e->>'periodStart')::timestamptz, (e->>'periodEnd')::timestamptz
  FROM (SELECT public.resolve_billing_entitlement(p_user_id, p_now) AS e) result
  WHERE e->>'plan' = 'pro';
$$;

-- Snapshot writes use the same user lock as quota, checkout, and the existing lifecycle processor.
CREATE FUNCTION text2task_private.write_creem_snapshot(
  p_user public.users, p_mode text, p_start timestamptz, p_end timestamptz, p_details jsonb
) RETURNS void LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  v_period_valid boolean := coalesce(isfinite(p_start) AND isfinite(p_end) AND p_start < p_end, false);
  v_started timestamptz := (p_details->>'startedAt')::timestamptz;
  v_next timestamptz := (p_details->>'nextChargeAt')::timestamptz;
  v_amount integer := (p_details->>'lastPaymentAmount')::integer;
  v_currency text := p_details->>'lastPaymentCurrency';
BEGIN
  IF p_mode IS NULL OR p_mode NOT IN ('test', 'prod') OR p_user.creem_customer_id IS NULL
    OR p_user.creem_subscription_id IS NULL THEN RETURN; END IF;

  INSERT INTO public.billing_subscriptions AS b (
    user_id, provider, provider_subscription_id, provider_customer_id, provider_mode, status, plan,
    current_period_start, current_period_end, cancel_at_period_end, provider_started_at, next_charge_at,
    last_payment_amount, last_payment_currency, updated_at
  ) VALUES (
    p_user.id, 'creem', p_user.creem_subscription_id, p_user.creem_customer_id, p_mode,
    p_user.subscription_status, p_user.plan,
    CASE WHEN v_period_valid THEN p_start END, CASE WHEN v_period_valid THEN p_end END,
    coalesce(p_user.cancel_at_period_end, false), v_started,
    CASE WHEN p_user.plan = 'pro' AND NOT coalesce(p_user.cancel_at_period_end, false) THEN v_next END,
    v_amount, v_currency, clock_timestamp()
  )
  ON CONFLICT (user_id) DO UPDATE SET
    provider = excluded.provider, provider_subscription_id = excluded.provider_subscription_id,
    provider_customer_id = excluded.provider_customer_id, provider_mode = excluded.provider_mode,
    status = excluded.status, plan = excluded.plan, cancel_at_period_end = excluded.cancel_at_period_end,
    current_period_start = CASE WHEN v_period_valid THEN p_start
      WHEN b.provider = 'creem' AND b.provider_subscription_id = excluded.provider_subscription_id
        AND b.provider_mode = p_mode THEN b.current_period_start END,
    current_period_end = CASE WHEN v_period_valid THEN p_end
      WHEN b.provider = 'creem' AND b.provider_subscription_id = excluded.provider_subscription_id
        AND b.provider_mode = p_mode THEN b.current_period_end END,
    provider_started_at = coalesce(v_started, CASE WHEN b.provider = 'creem'
      AND b.provider_subscription_id = excluded.provider_subscription_id AND b.provider_mode = p_mode
      THEN b.provider_started_at END),
    next_charge_at = CASE WHEN excluded.plan = 'pro' AND NOT excluded.cancel_at_period_end
      AND excluded.status IN ('active', 'paid', 'trialing') THEN
      CASE WHEN coalesce(p_details, '{}'::jsonb) ? 'nextChargeAt' THEN v_next
        WHEN b.provider = 'creem' AND b.provider_subscription_id = excluded.provider_subscription_id
          AND b.provider_mode = p_mode AND (NOT v_period_valid OR b.current_period_end = p_end)
          THEN b.next_charge_at END END,
    last_payment_amount = coalesce(v_amount, CASE WHEN b.provider = 'creem'
      AND b.provider_subscription_id = excluded.provider_subscription_id AND b.provider_mode = p_mode
      THEN b.last_payment_amount END),
    last_payment_currency = coalesce(v_currency, CASE WHEN b.provider = 'creem'
      AND b.provider_subscription_id = excluded.provider_subscription_id AND b.provider_mode = p_mode
      THEN b.last_payment_currency END),
    updated_at = excluded.updated_at
  WHERE b.provider IS DISTINCT FROM 'creem' OR b.provider_mode IS NULL OR b.provider_mode = p_mode;
END;
$$;

CREATE FUNCTION text2task_private.snapshot_processed_creem_event()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v_user public.users%ROWTYPE;
BEGIN
  SELECT * INTO v_user FROM public.users WHERE id = NEW.resolved_user_id;
  IF v_user.billing_last_event_id = NEW.provider_event_id THEN
    PERFORM text2task_private.write_creem_snapshot(v_user,
      CASE NEW.environment WHEN 'live' THEN 'prod' WHEN 'production' THEN 'prod' ELSE NEW.environment END,
      NEW.current_period_start_at, NEW.current_period_end_at, NULL);
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER billing_snapshot_processed_creem_event
AFTER UPDATE OF processing_status ON public.creem_webhook_events
FOR EACH ROW WHEN (NEW.processing_status = 'processed' AND OLD.processing_status IS DISTINCT FROM 'processed')
EXECUTE FUNCTION text2task_private.snapshot_processed_creem_event();

CREATE TABLE text2task_private.creem_applied_invoices (
  provider_mode text NOT NULL CHECK (provider_mode IN ('test', 'prod')),
  transaction_id text,
  order_id text,
  subscription_id text NOT NULL,
  CHECK (transaction_id IS NOT NULL OR order_id IS NOT NULL),
  UNIQUE (provider_mode, transaction_id),
  UNIQUE (provider_mode, order_id)
);
ALTER TABLE text2task_private.creem_applied_invoices ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON text2task_private.creem_applied_invoices FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.process_creem_billing_event(p_event jsonb, p_details jsonb)
RETURNS TABLE(result_processing_status text, result_reason_code text, result_resolved_user_id uuid)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v_event record;
  v_result record;
  v_user public.users%ROWTYPE;
  v_known text;
  v_reference text;
  v_transaction text := p_details->>'transactionId';
  v_order text := p_details->>'orderId';
BEGIN
  SELECT * INTO v_event FROM jsonb_to_record(p_event) AS e(
    p_provider_event_id text, p_event_type text, p_provider_event_created_at timestamptz,
    p_provider_state_updated_at timestamptz, p_object_id text, p_checkout_id text,
    p_subscription_id text, p_customer_id text, p_product_id text, p_environment text,
    p_creem_request_id text, p_internal_user_id_candidate uuid, p_action text,
    p_subscription_status text, p_cancel_at_period_end boolean, p_current_period_start timestamptz,
    p_current_period_end timestamptz, p_refund_amount numeric, p_amount_paid numeric,
    p_refunded_amount numeric, p_refund_currency text, p_transaction_currency text, p_reason_code text
  );
  IF v_event.p_action = 'grant_pro' AND v_event.p_subscription_id IS NOT NULL
    AND coalesce(v_transaction, v_order) IS NOT NULL THEN
    FOR v_reference IN SELECT ref FROM unnest(array_remove(ARRAY[v_transaction, v_order], NULL)) AS ref ORDER BY ref LOOP
      PERFORM pg_advisory_xact_lock(hashtextextended(v_event.p_environment || ':' || v_reference, 61210));
    END LOOP;
    SELECT i.subscription_id INTO v_known FROM text2task_private.creem_applied_invoices i
    WHERE i.provider_mode = v_event.p_environment AND (i.transaction_id = v_transaction OR i.order_id = v_order)
    ORDER BY (i.subscription_id <> v_event.p_subscription_id) DESC LIMIT 1;
    IF FOUND THEN
      IF v_known <> v_event.p_subscription_id THEN
        RETURN QUERY SELECT 'pending_conflict'::text, 'creem_webhook_provider_id_conflict'::text, NULL::uuid;
      ELSE
        RETURN QUERY SELECT 'duplicate'::text, 'creem_webhook_duplicate'::text, NULL::uuid;
      END IF;
      RETURN;
    END IF;
  END IF;

  SELECT * INTO v_result FROM public.process_creem_webhook_event(
    v_event.p_provider_event_id, v_event.p_event_type, v_event.p_provider_event_created_at,
    v_event.p_provider_state_updated_at, v_event.p_object_id, v_event.p_checkout_id,
    v_event.p_subscription_id, v_event.p_customer_id, v_event.p_product_id, v_event.p_environment,
    v_event.p_creem_request_id, v_event.p_internal_user_id_candidate, v_event.p_action,
    v_event.p_subscription_status, v_event.p_cancel_at_period_end, v_event.p_current_period_start,
    v_event.p_current_period_end, v_event.p_refund_amount, v_event.p_amount_paid,
    v_event.p_refunded_amount, v_event.p_refund_currency, v_event.p_transaction_currency, v_event.p_reason_code
  );
  IF v_result.result_processing_status = 'processed' AND v_event.p_action = 'grant_pro'
    AND v_event.p_subscription_id IS NOT NULL AND coalesce(v_transaction, v_order) IS NOT NULL THEN
    INSERT INTO text2task_private.creem_applied_invoices (provider_mode, transaction_id, order_id, subscription_id)
    VALUES (v_event.p_environment, v_transaction, v_order, v_event.p_subscription_id);
  END IF;
  IF v_result.result_processing_status = 'processed' AND p_details IS NOT NULL THEN
    SELECT * INTO v_user FROM public.users WHERE id = v_result.result_resolved_user_id;
    IF v_user.billing_last_event_id = v_event.p_provider_event_id THEN
      PERFORM text2task_private.write_creem_snapshot(v_user, v_event.p_environment,
        v_event.p_current_period_start, v_event.p_current_period_end, p_details);
    END IF;
  END IF;
  RETURN QUERY SELECT v_result.result_processing_status, v_result.result_reason_code, v_result.result_resolved_user_id;
END;
$$;


ALTER TABLE public.billing_checkout_attempts
  ADD COLUMN provider_mode text CHECK (provider_mode IN ('test', 'prod'));

CREATE OR REPLACE FUNCTION public.claim_billing_checkout_attempt(
  p_user_id uuid, p_intent text, p_ttl_seconds integer DEFAULT 1800, p_lease_seconds integer DEFAULT 120
) RETURNS TABLE(attempt_id uuid, creem_request_id text, checkout_url text, status text,
  lease_token uuid, should_create_checkout boolean, expires_at timestamptz)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v_now timestamptz := clock_timestamp();
  v_attempt public.billing_checkout_attempts%ROWTYPE;
BEGIN
  IF p_user_id IS NULL OR p_intent IS NULL OR p_intent NOT IN ('upgrade_pro', 'credits_100', 'credits_300')
    OR p_ttl_seconds IS NULL OR p_ttl_seconds NOT BETWEEN 60 AND 3600
    OR p_lease_seconds IS NULL OR p_lease_seconds NOT BETWEEN 15 AND least(600, p_ttl_seconds) THEN
    RAISE EXCEPTION 'Invalid billing checkout claim';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(p_user_id::text || ':' || p_intent, 0));
  PERFORM 1 FROM public.users WHERE id = p_user_id FOR UPDATE;
  IF NOT FOUND THEN RETURN; END IF;

  IF (p_intent = 'upgrade_pro' AND public.resolve_billing_entitlement(p_user_id, v_now)->>'plan' = 'pro')
    OR (p_intent <> 'upgrade_pro' AND public.resolve_billing_entitlement(p_user_id, v_now)->>'source' = 'complimentary') THEN
    RETURN QUERY SELECT NULL::uuid, NULL::text, NULL::text, 'already_pro'::text, NULL::uuid, false, NULL::timestamptz;
    RETURN;
  END IF;

  SELECT a.* INTO v_attempt FROM public.billing_checkout_attempts a
  WHERE a.user_id = p_user_id AND a.intent = p_intent AND a.provider_closed_at IS NULL
    AND (a.status IN ('creating', 'checkout_created')
      OR (a.status IN ('expired', 'completed') AND a.provider_order_id IS NULL AND a.checkout_url IS NOT NULL))
  ORDER BY a.created_at DESC, a.id DESC LIMIT 1;

  IF FOUND THEN
    RETURN QUERY SELECT v_attempt.id, v_attempt.creem_request_id, v_attempt.checkout_url, v_attempt.status,
      NULL::uuid, false, v_attempt.expires_at;
    RETURN;
  END IF;

  INSERT INTO public.billing_checkout_attempts (user_id, intent, status, creem_request_id, lease_token, lease_expires_at, expires_at)
  VALUES (p_user_id, p_intent, 'creating', 'billing-' || gen_random_uuid()::text, gen_random_uuid(),
    v_now + make_interval(secs => p_lease_seconds), v_now + make_interval(secs => p_ttl_seconds))
  RETURNING * INTO v_attempt;

  RETURN QUERY SELECT v_attempt.id, v_attempt.creem_request_id, v_attempt.checkout_url, v_attempt.status,
    v_attempt.lease_token, true, v_attempt.expires_at;
END;
$$;

CREATE FUNCTION public.record_creem_checkout(
  p_attempt_id uuid, p_lease_token uuid, p_checkout_id text, p_checkout_url text, p_mode text
) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  IF p_checkout_id IS NULL OR p_checkout_id !~ '^chk?_[A-Za-z0-9_-]{1,160}$'
    OR p_checkout_url IS NULL OR p_checkout_url !~ '^https://[^[:space:]]+$'
    OR p_mode IS NULL OR p_mode NOT IN ('test', 'prod') THEN RETURN false; END IF;

  UPDATE public.billing_checkout_attempts a
  SET provider_checkout_id = p_checkout_id, provider_mode = p_mode,
    checkout_url = p_checkout_url, status = 'checkout_created', updated_at = now(),
    lease_token = NULL, lease_expires_at = NULL
  WHERE a.id = p_attempt_id AND a.status = 'creating' AND a.lease_token = p_lease_token;
  IF FOUND THEN RETURN true; END IF;
  -- A signed delivery can finish the attempt before the creation response returns.
  RETURN EXISTS (SELECT 1 FROM public.billing_checkout_attempts a WHERE a.id = p_attempt_id
    AND a.status = 'completed' AND a.provider_checkout_id = p_checkout_id AND a.provider_mode = p_mode);
END;
$$;

CREATE FUNCTION public.close_creem_checkout(p_user_id uuid, p_request_id text, p_checkout_id text, p_mode text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  UPDATE public.billing_checkout_attempts a
  SET provider_closed_at = clock_timestamp(), provider_checkout_id = p_checkout_id, provider_mode = p_mode,
    status = 'expired', updated_at = now(), lease_token = NULL, lease_expires_at = NULL
  WHERE a.user_id = p_user_id AND a.creem_request_id = p_request_id
    AND (a.provider_checkout_id IS NULL OR a.provider_checkout_id = p_checkout_id)
    AND (a.provider_mode IS NULL OR a.provider_mode = p_mode)
    AND a.provider_order_id IS NULL AND a.provider_closed_at IS NULL;
  RETURN FOUND;
END;
$$;

CREATE FUNCTION public.finalize_creem_pro_checkout(
  p_user_id uuid, p_request_id text, p_checkout_id text, p_order_id text, p_transaction_id text,
  p_subscription_id text, p_customer_id text, p_product_id text, p_mode text,
  p_paid_at timestamptz, p_state_at timestamptz, p_status text,
  p_start timestamptz, p_end timestamptz, p_details jsonb
) RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v_user public.users%ROWTYPE;
  v_attempt public.billing_checkout_attempts%ROWTYPE;
  v_result record;
  v_reference text;
BEGIN
  IF p_user_id IS NULL OR p_request_id IS NULL OR p_checkout_id IS NULL OR p_order_id IS NULL
    OR p_transaction_id IS NULL OR p_subscription_id IS NULL OR p_customer_id IS NULL
    OR p_product_id IS NULL OR p_mode IS NULL OR p_mode NOT IN ('test', 'prod')
    OR p_status IS NULL OR p_status NOT IN ('active', 'paid', 'scheduled_cancel')
    OR p_paid_at IS NULL OR NOT isfinite(p_paid_at) OR p_state_at IS NULL OR NOT isfinite(p_state_at)
    OR p_start IS NULL OR p_end IS NULL OR NOT isfinite(p_start) OR NOT isfinite(p_end)
    OR p_start >= p_end OR p_start > clock_timestamp() OR p_end <= clock_timestamp() THEN
    RETURN 'rejected';
  END IF;

  -- Share payment-reference locks with signed subscription.paid delivery.
  FOR v_reference IN SELECT ref FROM unnest(ARRAY[p_transaction_id, p_order_id]) AS ref ORDER BY ref LOOP
    PERFORM pg_advisory_xact_lock(hashtextextended(p_mode || ':' || v_reference, 61210));
  END LOOP;
  IF EXISTS (SELECT 1 FROM text2task_private.creem_applied_invoices i WHERE i.provider_mode = p_mode
    AND (i.transaction_id = p_transaction_id OR i.order_id = p_order_id)
    AND (i.subscription_id <> p_subscription_id
      OR (i.transaction_id IS NOT NULL AND i.transaction_id <> p_transaction_id)
      OR (i.order_id IS NOT NULL AND i.order_id <> p_order_id))) THEN RETURN 'rejected'; END IF;

  -- The webhook takes the same profile lock before changing provider state.
  SELECT * INTO v_user FROM public.users WHERE id = p_user_id FOR UPDATE;
  IF NOT FOUND THEN RETURN 'rejected'; END IF;
  SELECT * INTO v_attempt FROM public.billing_checkout_attempts
    WHERE user_id = p_user_id AND creem_request_id = p_request_id AND intent = 'upgrade_pro' FOR UPDATE;
  IF NOT FOUND OR v_attempt.provider_closed_at IS NOT NULL
    OR (v_attempt.provider_mode IS NOT NULL AND v_attempt.provider_mode <> p_mode)
    OR (v_attempt.provider_checkout_id IS NOT NULL AND v_attempt.provider_checkout_id <> p_checkout_id)
    OR (v_attempt.provider_order_id IS NOT NULL AND v_attempt.provider_order_id <> p_order_id)
    OR (v_attempt.provider_transaction_id IS NOT NULL AND v_attempt.provider_transaction_id <> p_transaction_id)
    OR (v_attempt.provider_subscription_id IS NOT NULL AND v_attempt.provider_subscription_id <> p_subscription_id)
    OR (v_user.creem_customer_id IS NOT NULL AND v_user.creem_customer_id <> p_customer_id)
    OR EXISTS (SELECT 1 FROM public.billing_checkout_attempts a WHERE a.id <> v_attempt.id
      AND (a.provider_checkout_id = p_checkout_id OR a.provider_order_id = p_order_id
        OR a.provider_transaction_id = p_transaction_id OR a.provider_subscription_id = p_subscription_id)) THEN
    RETURN 'rejected';
  END IF;

  IF v_user.creem_subscription_id IS NOT NULL AND v_user.creem_subscription_id <> p_subscription_id
    AND (v_user.plan = 'pro' OR v_user.billing_last_state_updated_at >= p_paid_at) THEN
    RETURN 'rejected';
  END IF;

  -- A paid checkout can activate an unprovisioned account. An established
  -- subscription's renewal and terminal state belong to the lifecycle ledger.
  IF v_user.plan <> 'pro' AND NOT EXISTS (
    SELECT 1 FROM public.creem_webhook_events w
    WHERE (w.subscription_id = p_subscription_id OR w.checkout_id = p_checkout_id)
      AND w.environment IN (p_mode, CASE WHEN p_mode = 'prod' THEN 'live' ELSE p_mode END)
      AND w.processing_status NOT IN ('ignored', 'stale', 'duplicate')
      AND w.webhook_action IN ('refund_downgrade', 'dispute_downgrade', 'pending_review')
  ) AND (
    v_user.billing_last_action IS NULL
    OR (v_user.creem_subscription_id = p_subscription_id AND v_user.billing_last_action = 'sync_subscription'
        AND v_user.subscription_status IN ('active_sync_only', 'active')
        AND v_user.billing_last_state_updated_at <= p_state_at
        AND NOT EXISTS (SELECT 1 FROM public.creem_webhook_events w WHERE w.resolved_user_id = p_user_id
          AND w.subscription_id = p_subscription_id AND w.processing_status IN ('processed', 'pending_review')
          AND w.webhook_action IN ('refund_downgrade', 'dispute_downgrade', 'downgrade_free', 'pending_review')))
    OR (v_user.creem_subscription_id IS DISTINCT FROM p_subscription_id AND v_user.billing_last_state_updated_at < p_paid_at)
  ) THEN
    IF v_user.billing_last_action = 'sync_subscription' AND v_user.billing_last_state_updated_at = p_state_at
      AND v_user.creem_subscription_id = p_subscription_id THEN
      -- Promote an active-sync-only profile at the same provider version.
      UPDATE public.users SET plan = 'pro', subscription_status = p_status,
        cancel_at_period_end = p_status = 'scheduled_cancel',
        pro_started_at = coalesce(pro_started_at, now()), pro_current_period_end = p_end,
        billing_updated_at = now() WHERE id = p_user_id;
    ELSE
      SELECT * INTO v_result FROM public.process_creem_webhook_event(
        'verified-checkout:' || p_checkout_id, 'checkout.verified', p_paid_at, p_state_at,
        p_checkout_id, p_checkout_id, p_subscription_id, p_customer_id, p_product_id, p_mode,
        p_request_id, p_user_id, 'grant_pro', p_status, p_status = 'scheduled_cancel', p_start, p_end,
        NULL, NULL, NULL, NULL, NULL, 'creem_webhook_processed'
      );
      IF v_result.result_processing_status NOT IN ('processed', 'duplicate') THEN RETURN 'pending'; END IF;
      IF p_status = 'scheduled_cancel' AND v_result.result_processing_status = 'processed' THEN
        UPDATE public.users SET cancel_at_period_end = true WHERE id = p_user_id;
      END IF;
    END IF;
    SELECT * INTO v_user FROM public.users WHERE id = p_user_id;
    IF v_user.plan = 'pro' AND v_user.creem_subscription_id = p_subscription_id THEN
      PERFORM text2task_private.write_creem_snapshot(v_user, p_mode, p_start, p_end, p_details);
    END IF;
  ELSIF v_user.plan = 'pro' AND v_user.creem_subscription_id = p_subscription_id
    AND v_user.creem_customer_id = p_customer_id AND v_user.billing_last_state_updated_at <= p_state_at
    AND v_user.pro_current_period_end = p_end
    AND (v_user.subscription_status IN ('paid', 'active') AND p_status IN ('paid', 'active')
      OR v_user.subscription_status = 'scheduled_cancel' AND p_status = 'scheduled_cancel') THEN
    -- Signed delivery may have won with a sparse snapshot. Fill provider fields
    -- only for its exact cycle and leave all established dates and state intact.
    UPDATE public.billing_subscriptions b
    SET provider_started_at = coalesce(b.provider_started_at, (p_details->>'startedAt')::timestamptz),
      next_charge_at = CASE WHEN NOT b.cancel_at_period_end
        THEN coalesce(b.next_charge_at, (p_details->>'nextChargeAt')::timestamptz) END,
      last_payment_amount = coalesce(b.last_payment_amount, (p_details->>'lastPaymentAmount')::integer),
      last_payment_currency = coalesce(b.last_payment_currency, p_details->>'lastPaymentCurrency')
    WHERE b.user_id = p_user_id AND b.provider = 'creem' AND b.provider_mode = p_mode
      AND b.provider_subscription_id = p_subscription_id AND b.provider_customer_id = p_customer_id
      AND b.current_period_start = p_start AND b.current_period_end = p_end;
    IF NOT FOUND AND NOT EXISTS (SELECT 1 FROM public.billing_subscriptions b WHERE b.user_id = p_user_id) THEN
      PERFORM text2task_private.write_creem_snapshot(v_user, p_mode, p_start, p_end, p_details);
    END IF;
  END IF;

  INSERT INTO text2task_private.creem_applied_invoices (provider_mode, transaction_id, order_id, subscription_id)
  VALUES (p_mode, p_transaction_id, p_order_id, p_subscription_id) ON CONFLICT DO NOTHING;

  -- Bind stable identities even when a signed lifecycle event won the race.
  UPDATE public.billing_checkout_attempts
  SET provider_checkout_id = p_checkout_id, provider_order_id = p_order_id,
    provider_transaction_id = p_transaction_id, provider_subscription_id = p_subscription_id, provider_mode = p_mode,
    status = 'completed', completed_at = coalesce(completed_at, now()), updated_at = now(),
    lease_token = NULL, lease_expires_at = NULL
  WHERE id = v_attempt.id AND provider_order_id IS NULL;
  RETURN CASE WHEN v_user.plan = 'pro' AND v_user.creem_subscription_id = p_subscription_id
    AND v_user.creem_customer_id = p_customer_id THEN 'confirmed' ELSE 'closed' END;
END;
$$;

CREATE OR REPLACE FUNCTION public.process_ai_credit_payment(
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
     OR (p_checkout_id IS NOT NULL AND p_checkout_id !~ '^chk?_[A-Za-z0-9_-]{1,160}$')
     OR (p_transaction_id IS NOT NULL AND p_transaction_id !~ '^(tran|txn|tx)_[A-Za-z0-9_-]{1,160}$')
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

CREATE FUNCTION public.finalize_creem_credit_checkout(
  p_user_id uuid, p_request_id text, p_pack text, p_checkout_id text, p_order_id text,
  p_transaction_id text, p_purchased_at timestamptz, p_mode text
) RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v_attempt public.billing_checkout_attempts%ROWTYPE;
  v_result text;
BEGIN
  SELECT * INTO v_attempt FROM public.billing_checkout_attempts WHERE creem_request_id = p_request_id;
  IF FOUND AND (
    v_attempt.user_id <> p_user_id OR v_attempt.intent <> p_pack OR v_attempt.provider_closed_at IS NOT NULL
    OR (v_attempt.provider_mode IS NOT NULL AND v_attempt.provider_mode <> p_mode)
    OR (v_attempt.provider_checkout_id IS NOT NULL AND v_attempt.provider_checkout_id <> p_checkout_id)
  ) THEN RETURN 'rejected'; END IF;

  v_result := public.process_ai_credit_payment(
    p_order_id, p_checkout_id, p_transaction_id, false, p_user_id, p_pack, p_purchased_at);
  IF v_attempt.id IS NOT NULL AND v_result IN ('active', 'duplicate', 'refunded') THEN
    UPDATE public.billing_checkout_attempts SET provider_checkout_id = p_checkout_id,
      provider_order_id = p_order_id, provider_transaction_id = p_transaction_id, provider_mode = p_mode,
      status = 'completed', completed_at = coalesce(completed_at, now()), updated_at = now(),
      lease_token = NULL, lease_expires_at = NULL
    WHERE id = v_attempt.id AND provider_closed_at IS NULL AND
      (provider_checkout_id IS NULL OR provider_checkout_id = p_checkout_id) AND
      (provider_mode IS NULL OR provider_mode = p_mode);
    IF NOT FOUND THEN RAISE EXCEPTION 'Conflicting credit checkout attempt'; END IF;
  END IF;
  IF v_result = 'duplicate' AND EXISTS (
    SELECT 1 FROM public.ai_credit_grants WHERE creem_order_id = p_order_id AND status = 'refunded'
  ) THEN RETURN 'refunded'; END IF;
  RETURN v_result;
END;
$$;


-- Legacy readers can continue to enforce the verified event window until backfill.
-- Backfill is CAS-protected against a signed event arriving during API verification.
CREATE FUNCTION public.creem_backfill_candidates(p_after uuid DEFAULT NULL)
RETURNS TABLE(user_id uuid, customer_id text, subscription_id text, last_event_id text,
  corroborated boolean, has_snapshot boolean, snapshot_conflict boolean, status text, cancels boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT u.id, u.creem_customer_id, u.creem_subscription_id, u.billing_last_event_id,
    EXISTS (SELECT 1 FROM public.creem_webhook_events e
      WHERE e.resolved_user_id = u.id AND e.internal_user_id_candidate = u.id
        AND e.subscription_id = u.creem_subscription_id AND e.customer_id = u.creem_customer_id
        AND e.processing_status = 'processed' AND e.webhook_action IN ('grant_pro', 'trial_pro', 'sync_subscription')),
    EXISTS (SELECT 1 FROM public.billing_subscriptions b WHERE b.user_id = u.id AND b.provider = 'creem'
      AND b.provider_subscription_id = u.creem_subscription_id AND b.provider_customer_id = u.creem_customer_id
      AND b.provider_mode IS NOT NULL AND b.current_period_start <= now() AND b.current_period_end > now()
      AND b.provider_started_at IS NOT NULL AND (b.next_charge_at IS NOT NULL OR b.cancel_at_period_end)),
    EXISTS (SELECT 1 FROM public.billing_subscriptions b WHERE b.user_id = u.id
      AND (b.provider IS DISTINCT FROM 'creem' OR b.provider_subscription_id IS DISTINCT FROM u.creem_subscription_id
        OR b.provider_customer_id IS DISTINCT FROM u.creem_customer_id)),
    u.subscription_status, (coalesce(u.cancel_at_period_end, false) OR coalesce(u.subscription_status = 'scheduled_cancel', false))
  FROM public.users u WHERE u.plan = 'pro' AND u.creem_subscription_id IS NOT NULL
    AND (p_after IS NULL OR u.id > p_after)
  ORDER BY u.id LIMIT 200;
$$;

CREATE FUNCTION public.backfill_creem_snapshot(
  p_user_id uuid, p_customer_id text, p_subscription_id text, p_last_event_id text,
  p_mode text, p_status text, p_start timestamptz, p_end timestamptz, p_details jsonb
) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v_user public.users%ROWTYPE;
  v_existing public.billing_subscriptions%ROWTYPE;
BEGIN
  SELECT * INTO v_user FROM public.users WHERE id = p_user_id FOR UPDATE;
  IF NOT FOUND OR v_user.plan <> 'pro' OR p_customer_id IS NULL OR p_subscription_id IS NULL
    OR v_user.creem_customer_id IS DISTINCT FROM p_customer_id
    OR v_user.creem_subscription_id IS DISTINCT FROM p_subscription_id
    OR v_user.billing_last_event_id IS DISTINCT FROM p_last_event_id
    OR p_mode IS NULL OR p_mode NOT IN ('test', 'prod')
    OR p_status IS NULL OR p_status NOT IN ('active', 'paid', 'trialing', 'scheduled_cancel')
    OR coalesce(v_user.subscription_status, '') NOT IN ('active', 'paid', 'trialing', 'scheduled_cancel')
    OR (p_status = 'scheduled_cancel') IS DISTINCT FROM
      (coalesce(v_user.cancel_at_period_end, false) OR v_user.subscription_status = 'scheduled_cancel')
    OR (p_status = 'trialing') IS DISTINCT FROM (v_user.subscription_status = 'trialing')
    OR p_start IS NULL OR p_end IS NULL OR NOT isfinite(p_start) OR NOT isfinite(p_end)
    OR p_start > statement_timestamp() OR statement_timestamp() >= p_end THEN RETURN false; END IF;

  SELECT * INTO v_existing FROM public.billing_subscriptions WHERE user_id = p_user_id FOR UPDATE;
  IF FOUND AND (v_existing.provider IS DISTINCT FROM 'creem'
    OR v_existing.provider_subscription_id IS DISTINCT FROM p_subscription_id
    OR v_existing.provider_customer_id IS DISTINCT FROM p_customer_id
    OR (v_existing.provider_mode IS NOT NULL AND v_existing.provider_mode <> p_mode)
    OR v_existing.current_period_end > p_end) THEN RETURN false; END IF;

  PERFORM text2task_private.write_creem_snapshot(v_user, p_mode, p_start, p_end, p_details);
  RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION
  text2task_private.write_creem_snapshot(public.users, text, timestamptz, timestamptz, jsonb),
  text2task_private.snapshot_processed_creem_event()
  FROM PUBLIC, anon, authenticated, service_role;

REVOKE ALL ON FUNCTION
  public.change_complimentary_pro(uuid, uuid, text, timestamptz),
  public.resolve_billing_entitlement(uuid, timestamptz),
  public.record_creem_checkout(uuid, uuid, text, text, text),
  public.close_creem_checkout(uuid, text, text, text),
  public.process_creem_billing_event(jsonb, jsonb),
  public.finalize_creem_pro_checkout(uuid, text, text, text, text, text, text, text, text, timestamptz, timestamptz, text, timestamptz, timestamptz, jsonb),
  public.finalize_creem_credit_checkout(uuid, text, text, text, text, text, timestamptz, text),
  public.creem_backfill_candidates(uuid),
  public.backfill_creem_snapshot(uuid, text, text, text, text, text, timestamptz, timestamptz, jsonb)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION
  public.change_complimentary_pro(uuid, uuid, text, timestamptz),
  public.resolve_billing_entitlement(uuid, timestamptz),
  public.record_creem_checkout(uuid, uuid, text, text, text),
  public.close_creem_checkout(uuid, text, text, text),
  public.process_creem_billing_event(jsonb, jsonb),
  public.finalize_creem_pro_checkout(uuid, text, text, text, text, text, text, text, text, timestamptz, timestamptz, text, timestamptz, timestamptz, jsonb),
  public.finalize_creem_credit_checkout(uuid, text, text, text, text, text, timestamptz, text),
  public.creem_backfill_candidates(uuid),
  public.backfill_creem_snapshot(uuid, text, text, text, text, text, timestamptz, timestamptz, jsonb)
  TO service_role;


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

  PERFORM 1 FROM public.users AS u WHERE u.id = p_user_id FOR NO KEY UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('status', 'missing_user');
  END IF;

  v_now := clock_timestamp();
  v_plan := public.resolve_billing_entitlement(p_user_id, v_now)->>'plan';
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

CREATE OR REPLACE FUNCTION public.get_ai_usage_summary(p_user_id uuid, p_free_limit integer, p_pro_limit integer)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
DECLARE
  v_now timestamptz := statement_timestamp();
  v_plan text;
  v_entitlement jsonb;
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

  v_entitlement := public.resolve_billing_entitlement(p_user_id, v_now);
  IF v_entitlement IS NULL THEN RETURN NULL; END IF;
  v_plan := v_entitlement->>'plan';

  IF v_plan = 'pro' THEN
    v_start := (v_entitlement->>'periodStart')::timestamptz;
    v_end := (v_entitlement->>'periodEnd')::timestamptz;
    v_limit := p_pro_limit;
  ELSE
    v_limit := p_free_limit;
  END IF;

  v_used := public.ai_plan_quota_used(p_user_id, v_plan, v_now, v_start, v_end);
  v_committed_used := public.ai_plan_quota_used(p_user_id, v_plan, v_now, v_start, v_end, false);
  SELECT coalesce(sum(available), 0), min(expires_at) INTO v_credit_balance, v_credit_expiry
    FROM public.ai_available_credit_grants(p_user_id, v_now);

  RETURN jsonb_build_object('plan', v_plan, 'used', v_committed_used, 'allowance', v_limit,
    'source', v_entitlement->'source', 'renewsAt', v_entitlement->'renewsAt',
    'accessEndsAt', v_entitlement->'accessEndsAt', 'billingMode', v_entitlement->'mode',
    'resetAt', v_end, 'creditBalance', v_credit_balance, 'nearestExpiry', v_credit_expiry,
    'actionsLeft', greatest(v_limit - v_used, 0) + v_credit_balance);
END;
$$;

COMMIT;
