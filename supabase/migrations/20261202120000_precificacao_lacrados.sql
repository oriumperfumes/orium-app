-- =====================================================================
-- Precificação automática dos perfumes LACRADOS (frasco inteiro).
--
-- Uma fórmula só, no banco: `sealed_price_quote`. O gatilho das ofertas
-- (recompute_product_pricing), o recálculo em massa e o TypeScript
-- (calculateProductPricing via pricing_compute) usam a mesma função.
--
-- Regras (todas configuráveis em pricing_settings / pricing_overrides):
--   * fornecedor de referência = fornecedor com prioridade "preferido"
--     (MRX): quando ele tem o perfume EM ESTOQUE, o custo é o preço dele
--     no Pix; sem estoque nele, volta à regra de antes (mediana dos outros).
--   * tabela de faixas (custo até X → preço Y);
--   * perfume estratégico: custo + acréscimo fixo (sem subir sozinho:
--     só sinaliza quando não atinge a rentabilidade);
--   * proteção: lucro bruto mínimo + contribuição mínima depois de taxas
--     (cartão, Pix) e custos variáveis (bolsa, fita, mostruário…);
--   * arredonda para cima em múltiplos de R$ 10.
-- Decants, atacado, promoções e pedidos já feitos não mudam.
-- Tudo nasce DESLIGADO (sealed_pricing_active = false): sem a chave, os
-- preços continuam exatamente como antes.
-- =====================================================================

-- 1) Configurações -----------------------------------------------------
ALTER TABLE public.pricing_settings
  ADD COLUMN IF NOT EXISTS sealed_pricing_active boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS price_tiers jsonb NOT NULL DEFAULT '[
    {"max_cost":120,"price":250},{"max_cost":150,"price":270},{"max_cost":165,"price":290},
    {"max_cost":190,"price":330},{"max_cost":225,"price":350},{"max_cost":245,"price":370},
    {"max_cost":275,"price":390},{"max_cost":310,"price":450},{"max_cost":350,"price":480},
    {"max_cost":390,"price":520},{"max_cost":450,"price":590},{"max_cost":530,"price":670}
  ]'::jsonb,
  ADD COLUMN IF NOT EXISTS above_table_markup numeric NOT NULL DEFAULT 140,
  ADD COLUMN IF NOT EXISTS min_table_cost numeric NOT NULL DEFAULT 70,
  ADD COLUMN IF NOT EXISTS min_gross_profit numeric NOT NULL DEFAULT 130,
  ADD COLUMN IF NOT EXISTS min_contribution numeric NOT NULL DEFAULT 100,
  ADD COLUMN IF NOT EXISTS card_fee_percent numeric NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS pix_fee_percent numeric NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS variable_costs jsonb NOT NULL DEFAULT
    '[{"label":"Bolsa","amount":0},{"label":"Fita","amount":0},{"label":"Mostruário","amount":0}]'::jsonb,
  ADD COLUMN IF NOT EXISTS price_step numeric NOT NULL DEFAULT 10;

ALTER TABLE public.pricing_settings
  DROP CONSTRAINT IF EXISTS pricing_settings_sealed_ranges;
ALTER TABLE public.pricing_settings
  ADD CONSTRAINT pricing_settings_sealed_ranges CHECK (
    card_fee_percent >= 0 AND card_fee_percent < 60
    AND pix_fee_percent >= 0 AND pix_fee_percent < 60
    AND min_gross_profit >= 0 AND above_table_markup >= 0 AND min_table_cost >= 0
    AND price_step > 0
    AND jsonb_typeof(price_tiers) = 'array' AND jsonb_typeof(variable_costs) = 'array'
  );

-- 2) Perfumes estratégicos: reaproveita pricing_overrides --------------
--    retail_markup (já existia) = acréscimo fixo sobre o custo.
ALTER TABLE public.pricing_overrides
  ADD COLUMN IF NOT EXISTS strategic boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS reference_cost numeric,
  ADD COLUMN IF NOT EXISTS reference_price numeric,
  ADD COLUMN IF NOT EXISTS note text,
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

