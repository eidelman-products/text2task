CREATE ROLE anon;
CREATE ROLE authenticated;
CREATE ROLE service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO anon, authenticated, service_role;

CREATE TABLE public.users (
  id uuid PRIMARY KEY,
  plan text DEFAULT 'free',
  subscription_status text DEFAULT 'free',
  extract_count integer DEFAULT 0,
  successful_extract_count integer NOT NULL DEFAULT 0,
  last_extract_at timestamptz,
  creem_subscription_id text
);
CREATE TABLE public.billing_subscriptions (
  user_id uuid PRIMARY KEY REFERENCES public.users(id),
  plan text NOT NULL DEFAULT 'pro',
  provider_subscription_id text,
  current_period_start timestamptz,
  current_period_end timestamptz
);
CREATE TABLE public.creem_webhook_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  resolved_user_id uuid,
  subscription_id text,
  processing_status text,
  webhook_action text,
  current_period_start_at timestamptz,
  current_period_end_at timestamptz,
  provider_state_updated_at timestamptz,
  provider_event_created_at timestamptz
);
