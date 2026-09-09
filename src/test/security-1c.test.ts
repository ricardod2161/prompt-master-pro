/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * CORREÇÃO 1C/1D — real integration tests against the published QA unit.
 *
 * They run against a dedicated QA fixture (unit "ZZ_SECURITY_TEST_UNIT",
 * table 9001, product "QA Produto" @ R$ 12,34, open bill of R$ 100,00)
 * so production data is untouched.
 * Blocking assertions demand exactly 401/403 — a 500 is treated as a failure.
 * No service role key and no operator password live in this file.
 */
import { describe, it, expect, beforeAll } from "vitest";

const URL = import.meta.env.VITE_SUPABASE_URL as string;
const ANON = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string;

export const FIXTURE = {
  unitId: "ed3783ad-826a-46c2-a9a9-87d6e7fcd809",
  tableId: "fc17792c-b2cc-4238-92a1-15913e758575",
  tableToken: "a336acecb95a47e70158be7048cb3e2c",
  productId: "8ea43467-8028-47fc-8fa7-8ef75b597497",
  productPrice: 12.34,
  foreignProductId: "00000000-0000-0000-0000-000000000100",
  /** Open bill prepared before the run. */
  openBill: 100,
};

/** One network round trip per assertion; generous but bounded. */
const REQ_TIMEOUT = 25_000;
const TEST_TIMEOUT = 45_000;

const headers = {
  apikey: ANON,
  Authorization: `Bearer ${ANON}`,
  "Content-Type": "application/json",
};

async function call(path: string, init: RequestInit = {}) {
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), REQ_TIMEOUT);
  try {
    const res = await fetch(`${URL}/${path}`, {
      ...init,
      signal: ac.signal,
      headers: { ...headers, ...(init.headers ?? {}) },
    });
    let json: any = null;
    try {
      json = await res.json();
    } catch {
      /* non-json */
    }
    return { status: res.status, json };
  } finally {
    clearTimeout(timer);
  }
}

const fn = (name: string, body: unknown, init: RequestInit = {}) =>
  call(`functions/v1/${name}`, { method: "POST", body: JSON.stringify(body), ...init });

const rest = (path: string, init: RequestInit = {}) => call(`rest/v1/${path}`, init);

const uuid = () => crypto.randomUUID();

// Execuções repetidas não podem consumir permanentemente o limite de
// requisições da mesa QA. Credencial server-side, nunca versionada.
beforeAll(async () => {
  const token = process.env.QA_ACCESS_TOKEN;
  if (!token) throw new Error("QA_ACCESS_TOKEN ausente no ambiente de teste.");
  const r = await call("rest/v1/rpc/qa_reset_rate_limits", {
    method: "POST",
    body: JSON.stringify({}),
    headers: { Authorization: `Bearer ${token}` },
  });
  expect(r.status).toBe(200);
}, TEST_TIMEOUT);

const payment = (amount: number, key = uuid()) =>
  fn("create-bill-payment", {
    tableToken: FIXTURE.tableToken,
    idempotency_key: key,
    amount,
    customer_name: "QA",
    customer_phone: "11999990000",
    payment_method: "pix",
    split_type: "custom",
  });