-- 3) Retrato do último cálculo (para o painel e os alertas) ------------
ALTER TABLE public.product_costs
  ADD COLUMN IF NOT EXISTS pricing_rule text,
  ADD COLUMN IF NOT EXISTS table_price numeric,
  ADD COLUMN IF NOT EXISTS gross_profit numeric,
  ADD COLUMN IF NOT EXISTS contribution numeric,
  ADD COLUMN IF NOT EXISTS pricing_flags text[] NOT NULL DEFAULT '{}';

-- 4) Histórico de custo, preço e margem ---------------------------------
CREATE TABLE IF NOT EXISTS public.product_price_history (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  product_id uuid NOT NULL REFERENCES public.products(id) ON DELETE CASCADE,
  old_cost numeric,
  new_cost numeric,
  old_price numeric,
  new_price numeric,
  gross_profit numeric,
  contribution numeric,
  rule text,
  flags text[] NOT NULL DEFAULT '{}',
  supplier_id uuid,
  source text NOT NULL DEFAULT 'auto',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS product_price_history_product_idx
  ON public.product_price_history (product_id, created_at DESC);
CREATE INDEX IF NOT EXISTS product_price_history_created_idx
  ON public.product_price_history (created_at DESC);

ALTER TABLE public.product_price_history ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "staff reads price history" ON public.product_price_history;
CREATE POLICY "staff reads price history" ON public.product_price_history
  FOR SELECT TO authenticated USING (public.is_staff(auth.uid()));
REVOKE ALL ON public.product_price_history FROM anon;
REVOKE INSERT, UPDATE, DELETE ON public.product_price_history FROM authenticated;

-- 5) A fórmula (pura) ----------------------------------------------------
CREATE OR REPLACE FUNCTION public.sealed_price_quote(
  p_cost numeric,
  p_product_type text,
  p_fixed numeric,
  p_markup numeric,
  p_strategic boolean,
  p_ref_cost numeric,
  p_settings jsonb
)
RETURNS TABLE(rule text, table_price numeric, price numeric, gross_profit numeric, contribution numeric, flags text[])
LANGUAGE plpgsql
IMMUTABLE
SET search_path TO 'public'
AS $function$
DECLARE
  st numeric := greatest(coalesce((p_settings->>'price_step')::numeric, 10), 0.01);
  on_ boolean := coalesce((p_settings->>'sealed_pricing_active')::boolean, false);
  ming numeric := greatest(coalesce((p_settings->>'min_gross_profit')::numeric, 130), 0);
  minc numeric := coalesce((p_settings->>'min_contribution')::numeric, 100);
  cf numeric := least(greatest(coalesce((p_settings->>'card_fee_percent')::numeric, 0), 0), 59.99) / 100;
  pf numeric := least(greatest(coalesce((p_settings->>'pix_fee_percent')::numeric, 0), 0), 59.99) / 100;
  d numeric := CASE WHEN coalesce((p_settings->>'pix_discount_active')::boolean, true)
                    THEN least(greatest(coalesce((p_settings->>'pix_discount_percent')::numeric, 0), 0), 59.99) / 100
                    ELSE 0 END;
  gmark numeric := coalesce((p_settings->>'retail_markup')::numeric, 120);
  above numeric := coalesce((p_settings->>'above_table_markup')::numeric, gmark);
  mintab numeric := coalesce((p_settings->>'min_table_cost')::numeric, 70);
  fx numeric := 0;
  c numeric := round(p_cost, 2);
  need numeric;
  r text;
  tp numeric;
  pr numeric;
  fl text[] := '{}';
  protect boolean := false;
