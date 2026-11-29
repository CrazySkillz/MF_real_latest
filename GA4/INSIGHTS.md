# GA4 Insights

## Purpose

This file is the short functional overview for the GA4 `Insights` tab.

29 November 2026 recommendation correction: ratio-decline findings require
positive sessions in both compared periods, including the 3-day fallback.
Recorded zero-activity dates still count toward complete history and valid
volume changes. Normal Insights acquisition responses retain the verified
property and currency needed by the existing reconciliation guard. Source
context states its own 30-day date range when attached to weekly findings.
See [the bounded fix record](../docs/fixes/insights-findings-fixes-2026-11-29.md);
this correction does not certify the whole Insights subsystem.

Use `GA4/INSIGHTS_PRODUCTION_READINESS.md` for the tab-level production-readiness record and `GA4/INSIGHTS_FINDINGS_CERTIFICATION_2026-09-18.md` for the separate, exact-revision findings and tracker-card certificate.

<!-- ga4-insights-current-status -->
<!-- ga4-insights-certification-status: UNVERIFIED -->

Current controlling answer:

GA4 Insights is **UNVERIFIED for the current implementation** pending exact-revision deployed recertification. Current deployed runtime `4bada059c6610293a3475932bd6fafa1e35bf57d` contains the direction-aware saved-target title correction. The latest bounded live parity pass was on exact deployed revision `31ca1b08293dac4e49058e5b57dfdb492ba108b4` on `2026-09-29`: Campaign3 matched its page-consumed APIs through the latest completed reporting day (`2026-09-28`) across Executive Financials, imported-history Data Summary, all four Trends modes, tracker cards, and six visible findings. That run also proved tenant isolation failed closed and campaign persistence remained unchanged. The current title-only revision has not received a new exact-revision live pass, and a natural scheduler cycle, provider write/failure behavior, and a reusable current-revision validation harness remain outstanding. Historical Insights certificates remain valid only for their recorded revisions and behavior. Reports-owned behavior remains covered separately.

<!-- /ga4-insights-current-status -->

The findings-only certificate below records the separate deployed `6673a976f98d853b9eb37ddc99a2afc195f302d9` historical boundary.

## Document Ownership

The Insights documentation has separate scopes:

- `GA4/INSIGHTS.md`
  Functional overview of the current GA4 Insights tab.
- `GA4/INSIGHTS_PRODUCTION_READINESS.md`
  Canonical source of truth for production readiness, root-cause history, validation evidence, and the reusable template for later Meta, LinkedIn, Instagram, Google Ads, and other platform releases. The enabled GA4 Google Ads Spend shape has bounded live read-parity evidence, while its provider refresh/write behavior remains outside the current whole-tab certification.
- `GA4/INSIGHTS_FINDINGS_CERTIFICATION_2026-09-18.md`
  Subsection-only evidence for the on-screen findings and Total/High/Medium cards on deployed revision `6673a976f98d853b9eb37ddc99a2afc195f302d9`.

The subsection certificate does not recertify the other Insights sections or Reports.

## Current Tab Structure

The current tab contains:

- `Executive financials`
- `Trends`
- `Data Summary`
- executive summary tracker cards
- `What to investigate next`

Important meaning:

- this tab is the GA4 campaign's executive interpretation layer
- it combines financial health, daily-history trends, operational summary, and prioritized investigation guidance
- it is not only a charting surface and not only an anomaly detector

## Scope Contract

GA4 Insights must remain scoped to:

- the selected campaign
- the selected client
- the connected GA4 property
- the saved GA4 campaign/source selection for that campaign
- the campaign reporting timezone when deciding completed daily history

Insights must not silently broaden to unrelated GA4 properties, campaigns, clients, or unselected source data.

Current-release source boundary:

- Insights has no add-source chooser; the `Total Revenue` and `Total Spend` `+` controls belong to Overview and are not changed or certified by the Insights audit
- Spend admits active campaign-owned GA4-context CSV and Google Sheets sources plus any `ad_platforms` source only when its saved mapping identifies `google_ads`; all admitted sources must satisfy the campaign-currency guard
- the enabled Google Ads source was included in bounded live UI/API parity on deployed `31ca1b08293dac4e49058e5b57dfdb492ba108b4`, but its provider refresh/write and natural scheduler behavior remain uncertified for the current whole-tab boundary
- LinkedIn, Meta/Facebook, and Instagram connectors and analytics are not enabled as Insights inputs for this release
- explicit LinkedIn, Meta, or Instagram platform-context records must not contribute to GA4 Insights financial totals
- Insights may consume only financial totals already produced by documented campaign-owned source paths; it must not mutate Overview source selection, source lifecycle, calculations, availability gates, or rendering
- for native GA4 revenue, the shared Overview/Insights to-date request supplies the campaign currency to the Data API and verifies the returned response `currencyCode` and `timeZone`; both tabs therefore use the same native monetary value

## Section Summary

### Executive Financials

Shows:

- `Spend`
- `Revenue`
- `Profit`
- `ROAS`
- `ROI`

Current meaning:

- the five cards use the same saved financial update as Overview; its Spend comes from campaign-owned GA4-context sources and its Revenue combines verified GA4 native revenue with imported sources when present
- Profit, ROAS and ROI derive from that saved Revenue and Spend together; unavailable inputs remain unavailable and zero Spend leaves ratios undefined
- the existing financial scope/freshness checks retain earlier saved amounts with a warning and withhold incompatible inputs; independent live totals do not replace them
- the shared `Sources used` footer matches saved Revenue contributor IDs to source names and includes native Revenue only when its saved marker is present
- Spend source names come only from the same saved financial publication, using Overview's campaign/currency scope and amount-reconciliation checks. Missing or inconsistent saved details remain explicitly unavailable; newer source lists do not substitute for saved contributors. Missing Revenue names are also explicitly unavailable.
- this section does not show the Trends date-range controls; the bounded 2026-10-17 correction is covered by local render tests, with deployment and whole-tab recertification still unverified (see the Task 2 entry in `docs/GA4_PROCESSING_AND_ALIGNMENT_BACKLOG.md`)

### Trends

The current Trends-only implementation and exact-runtime evidence are in
`GA4/INSIGHTS_TRENDS_CERTIFICATION_2026-09-17.md`. Earlier whole-Insights
readiness records describe their own revision-specific Trends behavior.

Shows completed daily-history views:

- `Daily`
- `7d`
- `30d`
- `Monthly`

Current meaning:

- Trends uses the full persisted GA4 daily history from the selected connection's initial import date through its published history cutoff, scoped to the campaign/property/filter. Campaign creation no longer truncates this Trends-only display.
- Insights requests an isolated 60-calendar-day stored-history window so two exact 30-day windows can be evaluated without changing Overview or KPI windows; sparse or unrequested dates remain unavailable
- Trends requests `includeTrendsHistory=1`. The response adds `trendsData` using the existing scoped initial-import read. Recent `data`, freshness, Overview, financials and findings retain their existing boundaries. No additional provider request or campaign write occurs during navigation.
- all normal browser daily-history requests are read-only; Insights Trends renders scheduler-produced stored facts and does not run a live GA4 coverage request when the page loads
- today's intraday data is excluded until it becomes a completed reporting day
- `Latest imported day` remains visible and is the latest persisted row eligible for Trends within the imported history; the scheduler-derived completed-history boundary limits the series but is not shown as `Chart through`
- `7d` and `30d` show rolling totals for non-rate metrics and weighted averages for rates
- Engagement Rate uses saved engaged-session and session counts when present, recovering precision from previously rounded daily rates without rewriting history. Missing counts retain the saved-rate fallback. Daily comparisons and all rate chart modes retain calculation precision until final display formatting; weighted rolling/monthly formulas and other metrics are unchanged.
- Native daily Revenue retains GA4's fractional amounts through primary and fallback imports, storage, and Trends aggregation. Currency formatting rounds only the displayed result. The precision migration preserves existing values; it cannot reconstruct fractions previously discarded. Historical repairs must use exact provider evidence for the same campaign/property/filter/currency and dates, with other metrics and publication payloads preserved. The scheduler's legacy reconciliation allowance remains until older rounded history has been reimported.
- a date without a stored row remains unavailable and cannot complete a comparison window; an explicit persisted zero remains a valid observed value
- the daily scheduler also persists explicit zero rows for completed no-activity dates after it verifies the provider response; an incomplete or failed provider response preserves the last-good stored window instead of writing false zeros
- explicit zero engaged sessions remain zero; only a genuinely absent legacy value is derived from that row's sessions and engagement rate
- the metric selector uses a native select; Users is available in Daily, 7d, 30d and Monthly. Multi-day Users comes from GA4 `totalUsers` for each exact inclusive period, using the same property and campaign filter as the saved Overview publication. It is never a sum of daily Users. The scheduler saves every complete seven-day and 30-day window from the initial import date, plus calendar-month totals (clipped to the import start and publication cutoff), batched into at most four named ranges per GA4 request. Chart, adjacent-window comparison and Insights PDF use these saved totals. Missing, duplicate, incomplete or invalid totals remain unavailable; recorded zero totals remain zero. Calendar-month comparisons require two adjacent complete months and both native totals. Existing publications require a successful normal refresh before the new totals appear; read-only views never fetch or manufacture them.

Non-monthly browser X-axis labels use short month/day text such as `Nov-01`; Monthly keeps month/year labels. One short selected-mode caption appears directly beneath the date range, above the chart: `Daily day-by-day values`, `7d rolling totals`, `30d rolling totals`, or `Monthly compares calendar months`. The range has no trailing period or redundant comparison-date sentence. Mode buttons retain equal border thickness and animate colors/shadow only, with reduced-motion support; chart values, tooltips and comparison calculations are unchanged.

Navigation uses only Previous month and Next month. The displayed date range identifies the selected month; historical months end at month-end, and the latest month ends at the published history cutoff. Returning to the latest month resumes the latest comparisons. Daily/7d/30d show at most one calendar month of point end dates. Monthly shows up to 12 months ending in the selected month. The table follows the selected month's end date; rolling comparisons use the adjacent preceding window, including days outside the visible month. The downloaded Insights PDF follows the same selection. Missing days and missing native seven-day Users totals remain unavailable. Existing saved/scheduled reports and findings are not redefined by this presentation change.

History gates:

- When the selected period contains no usable chart points, an explanation replaces the empty plot inside the chart area. Rolling charts explain the consecutive-day requirement and, when known, the first complete period after the selection. Missing native seven-day Users totals have a separate message. Recorded zero values remain chart data, including an all-zero series; calculations and comparison tables are unchanged.
- Unavailable 7-day/30-day browser comparisons name both inclusive periods, the selected comparison end date, the imported-history start and the published data cutoff. Missing usable daily dates are grouped into exact consecutive ranges, including internal gaps; complete periods are marked complete. Missing native seven-day Users totals are identified by their exact window instead of being described as missing daily dates. This explanation also applies when no complete rolling window exists anywhere. It does not change any total, percentage, eligibility gate or PDF calculation.
- `Daily`: at least 1 eligible recorded completed date; the chart shows the selected calendar month through the selected date, leaves gaps for missing rows, and shows a delta against the prior calendar day when present; its coverage note says `Missing stored dates are unavailable; recorded zero values remain 0.` The table shows 14 recent rows initially and up to 31 with `Show all`
- `7d`: each complete rolling window requires 7 consecutive recorded calendar days, including explicit zero rows; the selected-date comparison requires two complete adjacent 7-day windows
- `30d`: each complete rolling window requires 30 consecutive recorded calendar days, including explicit zero rows; the selected-date comparison requires two complete adjacent 30-day windows
- `Monthly`: one calendar month can be shown and is marked partial when incomplete; only two adjacent complete calendar months are compared
- Monthly table comparisons show one concise reason, checking the current month before the previous month: `Not comparable: November 2026 is incomplete.` A complete October correctly names an incomplete September. Missing native Users totals are identified separately. Recorded zero days remain available; all totals, percentage formulas and comparison eligibility rules are unchanged. This is browser-table wording only.

