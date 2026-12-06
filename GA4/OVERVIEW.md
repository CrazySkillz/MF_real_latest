# GA4 Overview

## Purpose

This file defines the GA4 `Overview` tab and the GA4-specific scope rules that feed the rest of the GA4 experience.

<!-- ga4-overview-current-status -->
<!-- ga4-overview-certification-status: UNVERIFIED -->

Production-readiness status lives in `GA4/OVERVIEW_PRODUCTION_READINESS.md`. Overview remains **UNVERIFIED** overall. The `2026-09-14` Campaign Breakdown certificate and `2026-09-15` Conversion Events certificate are historical for their recorded revisions. The current scheduler-owned Overview table snapshot and conversion-attribution changes require fresh deployed evidence before either boundary can be recertified.

Current bounded deployed evidence: runtime `3e73869762401bcbcf35669c1d1b9a680d441752` published Campaign3's synchronized snapshot for property `542352127`, saved campaign values `yesop_brand_search` and `yesop_paid_social`, and `2026-08-23` through `2026-09-26`. Conversion Events returned `purchase` with 145 Conversions, 145 Event Count, and 145 Users; its stored validation status was `passed`, its Conversion total matched the scheduler's expected 145, and the user reproduced 145/145/145 in GA4 Exploration using the same event, date, and exact UTM page-location scope. This is exact-fixture evidence and does not recertify the complete Overview or other configurations.

Current financial/visible-value evidence: deployed runtime `b6457a08c5c4bab2c06fa09ac420e881fcb8e1bc` passed a bounded Campaign3 owner-authenticated read-only UI/API reconciliation through `2026-09-27`. Summary rendered 2,256 Sessions, 2,256 daily-summed Users, 145 Conversions, 68.0% Engagement Rate, and 6.4% Conversion Rate. Total Revenue was the authoritative native GA4 `EUR 37,518.74` plus `EUR 0.00` eligible imported Revenue because all five imported Revenue definitions were created on `2026-09-28` and remained pending. Total Spend was `EUR 2,353.00` from eligible Google Sheets `EUR 1,103.00` plus CSV `EUR 1,250.00`; Google Ads `EUR 4.89`, created on `2026-09-28`, remained visible but pending. Profit `EUR 35,165.74`, ROAS `15.95x`, ROI `1494.5%`, and CPA `EUR 16.23` reconcile exactly. Pipeline Proxy was a separate `EUR 450.00` current-stage signal from two providers and was excluded from those formulas. Campaign Breakdown reconciled to Summary and native Revenue, Landing Pages correctly reported unavailable session-scoped attribution, and Conversion Events returned `purchase` at 145/145/145. This exact fixture does not close lifecycle, failure, report, other-configuration, or natural-scheduler gates and does not recertify the complete Overview.

<!-- /ga4-overview-current-status -->

Commit 2 deployment record: commit `5cff21ad` was pushed to `main` and deployed on `2026-07-16`. The user-confirmed bounded UI smoke check passed for one configured campaign/window: the four visible configured-window labels agreed, the Users provenance tooltip was correct, Revenue & Financial showed its connected-source boundary, and the downloaded Overview report matched the observed screen values. This does not prove all 30/60/90 live provider variants or close later Overview blockers.

Commit 3 deployment record: `7b162083` plus banner follow-up `a0b205b5` deployed, and the user-confirmed one-refresh validation passed with the incorrect page-wide banner gone. The bounded Commit 3 packet is closed; synthetic failure injection and a valid-zero production fixture remain unobserved.

Commit 4 completion record: commit `7c54da65` deployed; GA4 spend reads are scoped to explicit `ga4` plus legacy null-context sources, valid zero materialized spend no longer falls through to `campaign.spend`, and GA4 reports/jobs/aggregates use the same boundary. Local tests, TypeScript, and production build passed. On `2026-07-30`, the user confirmed Total Spend agreed with the Spend Sources list and remained correct after refresh. Foreign-context and active-source-with-zero-record production fixtures remain unproven.

Commit 8 follow-up: read-only production evidence showed that the selected `ga4_mock` scope successfully rewrote 19 provider-returned daily rows on `2026-07-30`, while the latest returned activity date remained `2026-07-12`. The freshness contract had incorrectly treated that latest activity date as the provider coverage boundary, even though GA4 can omit dates with no returned activity. The follow-up keeps all returned metrics unchanged, creates no zero rows, reports the successful check-through date separately, and leaves an actual failed provider attempt stale. The remaining generic `403` classifier in the daily time-series service was also removed; permission failures and post-refresh provider failures remain operational errors rather than reconnect requests. Commit `950c5091` deployed, and the user confirmed `Checked through 2026-07-29; latest activity 2026-07-12` with no false delayed warning.

Commit 8 UI-stability follow-up: the campaign header rendered before the separate `/ga4-daily` request completed, then conditionally inserted the normal freshness summary and increased the card height. The same status already exists in Connection Details. Commit `c26d2768` removes only that duplicate success summary from the header; the live query, coverage contract, Connection Details, and stale/failure warning remain unchanged. After deployment, the user confirmed the header remained stable and the late text did not appear. This bounded UI-stability follow-up is closed.

Historical Commit 8 read-only evidence on `2026-07-30`: the validated account had no suitable live 90-day fixture. Its three active, primary, non-empty 90-day connections used property `yesop`, which the application explicitly treats as simulated; `Summer splash` was a separate empty-Property-ID placeholder and correctly failed closed. `/health/scheduler` showed that process scheduled for `2026-07-31T03:00:00.000Z`, but `totalScheduledRuns` was `0`. No provider, token-refresh, scheduler-run, reconnect, campaign, connection, or stored-data mutation was triggered. At that date live 90-day and timer-fired evidence were unproven; 60/90-day variants remain excluded, while the later certified 30-day timer evidence is recorded below.

Current Commit 9 read-only inventory on `2026-07-30` covered all 10 owner campaigns with active GA4 connections, 73 revenue sources, and 93 spend sources. It found zero revenue orphans, zero campaign/source mismatches, zero exact duplicate candidates, zero active sources without records, and zero unexpected active platform contexts. It found four orphan spend groups containing 325,478 rows: LinkedIn and Meta scheduler rows for `myGA4` and `Summer splash`. Root cause: those schedulers already saved canonical platform daily metrics, then redundantly appended the same windows to generic `spend_records` using pseudo source IDs with no matching `spend_sources` row. Repeated scheduler runs therefore created new orphans. Commit `57036ebc` deployed the forward-only fix, which removes those four redundant scheduler write blocks while preserving canonical LinkedIn/Meta metrics, campaign scope, provider refresh, and current visible totals. The immediate post-deploy read-only inventory at `2026-07-30T16:35:49.623Z` found the same four groups and 325,538 rows as the final pre-deploy density check, proving no immediate growth. The first four-hour scheduled-cycle result remains unproven. No production rows, sources, connections, or cached campaign values were changed.

