# GA4 Ad Comparison Production Readiness

<!-- ga4-ad-comparison-certification-status: UNVERIFIED -->

## Controlling Current Status

### November 29, 2026 audit and bounded fixes (supersedes historical status below)

**Full-section certification remains UNVERIFIED.** The current saved
Colombian_Coffee_365 example was verified: coffee_bags has 109 sessions,
1 conversion, EUR 40.50 revenue and 0.92% GA4 session conversion rate;
served_here has 24 sessions, 0 conversions, EUR 0.00 revenue and 0.00%.
Verified quantity cards show 1 and 0 units. Imported dates were
2025-11-20 through 2026-11-29. These are a dated validation example, not constants.

The audit found four boundary defects: the native route capped raw history at
2,000 rows; missing period-rate metadata plotted as zero; removed revenue sources
could survive in retained breakdown cache; and rounded cents could produce false
revenue ties. The correction traces the saved snapshot route through parent
transforms and comparison render, and propagates rate/ranking behavior through
browser and server PDF consumers. No import, database writer or scheduler is changed.

Regression coverage includes >2,000 rows, absent/nonfinite rates and verified
zeros, removed/inactive/unknown/active sources, unchanged spend handling,
fractional cents/refunds/mapped revenue/exact ties, and scheduled ads/custom PDFs.
Release acceptance additionally requires an exact-revision live capture, unchanged
saved-data/schedule comparison, startup no-refresh preflight and monitor alignment.
Passing these checks proves the four bounded fixes, not whole-section readiness.

The broader multi-provider add/edit/delete/refresh/reprocess lifecycle, damaged-data
cleanup outside these findings, cross-tenant negative cases across every provider,
and all report-send/delivery paths are not certified by this correction. Historical
checkpoints below must not be used as evidence of current full-section readiness.

### Historical checkpoints

November 8 conversion-rate requirement: Campaign Comparison must use Overview's
`Conversions / Sessions * 100` definition in chart rows, leaders, the overall
summary, browser PDFs and server PDFs. Native GA4 conversion imports are unchanged.
Local correction and evidence: [conversion parity](../docs/fixes/ga4-conversion-parity-2026-11-08.md).
Hosted acceptance and the matching monitor expectation update are release gates;
this narrow correction does not certify the whole tab.

**Status: UNVERIFIED. Ad Comparison is not currently certified production-ready.**
The new Revenue Breakdown `TOTAL` row has passed focused local tests, but its
exact revision has not yet been deployed and validated at runtime.

October 26 replacement precision packet: after the user confirmed rollback downloads work, the raw selected native sum is now calculated separately from unchanged campaign display values. The EUR 8,003.95 / EUR 8,003.96 discrepancy is corrected in local live/browser/scheduled tests. 702 checks in 46 files and TypeScript/client/server builds pass; five PDFs / seven pages were inspected. The user authorized commit/push; deployment acceptance remains pending, so this does not establish production readiness. Exact paths, failure/recovery coverage and limits are in [the current checkpoint](../docs/fixes/v1-batch-7/REPORT_CLOSEOUT_CHECKPOINT.md).

### October 27 revenue / pipeline / no-spend journey review

**Follow-up: campaign row display cents.** The user subsequently requested that
displayed rows also reconcile. The display-only correction uses the same scoped
exact amounts before rounding and distributes only their rounding difference,
at most one cent per row, by fractional-cent error. This supersedes the earlier
statement below that row display amounts are unchanged. The subtotal fix itself,
overall financial values, exact source mappings and publication/report guards
remain intact. Overview and both PDF renderers share the display rule.
See [the bounded checkpoint](../docs/fixes/v1-batch-8/promo-display-cents-2026-10-27.md)
for evidence and remaining deployed verification; this does not certify the tab.

The visible GA4 tab, heading, and tab-specific empty/error copy are now
`Campaign Comparison`. Internal tab values, APIs, report types, report names,
and calculations are unchanged by this label edit.

Bounded isolated-browser evidence: `ga4-ad-comparison-download-browser.test.ts`
case `revenue-pipeline-no-spend` passes Overview, Revenue Sources, Pipeline
Proxy Sources, comparison leaders, Revenue Breakdown, and five PDF downloads
across success, refresh failure, recovery, and mismatched financial data.
The fixture has EUR 7,653.96 native revenue + EUR 250 HubSpot + EUR 100
Salesforce = EUR 8,003.96; EUR 3,200 pipeline remains separate. No spend
produces unavailable Spend/ROAS/ROI/CPA and no Profit card. The focused
comparison/UI/financial-dependency/Insights/PDF packet passes 83 checks.

