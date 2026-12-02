# Site da Academia Procenter

![Academia Procenter](docs/captura.png)

Site público e painel de gestão da Academia Procenter: formação profissional em tecnologia, design, negócios e música, e aluguer de salas em Luanda.

## O que faz

- **Cursos e eventos** com inscrição e pagamento por referência
- **Salas** com galeria de fotos, disponibilidade em tempo real e reserva com sinal de 50%, ligadas à agenda do ProCRM
- **Painel administrativo** com login próprio: banners, cursos, salas, eventos e inscrições
- Emails transaccionais e webhooks configuráveis

## Tecnologia

React + Vite (site) · Node.js (API) · PostgreSQL · pnpm workspaces · Docker

## Arrancar

```bash
pnpm install
pnpm --filter @workspace/education-theme dev
```

Implantação com Docker em `deploy/`.
