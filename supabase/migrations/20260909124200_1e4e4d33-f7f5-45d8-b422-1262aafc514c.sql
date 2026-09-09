DROP POLICY IF EXISTS "Users can delete tables" ON public.tables;
DROP POLICY IF EXISTS "Users can insert tables" ON public.tables;
DROP POLICY IF EXISTS "Users can only access tables from their units" ON public.tables;
DROP POLICY IF EXISTS "Users can update tables" ON public.tables;
DROP POLICY IF EXISTS "Users can view tables" ON public.tables;

CREATE POLICY "Staff can view tables" ON public.tables
FOR SELECT TO authenticated
USING (has_unit_access(auth.uid(), unit_id));

CREATE POLICY "Staff can insert tables" ON public.tables
FOR INSERT TO authenticated
WITH CHECK (has_unit_access(auth.uid(), unit_id));

CREATE POLICY "Staff can update tables" ON public.tables
FOR UPDATE TO authenticated
USING (has_unit_access(auth.uid(), unit_id))
WITH CHECK (has_unit_access(auth.uid(), unit_id));

CREATE POLICY "Staff can delete tables" ON public.tables
FOR DELETE TO authenticated
USING (has_unit_access(auth.uid(), unit_id));