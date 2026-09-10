/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * CORREÇÃO 1H — permissões administrativas e integridade final das mesas.
 *
 * Credenciais SEMPRE do ambiente (server-side):
 *   QA_ACCESS_TOKEN / QA_OPERATOR_EMAIL+QA_OPERATOR_PASSWORD — conta de desenvolvedor QA
 *   QA_STAFF_ACCESS_TOKEN — operador comum da mesma unidade QA (sem papel administrativo)
 *
 * Sem QA_STAFF_ACCESS_TOKEN os testes de operador comum ficam BLOQUEADOS
 * (marcados como pulados) e NÃO podem ser considerados aprovados.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";

const FIXTURE = {
  unitId: "ed3783ad-826a-46c2-a9a9-87d6e7fcd809",
  productId: "8ea43467-8028-47fc-8fa7-8ef75b597497",
  tableNumber: 9003,
};

const URL = (import.meta.env.VITE_SUPABASE_URL ?? process.env.VITE_SUPABASE_URL) as string;
const ANON = (import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY ??
  process.env.VITE_SUPABASE_PUBLISHABLE_KEY) as string;

const REQ_TIMEOUT = 30_000;
const TEST_TIMEOUT = 120_000;

const RUN_ID = `1h-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
const TAG = `QA_RUN:${RUN_ID}`;
const STAFF_TOKEN = process.env.QA_STAFF_ACCESS_TOKEN ?? "";
const HAS_STAFF = STAFF_TOKEN.length > 0;

let devToken = "";
let tableId = "";
let tableToken = "";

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

const authed = (path: string, init: RequestInit = {}) => call(`rest/v1/${path}`, init, devToken);
const rpc = (name: string, args: unknown) =>
  authed(`rpc/${name}`, { method: "POST", body: JSON.stringify(args) });
const staffRpc = (name: string, args: unknown) =>
  call(`rest/v1/rpc/${name}`, { method: "POST", body: JSON.stringify(args) }, STAFF_TOKEN);

const publicOrder = (token: string, tag: string) =>
  call(`functions/v1/create-public-table-order`, {
    method: "POST",
    body: JSON.stringify({
      tableToken: token,
      payment_method: "pix",
      customer_name: tag,
      items: [{ product_id: FIXTURE.productId, quantity: 1 }],
    }),
  });

async function signInDev(): Promise<string> {
  const token = process.env.QA_ACCESS_TOKEN;
  if (token) return token;
  const email = process.env.QA_OPERATOR_EMAIL;
  const password = process.env.QA_OPERATOR_PASSWORD;
  if (!email || !password) {
    throw new Error("Credenciais QA ausentes: defina QA_ACCESS_TOKEN ou QA_OPERATOR_EMAIL/PASSWORD.");
  }
  const r = await call("auth/v1/token?grant_type=password", {
    method: "POST",
    body: JSON.stringify({ email, password }),
  });
  if (r.status !== 200 || !r.json?.access_token) {
    throw new Error(`Falha ao autenticar o desenvolvedor QA (HTTP ${r.status}).`);
  }
  return r.json.access_token as string;
}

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

beforeAll(async () => {
  devToken = await signInDev();
  await rpc("qa_reset_rate_limits", {});
  const r = await authed(
    `tables?select=id,public_token&unit_id=eq.${FIXTURE.unitId}&number=eq.${FIXTURE.tableNumber}`,
  );
  expect(r.status).toBe(200);
  expect(r.json).toHaveLength(1);
  tableId = r.json[0].id;
  tableToken = r.json[0].public_token;
  await rpc("force_close_table_session", {
    _table_id: tableId,
    _reason: `Preparação da execução ${RUN_ID}`,
  });
}, TEST_TIMEOUT);

afterAll(async () => {
  if (!devToken) return;
  await rpc("force_close_table_session", { _table_id: tableId, _reason: `Fim da execução ${RUN_ID}` });
  const c = await rpc("qa_cleanup_run", { _run_id: RUN_ID });
  expect(c.status).toBe(200);
  const left = await authed(
    `orders?select=id&unit_id=eq.${FIXTURE.unitId}&customer_name=eq.${encodeURIComponent(TAG)}`,
  );
  expect(left.json).toHaveLength(0);
}, TEST_TIMEOUT);

describe.skipIf(!HAS_STAFF)(
  "1H · operador comum não executa ações administrativas" +
    (HAS_STAFF ? "" : " [BLOQUEADO: QA_STAFF_ACCESS_TOKEN ausente]"),
  () => {
    it("force_close_table_session é recusada e nada muda", async () => {
      await rpc("qa_reset_rate_limits", {});
      const created = await publicOrder(tableToken, TAG);
      expect(created.status).toBe(200);
      const before = (await openSessions(tableId))[0];
      const beforeStatus = await tableStatus(tableId);

      const r = await staffRpc("force_close_table_session", {
        _table_id: tableId,
        _reason: "tentativa de operador comum sem permissão",
      });
      expect([401, 403]).toContain(r.status);

      expect((await openSessions(tableId))[0].id).toBe(before.id);
      expect(await tableStatus(tableId)).toBe(beforeStatus);
    }, TEST_TIMEOUT);

    it("qa_cleanup_run é recusada e não remove registros", async () => {
      const r = await staffRpc("qa_cleanup_run", { _run_id: RUN_ID });
      expect([401, 403]).toContain(r.status);
      const orders = await authed(
        `orders?select=id&unit_id=eq.${FIXTURE.unitId}&customer_name=eq.${encodeURIComponent(TAG)}`,
      );
      expect(orders.json.length).toBeGreaterThan(0);
    }, TEST_TIMEOUT);

    it("qa_reset_rate_limits é recusada", async () => {
      const r = await staffRpc("qa_reset_rate_limits", {});
      expect([401, 403]).toContain(r.status);
    }, TEST_TIMEOUT);
  },
);

describe("1H · desenvolvedor autorizado mantém o cancelamento administrativo", () => {
  it("cancelamento com motivo funciona e gera auditoria", async () => {
    await rpc("qa_reset_rate_limits", {});
    const created = await publicOrder(tableToken, TAG);
    expect(created.status).toBe(200);
    expect(await openSessions(tableId)).toHaveLength(1);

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

  it("cancelamento sem motivo continua recusado", async () => {
    const r = await rpc("force_close_table_session", { _table_id: tableId, _reason: "x" });
    expect(r.status).toBeGreaterThanOrEqual(400);
    expect(r.status).toBeLessThan(500);
    expect(JSON.stringify(r.json)).toContain("REASON_REQUIRED");
  }, TEST_TIMEOUT);
});

describe("1H · integridade global das mesas", () => {
  it("nenhuma mesa livre possui conta aberta", async () => {
    const sessions = await authed("table_sessions?select=table_id&status=eq.open");
    expect(sessions.status).toBe(200);
    const ids: string[] = (sessions.json ?? []).map((s: any) => s.table_id);
    if (ids.length === 0) return;
    const tables = await authed(
      `tables?select=id,status&id=in.(${[...new Set(ids)].join(",")})`,
    );
    expect(tables.status).toBe(200);
    const free = (tables.json ?? []).filter((t: any) => t.status === "free");
    expect(free).toHaveLength(0);
  }, TEST_TIMEOUT);

  it("visitante não executa a auditoria nem as funções administrativas", async () => {
    for (const [name, args] of [
      ["audit_table_session_integrity", {}],
      ["normalize_free_tables_with_open_session", {}],
      ["force_close_table_session", { _table_id: tableId, _reason: "anônimo" }],
      ["qa_cleanup_run", { _run_id: RUN_ID }],
    ] as Array<[string, unknown]>) {
      const r = await call(`rest/v1/rpc/${name}`, { method: "POST", body: JSON.stringify(args) });
      expect([401, 403, 404]).toContain(r.status);
    }
  }, TEST_TIMEOUT);

  it("as rotinas internas de normalização não são chamáveis por usuário autenticado", async () => {
    for (const name of ["normalize_free_tables_with_open_session", "audit_table_session_integrity"]) {
      const r = await rpc(name, {});
      expect(r.status).toBeGreaterThanOrEqual(400);
      expect(r.status).toBeLessThan(500);
    }
  }, TEST_TIMEOUT);
});
