---
name: Trading gaps, seed files, copy trading admin
description: Fixes applied to orders/futures trading gaps, new seed scripts added, copy trading admin panel rebuilt with advanced tabs.
---

## Trading Fixes

**DELETE /orders/:id** — added RESTful cancel (was only POST /orders/:id/cancel before). Delegates to existing `cancelSpotOrderById`.

**DELETE /orders** — bulk cancel all open orders for a user. Query: `?symbol=BTCUSDT` or `?pairId=N` optional.
- **Why:** Uses `or(eq(status,'open'), eq(status,'partial'), eq(status,'pending_trigger'))` — do NOT use raw sql template `IN (...)` for status checks; it was silently returning all orders.

**`/v1/futures` alias** — added to `USER_V1_PREFIXES` in `v1-user-aliases.ts`. This makes ALL futures endpoints accessible via `/v1/futures/*` for mobile.

**`/futures/positions` alias** — added (plural) → delegates to `/futures/position` (singular) handler.

**Self-trade prevention fix** — `futures-matching-engine.ts` line ~262: changed `removeFromBook()` to `break`. The old code deleted the maker's resting order on self-trade — wrong. Now it breaks matching at that level, leaving the maker's order intact.

## Seed Scripts Added

- `scripts/src/seed-copy-trading.ts` — seeds 5 trader profiles using `@aitrader.bot` users (must run seed:ai-accounts first)
- `scripts/src/seed-fee-config.ts` — seeds fee_config row + VIP tiers in exchange_settings + futures fees
- `scripts/src/seed-funding-rates.ts` — seeds 25 funding rate entries per futures pair (needs pairs seeded first)
- `scripts/package.json` — new scripts: `seed:copy-trading`, `seed:fees`, `seed:funding-rates`; `seed:all` now includes fees + copy-trading
- `deploy/seed.sh` — added steps 7/8/9 for fees, copy-trading, funding-rates

**Why:** `seed:copy-trading` uses `@aitrader.bot` email suffix, not `@zebvix.internal`. Always run `seed:ai-accounts` before `seed:copy-trading`.

## Copy Trading Admin

**New API endpoints** in `copy-trading.ts`:
- `GET /admin/copy/traders` — now has sort/pagination/search params
- `GET /admin/copy/traders/:id` — trader detail + followerStats aggregate
- `GET /admin/copy/traders/:id/followers` — detailed followers list
- `PATCH /admin/copy/traders/:id` — extended: fee cap, riskScore, bio, tags editable
- `DELETE /admin/copy/traders/:id` — permanently delete (stops active relations first)
- `GET /admin/copy/relations` — all relations with status/traderId filters
- `POST /admin/copy/relations/:id/force-stop` — admin force stop
- `GET /admin/copy/stats` — enriched with verifiedTraders, topPerformers, pnl stats

**Admin UI** — `copy-trading-admin.tsx` rebuilt (746 lines) with 4 tabs: Overview | Traders | Relations | Settings.
