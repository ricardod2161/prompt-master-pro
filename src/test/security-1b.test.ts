/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * CORREÇÃO 1B — real security tests against the live (published) backend.
 * These exercise the anonymous surface exactly as an attacker would.
 *
 * Positive-path coverage lives in security-1c.test.ts (QA fixture, no skips).
 */
import { describe, it, expect, beforeAll } from "vitest";

const URL = import.meta.env.VITE_SUPABASE_URL as string;
const ANON = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string;

const restHeaders = {
  apikey: ANON,
  Authorization: `Bearer ${ANON}`,
  "Content-Type": "application/json",
};

async function rest(path: string, init: RequestInit = {}) {
  return fetch(`${URL}/rest/v1/${path}`, { ...init, headers: { ...restHeaders, ...(init.headers ?? {}) } });
}

async function fn(name: string, body: unknown, headers: Record<string, string> = {}) {
  const res = await fetch(`${URL}/functions/v1/${name}`, {
    method: "POST",
    headers: { ...restHeaders, ...headers },
    body: JSON.stringify(body),
  });
  let json: Record<string, unknown> & { [k: string]: any } | null = null;
  try {
    json = await res.json();
  } catch {
    /* non-json */
  }
  return { status: res.status, json };
}


beforeAll(() => {
  expect(URL, "VITE_SUPABASE_URL must be defined").toBeTruthy();
});

describe("anonymous direct database access is closed", () => {
  it("visitor cannot list tables", async () => {
    const res = await rest("tables?select=id,number,public_token");
    expect(res.status).toBeGreaterThanOrEqual(400);
  });

  it("visitor cannot update tables", async () => {
    const res = await rest("tables?number=eq.1", {
      method: "PATCH",
      body: JSON.stringify({ status: "occupied" }),
    });
    expect(res.status).toBeGreaterThanOrEqual(400);
  });

  it("visitor cannot insert orders directly", async () => {
    const res = await rest("orders", {
      method: "POST",
      body: JSON.stringify({ unit_id: "00000000-0000-0000-0000-000000000000", channel: "table", total_price: 0.01 }),
    });
    expect(res.status).toBeGreaterThanOrEqual(400);
  });

  it("visitor cannot insert order_items directly", async () => {
    const res = await rest("order_items", {
      method: "POST",
      body: JSON.stringify({
        order_id: "00000000-0000-0000-0000-000000000000",
        product_name: "hack",
        quantity: 1,
        unit_price: 0.01,
        total_price: 0.01,
      }),
    });
    expect(res.status).toBeGreaterThanOrEqual(400);
  });

  it("visitor cannot read bill_payments or pix_transactions", async () => {
    const a = await rest("bill_payments?select=id,customer_phone");
    const b = await rest("pix_transactions?select=id,pix_code");
    expect(a.status).toBeGreaterThanOrEqual(400);
    expect(b.status).toBeGreaterThanOrEqual(400);
  });

  it("visitor cannot execute administrative functions", async () => {
    const reset = await fetch(`${URL}/rest/v1/rpc/reset_unit_data`, {
      method: "POST",
      headers: restHeaders,
      body: JSON.stringify({ _unit_id: "00000000-0000-0000-0000-000000000000" }),
    });
    const decide = await fetch(`${URL}/rest/v1/rpc/decide_bill_payment`, {
      method: "POST",
      headers: restHeaders,
      body: JSON.stringify({ _payment_id: "00000000-0000-0000-0000-000000000000", _approve: true }),
    });
    expect(reset.status).toBeGreaterThanOrEqual(400);
    expect(decide.status).toBeGreaterThanOrEqual(400);
  });
});

describe("public table session requires a valid QR token", () => {
  it("rejects a missing/invalid token", async () => {
    const r = await fn("public-table-session", { action: "get_table", tableToken: "invalid-token" });
    expect(r.status).toBeGreaterThanOrEqual(400);
  });

  it("rejects the internal table UUID (old QR codes stop working)", async () => {
    const r = await fn("public-table-session", {
      action: "get_table",
      tableToken: "d574dd87-e75e-4e82-9ddd-c5aef2b4d803",
    });
    expect(r.status).toBeGreaterThanOrEqual(400);
  });

  it("rejects GET requests", async () => {
    const res = await fetch(`${URL}/functions/v1/public-table-session`, { headers: restHeaders });
    expect(res.status).toBeGreaterThanOrEqual(400);
  });

});

describe("public order creation is server-priced", () => {
  it("rejects an order without a valid token", async () => {
    const r = await fn("create-public-table-order", {
      tableToken: "nope",
      items: [{ product_id: "00000000-0000-0000-0000-000000000000", quantity: 1 }],
    });
    expect(r.status).toBeGreaterThanOrEqual(400);
  });



});

describe("bill payments", () => {
  it("rejects payment creation without a valid token", async () => {
    const r = await fn("create-bill-payment", { tableToken: "nope", amount: 10 });
    expect(r.status).toBeGreaterThanOrEqual(400);
  });

});

describe("webhooks", () => {
  it("whatsapp webhook rejects a request without the shared secret", async () => {
    const res = await fetch(`${URL}/functions/v1/whatsapp-webhook`, {
      method: "POST",
      headers: restHeaders,
      body: JSON.stringify({ event: "messages.upsert", data: {} }),
    });
    expect([401, 503]).toContain(res.status);
  });

  it("whatsapp webhook rejects a wrong secret", async () => {
    const res = await fetch(`${URL}/functions/v1/whatsapp-webhook`, {
      method: "POST",
      headers: { ...restHeaders, "x-webhook-secret": "wrong-secret-value-0123456789abcdef" },
      body: JSON.stringify({ event: "messages.upsert", data: {} }),
    });
    expect([401, 503]).toContain(res.status);
  });

  it("stripe webhook rejects an invalid signature", async () => {
    const res = await fetch(`${URL}/functions/v1/stripe-webhook`, {
      method: "POST",
      headers: { ...restHeaders, "stripe-signature": "t=1,v1=deadbeef" },
      body: JSON.stringify({ id: "evt_fake", type: "checkout.session.completed" }),
    });
    expect([400, 500, 503]).toContain(res.status);
  });

  it("stripe webhook rejects a request without a signature", async () => {
    const res = await fetch(`${URL}/functions/v1/stripe-webhook`, {
      method: "POST",
      headers: restHeaders,
      body: "{}",
    });
    expect(res.status).toBeGreaterThanOrEqual(400);
  });
});

describe("order notifications", () => {
  it("anonymous caller cannot notify an arbitrary order", async () => {
    const r = await fn("send-order-notification", {
      orderId: "00000000-0000-0000-0000-000000000000",
      status: "confirmed",
      unitId: "00000000-0000-0000-0000-000000000000",
      billData: { customerPhone: "5511999999999", total: 1 },
    });
    expect(r.status).toBeGreaterThanOrEqual(400);
  });
});
