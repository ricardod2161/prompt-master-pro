import { describe, it, expect, beforeEach, vi } from "vitest";
import {
  isChunkLoadError,
  canAutoReloadSafely,
  markAutoReloadAttempt,
  hasUnsavedOperationalWork,
  installChunkRecovery,
} from "@/lib/chunk-recovery";

describe("chunk-recovery (convivência de versões em deploy e PWA)", () => {
  beforeEach(() => {
    window.sessionStorage.clear();
    document.body.innerHTML = "";
    window.history.pushState({}, "", "/dashboard");
  });

  it("identifica erro real de módulo dinâmico e preload CSS do Vite", () => {
    expect(
      isChunkLoadError(
        new Error(
          "Failed to fetch dynamically imported module: https://restaurantos-neon-tau.vercel.app/assets/Admin-BFUqqkig.js",
        ),
      ),
    ).toBe(true);
    expect(isChunkLoadError(new Error("Importing a module script failed"))).toBe(true);
    expect(isChunkLoadError(new Error("Unable to preload CSS for /assets/index.css"))).toBe(true);
    expect(isChunkLoadError(new Error("Erro comum de validação"))).toBe(false);
  });

  it("impede loop de recarregamento dentro da janela de 60s", () => {
    const t0 = 1_700_000_000_000;
    expect(canAutoReloadSafely(t0)).toBe(true);
    markAutoReloadAttempt(t0);
    expect(canAutoReloadSafely(t0 + 5_000)).toBe(false);
    expect(canAutoReloadSafely(t0 + 61_000)).toBe(true);
  });

  it("não força reload automático quando há pedido em andamento no PDV ou QR", () => {
    expect(hasUnsavedOperationalWork()).toBe(false);
    window.history.pushState({}, "", "/pos");
    expect(hasUnsavedOperationalWork()).toBe(true);
    window.history.pushState({}, "", "/order/abc123");
    expect(hasUnsavedOperationalWork()).toBe(true);
  });

  it("em vite:preloadError durante pedido ativo no PDV, preserva a tela sem suprimir o erro para o ErrorBoundary", () => {
    window.history.pushState({}, "", "/pos");
    installChunkRecovery();
    const ev = new Event("vite:preloadError", { cancelable: true });
    const preventSpy = vi.spyOn(ev, "preventDefault");
    window.dispatchEvent(ev);
    expect(preventSpy).not.toHaveBeenCalled();
  });

  it("detecta perda de conexão sem perder o estado de proteção operacional", () => {
    window.history.pushState({}, "", "/pos");
    const offlineEvent = new Event("offline");
    window.dispatchEvent(offlineEvent);
    expect(hasUnsavedOperationalWork()).toBe(true);
    expect(isChunkLoadError(new TypeError("Failed to fetch"))).toBe(false);
  });
});
