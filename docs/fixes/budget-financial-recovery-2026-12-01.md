# Budget & Financial Analysis: saved-response validation and recovery

## Scope and cause

The live Colombian_Coffee_365 audit found five failure/edge-case defects. Its healthy saved values were already correct: EUR 40.50 revenue, EUR 3,000 budget, 0.8% native GA4 session conversion rate, and unavailable spend-dependent figures. No financial source or budget dates are configured.

1. `Number(null)` and `Number("")` let malformed available metrics render as real zeros.
2. The page did not consistently validate campaign identity, cumulative dates, currency/source provenance, or headline-to-source reconciliation.
3. Campaign request failures rendered "Campaign not found" even for HTTP 503 or malformed responses.
4. Unused provider and legacy comparison requests could delay the current financial view despite ready saved totals.
5. Target Daily Spend required actual spend/elapsed days even though the planning target only requires budget and dates.

## Correction and exact path

`client/src/pages/financial-analysis.tsx` still reads campaign configuration and `/api/campaigns/:id/outcome-totals?dateRange=90days&persistedOnly=1`. The centralized route, storage reads, financial calculations, shared schema, provider refresh jobs and schedules are unchanged.

The existing `client/src/lib/financial-executive-actions.ts` now validates the response before the query caches it. Cumulative v3 responses require matching campaign, valid ordered dates/time zone, numeric available metrics, well-formed contributing sources, verified same-currency financial inputs with exact native/source date scopes, unique source IDs, and reconciliation within the existing half-cent tolerance. Zero and signed revenue remain valid. An explicitly identified earlier native GA4 cutoff remains supported. The existing mock/non-cumulative v2 contract retains its behavior, with campaign and numeric validation; it does not gain a fabricated cumulative date contract.

The page separates transient failures from 404, offers Retry, retains successful cached data with a warning on failed refetches, and avoids sharing outcome caches across currencies/time zones. Unused provider/legacy queries are disabled for the current renderer. Target Daily Spend is budget divided by inclusive budget-period days; actual burn/pacing still requires verified spend. No formula changed.

## Validation and release boundary

- Focused financial response, aggregate, formula and page regression tests; full TypeScript check.
- Isolated actual-page browser replay using captured saved responses: normal/reordered loads, unused-provider delay, initial/refetch failures and Retry, malformed values, wrong campaign, missing dates, mismatched source total, zero spend, refunds, budget dates without spend, future budget dates, and local form validation/save failure. External requests are blocked; the simulated PATCH never reaches production.
- Saved-only response compatibility checks for all four active campaigns, including Promo's existing contract.
- Release evidence in `audit-temp/budget-fix-20261201/`: exact allowlisted release diff, monitor patch replay, CI, startup/no-retry preflight, before/after persisted-data fingerprints and settings, authenticated live display and scheduler checks. The code release does not update existing campaign data.

These checks cover the five defects and current GA4-only configuration. They do not certify new financial-source create/edit/delete lifecycles, populated KPI/Benchmark configurations, all non-GA4 provider combinations, Reports/PDF/email, or a fresh provider comparison. Those remain separate validation work. No unrestricted production-readiness claim follows from this fix.
