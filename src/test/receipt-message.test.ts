import { describe, it, expect } from "vitest";
import {
  buildReceiptMessage,
  buildPendingRequestMessage,
  brl,
  splitLabel,
} from "../../supabase/functions/_shared/receipt-message";

const base = {
  amount: 25,
  customerName: "Ana",
  totalAmount: 100,
  totalPaid: 25,
  totalAwaiting: 0,
  remainingBalance: 75,
  paymentsCount: 1,
  splitType: "custom",
  tableNumber: 9001,
  paymentId: "11111111-2222-3333-4444-555555555555",
};

describe("comprovante (formatador puro)", () => {
  it("mostra valor confirmado, total, pago e restante", () => {
    const m = buildReceiptMessage(base);
    expect(m).toContain("Comprovante de Pagamento");
    expect(m).toContain("Mesa 9001");
    expect(m).toContain(brl(25));
    expect(m).toContain(brl(100));
    expect(m).toContain(brl(75));
    expect(m).toContain("Pagamentos confirmados: 1");
  });

  it("nunca inclui código Pix no comprovante", () => {
    const m = buildReceiptMessage(base);
    expect(m).not.toMatch(/pague via pix/i);
    expect(m).not.toMatch(/0002012/); // prefixo de payload EMV Pix
  });

  it("só cita 'aguardando confirmação' quando existe valor pendente", () => {
    expect(buildReceiptMessage(base)).not.toMatch(/Aguardando confirmação/);
    const withPending = buildReceiptMessage({ ...base, totalAwaiting: 10 });
    expect(withPending).toContain("Aguardando confirmação");
    expect(withPending).toContain(brl(10));
  });

  it("pendentes não entram no total pago nem no restante", () => {
    const m = buildReceiptMessage({ ...base, totalAwaiting: 40 });
    // remainingBalance = total - confirmados, pendentes não abatem
    expect(m).toContain(`• Pago (confirmado): ${brl(25)}`);
    expect(m).toContain(`• Restante: ${brl(75)}`);
  });

  it("declara conta quitada apenas com saldo zero", () => {
    expect(buildReceiptMessage(base)).not.toMatch(/quitada/);
    const settled = buildReceiptMessage({ ...base, totalPaid: 100, remainingBalance: 0 });
    expect(settled).toMatch(/quitada/);
  });

  it("mensagem de solicitação pendente nunca afirma pagamento", () => {
    const m = buildPendingRequestMessage("Ana", 25);
    expect(m).toMatch(/aguardando confirmação/i);
    expect(m).not.toMatch(/comprovante de pagamento/i);
    expect(m).not.toMatch(/totalmente paga/i);
  });

  it("rotula corretamente o tipo de divisão", () => {
    expect(splitLabel("equal")).toBe("Divisão por pessoas");
    expect(splitLabel("by_order")).toBe("Divisão por pedido");
    expect(splitLabel("custom")).toBe("Valor personalizado");
  });
});
