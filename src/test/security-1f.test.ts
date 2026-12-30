/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * CORREÇÃO 1F — encerramento seguro da sessão da mesa.
 *
 * Roda de verdade contra a unidade QA dedicada (mesa 9001, produto R$ 12,34),
 * com um operador autenticado. Nada é ignorado e nada é condicional.
 *
 * Credenciais do operador QA vêm SEMPRE do ambiente (server-side):
 *   QA_ACCESS_TOKEN            — token de sessão já emitido, ou
 *   QA_OPERATOR_EMAIL/PASSWORD — login do operador de testes
 * Nunca devem ser versionadas no repositório nem embarcadas no frontend.
 *
 * Toda a limpeza é feita pelo servidor, restrita à unidade QA e ao run_id
 * exclusivo desta execução.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";

const FIXTURE = {
  unitId: "ed3783ad-826a-46c2-a9a9-87d6e7fcd809",
  // Mesa QA exclusiva desta suíte (9002), para não disputar o limite de
  // requisições com as demais suítes de segurança.
  tableId: "21cfe3ce-31c6-43f6-ad6e-f6e6e2ce15ee",
  tableToken: "7f38375e6668d7c635c935c92c2cc357",
  productId: "8ea43467-8028-47fc-8fa7-8ef75b597497",
  productPrice: 12.34,
  otherTableId: "fc17792c-b2cc-4238-92a1-15913e758575",
};

const URL = (import.meta.env.VITE_SUPABASE_URL ?? process.env.VITE_SUPABASE_URL) as string;
const ANON = (import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY ??
  process.env.VITE_SUPABASE_PUBLISHABLE_KEY) as string;

const REQ_TIMEOUT = 30_000;
const TEST_TIMEOUT = 60_000;

