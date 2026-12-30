/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * CORREÇÃO 1H — teste de integração da tela de Mesas.
 *
 * Prova o caminho completo: tentar liberar uma mesa com conta aberta,
 * ver o aviso de bloqueio, clicar em "Ver conta" e abrir o painel REAL
 * da conta — sempre da mesa selecionada, nunca de outra.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { useState } from "react";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { TooltipProvider } from "@/components/ui/tooltip";

const billHookCalls: Array<[string, string | undefined]> = [];

vi.mock("@/hooks/useTableBill", () => ({
  useTableBill: (token: string, unitId?: string) => {
    billHookCalls.push([token, unitId]);
    return {
      orders: [],
      billTotal: 0,
      ordersCount: 0,
      itemsCount: 0,
      closeBill: vi.fn(),
      closingBill: false,
      billClosed: false,
      resetBillState: vi.fn(),
    };
  },
}));

vi.mock("@/components/customer-order/TableBillSheet", () => ({
  TableBillSheet: ({ open, tableNumber, tableToken }: any) =>
    open ? (
      <div data-testid="bill-panel" data-token={tableToken}>
        Painel da conta — Mesa {tableNumber}
      </div>
    ) : null,
}));

const { ReleaseWrapper, BillSheetWrapper } = await import("@/pages/Tables");

const makeTable = (number: number, id: string) =>
  ({
    id,
    number,
    unit_id: "unit-1",
    status: "occupied",
    public_token: `token-${number}`,
    capacity: 4,
    qr_code: null,
    occupied_at: new Date().toISOString(),
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  }) as any;

const TABLE_A = makeTable(7, "table-a");
const TABLE_B = makeTable(9, "table-b");

/** Reproduz a ligação real da página: ReleaseWrapper -> estado -> BillSheetWrapper. */
function Harness({ onRelease }: { onRelease: () => Promise<void> }) {
  const [billTable, setBillTable] = useState<any>(null);
  const [billOpen, setBillOpen] = useState(false);

  const open = (t: any) => {
    setBillTable(t);
    setBillOpen(true);
  };

  return (
    <TooltipProvider>
      {[TABLE_A, TABLE_B].map((t) => (
        <ReleaseWrapper
          key={t.id}
          table={t}
          activeOrders={[]}
          onToggleStatus={() => {}}
          onGenerateQR={() => {}}
          onDelete={() => {}}
          onRelease={t.id === TABLE_A.id ? onRelease : async () => {}}
          onViewOrders={() => open(t)}
        />
      ))}
      {billTable && (
        <BillSheetWrapper
          table={billTable}
          open={billOpen}
          onOpenChange={setBillOpen}
          unitId="unit-1"
        />
      )}
    </TooltipProvider>
  );
}

describe("1H · tela de Mesas: bloqueio de liberação e painel real da conta", () => {
  beforeEach(() => {
    billHookCalls.length = 0;
  });

  it("liberar mesa com conta aberta mostra o aviso e 'Ver conta' abre o painel da mesa correta", async () => {
    const onRelease = vi.fn().mockRejectedValue(new Error("OPEN_BILL"));

    render(<Harness onRelease={onRelease} />);

    // não há painel aberto no início
    expect(screen.queryByTestId("bill-panel")).toBeNull();

    // usuário tenta liberar a Mesa 7 (o servidor recusa com OPEN_BILL)
    fireEvent.click(screen.getAllByRole("button", { name: /Liberar/i })[0]);
    await waitFor(() => expect(onRelease).toHaveBeenCalled());

    // aviso de bloqueio aparece
    const alert = await screen.findByText(/Mesa 7 com conta aberta/i);
    expect(alert).toBeInTheDocument();

    // "Ver conta" fecha o aviso e abre o painel real
    fireEvent.click(screen.getByRole("button", { name: "Ver conta" }));

    const panel = await screen.findByTestId("bill-panel");
    expect(panel).toHaveTextContent("Painel da conta — Mesa 7");
    expect(panel.getAttribute("data-token")).toBe("token-7");

    // o painel consultou a conta da mesa selecionada, e não de outra
    expect(billHookCalls.some(([token]) => token === "token-7")).toBe(true);
    expect(billHookCalls.some(([token]) => token === "token-9")).toBe(false);
    expect(panel).not.toHaveTextContent("Mesa 9");

    await waitFor(() =>
      expect(screen.queryByText(/Mesa 7 com conta aberta/i)).toBeNull(),
    );
  });

  it("sem forma de abrir a conta, o aviso mostra apenas 'Fechar'", async () => {
    const onRelease = vi.fn().mockRejectedValue(new Error("OPEN_BILL"));

    render(
      <TooltipProvider>
        <ReleaseWrapper
          table={TABLE_A}
          activeOrders={[]}
          onToggleStatus={() => {}}
          onGenerateQR={() => {}}
          onDelete={() => {}}
          onRelease={onRelease}
        />
      </TooltipProvider>,
    );

    fireEvent.click(screen.getByRole("button", { name: /Liberar/i }));
    await screen.findByText(/Mesa 7 com conta aberta/i);

    expect(screen.queryByRole("button", { name: "Ver conta" })).toBeNull();
    expect(screen.getByRole("button", { name: "Fechar" })).toBeInTheDocument();
  });
});

describe("badge de status da mesa ocupada", () => {
  it("abre a conta sem ReferenceError", () => {
    const open = vi.fn();
    render(
      <TooltipProvider>
        <ReleaseWrapper
          table={{ id: "t", number: 1, status: "occupied", updated_at: new Date().toISOString() } as any}
          activeOrders={[{ id: "o", order_number: 1, total_price: 10, status: "ready", session_id: "s", created_at: new Date().toISOString(), order_items: [] } as any]}
          onToggleStatus={() => {}}
          onGenerateQR={() => {}}
          onDelete={() => {}}
          onViewOrders={open}
        />
      </TooltipProvider>,
    );
    fireEvent.click(screen.getByTitle("Clique para ver a conta da mesa"));
    expect(open).toHaveBeenCalled();
  });
});
