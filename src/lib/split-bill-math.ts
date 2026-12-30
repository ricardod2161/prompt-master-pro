// Pure integer-cent math for Split Bill — avoids floating-point drift and
// prevents re-dividing the remaining balance by the original people count.

export interface DirectPixConfig {
  pix_key?: string | null;
  pix_merchant_name?: string | null;
  pix_merchant_city?: string | null;
}

export function toCents(amount: number): number {
  if (!Number.isFinite(amount)) return 0;
  return Math.round(amount * 100);
}

export function fromCents(cents: number): number {
  return Math.round(cents) / 100;
}

export function formatBRLFromCents(cents: number): string {
  return new Intl.NumberFormat("pt-BR", {
    style: "currency",
    currency: "BRL",
  }).format(fromCents(cents));
}

/**
 * Parses a pt-BR cent-based currency input (e.g., "3000" -> 3000 cents = R$ 30,00).
 * Clamps between 0 and maxCents.
 */
export function parseCentInput(raw: string, maxCents: number): number {
  const digits = raw.replace(/\D/g, "").slice(0, 9);
  if (!digits) return 0;
  const parsed = Number.parseInt(digits, 10);
  if (!Number.isFinite(parsed) || parsed <= 0) return 0;
  return Math.min(parsed, Math.max(0, Math.round(maxCents)));
}

export function formatCentInput(cents: number): string {
  if (cents <= 0) return "";
  return (cents / 100).toLocaleString("pt-BR", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

/**
 * Distributes `totalCents` across `peopleCount` shares so that their sum equals
 * `totalCents` exactly. Remainder cents (+1) go to the first shares.
 * Example: 10000 / 3 -> [3334, 3333, 3333].
 */
export function computeEqualSplitPlanCents(totalCents: number, peopleCount: number): number[] {
  const total = Math.max(0, Math.round(totalCents));
  const count = Math.max(1, Math.min(20, Math.floor(peopleCount)));
  if (total === 0) return Array(count).fill(0);
  const base = Math.floor(total / count);
  const remainder = total % count;
  return Array.from({ length: count }, (_, idx) => base + (idx < remainder ? 1 : 0));
}

/**
 * Computes the next share to pay in "Por Pessoas" mode without re-dividing the
 * remaining balance by the original total people count.
 * Example: R$ 95,80 / 2 -> 1st share = 4790 (R$ 47,90); after 1 share registered,
 * remainingPeople = 1 -> 2nd share = 4790 (R$ 47,90), NOT 2395!
 */
export function nextEqualShareCents(
  remainingCents: number,
  totalPeople: number,
  alreadyPaidSharesCount: number,
): { nextCents: number; remainingPeople: number; planCents: number[] } {
  const rem = Math.max(0, Math.round(remainingCents));
  const remainingPeople = Math.max(1, Math.floor(totalPeople) - Math.max(0, Math.floor(alreadyPaidSharesCount)));
  const planCents = computeEqualSplitPlanCents(rem, remainingPeople);
  return {
    nextCents: planCents[0] ?? 0,
    remainingPeople,
    planCents,
  };
}

/**
 * Returns the set of order IDs already covered by pending or confirmed payments
 * so they cannot be selected or charged twice in "Por Pedido" mode.
 */
export function getCoveredOrderIds(
  payments: Array<{ status?: string | null; split_details?: unknown }>,
): Set<string> {
  const covered = new Set<string>();
  for (const p of payments) {
    if (p.status !== "pending" && p.status !== "confirmed") continue;
    const details = p.split_details as { selectedOrders?: unknown } | null | undefined;
    if (Array.isArray(details?.selectedOrders)) {
      for (const id of details.selectedOrders) {
        if (typeof id === "string" && id) covered.add(id);
      }
    }
  }
  return covered;
}

/**
 * True ONLY when the unit has a non-empty Pix key AND beneficiary name configured
 * by the restaurant owner/manager (never uses platform credentials).
 */
export function hasDirectUnitPix(pixConfig: DirectPixConfig | null | undefined): boolean {
  return Boolean(
    pixConfig &&
    typeof pixConfig.pix_key === "string" &&
    pixConfig.pix_key.trim().length > 0 &&
    typeof pixConfig.pix_merchant_name === "string" &&
    pixConfig.pix_merchant_name.trim().length > 0,
  );
}