BEGIN
  IF jsonb_typeof(p_settings->'variable_costs') = 'array' THEN
    SELECT coalesce(sum(greatest(coalesce((e->>'amount')::numeric, 0), 0)), 0) INTO fx
      FROM jsonb_array_elements(p_settings->'variable_costs') e;
  END IF;

  IF c IS NULL OR c <= 0 THEN
    rule := 'sem_custo';
    price := CASE WHEN p_fixed IS NOT NULL THEN round(p_fixed, 2) END;
    flags := ARRAY['sem_custo'];
    RETURN NEXT; RETURN;
  END IF;

  IF on_ AND coalesce(p_product_type, '') = 'PERFUME' AND p_markup IS NOT NULL AND coalesce(p_strategic, false) THEN
    -- estratégico vale mais que um preço fixo antigo (só com a regra ligada)
    r := 'estrategico';
    tp := ceil(round(c + p_markup, 2) / st) * st;
    pr := tp;
  ELSIF p_fixed IS NOT NULL THEN
    r := 'fixo'; pr := round(p_fixed, 2);
  ELSIF NOT on_ OR coalesce(p_product_type, '') <> 'PERFUME' THEN
    -- regra de antes: custo + margem → preço comercial. O acréscimo do
    -- estratégico só passa a valer com a regra nova ligada.
    r := 'margem';
    tp := round(c + coalesce(CASE WHEN coalesce(p_strategic, false) THEN NULL ELSE p_markup END, gmark), 2);
    pr := public.commercial_price(tp,
            coalesce((p_settings->>'psych_pricing_active')::boolean, false),
            coalesce((p_settings->>'psych_max_reduction')::numeric, 0));
  ELSE
    protect := true;
    IF p_markup IS NOT NULL THEN
      r := 'individual'; tp := ceil(round(c + p_markup, 2) / st) * st;
    ELSIF c < mintab THEN
      r := 'abaixo_tabela'; tp := ceil(round(c + gmark, 2) / st) * st;
    ELSE
      IF jsonb_typeof(p_settings->'price_tiers') = 'array' THEN
        SELECT (t->>'price')::numeric INTO tp
          FROM jsonb_array_elements(p_settings->'price_tiers') t
         WHERE (t->>'max_cost')::numeric >= c AND (t->>'price')::numeric > 0
         ORDER BY (t->>'max_cost')::numeric
         LIMIT 1;
      END IF;
      IF tp IS NULL THEN
        r := 'acima_tabela'; tp := ceil(round(c + above, 2) / st) * st;
      ELSE
        r := 'tabela';
      END IF;
    END IF;
  END IF;

  IF protect THEN
    -- menor preço que garante lucro bruto e contribuição mínimos no pior caso (Pix ou cartão)
    need := greatest(
      c + ming,
      (c + fx + minc) / (1 - pf),
      (c + fx + minc) * (1 - d) / (1 - cf)
    );
    pr := ceil(round(greatest(tp, need), 2) / st) * st;
    IF pr > tp THEN fl := array_append(fl, 'protegido'); END IF;
  END IF;

  rule := r;
  table_price := tp;
  price := round(pr, 2);
  gross_profit := round(pr - c, 2);
  contribution := round(least(pr * (1 - pf), pr / (1 - d) * (1 - cf)) - c - fx, 2);

  IF on_ AND coalesce(p_product_type, '') = 'PERFUME' THEN
    IF gross_profit < ming THEN fl := array_append(fl, 'lucro_abaixo_minimo'); END IF;
    IF contribution < minc THEN fl := array_append(fl, 'contribuicao_abaixo_meta'); END IF;
    IF r = 'estrategico' AND p_ref_cost IS NOT NULL AND c > p_ref_cost THEN fl := array_append(fl, 'custo_acima_referencia'); END IF;
  END IF;
  flags := fl;
  RETURN NEXT;
END;
$function$;