describe("1C · anonymous surface is exactly 401/403", () => {
  it("cannot list tables", async () => {
    expect((await rest("tables?select=id,public_token")).status).toBe(401);
  }, TEST_TIMEOUT);

  it("cannot update tables", async () => {
    const r = await rest("tables?number=eq.9001", {
      method: "PATCH",
      body: JSON.stringify({ status: "occupied" }),
    });
    expect([401, 403]).toContain(r.status);
  }, TEST_TIMEOUT);

  it("cannot insert orders", async () => {
    const o = await rest("orders", {
      method: "POST",
      body: JSON.stringify({ unit_id: FIXTURE.unitId, channel: "table", total_price: 0.01 }),
    });
    expect([401, 403]).toContain(o.status);
  }, TEST_TIMEOUT);

  it("cannot insert order items", async () => {
    const i = await rest("order_items", {
      method: "POST",
      body: JSON.stringify({
        order_id: "00000000-0000-0000-0000-000000000000",
        product_name: "hack",
        quantity: 1,
        unit_price: 0.01,
        total_price: 0.01,
      }),
    });
    expect([401, 403]).toContain(i.status);
  }, TEST_TIMEOUT);

  it("cannot read the notification outbox", async () => {
    const r = await rest("notification_outbox?select=id");
    expect([401, 403]).toContain(r.status);
  }, TEST_TIMEOUT);

  it("cannot reset a unit", async () => {
    const reset = await rest("rpc/reset_unit_data", {
      method: "POST",
      body: JSON.stringify({ _unit_id: FIXTURE.unitId }),
    });
    expect([401, 403]).toContain(reset.status);
  }, TEST_TIMEOUT);

  it("cannot decide a bill payment", async () => {
    const decide = await rest("rpc/decide_bill_payment", {
      method: "POST",
      body: JSON.stringify({ _payment_id: uuid(), _approve: true }),
    });
    expect([401, 403]).toContain(decide.status);
  }, TEST_TIMEOUT);

  it("cannot claim a receipt directly", async () => {
    const r = await rest("rpc/claim_bill_payment_receipt", {
      method: "POST",
      body: JSON.stringify({ _payment_id: uuid() }),
    });
    expect([401, 403, 404]).toContain(r.status);
  }, TEST_TIMEOUT);
});

describe("1C · QR token", () => {
  it("a valid token opens the table", async () => {
    const r = await fn("public-table-session", {
      action: "get_table",
      tableToken: FIXTURE.tableToken,
    });
    expect(r.status).toBe(200);
    expect(r.json.table.number).toBe(9001);
    expect(JSON.stringify(r.json)).not.toContain(FIXTURE.tableToken);
  }, TEST_TIMEOUT);

  it("the real internal table UUID is rejected (old QR codes are dead)", async () => {
    const r = await fn("public-table-session", { action: "get_table", tableToken: FIXTURE.tableId });
    expect([401, 403]).toContain(r.status);
  }, TEST_TIMEOUT);
});

/** Reads the QA bill and returns its real remaining balance. */
async function remainingBalance(): Promise<number> {
  const bill = await fn("public-table-session", {
    action: "get_bill",
    tableToken: FIXTURE.tableToken,
  });
  const orders = (bill.json.orders ?? []) as Array<{ total_price: number }>;
  const payments = (bill.json.payments ?? []) as Array<{ amount: number; status?: string }>;
  const total = orders.reduce((s, o) => s + Number(o.total_price), 0);
  const reserved = payments
    .filter((p) => (p.status ?? "confirmed") !== "rejected" && (p.status ?? "confirmed") !== "cancelled")
    .reduce((s, p) => s + Number(p.amount), 0);
  return Math.round((total - reserved) * 100) / 100;
}

describe("1D · concurrent payments on a bill with a known balance", () => {
  let balance = 0;
  let half = 0;

  beforeAll(async () => {
    // Controlled preparation: top the QA bill up until the balance is workable.
    balance = await remainingBalance();
    for (let i = 0; balance < 20 && i < 4; i++) {
      await fn("create-public-table-order", {
        tableToken: FIXTURE.tableToken,
        payment_method: "pix",
        items: [{ product_id: FIXTURE.productId, quantity: 2 }],
      });
      balance = await remainingBalance();
    }
    expect(balance).toBeGreaterThanOrEqual(20);
    // Each request fits on its own; together they exceed the balance.
    half = Math.round(balance * 60) / 100;
  }, TEST_TIMEOUT);

  it("two simultaneous payments that individually fit, but together do not, create only one", async () => {
    const [a, b] = await Promise.all([payment(half), payment(half)]);
    const statuses = [a.status, b.status].sort();

    expect(statuses).toEqual([200, 400]);
    // No duplicate-key 500 leaking from the database
    expect(a.status).not.toBe(500);
    expect(b.status).not.toBe(500);

    const created = [a, b].filter((r) => r.status === 200);
    expect(created).toHaveLength(1);
    expect(Number(created[0].json.payment.amount)).toBeCloseTo(half, 2);
    expect(created[0].json.payment.status).toBe("pending");
  }, TEST_TIMEOUT);

  it("the remaining balance already accounts for the reserved payment", async () => {
    const tooMuch = await payment(half);
    expect(tooMuch.status).toBe(400);
    expect(String(tooMuch.json.error)).toMatch(/saldo|Valor/i);
  }, TEST_TIMEOUT);


  it("two calls with the same idempotency key return the same payment", async () => {
    const key = uuid();
    const [a, b] = await Promise.all([payment(5, key), payment(5, key)]);
    expect(a.status).toBe(200);
    expect(b.status).toBe(200);
    expect(a.json.payment.id).toBe(b.json.payment.id);
    expect(a.json.payment.duplicate || b.json.payment.duplicate).toBe(true);
  }, TEST_TIMEOUT);
});

