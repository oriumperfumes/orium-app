/**
 * PRECIFICAÇÃO AUTOMÁTICA DOS LACRADOS — leitura e escrita do painel.
 *
 * A fórmula vive só no banco (`sealed_price_quote`). Aqui: ler a configuração,
 * mostrar a prévia (`sealed_pricing_preview`, nada é gravado), salvar e
 * recalcular (`reprice_all_products` quando o custo pode mudar — ligar/desligar;
 * `bulk_reprice_from_cached_costs` para mudanças só de regra), gerir os
 * perfumes estratégicos (pricing_overrides) e ler o histórico.
 *
 * Toda escrita usa o cliente do próprio Admin (RLS: regras só o Dono, exceções
 * a equipe), então o banco confere a permissão de novo.
 */
import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

type Ctx = { supabase: any; userId: string };

async function assertStaff({ supabase, userId }: Ctx) {
  const { data } = await supabase.rpc("is_staff", { _user_id: userId });
  if (!data) throw new Error("Sem permissão.");
}

export type PriceTier = { max_cost: number; price: number };
export type VariableCost = { label: string; amount: number };

export type SealedSettings = {
  active: boolean;
  tiers: PriceTier[];
  aboveTableMarkup: number;
  minTableCost: number;
  minGrossProfit: number;
  minContribution: number;
  cardFeePercent: number;
  pixFeePercent: number;
  variableCosts: VariableCost[];
  priceStep: number;
  /** só leitura: vêm das regras gerais */
  retailMarkup: number;
  pixDiscountPercent: number;
  pixDiscountActive: boolean;
};

export type BoardRow = {
  productId: string;
  name: string;
  brand: string | null;
  volumeMl: number | null;
  image: string | null;
  visible: boolean;
  cost: number | null;
  supplier: string | null;
  price: number | null;
  tablePrice: number | null;
  rule: string | null;
  gross: number | null;
  contribution: number | null;
  flags: string[];
  strategic: boolean;
  markup: number | null;
  referenceCost: number | null;
  referencePrice: number | null;
  fixedPrice: number | null;
  pricedAt: string | null;
};

export type HistoryRow = {
  id: number;
  productId: string;
  name: string;
  oldCost: number | null;
  newCost: number | null;
  oldPrice: number | null;
  newPrice: number | null;
  gross: number | null;
  contribution: number | null;
  rule: string | null;
  flags: string[];
  source: string;
  at: string;
};

export type SealedOverview = {
  settings: SealedSettings;
  board: BoardRow[];
  history: HistoryRow[];
  reference: {
    name: string;
    lastSync: string | null;
    status: string | null;
    pixDiscount: number | null;
  } | null;
};

const n = (v: unknown) => (v == null || v === "" ? null : Number(v));

function toSettings(s: any): SealedSettings {
  return {
    active: s?.sealed_pricing_active === true,
    tiers: (Array.isArray(s?.price_tiers) ? s.price_tiers : [])
      .map((t: any) => ({ max_cost: Number(t.max_cost), price: Number(t.price) }))
      .sort((a: PriceTier, b: PriceTier) => a.max_cost - b.max_cost),
    aboveTableMarkup: Number(s?.above_table_markup ?? 140),
    minTableCost: Number(s?.min_table_cost ?? 70),
    minGrossProfit: Number(s?.min_gross_profit ?? 130),
    minContribution: Number(s?.min_contribution ?? 100),
    cardFeePercent: Number(s?.card_fee_percent ?? 0),
    pixFeePercent: Number(s?.pix_fee_percent ?? 0),
    variableCosts: (Array.isArray(s?.variable_costs) ? s.variable_costs : []).map((v: any) => ({
      label: String(v.label ?? ""),
      amount: Number(v.amount ?? 0),
    })),
    priceStep: Number(s?.price_step ?? 10),
    retailMarkup: Number(s?.retail_markup ?? 120),
    pixDiscountPercent: Number(s?.pix_discount_percent ?? 5),
    pixDiscountActive: s?.pix_discount_active !== false,
  };
}