-- 6) Cálculo completo de um produto (sem gravar) -------------------------
CREATE OR REPLACE FUNCTION public.pricing_compute(p_product_id uuid)
RETURNS TABLE(
  best_cost numeric, best_supplier_id uuid, rule text, table_price numeric,
  retail_price numeric, base_wholesale_price numeric, wholesale_price numeric,
  gross_profit numeric, contribution numeric, flags text[]
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  s record; sj jsonb; o record; best record; tier integer; ptype text; q record; bw numeric;
BEGIN
  IF auth.uid() IS NOT NULL AND NOT public.is_staff(auth.uid()) THEN
    RAISE EXCEPTION 'Sem permissão.';
  END IF;
  SELECT product_type INTO ptype FROM public.products WHERE id = p_product_id;
  IF NOT FOUND THEN RETURN; END IF;
  SELECT * INTO s FROM public.pricing_settings WHERE id;
  sj := to_jsonb(s);
  SELECT * INTO o FROM public.pricing_overrides po WHERE po.product_id = p_product_id;

  FOR tier IN 1..2 LOOP
    WITH c AS (
      SELECT sp.price, sp.supplier_id,
             (coalesce(pf.mode = 'preferred', false)
               OR (s.sealed_pricing_active AND su.priority = 'preferred' AND sp.in_stock)) AS pref
        FROM public.supplier_products sp
        JOIN public.suppliers su ON su.id = sp.supplier_id
        LEFT JOIN public.supplier_product_preferences pf ON pf.product_id = p_product_id AND pf.supplier_id = sp.supplier_id
       WHERE sp.product_id = p_product_id AND sp.active AND sp.price IS NOT NULL AND sp.price > 0
         AND (tier = 2 OR sp.in_stock)
         AND su.use_for_pricing AND su.priority <> 'inactive' AND coalesce(pf.mode,'') <> 'blocked'
    ),
    m AS (
      SELECT CASE WHEN bool_or(pref) THEN min(price) FILTER (WHERE pref)
                  ELSE round((percentile_cont(0.5) WITHIN GROUP (ORDER BY price::double precision))::numeric, 2)
             END AS price
        FROM c
    )
    SELECT m.price,
           (SELECT c.supplier_id FROM c ORDER BY c.pref DESC, abs(c.price - m.price), c.price LIMIT 1) AS supplier_id
      INTO best FROM m;
    EXIT WHEN best.price IS NOT NULL;
  END LOOP;

  SELECT * INTO q FROM public.sealed_price_quote(
    best.price, ptype, o.fixed_retail_price, o.retail_markup, o.strategic, o.reference_cost, sj);

  bw := coalesce(o.fixed_wholesale_price, best.price + coalesce(o.wholesale_markup, s.wholesale_markup));

  best_cost := best.price;
  best_supplier_id := best.supplier_id;
  rule := q.rule;
  table_price := q.table_price;
  retail_price := q.price;
  base_wholesale_price := CASE WHEN bw IS NULL THEN NULL ELSE round(bw, 2) END;
  wholesale_price := CASE
    WHEN o.fixed_wholesale_price IS NOT NULL THEN round(o.fixed_wholesale_price, 2)
    ELSE public.commercial_price(bw, s.psych_pricing_active, s.psych_max_reduction) END;
  gross_profit := q.gross_profit;
  contribution := q.contribution;
  flags := q.flags;
  RETURN NEXT;
END;
$function$;

REVOKE ALL ON FUNCTION public.pricing_compute(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pricing_compute(uuid) TO authenticated, service_role;

-- 7) Gravação (gatilho das ofertas, telas do Admin, recálculos) ----------
CREATE OR REPLACE FUNCTION public.recompute_product_pricing(p_product_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  src text; manual boolean; total_qty integer; k record;
  old_cost numeric; old_price numeric;
BEGIN
  IF p_product_id IS NULL THEN RETURN; END IF;
  SELECT p.source, p.manual_pricing, p.retail_price INTO src, manual, old_price
    FROM public.products p WHERE p.id = p_product_id;
  IF NOT FOUND OR src = 'manual' THEN RETURN; END IF;
  SELECT pc.best_cost INTO old_cost FROM public.product_costs pc WHERE pc.product_id = p_product_id;

  SELECT * INTO k FROM public.pricing_compute(p_product_id);

  SELECT sum(coalesce(sp.stock_quantity,0)) INTO total_qty
    FROM public.supplier_products sp
    JOIN public.suppliers su ON su.id = sp.supplier_id
    LEFT JOIN public.supplier_product_preferences pf ON pf.product_id = p_product_id AND pf.supplier_id = sp.supplier_id
    LEFT JOIN public.supplier_offer_catalog oc ON oc.supplier_product_id = sp.id
    WHERE sp.product_id = p_product_id AND sp.active AND sp.in_stock
      AND su.use_for_availability AND su.priority <> 'inactive' AND coalesce(pf.mode,'') <> 'blocked'
      AND public.supplier_offer_public(su.catalog_mode, oc.decision);

  INSERT INTO public.product_costs (product_id, best_cost, best_supplier_id, pricing_rule, table_price, gross_profit, contribution, pricing_flags, updated_at)
  VALUES (p_product_id, k.best_cost, k.best_supplier_id, k.rule, k.table_price, k.gross_profit, k.contribution, coalesce(k.flags, '{}'), now())
  ON CONFLICT (product_id) DO UPDATE
    SET best_cost = EXCLUDED.best_cost, best_supplier_id = EXCLUDED.best_supplier_id,
        pricing_rule = EXCLUDED.pricing_rule, table_price = EXCLUDED.table_price,
        gross_profit = EXCLUDED.gross_profit, contribution = EXCLUDED.contribution,
        pricing_flags = EXCLUDED.pricing_flags, updated_at = now();

  PERFORM set_config('orium.in_reprice', 'on', true);
  UPDATE public.products p SET
    supplier_available = EXISTS (
      SELECT 1 FROM public.supplier_products sp
      JOIN public.suppliers su ON su.id = sp.supplier_id
      LEFT JOIN public.supplier_product_preferences pf ON pf.product_id = p_product_id AND pf.supplier_id = sp.supplier_id
      LEFT JOIN public.supplier_offer_catalog oc ON oc.supplier_product_id = sp.id
      WHERE sp.product_id = p_product_id AND sp.active AND sp.in_stock
        AND su.use_for_availability AND su.priority <> 'inactive' AND coalesce(pf.mode,'') <> 'blocked'
        AND public.supplier_offer_public(su.catalog_mode, oc.decision)),
    stock_quantity = NULLIF(total_qty, 0),
    -- preço digitado à mão (manual_pricing) nunca é sobrescrito pelo automático
    base_retail_price = CASE WHEN manual THEN p.base_retail_price ELSE coalesce(k.table_price, k.retail_price) END,
    base_wholesale_price = CASE WHEN manual THEN p.base_wholesale_price ELSE k.base_wholesale_price END,
    retail_price = CASE WHEN manual THEN p.retail_price ELSE k.retail_price END,
    wholesale_price = CASE WHEN manual THEN p.wholesale_price ELSE k.wholesale_price END,
    updated_at = now()
  WHERE p.id = p_product_id;
  PERFORM set_config('orium.in_reprice', 'off', true);

  IF NOT manual AND (old_cost IS DISTINCT FROM k.best_cost OR old_price IS DISTINCT FROM k.retail_price) THEN
    INSERT INTO public.product_price_history
      (product_id, old_cost, new_cost, old_price, new_price, gross_profit, contribution, rule, flags, supplier_id, source)
    VALUES (p_product_id, old_cost, k.best_cost, old_price, k.retail_price, k.gross_profit, k.contribution,
            k.rule, coalesce(k.flags, '{}'), k.best_supplier_id, 'auto');
  END IF;
END;
$function$;

-- 8) Recálculo em massa pelo custo já apurado (mudança de regra no painel) --
CREATE OR REPLACE FUNCTION public.bulk_reprice_from_cached_costs()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_changed integer := 0;
  sj jsonb;
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_staff(auth.uid()) THEN
    RAISE EXCEPTION 'Sem permissão para atualizar preços.';
  END IF;
  SELECT to_jsonb(s) INTO sj FROM public.pricing_settings s WHERE s.id;

  CREATE TEMP TABLE IF NOT EXISTS _reprice (
    id uuid PRIMARY KEY, cost numeric, supplier_id uuid, old_price numeric,
    rule text, table_price numeric, price numeric, gross numeric, contrib numeric, flags text[],
    base_wholesale numeric, wholesale numeric
  ) ON COMMIT DROP;
  TRUNCATE _reprice;

  INSERT INTO _reprice
  SELECT p.id, c.best_cost, c.best_supplier_id, p.retail_price,
         q.rule, q.table_price, q.price, q.gross_profit, q.contribution, q.flags,
         round(coalesce(o.fixed_wholesale_price, c.best_cost + coalesce(o.wholesale_markup, s.wholesale_markup)), 2),
         CASE WHEN o.fixed_wholesale_price IS NOT NULL THEN round(o.fixed_wholesale_price, 2)
              ELSE public.commercial_price(c.best_cost + coalesce(o.wholesale_markup, s.wholesale_markup), s.psych_pricing_active, s.psych_max_reduction) END
    FROM public.products p
    JOIN public.product_costs c ON c.product_id = p.id
    CROSS JOIN public.pricing_settings s
    LEFT JOIN public.pricing_overrides o ON o.product_id = p.id
    CROSS JOIN LATERAL public.sealed_price_quote(c.best_cost, p.product_type, o.fixed_retail_price, o.retail_markup, o.strategic, o.reference_cost, sj) q
   WHERE s.id IS TRUE AND p.manual_pricing IS FALSE AND p.source <> 'manual' AND c.best_cost IS NOT NULL;

  UPDATE public.product_costs c
     SET pricing_rule = x.rule, table_price = x.table_price, gross_profit = x.gross,
         contribution = x.contrib, pricing_flags = coalesce(x.flags, '{}')
    FROM _reprice x WHERE c.product_id = x.id;

  PERFORM set_config('orium.in_reprice', 'on', true);
  UPDATE public.products p
     SET base_retail_price = coalesce(x.table_price, x.price),
         base_wholesale_price = x.base_wholesale,
         retail_price = x.price,
         wholesale_price = x.wholesale,
         updated_at = now()
    FROM _reprice x
   WHERE p.id = x.id
     AND (p.retail_price IS DISTINCT FROM x.price
       OR p.wholesale_price IS DISTINCT FROM x.wholesale
       OR p.base_retail_price IS DISTINCT FROM coalesce(x.table_price, x.price)
       OR p.base_wholesale_price IS DISTINCT FROM x.base_wholesale);
  GET DIAGNOSTICS v_changed = ROW_COUNT;
  PERFORM set_config('orium.in_reprice', 'off', true);

  INSERT INTO public.product_price_history
    (product_id, old_cost, new_cost, old_price, new_price, gross_profit, contribution, rule, flags, supplier_id, source)
  SELECT x.id, x.cost, x.cost, x.old_price, x.price, x.gross, x.contrib, x.rule, coalesce(x.flags, '{}'), x.supplier_id, 'regra'
    FROM _reprice x WHERE x.old_price IS DISTINCT FROM x.price;

  RETURN v_changed;
END;
$function$;

-- 9) Recálculo completo (custos + preços), usado ao ligar a regra --------
CREATE OR REPLACE FUNCTION public.reprice_all_products()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
SET statement_timeout TO '120s'
AS $function$
DECLARE r record; n integer := 0;
BEGIN
  IF auth.uid() IS NOT NULL AND NOT public.is_staff(auth.uid()) THEN
    RAISE EXCEPTION 'Sem permissão para atualizar preços.';
  END IF;
  FOR r IN SELECT id FROM public.products WHERE source <> 'manual' LOOP
    PERFORM public.recompute_product_pricing(r.id);
    n := n + 1;
  END LOOP;
  RETURN n;
