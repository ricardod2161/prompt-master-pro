-- Align unit-logos bucket MIME whitelist with LogoUpload.tsx (remove image/svg+xml)
UPDATE storage.buckets
SET allowed_mime_types = ARRAY['image/jpeg', 'image/png', 'image/webp']
WHERE id = 'unit-logos';
