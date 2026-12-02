/**
 * FORNECEDOR "SÓ CONSULTA" (ex.: Rasha) — regra única.
 *
 * Ele existe só para trazer ao Novo pedido perfumes que NÃO temos no sistema.
 * Nunca é fornecedor nem base de preço de um perfume que já tem fornecedor de
 * verdade (MRX, Smart, KL…): nesses, as ofertas dele não aparecem em nenhuma
 * lista. Só sobram nos perfumes criados a partir dele (sem outro fornecedor).
 * No preço ele já não entra (`use_for_pricing = false` em pricing_compute).
 */
export type SupplierFlags =
  { use_for_pricing?: boolean | null; use_for_purchasing?: boolean | null } | null | undefined;

export const isConsultSupplier = (s: SupplierFlags): boolean =>
  !!s && s.use_for_pricing === false && s.use_for_purchasing === false;

/** Tira as ofertas de consulta quando o perfume tem pelo menos um fornecedor de verdade. */
export function hideConsultWhenReal<T>(offers: T[], consult: (o: T) => boolean): T[] {
  return offers.some((o) => !consult(o)) ? offers.filter((o) => !consult(o)) : offers;
}
