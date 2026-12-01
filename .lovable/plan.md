# Plano: Conectar WhatsApp por QR Code na unidade

## Objetivo
Na tela WhatsApp → Configurações, o gerente clica em **Conectar WhatsApp**, lê um QR Code gerado pela Evolution (servidor do RestaurantOS, sem digitar URL/token), e o sistema confirma a sessão, mostra o número vinculado e só então liga o robô — apenas para pareamentos novos. Unidades já configuradas manualmente continuam como estão.

## Estado atual verificado
- `whatsapp_settings` guarda `api_url`, `api_token`, `instance_name`, `bot_enabled`, `webhook_secret` por unidade (único por `unit_id`).
- `whatsapp-webhook` localiza a unidade por `instance_name` e valida o segredo na URL (`/whatsapp-webhook/<secret>`) ou no header.
- `test-evolution-connection` recebe URL/token do navegador e usa `getClaims` sem checar unidade.
- Não há segredos de servidor da Evolution configurados para provisionamento.
- A tela de configurações tem as abas Conversas, Diagnóstico, Segurança e Webhook.

## Fluxo
```text
[Conectar WhatsApp] -> whatsapp-connect (start)
   valida usuário + unidade + papel admin/manager
   cria/reutiliza instância "ros-<unit_id curto>" (idempotente)
   configura webhook com segredo da unidade
   retorna QR (base64) + expira em ~40s
Tela faz polling a cada 3s -> whatsapp-connect (status)
   connectionState = open  +  webhook conferido
   grava número vinculado, status=connected
   liga bot_enabled somente se provisioning_mode='managed' e primeira conexão
[Renovar QR] -> whatsapp-connect (refresh)
[Desconectar] -> whatsapp-connect (logout) -> bot_enabled=false
```

## Etapas
1. Segredos de servidor (pedidos ao usuário, nunca no código): `EVOLUTION_SERVER_URL`, `EVOLUTION_SERVER_API_KEY` (chave global). A função recusa o provisionamento com mensagem clara se faltarem.
2. Migração nova (sem tocar em migrações antigas) em `whatsapp_settings`:
   - `provisioning_mode text not null default 'legacy'` (`legacy` | `managed`);
   - `connection_status text default 'unknown'` (`pending_qr`, `connected`, `disconnected`, `error`);
   - `connected_phone text`, `connected_at timestamptz`, `webhook_configured_at timestamptz`, `last_qr_at timestamptz`, `bot_auto_enabled_at timestamptz`.
   - Linhas existentes ficam `legacy`; nenhum valor atual é alterado. Backup privado das linhas antes.
   - Índice único parcial em `instance_name` (não nulo) para impedir duas unidades com a mesma instância.
3. Nova função `whatsapp-connect` com ações `start | status | refresh | logout`:
   - valida JWT com `auth.getUser(token)`, `has_unit_access` e papel admin/manager (ou developer); 401/403 caso contrário; corpo validado com Zod;
   - **legado**: se a unidade já tem `api_url/api_token` próprios e `provisioning_mode='legacy'`, não cria nada; `status` apenas lê o estado da instância existente e mostra número; botão oferece "migrar para conexão gerenciada" só com confirmação explícita, sem apagar a instância antiga;
   - **gerenciado**: nome determinístico por unidade; consulta `instance/fetchInstances` antes de `instance/create` (idempotência e reaproveitamento após falha); `webhook/set` com URL contendo o segredo da unidade, eventos `MESSAGES_UPSERT`/`MESSAGES_UPDATE`/`CONNECTION_UPDATE`; QR via `instance/connect`;
   - grava `api_url`/`api_token` da instância (token por instância retornado pela Evolution; chave global nunca vai ao banco nem ao navegador);
   - confirmação: `connectionState=open` **e** `webhook/find` igual ao esperado **e** um evento `connection.update`/`open` recebido; só então `connected_phone` e, se `bot_auto_enabled_at` vazio, liga o bot uma vez;
   - rate limit por unidade com `hit_rate_limit` (ex.: 10 QR/5 min);
   - logs sem QR, tokens ou telefone completo.
4. `whatsapp-webhook`: tratar `connection.update` para atualizar `connection_status`/`connected_phone` (com segredo validado) e desligar o bot ao receber `close`/logout. Nada muda no fluxo de mensagens.
5. Interface:
   - novo `src/components/whatsapp-settings/ConnectTab.tsx` (ou cartão no topo) com botão, QR, contagem regressiva, "Renovar QR", estado e número vinculado, "Desconectar";
   - hook `src/hooks/useWhatsAppConnect.ts` (React Query, polling só enquanto `pending_qr`, para ao fechar a aba);
   - `WhatsAppSettings.tsx`: exibir a aba; campos manuais de URL/token continuam para unidades `legacy`, escondidos em "Avançado" nas `managed`;
   - `test-evolution-connection`: passar a exigir `unitId` e acesso à unidade (endurecimento pequeno).
6. Desconexão: `instance/logout` mantém a instância (reconectar gera novo QR na mesma); excluir instância não faz parte deste escopo.

## Permissões
| Quem | start/refresh/logout | status |
|---|---|---|
| admin/manager da unidade | sim | sim |
| caixa/garçom/cozinha | não (403) | não |
| outra unidade | não (403) | não |
| anônimo | 401 | 401 |
| developer | sim | sim |

## Testes
- Unidade QA dedicada ("QA WhatsApp") e o número já salvo em `QA_WHATSAPP_NUMBER`; nenhuma instância existente (`restaurante`, `santo-antonio`, `zintra-restaurante`) é tocada.
- Automáticos (`npm run test:security`): 401 anônimo, 403 outra unidade e papel sem permissão, idempotência (dois `start` seguidos = uma instância), unidade legacy não é reprovisionada, bot não liga sem webhook confirmado.
- Manual: gerar QR, ler com o celular QA, ver número na tela, enviar "Oi" e receber resposta; renovar QR expirado; desconectar e confirmar que o bot para; reconectar.
- Typecheck, build, lint dos arquivos alterados, `npm test`.
- Limpeza: logout e remoção apenas da instância e da unidade QA.

## Detalhes técnicos
- Arquivos: `supabase/functions/whatsapp-connect/index.ts` (novo), `supabase/functions/whatsapp-webhook/index.ts`, `supabase/functions/test-evolution-connection/index.ts`, `supabase/config.toml` (entrada da nova função, verify_jwt=false com validação no código), nova migração, `src/components/whatsapp-settings/ConnectTab.tsx`, `src/hooks/useWhatsAppConnect.ts`, `src/pages/WhatsAppSettings.tsx`, testes em `src/test/security/`.
- Endpoints Evolution v2 usados: `instance/fetchInstances`, `instance/create` (`integration: WHATSAPP-BAILEYS`, `qrcode: true`), `instance/connect/{name}`, `instance/connectionState/{name}`, `webhook/set/{name}`, `webhook/find/{name}`, `instance/logout/{name}`. Confirmar na versão 2.3.7 instalada antes de codificar.
- Timeout de 15s por chamada externa; erros devolvem status e trecho sanitizado.

## Pendências do usuário
- Fornecer URL do servidor Evolution e a chave global (em Segredos do projeto).
- Confirmar a criação da unidade QA.
