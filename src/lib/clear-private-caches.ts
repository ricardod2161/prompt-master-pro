/**
 * Removes every private, user-scoped cache from the browser.
 * Called on sign-out so no order, customer, payment or report data survives.
 */
export async function clearPrivateCaches(queryClient?: { clear: () => void }) {
  queryClient?.clear();

  try {
    localStorage.removeItem("selectedUnitId");
    sessionStorage.clear();
  } catch {
    /* storage may be unavailable */
  }

  if (typeof caches !== "undefined") {
    try {
      const keys = await caches.keys();
      await Promise.all(keys.map((k) => caches.delete(k)));
    } catch {
      /* ignore */
    }
  }
}