Current Commit 10 closed status on `2026-07-30`: commit `ec265895` deployed the downstream scheduled/manual Campaign DeepDive aggregate change that reuses the shared ordered GA4 connected-source financial selection, scopes persisted revenue/spend and Trend financial rows to GA4, preserves valid zero/negative revenue for ROAS/ROI, and writes `performance_summary_aggregate_v2` compatibility snapshots. On existing campaign `GA4 single` / `ga4_mock`, Performance Summary Total Spend matched GA4 Overview Total Spend and Budget & Financial Analysis → ROI & ROAS Total Revenue matched GA4 Overview Total Revenue. The statement from that packet that Performance Summary had no Total Revenue card is historical; the current Performance Summary renders Total Revenue in its outcome-card row and Recent Movement. This closes the bounded Commit 10 code/browser packet only; scheduled artifacts, historical Trend, live multi-source, and valid-zero/negative production fixtures remain unproven.

Historical queue status on `2026-08-01`: Commit 16's bounded deployed 30-day saved-window correction was closed while OAuth durability was still unproven. Commit 17 deployed as `36676deb`, and the user confirmed existing Total Revenue, Total Spend, and source lists were unchanged; its bounded forward implementation and retained-source disposition were closed, with rollback behavior regression-covered and no unsafe production failure injection required. Commit 18's fail-closed downstream implementation and deterministic downstream packet were closed. Its corrective scheduler-backed Summary deployed as `e857c15d`; on existing campaign `GA4 single` / `ga4_mock`, the rendered 30-day Summary and exact `/ga4-daily` response both returned 866 Sessions, 867 daily-summed Users, 110 Conversions, 68.4% Engagement Rate, and 12.7% Conversion Rate with `refreshIsStale: false`. Timer-fired and durability evidence were pending at that date and were later closed for the exact certified boundary.

Historical Commit 19 closure: runtime `ba2e4329` deployed. Both GA4 setup surfaces expose only 30 days; both persistence APIs reject new missing/60/90-day configuration before provider or storage mutation; and retained non-30 connections fail closed without record mutation. The user confirmed `Last 30 completed days` and normally loaded metrics on existing `GA4 single` / `ga4_mock`; the bounded packet closed. Unsupported-write rejection is automated/code-path proven and was not production-injected. The user approved keeping all four visible retained Spend sources. The post-publish Google Sheets reconnect and one no-click mapped-value update were user-confirmed on `2026-08-01`. The timer-fired and OAuth gates that remained open at this point were later closed for the exact certified boundary.

Final non-scheduler read-only run on `2026-08-01`: 19 files / 190 non-mutating local tests and deployed public health passed. The authenticated guarded inventory returned zero generic damage findings. The four active retained Spend sources with eight records contribute $2,698.75, match the deployed modal exactly, and were explicitly approved to remain. `retainedSourceInventoryPass=false` records their presence, not damage. The original read-only packet called no provider, refresh, scheduler-trigger, report-write/send, cleanup, or other mutation-capable path. The later user-controlled post-publish Google Sheets reconnect and observed no-click mapped-value update close the stale connection blocker without authorizing cleanup. The final non-scheduler reconciliation passes.

Final scoped certification on `2026-08-10`: the deployed runtime returned native GA4 revenue `$52,532.70 USD`, five materialized imported sources totaling `$16,799.99 USD`, and Total Revenue `$69,332.69 USD`. A normal timer fired at `08:00 UTC`; the certified property updated at `08:00:21.147`, retained 21 unique stored dates through `2026-08-09`, and had zero duplicate dates. The same three HubSpot IDs remained `$5,100`, `$7,000`, and `$4,000`, Shopify remained `$99.99`, and CSV remained `$600`. The process-wide scheduler failed 17 obsolete campaigns outside this certification; no global scheduler-health claim is made.

## Overview Structure

The platform-level GA4 `Overview` tab contains:

- Summary cards
  - `Sessions`
  - `Users`
  - `Conversions`
  - `Engagement Rate`
  - `Conv. Rate`
- Revenue & Financial section
  - `Revenue`
    - `Total Revenue`
  - `Spend`
    - `Total Spend`
  - `Pipeline Proxy`
    - `Expected Revenue` (shows `Not configured` when no eligible CRM source is configured)
  - `Performance`
    - `Profit`
    - `ROAS`
    - `ROI`
    - `CPA`
- Tables
  - `Campaign Breakdown`
  - `Landing Pages`
  - `Conversion Events`

## How Cards Are Populated

The GA4 `Overview` cards are computed outputs from query-backed data paths.

They are not hard-coded values and they are not manually maintained UI state.

Important clarification:

- during new-campaign property setup, the system stores the GA4 property, campaign selection/filter, and the selected 30- or 365-day historical-import depth; see [historical import behavior and validation](../docs/GA4_365_DAY_IMPORT.md)
- Summary starts with the selected historical period and appends later reporting-day facts; it must not discard the oldest imported day merely because the calendar advances
- the cards remain computed from current persisted facts for that fixed import boundary through the latest completed day; they are not frozen UI values
- the GA4 daily scheduler is the only production publisher for Summary facts and the three Overview detail tables
- after a deployment introduces or invalidates this snapshot contract, startup discovery runs the same campaign-scoped daily scheduler only for configured campaigns whose synchronized snapshot is missing or mismatched. It does not run a general refresh for campaigns that already have a valid snapshot, and browser requests remain read-only
- each successful scheduler run fetches `Campaign Breakdown`, `Landing Pages`, and `Conversion Events` for the selected property and saved campaign scope, using the fixed initial-import boundary through the same latest completed day as Summary. It reconciles Campaign Breakdown Sessions and Conversions plus Conversion Events Conversions exactly to the scheduler daily facts. Native Revenue may differ only within the mathematical maximum introduced by cent-quantizing each stored daily value; the provider aggregate remains authoritative and no residual is allocated. The scheduler then commits the daily repair window and all three table payloads atomically
- browser requests bind all three tables to the exact latest stored day returned with Summary, read that complete scheduler snapshot, and never run separate live GA4 table queries for the Overview variants. If the requested generation is not available, the table request fails closed instead of mixing refresh generations
- when GA4 campaign dimensions expose less session coverage than exact saved `pageLocation` `utm_campaign` queries, Overview Campaign Breakdown may rebuild rows from each exact saved UTM scope at the same daily grain as persisted Summary facts. If the combined exact UTM scope contains Conversions or Revenue, the rebuild uses per-campaign exact UTM financial values; otherwise it retains the compatible exact `campaignName` financial fallback. Rebuilt rows are selected only when they improve session coverage and their Conversions and Revenue reconcile to the selected combined provider scope; no proportional allocation is allowed
- Landing Pages uses only GA4's session-scoped `landingPagePlusQueryString` result; ordinary `pageLocation` rows must never be relabeled as landing pages, and missing session-scoped attribution renders an unavailable/empty state
- Conversion Events renders only event rows with nonzero GA4 Conversions. It begins with exact `sessionCampaignName` and scheduler-compatible `campaignName` scopes. If that event total does not match the scheduler's per-date Conversion facts, it may use the exact saved-UTM `pageLocation` scope or a date-specific combination of the three exact scopes, but accepts the detailed result only when its Conversion total reconciles exactly. It never uses first-user attribution, unrelated property traffic, maximum-value selection, or zero-conversion page-view rows
- new live GA4 events appear in Overview only after GA4 has processed them and the next successful daily scheduler run publishes a reconciled snapshot; browser refetches merely reread that persisted snapshot

