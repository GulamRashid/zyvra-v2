REVOKE EXECUTE ON FUNCTION public.admin_verify_payment_order(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_verify_payment_order(uuid) TO authenticated;

REVOKE EXECUTE ON FUNCTION public.get_ai_guru_quota(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_ai_guru_quota(uuid) TO authenticated, service_role;