END;
$function$;
REVOKE ALL ON FUNCTION public.reprice_all_products() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.reprice_all_products() TO authenticated, service_role;

-- 10) Preço alterado por outro caminho (à mão no Admin) também vai ao histórico
CREATE OR REPLACE FUNCTION public.products_price_history_log()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
BEGIN
  IF coalesce(current_setting('orium.in_reprice', true), '') = 'on' THEN RETURN NEW; END IF;
  INSERT INTO public.product_price_history (product_id, old_cost, new_cost, old_price, new_price, gross_profit, rule, source)
  SELECT NEW.id, pc.best_cost, pc.best_cost, OLD.retail_price, NEW.retail_price,
         CASE WHEN NEW.retail_price IS NOT NULL AND pc.best_cost IS NOT NULL THEN round(NEW.retail_price - pc.best_cost, 2) END,
         CASE WHEN NEW.manual_pricing THEN 'manual' ELSE 'outro' END, 'manual'
    FROM (SELECT 1) one LEFT JOIN public.product_costs pc ON pc.product_id = NEW.id;
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS products_price_history ON public.products;
CREATE TRIGGER products_price_history
  AFTER UPDATE OF retail_price ON public.products
  FOR EACH ROW
  WHEN (OLD.retail_price IS DISTINCT FROM NEW.retail_price)
  EXECUTE FUNCTION public.products_price_history_log();