**Chart subtotal rounding — corrected locally; deployment validation pending:**
`campaignBreakdownAgg` in `client/src/pages/ga4-metrics.tsx` rounds individual
campaign revenues before `adComparisonChartRows` feeds `totalMetric` in
`client/src/pages/ga4-ad-comparison.tsx`. Executing the current aggregation with
native amounts 3400.434193 and 4253.52214 yields displayed campaign amounts
3400.43 and 4253.52, previously producing a chart subtotal of EUR 7,653.95
rather than the native aggregate EUR 7,653.96. Revenue Breakdown and the
report's overall TOTAL already used the separate full-precision native sum
and correctly totaled EUR 8,003.96. The revenue-selected chart summary inside
browser and scheduled PDFs had the same remaining rounding error.

The correction sums scoped, unrounded native campaign amounts plus only the
existing exact-mapped imported amounts, then rounds once for the subtotal.
The browser derives it from the same `ga4Breakdown.rows` that feeds the chart;
the scheduled renderer uses `nativeCampaignRevenueBreakdown.rows` before
`mergeGA4OverviewCampaignRevenueRows` rounds the per-campaign display values.
The frontend subtotal is shared with its PDF renderer; the scheduled payload
carries its equivalent subtotal to its renderer. Per-campaign displayed
values, sorting, leader selection, Revenue Breakdown, Overview totals,
publication guards, provider reads, persistence, and source mappings are not
changed by this fix. There is no persisted-data rewrite or cleanup.

Trace: scheduler `getAcquisitionBreakdown` result -> stored Overview
`campaignBreakdown` JSON -> `getGA4OverviewSnapshot` -> synchronized
`/api/campaigns/:id/ga4-breakdown` response -> frontend campaign aggregation ->
comparison summary / browser PDF. Scheduled PDFs read that same compatible
snapshot before their display-row merge. Existing property, selected-campaign,
date, currency, attribution, and failed-publication checks remain in place.

Validation: the new positive/refund cases reproduced four failures in the
frontend subtotal and four in scheduled PDF text before correction; zero
cases remained valid. The final focused packet passes 119 checks, covering
positive/zero/refund amounts, duplicate rows, unselected-row exclusion,
mapped/unmapped imports, mapping failure guards, all metric selectors and
existing display states. Two isolated browser cases pass, producing ten PDF
downloads across valid, failed, recovered, and mismatched publication states;
the no-spend journey selects Revenue and checks the corrected chart and PDF
summary alongside EUR 8,003.96 overall revenue and separate pipeline.
Final TypeScript, client build, server build, and diff checks pass. The three
runtime files are `client/src/pages/ga4-metrics.tsx`,
`client/src/pages/ga4-ad-comparison.tsx`, and `server/ga4-scheduled-report-pdf.ts`.
Counts, source hashes, build results, and validation limits are recorded in
the [subtotal validation receipt](../docs/fixes/v1-batch-8/validation-2026-10-27-report-incident/chart-subtotal-summary.json).

This is a selected read/display/download journey with intercepted APIs, not
live provider or production-data evidence. Source add/edit/delete, natural
schedulers, saved-report delivery, persisted-data cleanup, and whole KPI /
Benchmark / Insights lifecycle validation were not exercised in this review.

**Historical full live-tab status: CLEAN-CERTIFIED / PRODUCTION_READY** for Client2 /
Campaign2 `eee3e654-b736-4e8e-86ec-1050e4d905c0`, active GA4 property
`542352127`, saved values `yesop_retargeti` and `yesop_email_nurture`, USD,
`Europe/Amsterdam`, and deployed application commit
`70b73a229ebb9e1021c3d18d63119d05bdee7e26`. The completed-day boundary
observed on 2026-09-16 was `2026-08-09..2026-09-15`. The retained chart,
three leader cards, two summary cards, and Revenue Breakdown passed together;
the retired All Campaigns table is absent. New standard browser/server PDFs
omit that table, while explicitly saved legacy custom reports retain it.
The independently certified subsection boundaries remain documented in
`GA4/AD_COMPARISON_CHART_CERTIFICATION_2026-09-16.md` and
`GA4/AD_COMPARISON_REVENUE_BREAKDOWN_CERTIFICATION_2026-09-16.md`.
The later `TOTAL` row is outside that historical deployed certification until
its working revision is deployed and validated at runtime.

