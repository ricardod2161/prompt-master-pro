import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { OpenBillAlert } from "@/components/tables/OpenBillAlert";

describe("OpenBillAlert · botão “Ver conta”", () => {
  it("abre o painel da conta da mesa correta e fecha o alerta", () => {
    const onViewBill = vi.fn();
    const onOpenChange = vi.fn();

    render(
      <OpenBillAlert
        open
        onOpenChange={onOpenChange}
        tableNumber={7}
        activeOrdersCount={2}
        activeOrdersTotal={42.5}
        onViewBill={onViewBill}
      />,
    );

    expect(screen.getByText(/Mesa 7 com conta aberta/i)).toBeInTheDocument();
    expect(screen.getByText(/R\$ 42,50|R\$ 42\.50/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Ver conta" }));

    expect(onViewBill).toHaveBeenCalledTimes(1);
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("não mostra uma ação que não funciona quando a conta não pode ser aberta", () => {
    render(
      <OpenBillAlert
        open
        onOpenChange={() => {}}
        tableNumber={3}
        activeOrdersCount={0}
        activeOrdersTotal={0}
      />,
    );

    expect(screen.queryByRole("button", { name: "Ver conta" })).toBeNull();
    expect(screen.getByRole("button", { name: "Fechar" })).toBeInTheDocument();
  });
});