/** Converte o que o painel envia para as colunas, conferindo cada número. */
export function settingsPatch(p: Partial<SealedSettings>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const money = (k: string, v: unknown, label: string, min = 0) => {
    if (v == null) return;
    const x = Number(v);
    if (!Number.isFinite(x) || x < min) throw new Error(`${label}: valor inválido.`);
    out[k] = Number(x.toFixed(2));
  };
  if (p.active != null) out.sealed_pricing_active = p.active === true;
  money("above_table_markup", p.aboveTableMarkup, "Acréscimo acima da tabela");
  money("min_table_cost", p.minTableCost, "Custo mínimo da tabela");
  money("min_gross_profit", p.minGrossProfit, "Lucro bruto mínimo");
  money("min_contribution", p.minContribution, "Contribuição mínima", -10000);
  money("price_step", p.priceStep, "Arredondamento", 0.01);
  if (p.priceStep != null && !(Number(p.priceStep) > 0))
    throw new Error("Arredondamento precisa ser maior que zero.");
  for (const [k, v, label] of [
    ["card_fee_percent", p.cardFeePercent, "Taxa do cartão/parcelamento"],
    ["pix_fee_percent", p.pixFeePercent, "Taxa do Pix"],
  ] as const) {
    if (v == null) continue;
    const x = Number(v);
    if (!(Number.isFinite(x) && x >= 0 && x < 60)) throw new Error(`${label}: use de 0 a 59,99%.`);
    out[k] = Number(x.toFixed(2));
  }
  if (p.tiers != null) {
    const tiers = p.tiers
      .map((t) => ({ max_cost: Number(t.max_cost), price: Number(t.price) }))
      .filter((t) => Number.isFinite(t.max_cost) || Number.isFinite(t.price));
    if (!tiers.length) throw new Error("A tabela precisa de pelo menos uma faixa.");
    for (const t of tiers) {
      if (!(t.max_cost > 0 && t.price > 0))
        throw new Error("Cada faixa precisa de custo e preço maiores que zero.");
      if (t.price <= t.max_cost)
        throw new Error(`Faixa até R$ ${t.max_cost}: o preço precisa ser maior que o custo.`);
    }
    tiers.sort((a, b) => a.max_cost - b.max_cost);
    for (let i = 1; i < tiers.length; i++) {
      if (tiers[i].max_cost === tiers[i - 1].max_cost)
        throw new Error(`Faixa repetida: até R$ ${tiers[i].max_cost}.`);
      if (tiers[i].price < tiers[i - 1].price)
        throw new Error(
          `A faixa até R$ ${tiers[i].max_cost} não pode ter preço menor que a anterior.`,
        );
    }
    out.price_tiers = tiers;
  }
  if (p.variableCosts != null) {
    const items = p.variableCosts
      .map((v) => ({
        label: String(v.label ?? "")
          .trim()
          .slice(0, 40),
        amount: Number(v.amount),
      }))
      .filter((v) => v.label || v.amount);
    for (const v of items) {
      if (!v.label) throw new Error("Dê um nome a cada custo variável.");
      if (!(Number.isFinite(v.amount) && v.amount >= 0))
        throw new Error(`${v.label}: valor inválido.`);
      v.amount = Number(v.amount.toFixed(2));
    }
    out.variable_costs = items;
  }
  return out;
}

