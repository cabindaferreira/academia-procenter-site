#!/usr/bin/env bash
# Publica a v5 do site (reservas de sala pela Agenda do DeskComm).
# 1) DeskComm app -> agenda-api-site-v1 (aceita duracao_min); worker fica como está.
# 2) Migração 003 no Postgres do site (só acrescenta colunas).
# 3) Site -> web-procenter:v5-agenda-deskcomm-20261015.
# Backup do site feito antes: deploy/backups/2026-10-15-pre-v5.dump
# Reverter: ./publicar-v5.sh rollback
set -euo pipefail

if [ "${1:-}" = "rollback" ]; then
  DESKCOMM_APP=deskcomm-app:sala-pendente-livre-v5-20261012
  SITE_IMAGE=web-procenter:v4-banners-20261015
else
  DESKCOMM_APP=deskcomm-app:agenda-api-site-v1-20261013
  SITE_IMAGE=web-procenter:v5-agenda-deskcomm-20261015
fi

echo "== DeskComm app -> $DESKCOMM_APP"
cd /root/DeskcommCRM
export APP_PULL_POLICY=never
export SCHEDULER_IMAGE=deskcomm-scheduler:angola-kz
export WORKER_IMAGE=$(docker inspect -f '{{.Config.Image}}' deskcommcrm-worker-1)
export APP_IMAGE=$DESKCOMM_APP
docker compose -f docker-compose.prod.yml -f docker-compose.traefik.yml \
  -f docker-compose.db-net.yml -f docker-compose.build.yml up -d --no-deps app

cd /root/sites/web-procenter/deploy
if [ "${1:-}" != "rollback" ]; then
  echo "== Migração 003"
  docker compose exec -T db psql -U academia -d academia -v ON_ERROR_STOP=1 < migrations/003-reservas-pela-agenda-deskcomm.sql
fi

echo "== Site -> $SITE_IMAGE"
sed -i "s/^APP_IMAGE=.*/APP_IMAGE=$SITE_IMAGE/" .env
docker compose up -d --no-deps app

sleep 30
docker inspect -f '{{.Name}} {{.Config.Image}} {{.State.Status}}' \
  deskcommcrm-app-1 deskcommcrm-worker-1 web-procenter-app-1
echo "== Teste: tipos da agenda (interno) e site"
docker exec web-procenter-app-1 node -e "fetch('http://deskcommcrm-app-1:3000/api/v1/public/agenda/tipos?org=academia-procenter').then(r=>r.text()).then(t=>console.log(t.slice(0,300)))"
curl -s -o /dev/null -w 'academia.procenter.co.ao -> %{http_code}\n' https://academia.procenter.co.ao/
curl -s -o /dev/null -w 'chatt.procenter.co.ao -> %{http_code}\n' https://chatt.procenter.co.ao/