### Data Summary

Shows GA4 Sessions, Conversions, and GA4's session conversion rate for the selected campaign/property's imported history. The rate uses the saved exact-period `overviewTotals.conversionRate` (GA4 `sessionKeyEventRate`, already converted to percent); it must not be reconstructed by dividing conversion event count by sessions. Missing or invalid native rates show `Conversion rate unavailable`, while valid zero rates remain zero and zero-session history retains its existing explanation.

Current meaning:

- on-screen traffic values use the saved historical-import start through the scheduler-backed history boundary; completed no-activity days count as zero, while a failed request with no response remains unavailable and is never inferred as zero
- the former `GA4 imported history: <start> to <end> (<time zone>); no-activity days count as 0` sentence is no longer displayed
- this app version does not show Top Channel, a source/medium channel table, or channel-availability warnings in Data Summary or its browser-generated PDF; those values are excluded from Data Summary certification
- the existing GA4 acquisition response remains available to other Insights features under their own evidence and certification boundaries
- connected-source financial values remain in Executive Financials and are not duplicated in Data Summary

### Tracker Cards

Shows:

- `Total findings`
- `High-severity findings`
- `Medium-severity findings`

Current meaning:

- tracker cards are derived from generated findings
- hidden findings must be disclosed when the visible list is capped
- verified KPI and Benchmark conclusions are counted separately; shared unverified-source effects are consolidated
- total findings also include positive and informational items
- grouped badges state how many findings are shown in the capped summary

### What To Investigate Next

Shows grouped, rule-based executive guidance.

Current meaning:

- findings are grouped by investigation type
- daily trend findings use the same saved imported history as Trends, bounded by the saved import start and publication cutoff, independently of the browsed month and the copy's creation date; complete adjacent 7-day windows take precedence over a complete 3-day fallback
- conversion-rate findings use saved GA4 `sessionKeyEventRate` for each exact comparison window, converted from ratio to percentage once. Missing, duplicate, invalid, wrong-window or incomplete values withhold rate-dependent conclusions; conversion-event counts are never substituted. The saved attribution breakdown lacks exact-period native channel rates, so lowest-conversion-rate channel recommendations are withheld while other verified channel context is preserved.
- explicit persisted zero rows can complete a comparison window; missing dates or insufficient imported history withhold comparisons, and failed stored-history reads return an error rather than manufactured zero data
- stale freshness metadata on an otherwise successful scheduler-backed response does not create a setup finding or withhold current target/trend evaluation; an actual daily-history request failure with no response still withholds affected trend conclusions
- channel details in KPI/Benchmark recommendations require a reconciled breakdown and can remain when daily history is stale or mismatched; missing or wrong-property snapshots withhold streak/history context, not verified current target evaluations
- invalid KPI or Benchmark targets are shown as configuration issues before performance conclusions
- standard KPI and Benchmark targets are absolute goals evaluated against their authoritative current values: GA4 traffic and native financial metrics use the initial-import-through-latest-completed-day cumulative window, while imported Revenue and Spend include mapped materialized records through that same campaign-timezone cutoff
- missed KPI targets use direction-aware wording: higher-is-better metrics say `Below Saved Target`, while lower-is-better metrics such as CPA say `Above Saved Target`; the saved KPI priority determines severity and attainment percentage does not invent severity
- every verified, period-compatible KPI below its saved target is shown; arbitrary attainment bands do not hide a miss
- legacy timeframe or period metadata must not replace the authoritative cumulative current-value window; unsupported custom metrics remain unscorable rather than being forced into a standard window
- cards include data-basis and confidence labels
- unverified KPI and Benchmark evaluations are consolidated into one data-readiness finding instead of presenting one shared source failure as many business issues
- a KPI/Benchmark analytics-history request failure is reported as unavailable and withholds only streak/history context; the absence of a snapshot does not create a scheduler-timing finding
- generic total-ROAS strength findings are withheld because ROAS alone does not prove profitability or a channel-level scaling opportunity
- the page header remains stable while loading and freshness details stay in the relevant finding cards
- tracker counts and finding cards remain withheld during the initial multi-query load, then render once from settled inputs; background refetches retain the last stable query data
- normal Insights page loads read the overlapping 30-day and 60-day stored daily windows without replacing them; only the daily scheduler writes GA4 daily history
- volume-decline recommendations use general rules over the exact saved adjacent 7-day or 3-day windows: prioritize explicit trailing zero activity, fewer days with sessions, and single-day revenue concentration. Raw fields must be present, valid, unique by date, complete and reconciled with the finding totals; missing fields never become zero-activity evidence. Conversion-efficiency context requires exact saved native session rates and sessions in both windows. Recommendations ask whether inactivity was expected and condition measurement/scope checks on that answer; they do not infer budget, SEO, creative or order-value causes. Finding thresholds, identities, severities, counters and Trends calculations remain independent of this wording.
- recommendations are phrased as checks, not proven causal conclusions

