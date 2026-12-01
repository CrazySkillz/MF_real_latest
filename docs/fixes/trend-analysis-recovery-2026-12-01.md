# Trend Analysis saved comparisons and recovery

Scope: Campaign Diagnostics → Trend Analysis, live Colombian_Coffee_365, using its saved 2025-11-20–2026-12-01 history. Reports remain deferred. This is a scoped correction, not certification of future connected-source configurations.

## Seven confirmed causes and corrections

1. Revenue previously read only exact materialized financial snapshots. Those snapshots did not exist for the selected cutoffs, although verified daily history did. Keep the existing persisted-only comparison request; when it lacks Revenue, read the existing `ga4-to-date?readOnly=1&financialHistory=1` endpoint. The fallback requires native-only GA4 revenue, matching campaign/property/currency/import start/cutoff and a history basis reconciled to current saved revenue. It does not derive through providers or substitute native revenue for imported revenue.
2. Both the comparison model and formatter rejected a zero baseline. Verified zero now supports absolute count/currency changes and percentage-point rate changes. Relative percentage change is not invented from zero. Missing/negative baselines remain withheld. Existing positive-baseline financial comparisons retain their presentation.
3. Missing Spend and dependent financial cards incorrectly claimed to wait for the scheduler. They now use the authoritative metric's unavailable reason.
4. The 90-day recommendation compared against only 91 fetched daily rows. It now verifies the prior window against the already-returned full `trendsData` history. Chart dates, current totals and anomaly warm-up are unchanged. Exact period-session requirements still prevent unsupported efficiency claims.
5. Malformed KPI rows and invalid dates could crash rendering; inconsistent current financial amounts could be displayed. Validate query responses before caching, reuse the existing financial input/scope/currency reconciliation validator, and reject invalid calendar dates. Failed validation retains previously valid cached data with a warning.
6. Campaign outages appeared as not-found and financial/KPI request failures were not surfaced. Distinguish 404 from request failure, retain cached content for transient background failures, surface partial/stale failures, and retry only existing saved-data reads. Confirmed access failures withhold the page.
7. Turning off the final visible chart metric restored every default series. Keep at least one selected metric, disable its deselection, and expose its pressed state accessibly.

## Traced paths and preserved boundaries

- `client/src/pages/trend-analysis.tsx` → existing campaign, KPI, GA4 connection, GA4 daily, outcome, trend aggregate, financial snapshot and saved historical revenue GET routes → existing storage readers.
- `server/routes-oauth.ts` financial-history branch → `server/storage.ts#getGA4HistoricalFinancialTotals`; verified saved data only. Existing snapshot request retains `persistedOnly=1`.
- Production changes are localized to the page and its existing cumulative helper. API/storage/schema/provider/scheduler code is unchanged.
- The helper is also used by Reports. Report callers still gate out zero baselines before calling it; their positive-baseline output is unchanged. No Reports generation or delivery was performed.

## Expected values at the audited cutoff

Current values for every selector: 133 Sessions, 11 distinct Users, 1 Conversion, 96 Engaged Sessions, €40.50 Revenue, 72.2% Engagement Rate and 0.8% native session conversion rate. Spend, ROAS, ROI and CPA remain unavailable without Spend.

| Selection | Historical cutoff | Sessions | Users | Conversions | Revenue |
| --- | --- | ---: | ---: | ---: | ---: |
| 7 days | 2026-11-24 | 133 | 11 | 1 | €40.50 |
| 14 days | 2026-11-17 | 122 | 10 | 0 | €0.00 |
| 30 days | 2026-11-01 | 93 | 5 | 0 | €0.00 |
| 90 days | 2026-09-02 | 24 | 4 | 0 | €0.00 |

## Validation evidence and limits

- Focused regression tests cover saved-history scope/currency/basis rejection, zero/missing/negative baselines, real calendar dates, aggregate validation, financial inputs, refunds, charts and anomaly behavior.
- Isolated desktop replay uses the real page with saved API responses: all four selectors, loading orders, initial/background errors, malformed responses, Retry recovery, confirmed missing/forbidden campaign, chart selection and tooltips. No remote provider calls are possible in this replay.
- Reconcile all 377 saved daily rows and each chart point against the read-only database capture; preserve cumulative distinct Users and native session conversion rate separately from daily conversion frequency.
- Validate current financial and trend API responses for Promo and all three active Coffee campaigns.
- Release evidence belongs in `audit-temp/trend-fix-20261201/`: source baselines, tests, replay, reconciliation, exact release/monitor revisions, before/after hashes, startup preflight and scheduler health. Deployment completion must be verified there; tests alone are not proof of deployment or production-state preservation.
- Future added financial sources, KPI lifecycle changes and Report parity/delivery are outside this fix and are not newly certified. Existing snapshot comparisons remain in use for imported-source configurations.
