# academia.procenter.co.ao (antigo web.procenter.co.ao) — operação

Contentores: `docker compose` nesta pasta (projecto `web-procenter`: `db` Postgres 16 + `app`).
A imagem em uso está em `APP_IMAGE` no `.env` (segredos; não versionado).

## Implantar uma versão nova
    cd /root/sites/web-procenter
    docker build -t web-procenter:<tag> .
    docker compose -f deploy/docker-compose.yml exec -T db pg_dump -U academia -d academia -Fc > deploy/backups/<data>.dump
    # aplicar migrações novas em deploy/migrations/ (são idempotentes)
    sed -i 's/^APP_IMAGE=.*/APP_IMAGE=web-procenter:<tag>/' deploy/.env
    cd deploy && docker compose up -d --no-deps app

Voltar atrás: repor o `APP_IMAGE` anterior e `docker compose up -d --no-deps app`.

## Contas
- Login próprio (sem Clerk). Utilizadores em `academy_users`, sessões em `academy_sessions` (cookie HttpOnly, 30 dias).
- Proprietário: `ACADEMY_OWNER_EMAIL`. Criar/recuperar a conta do proprietário:
      docker compose exec -T app node dist/cli.mjs create-owner <email> <nome> <apelido>
- Redefinir a palavra-passe de qualquer conta (imprime a nova):
      docker compose exec -T app node dist/cli.mjs reset-password <email>
- No painel (`/equipa/utilizadores`): criar contas, papéis (administrador, equipa de cursos, equipa de salas), desactivar, redefinir palavra-passe.

## Imagens
Ficheiros no volume `web-procenter_media` (`/data/media`). Faça backup deste volume junto com a base de dados.

## Pendentes
- `RESEND_API_KEY` (e-mails: pedido de inscrição, newsletter, confirmação de pagamento).
- `PROXYPAY_API_KEY` (pagamentos de inscrição em cursos).

## Domínio antigo

web.procenter.co.ao responde 301 para academia.procenter.co.ao (middleware Traefik `webprocenter-para-academia`, mantém caminho e query). O router `webprocenter` continua só para renovar o certificado do domínio antigo.