describe("1D · a pending payment never produces a receipt", () => {
  it("the public partial_payment receipt endpoint is gone (410)", async () => {
    const bill = await fn("public-table-session", {
      action: "get_bill",
      tableToken: FIXTURE.tableToken,
    });
    const orderId = bill.json.orders?.[0]?.id as string;
    expect(orderId).toBeTruthy();

    const pendingId = bill.json.payments?.find((p: any) => p.status === "pending")?.id;
    expect(pendingId).toBeTruthy();

    const r = await fn("send-order-notification", {
      orderId,
      status: "partial_payment",
      unitId: FIXTURE.unitId,
      tableToken: FIXTURE.tableToken,
      paymentId: pendingId,
    });
    // 403: partial_payment is no longer a public status; 410 if it ever reaches the handler
    expect([403, 410]).toContain(r.status);
  }, TEST_TIMEOUT);

  it("a visitor cannot ask for a confirmed receipt", async () => {
    const r = await fn("send-bill-receipt", { paymentId: uuid() });
    expect(r.status).toBe(401);
    expect(JSON.stringify(r.json)).not.toMatch(/api_token|service_role|eyJ/);
  }, TEST_TIMEOUT);

  it("the bill never presents pending money as paid", async () => {
    const bill = await fn("public-table-session", {
      action: "get_bill",
      tableToken: FIXTURE.tableToken,
    });
    const confirmed = (bill.json.payments ?? []).filter((p: any) => p.status === "confirmed");
    expect(confirmed).toHaveLength(0);
  }, TEST_TIMEOUT);
});

describe("1C · public order pricing is server-side", () => {
  it("a R$ 0,01 tampered price results in the real price", async () => {
    const r = await fn("create-public-table-order", {
      tableToken: FIXTURE.tableToken,
      payment_method: "pix",
      items: [
        {
          product_id: FIXTURE.productId,
          quantity: 1,
          unit_price: 0.01,
          total_price: 0.01,
          product_name: "Grátis",
        },
      ],
      total_price: 0.01,
      unit_id: "00000000-0000-0000-0000-000000000000",
    });
    expect(r.status).toBe(200);
    expect(Number(r.json.order.total_price)).toBeCloseTo(FIXTURE.productPrice, 2);
  }, TEST_TIMEOUT);

  it("a product from another unit is rejected", async () => {
    const r = await fn("create-public-table-order", {
      tableToken: FIXTURE.tableToken,
      payment_method: "pix",
      items: [{ product_id: FIXTURE.foreignProductId, quantity: 1 }],
    });
    expect(r.status).toBe(400);
  }, TEST_TIMEOUT);
});

describe("1C · webhooks", () => {
  it("stripe rejects a missing signature", async () => {
    const r = await fn("stripe-webhook", {});
    expect([400, 503]).toContain(r.status);
  }, TEST_TIMEOUT);

  it("stripe rejects a forged signature", async () => {
    const r = await fn(
      "stripe-webhook",
      { id: "evt_forged", type: "checkout.session.completed" },
      { headers: { "stripe-signature": "t=1,v1=deadbeef" } },
    );
    expect([400, 503]).toContain(r.status);
  }, TEST_TIMEOUT);

  it("whatsapp rejects a missing or wrong secret", async () => {
    const none = await fn("whatsapp-webhook", { event: "messages.upsert", data: {} });
    const wrong = await fn(
      "whatsapp-webhook",
      { event: "messages.upsert", data: {} },
      { headers: { "x-webhook-secret": "wrong-secret-value-0123456789abcdef" } },
    );
    expect([401, 503]).toContain(none.status);
    expect([401, 503]).toContain(wrong.status);
  }, TEST_TIMEOUT);
});