export const getSealedPricing = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<SealedOverview> => {
    await assertStaff(context as Ctx);
    const db = (context as Ctx).supabase;
    const [{ data: s, error }, { data: board }, { data: hist }, { data: ref }] = await Promise.all([
      db.from("pricing_settings").select("*").eq("id", true).maybeSingle(),
      db.rpc("sealed_pricing_board"),
      db
        .from("product_price_history")
        .select(
          "id, product_id, old_cost, new_cost, old_price, new_price, gross_profit, contribution, rule, flags, source, created_at, products(canonical_name)",
        )
        .order("created_at", { ascending: false })
        .limit(60),
      db
        .from("suppliers")
        .select("name, last_successful_sync_at, sync_status, payment_discount_percent")
        .eq("priority", "preferred")
        .eq("active", true)
        .order("name")
        .limit(1)
        .maybeSingle(),
    ]);
    if (error) throw new Error(error.message);
    return {
      settings: toSettings(s),
      board: ((board ?? []) as any[]).map((r) => ({
        productId: r.product_id,
        name: r.name,
        brand: r.brand,
        volumeMl: r.volume_ml,
        image: r.image_url,
        visible: r.public_visible === true,
        cost: n(r.cost),
        supplier: r.supplier_name,
        price: n(r.retail_price),
        tablePrice: n(r.table_price),
        rule: r.rule,
        gross: n(r.gross_profit),
        contribution: n(r.contribution),
        flags: Array.isArray(r.flags) ? r.flags : [],
        strategic: r.strategic === true,
        markup: n(r.markup),
        referenceCost: n(r.reference_cost),
        referencePrice: n(r.reference_price),
        fixedPrice: n(r.fixed_price),
        pricedAt: r.priced_at,
      })),
      history: ((hist ?? []) as any[]).map((h) => ({
        id: h.id,
        productId: h.product_id,
        name: h.products?.canonical_name ?? "Perfume",
        oldCost: n(h.old_cost),
        newCost: n(h.new_cost),
        oldPrice: n(h.old_price),
        newPrice: n(h.new_price),
        gross: n(h.gross_profit),
        contribution: n(h.contribution),
        rule: h.rule,
        flags: Array.isArray(h.flags) ? h.flags : [],
        source: h.source,
        at: h.created_at,
      })),
      reference: ref
        ? {
            name: ref.name,
            lastSync: ref.last_successful_sync_at,
            status: ref.sync_status,
            pixDiscount: n(ref.payment_discount_percent),
          }
        : null,
    };
  });

export type PreviewRow = {
  productId: string;
  name: string;
  cost: number | null;
  from: number | null;
  to: number | null;
  rule: string | null;
  flags: string[];
};
export type SealedPreview = {
  changed: number;
  up: number;
  down: number;
  protectedCount: number;
  rows: PreviewRow[];
};

/** Quanto muda com a configuração do formulário — nada é gravado. */
export const previewSealedPricing = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: { patch: Partial<SealedSettings> }) => data)
  .handler(async ({ data, context }): Promise<SealedPreview> => {
    await assertStaff(context as Ctx);
    const patch = settingsPatch(data.patch ?? {});
    const { data: rows, error } = await (context as Ctx).supabase.rpc("sealed_pricing_preview", {
      p_settings: patch,
    });
    if (error) throw new Error(error.message);
    const list: PreviewRow[] = ((rows ?? []) as any[]).map((r) => ({
      productId: r.product_id,
      name: r.name,
      cost: n(r.cost),
      from: n(r.old_price),
      to: n(r.new_price),
      rule: r.rule,
      flags: Array.isArray(r.flags) ? r.flags : [],
    }));
    const delta = (r: PreviewRow) => (r.to ?? 0) - (r.from ?? 0);
    return {
      changed: list.length,
      up: list.filter((r) => delta(r) > 0).length,
      down: list.filter((r) => delta(r) < 0).length,
      protectedCount: list.filter((r) => r.flags.includes("protegido")).length,
      rows: list.sort((a, b) => Math.abs(delta(b)) - Math.abs(delta(a))).slice(0, 12),
    };
  });

/**
 * Salva a configuração e recalcula. Ligar/desligar muda o custo de referência
 * (MRX), então recalcula tudo do zero; o resto só reaplica a regra ao custo
 * já apurado (rápido).
 */
export const saveSealedPricing = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: { patch: Partial<SealedSettings> }) => data)
  .handler(async ({ data, context }) => {
    const ctx = context as Ctx;
    await assertStaff(ctx);
    const patch = settingsPatch(data.patch ?? {});
    if (!Object.keys(patch).length) return { changed: 0 };
    const { data: before } = await ctx.supabase
      .from("pricing_settings")
      .select("*")
      .eq("id", true)
      .maybeSingle();
    const { data: saved, error } = await ctx.supabase
      .from("pricing_settings")
      .update({ ...patch, updated_at: new Date().toISOString() })
      .eq("id", true)
      .select("id");
    if (error) throw new Error(error.message);
    if (!saved?.length) throw new Error("Só o Dono pode mudar as regras de preço.");
    const toggled =
      patch.sealed_pricing_active != null &&
      patch.sealed_pricing_active !== (before?.sealed_pricing_active === true);
    const rpc = toggled ? "reprice_all_products" : "bulk_reprice_from_cached_costs";
    const { data: changed, error: e2 } = await ctx.supabase.rpc(rpc);
    if (e2) throw new Error(`Regras salvas, mas o recálculo falhou: ${e2.message}`);
    await ctx.supabase.from("activity_logs").insert({
      user_id: ctx.userId,
      action: "sealed_pricing_update",
      entity: "pricing_settings",
      entity_id: null,
      details: { patch, before: before ? toSettings(before) : null },
    });
    return { changed: Number(changed ?? 0) };
  });