Exact deployed evidence: `/api/health` returned the commit above. One
owner-authenticated, read-only validation captured the deployed Overview
Campaign Breakdown and separate native Ad Comparison responses for the saved
property/filter. The two responses were replayed into the deployed browser
tab and its unsaved PDF to avoid extra GA4 provider calls. All five dropdown
modes, chart ranking and values, three leader-card values, two summaries,
native Revenue Breakdown amount, and five exact materialized USD source
amounts matched: HubSpot $3,200.00; Shopify $5.90; CSV $20.00; Google Sheets
$54,200.00; Salesforce $251.00. The Overview-based revenue chart adds only
uniquely mapped imported amounts; the native Revenue Breakdown line uses its
own saved-import window and is not a cross-window Total Revenue. Live browser
and unsaved PDF omitted All Campaigns and retained the checked values.
Unauthenticated, cross-owner, missing-property, and unsaved-property reads
failed closed (401/404/400/404). The read-only transaction rolled back;
temporary authentication sessions were revoked. No production source,
campaign, report, snapshot, schedule, or revenue record was written.

The predeployment affected packet passed 271 tests. After deployment, the
10-file Ad Comparison/ledger/PDF packet passed 256 tests, the four-file
accumulation/window packet passed 59 tests, and the Ad-relevant source-safety
subset passed 15 tests (73 out-of-scope cases skipped). TypeScript, production
build, the machine certification gate, and `git diff --check` passed. Existing deterministic
guards and the two subsection certificates cover loading, valid zero,
unavailable, stale last-good, pagination, source lifecycle, and refresh
behavior; those states were not recreated by mutating live production data at
this SHA. Exact runtime diff review found only the All Campaigns removal and
its standard/legacy PDF selection in the Ad Comparison consumer path since
the subsection certificates. This certificate does **not** certify another
campaign, property, source mix, currency, future date, GA4 Overview, Reports
saving/scheduling/delivery, or global scheduler health. Required steps
remaining for this exact live-tab boundary: **0**.

**Earlier narrow subsection certificate: CLEAN-CERTIFIED / PRODUCTION_READY** only for the
Client2 / Campaign2 metric dropdown, Top Campaigns chart, three leader cards,
two summary cards, and their corresponding PDF values at deployed application
runtime `3013ec6b52a93eaca01cd14c538dd0a20f350fac`. The active property is
`542352127`; the saved names are exactly `yesop_retargeti` and
`yesop_email_nurture`. The controlling scoped evidence, including the
authenticated API/deployed UI reconciliation, live PDF check, negative states,
ownership check, focused tests, TypeScript, build, and limits, is in
`GA4/AD_COMPARISON_CHART_CERTIFICATION_2026-09-16.md` (documentation commit
`1e8e30b87c92d496fd2613e9839b982adee2ee41`). This status does not
certify Reports delivery or any other GA4 section.

The earlier `b8c7362121593502955d41e522d32396a963fdcc`,
`4be16c54c550a45dbf3104313c820ea47b453604`, and
`83d124278647f3d2ccbe74b20f39c853dc0c8b44` whole-tab conclusions, and
their saved campaign/date boundaries below, are historical only.

The `UNVERIFIED` statement above is the only reusable current-status answer in
this document. The June 27,
2026 conclusion below is historical and revoked. It had no exact certified Git
SHA, complete dependency boundary, machine-readable invalidation gate, or
complete current value/negative-state inventory.

## Historical Whole-Tab Audits (Superseded by the Current Boundary)

Audit baseline:

- audit opened: 2026-08-03
- baseline Git SHA: `b91d096831bc04504ca7a3cae4191d28c8fa89ee`
- certification status: `UNVERIFIED`; escaped rolling-window runtime SHA:
  `1c410e271961638d80088b69a14eb874df90b881`; corrected local runtime SHA:
  `6a38cc4d76b4710a55c4c916e5119963ce6de169`
- production writes, provider refreshes, report sends, and cleanup: not
  performed
- unrelated dirty worktree changes: excluded and preserved

Historical final review for `83d12427`:

- reviewed implementation SHA:
  `6a38cc4d76b4710a55c4c916e5119963ce6de169`
- exact corrected deployed and production-evidence SHA:
  `83d124278647f3d2ccbe74b20f39c853dc0c8b44`
- assessment: AC-09 was fixed in the historical boundary reviewed at that time
- historical certification: `PRODUCTION_READY` for exact deployed revision
  `83d124278647f3d2ccbe74b20f39c853dc0c8b44`

### Finite validation plan

1. Freeze the revision, configuration, surface, source, and consumer boundary.
2. Trace every value through provider/source query, persistence, API,
   post-fetch transforms, and every live tab surface.
3. Trace auth, tenant/property/platform isolation and every applicable source
   lifecycle, refresh, recompute, failure, and delete path.
