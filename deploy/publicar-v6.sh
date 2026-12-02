#!/usr/bin/env bash
# Publica a v6 do site: reservas de sala pela Agenda do DeskComm (o que era a v5, nunca
# publicada) + Sala Kardia. Não mexe no DeskComm: o app em produção já aceita duracao_min.
# 1) Backup do Postgres do site.  2) Migração 003 (só acrescenta colunas).  3) Site -> v6.
# Reverter: ./publicar-v6.sh rollback  (volta à v4; as colunas da 003 ficam, a v4 ignora-as)
set -euo pipefail
cd /root/sites/web-procenter/deploy

if [ "${1:-}" = "rollback" ]; then
  SITE_IMAGE=web-procenter:v4-banners-20261015
else
  SITE_IMAGE=web-procenter:v6-kardia-20261025
  echo "== Backup"
  docker compose exec -T db pg_dump -U academia -d academia -Fc > "backups/$(date +%F-%H%M%S)-pre-v6.dump"
  echo "== Migração 003"
  docker compose exec -T db psql -U academia -d academia -v ON_ERROR_STOP=1 < migrations/003-reservas-pela-agenda-deskcomm.sql
fi

echo "== Site -> $SITE_IMAGE"
sed -i "s/^APP_IMAGE=.*/APP_IMAGE=$SITE_IMAGE/" .env
docker compose up -d --no-deps app

sleep 20
docker inspect -f '{{.Name}} {{.Config.Image}} {{.State.Status}}' web-procenter-app-1
curl -s -o /dev/null -w 'academia.procenter.co.ao -> %{http_code}\n' https://academia.procenter.co.ao/
curl -s https://academia.procenter.co.ao/api/rooms | head -c 300; echo