## Source-Of-Truth Hierarchy

The GA4 Overview should be understood through this hierarchy:

1. campaign creation stores GA4 scope and campaign configuration
2. the GA4 daily scheduler fetches and validates current base metrics for that saved scope
3. revenue and spend sources contribute normalized campaign records where applicable
4. Overview cards are recomputed outputs from those fetched and normalized inputs

Important meaning:

- setup stores scope, not frozen metric values
- scheduler-validated daily facts and the atomic Overview snapshot are the GA4 inputs
- the cards are the presentation layer for those recomputed results
- GA4 Data API values can change after already-sent events are processed by Google; the app adopts them only when a later successful scheduler run publishes a complete reconciled snapshot
- a successful daily provider query can cover the completed-day window even when the latest returned activity row is older; Connection Details labels the check-through date and latest activity date separately without materializing absent dates as zero-valued metrics
- Summary, the three Overview tables, and `Insights -> Trends` share scheduler-persisted completed-day facts; the three table payloads cannot advance independently through a browser live query

## Fetched Vs Derived Values

The clearest way to understand the Overview cards is:

- some cards are base fetched values from GA4-backed queries
- some cards are derived from those fetched values
- some financial cards combine GA4-fetched values with imported campaign revenue/spend records

### Base Fetched GA4-Backed Values

These are the primary fetched values that come from the campaign's saved GA4 scope:

- `Sessions`
- `Users`
- `Conversions`
- `Engagement Rate`
- GA4-native revenue when available

These values are fetched by the daily scheduler and persisted; they are not fixed at campaign-creation time and browser reads do not contact GA4.

Important clarification:

- `Conversions` on the GA4 Overview is the GA4 conversion total for this campaign's saved GA4 scope
- it is not sourced from imported CRM/ecommerce/manual conversion systems on this page
- derived metrics like `CPA` depend on this GA4-scoped conversion total unless the implementation is explicitly redesigned

### Derived Overview Values

These cards are derived from fetched or recomputed inputs:

- `Conv. Rate` is GA4’s `sessionKeyEventRate × 100` for the exact saved period and campaign scope; it is not computed from conversion counts.
- `Profit = Revenue - Spend`
- `ROAS = Revenue / Spend`
- `ROI = (Revenue - Spend) / Spend`
- `CPA = Spend / Conversions`

November 28, 2026 correction: verified zero spend with positive conversions produces
CPA of zero; missing spend remains unavailable. Overview Campaign Breakdown reads
the complete saved detail before aggregation, so a response limit cannot discard
conversion credits. Landing Pages retains the native imported-period report when
its conversion credits reconcile with complete, independently verified daily
history. A redundant event-detail query must not shorten that verified report.
Provider-restricted history that cannot be verified still requires an explicit
coverage limitation; missing history must never be invented or relabelled as complete.

Previous-day revenue and spend cards are intentionally not rendered in this app version.
Daily records and endpoints may still exist for source validation, refresh, and possible future versions, but the GA4 Overview UI exposes only to-date financial totals plus derived performance metrics.

### Summary Cards

- `Sessions`
  Populated from the selected connection's persisted GA4 daily facts beginning at the saved historical-import boundary and continuing through the latest completed reporting day. A later zero-activity day does not remove an older imported day.
- `Users`
  Populated from the same fixed-boundary cumulative Summary source as Sessions.
- `Conversions`
  Populated from the same fixed-boundary cumulative Summary source as Sessions.
- `Engagement Rate`
  Computed from engaged sessions and sessions in the same fixed-boundary cumulative source selected for the other Summary cards; valid zero remains zero.
- `Conv. Rate`
  Imported as GA4 `sessionKeyEventRate` for the exact saved period and campaign scope, then displayed as a percentage. Missing or unverified provider rates remain unavailable.

Important meaning:

- these are GA4-native campaign metrics
- they are scoped to the GA4 property and GA4 campaign filter selected for this app campaign
- they are not populated from imported revenue or spend sources
- Summary cards use persisted daily facts for the exact selected property and saved campaign filter from the initial import boundary through the latest completed day; they do not switch to Campaign Breakdown or a rolling 30-day slice
- rolling repair/history queries used by KPI and Trend consumers remain separate from the cumulative Overview Summary boundary
- connected-source financial totals are not a Summary fallback because they have a different source-combination contract
- selected-campaign daily facts may combine `pageLocation` UTM traffic with `campaignName` conversion/revenue supplementation only for missing conversion/revenue fields; sessions, users, pageviews, and engagement remain from the traffic query
- when `pageLocation` UTM fallback is needed, the daily pipeline retains traffic metrics and supplements only missing conversion/revenue fields for the exact compatible date
- on initial page load or browser refresh, Summary card values show a stable skeleton until the scheduler-backed `/ga4-daily` response is available; Campaign Breakdown loading cannot replace or change Summary values

Important `Users` rule:

- `Users` is GA4 `totalUsers` queried without dimensions for the exact property, selected campaigns and completed-day period. Never add daily or campaign user counts to obtain this total.
- Save the versioned native user results with the existing Overview snapshot. Summary, KPIs, Benchmarks, comparisons and reports read that same evidence. Missing evidence means unavailable, not zero or a daily-sum fallback.
- Campaign, conversion-event and landing-page rows count distinct users within each row's scope; rows can overlap. Daily charts retain native distinct users per day.
- Implementation and release evidence: `docs/fixes/ga4-distinct-users.md`. Older audit statements above describe their historical versions; they do not certify this change.

### Financial Cards

Financial-card detail lives in `GA4/FINANCIAL_SOURCES.md`.

Visible layout:

- the first desktop row has three columns: `Revenue`, `Spend`, and `Pipeline Proxy`
- the cards inside those columns are labelled `Total Revenue`, `Total Spend`, and `Expected Revenue`
- `Performance` contains `Profit`, `ROAS`, `ROI`, and `CPA` cards. `Profit` shows `Unavailable` until both Revenue and Spend are available.
- unavailable performance values render as `—` instead of hiding the card
- the three financial columns render in one row on desktop-width Overview screens and stack responsively on narrower screens

High-level rule:

- `Total Revenue`, `Total Spend`, `Profit`, `ROAS`, `ROI`, and `CPA` read the latest validated `financial_daily` snapshot at or before the latest imported GA4 day; the browser does not recombine independently refreshed financial totals for these cards
- if the latest financial publication is blocked, the cards retain the previous validated snapshot and show that snapshot's reporting date; `Pipeline Proxy` remains a separate current open-stage signal and is excluded from the snapshot totals
- `Total Revenue` is additive:
  `Total Revenue = selected scoped GA4-native financial revenue + active GA4-context source-backed imported campaign revenue`
- the shared Overview/Insights native GA4 request uses the campaign currency before native revenue is added to campaign-currency imported sources
- every initial-import-to-latest-completed-day native GA4 financial request must verify that the response metadata currency equals the requested campaign currency; missing or mismatched currency fails closed
- every enabled imported revenue source and materialized record must match campaign currency before its amount is combined; no currency conversion or historical relabeling is performed
- imported totals and source rows use materialized-record presence rather than amount truthiness, so an authoritative `$0` remains valid
- an active imported Revenue source without materialized records renders as `Unavailable`; source creation time does not restrict older sales. Records dated after the completed-day cutoff remain pending. Spend keeps its existing creation-date restriction.
- Revenue Sources and Total Revenue display one financial snapshot together. During an import/edit, previously included amounts stay visible; new sources remain manageable with a dash until the snapshot includes their amount. Normal processing has no red waiting message; genuine processing failures remain explicit. The existing minute-based follow-up for unfinished saves and scheduled publication checks are unchanged; idle sources have no polling timer. Older snapshots without saved provenance use a verified matching cached display or unknown amounts, never newer source figures alongside an older total. See the [October 31 transition correction](../docs/fixes/v1-batch-1/REVENUE_SOURCE_TRANSITION_2026-10-31.md).
- Revenue Sources shows included completed-day contributions, including valid zero/negative values, and retains a removed source's old contribution read-only until the total updates. Spend Sources retains its latest-imported and completed-day amounts. Today/future sales remain excluded from the revenue snapshot; the source preview still shows the selected import values.
- the Revenue Sources modal keeps active imported source definitions visible even when their current confirmed contribution is zero. This includes HubSpot sources; a Pipeline-enabled HubSpot source with no confirmed contribution is labelled `Pipeline Proxy only` rather than being removed from provenance
- the Revenue `Sources` count includes every active imported source definition and adds native GA4 Revenue only when native GA4 Revenue contributes a non-zero amount
- persisted daily and configured-lookback breakdown revenue have no historical currency provenance, so they remain native-only continuity fallbacks and must not be combined with imported revenue when the verified imported-window provider value is unavailable
- scheduled reports, downstream campaign totals, KPI current values, and alert decisions apply the same rule; this does not convert currency or rewrite historical records
- the `Total Revenue` Revenue Sources modal should not repeat a HubSpot provider or mapped-campaign subtitle beneath `HubSpot (Deals)`; HubSpot campaign mappings remain attribution metadata, while Shopify retains its mapped campaign label on the item row
- the `Add revenue source` chooser includes Salesforce. It starts first-time setup only when no active same-context Salesforce source exists; after one exists, the card is non-actionable and directs opportunity changes to the provider pencil in `Revenue Sources`
- Campaign Breakdown row revenue must add imported HubSpot revenue only to rows matched by saved CRM-to-platform `campaignMappings`; the currently recorded HubSpot deployed evidence is limited to the Current Commit 4.11 `yesop_retargeting` mapped-row packet
- GA4 report output must use the same HubSpot imported revenue and exact mapping rules as Overview; Current Commit 4.12 records local/read-only validation plus deployed evidence for the configured `GA4 Overview Report` packet only
- GA4 KPI/Benchmark financial values must use the same HubSpot imported revenue and selected GA4 native financial source included in Overview `Total Revenue`, with Pipeline Proxy excluded. The HubSpot contribution path is clean-certified only for the five exact active GA4 sources and exercised configurations recorded in `GA4/OVERVIEW_REVENUE_HUBSPOT_PRODUCTION_READINESS.md`; whole-tab readiness remains separately controlled.
- Shopify imported revenue follows the same GA4 source-backed financial model. Current readiness is unverified pending deployed same-UTC-day Total Revenue/source parity; use `GA4/OVERVIEW_REVENUE_SHOPIFY_PRODUCTION_READINESS.md` as the controlling source. Dormant OAuth, non-GA4 sources, and future stores remain excluded.
- GA4-native financial revenue and CPA conversions use the first complete source in this fixed order: initial-import-to-latest-completed-day provider totals, compatible persisted daily totals, then the configured-lookback breakdown only when both earlier sources are absent; values are never selected by maximum revenue
- valid zero and negative imported-window native values remain authoritative; a provider response without both revenue and conversions is treated as empty and falls through to the next complete candidate
- `Pipeline Proxy`, when configured from HubSpot or Salesforce, is a separate early-signal card and is not included in `Total Revenue`
- Salesforce Pipeline Proxy context is mandatory. GA4 passes `platformContext=ga4`; the server prefers an exact selected-value match and may use a nonmatching source only when it is the sole active Salesforce Pipeline source with explicit GA4 context on both the source and mapping. Ambiguous or cross-platform candidates fail closed.
- spend cards come only from explicit spend sources attached to the campaign
- GA4 itself does not provide spend for this page's spend cards
- Historical Commit 5 (`5da5f41c`) temporarily narrowed the GA4 new-source Spend chooser. Current Commit 21 restored the existing Google Sheets Revenue and Spend chooser paths and deployed them while preserving the established scoped/atomic workflows; future source instances require their own validation
- new GA4 CSV Spend requires a Date column in both UI and API; already-undated saved sources remain continuity-only and are not certified
- the earlier Current Commit 5 two-option chooser evidence is historical. The current Spend chooser includes enabled Google Ads, Google Sheets, and Upload CSV workflows
- an imported Google Ads source contributes its exact materialized amount to Total Spend, Profit, ROAS, ROI, CPA, GA4 Insights financial inputs, and shared downstream totals. It remains a GA4 child financial source rather than a separate main Connected Platform
- the Google Ads card shows `Connected` and a confirmed disconnect control when a Spend-only connection exists. Disconnect removes only the exact GA4 Google Ads Spend source, records, dedicated facts, and Spend-only connection; a separate Google Ads Connected Platform is preserved
- the ordered GA4 daily pipeline refreshes active Google Ads Spend before GA4 facts and the shared downstream recompute/snapshot stages. When `GA4_DAILY_PIPELINE_OWNS_REFRESH=true` (default), the separate Google Ads timer excludes GA4 Spend-only connections; its separate Connected Platform behavior is preserved
- Google Ads has bounded live provider/import/UI value evidence, including a user-observed `EUR 4.89` source and matching Total Spend contribution. The historical Google Sheets/CSV Spend and Performance certificates do not cover this source, so the current combined Spend/Performance boundary remains unverified pending Google Ads lifecycle and scheduler recertification
- active GA4 Google Sheets financial sources are repulled in the configured GA4 scheduled runs (default 08:00, 14:00, 20:00 Europe/Amsterdam). The open page waits for that schedule and loads completed publications; it does not poll idle metric/source queries every 15/30 seconds
- explicit source saves/removals still initiate their existing processing and a publication check. Only unfinished work or failed reads receive minute-based follow-up; failed provider pulls retain the last successful stored values
- Google Sheets is available in both GA4 financial-source choosers; new Revenue and Spend requests use the existing campaign-scoped, platform-scoped mapping and atomic source/record replacement paths. The chooser path is deployed. Google Sheets Revenue is not independently generalized beyond configured/validated sources, while observed OAuth durability for the certified GA4 connection passed on `2026-08-10`
- the read-only Overview source-damage inventory separately reports retained/null-context sources for exact production review; its initial owner-scoped production run found nine sources, and the `Summer splash` `$400` unwanted Manual Spend source was subsequently deleted exactly; the post-delete run found eight retained sources and only the unchanged `$14,045.83` Google Ads source for `Summer splash`
- after a GA4 Spend source is added, edited, or deleted, the page invalidates the same KPI, Benchmark, Reports, and Notifications caches as a Revenue source mutation so mounted downstream consumers do not retain pre-mutation values
- GA4 Manual Revenue and Manual Spend creation/editing are blocked in UI and API; exact campaign-scoped deletion remains available only for reviewed legacy cleanup
- an active OAuth placeholder with an empty GA4 Property ID is setup state, not a usable GA4 analytics connection; it must never leave Overview in a permanent loading skeleton
- when no usable GA4 property exists but saved financial sources do, Overview fails GA4 metrics and tables closed as unavailable, hides new-source controls, and keeps only the existing campaign-scoped source review/removal path reachable
- retained GA4 Google Sheets, Salesforce, and LinkedIn/ad-platform source replacements update source metadata and materialized records transactionally; failed replacement preserves the prior committed source state, and ambiguous duplicate LinkedIn Spend refresh fails closed
- profit and efficiency metrics are derived outputs, not manually stored totals

