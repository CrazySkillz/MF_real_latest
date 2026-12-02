# Executive Summary input validation and recovery

## Scope and cause

Campaign Diagnostics → Executive Summary (`/campaigns/:id/executive-summary`). Five isolated failures were reproduced against the live implementation: partial historical revenue was summed as a complete comparison; malformed responses reached number/target rendering; trajectory dates were not validated; same-day totals could render with an older trajectory; and request failures discarded usable results without in-page recovery. A temporary campaign request failure also appeared as “Campaign Not Found”.

## Localized correction

- `server/routes-oauth.ts`: only the Executive trajectory fallback changes. It reuses `storage.getGA4HistoricalFinancialTotals`, which checks complete, unique, real saved days, campaign/property/configuration identity, import dates, publication scope and reconciliation with saved Overview totals. The fallback is restricted to native GA4 revenue without active imported revenue sources and reconciles the current Executive revenue/date before comparing. No provider request, persistence, refresh, scheduler or calculation change is introduced. Existing compatible Executive snapshots retain precedence. The response adds campaign identity and current comparison basis without removing existing fields.
- `client/src/pages/executive-summary.tsx`: validate campaign identity, outcome metrics and financial inputs, target coverage/rows, warnings and exact trajectory dates/current basis before rendering. Keep one coherent verified view until all replacement reads finish successfully. Clear it on campaign scope or access changes. Temporary errors retain verified results with a notice and Retry; first-load errors provide Retry; confirmed campaign 404 remains distinct from transient failure.
- Existing Executive regression assertions now describe this recovery contract. New executable tests cover malformed values, missing/mismatched history, requested dates, legitimate zeros/unavailable states, signed revenue, connected financial inputs, the non-cumulative contract and desktop request ordering/recovery.

## Current saved-data evidence

Colombian_Coffee_365: imported 20 November 2025–2 December 2026, 378 recorded days; 133 sessions, 11 distinct users, 1 conversion, €40.50 revenue, 72.18% engagement and 0.75% native session conversion rate. Spend, ROI and ROAS remain unavailable; no KPIs or Benchmarks are configured. The existing read-only historical endpoint independently returns €40.50 through 25 November and reconciles against the current €40.50, supporting a stable 0.0% trajectory.

Evidence is recorded in `audit-temp/executive-fix-20261202`: exact release baseline/diff, regression and TypeScript logs, read-only capture, full protected-table hashes, scheduler restart preflight, and post-deployment checks. Live validation strips the existing snapshot-capture flag and blocks writes; it restores only the flag's pure engagement presentation from the saved authoritative totals. Isolated browser tests block external requests and inject failures locally.

## Release and verification boundary

The release changes only this page, its trajectory endpoint, focused tests and this note. Source totals, source configuration, aggregation helpers, schema and schedulers are unchanged. Deployment requires unchanged protected campaign/financial data and schedules, no active import, no recoverable refresh work, and a startup dry run showing no extra GA4 import. Monitor alignment updates only its expected live revision and source parity patch; test-app configuration and monitoring remain unchanged.

This verifies the five fixes and the current saved-data setup. It does not certify configured-target/source lifecycle changes, reports/email delivery, or every future provider response. Live provider refreshes, deliberate live outages, source mutations and report sends are outside this validation. An existing report-mail delivery error is unrelated and remains deferred with Reports.
