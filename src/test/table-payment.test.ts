import { describe, expect, it } from "vitest";
import { parseCents, validateReceipt } from "@/lib/table-payment";

describe("Recebimentos da mesa", () => {
  it("lê valores brasileiros sem perder centavos", () => {
    expect(parseCents("61,40")).toBe(6140);
    expect(parseCents("30.7")).toBe(3070);
    expect(parseCents("10")).toBe(1000);
  });
  it.each(["-1", "2.111", "", "1e2", "1,2,3", "0"])("recusa %s", value => {
    expect(validateReceipt(parseCents(value),6140,"pix",true)).not.toBe("");
  });
  it("impede excesso, dinheiro sem caixa e forma ausente", () => {
    expect(validateReceipt(6141,6140,"credit",true)).not.toBe("");
    expect(validateReceipt(6140,6140,"cash",false)).not.toBe("");
    expect(validateReceipt(6140,6140,"",true)).not.toBe("");
  });
  it("aceita parcelas e saldo integral", () => {
    expect(validateReceipt(3070,6140,"cash",true)).toBe("");
    expect(validateReceipt(3070,3070,"debit",true)).toBe("");
  });
});
