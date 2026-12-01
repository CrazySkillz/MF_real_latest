# GA4 Reports repair — 1 December 2026

Scope: the seven confirmed Campaign Overview Reports defects, using Colombian_Coffee_365's saved publication. No GA4 refresh, campaign/source mutation, schedule change or email send is part of this repair. Campaign Diagnostics is outside scope.

## Root causes and corrections

| Issue | Traced path and localized correction |
| --- | --- |
| Scheduled Insights had 11/376 days and one/five findings | Scheduled PDF input query used the report lookback, then filtered by campaign creation. Insights now reads from the saved property import start and retains recorded zero dates. Its decline findings use the existing session conversion-rate and evidence-based recommendation helpers. Browser findings/calculations are unchanged. |
| Landing Pages PDFs omitted the purchase | Both PDF renderers sliced saved rows at 20. Both now render every saved row with the existing page-break handling. UI pagination remains 20 rows per page. |
| Comparison PDF missing current content | Both renderers now use the existing verified quantity selector and native campaign revenue rows. The source total is retained once; campaign detail does not increase totals. Unverified quantity data is withheld. Obsolete total/campaign-count cards were removed from the PDF to match the current page. |
| Zero bars and missing-history explanations | Browser Trends PDF imposed a positive minimum bar height and skipped empty series. Zero bars now have zero height; empty charts and incomplete rolling comparisons explain the missing dates, first complete window where known, and zero-day policy. Existing values/comparisons are unchanged. Title and chart remain on the same page. |
| Incorrect current-day note | Overview PDF now uses the existing reporting-mode notice; previous-completed-day mode retains its exclusion wording. |
| Malformed saved report rows crashed UI | The Reports list query validates row identity/scope/type and render-consumed field types. Bad responses use the existing recoverable error state. Valid and genuinely empty responses remain supported. |
| Report limits bypassed | GA4 POST fails closed when the limit read fails. GA4 POST/PATCH reuse the existing atomic limited-report storage methods with a campaign/platform-specific advisory transaction lock. Creation, enabling and reactivation count against 50 active / 10 scheduled-active limits; neutral edits, disabling and archiving remain possible. DeepDive keeps its existing default platform/lock. |

Implementation files: `client/src/pages/ga4-metrics.tsx`, `server/ga4-scheduled-report-pdf.ts`, `server/routes-oauth.ts`, `server/storage.ts`. No schema, import, aggregation, provider or scheduler implementation was changed.

## Validation evidence

Local evidence is stored under `audit-temp/reports-fixes-20261201/` (ignored, campaign-scoped audit artifacts). The baseline was checked against live commit `18d583820496829cafac440b857e1ef4a1a23628`, not inferred from the dirty checkout.

- Saved range: 2025-11-20 through 2026-11-30, 376 recorded dates. Expected unchanged values: 133 sessions, 11 distinct users, one conversion, 96 engaged sessions, 72.2% engagement rate, 0.8% session conversion rate, EUR 40.50 revenue.
- Actual browser and scheduled attachment renderers executed locally against captured saved data for Overview, KPIs, Benchmarks, Comparison, Insights and Custom reports. No scheduler, send route or live provider call was invoked.
- Scheduled Insights/Custom now use all 376 days and produce the same five finding titles/severities as the live replay, including the three 100% declines. No unsupported conversion-rate decline is invented.
- Both Overview/Custom PDFs include all 31 landing pages and the purchase on row 31. Both Comparison/Custom PDFs include one/zero units and coffee_bags EUR 40.50 / served_here EUR 0.00; total remains EUR 40.50.
- All 24 Trends mode/metric exports were reconciled against the live component: 180 displayed rows, no value/comparison mismatches. Missing-history and zero-bar pages were rendered and visually inspected alongside comparison and landing-page pages.
- Added executable regression tests cover malformed report responses/recovery, all landing pages, imported-history findings, verified/unverified quantity data, campaign-scoped limit enforcement and concurrent create/enable/reactivate requests. Concurrency tests exercise the actual storage methods with an isolated transaction harness, not production database writes.
- Existing PDF publication, financial precision, missing-spend, browser download/recovery, custom-report, timezone/cutoff and DeepDive limit tests are included in regression validation. Existing test fixtures were updated for the validated response contract and current comparison-card design.
- TypeScript validation and exact-release CI/build are release gates. Before/after database signatures and Render settings/interval anchors are release gates. Deployment also requires a read-only startup replay showing no extra GA4 refresh or pending import recovery.

## Boundaries still unverified

There are no saved Reports for this campaign. No real scheduled email or inbox delivery was exercised; successful local attachment generation is not delivery proof. No configured KPI/Benchmark or added financial-source lifecycle is certified by this empty-configuration campaign. Concurrency was simulated locally; production was not populated with 50 test reports. Previously downloaded files and historical sent snapshots are immutable and are not rewritten. Newly generated reports use the corrected implementation.
