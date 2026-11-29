# Colombian_Coffee_365 recommendation corrections — 29 November 2026

## Scope and root causes

Fix the two defects established by the preceding saved-data Insights audit.
No GA4 refresh, data rewrite, schedule configuration change or calculation
change is part of this release. Reports remain outside the requested audit.

1. Weekly and 3-day pageviews/session and native session-conversion-rate
   finding branches could treat a zero-session denominator as a rate decline.
   Both periods must now have positive sessions before such a finding is
   eligible. Recorded zeros still count as available dates, and legitimate
   volume declines and zero rates with positive sessions remain eligible.
2. The Insights acquisition endpoint omitted provider-verified property and
   currency metadata except in debug mode. Its consumer correctly required
   those fields, so channel context was silently withheld. The normal Insights
   response now includes just those two metadata fields. Debug and other
   breakdown response behavior remain unchanged. The existing property,
   currency, dates and aggregate-reconciliation guards remain intact.

Restored source context explicitly states its 30-day dates; it does not claim
to explain a change measured over seven days.

## Exact paths and files

- `client/src/pages/ga4-metrics.tsx`: existing findings use the saved
  `ga4-daily` calendar and native exact-period metadata. Four ratio branches
  gain positive-session eligibility checks. Restored source text identifies
  its date range. Sorting and Total/High/Medium counters are unchanged and
  still derive from the final eligible finding objects.
- `server/routes-oauth.ts`: the campaign-access-guarded `GET
  /api/campaigns/:id/ga4-breakdown` preserves property/currency from the
  existing provider result for `insightsChannelAttribution=1`. No provider
  request, storage method, query filter, aggregation or refresh path changes.
- `server/ga4-insights-findings-evidence.test.ts`: executes the actual route
  handler and actual UI eligibility sections, including their contract join.
- `server/ga4-scheduled-report-pdf.ts`: two matching denominator guards in
  the report copy of the same recommendation rule, covering both periods.
  Broader CI exposed this shared-consumer mismatch. The existing
  `server/v1-batch7-report-artifacts.test.ts` now also checks empty current
  and prior periods, positive-session zero rates, and actual PDF text.
  No report schedule, delivery, numerical total or stored artifact is changed.
- `GA4/INSIGHTS.md`, `GA4/INSIGHTS_PRODUCTION_READINESS.md`, the preceding
  audit record and this record document the bounded result.

## Expected saved-data result

For property `425831989`, campaigns `coffee_bags` and `served_here`, EUR,
Europe/London, imported dates 20 November 2025–29 November 2026:

- Four high findings: missing spend connection; sessions, revenue and
  conversions each down 100% for 23–29 November versus 16–22 November.
  Current totals are 0 sessions, 0 conversions and EUR 0; prior totals are
  22 sessions, 1 conversion and EUR 40.50.
- The unsupported engagement-depth decline is absent.
- One low source-concentration finding: qr / packaging supplies 35 of 40
  sessions (rounded 88%) over 31 October–29 November. The other source has
  5 sessions. This comes from the existing read-only acquisition report;
  its aggregate totals reconcile to saved history. It is not a new persisted
  source snapshot or causal diagnosis.
- Counters: **5 total, 4 high, 0 medium**. The fifth finding is low severity.
- Data Summary remains 133 sessions, 1 conversion, 0.8% native session
  conversion rate. Revenue remains EUR 40.50. Spend-derived results remain
  unavailable without spend. Trends calculations are untouched.

## Validation and limits

Before correction, the new tests reproduced five failing cases. After
correction, 196 focused tests pass and TypeScript reports no errors.
Coverage includes both empty-denominator directions in both windows;
legitimate zero-rate declines; absent native rates; metadata round-trip;
wrong property/currency/date and missing metadata; denied access; provider
failure; and preserved debug/non-Insights responses. Existing Insights and
full-history Trends regression tests also pass.

Saved-response rendering passed all 313 Trends views with unchanged financial
and summary values, and exactly five eligible findings (4 high, 1 low). An
initial full CI run caught the report-rule mismatch described above; the
release is blocked until the corrected shared-consumer test and full CI pass.

Release gates additionally require saved-response browser replay, exact
revision CI, authenticated live card/count checks, unchanged saved-data
digests and schedule configuration/interval-anchor checks. At this source
commit those deployment gates are pending; completion evidence belongs to
the accompanying release artifacts. No full lifecycle or whole-tab
production-readiness claim is made. Source create/edit/delete, provider
write/reprocess and unrelated Reports behavior are not re-certified by this
localized read-path correction.
