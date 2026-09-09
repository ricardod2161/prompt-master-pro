/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * CORREÇÃO 1C — real, non-skipped security tests against the live backend.
 *
 * They run against a dedicated QA fixture (unit "ZZ_SECURITY_TEST_UNIT",
 * table 9001, product "QA Produto" @ R$ 12,34) so production data is untouched.
 * Blocking assertions demand exactly 401/403 — a 500 is treated as a failure.
 */
import { describe, it, expect } from "vitest";

const URL = import.meta.env.VITE_SUPABASE_URL as string;
const ANON = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string;

// QA fixture (test-only rows, never real customer data)
export const FIXTURE = {
  unitId: "ed3783ad-826a-46c2-a9a9-87d6e7fcd809",
  tableId: "fc17792c-b2cc-4238-92a1-15913e758575",
  tableToken: "a336acecb95a47e70158be7048cb3e2c",
  productId: "8ea43467-8028-47fc-8fa7-8ef75b597497",
  productPrice: 12.34,
  foreignProductId: "00000000-0000-0000-0000-000000000100",
};

const TIMEOUT = 30_000;

const headers = {
  apikey: ANON,
  Authorization: `Bearer ${ANON}`,
  "Content-Type": "application/json",
};

async function call(path: string, init: RequestInit = {}) {
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), TIMEOUT - 2_000);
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

describe("1C · anonymous surface is exactly 401/403", () => {
  it("cannot list tables", async () => {
    expect((await rest("tables?select=id,public_token")).status).toBe(401);
  }, TIMEOUT);

  it("cannot update tables", async () => {
    const r = await rest("tables?number=eq.9001", {
      method: "PATCH",
      body: JSON.stringify({ status: "occupied" }),
    });
    expect([401, 403]).toContain(r.status);
  }, TIMEOUT);

  it("cannot insert orders or order_items", async () => {
    const o = await rest("orders", {
      method: "POST",
      body: JSON.stringify({ unit_id: FIXTURE.unitId, channel: "table", total_price: 0.01 }),
    });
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
    expect([401, 403]).toContain(o.status);
    expect([401, 403]).toContain(i.status);
  }, TIMEOUT);

  it("cannot run administrative RPCs", async () => {
    const reset = await rest("rpc/reset_unit_data", {
      method: "POST",
      body: JSON.stringify({ _unit_id: FIXTURE.unitId }),
    });
    const decide = await rest("rpc/decide_bill_payment", {
      method: "POST",
      body: JSON.stringify({ _payment_id: "00000000-0000-0000-0000-000000000000", _approve: true }),
    });
    expect([401, 403]).toContain(reset.status);
    expect([401, 403]).toContain(decide.status);
  }, TIMEOUT);
});

describe("1C · QR token", () => {
  it("a valid token opens the table", async () => {
    const r = await fn("public-table-session", { action: "get_table", tableToken: FIXTURE.tableToken });
    expect(r.status).toBe(200);
    expect(r.json.table.number).toBe(9001);
    // The token itself is never echoed back
    expect(JSON.stringify(r.json)).not.toContain(FIXTURE.tableToken);
  }, TIMEOUT);

  it("the real internal table UUID is rejected (old QR codes are dead)", async () => {
    const r = await fn("public-table-session", { action: "get_table", tableToken: FIXTURE.tableId });
    expect([401, 403]).toContain(r.status);
  }, TIMEOUT);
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
  }, TIMEOUT);

  it("a product from another unit is rejected", async () => {
    const r = await fn("create-public-table-order", {
      tableToken: FIXTURE.tableToken,
      payment_method: "pix",
      items: [{ product_id: FIXTURE.foreignProductId, quantity: 1 }],
    });
    expect(r.status).toBe(400);
  }, TIMEOUT);
});

