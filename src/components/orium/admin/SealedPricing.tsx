import { useEffect, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import {
  AlertTriangle,
  BadgeDollarSign,
  History,
  Loader2,
  Plus,
  RefreshCcw,
  Search,
  ShieldCheck,
  SlidersHorizontal,
  Star,
  Trash2,
} from "lucide-react";
import { brl } from "@/lib/format";
import { cn } from "@/lib/utils";
import {
  getSealedPricing,
  previewSealedPricing,
  saveSealedPricing,
  saveStrategicProduct,
  type BoardRow,
  type HistoryRow,
  type PriceTier,
  type SealedPreview,
  type SealedSettings,
  type VariableCost,
} from "@/lib/sealed-pricing.functions";
import { pricingSearch, type PricingSearchRow } from "@/lib/pricing-admin.functions";
import {
  PxCard,
  PxCardBody,
  PxCardHead,
  PxDialog,
  PxInput,
  PxKpi,
  PxKpiRow,
  PxNote,
  PxPrimary,
  PxSecondary,
  PxSection,
  PxStat,
  PxSwitchRow,
  PxTag,
} from "@/components/orium/admin/PricingUI";
import { MoneyInput, PercentInput } from "@/components/orium/admin/PriceBits";

/* ------------------------------------------------------------------ *
 * Lacrados: preço automático. Só apresentação e formulário — a conta
 * vive no banco (sealed_price_quote). Toda mudança mostra antes quantos
 * perfumes mudam de preço (sealed_pricing_preview) e nada é gravado
 * sem confirmação.
 * ------------------------------------------------------------------ */

const QK = ["admin-sealed-pricing"];

/** Avisos do banco em português simples. */
export const FLAG_LABEL: Record<string, string> = {
  protegido: "Subiu para proteger o lucro",
  lucro_abaixo_minimo: "Lucro abaixo do mínimo",
  contribuicao_abaixo_meta: "Sobra abaixo da meta",
  custo_acima_referencia: "Custo subiu",
  sem_custo: "Sem custo do fornecedor",
};

const RULE_LABEL: Record<string, string> = {
  tabela: "Tabela",
  estrategico: "Estratégico",
  fixo: "Preço fixo",
  individual: "Margem própria",
  abaixo_tabela: "Abaixo da tabela",
  acima_tabela: "Acima da tabela",
  margem: "Regra antiga",
  sem_custo: "Sem custo",
};

const ALERT_FLAGS = [
  "lucro_abaixo_minimo",
  "contribuicao_abaixo_meta",
  "custo_acima_referencia",
  "sem_custo",
];

function FlagChip({ flag }: { flag: string }) {
  const bad = flag !== "protegido";
  return (
    <span
      className={cn(
        "inline-flex h-6 shrink-0 items-center rounded-full px-2.5 text-[12px] font-bold",
        bad ? "bg-[#2A2418] text-[#F5C26B]" : "bg-[#232323] text-[#A9A9A9]",
      )}
    >
      {FLAG_LABEL[flag] ?? flag}
    </span>
  );
}

const when = (iso: string | null) =>
  iso
    ? new Intl.DateTimeFormat("pt-BR", {
        day: "2-digit",
        month: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
      }).format(new Date(iso))
    : "—";

function useSealed() {
  const get = useServerFn(getSealedPricing);
  return useQuery({ queryKey: QK, queryFn: () => get(), staleTime: 30_000 });
}

/** Prévia ao vivo (atraso curto para não consultar a cada tecla). */
function useLivePreview(patch: Partial<SealedSettings> | null) {
  const preview = useServerFn(previewSealedPricing);
  const [debounced, setDebounced] = useState(patch);
  const key = JSON.stringify(patch);
  useEffect(() => {
    const t = setTimeout(() => setDebounced(patch), 450);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return useQuery({
    queryKey: ["admin-sealed-preview", JSON.stringify(debounced)],
    queryFn: () => preview({ data: { patch: debounced ?? {} } }),
    enabled: debounced != null,
    staleTime: 10_000,
    retry: false,
  });
}

function PreviewBox({ q }: { q: ReturnType<typeof useLivePreview> }) {
  if (q.isPending && q.fetchStatus !== "idle")
    return (
      <PxNote>
        <span className="inline-flex items-center gap-2">
          <Loader2 className="size-4 animate-spin" /> Conferindo quantos preços mudam…
        </span>
      </PxNote>
    );
  if (q.error) return <PxNote tone="danger">{(q.error as Error).message}</PxNote>;
  const p = q.data as SealedPreview | undefined;
  if (!p) return null;
  if (!p.changed) return <PxNote tone="good">Nenhum preço muda com esta configuração.</PxNote>;
  return (
    <div className="min-w-0 space-y-3">
      <div className="grid grid-cols-3 gap-2">
        <PxStat label="Mudam" value={p.changed} tone="gold" />
        <PxStat label="Sobem" value={p.up} />
        <PxStat label="Descem" value={p.down} />
      </div>
      {p.protectedCount ? (
        <PxNote>
          {p.protectedCount} subiriam acima da tabela para garantir o lucro mínimo e a sobra depois
          das taxas.
        </PxNote>
      ) : null}
      <ul className="min-w-0 divide-y divide-white/5 rounded-[20px] bg-[#232323]">
        {p.rows.map((r) => (
          <li
            key={r.productId}
            className="flex min-w-0 items-center gap-3 px-4 py-2.5 text-[13.5px]"
          >
            <span className="min-w-0 flex-1 truncate">{r.name}</span>
            <span className="shrink-0 text-[#8C8C8C] tabular-nums">custo {brl(r.cost)}</span>
            <span className="shrink-0 tabular-nums text-[#8C8C8C] line-through">{brl(r.from)}</span>
            <span
              className={cn(
                "shrink-0 font-bold tabular-nums",
                (r.to ?? 0) > (r.from ?? 0) ? "text-[#FFD599]" : "text-[#7FCF9F]",
              )}
            >
              {brl(r.to)}
            </span>
          </li>
        ))}
      </ul>
      {p.changed > p.rows.length ? (
        <p className="text-[12.5px] text-[#6F6F6F]">
          Mostrando as {p.rows.length} maiores mudanças de {p.changed}.
        </p>
      ) : null}
    </div>
  );
}

/* ------------------------------- painel ------------------------------- */

export function SealedPricingCard() {
  const qc = useQueryClient();
  const { data, isPending, error } = useSealed();
  const save = useServerFn(saveSealedPricing);
  const [editing, setEditing] = useState(false);
  const [confirmOn, setConfirmOn] = useState<boolean | null>(null);
  const [strategic, setStrategic] = useState<BoardRow | "new" | null>(null);
  const [busy, setBusy] = useState(false);

  const board = data?.board ?? [];
  const s = data?.settings;
  const strategics = board.filter((r) => r.strategic);
  const alerts = board.filter((r) => r.flags.some((f) => ALERT_FLAGS.includes(f)));
  const protectedCount = board.filter((r) => r.flags.includes("protegido")).length;
  const feesEmpty = s ? s.cardFeePercent === 0 && s.variableCosts.every((v) => !v.amount) : false;

  const toggle = async (next: boolean) => {
    setBusy(true);
    try {
      const r = await save({ data: { patch: { active: next } } });
      await qc.invalidateQueries({ queryKey: QK });
      toast.success(
        next
          ? `Preço automático ligado · ${r.changed} perfumes recalculados.`
          : "Preço automático desligado: volta a regra de antes.",
      );
      setConfirmOn(null);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <PxCard i={2}>
      <PxCardHead
        title="Lacrados: preço automático"
        icon={<BadgeDollarSign className="size-5" />}
        sub="Preço do frasco segue o custo do fornecedor de referência no Pix, pela tabela e pelos estratégicos. Decants não mudam."
      >
        {s ? <PxTag gold={s.active}>{s.active ? "Ligado" : "Desligado"}</PxTag> : null}
      </PxCardHead>
      <PxCardBody className="space-y-4">
        {error ? <PxNote tone="danger">{(error as Error).message}</PxNote> : null}

        <PxSwitchRow
          title="Atualizar os preços dos lacrados sozinho"
          hint={
            s?.active
              ? "A cada leitura dos fornecedores (05h e 08h) o custo é conferido e o preço acompanha."
              : "Desligado: os preços seguem a regra de antes (custo médio + margem)."
          }
          checked={s?.active === true}
          onChange={(v) => setConfirmOn(v)}
        />

        <PxKpiRow>
          <PxKpi
            i={0}
            label="Fornecedor de referência"
            icon={<RefreshCcw className="size-[18px]" />}
            loading={isPending}
            value={data?.reference?.name ?? "—"}
            foot={
              data?.reference
                ? `Pix −${(data.reference.pixDiscount ?? 0).toString().replace(".", ",")}% · lido ${when(data.reference.lastSync)}`
                : "Marque um fornecedor como Preferido"
            }
          />
          <PxKpi
            i={1}
            label="Estratégicos"
            icon={<Star className="size-[18px]" />}
            loading={isPending}
            value={strategics.length}
            foot="custo + acréscimo fixo"
          />
          <PxKpi
            i={2}
            label="Precisam de atenção"
            icon={<AlertTriangle className="size-[18px]" />}
            loading={isPending}
            value={alerts.length}
            foot={alerts.length ? "lucro ou sobra abaixo da meta" : "tudo dentro da meta"}
            hero={alerts.length > 0}
          />
          <PxKpi
            i={3}
            label="Protegidos"
            icon={<ShieldCheck className="size-[18px]" />}
            loading={isPending}
            value={protectedCount}
            foot="subiram acima da tabela"
          />
        </PxKpiRow>

        {s && feesEmpty ? (
          <PxNote tone="warning">
            Taxas e custos variáveis ainda estão zerados (cartão, bolsa, fita, mostruário). Preencha
            em “Ajustar regras” para a sobra mínima de {brl(s.minContribution)} ser conferida de
            verdade.
          </PxNote>
        ) : null}

        <div className="flex flex-wrap gap-2">
          <PxPrimary
            onClick={() => setEditing(true)}
            icon={<SlidersHorizontal className="size-[18px]" />}
            disabled={!s}
          >
            Ajustar regras
          </PxPrimary>
          <PxSecondary onClick={() => setStrategic("new")} icon={<Plus className="size-4" />}>
            Novo estratégico
          </PxSecondary>
        </div>

        <PxSection title="Perfumes estratégicos">
          {strategics.length === 0 && !isPending ? (
            <PxNote>Nenhum perfume estratégico.</PxNote>
          ) : null}
          <ul className="min-w-0 space-y-2">
            {strategics.map((r) => (
              <BoardItem key={r.productId} r={r} onClick={() => setStrategic(r)} />
            ))}
          </ul>
        </PxSection>

        {alerts.filter((r) => !r.strategic).length ? (
          <PxSection title="Precisam de atenção">
            <ul className="min-w-0 space-y-2">
              {alerts
                .filter((r) => !r.strategic)
                .map((r) => (
                  <BoardItem key={r.productId} r={r} />
                ))}
            </ul>
          </PxSection>
        ) : null}

        <HistoryList rows={data?.history ?? []} />
      </PxCardBody>

      {s && editing ? <RulesDialog settings={s} onClose={() => setEditing(false)} /> : null}

      <PxDialog
        open={confirmOn != null}
        onClose={() => (busy ? null : setConfirmOn(null))}
        icon={<BadgeDollarSign className="size-5" />}
        title={confirmOn ? "Ligar o preço automático?" : "Desligar o preço automático?"}
        description={
          confirmOn
            ? "O custo passa a ser o do fornecedor de referência (Pix) e o preço segue a tabela e os estratégicos."
            : "Os preços voltam para a regra de antes (custo médio + margem)."
        }
        footer={
          <>
            <PxSecondary onClick={() => setConfirmOn(null)} disabled={busy}>
              Cancelar
            </PxSecondary>
            <PxPrimary onClick={() => toggle(confirmOn === true)} loading={busy}>
              {confirmOn ? "Ligar e recalcular" : "Desligar"}
            </PxPrimary>
          </>
        }
      >
        {confirmOn ? (
          <PxNote>
            A prévia abaixo usa o custo já apurado. Ao ligar, o custo de cada perfume é conferido de
            novo no fornecedor de referência, então alguns números podem mudar um pouco.
          </PxNote>
        ) : null}
        {confirmOn != null ? <TogglePreview active={confirmOn} /> : null}
      </PxDialog>

      {strategic ? (
        <StrategicDialog
          row={strategic === "new" ? null : strategic}
          onClose={() => setStrategic(null)}
        />
      ) : null}
    </PxCard>
  );
}

function TogglePreview({ active }: { active: boolean }) {
  const q = useLivePreview({ active });
  return <PreviewBox q={q} />;
}

function BoardItem({ r, onClick }: { r: BoardRow; onClick?: () => void }) {
  const Tag = onClick ? "button" : "div";
  return (
    <li>
      <Tag
        {...(onClick ? { type: "button" as const, onClick } : {})}
        className={cn(
          "flex w-full min-w-0 flex-col gap-2 rounded-[20px] bg-[#232323] px-4 py-3 text-left",
          onClick && "press transition-colors hover:bg-[#2A2A2A]",
        )}
      >
        <div className="flex min-w-0 items-center gap-3">
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[15px] font-semibold">
              {r.name}
              {r.volumeMl ? (
                <span className="font-normal text-[#8C8C8C]"> · {r.volumeMl} ml</span>
              ) : null}
            </span>
            <span className="block truncate text-[12.5px] text-[#8C8C8C]">
              {r.brand ?? ""} · custo {brl(r.cost)} {r.supplier ? `(${r.supplier})` : ""}
              {r.strategic && r.markup != null ? ` · +${brl(r.markup)}` : ""}
              {r.rule ? ` · ${RULE_LABEL[r.rule] ?? r.rule}` : ""}
            </span>
          </span>
          <span className="shrink-0 text-right">
            <span className="block text-[17px] font-bold tabular-nums">{brl(r.price)}</span>
            <span className="block text-[12px] text-[#8C8C8C] tabular-nums">
              lucro {brl(r.gross)} · sobra {brl(r.contribution)}
            </span>
          </span>
        </div>
        {r.flags.length ||
        (r.referencePrice != null && r.price != null && r.price !== r.referencePrice) ? (
          <div className="flex flex-wrap gap-1.5">
            {r.flags.map((f) => (
              <FlagChip key={f} flag={f} />
            ))}
            {r.strategic && r.referencePrice != null ? (
              <span className="inline-flex h-6 items-center rounded-full bg-[#1A1A1A] px-2.5 text-[12px] text-[#8C8C8C]">
                início: {brl(r.referenceCost)} → {brl(r.referencePrice)}
              </span>
            ) : null}
          </div>
        ) : null}
      </Tag>
    </li>
  );
}

function HistoryList({ rows }: { rows: HistoryRow[] }) {
  const [all, setAll] = useState(false);
  if (!rows.length) return null;
  const shown = all ? rows : rows.slice(0, 8);
  return (
    <PxSection title="Histórico de custos e preços">
      <ul className="min-w-0 divide-y divide-white/5 rounded-[20px] bg-[#232323]">
        {shown.map((h) => {
          const costChanged = h.oldCost !== h.newCost;
          const up = (h.newPrice ?? 0) > (h.oldPrice ?? 0);
          return (
            <li key={h.id} className="flex min-w-0 items-center gap-3 px-4 py-2.5 text-[13.5px]">
              <History className="size-4 shrink-0 text-[#6F6F6F]" />
              <span className="min-w-0 flex-1">
                <span className="block truncate font-semibold">{h.name}</span>
                <span className="block truncate text-[12px] text-[#8C8C8C]">
                  {when(h.at)}
                  {costChanged ? ` · custo ${brl(h.oldCost)} → ${brl(h.newCost)}` : ""}
                  {h.source === "regra"
                    ? " · regra mudou"
                    : h.source === "manual"
                      ? " · à mão"
                      : ""}
                </span>
              </span>
              {h.oldPrice !== h.newPrice ? (
                <span className="shrink-0 tabular-nums">
                  <span className="text-[#8C8C8C] line-through">{brl(h.oldPrice)}</span>{" "}
                  <span className={cn("font-bold", up ? "text-[#FFD599]" : "text-[#7FCF9F]")}>
                    {brl(h.newPrice)}
                  </span>
                </span>
              ) : (
                <span className="shrink-0 text-[12px] text-[#8C8C8C]">preço mantido</span>
              )}
            </li>
          );
        })}
      </ul>
      {rows.length > 8 ? (
        <PxSecondary onClick={() => setAll((v) => !v)}>
          {all ? "Mostrar menos" : `Ver mais (${rows.length - 8})`}
        </PxSecondary>
      ) : null}
    </PxSection>
  );
}

/* ------------------------------ regras ------------------------------ */

function RulesDialog({ settings, onClose }: { settings: SealedSettings; onClose: () => void }) {
  const qc = useQueryClient();
  const save = useServerFn(saveSealedPricing);
  const [f, setF] = useState<SealedSettings>(settings);
  const [busy, setBusy] = useState(false);
  const set = <K extends keyof SealedSettings>(k: K, v: SealedSettings[K]) =>
    setF((x) => ({ ...x, [k]: v }));

  const patch = useMemo(
    () => ({
      tiers: f.tiers,
      aboveTableMarkup: f.aboveTableMarkup,
      minTableCost: f.minTableCost,
      minGrossProfit: f.minGrossProfit,
      minContribution: f.minContribution,
      cardFeePercent: f.cardFeePercent,
      pixFeePercent: f.pixFeePercent,
      variableCosts: f.variableCosts,
      priceStep: f.priceStep,
    }),
    [f],
  );
  const preview = useLivePreview(settings.active ? patch : { ...patch, active: true });
  const fixedTotal = f.variableCosts.reduce((a, v) => a + (Number(v.amount) || 0), 0);

  const submit = async () => {
    setBusy(true);
    try {
      const r = await save({ data: { patch } });
      await qc.invalidateQueries({ queryKey: QK });
      toast.success(
        settings.active
          ? `Regras salvas · ${r.changed} preços atualizados.`
          : "Regras salvas. Ligue o preço automático para aplicar.",
      );
      onClose();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const tier = (i: number, k: keyof PriceTier, v: number | null) =>
    set(
      "tiers",
      f.tiers.map((t, j) => (j === i ? { ...t, [k]: v ?? 0 } : t)),
    );
  const vc = (i: number, patchV: Partial<VariableCost>) =>
    set(
      "variableCosts",
      f.variableCosts.map((v, j) => (j === i ? { ...v, ...patchV } : v)),
    );

  return (
    <PxDialog
      open
      wide
      onClose={() => (busy ? null : onClose())}
      icon={<SlidersHorizontal className="size-5" />}
      title="Regras dos lacrados"
      description={
        settings.active
          ? "Tudo aqui vale na hora para os frascos lacrados. Decants, atacado e pedidos feitos não mudam."
          : "O preço automático está desligado: a prévia mostra o que mudaria se estivesse ligado."
      }
      footer={
        <>
          <PxSecondary onClick={onClose} disabled={busy}>
            Cancelar
          </PxSecondary>
          <PxPrimary onClick={submit} loading={busy}>
            Salvar regras
          </PxPrimary>
        </>
      }
    >
      <div className="grid min-w-0 gap-4 lg:grid-cols-2">
        <div className="min-w-0 space-y-4">
          <PxSection title="Tabela de preços">
            <p className="text-[13px] leading-snug text-[#8C8C8C]">
              Custo no fornecedor (Pix) até o valor da esquerda → preço de venda da direita.
            </p>
            <ul className="min-w-0 space-y-2">
              {f.tiers.map((t, i) => (
                <li key={i} className="flex min-w-0 items-end gap-2">
                  <MoneyInput
                    id={`tier-c-${i}`}
                    label={i === 0 ? "Custo até" : undefined}
                    value={t.max_cost}
                    onChange={(v) => tier(i, "max_cost", v)}
                    className="flex-1"
                  />
                  <MoneyInput
                    id={`tier-p-${i}`}
                    label={i === 0 ? "Vende por" : undefined}
                    value={t.price}
                    onChange={(v) => tier(i, "price", v)}
                    className="flex-1"
                  />
                  <button
                    type="button"
                    aria-label="Tirar faixa"
                    onClick={() =>
                      set(
                        "tiers",
                        f.tiers.filter((_, j) => j !== i),
                      )
                    }
                    className="press grid size-[52px] shrink-0 place-items-center rounded-[18px] bg-[#232323] text-[#8C8C8C] hover:text-white"
                  >
                    <Trash2 className="size-4" />
                  </button>
                </li>
              ))}
            </ul>
            <PxSecondary
              icon={<Plus className="size-4" />}
              onClick={() => {
                const last = f.tiers[f.tiers.length - 1];
                set("tiers", [
                  ...f.tiers,
                  { max_cost: (last?.max_cost ?? 0) + 50, price: (last?.price ?? 0) + 60 },
                ]);
              }}
            >
              Nova faixa
            </PxSecondary>
            <div className="grid grid-cols-2 gap-2">
              <MoneyInput
                id="above"
                label="Acima da tabela: custo +"
                value={f.aboveTableMarkup}
                onChange={(v) => set("aboveTableMarkup", v ?? 0)}
              />
              <MoneyInput
                id="mintab"
                label="Tabela vale a partir de"
                hint={`Abaixo disso (ex.: 30 ml): custo + ${brl(f.retailMarkup)}.`}
                value={f.minTableCost}
                onChange={(v) => set("minTableCost", v ?? 0)}
              />
            </div>
          </PxSection>
        </div>

        <div className="min-w-0 space-y-4">
          <PxSection title="Proteção do lucro">
            <div className="grid grid-cols-2 gap-2">
              <MoneyInput
                id="ming"
                label="Lucro bruto mínimo"
                value={f.minGrossProfit}
                onChange={(v) => set("minGrossProfit", v ?? 0)}
              />
              <MoneyInput
                id="minc"
                label="Sobra mínima"
                hint="Depois de taxas e custos abaixo."
                value={f.minContribution}
                onChange={(v) => set("minContribution", v ?? 0)}
              />
            </div>
            <p className="text-[13px] leading-snug text-[#8C8C8C]">
              Na tabela, o preço sobe sozinho (de {brl(f.priceStep)} em {brl(f.priceStep)}) até
              atingir os dois. Nos estratégicos o preço não muda sozinho: o perfume só ganha um
              aviso.
            </p>
          </PxSection>

          <PxSection title="Taxas e custos por venda">
            <div className="grid grid-cols-2 gap-2">
              <PercentInput
                id="cf"
                label="Taxa do cartão / parcelado"
                hint={
                  f.pixDiscountActive
                    ? `Sobre o preço do cartão (Pix + ${f.pixDiscountPercent}%).`
                    : undefined
                }
                value={f.cardFeePercent}
                onChange={(v) => set("cardFeePercent", v ?? 0)}
              />
              <PercentInput
                id="pf"
                label="Taxa do Pix"
                value={f.pixFeePercent}
                onChange={(v) => set("pixFeePercent", v ?? 0)}
              />
            </div>
            <ul className="min-w-0 space-y-2">
              {f.variableCosts.map((v, i) => (
                <li key={i} className="flex min-w-0 items-center gap-2">
                  <PxInput
                    aria-label="Nome do custo"
                    value={v.label}
                    onChange={(e) => vc(i, { label: e.target.value })}
                    className="flex-1"
                  />
                  <MoneyInput
                    id={`vc-${i}`}
                    value={v.amount}
                    onChange={(x) => vc(i, { amount: x ?? 0 })}
                    className="w-[150px] shrink-0"
                  />
                  <button
                    type="button"
                    aria-label="Tirar custo"
                    onClick={() =>
                      set(
                        "variableCosts",
                        f.variableCosts.filter((_, j) => j !== i),
                      )
                    }
                    className="press grid size-[52px] shrink-0 place-items-center rounded-[18px] bg-[#232323] text-[#8C8C8C] hover:text-white"
                  >
                    <Trash2 className="size-4" />
                  </button>
                </li>
              ))}
            </ul>
            <div className="flex items-center justify-between gap-2">
              <PxSecondary
                icon={<Plus className="size-4" />}
                onClick={() => set("variableCosts", [...f.variableCosts, { label: "", amount: 0 }])}
              >
                Outro custo
              </PxSecondary>
              <span className="text-[13px] text-[#8C8C8C] tabular-nums">
                Total por venda: {brl(fixedTotal)}
              </span>
            </div>
          </PxSection>

          <PxSection title="Arredondamento">
            <MoneyInput
              id="step"
              label="Arredondar para cima em múltiplos de"
              value={f.priceStep}
              onChange={(v) => set("priceStep", v ?? 10)}
            />
          </PxSection>
        </div>
      </div>

      <PxSection title="O que muda">
        <PreviewBox q={preview} />
      </PxSection>
    </PxDialog>
  );
}

/* --------------------------- estratégicos --------------------------- */

function StrategicDialog({ row, onClose }: { row: BoardRow | null; onClose: () => void }) {
  const qc = useQueryClient();
  const save = useServerFn(saveStrategicProduct);
  const search = useServerFn(pricingSearch);
  const [picked, setPicked] = useState<{ id: string; name: string; cost: number | null } | null>(
    row ? { id: row.productId, name: row.name, cost: row.cost } : null,
  );
  const [term, setTerm] = useState("");
  const [results, setResults] = useState<PricingSearchRow[]>([]);
  const [markup, setMarkup] = useState<number | null>(row?.markup ?? 150);
  const [refCost, setRefCost] = useState<number | null>(row?.referenceCost ?? row?.cost ?? null);
  const [refPrice, setRefPrice] = useState<number | null>(row?.referencePrice ?? null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (row || term.trim().length < 2) {
      setResults([]);
      return;
    }
    const t = setTimeout(() => {
      search({ data: { term } })
        .then(setResults)
        .catch(() => setResults([]));
    }, 300);
    return () => clearTimeout(t);
  }, [term, row, search]);

  const cost = picked?.cost ?? null;
  const price = cost != null && markup != null ? Math.ceil((cost + markup) / 10) * 10 : null;

  const run = async (remove = false) => {
    if (!picked) return;
    setBusy(true);
    try {
      await save({
        data: {
          productId: picked.id,
          markup,
          referenceCost: refCost,
          referencePrice: refPrice,
          remove,
        },
      });
      await qc.invalidateQueries({ queryKey: QK });
      toast.success(
        remove
          ? "Saiu dos estratégicos: volta para a tabela."
          : "Estratégico salvo e preço recalculado.",
      );
      onClose();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <PxDialog
      open
      onClose={() => (busy ? null : onClose())}
      icon={<Star className="size-5" />}
      title={row ? row.name : "Novo perfume estratégico"}
      description="Preço = custo do fornecedor + acréscimo fixo, arredondado para cima. Se o custo mudar, o preço acompanha e o lucro em reais fica igual."
      preview={
        picked ? (
          <div className="dash-hero min-w-0 p-5">
            <p className="text-[14px] font-semibold text-[#15130F]/70">
              Preço hoje com este acréscimo
            </p>
            <div className="mt-2 text-[34px] leading-none font-bold tracking-[-0.045em] tabular-nums">
              {brl(price)}
            </div>
            <p className="mt-2 text-[13.5px] text-[#15130F]/70">
              custo {brl(cost)} + {brl(markup)}
            </p>
          </div>
        ) : null
      }
      footer={
        <>
          {row ? (
            <PxSecondary
              onClick={() => run(true)}
              disabled={busy}
              icon={<Trash2 className="size-4" />}
            >
              Tirar
            </PxSecondary>
          ) : (
            <PxSecondary onClick={onClose} disabled={busy}>
              Cancelar
            </PxSecondary>
          )}
          <PxPrimary
            onClick={() => run(false)}
            loading={busy}
            disabled={!picked || !(Number(markup) > 0)}
          >
            Salvar
          </PxPrimary>
        </>
      }
    >
      {!row ? (
        <PxSection title="Perfume">
          {picked ? (
            <div className="flex min-w-0 items-center gap-2">
              <span className="min-w-0 flex-1 truncate text-[15px] font-semibold">
                {picked.name}
              </span>
              <PxSecondary onClick={() => setPicked(null)}>Trocar</PxSecondary>
            </div>
          ) : (
            <>
              <div className="relative">
                <Search className="pointer-events-none absolute top-1/2 left-4 size-4 -translate-y-1/2 text-[#6F6F6F]" />
                <PxInput
                  autoFocus
                  placeholder="Procurar perfume"
                  value={term}
                  onChange={(e) => setTerm(e.target.value)}
                  className="pl-10"
                />
              </div>
              <ul className="min-w-0 space-y-1.5">
                {results.map((r) => (
                  <li key={r.id}>
                    <button
                      type="button"
                      onClick={() => {
                        setPicked({ id: r.id, name: r.name, cost: r.cost });
                        setRefCost(r.cost);
                        setRefPrice(r.retail);
                      }}
                      className="press flex w-full min-w-0 items-center gap-3 rounded-[16px] bg-[#232323] px-4 py-2.5 text-left hover:bg-[#2A2A2A]"
                    >
                      <span className="min-w-0 flex-1 truncate text-[14px] font-semibold">
                        {r.name}
                      </span>
                      <span className="shrink-0 text-[12.5px] text-[#8C8C8C] tabular-nums">
                        custo {brl(r.cost)}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </>
          )}
        </PxSection>
      ) : null}
      <MoneyInput
        id="st-markup"
        label="Acréscimo fixo (lucro bruto)"
        value={markup}
        onChange={setMarkup}
      />
      <div className="grid grid-cols-2 gap-2">
        <MoneyInput
          id="st-rc"
          label="Custo de referência"
          hint="Avisa quando o custo passar disso."
          value={refCost}
          onChange={setRefCost}
        />
        <MoneyInput id="st-rp" label="Venda inicial" value={refPrice} onChange={setRefPrice} />
      </div>
      {row?.flags.length ? (
        <div className="flex flex-wrap gap-1.5">
          {row.flags.map((fl) => (
            <FlagChip key={fl} flag={fl} />
          ))}
        </div>
      ) : null}
    </PxDialog>
  );
}
