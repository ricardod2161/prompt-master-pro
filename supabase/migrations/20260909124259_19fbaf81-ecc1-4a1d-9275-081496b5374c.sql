REVOKE ALL ON FUNCTION public.add_marketing_credits(uuid, uuid, integer, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.consume_marketing_credit(uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.create_admin_log(text, text, text, jsonb, uuid, uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.create_notification(text, text, text, text, uuid, uuid, text, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.rotate_table_public_token(uuid) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.add_marketing_credits(uuid, uuid, integer, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.consume_marketing_credit(uuid, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.create_admin_log(text, text, text, jsonb, uuid, uuid, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.create_notification(text, text, text, text, uuid, uuid, text, jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public.rotate_table_public_token(uuid) TO service_role;