import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { QrConnectCard } from "@/components/whatsapp-settings/QrConnectCard";
import type { PairingStatus } from "@/hooks/useWhatsAppConnect";

const base: PairingStatus = { success: true, mode: "none", configured: true, connection_status: "unknown", bot_enabled: false, connected_phone: null, webhook_ok: false };
function make(status: PairingStatus | null, extra: Record<string, unknown> = {}) {
  const fns = { start: vi.fn(), refresh: vi.fn(), logout: vi.fn(), adopt: vi.fn(), switchToQr: vi.fn(), reload: vi.fn() };
  render(<QrConnectCard connect={{ status, qr: null, expiresAt: null, busy: null, error: null, ...fns, ...extra } as never} />);
  return fns;
}

describe("WhatsApp connection card", () => {
  it("new unit: shows Conectar WhatsApp", () => {
    const f = make(base);
    fireEvent.click(screen.getByRole("button", { name: "Conectar WhatsApp" }));
    expect(f.start).toHaveBeenCalled();
  });
  it("managed connected: disconnect only after confirmation", () => {
    const f = make({ ...base, mode: "managed", connection_status: "connected", connected_phone: "5584900001111" });
    expect(screen.getByTestId("linked-phone").textContent).toBe("+55 (84) 90000-1111");
    fireEvent.click(screen.getByRole("button", { name: "Desconectar" }));
    expect(f.logout).not.toHaveBeenCalled();
    fireEvent.click(screen.getAllByRole("button", { name: "Desconectar" }).at(-1)!);
    expect(f.logout).toHaveBeenCalled();
  });
  it("managed disconnected: offers Reconectar", () => {
    make({ ...base, mode: "managed", connection_status: "disconnected" });
    expect(screen.getByRole("button", { name: "Reconectar WhatsApp" })).toBeTruthy();
  });
  it("legacy own instance: adopt is offered, external: switch is offered", () => {
    make({ ...base, mode: "legacy", adoptable: true });
    expect(screen.getByRole("button", { name: "Gerenciar por QR Code" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Conectar WhatsApp" })).toBeNull();
  });
  it("legacy external: switch requires confirmation", () => {
    const f = make({ ...base, mode: "legacy", adoptable: false });
    fireEvent.click(screen.getByRole("button", { name: "Conectar outro número" }));
    expect(f.switchToQr).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Gerar QR Code" }));
    expect(f.switchToQr).toHaveBeenCalled();
  });
  it("legacy manual connection that is live and open: Desconectar with confirmation, no switch", () => {
    const f = make({ ...base, mode: "legacy", live: true, connection_status: "connected", bot_enabled: true, connected_phone: "5584900001111" });
    expect(screen.getByTestId("whatsapp-status").textContent).toBe("Conectado");
    expect(screen.queryByRole("button", { name: "Conectar outro número" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Desconectar" }));
    expect(f.logout).not.toHaveBeenCalled();
    fireEvent.click(screen.getAllByRole("button", { name: "Desconectar" }).at(-1)!);
    expect(f.logout).toHaveBeenCalled();
  });
  it("no permission: no buttons", () => {
    make({ ...base, mode: undefined as never, success: false, code: "FORBIDDEN", error: "Somente o administrador" }, { error: "Somente o administrador" });
    expect(screen.queryAllByRole("button")).toHaveLength(0);
  });
  it("failure: shows error with retry instead of endless loading", () => {
    const f = make(null, { error: "Não foi possível falar com o servidor" });
    fireEvent.click(screen.getByRole("button", { name: /Tentar novamente/ }));
    expect(f.reload).toHaveBeenCalled();
  });
});
