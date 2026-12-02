/**
 * FONTE ÚNICA DE VERDADE DO PREÇO DA ORIUM.
 *
 * A fórmula vive no banco (`sealed_price_quote`, chamada por `pricing_compute`
 * e gravada por `recompute_product_pricing`). Aqui só lemos os números e
 * montamos o diagnóstico (ofertas, margens). Nenhuma conta de preço em TS.
 *
 * Custo: com a precificação dos lacrados LIGADA, o fornecedor "preferido"
 * (MRX, preço no Pix) com estoque vira o custo; senão, mediana das ofertas em
 * estoque (sem estoque em nenhuma, de todas). Variações nunca se misturam.
 *
 * Preço do frasco lacrado (regra ligada, só PERFUME): fixo > estratégico
 * (custo + acréscimo, só sinaliza) > tabela de faixas com proteção de lucro
 * bruto e contribuição, arredondado para cima em R$ 10. Desligada, ou para
 * outros tipos: custo + margem → preço comercial (regra de antes).
 * Decants, atacado, promoções e pedidos já feitos não passam por aqui.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import { commercialPrice, type PsychSettings } from "@/lib/commercial-price";
import { hideConsultWhenReal, isConsultSupplier } from "@/lib/consult-supplier";

export { commercialPrice };

type Db = SupabaseClient<Database>;

export type PricingOffer = {
  supplierProductId: string;
  supplierId: string | null;
  supplierName: string | null;
  rawName: string;
  supplierPrice: number | null;
  inStock: boolean;
  url: string | null;
  volumeMl: number | null;
  concentration: string | null;
};

export type { PsychSettings } from "@/lib/commercial-price";

export type ProductPricing = {
  productId: string;
  productName: string;
  brand: string | null;
  concentration: string | null;
  volumeMl: number | null;
  /** Menor custo disponível (custo utilizado). */
  baseCost: number | null;
  winningSupplierId: string | null;
  winningSupplierName: string | null;
  usedOutOfStockCost: boolean;
  retailMarkup: number;
  wholesaleMarkup: number;
  /** Preço antes do arredondamento comercial. */
  baseRetailPrice: number | null;
  baseWholesalePrice: number | null;
  /** Preço final de venda (Pix), já com o arredondamento comercial. */
  retailPrice: number | null;
  wholesalePrice: number | null;
  /** Quanto o arredondamento reduziu (sempre >= 0). */
  retailAdjustment: number;
  wholesaleAdjustment: number;
  /** Margem realmente obtida no preço final. */
  retailMargin: number | null;
  wholesaleMargin: number | null;
  /** Regra que formou o preço (tabela, estrategico, fixo, margem…). Ver sealed_price_quote. */
  rule: string | null;
  /** Lucro bruto e contribuição (depois de taxas e custos variáveis) no preço final. */
  grossProfit: number | null;
  contribution: number | null;
  /** Avisos: protegido, lucro_abaixo_minimo, contribuicao_abaixo_meta, custo_acima_referencia… */
  flags: string[];
  psych: PsychSettings;
  wholesaleMinQuantity: number;
  offers: PricingOffer[];
};

const money = (v: number) => Number(v.toFixed(2));

async function loadMarkups(db: Db) {
  const { data } = await db.from("pricing_settings").select("*").maybeSingle();
  return {
    retailMarkup: Number(data?.retail_markup ?? 120),
    wholesaleMarkup: Number(data?.wholesale_markup ?? 50),
    wholesaleMinQuantity: Number(data?.wholesale_min_quantity ?? 6),
    psych: {
      active: data?.psych_pricing_active === true,
      strategy: String(data?.psych_strategy ?? "ends_90"),
      maxReduction: Number(data?.psych_max_reduction ?? 0),
    } as PsychSettings,
  };
}