Pipeline Proxy rule:

- Pipeline Proxy appears in the Revenue & Financial area; before a HubSpot or Salesforce `Total Revenue + Pipeline (Proxy)` source is configured, the card shows `Not configured`
- the render condition is the active CRM revenue source configuration, not only the separate pipeline proxy endpoint response
- when the endpoint returns a fresh same-scope value, the card uses it; if that endpoint is stale or unavailable, only the already-selected same-scope active source may supply saved Pipeline Proxy metadata, while a scope mismatch fails closed as unavailable
- every active exact GA4 Salesforce or HubSpot mapping with selected values is reprocessed through its stable source ID in the configured GA4 scheduled runs, whether Pipeline Proxy is enabled or disabled; a saved stage is required only for a pipeline-enabled source. Overview reads saved Pipeline results with each completed publication. The same atomic provider refresh moves a newly won Opportunity or deal out of Pipeline Proxy and into confirmed Total Revenue and source provenance. The former five-minute CRM/one-minute browser intervals are disabled under default GA4 pipeline ownership
- if both Salesforce and HubSpot have active Pipeline Proxy configuration for the same GA4 campaign, the card should aggregate their exact proxy totals into one card total
- the card should show a compact `Sources` action; provider-specific provenance belongs in a read-only Pipeline Proxy sources modal rather than inline card microcopy
- the `Sources` count should include only providers with positive Pipeline Proxy contribution; zero-value configured CRM providers should not show as contributing sources
- CRM source edit/review displays should suppress a zero-value Pipeline Proxy summary when the unchanged source now has confirmed revenue and the effective proxy amount is known to be zero; this is display-only and must not remove the saved source configuration
- the card is display-only; users manage the underlying CRM revenue source from `Total Revenue`, not from the `Pipeline Proxy` card
- each provider entry in the read-only sources modal should render:
  - provider name
  - provider proxy amount
  - selected/contributing campaign value or values, one per line with `Stage: <stage label> | <campaign value>` formatting
  - that provider's selected pipeline stage label
- the Total Revenue sources modal keeps provider connections as top-level sources and itemizes confirmed Salesforce Opportunity-name totals from `campaignValueRevenueTotals`; it must not present `pipelineValueRevenueTotals` as confirmed revenue
- when confirmed Salesforce values are itemized, the provider-level edit control belongs beside `Salesforce (Opportunities)` and opens the full saved source at the first wizard step; each value row keeps only its exact remove control, which reprocesses the same stable source ID with only that value removed
- a Salesforce value removal must use the current persisted source mapping as an optimistic-concurrency boundary so a simultaneous scheduler refresh cannot restore a stale selection; conflicts fail closed without replacing source metadata or materialized records
- if the CRM connection is currently disconnected but the saved source is still active, the card and review/edit flows may fall back to saved proxy metadata and saved proxy amount until live preview data is available again
- the card should not show explanatory stage microcopy such as `Contract Sent open-stage signal`
- it is not confirmed revenue
- it must not feed `Profit`, `ROAS`, `ROI`, `CPA`, KPIs, Benchmarks, Ad Comparison, Insights, or Reports unless a future product change explicitly redefines that metric
- deleting or deactivating an associated HubSpot/Salesforce revenue source must remove that source's Pipeline Proxy contribution and configuration; the Overview card remains present and shows `Not configured` when no other eligible CRM source exists

Insights alignment rule:

- `Insights -> Executive Financials -> Revenue` uses the same all-source `financialRevenue` model as Overview
- imported revenue updates should therefore appear consistently in Overview and Insights Executive Financials; Insights Data Summary is intentionally limited to recent GA4 traffic and channel metrics

CRM Pipeline Proxy example:

- if the CRM wizard selected campaign values `yesop_brand_search` and `yesop_prospecting`, the Pipeline Proxy card is scoped to those same selected values
- if the selected stage is `Proposal/Price Quote`, the card amount is the open CRM pipeline amount for those selected campaign values in that stage
- Total Revenue remains confirmed/won revenue only and must not include the Pipeline Proxy amount