4. Fix all Critical and Major findings with the smallest safe changes and
   focused real-path regressions.
5. Run focused and affected tests, TypeScript, production build, and safe
   read-only deployed checks.
6. Record the final revision/dependency hashes, evidence, and production-only
   gates in the canonical and machine-readable records.
7. Commit and push the minimum focused packets, then stop when the defined local
   criteria pass and no Critical or Major finding remains.

### Certification boundary

Included:

- GA4 platform-level Ad Comparison for one authorized app campaign, one selected
  active GA4 property, that campaign's saved GA4 campaign filter, and the fixed
  initial-import start through the latest completed reporting day
- sessions, users, conversions, conversion rate, native GA4 revenue, imported
  revenue provenance, Revenue Breakdown, summary totals, leader cards, chart,
  and the absence of the retired All Campaigns table
- the live Ad Comparison tab only
- every active materialized revenue source returned for the same campaign and
  GA4-or-legacy-null platform context, including the reviewed HubSpot, Shopify,
  Google Sheets, CSV, retained Salesforce, and retained legacy families
- connection/source add, edit, delete, refresh/reprocess, recompute, and
  scheduler behavior only where it changes an Ad Comparison input

Excluded:

- Campaign DeepDive Platform Comparison and every non-GA4 Ad Comparison
- Insights, KPI, Benchmark, alert, notification, unrelated Overview surfaces,
  and every Reports-owned PDF, download, saved-report, snapshot, scheduler,
  delivery, and report-library path
- spend, Profit, ROAS, ROI, CPA, Pipeline Proxy, landing pages, channels,
  devices, countries, and conversion-event detail
- semantic native/imported business-revenue deduplication, which the product
  warns about but cannot prove from the stored records

### Complete value and calculation inventory

The inventory below records the current implementation contract. Historical
certification evidence remains revision-specific.

| Value | Production path | Required invariant |
|---|---|---|
| Sessions | GA4 acquisition rows -> campaign aggregation | Sum every exact-scope row; never silently truncate |
| Users | Same acquisition rows | Same window/property/filter as sessions |
| Conversions | Same acquisition rows | Same window/property/filter as sessions |
| Conversion rate | GA4 conversions / sessions * 100, matching Overview | Zero conversions with sessions gives zero; overall rate without sessions is unavailable |
| Native row revenue | GA4 totalRevenue, with purchaseRevenue compatibility fallback | Same import-to-latest-completed row scope; valid zero/negative retained |
| Imported source revenue | Exact materialized source breakdown | All-mapped-record provenance only; excluded from native ranking |
| Native comparison row revenue | Native GA4 row revenue | Used by Revenue Breakdown; no imported merge, stale fallback, invented row, or proportional allocation |
| Overview-based chart row revenue | Native GA4 row plus uniquely mapped confirmed imported revenue | Imported revenue cannot create a campaign row; ambiguous/unavailable mapping fails closed |
| Leader cards | `selectGA4AdComparisonLeaderCards` | Conversion-based rules are independent of the selected dropdown metric; Revenue detail uses the Overview-based row |
| Chart | Selected-metric sort of normalized Overview-based rows | Show at most the top 10; selected Revenue may include uniquely mapped imported revenue |
| Selected-metric summary | Normalized comparison rows | Sum the selected metric; overall conversion rate is total conversions / total sessions * 100 |
| Campaigns Compared | Normalized comparison rows | Exact normalized row count |
| Retired All Campaigns | No live-tab render path | Must remain absent from the live tab and new standard reports; explicit legacy report behavior is Reports-owned |
| Revenue Breakdown | Import-to-latest-completed native row sum plus confirmed nonzero imported source totals through the latest completed reporting day | Exact source ID/value; omit confirmed zero rows; no undated saved-config detail rows or same-type/config fallback; `TOTAL` equals native GA4 plus every confirmed imported amount and is unavailable when any active imported amount is unknown |
| Loading/empty/stale/unavailable | Query state plus current-property verification | Previous-property rows are blocked; verified empty differs from failure; last-good data requires an explicit stale warning |

### Route, storage, lifecycle, and consumer inventory

Direct reads:

- authenticated GA4 connection/property resolution
- `GET /api/campaigns/:id/ga4-breakdown`
- `GET /api/campaigns/:id/revenue-sources`
- `GET /api/campaigns/:id/revenue-breakdown`

Direct persistence:

- `ga4_connections` by exact campaign/property/active state
- campaign owner/client identity and `ga4CampaignFilter`
- `revenue_sources` by campaign/active state/GA4-or-null context
- `revenue_records` by campaign/source/date and optional sub-campaign identity

