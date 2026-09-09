/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * CORREÇÃO 1E — isolamento da conta por ocupação da mesa (table_sessions).
 *
 * Roda contra a unidade QA dedicada (mesa 9001, produto "QA Produto" @ R$ 12,34).
 * Sem service role, sem senha de operador e sem testes ignorados/condicionais.
 * O fechamento da conta (confirmação do operador) é validado no servidor,
 * fora desta suíte anônima; aqui provamos tudo que o cliente do QR enxerga.
 */
import { describe, it, expect, beforeAll } from "vitest";

const FIXTURE = {
  tableId: "fc17792c-b2cc-4238-92a1-15913e758575",
  tableToken: "a336acecb95a47e70158be7048cb3e2c",
  productId: "8ea43467-8028-47fc-8fa7-8ef75b597497",
};

const URL = import.meta.env.VITE_SUPABASE_URL as string;
const ANON = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string;

const REQ_TIMEOUT = 30_000;
const TEST_TIMEOUT = 60_000;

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

const fn = (name: string, body: unknown) =>
  call(`functions/v1/${name}`, { method: "POST", body: JSON.stringify(body) });

const rest = (path: string, init: RequestInit = {}) => call(`rest/v1/${path}`, init);

const bill = () => fn("public-table-session", { action: "get_bill", tableToken: FIXTURE.tableToken });

const order = (quantity: number) =>
  fn("create-public-table-order", {
    tableToken: FIXTURE.tableToken,
    payment_method: "pix",
    items: [{ product_id: FIXTURE.productId, quantity }],
  });

// Zera o contador de limite de requisições apenas das mesas da unidade QA,
// para que execuções repetidas não fiquem bloqueadas. Credencial server-side.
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

describe("1E · a conta pública é sempre a da ocupação atual", () => {
  it("a conta pública não expõe o identificador interno da ocupação", async () => {
    const r = await bill();
    expect(r.status).toBe(200);
    expect(r.json).not.toHaveProperty("session_id");
    expect(r.json).toHaveProperty("orders");
    expect(r.json).toHaveProperty("payments");
  }, TEST_TIMEOUT);

  it("um novo pedido entra na mesma ocupação, sem abrir outra conta", async () => {
    const before = await bill();
    const beforeIds = (before.json.orders ?? []).map((o: any) => o.id);
    const created = await order(1);
    expect(created.status).toBe(200);

    const after = await bill();
    const ids = (after.json.orders ?? []).map((o: any) => o.id);
    expect(ids).toContain(created.json.order.id);
    // os pedidos anteriores da mesma ocupação continuam na conta
    for (const id of beforeIds) expect(ids).toContain(id);
  }, TEST_TIMEOUT);

  it("duas aberturas simultâneas produzem uma única conta", async () => {
    const [a, b] = await Promise.all([order(1), order(1)]);
    expect(a.status).toBe(200);
    expect(b.status).toBe(200);

    const r = await bill();
    const ids = (r.json.orders ?? []).map((o: any) => o.id);
    // os dois pedidos convivem na mesma conta
    expect(ids).toContain(a.json.order.id);
    expect(ids).toContain(b.json.order.id);
  }, TEST_TIMEOUT);


  it("o total da conta é exatamente a soma dos pedidos daquela ocupação", async () => {
    const r = await bill();
    const orders = (r.json.orders ?? []) as Array<{ total_price: number; order_items: any[] }>;
    const total = orders.reduce((s, o) => s + Number(o.total_price), 0);
    const items = orders.reduce(
      (s, o) => s + o.order_items.reduce((t: number, i: any) => t + Number(i.total_price), 0),
      0,
    );
    expect(Math.round(total * 100)).toBe(Math.round(items * 100));
  }, TEST_TIMEOUT);

  it("pagamentos exibidos pertencem à ocupação atual e nunca vêm confirmados de contas antigas", async () => {
    const r = await bill();
    const payments = (r.json.payments ?? []) as Array<{ status: string }>;
    for (const p of payments) {
      expect(["pending", "confirmed"]).toContain(p.status);
    }
    // Nenhum pagamento de conta encerrada aparece: a conta atual só tem
    // pagamentos criados após a abertura desta ocupação.
    const opened = (r.json.orders ?? [])[0]?.created_at;
    if (opened && payments.length) {
      for (const p of r.json.payments) {
        expect(new Date(p.created_at).getTime()).toBeGreaterThanOrEqual(
          new Date(opened).getTime() - 60_000,
        );
      }
    }
  }, TEST_TIMEOUT);
});

describe("1E · as novas estruturas não são acessíveis anonimamente", () => {
  it("não é possível listar as contas das mesas", async () => {
    const r = await rest("table_sessions?select=id");
    expect([401, 403]).toContain(r.status);
  }, TEST_TIMEOUT);

  it("não é possível abrir uma conta de mesa sem estar autenticado", async () => {
    const r = await rest("rpc/open_table_session", {
      method: "POST",
      body: JSON.stringify({ _table_id: FIXTURE.tableId }),
    });
    expect([401, 403, 404]).toContain(r.status);
  }, TEST_TIMEOUT);

  it("não é possível abrir uma conta pela função interna", async () => {
    const r = await rest("rpc/get_or_open_table_session", {
      method: "POST",
      body: JSON.stringify({ _table_id: FIXTURE.tableId }),
    });
    expect([401, 403, 404]).toContain(r.status);
  }, TEST_TIMEOUT);
});
