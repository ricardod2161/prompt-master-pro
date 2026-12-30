const brlFormatter = new Intl.NumberFormat("pt-BR", {
  style: "currency",
  currency: "BRL",
});

const qtyFormatter = new Intl.NumberFormat("pt-BR", {
  minimumFractionDigits: 0,
  maximumFractionDigits: 3,
});

export function formatBRL(value: number | null | undefined): string {
  const num = Number(value ?? 0);
  return brlFormatter.format(Number.isFinite(num) ? num : 0);
}

export function formatQty(value: number | null | undefined): string {
  const num = Number(value ?? 0);
  return qtyFormatter.format(Number.isFinite(num) ? num : 0);
}
