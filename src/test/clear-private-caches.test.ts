/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { clearPrivateCaches } from "@/lib/clear-private-caches";

describe("logout clears private caches", () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
  });

  it("removes react-query cache, unit selection, sessionStorage and Cache Storage", async () => {
    localStorage.setItem("selectedUnitId", "unit-123");
    localStorage.setItem("keep-me", "public");
    sessionStorage.setItem("whatsapp-unlocked-x", "1");

    const deleted: string[] = [];
    (globalThis as any).caches = {
      keys: async () => ["workbox-runtime", "assets"],
      delete: async (k: string) => {
        deleted.push(k);
        return true;
      },
    };

    const clear = vi.fn();
    await clearPrivateCaches({ clear });

    expect(clear).toHaveBeenCalledOnce();
    expect(localStorage.getItem("selectedUnitId")).toBeNull();
    expect(sessionStorage.getItem("whatsapp-unlocked-x")).toBeNull();
    expect(deleted).toEqual(["workbox-runtime", "assets"]);
  });
});
