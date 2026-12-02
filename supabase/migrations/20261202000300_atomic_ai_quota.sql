CREATE TABLE public.ai_action_usage (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.users (id) ON DELETE CASCADE,
  request_id uuid NOT NULL,
  action text NOT NULL CHECK (action IN (
    'extract_text', 'extract_image', 'analyze_text', 'analyze_image',
    'analyze_share_message', 'suggest_task', 'suggest_batch'
  )),
  plan text NOT NULL CHECK (plan IN ('free', 'pro')),
  units integer NOT NULL CHECK (
    units > 0 AND (action = 'suggest_batch' OR units = 1)
  ),
  status text NOT NULL CHECK (status IN ('reserved', 'confirmed', 'released', 'expired')),
  quota_day date NOT NULL,
  reserved_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL CHECK (expires_at > reserved_at),
  finished_at timestamptz,
  CHECK ((status = 'reserved') = (finished_at IS NULL))
);

ALTER TABLE public.ai_action_usage ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.ai_action_usage FROM PUBLIC, anon, authenticated, service_role;

CREATE TABLE public.ai_action_provider_usage (
  action_usage_id uuid NOT NULL REFERENCES public.ai_action_usage (id) ON DELETE CASCADE,
  call_index smallint NOT NULL CHECK (call_index BETWEEN 1 AND 2),
  model text NOT NULL CHECK (model ~ '^[A-Za-z0-9._:-]{1,128}$'),
  input_tokens bigint CHECK (input_tokens >= 0),
  cached_input_tokens bigint CHECK (cached_input_tokens >= 0 AND cached_input_tokens <= input_tokens),
  output_tokens bigint CHECK (output_tokens >= 0),
  PRIMARY KEY (action_usage_id, call_index)
);

ALTER TABLE public.ai_action_provider_usage ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.ai_action_provider_usage FROM PUBLIC, anon, authenticated, service_role;

CREATE INDEX ai_action_usage_user_day_idx ON public.ai_action_usage (user_id, quota_day);
CREATE INDEX ai_action_usage_reserved_idx ON public.ai_action_usage (user_id, expires_at)
  WHERE status = 'reserved';
CREATE UNIQUE INDEX ai_action_usage_live_request_idx
  ON public.ai_action_usage (user_id, action, request_id)
  WHERE status IN ('reserved', 'confirmed');

CREATE FUNCTION public.reserve_ai_action(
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
  v_extract_count integer;
  v_now timestamptz;
  v_day date;
  v_month_start date;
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

  SELECT CASE WHEN u.plan = 'pro' OR u.subscription_status = 'active' THEN 'pro' ELSE 'free' END,
         greatest(coalesce(u.extract_count, 0), 0)
  INTO v_plan, v_extract_count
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
    v_bucket := 'pro_daily';
    v_limit := p_pro_daily_limit;
    SELECT coalesce(sum(units), 0) INTO v_used FROM public.ai_action_usage
      WHERE user_id = p_user_id AND quota_day = v_day AND status IN ('reserved', 'confirmed');
    IF v_used + p_units <= v_limit AND p_pro_monthly_limit IS NOT NULL THEN
      v_bucket := 'pro_monthly';
      v_limit := p_pro_monthly_limit;
      v_month_start := date_trunc('month', v_day::timestamp)::date;
      SELECT coalesce(sum(units), 0) INTO v_used FROM public.ai_action_usage
        WHERE user_id = p_user_id AND quota_day >= v_month_start
          AND quota_day < (v_month_start + interval '1 month')::date
          AND status IN ('reserved', 'confirmed');
    END IF;
  ELSIF v_suggestion THEN
    v_bucket := 'free_suggestions_daily';
    v_limit := p_free_suggestions_daily_limit;
    SELECT coalesce(sum(units), 0) INTO v_used FROM public.ai_action_usage
      WHERE user_id = p_user_id AND quota_day = v_day AND status IN ('reserved', 'confirmed')
        AND action IN ('suggest_task', 'suggest_batch');
  ELSE
    v_bucket := 'free_lifetime';
    v_limit := p_free_lifetime_limit;
    SELECT v_extract_count + coalesce(sum(units), 0) INTO v_used FROM public.ai_action_usage
      WHERE user_id = p_user_id AND status = 'reserved' AND plan = 'free'
        AND action NOT IN ('suggest_task', 'suggest_batch');
  END IF;

  IF v_used + p_units > v_limit THEN
    RETURN jsonb_build_object('status', 'limited', 'plan', v_plan, 'bucket', v_bucket, 'used', v_used,
      'limit', v_limit, 'remaining', greatest(v_limit - v_used, 0));
  END IF;

  INSERT INTO public.ai_action_usage
    (user_id, request_id, action, plan, units, status, quota_day, reserved_at, expires_at)
  VALUES (p_user_id, p_request_id, p_action, v_plan, p_units, 'reserved', v_day,
          v_now, v_now + p_lease_ms * interval '1 millisecond')
  RETURNING id INTO v_id;
  RETURN jsonb_build_object('status', 'admitted', 'id', v_id);
END;
$$;

REVOKE ALL ON FUNCTION public.reserve_ai_action(uuid, text, uuid, integer, integer, integer, integer, integer, integer)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.reserve_ai_action(uuid, text, uuid, integer, integer, integer, integer, integer, integer) TO service_role;

CREATE FUNCTION public.finish_ai_action(p_user_id uuid, p_id uuid, p_success boolean, p_provider_calls jsonb)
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
BEGIN
  IF p_user_id IS NULL OR p_id IS NULL OR p_success IS NULL THEN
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

      IF v_usage.plan = 'free' AND v_usage.action NOT IN ('suggest_task', 'suggest_batch') THEN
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

REVOKE ALL ON FUNCTION public.finish_ai_action(uuid, uuid, boolean, jsonb)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.finish_ai_action(uuid, uuid, boolean, jsonb) TO service_role;

COMMENT ON COLUMN public.users.extract_count IS
  'Lifetime Free-plan billable AI units, including the pre-quota extraction count.';
COMMENT ON COLUMN public.users.successful_extract_count IS
  'Successful text and image extractions for all plans. Updated on AI quota confirmation.';
COMMENT ON COLUMN public.users.last_extract_at IS
  'Most recent successful text or image extraction for any plan.';