Applicable lifecycle:

- Ad Comparison persists no independent metric rows and has no independent
  add/edit/delete/scheduler. It recomputes when the tab renders.
- GA4 connection add/delete and campaign filter/property selection change native
  scope.
- Each imported family can add, edit, delete/deactivate, and refresh/reprocess
  where supported. The exact campaign/context source and records must update
  atomically and retain last-good data on failure.
Documented live tab consumers:

- `client/src/pages/ga4-ad-comparison.tsx`
- live data preparation in `client/src/pages/ga4-metrics.tsx`

No KPI, Benchmark, Insight, alert, notification, Campaign DeepDive, or Reports
value is inside the Ad Comparison tab certification boundary.

### Reviewed revision dependency boundary

- `client/src/pages/ga4-ad-comparison.tsx`
- `client/src/pages/ga4-metrics.tsx`
- `GA4/README.md`, `GA4/FINANCIAL_SOURCES.md`,
  `GA4/REFRESH_AND_PROCESSING.md`, and `GA4-MANUAL-TEST-PLAN.md`
- `shared/ga4-ad-comparison-cards.ts`
- `shared/ga4-financial-source.ts`
- `shared/schema.ts`
- `server/analytics.ts`
- `server/routes-oauth.ts`
- `server/storage.ts`
- `server/utils/reporting-timezone.ts`
- `server/ga4-ad-comparison-accumulation-regression.test.ts`
- `package.json` and production deployment/revision configuration

The machine record lists the complete post-fix boundary and pins every
dependency hash for the positive certification. Any listed dependency or
production-configuration change invalidates the certification.

### Audit findings

| ID | Severity | Root cause and effect | Status |
|---|---|---|---|
| AC-01 | Critical | GA4 acquisition requests ordered high-cardinality rows by sessions and applied a 2,000-row limit without paging. | Fixed: page to provider `rowCount`; fail closed on incomplete/changed/oversized pagination |
| AC-02 | Major | Native GA4 rows were combined with all-mapped-record imported totals. | Fixed: ranking/table/chart/totals use native rows for one common window; imported values are separate all-mapped-record provenance |
| AC-03 | Major | Failure/stale/unavailable inputs could render as plausible zero/normal output. | Fixed: explicit loading/ready/stale/unavailable states |
| AC-05 | Major | Positive-only/config/ambiguous Salesforce fallbacks could omit valid zero or invent allocation. | Fixed: exact materialized amounts, valid zero retained, no definition/config value fallback or invented allocation |
| AC-06 | Minor | Static first/last table colors implied a ranking unrelated to the selected metric. | Fixed: misleading row colors removed |
| AC-07 | Major | React Query previous-property placeholder rows could appear under a newly selected property. | Fixed: placeholder rows are excluded until current-property data is verified |
| AC-08 | Major | Imported display state followed the revenue-total query instead of the source-breakdown query rendered by Ad Comparison. | Fixed: state derives from exact source definitions plus rendered breakdown response |
| AC-09 | Critical | Ad Comparison conflated the 30-day initial import depth with a permanent rolling display window, so older valid campaign values fell out after day 30 and rankings/totals diverged from the campaign accumulation contract. | Fixed locally in `6a38cc4d`: isolated server-resolved saved-import-boundary query through the campaign-timezone latest completed day; deployment/live parity remains a certification gate |
| AC-10 | Major | Active imported sources with no exact materialized amount were filtered out, so the table could claim there were no additional sources instead of showing the source as unavailable. | Fixed in `defce198` and present in certified runtime `b8c73621`: render the source as `Unavailable`, retain valid zero and other exact values, and suppress unavailable-source subsections; current regression and exact-SHA live available-source/UI evidence pass |

Historical AC-04 concerned Reports-owned browser/scheduled PDF parity. It was
fixed in the broader implementation commit but is outside this tab-only
certification; it is neither an Ad Comparison blocker nor deferred Ad
Comparison work.

### Focused audit commit sequence

The initial August 3 audit was delivered to `main` as the following ordered,
focused commits. This sequence is implementation history; the controlling
status above supersedes the `UNVERIFIED` state recorded at that time.

1. **Commit 1 — revoke the stale certification**
   - `9ee477d110b9b6a21876b9f1652ccbbfb93e6a43`
   - Replaced the reusable historical production-ready claim with the current
     revision-specific `UNVERIFIED` status before implementation work began.
