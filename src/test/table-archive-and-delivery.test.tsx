import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { TablePaymentButton } from "@/components/tables/TablePaymentButton";

const rpcMock = vi.fn();
const toastMock = vi.fn();

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    rpc: (...args: unknown[]) => rpcMock(...args),
  },
}));

vi.mock("@/hooks/use-toast", () => ({
  toast: (...args: unknown[]) => toastMock(...args),
}));

describe("TablePaymentButton · entrega segura via RPC deliver_ready_table_orders", () => {
  beforeEach(() => {
    rpcMock.mockReset();
    toastMock.mockReset();
  });

  it("chama RPC deliver_ready_table_orders e alerta sem falso positivo quando pedidos ainda estão na cozinha", async () => {
    rpcMock.mockImplementation((fnName: string) => {
      if (fnName === "table_checkout_summary") {
        return Promise.resolve({
          data: {
            session: "sess-1",
            due: 8180,
            paid: 0,
            total: 8180,
            pending: 0,
            ready: false,
            orders: [10, 28],
            allowed: true,
            cashOpen: true,
          },
          error: null,
        });
      }
      if (fnName === "deliver_ready_table_orders") {
        return Promise.resolve({
          data: { ok: false, delivered_count: 0, still_in_kitchen: 2, reason: "ORDERS_IN_KITCHEN" },
          error: null,
        });
      }
      return Promise.resolve({ data: null, error: null });
    });

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <TablePaymentButton tableId="tbl-2" number={2} />
      </QueryClientProvider>,
    );

    fireEvent.click(screen.getByRole("button", { name: /receber pagamento/i }));

    const deliverBtn = await screen.findByRole("button", {
      name: /confirmar entrega de pedidos prontos/i,
    });
    fireEvent.click(deliverBtn);

    await waitFor(() => {
      expect(rpcMock).toHaveBeenCalledWith("deliver_ready_table_orders", {
        _table_id: "tbl-2",
        _session_id: "sess-1",
      });
    });

    await waitFor(() => {
      expect(toastMock).toHaveBeenCalledWith(
        expect.objectContaining({
          title: "Pedidos ainda na cozinha",
          variant: "destructive",
        }),
      );
    });
  });
});
