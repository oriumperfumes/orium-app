-- Precificação dos lacrados: casos da fórmula `sealed_price_quote`.
-- Rodar dentro de uma transação desfeita (nada é gravado). Qualquer falha levanta erro.
BEGIN;
DO $t$
DECLARE s jsonb; r record;
BEGIN
  SELECT to_jsonb(x) || '{"sealed_pricing_active":true,"card_fee_percent":0,"pix_fee_percent":0,
    "variable_costs":[],"min_gross_profit":130,"min_contribution":100,"price_step":10,
    "retail_markup":140,"above_table_markup":140,"min_table_cost":70,
    "pix_discount_active":true,"pix_discount_percent":5}'::jsonb
    INTO s FROM public.pricing_settings x;

  FOR r IN
    SELECT c.*, q.price AS got, q.rule AS got_rule
      FROM (VALUES
        ('custo 100 → 250', 100::numeric, 'PERFUME', NULL::numeric, NULL::numeric, false, NULL::numeric, s, 250::numeric, 'tabela'),
        ('custo 121 → 270', 121, 'PERFUME', NULL, NULL, false, NULL, s, 270, 'tabela'),
        ('topo da faixa 150 protege → 280', 150, 'PERFUME', NULL, NULL, false, NULL, s, 280, 'tabela'),
        ('topo da faixa 245 protege → 380', 245, 'PERFUME', NULL, NULL, false, NULL, s, 380, 'tabela'),
        ('custo 530 → 670', 530, 'PERFUME', NULL, NULL, false, NULL, s, 670, 'tabela'),
        ('acima da tabela 531 → 680', 531, 'PERFUME', NULL, NULL, false, NULL, s, 680, 'acima_tabela'),
        ('30 ml 49,99 → 190', 49.99, 'PERFUME', NULL, NULL, false, NULL, s, 190, 'abaixo_tabela'),
        ('Asad Bourbon 215 → 370', 215, 'PERFUME', NULL, 155, true, 215, s, 370, 'estrategico'),
        ('Asad Bourbon 235 → 390 (mantém R$ 155)', 235, 'PERFUME', NULL, 155, true, 215, s, 390, 'estrategico'),
        ('estratégico vale mais que fixo antigo', 490, 'PERFUME', 529.90, 160, true, 490, s, 650, 'estrategico'),
        ('estratégico não sobe com taxa alta', 215, 'PERFUME', NULL, 155, true, 215,
          s || '{"card_fee_percent":15,"variable_costs":[{"label":"Bolsa","amount":30}]}', 370, 'estrategico'),
        ('desligado = regra antiga', 100, 'PERFUME', NULL, NULL, false, NULL, s || '{"sealed_pricing_active":false}', 240, 'margem'),
        ('desligado ignora acréscimo do estratégico', 215, 'PERFUME', NULL, 155, true, 215, s || '{"sealed_pricing_active":false}', 355, 'margem'),
        ('desligado mantém fixo', 490, 'PERFUME', 529.90, 160, true, 490, s || '{"sealed_pricing_active":false}', 529.90, 'fixo'),
        ('outros tipos = regra antiga', 60, 'BODY_SPLASH', NULL, NULL, false, NULL, s, 200, 'margem'),
        ('fixo abaixo do mínimo sobe (Eclaire 230/349,90 → 360)', 230, 'PERFUME', 349.90, NULL, false, NULL, s, 360, 'fixo'),
        ('estratégico com acréscimo < 130 sobe até o mínimo', 200, 'PERFUME', NULL, 100, true, NULL, s, 330, 'estrategico'),
        ('margem própria < 130 em outro tipo sobe', 60, 'BODY_SPLASH', NULL, 50, false, NULL, s, 190, 'margem')
      ) c(label, cost, ptype, fixed, markup, strat, refc, st, want, want_rule)
      CROSS JOIN LATERAL public.sealed_price_quote(c.cost, c.ptype, c.fixed, c.markup, c.strat, c.refc, c.st) q
  LOOP
    IF r.got IS DISTINCT FROM r.want OR r.got_rule IS DISTINCT FROM r.want_rule THEN
      RAISE EXCEPTION 'FALHOU: % (veio % / %, esperado % / %)', r.label, r.got, r.got_rule, r.want, r.want_rule;
    END IF;
  END LOOP;

  -- estratégico com taxa alta: sinaliza em vez de subir
  IF NOT EXISTS (
    SELECT 1 FROM public.sealed_price_quote(215, 'PERFUME', NULL, 155, true, 215,
      s || '{"card_fee_percent":15,"variable_costs":[{"label":"Bolsa","amount":30}]}') q
     WHERE 'contribuicao_abaixo_meta' = ANY(q.flags)) THEN
    RAISE EXCEPTION 'FALHOU: estratégico abaixo da meta deveria ser sinalizado';
  END IF;
  RAISE NOTICE 'sealed_price_quote: todos os casos passaram';
END $t$;
ROLLBACK;