2. **Commit 2 — add the automated certification gate**
   - `ce09149ca87cca15eabf989867ae109cee63959a`
   - Added the machine-readable certification record, checker, package command,
     and focused gate tests so stale or internally inconsistent certification
     evidence fails automatically.
3. **Commit 3 — make Ad Comparison fail closed**
   - `08ea74af0344538259cd34ff1d8487492f4c8253`
   - Closed the live-tab findings with the minimum runtime and focused
     regression changes: complete GA4 pagination, aligned 30-day/native versus
     all-mapped-record imported semantics, exact valid-zero provenance, explicit
     unavailable/stale states, and current-property isolation. The same commit
     also changed Reports-owned PDF paths outside this certification boundary.
4. **Commit 4 — record audit evidence and align documentation**
   - `82369cf5213887944a5b84fdd093f49892f373dd`
   - Recorded the reviewed SHA, dependency and consumer boundaries, commands and
     results, finding disposition, production checks, and remaining external
     gates across the canonical and machine-readable records. It deliberately
     retained `UNVERIFIED` because the deployed revision and live parity packet
     do not yet satisfy certification requirements.
5. **Commit 5 — invalidate the escaped rolling-window certification**
   - `ef5f089c`
   - Added the fixed-boundary rule to the machine gate and marked AC-09 and the
     controlling record `UNVERIFIED` before changing runtime behavior.
6. **Commit 6 — isolate and fix the cumulative live-tab path**
   - `6a38cc4d76b4710a55c4c916e5119963ce6de169`
   - Added the server-resolved import-to-date window, exact completed end date,
     isolated live-tab query, fail-closed states, UI provenance labels, and
     focused production-path regressions without changing Overview or Reports.

### Local validation evidence

Passed:

- AC-09 focused packet: 4 files / 38 tests
- affected security, source lifecycle, UI, cross-tab, property-scope, and
  destructive-safety packet: 11 files / 305 tests after aligning one expected
  structural assertion with the isolated query
- `npm run check` -> passed
- `npm run build` -> passed
- `npm run check:ga4-ad-comparison-certification` -> passed before the positive
  envelope while machine status was intentionally `UNVERIFIED`; the final
  positive-envelope run also passed
- `GA4_AD_COMPARISON_EXPECTED_SHA=83d12427... npx tsx --env-file=.env scripts/ga4-ad-comparison-live-readonly.ts`
  -> passed against the deployed authenticated API and rendered live tab
- final tab-only packet: 9 files, 294 tests
- focused real paths: 7 files, 207 tests
- affected HubSpot direct-consumer guards: 2 files, 8 tests
- auth/property/source lifecycle/destructive-safety packet: 10 files,
  200 passed before one structural assertion was updated; that updated file
  then passed 10/10
- `npm run check`
- `npm run build`
- certification checker and its 10-test gate packet after the final evidence
  update

The broader audit also exercised Reports-owned PDF paths. Those results remain
historical supporting evidence and are not part of this tab-only certification.

Commands and exact results:

- `vitest run --pool forks server/ga4-filter.test.ts server/ga4-ad-comparison-card-logic.test.ts server/ga4-ui-regression.test.ts server/ga4-cross-tab-consistency.test.ts server/ga4-source-lifecycle-recompute-regression.test.ts server/source-safety-regression.test.ts server/endpoint-auth-audit.test.ts server/ga4-primary-connection-scope-regression.test.ts server/ga4-ad-comparison-certification-gate.test.ts`
  -> 9 files / 294 tests passed for the final live-tab-only boundary
- `vitest run --pool forks server/ga4-filter.test.ts server/ga4-ad-comparison-card-logic.test.ts server/ga4-ui-regression.test.ts server/ga4-cross-tab-consistency.test.ts server/report-email-regression.test.ts server/shopify-downstream-content-regression.test.ts server/ga4-source-lifecycle-recompute-regression.test.ts`
  -> 7 files / 207 tests passed
- `vitest run --pool forks server/endpoint-auth-audit.test.ts server/ga4-primary-connection-scope-regression.test.ts server/ga4-source-lifecycle-recompute-regression.test.ts server/latest-day-revenue-regression.test.ts server/source-safety-regression.test.ts server/csv-revenue-downstream-propagation.test.ts server/google-sheets-revenue-validation.test.ts server/hubspot-revenue-ga4-overview-regression.test.ts server/shopify-revenue-regression.test.ts server/shopify-revenue-transaction.test.ts`
  -> 9 files passed; 1 file had one stale source assertion, which was updated
  and then passed 10/10
- `vitest run --pool forks server/hubspot-mapping-downstream-matrix.test.ts server/hubspot-stale-revenue-authority.test.ts`
  -> 2 files / 8 tests passed
