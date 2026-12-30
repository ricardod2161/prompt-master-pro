const RELOAD_STAMP_KEY = "ros_chunk_reload_at";
const RELOAD_COOLDOWN_MS = 60_000;
const BANNER_ID = "ros-safe-update-banner";

const CHUNK_ERROR_PATTERNS = [
  /failed to fetch dynamically imported module/i,
  /importing a module script failed/i,
  /error loading dynamically imported module/i,
  /chunkloaderror/i,
  /loading chunk [\d\w-]+ failed/i,
  /unable to preload css/i,
];

export function isChunkLoadError(error: unknown): boolean {
  const msg =
    error instanceof Error
      ? `${error.name} ${error.message}`
      : typeof error === "string"
        ? error
        : "";
  return CHUNK_ERROR_PATTERNS.some((re) => re.test(msg));
}

export function canAutoReloadSafely(now = Date.now()): boolean {
  try {
    const raw = window.sessionStorage.getItem(RELOAD_STAMP_KEY);
    if (!raw) return true;
    const prev = Number(raw);
    return !Number.isFinite(prev) || now - prev > RELOAD_COOLDOWN_MS;
  } catch {
    return false;
  }
}

export function markAutoReloadAttempt(now = Date.now()): void {
  try {
    window.sessionStorage.setItem(RELOAD_STAMP_KEY, String(now));
  } catch {
    /* private mode / quota */
  }
}

export function hasUnsavedOperationalWork(): boolean {
  try {
    if (document.querySelector('[data-unsaved-work="true"]')) return true;
    const path = window.location.pathname;
    // Never interrupt an active customer QR order or PDV screen with a forced reload
    if (path.startsWith("/order/") || path.startsWith("/pos")) return true;
    // Check if any visible modal/dialog is currently open with user input
    if (document.querySelector('[role="dialog"] input, [role="dialog"] textarea')) return true;
  } catch {
    /* ignore */
  }
  return false;
}

export function showSafeUpdateBanner(): void {
  if (typeof document === "undefined" || document.getElementById(BANNER_ID)) return;

  const banner = document.createElement("div");
  banner.id = BANNER_ID;
  banner.setAttribute("role", "status");
  banner.setAttribute("aria-live", "polite");
  banner.style.cssText =
    "position:fixed;bottom:16px;right:16px;left:16px;max-width:460px;margin-left:auto;z-index:99999;" +
    "background:#111827;color:#f9fafb;border:1px solid #374151;border-radius:12px;padding:14px 16px;" +
    "box-shadow:0 12px 32px rgba(0,0,0,0.45);display:flex;flex-direction:column;gap:10px;font-family:system-ui,sans-serif;font-size:14px;";

  const text = document.createElement("div");
  text.textContent =
    "Nova versão do RestaurantOS disponível. Salve qualquer pedido em andamento e clique em Atualizar.";

  const actions = document.createElement("div");
  actions.style.cssText = "display:flex;gap:8px;justify-content:flex-end;";

  const laterBtn = document.createElement("button");
  laterBtn.type = "button";
  laterBtn.textContent = "Depois";
  laterBtn.style.cssText =
    "background:transparent;color:#d1d5db;border:1px solid #4b5563;border-radius:8px;padding:6px 12px;cursor:pointer;font-size:13px;";
  laterBtn.onclick = () => banner.remove();

  const updateBtn = document.createElement("button");
  updateBtn.type = "button";
  updateBtn.textContent = "Atualizar agora";
  updateBtn.style.cssText =
    "background:#16a34a;color:#ffffff;border:none;border-radius:8px;padding:6px 14px;cursor:pointer;font-weight:600;font-size:13px;";
  updateBtn.onclick = () => {
    markAutoReloadAttempt();
    window.location.reload();
  };

  actions.appendChild(laterBtn);
  actions.appendChild(updateBtn);
  banner.appendChild(text);
  banner.appendChild(actions);
  document.body.appendChild(banner);
}

const SW_UPDATE_CHECK_COOLDOWN_MS = 60_000;
let lastSwUpdateCheckAt = 0;

export function handleServiceWorkerControllerChange(reloadFn: () => void = () => window.location.reload()): "reloaded" | "banner" {
  if (!hasUnsavedOperationalWork() && canAutoReloadSafely()) {
    markAutoReloadAttempt();
    reloadFn();
    return "reloaded";
  }
  showSafeUpdateBanner();
  return "banner";
}

export function installChunkRecovery(): void {
  if (typeof window === "undefined") return;

  window.addEventListener("vite:preloadError", (event) => {
    if (!hasUnsavedOperationalWork() && canAutoReloadSafely()) {
      // Só suprime o erro quando a página vai recarregar. Caso contrário o
      // import() precisa falhar para o ErrorBoundary mostrar "Nova versão".
      event.preventDefault();
      markAutoReloadAttempt();
      window.location.reload();
      return;
    }
    showSafeUpdateBanner();
  });

  if ("serviceWorker" in navigator) {
    let hadController = Boolean(navigator.serviceWorker.controller);
    navigator.serviceWorker.addEventListener("controllerchange", () => {
      if (hadController) {
        handleServiceWorkerControllerChange();
      }
      hadController = true;
    });

    const triggerUpdateCheck = () => {
      const now = Date.now();
      if (now - lastSwUpdateCheckAt < SW_UPDATE_CHECK_COOLDOWN_MS) return;
      lastSwUpdateCheckAt = now;
      navigator.serviceWorker
        .getRegistration()
        .then((reg) => reg?.update().catch(() => {}))
        .catch(() => {});
    };

    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible") {
        triggerUpdateCheck();
      }
    });
  }
}