Reference note:

- use `GA4/OVERVIEW.md` for tab-level meaning and visible card behavior
- use `GA4/FINANCIAL_SOURCES.md` for revenue/spend source workflows, provenance, and recomputation rules

## GA4 Scope Rule

The GA4 page is scoped to:

- the selected GA4 property
- the GA4 campaign selection/filter configured for this app campaign
- the campaign's date scope

Important meaning:

- it is campaign-scoped within the selected GA4 property
- it is not a client-wide rollup across unrelated campaigns
- the GA4 analytics page does not currently let users add or remove GA4 campaign values after setup; changing GA4 scope after setup would require a deliberate rescope workflow that refreshes Overview inputs and recomputes downstream KPI, Benchmark, Insight, alert, and report state
- `Total Revenue` and `Total Spend` show compact totals in the cards; their `Sources` action opens the source-provenance modal where users can review, edit, or delete contributing sources
- source-provenance modal layout is presentation-only; its explicit edit/delete actions must continue through the existing scoped, atomic source persistence and recomputation workflows
- the revenue and spend source-provenance modals should scroll vertically when many entries are present

### GA4 Scope Selection Lifecycle

Current production behavior:

- users select the GA4 property and GA4 campaign values during campaign creation or GA4 connection setup
- the saved `ga4CampaignFilter` defines the GA4 scope for the campaign
- the GA4 analytics page shows the saved client, campaign, GA4 property ID, and selected campaign values for provenance
- the stable campaign provenance header does not insert a late success/freshness line; normal check-through/latest-activity detail lives in Connection Details, while an actual stale/provider failure remains an explicit Overview warning
- a non-stale daily boundary means a successful provider check covered the expected completed-day boundary or stored activity reached it, not that GA4 has finished delayed event processing; no absent date is materialized as a fake zero row
- the GA4 analytics page does not expose a post-setup campaign picker
- the setup picker should discover selectable UTM campaign values after property selection from GA4 campaign dimensions, manual UTM dimensions, and finally `pageLocation` URLs containing `utm_campaign`
- placeholder values such as `(direct)`, `(not set)`, or empty values are not sufficient proof that no UTM campaigns exist when manual UTM dimensions or `pageLocation` contain real campaign values

Reason:

- changing selected GA4 campaigns after setup changes the core analytics scope
- that scope feeds Overview, KPIs, Benchmarks, Ad Comparison, Insights, Reports, alerts, and scheduled refresh
- until a dedicated rescope workflow exists, post-setup edits are intentionally avoided to prevent partially refreshed downstream metrics

## Overview Tables

### Campaign Breakdown

`Campaign Breakdown` is campaign-filtered and represents performance grouped by UTM campaign inside the selected GA4 campaign scope.

Columns:

- `Campaign`
- `Sessions`
- `Users`
- `Conversions`
- `Conv Rate`
- `Revenue`

Important clarification:

- the visible column label is `Revenue`, not `GA4 Revenue`, because the value can include exact campaign-matched imported revenue
- the visible subtitle states `Traffic metrics are cumulative from the initial GA4 import; Revenue combines native GA4 revenue from the imported data window with exact campaign-mapped imported revenue.`
- `Campaign Breakdown` revenue starts with exact initial-import-to-latest-completed-day GA4 revenue attributed to each saved GA4 campaign row; the native row sum must reconcile to Campaign Breakdown's own provider total before rendering. The currently certified Campaign2 result also independently reconciles to the protected GA4 Revenue card, but that cross-endpoint comparison is deployed evidence rather than a UI availability dependency
- Campaign Breakdown row `Sessions`, `Users`, `Conversions`, and native `Revenue` retain the fixed import-to-date GA4 window and are not scaled or allocated
- exact campaign-matched imported revenue may be added only when a source saves real campaign-value mappings that match a GA4 campaign row
- every exact mapped imported record is included, and the amount is added only by exact saved campaign mapping
- it is not a proportional allocation of imported external revenue
- October 27 display-cent correction: after exact native aggregation and exact mapped imports, reconcile two-decimal campaign row displays to the once-rounded sum of those same selected amounts. Adjust at most one cent per affected row, choosing the largest applicable fractional-cent rounding error and using campaign name to break ties. Overview, Campaign Comparison and their browser/scheduled PDFs share this rule. This changes presentation only: it never uses an unrelated total, allocates unmapped imports, modifies source amounts or changes publication checks. Promo's raw `66625.346347` and `13808.508329999999` display as `66625.34` and `13808.51`, summing to `80433.85`; its unmapped CSV `250` remains separate in Total Revenue `80683.85`. Local validation and deployment limits are tracked in [the display-cent checkpoint](../docs/fixes/v1-batch-8/promo-display-cents-2026-10-27.md).
- when every imported source amount is exactly campaign-mapped, displayed Campaign Breakdown Revenue reconciles to Total Revenue; otherwise unmatched imported revenue remains outside the campaign rows
- `Users` in this table is a row-level GA4 breakdown value, not a deduplicated page-level total
- the same person can appear in more than one campaign row, so row `Users` values are directional and are not expected to sum or reconcile exactly to the top `Users` card

Historical deployed candidate evidence captured on `2026-08-13`:

- property `542352127` returned `isSimulated=false`; the app read the live GA4 property, which contains user-seeded test data
- `yesop_retargeting`: 17 Sessions, 17 Users, 17 Conversions, 100.0% conversion rate, `$3,818.40` native GA4 revenue, `$16,100.00` exact HubSpot imports, `$19,918.40` displayed Revenue
- `yesop_email_nurture`: 14 Sessions, 14 Users, 14 Conversions, 100.0% conversion rate, `$2,881.00` native GA4 revenue, `$600.00` exact CSV import, `$3,481.00` displayed Revenue
- `yesop_paid_social`: 11 Sessions, 11 Users, 11 Conversions, 100.0% conversion rate, `$3,165.40` native GA4 revenue, `$99.99` exact Shopify import, `$3,265.39` displayed Revenue
- the 100% rates are `Conversions / Sessions`; they reflect the seeded values returned by GA4 and are not produced by copying Sessions into the other fields

### Landing Pages

`Landing Pages` is a cumulative view from the fixed initial-import boundary through the latest completed day for the GA4 property and campaign selection configured for this app campaign.

The table paginates its available saved rows in the browser, 20 per page, with a dynamic visible range and Previous/Next controls. Changing pages does not fetch GA4 data or change row order, calculations, provider limits, or PDF output. Campaign/property/import-window changes reset to the first page; fewer rows clamp the page to the last available page.