-- 11) Painel: lista para a tela de alertas/estratégicos -------------------
CREATE OR REPLACE FUNCTION public.sealed_pricing_board()
RETURNS TABLE(
  product_id uuid, name text, brand text, volume_ml integer, image_url text, public_visible boolean,
  cost numeric, supplier_name text, retail_price numeric, table_price numeric, rule text,
  gross_profit numeric, contribution numeric, flags text[],
  strategic boolean, markup numeric, reference_cost numeric, reference_price numeric, fixed_price numeric,
  priced_at timestamptz
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
  SELECT p.id, p.canonical_name, p.brand, p.volume_ml, p.image_url, p.public_visible,
         c.best_cost, su.name, p.retail_price, c.table_price, c.pricing_rule,
         c.gross_profit, c.contribution, c.pricing_flags,
         coalesce(o.strategic, false), o.retail_markup, o.reference_cost, o.reference_price, o.fixed_retail_price,
         c.updated_at
    FROM public.products p
    LEFT JOIN public.product_costs c ON c.product_id = p.id
    LEFT JOIN public.suppliers su ON su.id = c.best_supplier_id
    LEFT JOIN public.pricing_overrides o ON o.product_id = p.id
   WHERE public.is_staff(auth.uid())
     AND p.active AND p.product_type = 'PERFUME' AND p.source <> 'manual'
     AND (coalesce(o.strategic, false) OR o.fixed_retail_price IS NOT NULL OR cardinality(coalesce(c.pricing_flags, '{}')) > 0)
$function$;
REVOKE ALL ON FUNCTION public.sealed_pricing_board() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.sealed_pricing_board() TO authenticated;

-- Prévia: quanto muda com uma configuração candidata (nada é gravado) -----
CREATE OR REPLACE FUNCTION public.sealed_pricing_preview(p_settings jsonb)
RETURNS TABLE(product_id uuid, name text, cost numeric, old_price numeric, new_price numeric, rule text, flags text[])
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
  SELECT p.id, p.canonical_name, c.best_cost, p.retail_price, q.price, q.rule, q.flags
    FROM public.products p
    JOIN public.product_costs c ON c.product_id = p.id
    CROSS JOIN public.pricing_settings s
    LEFT JOIN public.pricing_overrides o ON o.product_id = p.id
    CROSS JOIN LATERAL public.sealed_price_quote(
      c.best_cost, p.product_type, o.fixed_retail_price, o.retail_markup, o.strategic, o.reference_cost,
      to_jsonb(s) || coalesce(p_settings, '{}'::jsonb)) q
   WHERE public.is_staff(auth.uid())
     AND s.id AND p.active AND p.manual_pricing IS FALSE AND p.source <> 'manual' AND c.best_cost IS NOT NULL
     AND p.retail_price IS DISTINCT FROM q.price
$function$;
REVOKE ALL ON FUNCTION public.sealed_pricing_preview(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.sealed_pricing_preview(jsonb) TO authenticated;

-- 12) Perfumes estratégicos pedidos pelo dono (02/12/2026) ---------------
--     Queen of Arabia tem preço fixo antigo (529,90): ele continua valendo
--     enquanto a regra nova estiver desligada; ligada, vale custo + R$ 160.
INSERT INTO public.pricing_overrides (product_id, retail_markup, strategic, reference_cost, reference_price, note)
SELECT v.id::uuid, v.markup, true, v.ref_cost, v.ref_price, 'Estratégico (pedido do dono em 02/12/2026)'
  FROM (VALUES
    ('acaf3bfb-278e-4e56-83c1-f2e3915a95d7', 135, 285, 420),  -- Liquid Brun
    ('bed0de17-ec02-40fa-85a1-f15f00ef7ca1', 160, 260, 420),  -- Vulcan Feu
    ('c3f96e0a-312b-4240-b7ea-ede02db4f7ff', 155, 215, 370),  -- Asad Bourbon
    ('2b02ee6f-afc1-45bd-b8b4-1b3ae2280556', 140, 150, 290),  -- Asad (Tradicional)
    ('7710e5ed-a34b-4779-831c-df40e3956e0c', 160, 490, 650),  -- Queen of Arabia
    ('ee03550a-516b-49cf-92fa-bd25d11884e7', 165, 205, 370),  -- Club de Nuit Maleka
    ('bfcdf670-04f8-4a86-8655-7370800c42ac', 195, 275, 470),  -- Tharwah Gold
    ('067c6ca1-5a1a-4f7a-ac59-2759eb0ece8a', 130, 140, 270),  -- Attar Al Wesal
    ('1f9a145c-a098-40e5-8d94-e3452acbaa22', 145, 125, 270)   -- Sabah Al Ward (tradicional)
  ) AS v(id, markup, ref_cost, ref_price)
  JOIN public.products p ON p.id = v.id::uuid
ON CONFLICT (product_id) DO UPDATE
  SET retail_markup = EXCLUDED.retail_markup, strategic = true,
      reference_cost = EXCLUDED.reference_cost, reference_price = EXCLUDED.reference_price,
      note = EXCLUDED.note, updated_at = now();
