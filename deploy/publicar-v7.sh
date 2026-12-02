#!/usr/bin/env bash
# Publica a v7 do site: pagamento por Referência Multicaixa (ProxyPay, entidade 00413)
#   - inscrição em curso: já gerava a referência; faltava a chave. Paga → inscrição paga.
#   - reserva de sala: gera a referência do sinal de 50%. Paga → confirmada na Agenda do DeskComm.
#   - poller da fila GET /payments a cada 120 s (só confirma na fila as referências do site;
#     as do Vendure, mesma entidade, ficam para ele).
# Passos: 1) PROXYPAY_API_KEY copiada do Vendure (mesma entidade), se ainda vazia;
#         2) token da Academia no DeskComm (api_tokens, mcp:write) → DESKCOMM_MCP_TOKEN, se ainda não há;
#         3) backup + migração 004;  4) site → v7;  5) testes de ligação.
# Reverter: ./publicar-v7.sh rollback  (volta à v6; chave, token e colunas ficam, a v6 ignora-os)
set -euo pipefail
cd /root/sites/web-procenter/deploy
DESKCOMM_DB=$(docker ps --format '{{.Names}}' | grep supabase_db | head -1)

if [ "${1:-}" = "rollback" ]; then
  sed -i "s/^APP_IMAGE=.*/APP_IMAGE=web-procenter:v6-kardia-20261025/" .env
  docker compose up -d --no-deps app
  exit 0
fi

echo "== 1) Chave ProxyPay"
if grep -q '^PROXYPAY_API_KEY=.\+' .env; then
  echo "já definida"
else
  chave=$(grep '^PROXYPAY_API_KEY=' /root/vendure/packages/dev-server/.env | cut -d= -f2-)
  [ -n "$chave" ] || { echo "sem chave no Vendure"; exit 1; }
  sed -i "s|^PROXYPAY_API_KEY=.*|PROXYPAY_API_KEY=$chave|" .env
  echo "copiada do Vendure (entidade 00413)"
fi

echo "== 2) Token da Academia no DeskComm"
if grep -q '^DESKCOMM_MCP_TOKEN=dsk_' .env; then
  echo "já definido"
else
  prefixo="dsk_$(openssl rand -hex 4)"
  segredo=$(openssl rand 32 | base64 | tr '+/' '-_' | tr -d '=\n')
  token="${prefixo}_${segredo}"
  hash=$(printf '%s' "$token" | sha256sum | cut -d' ' -f1)
  docker exec -i "$DESKCOMM_DB" psql -U postgres -d postgres -v ON_ERROR_STOP=1 -At <<SQL
insert into api_tokens (organization_id, created_by, name, prefix, token_hash, scopes)
values ('b584c6ba-7716-4ebc-b680-cf38d948ff3c', '7bbf3cdf-933a-4133-a77b-7ccc2f94bed0',
        'Site academia.procenter.co.ao — confirma reservas pagas por referência', '$prefixo',
        '\\x$hash'::bytea, '["mcp:read","mcp:write","role:manager"]'::jsonb)
returning 'criado ' || prefix;
SQL
  printf '\n# Token da Academia no DeskComm (api_tokens, prefixo %s): confirma na Agenda a reserva paga.\nDESKCOMM_MCP_TOKEN=%s\n' "$prefixo" "$token" >> .env
fi

echo "== 3) Backup + migração 004"
docker compose exec -T db pg_dump -U academia -d academia -Fc > "backups/$(date +%F-%H%M%S)-pre-v7.dump"
docker compose exec -T db psql -U academia -d academia -v ON_ERROR_STOP=1 < migrations/004-pagamento-das-salas.sql

echo "== 4) Site -> v7"
sed -i "s/^APP_IMAGE=.*/APP_IMAGE=web-procenter:v7-pagamento-referencia-20261025/" .env
docker compose up -d --no-deps app
sleep 20
docker inspect -f '{{.Name}} {{.Config.Image}} {{.State.Status}}' web-procenter-app-1

echo "== 5) Testes de ligação (só leitura)"
curl -s -o /dev/null -w 'academia.procenter.co.ao -> %{http_code}\n' https://academia.procenter.co.ao/
docker exec web-procenter-app-1 node -e '
fetch("http://deskcommcrm-app-1:3000/api/mcp", { method: "POST",
  headers: { "content-type": "application/json", accept: "application/json, text/event-stream", authorization: "Bearer " + process.env.DESKCOMM_MCP_TOKEN },
  body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }) })
.then(async r => { const t = await r.text(); const l = t.split("\n").find(x => x.startsWith("data:")); const j = JSON.parse(l ? l.slice(5) : t);
  const n = (j.result?.tools ?? []).map(x => x.name); console.log("DeskComm MCP:", r.status, n.includes("crm_confirm_appointment") ? "crm_confirm_appointment disponível" : JSON.stringify(j).slice(0, 300)); })
.catch(e => console.log("DeskComm MCP: falhou", e.message));'
sleep 15
docker logs --since 1m web-procenter-app-1 2>&1 | grep -i -E "proxypay|poll" | tail -5 || true
