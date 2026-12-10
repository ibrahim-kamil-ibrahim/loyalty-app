# Backend — Loyalty Coin Platform API

NestJS 12 + Prisma 7 + PostgreSQL. See the repo root [README](../README.md) for
setup and [CLAUDE.md](../CLAUDE.md) for rules (ledger, tenancy, redemption).

```bash
npm install
npm run prisma:generate      # after schema changes
npm run start:dev            # http://localhost:3001
```

- Swagger UI: <http://localhost:3001/docs>
- Health: <http://localhost:3001/api/v1/health>
- Environment: copy `.env.example` to `.env` (`DATABASE_URL`, `PORT`, `CORS_ORIGINS`).

Scripts: `start:dev`, `build`, `test`, `test:e2e`, `lint`, `prisma:generate`,
`prisma:validate`, `prisma:migrate`, `prisma:studio`.

Layout:

```
src/
  main.ts            bootstrap: /api/v1 prefix, validation pipe, CORS, Swagger
  app.module.ts      root module (config, prisma, health)
  health/            liveness + database ping endpoint
  prisma/            global PrismaService (pg driver adapter)
  generated/prisma   generated client — git-ignored
prisma/schema.prisma data model with invariants in comments
```

> `package.json` pins two transitive **dev** dependencies (`minimatch`,
> `effect`) because upstream (`@nestjs/cli`, `@prisma/config`) publishes them
> with known advisories. Drop the `overrides` block once those packages bump.
> Runtime dependencies are unaffected; `npm audit` reports 0 vulnerabilities.

Domain modules (`auth`, `businesses`, `ledger`, `redemptions`, ...) are added as
the features land — see the roadmap in CLAUDE.md.
