REVOKE ALL ON FUNCTION public.enforce_table_release_guard() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.enforce_order_session_integrity() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.enforce_bill_payment_session_integrity() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.enforce_outbox_session_integrity() FROM PUBLIC, anon, authenticated;