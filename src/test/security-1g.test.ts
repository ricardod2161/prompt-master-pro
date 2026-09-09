/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * CORREÇÃO 1G — integridade final das contas de mesa.
 *
 * Roda de verdade contra a unidade QA dedicada, com mesas exclusivas desta
 * suíte (9003 para concorrência/integridade e 9004 para provar que a limpeza
 * não toca em registros de outra execução).
 *
 * Credenciais QA vêm SEMPRE do ambiente (server-side):
 *   QA_ACCESS_TOKEN            — token de sessão já emitido, ou
 *   QA_OPERATOR_EMAIL/PASSWORD — login do operador de testes
 * Nada é versionado no repositório nem embarcado no frontend.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";

const FIXTURE = {
  unitId: "ed3783ad-826a-46c2-a9a9-87d6e7fcd809",
  productId: "8ea43467-8028-47fc-8fa7-8ef75b597497",
  productPrice: 12.34,
  mainTableNumber: 9003,
  otherTableNumber: 9004,
};

const URL = (import.meta.env.VITE_SUPABASE_URL ?? process.env.VITE_SUPABASE_URL) as string;
const ANON = (import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY ??
  process.env.VITE_SUPABASE_PUBLISHABLE_KEY) as string;

const REQ_TIMEOUT = 30_000;
const TEST_TIMEOUT = 120_000;

const RUN_ID = `1g-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
const TAG = `QA_RUN:${RUN_ID}`;
const OTHER_RUN_ID = `1g-other-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
const OTHER_TAG = `QA_RUN:${OTHER_RUN_ID}`;

let operatorToken = "";
let tableId = "";
let tableToken = "";
let otherTableId = "";
let otherTableToken = "";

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
const authed = (path: string, init: RequestInit = {}) => call(`rest/v1/${path}`, init, operatorToken);
const rpc = (name: string, args: unknown) =>
  authed(`rpc/${name}`, { method: "POST", body: JSON.stringify(args) });

const publicOrder = (token: string, tag: string, quantity = 1) =>
  fn("create-public-table-order", {
    tableToken: token,
    payment_method: "pix",
    customer_name: tag,
    items: [{ product_id: FIXTURE.productId, quantity }],
  });

const publicPayment = (token: string, amount: number) =>
  fn("create-bill-payment", {
    tableToken: token,
    amount,
    customer_name: TAG,
    customer_phone: "11999999999",
    payment_method: "pix",
    split_type: "custom",
    idempotency_key: `${RUN_ID}-${amount}-${Math.random().toString(36).slice(2, 8)}`,
  });

async function openSessions(id: string): Promise<any[]> {
  const r = await authed(`table_sessions?select=id,status&status=eq.open&table_id=eq.${id}`);
  expect(r.status).toBe(200);
  return r.json ?? [];
}

async function tableStatus(id: string): Promise<string> {
  const r = await authed(`tables?select=status&id=eq.${id}`);
  expect(r.status).toBe(200);
  return r.json?.[0]?.status;
}

