import { describe, it, expect } from "vitest";
import {
  computeEqualSplitPlanCents,
  nextEqualShareCents,
  parseCentInput,
  formatCentInput,
  formatBRLFromCents,
  getCoveredOrderIds,
  hasDirectUnitPix,
} from "@/lib/split-bill-math";

describe("split-bill-math (divisão de conta em centavos)", () => {
  it("divide R$ 95,80 em 2 pessoas: 1ª parte R$ 47,90 e 2ª parte R$ 47,90 (nunca R$ 23,95)", () => {
    const first = nextEqualShareCents(9580, 2, 0);
    expect(first.nextCents).toBe(4790);
    expect(first.remainingPeople).toBe(2);
    expect(first.planCents).toEqual([4790, 4790]);

    const second = nextEqualShareCents(9580 - 4790, 2, 1);
    expect(second.nextCents).toBe(4790);
    expect(second.remainingPeople).toBe(1);
    expect(second.planCents).toEqual([4790]);
  });

  it("divide R$ 100,00 por 3 pessoas distribuindo o resto exatamente em centavos", () => {
    const plan = computeEqualSplitPlanCents(10000, 3);
    expect(plan).toEqual([3334, 3333, 3333]);
    expect(plan.reduce((a, b) => a + b, 0)).toBe(10000);

    const p1 = nextEqualShareCents(10000, 3, 0);
    const p2 = nextEqualShareCents(10000 - p1.nextCents, 3, 1);
    const p3 = nextEqualShareCents(10000 - p1.nextCents - p2.nextCents, 3, 2);
    expect([p1.nextCents, p2.nextCents, p3.nextCents]).toEqual([3334, 3333, 3333]);
  });

  it("permite valor livre R$ 30,00 + R$ 65,80 em conta de R$ 95,80 com limite máximo", () => {
    const part1 = parseCentInput("3000", 9580);
    expect(part1).toBe(3000);
    expect(formatCentInput(part1)).toBe("30,00");
    expect(formatBRLFromCents(part1)).toBe("R$\u00a030,00");

    const part2 = parseCentInput("999999", 9580 - part1);
    expect(part2).toBe(6580);
    expect(formatCentInput(part2)).toBe("65,80");
  });

  it("impede seleção repetida de pedidos já pagos ou pendentes", () => {
    const covered = getCoveredOrderIds([
      { status: "confirmed", split_details: { selectedOrders: ["ord-1"] } },
      { status: "pending", split_details: { selectedOrders: ["ord-2"] } },
      { status: "rejected", split_details: { selectedOrders: ["ord-3"] } },
    ]);
    expect(covered.has("ord-1")).toBe(true);
    expect(covered.has("ord-2")).toBe(true);
    expect(covered.has("ord-3")).toBe(false);
  });

  it("exige chave Pix e nome do recebedor configurados na unidade", () => {
    expect(hasDirectUnitPix(null)).toBe(false);
    expect(hasDirectUnitPix({ pix_key: "abc@pix.com", pix_merchant_name: null })).toBe(false);
    expect(hasDirectUnitPix({ pix_key: "   ", pix_merchant_name: "PIZZARIA" })).toBe(false);
    expect(hasDirectUnitPix({ pix_key: "abc@pix.com", pix_merchant_name: "PIZZARIA SERRA" })).toBe(true);
  });
});
