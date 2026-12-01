
## WhatsApp connection
- New units connect by QR through `whatsapp-connect` using server secrets `EVOLUTION_SERVER_URL`/`EVOLUTION_SERVER_API_KEY`; why: users must not handle provider keys.
- `whatsapp_settings.provisioning_mode='legacy'` rows are never reprovisioned without an explicit user confirmation; old config goes to `legacy_config` and the old instance is not deleted; why: preserve working manual setups.
- The bot auto-enables only once per pairing, after session open + webhook verified + `connection.update` received; why: never answer on a half-configured number.