async function resetTable(id: string) {
  const r = await rpc("force_close_table_session", {
    _table_id: id,
    _reason: `Reset da mesa QA para a execução ${RUN_ID}`,
  });
  expect(r.status).toBe(200);
  expect(await tableStatus(id)).toBe("free");
  expect(await openSessions(id)).toHaveLength(0);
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

async function loadTable(number: number): Promise<{ id: string; token: string }> {
  const r = await authed(
    `tables?select=id,public_token&unit_id=eq.${FIXTURE.unitId}&number=eq.${number}`,
  );
  expect(r.status).toBe(200);
  expect(r.json).toHaveLength(1);
  return { id: r.json[0].id, token: r.json[0].public_token };
}

beforeAll(async () => {
  operatorToken = await signIn();
  const limits = await rpc("qa_reset_rate_limits", {});
  expect(limits.status).toBe(200);

  const main = await loadTable(FIXTURE.mainTableNumber);
  tableId = main.id;
  tableToken = main.token;
  const other = await loadTable(FIXTURE.otherTableNumber);
  otherTableId = other.id;
  otherTableToken = other.token;

  await resetTable(tableId);
  await resetTable(otherTableId);
}, TEST_TIMEOUT);

afterAll(async () => {
  if (!operatorToken) return;
  await rpc("force_close_table_session", { _table_id: tableId, _reason: `Fim da execução ${RUN_ID}` });
  await rpc("force_close_table_session", {
    _table_id: otherTableId,
    _reason: `Fim da execução ${RUN_ID}`,
  });
  const c1 = await rpc("qa_cleanup_run", { _run_id: RUN_ID });
  expect(c1.status).toBe(200);
  const c2 = await rpc("qa_cleanup_run", { _run_id: OTHER_RUN_ID });
  expect(c2.status).toBe(200);

  for (const tag of [TAG, OTHER_TAG]) {
    const o = await authed(
      `orders?select=id&unit_id=eq.${FIXTURE.unitId}&customer_name=eq.${encodeURIComponent(tag)}`,
    );
    const p = await authed(
      `bill_payments?select=id&unit_id=eq.${FIXTURE.unitId}&customer_name=eq.${encodeURIComponent(tag)}`,
    );
    expect(o.json).toHaveLength(0);
    expect(p.json).toHaveLength(0);
  }
  expect(await openSessions(tableId)).toHaveLength(0);
  expect(await openSessions(otherTableId)).toHaveLength(0);
}, TEST_TIMEOUT);

describe("1G · concorrência real na PRIMEIRA abertura da mesa", () => {
  for (let round = 1; round <= 5; round++) {
    it(`rodada ${round}: dois pedidos simultâneos em mesa livre criam uma única conta`, async () => {
      await rpc("qa_reset_rate_limits", {});
      await resetTable(tableId);

      const [a, b] = await Promise.all([
        publicOrder(tableToken, TAG),
        publicOrder(tableToken, TAG),
      ]);
      expect(a.status).toBe(200);
      expect(b.status).toBe(200);

      const sessions = await openSessions(tableId);
      expect(sessions).toHaveLength(1);

      const ids = [a.json.order.id, b.json.order.id];
      const orders = await authed(`orders?select=id,session_id&id=in.(${ids.join(",")})`);
      expect(orders.json).toHaveLength(2);
      for (const o of orders.json) {
        expect(o.session_id).toBe(sessions[0].id);
      }
      expect(await tableStatus(tableId)).not.toBe("free");
    }, TEST_TIMEOUT);
  }
});

describe("1G · integridade de pedidos e pagamentos", () => {
  it("mesa sem pedidos ativos mas com pagamento pendente não pode ser liberada", async () => {
    await rpc("qa_reset_rate_limits", {});
    await resetTable(tableId);

    const created = await publicOrder(tableToken, TAG);
    expect(created.status).toBe(200);
    const sessionId = (await openSessions(tableId))[0].id;

    const pay = await publicPayment(tableToken, FIXTURE.productPrice);
    expect(pay.status).toBe(200);

    // cancela o pedido: sobra apenas o pagamento pendente
    const cancel = await authed(`orders?id=eq.${created.json.order.id}`, {
      method: "PATCH",
      body: JSON.stringify({ status: "cancelled" }),
      headers: { Prefer: "return=minimal" },
    });
    expect(cancel.status).toBeLessThan(300);

    const release = await rpc("release_table", { _table_id: tableId });
    expect(release.status).toBeGreaterThanOrEqual(400);
    expect(release.status).toBeLessThan(500);
    expect(JSON.stringify(release.json)).toContain("OPEN_BILL");
    expect((await openSessions(tableId))[0].id).toBe(sessionId);
  }, TEST_TIMEOUT);

  it("alterar somente a unidade de um pedido é recusado", async () => {
    const order = await authed(
      `orders?select=id&unit_id=eq.${FIXTURE.unitId}&customer_name=eq.${encodeURIComponent(TAG)}&limit=1`,
    );
    expect(order.json.length).toBeGreaterThan(0);
    const r = await authed(`orders?id=eq.${order.json[0].id}`, {
      method: "PATCH",
      body: JSON.stringify({ unit_id: "00000000-0000-0000-0000-000000000001" }),
      headers: { Prefer: "return=minimal" },
    });
    expect(r.status).toBeGreaterThanOrEqual(400);
    expect(r.status).toBeLessThan(500);
    expect(JSON.stringify(r.json)).toMatch(/SESSION_|violates|row-level|foreign key/i);
  }, TEST_TIMEOUT);

  it("pagamento ligado à conta de outra mesa é recusado", async () => {
    const sessions = await openSessions(tableId);
    expect(sessions).toHaveLength(1);
    const r = await authed("bill_payments", {
      method: "POST",
      body: JSON.stringify({
        unit_id: FIXTURE.unitId,
        table_id: otherTableId,
        session_id: sessions[0].id,
        amount: 1,
        customer_phone: "11999999999",
        customer_name: TAG,
        status: "pending",
      }),
    });
    expect(r.status).toBeGreaterThanOrEqual(400);
    expect(r.status).toBeLessThan(500);
    expect(JSON.stringify(r.json)).toMatch(/SESSION_TABLE_MISMATCH|row-level|permission/i);
  }, TEST_TIMEOUT);

  it("pagamento novo em conta fechada é recusado", async () => {
    const closed = await authed(
      `table_sessions?select=id&status=eq.closed&table_id=eq.${tableId}&order=created_at.desc&limit=1`,
    );
    expect(closed.json.length).toBeGreaterThan(0);
    const r = await authed("bill_payments", {
      method: "POST",
      body: JSON.stringify({
        unit_id: FIXTURE.unitId,
        table_id: tableId,
        session_id: closed.json[0].id,
        amount: 1,
        customer_phone: "11999999999",
        customer_name: TAG,
        status: "pending",
      }),
    });
    expect(r.status).toBeGreaterThanOrEqual(400);
    expect(r.status).toBeLessThan(500);
    expect(JSON.stringify(r.json)).toMatch(/SESSION_CLOSED|row-level|permission/i);
  }, TEST_TIMEOUT);

  it("o cancelamento administrativo com motivo funciona e gera auditoria", async () => {
    const before = await authed(
      `admin_logs?select=id&category=eq.tables&unit_id=eq.${FIXTURE.unitId}`,
    );
    const r = await rpc("force_close_table_session", {
      _table_id: tableId,
      _reason: `Cancelamento administrativo autorizado — execução ${RUN_ID}`,
    });
    expect(r.status).toBe(200);
    expect(r.json.ok).toBe(true);
    expect(await openSessions(tableId)).toHaveLength(0);
    expect(await tableStatus(tableId)).toBe("free");

    const after = await authed(
      `admin_logs?select=id&category=eq.tables&unit_id=eq.${FIXTURE.unitId}`,
    );
    expect(after.json.length).toBeGreaterThan(before.json.length);
  }, TEST_TIMEOUT);

  it("cancelamento administrativo sem motivo é recusado", async () => {
    const r = await rpc("force_close_table_session", { _table_id: tableId, _reason: "x" });
    expect(r.status).toBeGreaterThanOrEqual(400);
    expect(r.status).toBeLessThan(500);
    expect(JSON.stringify(r.json)).toContain("REASON_REQUIRED");
  }, TEST_TIMEOUT);
});

describe("1G · a limpeza QA é restrita ao run_id", () => {
  it("uma conta QA de outra execução permanece intacta", async () => {
    await rpc("qa_reset_rate_limits", {});
    await resetTable(otherTableId);

    const other = await publicOrder(otherTableToken, OTHER_TAG);
    expect(other.status).toBe(200);
    const otherSession = (await openSessions(otherTableId))[0].id;

    const cleanup = await rpc("qa_cleanup_run", { _run_id: RUN_ID });
    expect(cleanup.status).toBe(200);

    // a conta da outra execução continua aberta, com o pedido preservado
    const stillOpen = await openSessions(otherTableId);
    expect(stillOpen).toHaveLength(1);
    expect(stillOpen[0].id).toBe(otherSession);
    const stillThere = await authed(`orders?select=id&id=eq.${other.json.order.id}`);
    expect(stillThere.json).toHaveLength(1);

    // e os registros da execução atual foram realmente removidos
    const mine = await authed(
      `orders?select=id&unit_id=eq.${FIXTURE.unitId}&customer_name=eq.${encodeURIComponent(TAG)}`,
    );
    expect(mine.json).toHaveLength(0);
  }, TEST_TIMEOUT);

  it("a limpeza exige um run_id válido", async () => {
    const r = await rpc("qa_cleanup_run", { _run_id: "curto" });
    expect(r.status).toBeGreaterThanOrEqual(400);
    expect(r.status).toBeLessThan(500);
    expect(JSON.stringify(r.json)).toContain("RUN_ID_REQUIRED");
  }, TEST_TIMEOUT);
});

describe("1G · visitante não executa nenhuma operação interna", () => {
  const anonCases: Array<[string, unknown]> = [
    ["release_table", { _table_id: "00000000-0000-0000-0000-000000000000" }],
    ["set_table_status", { _table_id: "00000000-0000-0000-0000-000000000000", _status: "free" }],
    ["force_close_table_session", {
      _table_id: "00000000-0000-0000-0000-000000000000",
      _reason: "tentativa anônima",
    }],
    ["qa_cleanup_run", { _run_id: RUN_ID }],
    ["qa_reset_rate_limits", {}],
  ];

  for (const [name, args] of anonCases) {
    it(`${name} é bloqueada para visitante`, async () => {
      const r = await rest(`rpc/${name}`, { method: "POST", body: JSON.stringify(args) });
      expect([401, 403, 404]).toContain(r.status);
    }, TEST_TIMEOUT);
  }

  it("as funções de gatilho não são chamáveis", async () => {
    for (const name of [
      "enforce_order_session_integrity",
      "enforce_bill_payment_session_integrity",
      "enforce_table_release_guard",
      "enforce_outbox_session_integrity",
    ]) {
      const r = await authed(`rpc/${name}`, { method: "POST", body: "{}" });
      expect(r.status).toBeGreaterThanOrEqual(400);
    }
  }, TEST_TIMEOUT);
});