- `npm run check` -> passed
- `npm run build` -> passed
- `vitest run --pool forks --reporter=json --outputFile=C:\tmp\ga4-ad-comparison-full-suite.json`
  -> 1,303/1,333 tests passed; failure separation recorded below
- `vitest run --pool forks server/ga4-ad-comparison-certification-gate.test.ts`
  -> 1 file / 10 tests passed
- `npm run check:ga4-ad-comparison-certification` -> passed after final
  machine-record update

Broader repository run:

- 361 suites / 1,333 tests
- 335 suites and 1,303 tests passed; 26 suites / 30 tests failed
- two affected HubSpot assertion failures were updated and passed separately
  (8/8); the other 28 reported failures are in pre-existing unrelated Google
  Ads, Meta, TikTok, and Instagram work visible in the dirty worktree and were
  not modified

### Historical production-only gates for `83d12427`

- deployed corrected revision: passed; `/api/health` returned exact SHA
  `83d124278647f3d2ccbe74b20f39c853dc0c8b44`
- authentication boundary: passed; the cumulative endpoint returned `401`
  without authentication
- authenticated provider/window packet: passed for exact property `542352127`,
  `Europe/Amsterdam`, saved start `2026-07-02`, latest completed day
  `2026-08-02`, 32 inclusive days, and the exact three-value saved filter
- provider completeness and values: passed; 24 acquisition rows aggregated to
  `yesop_retargeting` 43 sessions / USD 7,380.11, `yesop_paid_social` 34 /
  USD 5,637.46, and `yesop_email_nurture` 33 / USD 5,261.82
- active source inventory: passed by the prior unchanged read-only five-source
  packet; imported provenance remains separate and valid zero is retained
- live tab parity: passed; the rendered tab showed the exact start/end labels,
  every saved campaign row, and the import-to-date revenue label
- persistence safety: passed; the validator used a read-only database
  transaction and rolled it back; no source, campaign, report, scheduler, or
  analytics row was changed
- tab-only boundary revision: passed; Overview and Reports retain their existing
  paths and remain outside this certification

These gates certify only historical revision `83d12427`; they do not certify the
current candidate.

### Historical exact-SHA gates for certified runtime `b8c73621`

- certified runtime deployment: passed; `/api/health` returned exact SHA
  `b8c7362121593502955d41e522d32396a963fdcc`; relative to `12789c1e`, the
  runtime changes only the established campaign-access guard on outcome totals
- provider/window: passed for property `542352127`, `Europe/Amsterdam`, saved
  start `2026-07-02`, completed end `2026-08-20`, 50 inclusive days, exact
  three-value filter, and 33 provider rows
- reviewed native aggregates: `yesop_retargeting` 60 sessions / 60 users / 60
  conversions / USD 13,674; `yesop_paid_social` 45 / 45 / 45 / USD 10,691.80;
  `yesop_email_nurture` 47 / 47 / 47 / USD 9,907.20
- campaign UI parity: passed; all three saved campaigns and exact window labels
  rendered
- imported source inventory/UI: passed; five active USD sources matched exact
  materialized breakdown values (Shopify 99.99, HubSpot 4,000/7,000/5,100, CSV
  600) and every source label rendered
- AC-10 unavailable state: committed regression passed; not live-mutated because
  every current production source is materialized and available
- focused real-path regressions: 4 files / 51 tests passed
- affected Ad-only regressions: 10 files / 236 tests passed
- Ad-relevant source lifecycle safety: 15/15 selected tests passed; 72 unrelated
  tests were skipped by name filter, including the explicitly deferred platform
  paths
- changed dependencies since the prior machine record: all four were audited;
  their diffs are confined to separate Campaign DeepDive exact-date comparison
  and Overview/KPI/Benchmark cumulative-validation paths, and none changes the
  cumulative Ad Comparison endpoint or live renderer
- persistence safety: passed; read-only transaction rolled back; temporary
  authentication-session cleanup was requested in the validator's `finally`

All required local and exact-SHA production gates passed for that historical
live-tab boundary. The machine record was `PRODUCTION_READY` for certified runtime
boundary `b8c7362121593502955d41e522d32396a963fdcc` and the recorded normalized
dependency hashes. This section result is included in the final combined GA4
certification.

<!-- /ga4-ad-comparison-current-status -->

## Mandatory Anti-Overclaim Rule