const RUN_ID = `1f-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
const TAG = `QA_RUN:${RUN_ID}`;

let operatorToken = "";

async function call(path: string, init: RequestInit = {}, token?: string) {
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), REQ_TIMEOUT);
  try {
    const res = await fetch(`${URL}/${path}`, {
      ...init,
      signal: ac.signal,
      headers: {
        apikey: ANON,
        Authorization: `Bearer ${token ?? ANON}`,
        "Content-Type": "application/json",
        ...(init.headers ?? {}),
      },
    });
    let json: any = null;
    try {
      json = await res.json();
    } catch {
      /* sem corpo json */
    }
    return { status: res.status, json };
  } finally {
    clearTimeout(timer);
  }
}

const fn = (name: string, body: unknown) =>
  call(`functions/v1/${name}`, { method: "POST", body: JSON.stringify(body) });

const rest = (path: string, init: RequestInit = {}) => call(`rest/v1/${path}`, init);

const authed = (path: string, init: RequestInit = {}) =>
  call(`rest/v1/${path}`, init, operatorToken);

const rpc = (name: string, args: unknown) =>
  authed(`rpc/${name}`, { method: "POST", body: JSON.stringify(args) });

const bill = () =>
  fn("public-table-session", { action: "get_bill", tableToken: FIXTURE.tableToken });

const publicOrder = (quantity: number) =>
  fn("create-public-table-order", {
    tableToken: FIXTURE.tableToken,
    payment_method: "pix",
    customer_name: TAG,
    items: [{ product_id: FIXTURE.productId, quantity }],
  });

const publicPayment = (amount: number) =>
  fn("create-bill-payment", {
    tableToken: FIXTURE.tableToken,
    amount,
    customer_name: TAG,
    customer_phone: "11999999999",
    payment_method: "pix",
    split_type: "custom",
    idempotency_key: `${RUN_ID}-${amount}-${Math.random().toString(36).slice(2, 8)}`,
  });

async function openSessionId(): Promise<string | null> {
  const r = await authed(
    `table_sessions?select=id&status=eq.open&table_id=eq.${FIXTURE.tableId}`,
  );
  expect(r.status).toBe(200);
  return r.json?.[0]?.id ?? null;
}

async function tableStatus(): Promise<string> {
  const r = await authed(`tables?select=status&id=eq.${FIXTURE.tableId}`);
  expect(r.status).toBe(200);
  return r.json?.[0]?.status;
}

async function signIn(): Promise<string> {
  const token = process.env.QA_ACCESS_TOKEN;
  if (token) return token;
  const email = process.env.QA_OPERATOR_EMAIL;
  const password = process.env.QA_OPERATOR_PASSWORD;
  if (!email || !password) {
    throw new Error(
      "Credenciais do operador QA ausentes: defina QA_ACCESS_TOKEN ou QA_OPERATOR_EMAIL/QA_OPERATOR_PASSWORD no ambiente.",
    );
  }
  const r = await call("auth/v1/token?grant_type=password", {
    method: "POST",
    body: JSON.stringify({ email, password }),
  });
  if (r.status !== 200 || !r.json?.access_token) {
    throw new Error(`Falha ao autenticar o operador QA (HTTP ${r.status}).`);
  }
  return r.json.access_token as string;
}

let sessionA = "";
let sessionB = "";

beforeAll(async () => {
  operatorToken = await signIn();
  // Execuções repetidas não podem consumir permanentemente o limite de
  // requisições: zera o contador apenas das mesas da unidade QA.
  const limits = await rpc("qa_reset_rate_limits", {});
  expect(limits.status).toBe(200);
  // Estado inicial determinístico da mesa QA (cancelamento administrativo
  // registrado em auditoria, restrito à unidade de testes).
  const reset = await rpc("force_close_table_session", {
    _table_id: FIXTURE.tableId,
    _reason: `Reset da mesa QA para a execução ${RUN_ID}`,
  });
  expect(reset.status).toBe(200);
  expect(await tableStatus()).toBe("free");
  expect(await openSessionId()).toBeNull();
}, TEST_TIMEOUT);

afterAll(async () => {
  if (!operatorToken) return;
  await rpc("force_close_table_session", {
    _table_id: FIXTURE.tableId,
    _reason: `Encerramento da execução QA ${RUN_ID}`,
  });
  const cleanup = await rpc("qa_cleanup_run", { _run_id: RUN_ID });
  expect(cleanup.status).toBe(200);

  const leftoverOrders = await authed(
    `orders?select=id&unit_id=eq.${FIXTURE.unitId}&customer_name=eq.${encodeURIComponent(TAG)}`,
  );
  const leftoverPayments = await authed(
    `bill_payments?select=id&unit_id=eq.${FIXTURE.unitId}&customer_name=eq.${encodeURIComponent(TAG)}`,
  );
  expect(leftoverOrders.json).toHaveLength(0);
  expect(leftoverPayments.json).toHaveLength(0);
  expect(await openSessionId()).toBeNull();
  expect(await tableStatus()).toBe("free");
}, TEST_TIMEOUT);

describe("1F · ciclo A — abrir, pagar, confirmar e fechar", () => {
  it("o pedido pelo QR Code abre uma conta e ocupa a mesa", async () => {
    const created = await publicOrder(1);
    expect(created.status).toBe(200);
    sessionA = (await openSessionId()) as string;
    expect(sessionA).toBeTruthy();
    expect(await tableStatus()).not.toBe("free");

    const b = await bill();
    expect(b.status).toBe(200);
    expect(b.json).not.toHaveProperty("session_id");
    expect(b.json.orders.map((o: any) => o.id)).toContain(created.json.order.id);
  }, TEST_TIMEOUT);

  it("“liberar mesmo assim” é impossível: a liberação falha com conta aberta", async () => {
    const r = await rpc("release_table", { _table_id: FIXTURE.tableId });
    expect(r.status).toBeGreaterThanOrEqual(400);
    expect(JSON.stringify(r.json)).toContain("OPEN_BILL");
    expect(await openSessionId()).toBe(sessionA);
  }, TEST_TIMEOUT);

  it("alterar a mesa direto para livre não deixa sessão aberta", async () => {
    const direct = await authed(`tables?id=eq.${FIXTURE.tableId}`, {
      method: "PATCH",
      body: JSON.stringify({ status: "free" }),
      headers: { Prefer: "return=minimal" },
    });
    expect(direct.status).toBeGreaterThanOrEqual(400);
    expect(await tableStatus()).not.toBe("free");
    expect(await openSessionId()).toBe(sessionA);
  }, TEST_TIMEOUT);

  it("o pagamento confirmado pelo operador quita a conta, fecha a sessão e libera a mesa", async () => {
    const b = await bill();
    const total = (b.json.orders as any[]).reduce((s, o) => s + Number(o.total_price), 0);

    const pay = await publicPayment(total);
    expect(pay.status).toBe(200);

    // pagamento pendente também bloqueia a liberação
    const blocked = await rpc("release_table", { _table_id: FIXTURE.tableId });
    expect(blocked.status).toBeGreaterThanOrEqual(400);

    const decided = await rpc("decide_bill_payment", {
      _payment_id: pay.json.payment.id,
      _approve: true,
    });
    expect(decided.status).toBe(200);
    expect(decided.json.bill_closed).toBe(true);

    expect(await openSessionId()).toBeNull();
    expect(await tableStatus()).toBe("free");
  }, TEST_TIMEOUT);
});

describe("1F · ciclo B — a mesma mesa recomeça do zero", () => {
  it("o mesmo QR Code abre uma conta nova e diferente", async () => {
    const created = await publicOrder(1);
    expect(created.status).toBe(200);
    sessionB = (await openSessionId()) as string;
    expect(sessionB).toBeTruthy();
    expect(sessionB).not.toBe(sessionA);

    const b = await bill();
    const ids = (b.json.orders as any[]).map((o) => o.id);
    expect(ids).toEqual([created.json.order.id]);
    expect(b.json.payments).toHaveLength(0);
    expect(Number(b.json.orders[0].total_price)).toBeCloseTo(FIXTURE.productPrice, 2);
  }, TEST_TIMEOUT);

  it("duas aberturas simultâneas produzem uma única conta", async () => {
    const [a, c] = await Promise.all([publicOrder(1), publicOrder(1)]);
    expect(a.status).toBe(200);
    expect(c.status).toBe(200);

    const sessions = await authed(
      `table_sessions?select=id&status=eq.open&table_id=eq.${FIXTURE.tableId}`,
    );
    expect(sessions.json).toHaveLength(1);
    expect(sessions.json[0].id).toBe(sessionB);
  }, TEST_TIMEOUT);

  it("o comprovante do pagamento B usa apenas os valores da conta B", async () => {
    const b = await bill();
    const total = (b.json.orders as any[]).reduce((s, o) => s + Number(o.total_price), 0);

    const pay = await publicPayment(total);
    expect(pay.status).toBe(200);
    const paymentId = pay.json.payment.id;

    const decided = await rpc("decide_bill_payment", { _payment_id: paymentId, _approve: true });
    expect(decided.status).toBe(200);
    expect(decided.json.session_id).toBe(sessionB);

    const outbox = await authed(
      `notification_outbox?select=session_id,payment_id&payment_id=eq.${paymentId}`,
    );
    expect(outbox.json).toHaveLength(1);
    expect(outbox.json[0].session_id).toBe(sessionB);

    const paidA = await authed(
      `bill_payments?select=id&session_id=eq.${sessionB}&status=eq.confirmed`,
    );
    expect(paidA.json).toHaveLength(1);

    expect(await openSessionId()).toBeNull();
    expect(await tableStatus()).toBe("free");
  }, TEST_TIMEOUT);
});

describe("1F · o banco recusa vínculos inválidos", () => {
  it("pedido de mesa com a conta de outra mesa é recusado", async () => {
    const r = await authed("orders", {
      method: "POST",
      body: JSON.stringify({
        unit_id: FIXTURE.unitId,
        table_id: FIXTURE.otherTableId,
        session_id: sessionB,
        channel: "table",
        total_price: 1,
        status: "pending",
      }),
    });
    expect(r.status).toBeGreaterThanOrEqual(400);
    expect(r.status).toBeLessThan(500);
    expect(JSON.stringify(r.json)).toMatch(/42501|permission denied/i);
  }, TEST_TIMEOUT);

  it("pedido de mesa com conta fechada é recusado", async () => {
    const r = await authed("orders", {
      method: "POST",
      body: JSON.stringify({
        unit_id: FIXTURE.unitId,
        table_id: FIXTURE.tableId,
        session_id: sessionA,
        channel: "table",
        total_price: 1,
        status: "pending",
      }),
    });
    expect(r.status).toBeGreaterThanOrEqual(400);
    expect(r.status).toBeLessThan(500);
    expect(JSON.stringify(r.json)).toMatch(/42501|permission denied/i);
  }, TEST_TIMEOUT);

  it("pedido de mesa sem conta é recusado", async () => {
    const r = await authed("orders", {
      method: "POST",
      body: JSON.stringify({
        unit_id: FIXTURE.unitId,
        table_id: FIXTURE.tableId,
        channel: "table",
        total_price: 1,
        status: "pending",
      }),
    });
    expect(r.status).toBeGreaterThanOrEqual(400);
    expect(r.status).toBeLessThan(500);
    expect(JSON.stringify(r.json)).toMatch(/42501|permission denied/i);
  }, TEST_TIMEOUT);
});

describe("1F · as operações de mesa não são acessíveis anonimamente", () => {
  it("liberar mesa exige autenticação", async () => {
    const r = await rest("rpc/release_table", {
      method: "POST",
      body: JSON.stringify({ _table_id: FIXTURE.tableId }),
    });
    expect([401, 403, 404]).toContain(r.status);
  }, TEST_TIMEOUT);

  it("alterar status da mesa exige autenticação", async () => {
    const r = await rest("rpc/set_table_status", {
      method: "POST",
      body: JSON.stringify({ _table_id: FIXTURE.tableId, _status: "free" }),
    });
    expect([401, 403, 404]).toContain(r.status);
  }, TEST_TIMEOUT);

  it("cancelamento administrativo exige autenticação", async () => {
    const r = await rest("rpc/force_close_table_session", {
      method: "POST",
      body: JSON.stringify({ _table_id: FIXTURE.tableId, _reason: "tentativa anônima" }),
    });
    expect([401, 403, 404]).toContain(r.status);
  }, TEST_TIMEOUT);

  it("a limpeza QA exige autenticação", async () => {
    const r = await rest("rpc/qa_cleanup_run", {
      method: "POST",
      body: JSON.stringify({ _run_id: RUN_ID }),
    });
    expect([401, 403, 404]).toContain(r.status);
  }, TEST_TIMEOUT);
});
