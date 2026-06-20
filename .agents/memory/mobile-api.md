---
name: Mobile API tables and routes
description: Mobile-specific DB schema tables and route files added to Zebvix API server for iOS/Android app support.
---

## DB Tables (lib/db/src/schema/mobile.ts)
- `user_profiles` — extended profile (displayName, bio, language, timezone, country, avatarUrl)
- `user_preferences` — app UI preferences (theme, currency, chartType, notifSettings JSON, biometricEnabled, etc.)
- `device_sessions` — registered mobile/web devices + push tokens + biometricKeyHash + pinHash + lastSeenAt
- `app_versions` — per-platform version entries for force-update checks (android/ios/web)
- `user_onboarding` — step tracking: completedSteps JSON array, currentStep, completedAt

## Route Files (artifacts/api-server/src/routes/)
- `app-config.ts` → GET /app/version (public), GET /app/config; POST/PATCH/DELETE /admin/app-versions
- `user-profile.ts` → GET/PATCH /profile, PATCH /profile/avatar (requireAuth)
- `user-preferences.ts` → GET/PATCH /preferences (requireAuth)
- `devices.ts` → GET/POST/PATCH/DELETE /devices; GET/POST/DELETE /auth/biometric; POST/DELETE /auth/pin
- `onboarding.ts` → GET/PATCH/POST /onboarding (requireAuth)
- `mobile-home.ts` → GET /mobile/home, /mobile/market-overview (public), /mobile/quick-balance

## Key pitfall
- Use `bcryptjs` (already installed) — not `bcrypt`. Same API. The project auth lib uses `bcryptjs`.
- Coins table uses `marketCapRank` (not `cmcRank`).

## v1 Aliases (v1-user-aliases.ts)
Added: /v1/app, /v1/profile, /v1/preferences, /v1/devices, /v1/onboarding, /v1/mobile

## Postman Collection
`artifacts/api-server/docs/zebvix-api-postman.json` — 524 requests, includes "📱 Mobile App" folder with 28 requests.
