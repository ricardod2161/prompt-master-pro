DROP POLICY IF EXISTS "Authenticated users can create notifications" ON public.notifications;
CREATE POLICY "Users create notifications for own units" ON public.notifications
FOR INSERT TO authenticated
WITH CHECK (user_id = auth.uid() AND unit_id IS NOT NULL AND public.has_unit_access(auth.uid(), unit_id));

ALTER TABLE public.admin_logs ALTER COLUMN user_id SET DEFAULT auth.uid();
DROP POLICY IF EXISTS "Authenticated can insert logs" ON public.admin_logs;
CREATE POLICY "Users insert own logs" ON public.admin_logs
FOR INSERT TO authenticated
WITH CHECK (user_id = auth.uid() AND (unit_id IS NULL OR public.has_unit_access(auth.uid(), unit_id)));

DROP POLICY IF EXISTS "Allow public insert on leads" ON public.leads;
CREATE POLICY "Public can submit valid leads" ON public.leads
FOR INSERT TO anon, authenticated
WITH CHECK (
  char_length(trim(name)) BETWEEN 1 AND 120
  AND char_length(email) BETWEEN 3 AND 255
  AND email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'
  AND (phone IS NULL OR char_length(phone) <= 30)
  AND (restaurant_name IS NULL OR char_length(restaurant_name) <= 150)
  AND (employee_count IS NULL OR char_length(employee_count) <= 30)
  AND (message IS NULL OR char_length(message) <= 2000)
  AND (status IS NULL OR status = 'new')
);