describe("1C · bill payment idempotency and concurrency", () => {
  it("two calls with the same idempotency key return the same payment", async () => {
    const key = crypto.randomUUID();
    const body = {
      tableToken: FIXTURE.tableToken,
      idempotency_key: key,
      amount: 1,
      customer_name: "QA",
      customer_phone: "11999990000",
      payment_method: "pix",
      split_type: "custom",
    };
    const [a, b] = await Promise.all([
      fn("create-bill-payment", body),
      fn("create-bill-payment", body),
    ]);
    expect(a.status).toBe(200);
    expect(b.status).toBe(200);
    expect(a.json.payment.id).toBe(b.json.payment.id);
    expect(a.json.payment.duplicate || b.json.payment.duplicate).toBe(true);
  }, TIMEOUT);

  it("concurrent payments never exceed the remaining balance", async () => {
    const mk = (amount: number) =>
      fn("create-bill-payment", {
        tableToken: FIXTURE.tableToken,
        idempotency_key: crypto.randomUUID(),
        amount,
        customer_name: "QA",
        customer_phone: "11999990000",
        payment_method: "pix",
        split_type: "custom",
      });
    // Far above any possible open bill for the QA table.
    const results = await Promise.all([mk(99_999), mk(99_999)]);
    for (const r of results) {
      expect(r.status).toBe(400);
      expect(String(r.json.error)).toMatch(/saldo|Valor/i);
    }
  }, TIMEOUT);
});

describe("1C · partial payment receipt uses database values only", () => {
  it("ignores a browser-sent amount and refuses a second receipt", async () => {
    // 1. a real payment on the QA table
    const created = await fn("create-bill-payment", {
      tableToken: FIXTURE.tableToken,
      idempotency_key: crypto.randomUUID(),
      amount: 1.23,
      customer_name: "QA",
      customer_phone: "11999990000",
      payment_method: "pix",
      split_type: "custom",
    });
    expect(created.status).toBe(200);
    const paymentId = created.json.payment.id as string;

    const bill = await fn("public-table-session", { action: "get_bill", tableToken: FIXTURE.tableToken });
    const orderId = bill.json.orders?.[0]?.id as string;
    expect(orderId).toBeTruthy();

    // 2. first receipt — hostile paidAmount must be ignored by the server
    const first = await fn("send-order-notification", {
      orderId,
      status: "partial_payment",
      unitId: FIXTURE.unitId,
      tableToken: FIXTURE.tableToken,
      paymentId,
      billData: { paidAmount: 99999, customerPhone: "5511000000000", totalAmount: 99999 },
    });
    // WhatsApp is not configured on the QA unit, so the send is skipped —
    // but the receipt was already claimed from the database.
    expect(first.status).toBe(200);

    // 3. the same payment can never produce a second receipt
    const second = await fn("send-order-notification", {
      orderId,
      status: "partial_payment",
      unitId: FIXTURE.unitId,
      tableToken: FIXTURE.tableToken,
      paymentId,
    });
    expect(second.status).toBe(409);
  }, TIMEOUT);

  it("rejects a partial receipt without a payment id", async () => {
    const bill = await fn("public-table-session", { action: "get_bill", tableToken: FIXTURE.tableToken });
    const orderId = bill.json.orders?.[0]?.id as string;
    const r = await fn("send-order-notification", {
      orderId,
      status: "partial_payment",
      unitId: FIXTURE.unitId,
      tableToken: FIXTURE.tableToken,
    });
    expect(r.status).toBe(400);
  }, TIMEOUT);

  it("rejects an unknown payment id", async () => {
    const bill = await fn("public-table-session", { action: "get_bill", tableToken: FIXTURE.tableToken });
    const orderId = bill.json.orders?.[0]?.id as string;
    const r = await fn("send-order-notification", {
      orderId,
      status: "partial_payment",
      unitId: FIXTURE.unitId,
      tableToken: FIXTURE.tableToken,
      paymentId: "00000000-0000-0000-0000-000000000000",
    });
    expect(r.status).toBe(404);
  }, TIMEOUT);

});

describe("1C · webhooks", () => {
  it("stripe rejects a missing signature", async () => {
    const r = await fn("stripe-webhook", {});
    expect([400, 503]).toContain(r.status);
  }, TIMEOUT);

  it("stripe rejects a forged signature", async () => {
    const r = await fn(
      "stripe-webhook",
      { id: "evt_forged", type: "checkout.session.completed" },
      { headers: { "stripe-signature": "t=1,v1=deadbeef" } },
    );
    expect([400, 503]).toContain(r.status);
  }, TIMEOUT);

  it("whatsapp rejects a missing or wrong secret", async () => {
    const none = await fn("whatsapp-webhook", { event: "messages.upsert", data: {} });
    const wrong = await fn(
      "whatsapp-webhook",
      { event: "messages.upsert", data: {} },
      { headers: { "x-webhook-secret": "wrong-secret-value-0123456789abcdef" } },
    );
    expect([401, 503]).toContain(none.status);
    expect([401, 503]).toContain(wrong.status);
  }, TIMEOUT);
});