Before using this document to answer an audit, review, or production-readiness question, apply PRODUCTION_READINESS.md and AGENTS.md. Do not repeat any production-ready or status claim from this file unless the current request's complete value inventory, post-fetch transforms, fallback branches, negative cases, and downstream propagation matrix are covered by current documented evidence. A prior readiness statement is not evidence. A passing test suite is not enough unless it covers the traced value paths. If any path is incomplete, classify it as partially reviewed or not locally verifiable and update the fix queue instead of calling it production-ready.

## Purpose

This file is the canonical production-readiness source of truth for the GA4 `Ad Comparison` tab.

Use this file when asked whether GA4 Ad Comparison is robust, accurate, logical, production-ready, or suitable as a template for another platform source such as Meta, Google Ads, LinkedIn, TikTok, Instagram, or a custom integration.

Use `GA4/AD_COMPARISON.md` for the functional description of what the tab is and how it should behave.

## Archived June 27 Review (Revoked)

The June review mixed the live tab with Reports-owned output and used an
older model that merged exact imported revenue into comparison rows. It is
superseded by the controlling August certification and functional contract
above. It provides no current scope, formula, status, blocker, or remaining
evidence claim.

Historical live-tab improvements retained from that workstream:

- `f0ea65b1`: narrowed then-current source-created row eligibility
- `c630cc7b`: decoupled the All Campaigns table from dropdown sorting
- `b34dce2c`: made close leader-card rates explainable to two decimals
- `cbcd956c`: removed the empty descriptor gap above All Campaigns

The Reports-owned commit `d6ce76fc` is intentionally not an Ad Comparison
tab criterion. PDFs, downloads, saved reports, snapshots, scheduling,
delivery, and report-library behavior belong exclusively to the Reports
audit. There is no deferred Reports item in the current Ad Comparison tab
certification.

Non-blocking live-tab improvement retained for future consideration:

- add a visible `Campaign-row comparison` label if user research shows the
  current tab name is misleading

## Future Platform Template

Use this sequence when refining Meta, Google Ads, LinkedIn, TikTok, Instagram, or another platform's Ad Comparison tab.

### 1. Define The Compared Entity

State exactly what the tab compares:

- campaign rows
- ad group rows
- ad rows
- creative rows
- keyword rows
- unavailable for this source

Do not use `Ad Comparison` wording to imply a lower-level entity than the source actually provides.

### 2. Prove Platform Scope

Before calculating rows, prove:

- campaign access is checked
- platform connection belongs to the campaign
- selected platform campaigns/accounts/properties are respected
- child revenue/spend sources are platform-context scoped
- unrelated rows in the same account/property are excluded

### 3. Build Normalized Rows

Every platform should define stable normalized comparison rows before cards,
charts, summaries, and tables render.

Recommended common fields:

- `id` when available
- `name`
- sessions, clicks, impressions, or the platform's primary traffic metric
- conversions
- spend when available
- revenue when safely attributable
- conversion rate or equivalent efficiency metric
- CPA, ROAS, or ROI when the source supports them

If a metric is unavailable, mark it unavailable instead of filling zero.

### 4. Define Financial Attribution

For each platform, document:

- native revenue meaning
- imported revenue meaning
- exact source mapping fields
- unmatched revenue behavior
- spend source behavior
- whether proportional allocation is forbidden or explicitly designed

For GA4, proportional allocation is forbidden.

### 5. Define Leader Cards From Available Metrics

Leader cards must be metric-safe for the source.

GA4 pattern:

- `Most Key Events`: most observed GA4 key events, independent of the dropdown
- `Highest Conversion Rate`: highest positive conversion rate among session rows; no cost-efficiency claim
- `Needs Attention`: lowest conversion rate among meaningful-volume rows

Paid-media pattern may differ, but must be explicit. Do not copy GA4 session-based logic blindly into paid-media sources if clicks, spend, or impressions are the real source metrics.

### 6. Declare Downstream Consumers Separately

For each platform, inventory downstream consumers without expanding the
live-tab certification boundary.

Reports-owned output must be validated under that platform's Reports audit.
It does not gate the live tab unless it changes a shared live-tab dependency.

### 7. Add Regression Coverage

At minimum, add tests for:

- selected metric controls the chart and metric summary, not the leader-card rankings
- efficiency card excludes ineligible rows
- attention card ignores low-signal rows
- exact revenue/spend attribution is included only when safe
- unmatched revenue/spend stays visible but unallocated
- source scoping excludes unrelated campaigns/accounts
- loading, valid zero, empty, stale, and unavailable/failure states fail closed

## Historical Stable Response (Do Not Reuse)

This was the June 27 reusable response. It is revoked. Use only the controlling
current status at the top of this file. Reports status is not an input to the
live-tab certification.
