-- Synced production migrations (29/12/2026):
-- 1) Asaas billing columns + webhook ledger + transactional RPC
-- 2) Checkout atomic lock + cancel_at_period_end + 2-phase AI credit reservation
-- 3) P1 security hardening (search_path, EXECUTE revokes, bucket limits & MIME, storage listing, leads RLS)
-- 4) P2 performance core indexes
-- Applied directly to project smskuyuwgrgyuqypjvan on 29/12/2026.
ALTER TABLE public.owner_plans
  ADD COLUMN IF NOT EXISTS billing_provider text NOT NULL DEFAULT 'asaas',
  ADD COLUMN IF NOT EXISTS asaas_customer_id text,
  ADD COLUMN IF NOT EXISTS asaas_subscription_id text,
  ADD COLUMN IF NOT EXISTS asaas_last_event_at timestamptz,
  ADD COLUMN IF NOT EXISTS cancel_at_period_end boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS checkout_lock_until timestamptz,
  ADD COLUMN IF NOT EXISTS checkout_lock_id uuid;
