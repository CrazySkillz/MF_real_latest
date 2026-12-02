# GA4 populated target publication and recovery — 2 December 2026

## Scope and cause
Campaign Overview → KPIs and Benchmarks for Colombian_Coffee_365. Target creation/edit/deletion used the source-input invalidation transaction: it cleared completed work identities and aligned snapshot receipts despite unchanged source data. The list queries checked only the array container, so null or malformed rows reached rendering. Retrying a failed KPI list did not recheck the failed publication synchronization; Benchmarks had no list Retry action.

## Changes
- `server/storage.ts`: target-definition writes preserve completed source publication identities and receipts. They still lock campaigns, advance publication versions (rejecting stale derived writes), invalidate unfinished ownership, and preserve the existing financial/source-change behavior. Target changes cannot manufacture missing receipts.
- `shared/ga4-kpi-consumer-state.ts` and `client/src/pages/ga4-metrics.tsx`: validate populated target rows, IDs, campaign/platform scope, finite numeric values and consumed scalar types before rendering. Valid payloads remain unchanged. Both list failures and cached failures offer Retry, which rereads saved list and publication status only.
- Existing corruption is a separate, backed-up metadata repair: seven exact aligned notes from pre-target snapshots and their seven completed financial publication work identities, verified against unchanged snapshot metrics and the current source scope. Pending/failed work, target records, GA4 data and financial values are excluded.

## Validation and propagation
317 targeted tests pass, including real local PostgreSQL create/edit/delete, edit-then-restore, active worker rejection, stale derived writer rejection, source-change invalidation, rollback, other-campaign isolation and publication safeguards. Record-level HTTP/JSON validation includes malformed arrays/rows, wrong ownership scope, invalid numerics, duplicate IDs and real zero/null optional values. TypeScript passes.

Fourteen isolated actual-page desktop cases pass: saved unverified state, verified scoring, slow loading, cold/cached failures and malformed responses for both tabs. Retry restores scoring immediately; no external requests are permitted. Current expected Revenue KPI is EUR40.50 / EUR70.00, 57.9%, Below Target (one below, other scored bands zero). Conversions Benchmark is 1 / 3, 33.3%, Behind (one behind, other scored bands zero). Calculation functions and source queries are unchanged.

Completed publication identities feed financial-history scope checks, refresh status and startup recovery. Preserving them for target-only edits prevents false unavailable states in downstream consumers. Genuine source mutations retain their existing invalidation path. Reports, notification delivery, and the next natural scheduled recomputation are not certified by these targeted tests. No provider request, schedule edit or target save is part of production validation. Release artifacts record exact revision, protected-data equality, startup dry-run, unchanged schedules, metadata repair and live UI results.
