# AGENTS.md

## WhatsApp
- QR pairing runs only in the `whatsapp-connect` edge function; pairing logic lives in `supabase/functions/_shared/whatsapp-pairing*.ts` with injected deps so it is testable without Evolution. Why: keeps the global Evolution key server-side and the flow unit-testable.
- Evolution server URL/global key come only from secrets `EVOLUTION_SERVER_URL` / `EVOLUTION_SERVER_API_KEY`; per-instance tokens live in `whatsapp_instance_credentials` (service_role only). Why: the browser must never see Evolution credentials.
- Units with their own `api_url`/`api_token` and `provisioning_mode='legacy'` are never reprovisioned. Why: preserve existing working connections.
- Send paths call `hydrateManagedCredentials` after loading `whatsapp_settings`. Why: managed units have no URL/token in the settings row.
- The robot is auto-enabled once (`bot_auto_enabled_at`) only after session open AND webhook verified. Why: never answer customers through an unverified webhook.
- Legacy units change mode only via explicit, confirmed `adopt` (own `ros-<unit>` instance that exists on our Evolution server; no logout/create, bot left as is) or `switch` (new managed instance; old instance never touched); both save `legacy_config` first. Why: never break or hijack a working production connection.
- The connect card sits above the tabs on WhatsApp settings; manual URL/token/webhook live in the "Avançado"/Webhook tabs, shown only when `whatsapp-connect` authorized the user. Why: customers should pair by QR, not by manual fields.
- Manual (legacy) Evolution URLs are called only server-side, only when `isAllowedEvolutionTarget` accepts the host (our server's host or `EVOLUTION_ALLOWED_HOSTS`), with redirects off; status for them is read-only. Why: prevent SSRF and accidental writes.
- Legacy logout and number switch: state/robot change only after Evolution strictly confirms "close"; switch is refused while the old session is open, rotates the webhook secret and backs up config without tokens. Why: never run two numbers on one unit or turn the robot off on an unconfirmed disconnect.
