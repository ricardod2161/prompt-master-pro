// Pure receipt formatter shared by the edge function and the unit tests.
// It contains no Deno/network APIs on purpose so it can be tested directly.

export interface ReceiptData {
  /** Confirmed amount of THIS payment (from the database). */
  amount: number;
  customerName: string;
  /** Total of the bill (from the database). */
  totalAmount: number;
  /** Sum of CONFIRMED payments only. */
  totalPaid: number;
  /** Sum of payments still awaiting operator confirmation. */
  totalAwaiting: number;
  /** totalAmount - totalPaid, never negative. */
  remainingBalance: number;
  /** Number of CONFIRMED payments on the bill. */
  paymentsCount: number;
  splitType: string;
  tableNumber?: number | null;
  paymentId: string;
}

export function brl(value: number): string {
  return new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(value);
}

export function splitLabel(splitType: string): string {
  if (splitType === "equal") return "Divisão por pessoas";
  if (splitType === "by_order") return "Divisão por pedido";
  return "Valor personalizado";
}

/**
 * Receipt of an ALREADY CONFIRMED payment.
 * A receipt never carries a Pix charge: it confirms what happened, it does not
 * request a future payment.
 */
export function buildReceiptMessage(d: ReceiptData): string {
  const table = d.tableNumber ? ` - Mesa ${d.tableNumber}` : "";
  const settled = d.remainingBalance <= 0.01;

  let message =
    `✅ *Comprovante de Pagamento${table}*\n\n` +
    `Olá ${d.customerName}! Seu pagamento foi *confirmado* pelo estabelecimento.\n\n` +
    `💰 *Valor confirmado: ${brl(d.amount)}*\n` +
    `📋 ${splitLabel(d.splitType)}\n` +
    `🧾 Comprovante: ${d.paymentId.slice(0, 8).toUpperCase()}\n\n` +
    `━━━━━━━━━━━━━━━━\n` +
    `📊 *Situação da conta:*\n` +
    `• Total: ${brl(d.totalAmount)}\n` +
    `• Pago (confirmado): ${brl(d.totalPaid)}\n` +
    `• Pagamentos confirmados: ${d.paymentsCount}\n`;

  if (d.totalAwaiting > 0.001) {
    message += `• Aguardando confirmação: ${brl(d.totalAwaiting)}\n`;
  }

  message += `• Restante: ${brl(d.remainingBalance)}\n` + `━━━━━━━━━━━━━━━━\n`;

  message += settled
    ? `\n🎉 Conta quitada. Obrigado pela preferência! 💚`
    : `\nObrigado! Assim que o restante for pago avisaremos por aqui. 💚`;

  return message;
}

/** Message shown/sent when a payment is only REGISTERED (still pending). */
export function buildPendingRequestMessage(customerName: string, amount: number): string {
  return (
    `🕒 *Solicitação de pagamento registrada*\n\n` +
    `Olá ${customerName}! Registramos sua solicitação de ${brl(amount)}.\n` +
    `Ela está *aguardando confirmação do estabelecimento* e ainda não consta como paga.`
  );
}
