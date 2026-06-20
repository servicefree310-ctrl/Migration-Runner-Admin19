# Zebvix Exchange

A full-stack crypto exchange platform with spot trading, futures, P2P, AI trading, earn/staking, KYC, and a full admin panel.

## Run & Operate

- `pnpm --filter @workspace/api-server run dev` — run the API server (port 8080)
- `pnpm run typecheck` — full typecheck across all packages
- `pnpm run build` — typecheck + build all packages
- `pnpm --filter @workspace/api-spec run codegen` — regenerate API hooks and Zod schemas from the OpenAPI spec
- `pnpm --filter @workspace/db run push` — push DB schema changes (dev only)
- `bash deploy/seed.sh` — seed coins, pairs, admin user, bots, AI plans, earn products, KYC levels (upsert-safe, re-runnable)
- `psql "$DATABASE_URL" -f deploy/seed-brand.sql` — seed brand/company settings
- Required env: `DATABASE_URL`, `SESSION_SECRET`

## Stack

- pnpm workspaces, Node.js 24, TypeScript 5.9
- API: Express 5 + pino logging + Redis (ioredis) for cache + WS fan-out
- DB: PostgreSQL + Drizzle ORM (30+ schema files in lib/db/src/schema/)
- Validation: Zod (`zod/v4`), `drizzle-zod`
- API codegen: Orval (from OpenAPI spec in lib/api-spec)
- Frontend: React 19, Vite 7, TailwindCSS 4, shadcn/ui, Wouter, TanStack Query
- Build: esbuild (CJS bundle for API server)
- Go futures matching engine: artifacts/go-service (port 23004, path /go-service/)

## Where things live

- `lib/db/src/schema/` — Drizzle ORM schema (source of truth for DB)
- `lib/api-spec/` — OpenAPI spec (source of truth for API contracts)
- `lib/api-client-react/` — generated TanStack Query hooks (from Orval codegen)
- `lib/api-zod/` — generated Zod schemas (from Orval codegen)
- `lib/integrations-anthropic-ai/` — Anthropic AI integration wrapper
- `artifacts/api-server/src/routes/` — all Express route handlers
- `artifacts/admin/src/` — CryptoX admin panel (React + Vite)
- `artifacts/user-portal/src/` — CryptoX user exchange portal (React + Vite)
- `artifacts/go-service/` — Go futures matching engine
- `scripts/src/` — seed scripts (admin, bots, AI plans, earn, KYC)
- `deploy/` — seed SQL, deployment configs

## Architecture decisions

- Contract-first: OpenAPI spec → Orval codegen → typed client hooks and Zod validators.
- Redis is used for caching (market data, settings), WS fan-out across instances, and leader election.
- Leader election via Redis lock ensures only one instance runs scheduled jobs (price feed, bots, earn engine, etc.).
- API server self-starts a local Redis process in development (no external Redis needed).
- Go futures engine runs as a separate service at /go-service/ for high-throughput order matching.

## Product

- **User Portal** (`/user/`): Spot trading, futures, P2P, AI auto-trading, earn/staking, copy trading, portfolio dashboard, KYC, deposits/withdrawals, referrals.
- **Admin Panel** (`/admin/`): Full exchange management — users, KYC review, markets, wallets, fees, bots, AI plans, content/SEO, system settings.
- **API** (`/api/`): REST + WebSocket API serving both portals. Includes price feeds, order books, trade matching, wallet management.

## Default Credentials (development seed)

- **Admin**: `admin@zebvix.com` / `Admin1234!`

## User preferences

_Populate as you build — explicit user instructions worth remembering across sessions._

## Gotchas

- Run `pnpm --filter @workspace/api-spec run codegen` after any OpenAPI spec change before typechecking frontends.
- Run `pnpm --filter @workspace/db run push` after any schema change in lib/db.
- Do not run `pnpm dev` at workspace root — use individual workflow restarts.
- Admin artifact ID: `artifacts/admin` (port 23744). User-portal artifact ID: `artifacts/user-portal` (port 23475). API server artifact ID: `3B4_FFSkEVBkAeYMFRJ2e` (port 8080).
- The seed script is upsert-safe — re-running won't duplicate data.
- Always use `req.log` in route handlers and the `logger` singleton elsewhere (never `console.log` in server code).

## Pointers

- See the `pnpm-workspace` skill for workspace structure, TypeScript setup, and package details