December 3 cutoff correction: provider `limit` is a request page size, not a cap on saved Landing Pages. Both session-campaign and exact UTM fallback imports follow stable provider ordering and offsets through the complete row count (maximum 100,000), rejecting missing continuation pages, changing counts, duplicate usable row keys and provider quality restrictions. Blank/`(not set)` pages remain excluded after retrieval. The saved Overview API returns every saved row; browser pagination still shows 20 per page and both PDF builders receive all rows. Native conversion rates, filters and history-limit rules are unchanged. Existing truncated snapshots require a verified targeted repair or a later successful scheduled import; this correction alone does not certify the complete Overview.

November 10 correction: the user requested real GA4 Landing Pages values, superseding the October 28 Promo presentation exception. The corrected Overview renders only saved provider rows; it does not allocate Summary traffic or conversions to invented pages. Deployment and direct-provider evidence are tracked in `docs/fixes/ga4-landing-pages-native-data.md`.

Columns:

- `Landing page`
- `Source/Medium`
- `Sessions`
- `Users`
- `Conversions`
- `Conv. rate`

Important meaning:

- it can reflect multiple GA4 campaign values if those values were intentionally selected for this one app campaign
- it is not a rollup across unrelated campaigns in the property
- it requests the fixed initial-import-to-latest-completed-day boundary. If GA4 explicitly reports a property history limit, it re-queries once from GA4's first complete date through the same end date; only a complete response is accepted. The actual shorter dates and unavailable earlier history are labelled on the table and both PDF paths. Summary and Campaign Breakdown keep their existing date boundaries.
- revenue is intentionally not shown in `Landing Pages`; page-level rows remain traffic and conversion context only
- numeric live or live-test GA4 property IDs use the live GA4 Data API path; zero row-level conversions are correct when GA4 returns zero conversions for the exact landing-page/source/medium grain
- only GA4 `landingPagePlusQueryString + sessionSource + sessionMedium` rows can create Landing Pages rows; when one of those existing rows has no conversions, a conversion-prioritized same-scope `pageLocation + sessionSource + sessionMedium` query may supplement only its Conversions through an exact, case-sensitive `Landing page + Source/Medium` match
- if the saved `sessionCampaignName` selection returns no usable native landing rows, the same native landing dimensions may be queried using the campaign's exact saved `utm_campaign` values as a `pageLocation` filter. The dimensions, property, dates and row limit stay unchanged. Visited-page dimensions never create landing rows, and no unfiltered property-wide fallback is allowed. GA4 quality restrictions still fail closed.
- campaign-level conversions and campaign-matched imported revenue are not allocated into landing-page rows unless a future source provides real landing-page-level identifiers that can be matched safely
- if GA4 cannot provide an exact row-level conversion match, `Conversions` and `Conv. rate` can correctly remain zero for that row
- after a sampling-only rejection of the conversion supplement, an unsampled conversion total for the identical property, dates and saved UTM scope may prove that no supplement exists. Only a verified zero preserves the original native landing rows unchanged; positive, invalid or restricted totals remain blocked. See `docs/fixes/ga4-landing-sampled-zero-test-2026-11-13.md` for the bounded real-provider evidence.
- `Users` in this table is a row-level GA4 breakdown value, not a deduplicated page-level total
- the same person can appear on more than one landing-page row, so row `Users` values are directional and are not expected to sum or reconcile exactly to the top `Users` card

### Conversion Events

`Conversion Events` follows the same cumulative fixed-boundary rule as `Landing Pages`.

Columns:

- `Event`
- `Conversions`
- `Event count`
- `Users`

Important meaning:

- revenue is intentionally not shown in `Conversion Events`; event rows remain conversion-volume context only
- it uses the same fixed initial-import-to-latest-completed-day boundary as Summary and Campaign Breakdown, not a rolling 30-day window or the app campaign's start/created date
- the scheduler query starts with an exact, case-insensitive match to the saved campaign values on `sessionCampaignName`; when that complete result has no positive conversion rows it tries the exact `campaignName` scope used by the daily conversion fallback
- the scheduler then compares the selected event-row Conversion total with the exact per-date Conversions already accepted for Summary. If the totals differ, it first tries the exact saved-UTM `pageLocation` scope for the complete window and accepts it only on exact total reconciliation
- if no one complete-window scope reconciles, the scheduler compares `sessionCampaignName`, exact saved-UTM `pageLocation`, and `campaignName` event totals for each date with positive expected Conversions, chooses the first exact match in that order for each date, and issues one date-specific combined event query. That result is accepted only when its total still equals the scheduler total
- if the date-specific combined provider query is incompatible, the last fail-closed fallback can preserve reconciled event names, Conversions, and revenue from the selected daily rows while leaving `Event count` and `Users` unavailable; it does not invent either value
- first-user attribution models remain excluded, attribution models are not merged by maximum value, and every accepted `pageLocation` expression is restricted to the campaign's exact saved `utm_campaign` values
- only rows with native GA4 `Conversions > 0` are returned and displayed. Zero-conversion rows, including ordinary `page_view` traffic, are deliberately omitted; a successful empty result means both complete exact-scope queries contained no positive conversion rows
- `Conversions` preserves GA4 fractional attribution credit; `Event count` and `Users` remain the native values on that same event row
- all provider pages are retrieved with deterministic conversion/event ordering before the API limit is applied; GA4's header-complete canonical empty response is accepted as zero rows, while a missing row count on any other response, changing row count, incomplete page, malformed response, or duplicate exact event name makes the table unavailable rather than returning partial values
- each synchronized Conversion Events snapshot stores validation evidence: provider, property, fixed start/end dates, saved campaign scope, reconciliation source, scheduler-expected Conversions, returned Conversions/Event Count/Users, and the exact accepted Data API request. This validation evidence remains internal and is not rendered on the Overview page
- campaign-matched imported revenue is not allocated into event rows unless a future source provides real event-level identifiers that can be matched safely
- `Users` in this table is a row-level GA4 breakdown value, not a deduplicated page-level total
- the same person can appear in more than one conversion-event row, so row `Users` values are directional and are not expected to sum or reconcile exactly to the top `Users` card

## Overview Tables Current-State Observation

The current `Campaign Breakdown`, `Landing Pages`, and `Conversion Events` tables are not intended to be test-only surfaces.

Current code-path meaning:

- in test mode, these tables can render from simulated GA4 responses
- in production mode, the daily scheduler populates them from real GA4 queries for the selected GA4 property and the campaign's saved GA4 campaign scope
- production browser rendering reads the scheduler-persisted snapshot, not a separate live query or mock-refresh design
- for active real GA4 campaigns, mapped financial refresh runs before the atomic GA4 daily/Overview publication; KPI/Benchmark recompute, Campaign DeepDive history, Executive Summary history, alerts, and exact-date report readiness follow only after that campaign's preceding stages succeed
- a failed obsolete or unrelated campaign does not block a successfully refreshed campaign from completing its own downstream publication; the overall run still reports the failure and skips the unsafe global alert sweep
- numeric GA4 property IDs must not be classified as the Yesop simulator; Overview values for live or mock-live numeric properties should come from the GA4 live import/query path plus persisted selected-campaign daily facts, not a deterministic simulation baseline
- all three Overview tables use the selected connection's fixed initial-import boundary through the latest completed day; the historical-depth setting defines only the initial import and does not become a rolling display window
- `Landing Pages` retains native session-scoped row-level GA4 payloads captured by the scheduler. Conversion Events likewise prefers one exact native event-row query; when no complete-window scope reconciles, it can derive the exact per-date scope selection from scheduler facts and then rerun one combined native event-row query for Event Count and Users. Neither table is fetched live by the browser
- `Landing Pages` never creates traffic rows from `pageLocation`; `pageLocation` can only supplement Conversions on an existing session-scoped row through the exact row-level match above. Conversion Events retains its separately documented behavior and is not changed or certified by this Landing Pages rule

Important meaning:

- these tables should populate and update accurately in production if GA4 connection, property selection, campaign scoping, and GA4 tagging are correct
- if a table looks wrong in production, the likely problem is scoping, tagging, or upstream GA4 data quality, not that the UI is inherently test-only

## Loading, Failure, Empty, And Zero States

Current Commit 3 defines these states explicitly:

- initial loading uses stable skeletons instead of temporary zero or empty-table copy
- a successful response with zero metrics or an empty row array is valid data and renders as zero or the normal empty state
- an HTTP failure, a malformed JSON response, or `success:false` is an error and must not be converted into `$0`, `[]`, `null`, `Not configured`, or a legitimate empty-table message
- when React Query still has last successful data during a failed background refresh, that stable content remains visible and the Overview warning states that last successful values are being shown
- when no last-good data exists, affected cards/tables/source lists render `Unavailable` or an explicit request-error message
- with valid zero revenue and positive spend, Profit is negative spend, ROAS is `0.00x`, and ROI is `-100%`; zero revenue is not a missing prerequisite
- browser-generated Overview reports and scheduled/server Overview reports fail closed when a selected Overview subsection lacks required inputs; they must not export a plausible zero/empty artifact from a failed request

Deployed validation of Current Commit 3 (`7b162083`) exposed one presentation-only follow-up: the page-wide banner aggregated hidden Diagnostics and duplicate connection-list errors together with visible Overview requests, so an initial optional failure could show a generic red warning even while visible values were handled correctly. Follow-up `a0b205b5` keeps initial failures local to the affected card/table and shows the page-wide warning only when visible Overview values are retained from a previous successful request. After deployment, the user-confirmed one-refresh validation passed: the incorrect banner was gone. This closes the bounded Current Commit 3 packet without claiming unobserved failure-injection or valid-zero production fixtures.

This failure-state contract does not close the later GA4 spend-context/cache, source-family lifecycle, provider freshness, cleanup, or complete downstream-certification blockers.

## Overview Tables Deployed Validation Checklist

The Overview tab is not certified as a whole. Campaign Breakdown alone has the current subsection certificate linked at the top of this document. The following checklist is retained for all other Overview values and for future campaigns, source configurations, and scope expansions.

Connection and scope:

- confirm the campaign has a valid GA4 access-token connection
- confirm the correct GA4 property is selected
- confirm the campaign's saved GA4 campaign filter/scope is correct

Summary cards:

- confirm `Sessions`, `Users`, `Conversions`, `Conv. Rate`, and GA4-native `Total Revenue` match the selected GA4 property and saved campaign values across the processed date range used by the Overview import
- confirm Measurement Protocol or freshly tagged traffic that appears under `pageLocation` `utm_campaign` can still show matching selected-campaign conversions/native revenue when GA4 exposes purchase attribution under `campaignName`
- confirm the cards keep one coherent selected-campaign source and do not combine per-metric maximum values from incompatible daily, to-date, and breakdown windows

Campaign Breakdown:

- confirm rows populate from the selected GA4 property and campaign scope
- confirm `Sessions`, `Users`, `Conversions`, and `Revenue` are coherent with GA4 for that scope
- confirm exact campaign-matched imported revenue is added only when source campaign values safely match GA4 campaign rows

Landing Pages:

- confirm rows populate for the same GA4 property, fixed initial-import-to-latest-completed-day window, and campaign scope
- confirm `Source/Medium`, `Sessions`, `Users`, `Conversions`, and `Conv. rate` match session-scoped `landingPagePlusQueryString` rows for that scope; if those rows are absent, confirm the table stays empty/unavailable and does not relabel `pageLocation` traffic
- confirm row-level `Conversions = 0` is accepted only when GA4 itself returns zero for the exact landing-page/source/medium grain, not because campaign-level conversions failed to allocate into page rows
- confirm campaign-only imported revenue is not allocated into landing-page rows
- confirm page rows are not unexpectedly mixing unrelated campaigns due to bad GA4 campaign tagging/filtering

Conversion Events:

- confirm rows populate for the same GA4 property, fixed initial-import-to-latest-completed-day window, and campaign scope
- confirm the complete exact session-campaign result, exact campaign fallback, exact saved-UTM page-location reconciliation, or date-specific combined reconciliation supplies the rows according to the documented order without first-user attribution, unrelated traffic, maximum-value selection, or allocation
- confirm every displayed row has `Conversions > 0`, fractional conversion credit is preserved, and `Event count` and `Users` match the same provider row
- confirm the visible source-validation panel records the exact property, fixed date range, saved campaign scope, scheduler-expected total, returned totals, reconciliation source, and accepted Data API request; `passed` requires reconciled Conversions plus complete Event Count and Users
- confirm provider pagination is complete, event names are unique, and the UI and both PDF builders preserve the same first 25 API rows and four columns
- confirm campaign-only imported revenue is not allocated into conversion-event rows
- confirm conversion-event naming and totals reflect real GA4 configuration rather than stale or misconfigured events

Freshness and updates:

- confirm table queries refetch successfully after normal page refetch/reload
- confirm production freshness expectations are based on real GA4 fetches, refetches, and scheduled refresh

Data quality:

- confirm UTM campaign naming is clean enough for `Campaign Breakdown` grouping
- confirm landing-page tracking is correct in GA4
- confirm conversion events are configured and firing correctly in GA4

## Current-State Note

The current implementation uses mixed but intentional data paths:

- persisted GA4 daily facts
- GA4 to-date totals
- strict daily spend and revenue rows for financial logic

Future work should preserve this model unless the user explicitly asks for a change to the underlying computation approach.