## Certification Boundary

This document and the Insights certification cover only the live GA4 Insights tab. Reports, PDFs, report snapshots, scheduled reports, and email delivery belong to the Reports audit and are not Insights criteria, evidence, limitations, or deferred Insights work.

## Refresh Pattern

Insights is downstream of the GA4 refresh pipeline.

Inputs include:

- refreshed GA4 daily facts
- refreshed GA4 imported-window financial values
- refreshed spend and revenue inputs
- refreshed KPI context
- refreshed Benchmark context

Financial KPI/Benchmark snapshots consumed by Insights use the same initial-import-to-latest-completed-day native-revenue and source-currency rules as the live financial cards. For real GA4 properties, an incomplete or failed provider response is unavailable; retained daily rows or a configured-lookback breakdown are not substituted for a complete provider result when imported revenue must be combined. Last-good values may remain stored, but no new financial history point is recorded for an unavailable input.

Important meaning:

- the ordered GA4 daily pipeline is the sole writer of GA4 daily history; startup refresh and the generic manual GA4 refresh route are disabled, while the owner-guarded campaign `Run now` route may invoke that same pipeline for one campaign
- for active real GA4 campaigns, that writer is the ordered daily publication cycle: mapped financial refresh precedes the atomic GA4 daily/Overview write, then KPI/Benchmark recompute and downstream snapshots/alerts complete for each successful campaign; failures in unrelated campaigns do not block its stored Insights inputs
- page load, focus/reconnect, and polling may reread persisted rows, but they do not call GA4 or change history/timestamps
- the scheduler stores every completed date in its authorized window, using explicit zero rows only for verified no-activity dates and preserving last-good storage if provider completeness cannot be proven
- GA4 can process Measurement Protocol events after the script or traffic event occurred, so values may increase later even when the seed script was not rerun
- Trends requires completed daily facts; same-day Overview changes do not automatically create a completed Trends row
- financial KPI/Benchmark native-revenue windows always use the saved GA4 import boundary; campaign metadata dates and app creation time are not financial reporting boundaries
- the dedicated Google Ads scheduler refreshes provider daily facts, materializes the exact saved GA4 spend source through the latest completed campaign day, and then recomputes dependent KPI/Benchmark values; the general external-value scheduler does not duplicate that GA4 Google Ads write

## Production-Readiness Reference

For any future question such as:

- is Insights production-ready?
- is this section accurate?
- can this be used as a template for Meta, LinkedIn, Instagram, or another later platform release?
- what must another platform implement before copying this pattern?

Use `GA4/INSIGHTS_PRODUCTION_READINESS.md`.
