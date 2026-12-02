-- Lucro bruto mínimo vale para TODO preço com a precificação ligada
-- (pedido do dono em 02/12/2026: "os lucros não podem ser abaixo de 130").
-- Antes: só a tabela subia sozinha; preço fixo e estratégico só ganhavam aviso.
-- Agora: com a chave ligada, qualquer preço (fixo, estratégico, margem própria,
-- outros tipos) sobe até custo + min_gross_profit, arredondado para cima, e
-- ganha o aviso "protegido". A sobra depois das taxas continua só sinalizando
-- nos estratégicos e no preço fixo. Desligada: nada muda.
CREATE OR REPLACE FUNCTION public.sealed_price_quote(
  p_cost numeric, p_product_type text, p_fixed numeric, p_markup numeric,
  p_strategic boolean, p_ref_cost numeric, p_settings jsonb)
RETURNS TABLE(rule text, table_price numeric, price numeric, gross_profit numeric, contribution numeric, flags text[])
LANGUAGE plpgsql IMMUTABLE SET search_path TO 'public'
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
  need numeric; r text; tp numeric; pr numeric; fl text[] := '{}'; protect boolean := false;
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
    r := 'estrategico'; tp := ceil(round(c + p_markup, 2) / st) * st; pr := tp;
  ELSIF p_fixed IS NOT NULL THEN
    r := 'fixo'; pr := round(p_fixed, 2); tp := pr;
  ELSIF NOT on_ OR coalesce(p_product_type, '') <> 'PERFUME' THEN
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
         ORDER BY (t->>'max_cost')::numeric LIMIT 1;
      END IF;
      IF tp IS NULL THEN r := 'acima_tabela'; tp := ceil(round(c + above, 2) / st) * st;
      ELSE r := 'tabela'; END IF;
    END IF;
  END IF;

  IF protect THEN
    -- tabela/margem própria: lucro mínimo E sobra mínima no pior caso (Pix ou cartão)
    need := greatest(c + ming, (c + fx + minc) / (1 - pf), (c + fx + minc) * (1 - d) / (1 - cf));
    pr := ceil(round(greatest(tp, need), 2) / st) * st;
    IF pr > tp THEN fl := array_append(fl, 'protegido'); END IF;
  ELSIF on_ AND pr - c < ming THEN
    -- qualquer outro preço (fixo, estratégico, outros tipos): nunca abaixo do lucro mínimo
    pr := ceil(round(c + ming, 2) / st) * st;
    fl := array_append(fl, 'protegido');
  END IF;

  rule := r; table_price := tp; price := round(pr, 2);
  gross_profit := round(pr - c, 2);
  contribution := round(least(pr * (1 - pf), pr / (1 - d) * (1 - cf)) - c - fx, 2);
  IF on_ THEN
    IF gross_profit < ming THEN fl := array_append(fl, 'lucro_abaixo_minimo'); END IF;
    IF coalesce(p_product_type, '') = 'PERFUME' AND contribution < minc THEN fl := array_append(fl, 'contribuicao_abaixo_meta'); END IF;
    IF r = 'estrategico' AND p_ref_cost IS NOT NULL AND c > p_ref_cost THEN fl := array_append(fl, 'custo_acima_referencia'); END IF;
  END IF;
  flags := fl;
  RETURN NEXT;
END;
$function$;
