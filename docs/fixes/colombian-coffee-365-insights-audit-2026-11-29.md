# Colombian_Coffee_365 live Insights audit — 29 November 2026

## Scope and result

Read-only review of the current live Insights tab for campaign
`07abbb14-fbf0-4e18-bc84-873d40dce7ab`, GA4 property `425831989`, selected
campaigns `coffee_bags` and `served_here`, EUR, Europe/London. Reports remain
excluded. Deployed revision: `adc25856f0d0e5b9f6c088f68b599a1dbf38d2d9`.

**Not fully validated: two recommendation defects remain.** Current headline
values, financial availability, and Trends match the saved inputs. No runtime
fix or deployment was made. This is current-campaign read-path evidence, not
whole-subsystem production certification.

## Dates and displayed value inventory

The saved imported window is **20 November 2025–29 November 2026**, containing
375 consecutive recorded dates. Campaign creation on 20 November 2026 does not
truncate this history. The live GA4 reporting mode is
`initial_import_to_latest_available_day`: the enabled current-day policy includes
29 November's available publication. It must not be described as a completed
calendar day. Older completed-only readiness statements are historical.

| Subsection | Observed and independently checked result |
| --- | --- |
| Property imported dates | 20 Nov 2025–29 Nov 2026; correct property and two selected campaign filters |
| Executive Financials | Revenue €40.50; Spend, Profit, ROAS and ROI unavailable because no spend source is configured; no fabricated zero spend or profitability |
| Data Summary | 133 Sessions, 1 Conversion, 0.8% conversion rate; rate comes from saved native GA4 session conversion rate, not an assumed conversion-event/session formula |
| Trends | Daily, 7d, 30d and Monthly; Sessions, Users, Conversions, Revenue, Page Views and Engagement Rate; all 13 navigable months checked |
| Counters | Rendered 5 total, 4 high, 1 medium correctly count the current finding objects; one counted finding is invalid, below |
| What to investigate next | Spend configuration finding plus three valid volume declines and one invalid engagement-depth decline |

Latest comparison: **23–29 November** versus **16–22 November**. Saved current
window: 0 sessions, 0 conversions, €0 revenue and 0 pageviews. Prior window:
22 sessions, 1 conversion, €40.50 revenue and 81 pageviews. Thus each volume
decline of 100% is numerically correct. Recommendations correctly identify
recorded inactivity and distinguish conversion counts from conversion efficiency.
All required dates are recorded, so no insufficient-history finding is appropriate.

## Defect 1 — ratio findings treat an empty denominator as a decline

`client/src/pages/ga4-metrics.tsx:5972` substitutes zero for pageviews/session
when current sessions are zero, then compares it with the positive prior ratio.
This produces the live medium finding **“Engagement depth decreased 100.0%
week-over-week”**, with `0.00` versus `3.68`. Current `0 / 0` is undefined;
there is no evidence for an engagement-depth decline or its landing-page advice.

The same missing session-denominator guard is reproduced in the 3-day depth
branch and both native session-conversion-rate decline branches. The latter
three are isolated branch reproductions, not additional findings shown on this
campaign today. The volume recommendation helper already correctly handles
zero sessions; the independent ratio-finding branches do not.

Required localized correction: withhold ratio-decline findings unless both
periods have positive sessions, preserving recorded zero dates and valid volume
declines. Removing only the currently invalid finding would leave **4 total,
4 high, 0 medium**. This is not a final counter promise after all fixes: restoring
eligible channel context below can add a low-severity item.

## Defect 2 — normal channel response cannot satisfy its consumer contract

The Insights request from `client/src/pages/ga4-metrics.tsx:2233` calls
`ga4-breakdown` with `insightsChannelAttribution=1`. The route at
`server/routes-oauth.ts:13628` obtains provider-validated property/currency
metadata, but its normal response includes `result.meta` only when `debug=1`.
The UI at `client/src/pages/ga4-metrics.tsx:5326` requires
`meta.propertyId` and `meta.currencyCode` for its reconciliation gate.

The captured live response has no `meta`. Its **31 October–29 November** totals
nevertheless reconcile to the saved 30-day daily history: 40 sessions,
1 conversion and €40.50. The dated source/medium rows contain:

| Source / medium | Sessions | Conversions | Revenue |
| --- | ---: | ---: | ---: |
| qr / packaging | 35 | 1 | €40.50 |
| chatgpt.com / packaging | 5 | 0 | €0 |

An isolated replay of the actual UI gate fails with that normal response and
passes when the required verified metadata is supplied as a local fixture.
Consequently source context and the eligible >70% concentration finding are
silently suppressed. This is fail-closed suppression, not proof of no channel
signal. Do not remove the scope/currency guard to fix it.

Required correction: preserve the verified contract fields on the normal
Insights response. Any restored 30-day source context attached to a 7-day
finding must explicitly identify its 30-day window; it cannot establish the
cause of the weekly change. Source-specific totals above are from the page's
read-only acquisition response, with aggregate saved-history reconciliation;
they are not a newly persisted source snapshot.

## End-to-end read paths and validation

- UI queries retain campaign/property scope. `ga4-daily` reads saved daily
  history through `storage.getGA4DailyMetrics`, ordered by date without a history
  limit; the annual payload is independent of the recent 60-day request slice.
  Overview totals and exact-period distinct users come from the saved
  synchronized Overview publication. Financial cards consume the authorized
  financial daily snapshot and withhold metrics with unavailable inputs.
- `shared/ga4-insights.ts` supplies date completeness, adjacent rolling periods,
  monthly partial-period gates, weighted engagement rates and exact-period
  distinct users. The independent parity oracle recomputed numeric results from
  saved rows and native exact-period metadata rather than using these producer
  rollup helpers.
- Live browser covered **313 views**, **7,109 chart points** and **5,902 table
  cells**, with zero numerical parity failures. Checked recorded zeros, missing
  baseline handling, first partial month, incomplete initial rolling periods,
  monthly comparability, all metrics and month navigation. Native distinct-user
  windows were used rather than sums of daily Users.
- Findings and Data Summary stayed stable while navigating historical Trends.
  No browser JavaScript errors or application mutation requests occurred.
  Desktop and 390px screenshots were retained. A whole-document mobile overflow
  flag was observed, but not localized to Insights; this is not a responsive
  certification or a confirmed Insights defect.
- **180 existing focused tests passed**, zero failures or pending tests. These
  include isolated rendering, route and negative-case coverage; they did not
  cover the two newly reproduced contract/ratio failures. Four ratio branches
  and the channel contract were separately reproduced without production writes.
- All **144 recursively referenced runtime files** in the audit revision check
  matched the exact deployed Git blobs; runtime health retained the same commit.

## Side effects and evidence boundaries

Database reads asserted `transaction_read_only=on` and used the existing
read-only transaction helper. Before/after hashes match for this campaign's
configuration, selected connection configuration, 375 daily rows, Overview
publication, revenue/spend sources and records, KPIs, Benchmarks and metric
snapshots. Live/test/monitor service settings, interval anchors and configured
schedules are unchanged. The first settings comparison differed only because
optional `undefined` keys disappear in saved JSON; normalized comparison passed.

The browser allowed only reviewed GET endpoints, blocked mutations, and used
`readOnly=1`. The acquisition endpoint still performs a live **read-only GA4
report query**; that flag disables token refresh/writes, not provider reads.
No campaign import/refresh job was invoked and no saved GA4 data changed.
An isolated audit login session was revoked afterward.

Not exercised in production: configured KPI/Benchmark findings (this campaign
has none); source add/edit/delete or persisted damaged-data cleanup; provider
refresh/write/failure lifecycle; a natural scheduler cycle; populated imported
financial-source behavior; Reports/export/email; full mobile accessibility.
These paths must not inherit certification from this campaign's read parity.

Evidence folder: `audit-temp/insights-audit-20261129/`. Main artifacts:
`saved-before.json`, `saved-after.json`, `unchanged.json`, `capture.json`,
`parity.json`, `tests.json`, `defect-probes.json`, `channel-probe.json`,
`revision.json`, and desktop/mobile screenshots. Contains campaign data; do not
publish the raw capture as public documentation.