/** Liga/ajusta/remove um perfume estratégico (custo + acréscimo fixo). */
export const saveStrategicProduct = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(
    (data: {
      productId: string;
      markup?: number | null;
      referenceCost?: number | null;
      referencePrice?: number | null;
      remove?: boolean;
    }) => data,
  )
  .handler(async ({ data, context }) => {
    const ctx = context as Ctx;
    await assertStaff(ctx);
    const db = ctx.supabase;
    const { data: current } = await db
      .from("pricing_overrides")
      .select("*")
      .eq("product_id", data.productId)
      .maybeSingle();
    if (data.remove) {
      if (current) {
        const empty =
          current.fixed_retail_price == null &&
          current.fixed_wholesale_price == null &&
          current.wholesale_markup == null;
        const q = empty
          ? db.from("pricing_overrides").delete().eq("product_id", data.productId)
          : db
              .from("pricing_overrides")
              .update({
                strategic: false,
                retail_markup: null,
                reference_cost: null,
                reference_price: null,
                updated_at: new Date().toISOString(),
              })
              .eq("product_id", data.productId);
        const { error } = await q;
        if (error) throw new Error(error.message);
      }
    } else {
      const markup = Number(data.markup);
      if (!(Number.isFinite(markup) && markup > 0 && markup < 5000))
        throw new Error("Acréscimo inválido.");
      const refCost = data.referenceCost == null ? null : Number(data.referenceCost);
      const refPrice = data.referencePrice == null ? null : Number(data.referencePrice);
      const { error } = await db.from("pricing_overrides").upsert(
        {
          product_id: data.productId,
          retail_markup: Number(markup.toFixed(2)),
          strategic: true,
          reference_cost: refCost != null && refCost > 0 ? refCost : null,
          reference_price: refPrice != null && refPrice > 0 ? refPrice : null,
          updated_at: new Date().toISOString(),
        },
        { onConflict: "product_id" },
      );
      if (error) throw new Error(error.message);
    }
    const { error: e2 } = await db.rpc("recompute_product_pricing", {
      p_product_id: data.productId,
    });
    if (e2) throw new Error(`Salvo, mas o recálculo falhou: ${e2.message}`);
    await db.from("activity_logs").insert({
      user_id: ctx.userId,
      action: data.remove ? "strategic_removed" : "strategic_saved",
      entity: "products",
      entity_id: data.productId,
      details: {
        markup: data.markup ?? null,
        referenceCost: data.referenceCost ?? null,
        referencePrice: data.referencePrice ?? null,
      },
    });
    return { ok: true };
  });

/** Histórico de um perfume (custo, preço, margem). */
export const productPriceHistory = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: { productId: string }) => data)
  .handler(async ({ data, context }): Promise<HistoryRow[]> => {
    await assertStaff(context as Ctx);
    const { data: rows, error } = await (context as Ctx).supabase
      .from("product_price_history")
      .select(
        "id, product_id, old_cost, new_cost, old_price, new_price, gross_profit, contribution, rule, flags, source, created_at, products(canonical_name)",
      )
      .eq("product_id", data.productId)
      .order("created_at", { ascending: false })
      .limit(50);
    if (error) throw new Error(error.message);
    return ((rows ?? []) as any[]).map((h) => ({
      id: h.id,
      productId: h.product_id,
      name: h.products?.canonical_name ?? "Perfume",
      oldCost: n(h.old_cost),
      newCost: n(h.new_cost),
      oldPrice: n(h.old_price),
      newPrice: n(h.new_price),
      gross: n(h.gross_profit),
      contribution: n(h.contribution),
      rule: h.rule,
      flags: Array.isArray(h.flags) ? h.flags : [],
      source: h.source,
      at: h.created_at,
    }));
  });
