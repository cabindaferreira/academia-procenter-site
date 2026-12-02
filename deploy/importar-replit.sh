#!/bin/sh
# Importa os dados do Replit para o Postgres desta VPS e copia as imagens públicas.
#
# 1) No Shell do Replit:
#      pg_dump "$DATABASE_URL" --data-only --no-owner --no-privileges -Fc -f academia.dump
#    e descarregar o academia.dump para esta pasta (deploy/).
# 2) Aqui:  ./importar-replit.sh academia.dump
set -eu
cd "$(dirname "$0")"
DUMP="${1:?uso: $0 academia.dump}"
REPLIT="${REPLIT_URL:-https://education-tema-independente.replit.app}"
DC="docker compose"

TABLES="room_reservations room_booking_settings app_users course_enrollment_actions course_enrollments academy_courses academy_media room_availability_blocks newsletter_signups"

echo "== a limpar tabelas"
$DC exec -T db psql -v ON_ERROR_STOP=1 -U academia -d academia \
  -c "TRUNCATE $(echo $TABLES | sed 's/ /, /g') CASCADE;"

echo "== a restaurar dados"
$DC exec -T db pg_restore --data-only --no-owner --disable-triggers -U academia -d academia < "$DUMP"

echo "== a copiar imagens públicas do Replit"
$DC exec -T db psql -At -U academia -d academia \
  -c "SELECT object_path, content_type, created_by FROM academy_media WHERE archived_at IS NULL" |
while IFS='|' read -r path ctype owner; do
  id="${path##*/}"
  if $DC exec -T app sh -c "test -f /data/media/$id"; then echo "  já existe $id"; continue; fi
  echo "  $id"
  curl -fsS "$REPLIT/api/storage$path" |
    $DC exec -T app node -e '
      const fs = require("fs");
      const [id, ctype, owner] = process.argv.slice(1);
      const buf = fs.readFileSync(0);
      fs.writeFileSync(`/data/media/${id}`, buf);
      fs.writeFileSync(`/data/media/${id}.json`, JSON.stringify({
        size: buf.length, contentType: ctype,
        metadata: { academyAcl: JSON.stringify({ visibility: "public", owner }) },
      }));' "$id" "$ctype" "$owner" || echo "  FALHOU $id"
done
echo "== concluído"