/** Cálculo completo e auditável do preço de um produto canônico. */
export async function calculateProductPricing(
  db: Db,
  productId: string,
): Promise<ProductPricing | null> {
  const { data: product } = await db
    .from("products")
    .select("id, canonical_name, brand, concentration, volume_ml")
    .eq("id", productId)
    .maybeSingle();
  if (!product) return null;

  const [{ data: offersRaw }, { data: override }, markups] = await Promise.all([
    db
      .from("supplier_products")
      .select(
        "id, supplier_id, supplier_product_name, price, in_stock, url, volume_ml, concentration, active, suppliers(name, use_for_pricing, use_for_purchasing)",
      )
      .eq("product_id", productId)
      .eq("active", true),
    db.from("pricing_overrides").select("*").eq("product_id", productId).maybeSingle(),
    loadMarkups(db),
  ]);

  // fornecedor só de consulta (Rasha) some do perfume que tem fornecedor de verdade
  const visibleRaw = hideConsultWhenReal(offersRaw ?? [], (o) =>
    isConsultSupplier(
      (o as { suppliers?: { use_for_pricing?: boolean; use_for_purchasing?: boolean } | null })
        .suppliers,
    ),
  );
  const offers: PricingOffer[] = visibleRaw.map((o) => ({
    supplierProductId: o.id,
    supplierId: o.supplier_id,
    supplierName: (o as { suppliers?: { name?: string } | null }).suppliers?.name ?? null,
    rawName: o.supplier_product_name,
    supplierPrice: o.price == null ? null : Number(o.price),
    inStock: Boolean(o.in_stock),
    url: o.url,
    volumeMl: o.volume_ml,
    concentration: o.concentration,
  }));

  // Números do preço: SEMPRE da função do banco (`pricing_compute`), a mesma que
  // grava o catálogo. Assim tela, Copilot, pedido e loja nunca divergem.
  const { data: computedRows, error: computeError } = await db.rpc(
    "pricing_compute" as never,
    { p_product_id: productId } as never,
  );
  if (computeError) throw new Error(`Preço: ${computeError.message}`);
  const k = ((Array.isArray(computedRows) ? computedRows[0] : computedRows) ?? {}) as {
    best_cost?: number | string | null;
    best_supplier_id?: string | null;
    rule?: string | null;
    table_price?: number | string | null;
    retail_price?: number | string | null;
    base_wholesale_price?: number | string | null;
    wholesale_price?: number | string | null;
    gross_profit?: number | string | null;
    contribution?: number | string | null;
    flags?: string[] | null;
  };
  const num = (v: unknown) => (v == null ? null : Number(v));
  const baseCost = num(k.best_cost);
  const winnerOffer = offers.find((o) => o.supplierId === k.best_supplier_id) ?? null;
  const priced = offers.filter((o) => o.supplierPrice != null);
  const inStock = priced.filter((o) => o.inStock);

  const retailMarkup = Number(override?.retail_markup ?? markups.retailMarkup);
  const wholesaleMarkup = Number(override?.wholesale_markup ?? markups.wholesaleMarkup);
  const retailPrice = num(k.retail_price);
  const wholesalePrice = num(k.wholesale_price);
  const baseRetailPrice = num(k.table_price) ?? retailPrice;
  const baseWholesalePrice = num(k.base_wholesale_price);

  return {
    productId: product.id,
    productName: product.canonical_name,
    brand: product.brand,
    concentration: product.concentration,
    volumeMl: product.volume_ml,
    baseCost,
    winningSupplierId: k.best_supplier_id ?? null,
    winningSupplierName: winnerOffer?.supplierName ?? null,
    usedOutOfStockCost: inStock.length === 0 && priced.length > 0,
    retailMarkup,
    wholesaleMarkup,
    baseRetailPrice,
    baseWholesalePrice,
    retailPrice,
    wholesalePrice,
    retailAdjustment:
      baseRetailPrice != null && retailPrice != null
        ? Math.max(0, money(baseRetailPrice - retailPrice))
        : 0,
    wholesaleAdjustment:
      baseWholesalePrice != null && wholesalePrice != null
        ? Math.max(0, money(baseWholesalePrice - wholesalePrice))
        : 0,
    retailMargin: baseCost != null && retailPrice != null ? money(retailPrice - baseCost) : null,
    wholesaleMargin:
      baseCost != null && wholesalePrice != null ? money(wholesalePrice - baseCost) : null,
    rule: k.rule ?? null,
    grossProfit: num(k.gross_profit),
    contribution: num(k.contribution),
    flags: Array.isArray(k.flags) ? k.flags : [],
    psych: markups.psych,
    wholesaleMinQuantity: markups.wholesaleMinQuantity,
    offers: offers.sort((a, b) => (a.supplierPrice ?? 1e9) - (b.supplierPrice ?? 1e9)),
  };
}

/**
 * Grava no banco o preço calculado. Quem grava é o próprio banco
 * (`recompute_product_pricing`, a mesma função do gatilho das ofertas),
 * que também registra o histórico de custo/preço.
 */
export async function persistProductPricing(
  db: Db,
  productId: string,
): Promise<ProductPricing | null> {
  const { error } = await db.rpc("recompute_product_pricing", { p_product_id: productId });
  if (error) throw new Error(`Preço: ${error.message}`);
  return calculateProductPricing(db, productId);
}

/** Recalcula em lotes todo o catálogo. Devolve o próximo cursor ou null quando termina. */
export async function recalculateAllPricing(db: Db, cursor = 0, batch = 200) {
  const { data: ids } = await db
    .from("products")
    .select("id")
    .order("created_at", { ascending: true })
    .range(cursor, cursor + batch - 1);

  for (const row of ids ?? []) await db.rpc("recompute_product_pricing", { p_product_id: row.id });

  const processed = (ids ?? []).length;
  return {
    processed,
    nextCursor: processed === batch ? cursor + batch : null,
  };
}
