# Insights loading and read recovery — 30 November 2026

## Scope and root causes

This fixes the five desktop failures reproduced against live revision
`e522ea24a844bbab145dc1818629c26dc026e998`. The visible path is Campaign Overview
→ Google Analytics → View Detailed Analytics → Insights. The campaign-entry
error boundary is shared by the GA4 tabs.

1. History was an independent publication query. Its error guards only handled
   an absent response; a failed reread with cached data had no warning.
2. A channel read error correctly excluded unverified channel findings, but no
   warning explained the reduced finding count.
3. A failed main daily read left no cutoff for the dependent financial query.
   The spend-input state treated that disabled query as loading indefinitely.
4. Financial reads enabled after publication verification could fail outside
   the awaited batch. Same-token verification only retried independent queries;
   the financial query had no focus, reconnect or interval error recovery.
5. Campaign reads did not distinguish HTTP errors from a missing campaign.

## Localized changes

- `client/src/pages/ga4-metrics.tsx`: disclose failed history/channel/daily/
  financial reads in Insights. Cached history is explicitly described as
  previously loaded data. Unavailable channel and financial findings are
  excluded, with that limitation disclosed beside the tab's content.
- A failed upstream daily read makes the disabled financial dependency
  unavailable instead of loading. Existing finding eligibility and severity
  rules continue to decide which verified checks are shown.
- Failed stored-history and financial-snapshot reads retry after one minute
  while the page is foregrounded. Successful/pending queries do not gain
  polling. Failed financial reads also retry on focus/reconnect. These are
  existing saved-data GETs, not provider-refresh or processing routes.
- Campaign errors have a distinct message and Try again action. Failed reads
  retry on focus/reconnect; HTTP 404 retains Campaign not found. Healthy
  campaign reads do not gain focus polling.
- Channel acquisition retains its existing read/focus behaviour; no new
  channel-provider polling is introduced.

No server, storage, source mapping, calculation, provider import, schedule,
publication writer, financial total or API contract is changed. No damaged
persisted records were identified; no data cleanup is needed.

## Validation at release preparation

The isolated browser uses the actual page and QueryClient, with saved responses
for Colombian_Coffee_365 and all network calls intercepted. Normal values are
133 sessions, one conversion, 0.8% session conversion rate, EUR40.50 native
revenue, five findings, four high and zero medium. No KPI, Benchmark or imported
financial source is configured in this fixture.

- All 47 desktop loading/error/recovery scenarios complete with no JavaScript
  failures or unexpected requests. Assertions specifically cover each defect.
- The successful response's summary, financial text, chart series, finding
  objects and counters exactly equal the pre-change baseline.
- History failures with/without cache, channel failures with/without cache,
  main daily failure, late financial failure and campaign failure recover.
  Campaign and financial failures no longer require page reload.
- Aborted/unauthorized/malformed/wrong-property history, missing dates and
  absent exact-period Users totals remain unavailable rather than fabricated.
- 431 focused tests pass, including installed QueryObserver timer tests proving
  recovery of the late-enabled financial query and stopping retries after
  success; financial snapshot scope/value rendering; auth scope; publication
  handoffs; source-failure protection; and full-history Trends browser checks.

The new regression file is `server/ga4-insights-read-recovery.test.ts`.
`server/ga4-browser-publication-refresh.test.ts` now tests that the added error
timers remain off for successful and pending reads. The global QueryClient and
all backend schedule definitions are unchanged.

## Release and certification boundary

Release checks compare saved campaign rows, financial/source records, report
schedules/history, application settings and interval anchors before/after.
Startup inspection must report no would-refresh campaigns or recoverable jobs
before deploying. Monitor revision references must match the released app while
preserving its historical Users replay fix and existing schedule.

This is evidence for the five read/recovery fixes, not a whole-Insights or
whole-platform production certificate. Actual production outages and provider
refreshes are not induced. Configured KPI/Benchmark and imported-source
lifecycles remain separate second-stage validation. Reports are separate.
Mobile is excluded by the user; desktop pixel/layout certification is not
claimed by the isolated response harness.
