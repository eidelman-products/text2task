BEGIN;

-- An attempt with a stored provider checkout id is reconciled with Creem before
-- reuse. One without an id cannot be reconciled (attempts created by earlier app
-- versions, or a create call that timed out before Creem returned an id), so it
-- keeps the original TTL: it expires, and a stale creation lease is re-leased.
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

  -- provider_closed_at stays NULL so a verified late return can still finalize.
  UPDATE public.billing_checkout_attempts a
  SET status = 'expired', updated_at = v_now, lease_token = NULL, lease_expires_at = NULL
  WHERE a.user_id = p_user_id AND a.intent = p_intent AND a.provider_checkout_id IS NULL
    AND a.status IN ('creating', 'checkout_created') AND a.expires_at <= v_now;

  SELECT a.* INTO v_attempt FROM public.billing_checkout_attempts a
  WHERE a.user_id = p_user_id AND a.intent = p_intent AND a.provider_closed_at IS NULL
    AND (
      (a.provider_checkout_id IS NOT NULL AND (a.status IN ('creating', 'checkout_created')
        OR (a.status IN ('expired', 'completed') AND a.provider_order_id IS NULL AND a.checkout_url IS NOT NULL)))
      OR (a.provider_checkout_id IS NULL AND a.status = 'checkout_created'
        AND nullif(btrim(a.checkout_url), '') IS NOT NULL)
      OR (a.provider_checkout_id IS NULL AND a.status = 'creating'
        AND a.lease_token IS NOT NULL AND a.lease_expires_at > v_now)
    )
  ORDER BY a.created_at DESC, a.id DESC LIMIT 1;

  IF FOUND THEN
    RETURN QUERY SELECT v_attempt.id, v_attempt.creem_request_id, v_attempt.checkout_url, v_attempt.status,
      NULL::uuid, false, v_attempt.expires_at;
    RETURN;
  END IF;

  SELECT a.* INTO v_attempt FROM public.billing_checkout_attempts a
  WHERE a.user_id = p_user_id AND a.intent = p_intent AND a.provider_checkout_id IS NULL
    AND a.provider_closed_at IS NULL AND a.status = 'creating' AND a.expires_at > v_now
    AND (a.lease_token IS NULL OR a.lease_expires_at IS NULL OR a.lease_expires_at <= v_now)
  ORDER BY a.created_at ASC, a.id ASC LIMIT 1
  FOR UPDATE;

  IF FOUND THEN
    UPDATE public.billing_checkout_attempts a
    SET lease_token = gen_random_uuid(), lease_expires_at = v_now + make_interval(secs => p_lease_seconds),
      updated_at = v_now
    WHERE a.id = v_attempt.id
    RETURNING a.* INTO v_attempt;
    RETURN QUERY SELECT v_attempt.id, v_attempt.creem_request_id, v_attempt.checkout_url, v_attempt.status,
      v_attempt.lease_token, true, v_attempt.expires_at;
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

COMMIT;
