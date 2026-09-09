GRANT SELECT (id, unit_id, number, status) ON public.tables TO anon;
CREATE POLICY "Anon can read basic table info for QR ordering"
ON public.tables FOR SELECT TO anon USING (true);