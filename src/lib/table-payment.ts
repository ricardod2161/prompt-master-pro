export const paymentNames = { cash: "Dinheiro", pix: "Pix", debit: "Débito", credit: "Crédito" } as const;
export type Method = keyof typeof paymentNames;
export const money = (cents: number) => (cents / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

export function parseCents(input: string) {
  const found = /^(\d{1,8})(?:[,.](\d{1,2}))?$/.exec(input.trim());
  return found ? Number(found[1]) * 100 + Number((found[2] ?? "").padEnd(2, "0")) : 0;
}

export function validateReceipt(amount: number, due: number, method: Method | "", cashOpen: boolean) {
  if (!method) return "Selecione como o cliente pagou.";
  if (method === "cash" && !cashOpen) return "Abra o caixa antes de receber em dinheiro.";
  if (!Number.isSafeInteger(amount) || amount <= 0) return "Informe um valor válido, como 30,70.";
  if (amount > due) return "O valor supera o saldo da mesa.";
  return "";
}
