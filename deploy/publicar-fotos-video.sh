#!/usr/bin/env bash
# Publica o fix de fotos + suporte a vídeo nas salas/biblioteca.
#   - Upload de mídia: o registo passa a confiar no ficheiro gravado (fim do 400 ao finalizar)
#     e regista o motivo de qualquer recusa. Fotos voltam a entrar nas salas.
#   - Vídeo: upload/armazenamento/GET (com Range) + players no painel e na galeria pública.
# A imagem é construída a partir do working tree, que já contém a v7 (pagamento por
# referência). O pagamento continua DESLIGADO (PROXYPAY_API_KEY vazia) — experiência = v6.
# Para o código v7 não falhar, aplica-se a migração 004 (só ACRESCENTA colunas; idempotente).
# Reverter: ./publicar-fotos-video.sh rollback  (volta à v6; as colunas da 004 ficam e a v6 ignora-as)
set -euo pipefail
cd /root/sites/web-procenter/deploy

if [ "${1:-}" = "rollback" ]; then
  sed -i "s/^APP_IMAGE=.*/APP_IMAGE=web-procenter:v6-kardia-20261025/" .env
  docker compose up -d --no-deps app
  sleep 15
  docker inspect -f '{{.Name}} {{.Config.Image}} {{.State.Status}}' web-procenter-app-1
  exit 0
fi

echo "== 1) Backup do Postgres"
docker compose exec -T db pg_dump -U academia -d academia -Fc > "backups/$(date +%F-%H%M%S)-pre-fotos-video.dump"

echo "== 2) Migração 004 (aditiva/idempotente) — necessária para o código v7"
docker compose exec -T db psql -U academia -d academia -v ON_ERROR_STOP=1 < migrations/004-pagamento-das-salas.sql

echo "== 3) Site -> fotos-video"
sed -i "s/^APP_IMAGE=.*/APP_IMAGE=web-procenter:fotos-video-20261103/" .env
docker compose up -d --no-deps app
sleep 20

echo "== 4) Verificação"
docker inspect -f '{{.Name}} {{.Config.Image}} {{.State.Status}}' web-procenter-app-1
curl -s -o /dev/null -w 'academia.procenter.co.ao -> %{http_code}\n' https://academia.procenter.co.ao/
curl -s -o /dev/null -w '/api/rooms -> %{http_code}\n' https://academia.procenter.co.ao/api/rooms
