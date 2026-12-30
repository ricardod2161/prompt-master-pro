-- =============================================================================
-- Chronological Baseline: owner_plans & asaas_webhook_events
-- Placed BEFORE 20261227212000_commercial_audit_followup.sql so clean empty-DB
-- rebuilds succeed in strict chronological order while remaining 100% idempotent
-- on already-provisioned environments.
-- =============================================================================

CREATE TABLE IF NOT EXISTS public.owner_plans (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  tier text NOT NULL DEFAULT 'starter',
  status text NOT NULL DEFAULT 'trialing',
  extra_units integer NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now(),
  stripe_customer_id text,
  stripe_subscription_id text,
  stripe_event_created_at bigint NOT NULL DEFAULT 0,
  current_period_end timestamptz,
  billing_provider text NOT NULL DEFAULT 'asaas',
  asaas_customer_id text,
  asaas_subscription_id text,
  asaas_last_event_at timestamptz,
  cancel_at_period_end boolean NOT NULL DEFAULT false,
  checkout_lock_until timestamptz,
  checkout_lock_id uuid
);

ALTER TABLE public.owner_plans ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'owner_plans' AND policyname = 'owner_plans_select_own'
  ) THEN
    CREATE POLICY owner_plans_select_own ON public.owner_plans
      FOR SELECT TO authenticated
      USING ((SELECT auth.uid()) = user_id);
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_owner_plans_asaas_sub
  ON public.owner_plans (asaas_subscription_id)
  WHERE asaas_subscription_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.asaas_webhook_events (
  event_id text PRIMARY KEY,
  event_type text NOT NULL,
  payment_id text,
  subscription_id text,
  user_id uuid,
  status text NOT NULL DEFAULT 'processed',
  processed_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.asaas_webhook_events ENABLE ROW LEVEL SECURITY;
