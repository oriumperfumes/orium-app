import { describe, expect, it } from "vitest";
import { hideConsultWhenReal, isConsultSupplier } from "./consult-supplier";

const rasha = { use_for_pricing: false, use_for_purchasing: false };
const mrx = { use_for_pricing: true, use_for_purchasing: true };

describe("fornecedor só de consulta (Rasha)", () => {
  it("reconhece só quem não precifica nem compra", () => {
    expect(isConsultSupplier(rasha)).toBe(true);
    expect(isConsultSupplier(mrx)).toBe(false);
    expect(isConsultSupplier({ use_for_pricing: false, use_for_purchasing: true })).toBe(false);
    expect(isConsultSupplier(null)).toBe(false);
  });

  it("some do perfume que tem fornecedor de verdade", () => {
    const offers = [
      { s: "MRX", f: mrx },
      { s: "Rasha", f: rasha },
    ];
    expect(hideConsultWhenReal(offers, (o) => isConsultSupplier(o.f)).map((o) => o.s)).toEqual(["MRX"]);
  });

  it("fica no perfume que só existe nele (criado no Novo pedido)", () => {
    const offers = [{ s: "Rasha", f: rasha }];
    expect(hideConsultWhenReal(offers, (o) => isConsultSupplier(o.f)).map((o) => o.s)).toEqual(["Rasha"]);
  });
});
