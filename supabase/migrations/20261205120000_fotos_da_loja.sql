-- Fotos da loja física (Home "Nossa loja"). O dono envia pelo Admin
-- (Configurações › Loja física); a foto é otimizada no navegador (WebP) e
-- guardada no bucket público `loja`. Sem foto, a Home mostra um cartão com
-- endereço — nunca uma imagem inventada.
CREATE TABLE IF NOT EXISTS public.store_photos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  path_main text NOT NULL,
  path_card text NOT NULL,
  width integer,
  height integer,
  caption text,
  position integer NOT NULL DEFAULT 0,
  active boolean NOT NULL DEFAULT true,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT store_photos_caption_len CHECK (caption IS NULL OR char_length(caption) <= 120)
);
CREATE INDEX IF NOT EXISTS store_photos_order_idx ON public.store_photos (active, position, created_at);

ALTER TABLE public.store_photos ENABLE ROW LEVEL SECURITY;
-- visitante (anon) não pode chamar is_staff: regra separada
CREATE POLICY "anon reads active store photos" ON public.store_photos
  FOR SELECT TO anon USING (active);
CREATE POLICY "users read active store photos" ON public.store_photos
  FOR SELECT TO authenticated USING (active OR public.is_staff(auth.uid()));
DROP POLICY IF EXISTS "staff manages store photos" ON public.store_photos;
CREATE POLICY "staff manages store photos" ON public.store_photos
  FOR ALL TO authenticated USING (public.is_staff(auth.uid())) WITH CHECK (public.is_staff(auth.uid()));
GRANT SELECT ON public.store_photos TO anon, authenticated;

-- bucket público só de leitura; escrita só pelo servidor (service role)
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('loja', 'loja', true, 5242880, ARRAY['image/webp'])
ON CONFLICT (id) DO UPDATE SET public = true, file_size_limit = 5242880, allowed_mime_types = ARRAY['image/webp'];
