# GA4 Reports

December 1, 2026 repair: browser and scheduled exports now use the complete saved imported history for Insights and Landing Pages, include verified quantity rankings and reconciled per-campaign native revenue, preserve zero/missing-history distinctions, and describe the actual reporting mode. Saved report rows are validated before rendering. GA4 report create/update requests use the existing campaign/platform transaction lock to enforce the active-library and scheduled-report limits, including concurrent requests. See [repair evidence and remaining limits](../docs/fixes/GA4_REPORTS_REPAIR_2026-12-01.md). This repair does not certify actual email delivery or every configured-target/source lifecycle.

Users definition update (local, pending release): new reports use native GA4 `totalUsers` for their exact date and campaign scope. Event and landing-page users retain their row scope. Missing native counts are unavailable; historical reports retain their original figures and are not re-certified. See [implementation and release status](../docs/fixes/ga4-distinct-users.md).

## Purpose

This file defines the GA4 `Reports` tab and the current report-creation, download, scheduling, and report-output model.

Historical status (2026-09-21): **CLEAN-CERTIFIED / PRODUCTION_READY** for the bounded GA4 Reports surface at exact deployed runtime `a7271fc18058b6db78a11e88bf79b887abda5f44`. Exact scope, evidence, exclusions, and invalidation rules are recorded in `GA4/REPORTS_CERTIFICATION_2026-09-21.md`; Campaign DeepDive Reports remain excluded. The older machine record in `GA4/certifications/ga4-reports.json` is retained as historical fail-closed evidence.

User-facing terminology note: the campaign-wide launcher section is now
`Campaign Diagnostics`. Historical certificate names, the internal
`campaign_deepdive` platform identifier, and older exact-runtime evidence retain
their original names.

Current implementation status (2026-10-01): **UNVERIFIED** as a whole. The
browser Insights PDF has bounded Campaign3 evidence, but post-certificate
scheduler, Insights, Ad Comparison parity, and branded PDF presentation changes
have not received a complete Reports recertification. The September 21
certificate remains exact-revision history and does not carry forward to the
current implementation.

Current implementation note (updated 2026-10-18; report-wait correction `02aef394` deployed per user): for an active real GA4 campaign, a due scheduled GA4 report waits for the ordered daily pipeline's exact campaign/reporting-date completion marker. The gate runs before send-event/idempotency insertion, so the every-minute report scheduler can retry after mapped financial refresh, GA4 Overview publication, KPI/Benchmark recompute, financial and aggregate snapshots, Executive Summary capture, and campaign alerts complete. The final marker is persisted with the exact Executive Summary daily snapshot and restored after a server restart; a missing or unverifiable marker defers delivery. While the pipeline is busy, only campaigns that have completed and persisted their marker in that run may pass the gate. The completed-campaign set is replaced before target discovery/invalidation; persisted reads crossing into a newer run are rejected. An unfinished unrelated campaign therefore no longer blocks a completed campaign's report. The existing due-time, idempotency, campaign checks, PDF validation and send bookkeeping remain in place. No Ptomo report is scheduled, so live report timing remains unverified. Local evidence and limits are recorded under P3 in `docs/GA4_PROCESSING_AND_ALIGNMENT_BACKLOG.md`; this is not Reports recertification.

Insights report-output note (updated 2026-09-29): the Reports tab loads the dedicated completed-day Insights history before browser generation. An unavailable cutoff/history/timezone blocks generation instead of producing a UTC, zero-day, or `Not available yet` artifact. Browser Trends use the same campaign-start-to-cutoff rows and rollups as the live Insights view. Browser financial source lists wrap instead of truncating, and browser plus scheduled finding-category headings reserve space for their first card.

Ad Comparison report-output note (October 26, local correction): browser and scheduled PDFs now follow the live Revenue Breakdown table: native GA4 revenue, one row per nonzero contributing source, and a combined `TOTAL`. Repeated mapping child rows are omitted; source labels wrap to the available column width. Required-input guards, source amounts, ranking inputs and historical artifacts are unchanged. Local evidence and deployment limits are in `docs/fixes/v1-batch-7/REPORT_CLOSEOUT_CHECKPOINT.md`; the separate live-tab boundary in `GA4/AD_COMPARISON_PRODUCTION_READINESS.md` is unchanged.

Replacement precision correction (`e1b113d7`): both PDFs use a separate total of raw selected native amounts, rounded once, while per-campaign aggregates remain unchanged. The scheduled native reconciliation compares raw scoped amounts after the existing scope check. The user then reported blocked browser downloads again; numeric tests do not establish download acceptance.

Download dependency correction (October 26; deployment acceptance pending): Insights history and live channel requests refresh independently from the core publication receipt. They must not block unrelated report types. Insights/Custom Insights still wait for their required context and reject failed required inputs; core status/data/token/financial checks remain. The failing-before/passing-after normal-page browser evidence and scope are in `docs/fixes/v1-batch-7/REPORT_DOWNLOAD_DEPENDENCY_INCIDENT.md`.

October 27 recurring download incident (local fix; deployed acceptance pending): the separate native Ad Comparison request still contacted GA4 while verifying an already saved publication. It now reads the synchronized campaign/property snapshot, as Overview and the scheduled Ad Comparison PDF already do. Core publication and report accuracy guards remain unchanged. Before/after route and browser evidence, read-only persisted-data verification, and remaining limits are in [the incident record](../docs/fixes/v1-batch-8/REPORT_DOWNLOAD_INCIDENT_2026-10-27.md). This does not certify Reports as a whole.

October 27 follow-up: `692118a5` did not resolve the recurring warning. Published-source and core refreshes could cancel the same request; the browser incorrectly treated TanStack Query's cancellation as a failed data read. It now awaits the replacement and rechecks the receipt. Download buttons wait during verification; schedule creation/editing remain independent. Exact reproduction, negative cases, production metadata and validation limits are in [the cancellation incident](../docs/fixes/v1-batch-8/REPORT_PUBLICATION_CANCELLATION_2026-10-27.md).

October 27 UI clarification: ordinary background verification no longer inserts a page-wide updating paragraph. Both new and saved download controls wait during pending or failed verification and re-enable after successful recovery; genuine failure warnings and PDF accuracy guards remain. The isolated layout, control-state and recovery evidence is in the same incident record; authenticated live acceptance remains open.

## Reports Tab Structure

The current GA4 `Reports` tab contains:

- `Create Report`
- existing saved reports for this campaign
- schedule metadata when scheduling is enabled
- `Download`, `Edit`, and `Delete` actions

Shared report infrastructure note:

- source-backed report regression guards must track the current supported platform set, including `custom-integration`
- scheduled report discovery must fetch each supported platform report family before filtering due reports, so a supported source-backed platform is not skipped by the scheduler scan

## Report Library Behavior

The current list shows:

- report name
- optional description
- report type
- schedule timing when enabled
- last sent date when available
- created date

Ad hoc download behavior:

- unscheduled GA4 platform reports are download-only and are not listed as saved Standard Reports
- saved report rows represent scheduled or explicitly saved backend report configurations, not every PDF the user generated once

Edit behavior:

- editing a saved GA4 platform report opens the saved values, shows `Update Report`, and keeps `Update Report` disabled until a report field changes

Delete behavior:

- deleting a saved report should remove only that report record
- the delete route must return failure when no report row was actually deleted
- deleting one campaign's saved report must not mutate reports belonging to another campaign or platform context

## Create Report Entry Flow

1. user opens the GA4 `Reports` tab
2. user clicks `Create Report`
3. the modal opens as a fresh create form and must not reuse values from the last edited report
4. the modal offers report type and tab selection from the campaign-scoped builder
5. if the user is creating a new unscheduled GA4 platform report, the flow presents `Generate & Download Report`, downloads the PDF immediately, and does not create a saved report-library row
6. if the user enables `Schedule Automated Report`, the flow presents a `Schedule Report` action and creates a saved scheduled report row in the GA4 report list

## Standard Reports

Current standard template types:

- `Overview`
- `KPIs`
- `Benchmarks`
- `Ad Comparison`
- `Insights`

These are single-focus report presets.

## Current PDF Presentation

Browser-generated and scheduled/server-generated GA4 PDFs use the same branded
report shell as Campaign Diagnostics reports:

- cream page background matching the MimoSaaS logo background
- pastel orange top rule and accents
- MimoSaaS logo at the top right below the rule
- white metric and content cards
- section headings without a vertical orange accent bar
- light chart frames and thin chart series
- page footers and continuation-page spacing

The browser download action supplies a PDF filename. The browser controls the
actual operating-system download directory according to the user's browser
settings.

GA4 PDF filenames use the UTC generation date for browser downloads, scheduled
attachments and test-send attachments. For example, a report generated on
October 26, 2026 is named `GA4_Insights_Report_2026-10-26.pdf`, while its completed
data cutoff can remain October 25. The filename does not change the data window
or rename previously sent attachments or stored historical artifacts.

Browser Overview PDF presentation update (2026-10-17): the download now includes
the Overview reporting window, successful update times, configured refresh
schedule, provisional-data explanation and current refresh/retained-data status.
Financial metadata appears only when a financial subsection is selected. Selected
empty tables retain their headings and the Overview's empty-state wording;
Campaign Breakdown explanatory text wraps within the page. Pipeline Proxy appears
separately with the Revenue subsection, using the Overview's available value,
`Not configured`, or `Unavailable` while loading/unavailable, and never contributes
to confirmed financial totals. These changes apply to the browser Overview and
custom Overview download path; scheduled/server rendering is unchanged. Local
fixture PDF inspection and focused checks are recorded in
`docs/GA4_PROCESSING_AND_ALIGNMENT_BACKLOG.md`. The user's October 17 Ptomo PDF,
generated at 21:58:54, confirms these browser presentation corrections and matches
the supplied Overview figures, reporting window and 21:29 successful update times.
This is bounded artifact evidence; scheduled/server output and whole-Reports
certification remain unverified.

Expected meaning:

- `Overview` should represent the GA4 Overview reporting layer
- `KPIs` should represent the KPI reporting layer
- `Benchmarks` should represent the Benchmark reporting layer
- `Ad Comparison` should represent the comparison reporting layer
- `Insights` should represent the insight/reporting narrative layer

Current standard-template output rule:

- each standard template PDF should mirror the same tab substance and section order as the corresponding live GA4 tab as closely as the current PDF renderer allows
- `Overview` should follow the live Overview order
- browser-generated Overview output must refuse generation when a selected Overview subsection has no successful or last-good required input; a failed revenue, spend, Campaign Breakdown, Landing Pages, or Conversion Events request must not become a plausible zero/empty PDF
- scheduled/server Overview output must apply the same subsection-aware fail-closed rule: optional unselected section failures may retain bounded fallbacks, but a failed required selected Overview input aborts PDF generation and therefore prevents send/snapshot success
- in `Overview` report output, `Campaign Breakdown` should use the column label `Revenue` because it can include exact campaign-matched imported revenue
- in `Overview` report output, `Landing Pages` and `Conversion Events` should omit revenue
- `Campaign Breakdown`, `Landing Pages`, and `Conversion Events` traffic/conversion metrics in browser and server Overview reports use the fixed initial-import boundary through the latest completed day, never a rolling 30-day display window; Campaign Breakdown native Revenue uses that same boundary and then adds all exact mapped imports
- `KPIs` should follow the live KPI order
- `Benchmarks` should follow the live Benchmark order
- `Ad Comparison` should follow the live Ad Comparison order
- `Ad Comparison` report leader cards, charts, selected-metric totals, and
  `All Campaigns` use the same native import-to-date rows as live; imported
  external revenue cannot create or adjust ranked rows
- the live `Ad Comparison` Revenue Breakdown shows one row per contributing
  source plus a combined `TOTAL`
- browser and scheduled `Ad Comparison` PDFs show native import-to-date
  revenue, one row per nonzero contributing imported source, and a combined
  `TOTAL`; detailed source mappings remain in the source views
- browser and scheduled `Ad Comparison` paths fail closed when selected required
  inputs are unavailable
- `Insights` should follow the live Insights order
- `Insights` report output should include the report-supported Trends freshness context: `Completed-day cutoff`, reporting timezone, and last refreshed timestamp. The live Trends UI additionally shows `Latest imported day`; report output should not be documented as showing that label unless the report renderer is explicitly extended.
- browser `Insights` report generation loads the dedicated completed-day history on both the Insights and Reports tabs and fails closed until a valid cutoff and reporting timezone are available
- browser `Insights` Trends use the campaign-start-to-cutoff daily rows and their matching 7-day/30-day rollups rather than the shorter Overview daily series
- October 28 local Trends correction: Monthly uses the separately returned calendar-month rows; browser PDFs retain one available point/month, mark partial months, and withhold percentage changes from a zero baseline. Nonzero comparisons use the live shared signed-delta rule without rounding the monthly baseline first. Daily charts use a 30-calendar-day span; rolling charts retain eligible historical windows. Browser and scheduled charts preserve missing-date spacing, avoid joining across gaps, and draw isolated recorded points. Report input/publication guards, scheduled-mode selection, and delivery bookkeeping are unchanged. Deployment validation is pending; this is not Reports recertification.
- browser `Insights` source provenance wraps to show every Spend and Revenue source; browser and scheduled category headings stay with their first finding card
- `Insights` report Trends charts should use the same visual chart contract as the live UI for the data rendered: zero-based y-axis, light gridlines, muted axes, blue line/bar styling, and readable date labels such as `MM-DD` for daily/rolling charts. Scheduled/server output currently renders its supported sessions trend rather than a persisted live dropdown selection.
- downloaded and scheduled `Insights` report output should keep `What to investigate next` aligned with the live section by printing the history-aware intro, grouped findings, data basis, confidence, and `Recommended check:` wording

## Custom Report

Current custom sections:

- `Overview`
- `KPIs`
- `Benchmarks`
- `Ad Comparison`
- `Insights`

Current custom subsection model:

- `Overview`
  - `Summary`
  - `Revenue & Financial`
  - `Campaign Breakdown`
  - `Landing Pages`
  - `Conversion Events`
- `KPIs`
  - specific KPI items only
- `Benchmarks`
  - specific benchmark items only
- `Ad Comparison`
  - `Best Performing / Most Efficient / Needs Attention`
  - `Top Campaigns`
  - `All Campaigns`
  - `Revenue Breakdown`
- `Insights`
  - `Executive Financials`
  - `Trends`
  - `Data Summary`
  - `What to investigate next`

Important meaning:

- custom reports are section-composition reports
- custom reports store report configuration, not frozen analytics values
- actual report values should come from refreshed GA4 tab inputs when the report is generated or sent
- Campaign Diagnostics opens the Reports builder with campaign context and uses the same fixed inputs as the selected Campaign Diagnostics subsection
- Budget & Financial Analysis uses `/outcome-totals.performanceSummary` for aggregate financial values and the compatible `/outcome-totals.budgetPacing` derivative for Budget Position, burn, pacing, and budget guidance; Trend Analysis uses current financial values from `performanceSummary`; GA4-first Performance Summary and Executive Summary use persisted cumulative GA4 traffic plus the shared connected-source financial reader
- campaign-scoped Reports pages show the active client and campaign in the
  sidebar, followed by `Back to Campaign Overview`, which links to
  `/campaigns/<campaignId>`
- campaign-scoped Reports pages should show the active campaign's backend scheduled report cards directly, without Standard Reports, Scheduled Reports, or All Reports tabs, report type filters, result counts, or global/demo reports
- for GA4-first Campaign Diagnostics reports, the metric picker exposes available Users, Sessions, Conversions, Revenue, and CVR; paid-media picker keys remain hidden without a connected main paid-media source. The certified aggregate/report bodies also contained source-backed Spend, ROAS, ROI, and CPA financial outcomes, while Impressions, Clicks, Leads, CPC, CPM, and CTR remained unavailable
- for new Campaign Diagnostics reports, choosing a report type automatically saves that type's full mapped single-page composition; the create screen does not show `Tabs to include`
- for the GA4-first version, Campaign Diagnostics KPI and Benchmark report sections use the campaign-scoped GA4 platform records for row identity, current values, and targets; campaign-level aggregation remains inactive until additional Connected Platforms are enabled
- campaign-scoped scheduled report cards should stay summary-only and should not show connected-source values, KPI/Benchmark row details, generated status pills, or `Includes` configuration details inline
- campaign-scoped scheduled report cards should show edit, `Download latest report`, Pause/Resume, and delete actions
- campaign-scoped Reports pages should not render report-library filters
- report cards should show the saved description when one exists and should not show redundant `Format: PDF` metadata
- campaign-scoped scheduled report card edit actions should reopen the report dialog with saved values prefilled, show `Update Report`, suppress edit-mode first-field autofocus, and keep update disabled until a value changes
- report descriptions in create and edit mode should be capped at 160 characters
- report delete icons should use the shared confirmation dialog before deleting a stored report
- the campaign-scoped Reports page should render stored scheduled report records directly, not hard-coded demo cards, so delete operates on a real report ID
- the campaign-scoped Reports page should show a clear empty state when there are no scheduled report records
- scheduled report cards should keep edit wired to the report dialog and should not show redundant `Scheduled` status pills or settings icons
- scheduled report card `Data Included` should list selected tab labels from the saved `selectedSections` report composition
- scheduled report card `Pause` should disable the backend schedule, persist backend status `paused`, keep the paused report visible without a separate visible Status field, and switch paused cards to `Resume` so users can re-enable the saved backend schedule
- Pause/Resume controls recurring email delivery without deleting the saved report setup
- scheduled report card `Download latest report` should regenerate the report from the latest connected-source values for the saved report type, selected tabs, and selected metrics
- the campaign-scoped top-level `Create Report` action should reset edit state, report type, selected tabs, and selected metric state so it opens an empty create form after prior edits
- existing saved report compositions are not migrated; the composition picker remains available during edit for backward compatibility
- Campaign connected-source data in the create dialog should list connected source names, not internal selectable metric keys
- unscheduled create mode should show `Download Report`, download the selected report sections as a PDF, and create no browser or backend report-library row
- downloaded Campaign Diagnostics subsection PDFs should include content for each selected tab from that subsection's fixed upstream contract, not just the selected tab names
- the current Campaign Diagnostics Executive Summary report composition exposes one `Executive Summary` selection; legacy Executive Summary selection keys normalize to that one composition so retired keys cannot duplicate output
- downloaded Performance Summary PDFs expose one consolidated `performance-summary:overview` composition with Key Outcomes, Campaign Health, Top Priority Action, the default seven-day Recent Movement, and Recommended Actions; legacy Performance Summary keys normalize to this one body, and GA4-first values use the existing UI-aligned Summary/current-financial reader rather than substituting differing `/outcome-totals.performanceSummary` values
- downloaded Budget & Financial Analysis PDFs expose one `financial-analysis:overview` composition matching the current single UI page: Financial Position, Budget & Pacing, conditional Paid Media Efficiency, Allocation & Sources, and Executive Action; legacy Financial selection keys normalize to this one body; one-off, snapshot, and scheduled renders use the same compatible `budget_pacing_v1` Spend derivative as the browser for all budget-specific values and fail closed when it is unavailable
- downloaded Platform Comparison PDFs should include the selected web-tab section structure: Overview, Performance Metrics, Financial Comparison, and Insights exports should each include their major live-tab subsections instead of a generic metric list
- Campaign Diagnostics Trend Analysis reports expose one selectable section: `Executive View` (`trend-analysis:overview`)
- browser and scheduled Trend PDFs use cumulative persisted GA4 traffic for current headline values, `/outcome-totals.performanceSummary` for current financial values, and the source-aware `/trend-analysis` daily rows for the default 30-day chart window; comparisons use the exact date 30 days before data-through and fail closed when compatible history is unavailable
- legacy saved Trend section keys normalize to the single Executive View, preventing duplicate retired-tab content while preserving saved report compatibility
- one-off generated/downloaded Campaign Diagnostics reports should not create a report card, while scheduled reports should appear directly on the campaign-scoped Reports page
- the standalone `/reports` route retains its separate tab shell but fails closed: it does not read or render legacy `marketpulse_reports` browser records and does not expose `Create Report`; Campaign Diagnostics creation and lifecycle actions require campaign context
- the scheduled report card download action should say `Download latest report`, create one immutable server snapshot from the latest required campaign inputs, and download the exact stored PDF artifact
- scheduled Campaign Diagnostics PDFs should build the same latest-value server context before rendering: campaign context, `performanceSummary`, Executive Summary context when an Executive Summary tab is selected, KPI rows when selected tabs need KPI context, Benchmark rows when selected tabs need Benchmark context, and Trend Analysis aggregate only when a Trend Analysis tab is selected
- scheduled create mode should use `Schedule Automated Report`, default to `Daily`, and show `Schedule Report` in the same filled primary button style as `Download Report`
- the report schedule form should create a backend scheduled report record with recipients, schedule time, browser time zone, and saved Campaign Diagnostics report composition
- future work should preserve section-based composition
- top-level custom sections are parent headers, not checkboxes
- `custom` is not offered for new Campaign Diagnostics report creation; legacy saved `custom` reports retain their section and metric picker during edit so stored configurations remain recoverable
- legacy Custom KPI and Benchmark selection remains item-based
- when a legacy Custom edit has no GA4 KPI or Benchmark rows, the picker should show `No KPIs created yet` or `No Benchmarks created yet` instead of leaving a blank list
- legacy picker layout is presentation only; saved report meaning comes from the stored section keys and selected KPI/Benchmark ids

Campaign-scoped Report Type menu:

- `Performance Summary`: `Performance Summary`
- `Budget & Financial Analysis`: `Budget & Financial Analysis`
- `Trend Analysis`: `Executive View`
- `Executive Summary`: `Executive Summary`

`Platform Comparison` is hidden for new campaign-scoped report creation. A legacy saved `platform-comparison` report remains available while it is being edited so its stored configuration is not destroyed.

Custom report output order rule:

- the custom report PDF should print major sections in this order:
  `Overview -> KPIs -> Benchmarks -> Ad Comparison -> Insights`
- within a selected section, the PDF should print the chosen subsections in that section's built-in subsection order
- custom report output should not invent a separate report-only ordering model unless the saved configuration explicitly stores one in the future

## Naming And Description

Both standard and custom reports support:

- report name
- optional description

## Generate And Download Behavior

Current behavior:

- creating a new unscheduled GA4 platform report surfaces a `Generate & Download Report` action so the user can download it immediately
- GA4 platform ad hoc downloads do not create a persistent backend library entry or Standard Reports card
- existing saved report configurations can also be downloaded again from latest page state; the saved-card action awaits generation and shows a visible failure instead of silently continuing
- browser generation accepts only `overview`, `kpis`, `benchmarks`, `ads`, `insights`, and `custom`; an unsupported saved type fails visibly rather than falling back to a plausible report
- custom-report generation should require at least one selected section before download
- the modal should remain open if generation fails so the user can correct the issue

Important meaning:

- ad hoc output and saved report management are related but distinct workflows

## Scheduled Reports

Important current behavior:

- Campaign Diagnostics report scheduling in `client/src/pages/reports.tsx` writes backend scheduled report records through the internal `/api/platforms/campaign_deepdive/reports` compatibility endpoint
- scheduled records persist `scheduleTimeZone`, `scheduleTime`, `scheduleRecipients`, report type, selected tabs, and selected metrics in the saved configuration
- `server/report-scheduler.ts` processes those records alongside platform-level scheduled reports and attaches a generated Campaign Diagnostics PDF
- scheduled Campaign Diagnostics PDF attachments render selected tab body content from latest server-side campaign aggregate inputs, KPI rows, Benchmark rows, campaign context, and trend snapshot inputs; they should not be metadata-only lists of selected tab names
- regression coverage should keep every current Campaign Diagnostics report type and selected tab wired to scheduled PDF body rendering, so new report tabs cannot silently send metadata-only scheduled attachments
- a Custom Report scheduled for `15:00` is interpreted in the saved browser time zone, then processed by the backend scheduler when that time is due

When scheduling is enabled, users can configure:

- frequency: `daily`, `weekly`, `monthly`, `quarterly`
- weekly day
- monthly day: 1st day, 15th day, or last day of month
- quarterly timing: start-of-quarter or end-of-quarter month, plus first day, 15th day, or last day of that month
- time
- email recipients

The UI uses the user's time zone.

Important meaning:

- scheduled delivery timing should be interpreted in the user's saved time zone, not raw server time
- scheduled reports can be paused and resumed so users can temporarily stop recurring email delivery without deleting the saved report configuration
- scheduled GA4 reports must have at least one syntactically valid email recipient when created or updated; unscheduled reports can still be saved without recipients
- the scheduler revalidates recipients before PDF or provider work so an invalid legacy GA4 recipient fails closed
- quarterly scheduling honors the saved day of month for both start and end timing, clamps it to the selected quarter month, and preserves legacy defaults of the first day for start and the last day for end
- scheduled reports are production-visible outputs and must be guarded by campaign/platform ownership checks
- before sending a campaign-scoped scheduled report, the scheduler must verify that the campaign still exists
- if the campaign is missing, the scheduler must not create a report snapshot, recompute GA4 KPI/Benchmark state, generate/send the email, or update report `lastSentAt`
- if the campaign is proven missing, the scheduler should disable only that orphaned report's schedule so it does not keep retrying on future ticks, including when a previous skipped send event already exists
- report test-send must also fail closed when the resolved report has no valid campaign so stale helper-level callers cannot send orphaned reports
- direct report snapshot JSON/PDF routes must verify report access and snapshot/report campaign-platform consistency; PDF reads additionally verify report-type consistency
- GA4 and Campaign Diagnostics snapshot PDF routes return the immutable PDF artifact stored at snapshot creation/send time; a legacy, missing, or invalid artifact fails closed instead of regenerating different bytes from current data
- scheduler report selection must deduplicate report rows by report ID before due checks because the shared report table can be reached through legacy and platform-specific storage paths
- scheduled send events remain the audit/idempotency layer for each `reportId + scheduledKey`
- on the configured production Mailgun path, scheduled report snapshots and `lastSentAt` represent delivery-confirmed artifacts; failed or unconfirmed sends update `report_send_events` only and do not create a misleading sent/downloadable snapshot
- successful GA4 scheduled snapshots persist the exact PDF bytes attached to that send
- scheduled and test-send report emails must include the generated PDF attachment; the email body is delivery scaffolding, not the report content
- report emails should remain plain transactional messages with simple subject/body text and no marketing banner, dashboard CTA, or styled report body because Gmail deliverability rejected the richer report-email payload
- Mailgun/API acceptance is not proof of inbox delivery; when provider delivery events are available, test-send and scheduler diagnostics must distinguish accepted, delivered, failed, and pending delivery states

Deployed scheduled Custom Report validation completed on 2026-08-28 at runtime commit `41ec6015b4aae0090e834294a5355c06fbccaa34`:

- the GA4-first scheduled report ran once for scheduled key `2026-08-28T00:00@Europe/Amsterdam`
- the attached PDF contained real selected Campaign Health body content and the current Users, Sessions, Conversions, and Revenue values, not only section names
- scheduled snapshot `bab08ce3-c647-4bb1-b13b-7e6d1ffc1979` stored the exact attachment (`6798` bytes; SHA-256 `e9806f76c8b93545d93d772a672d4d7b373cc51b8f108ed17a5a3d8121825527`)
- the Mailgun audit recorded a provider response ID, `delivery_status=delivered`, and `delivered_at`; the user confirmed inbox receipt at the only authorized recipient
- the original report schedule was restored, and snapshot, send-event, provider-audit, and `lastSentAt` bookkeeping remained accurate

This evidence certifies only the tested GA4-first source mix and configured Mailgun production path. It does not certify future/disabled sources or other email providers.

## Backend Report Model

The current backend supports:

- campaign-scoped platform report records
- schedule validation
- scheduled email sending
- report snapshots
- scheduled attachment generation

Current implementation detail:

- GA4 reports use `/api/platforms/google_analytics/reports`
- under the hood they currently reuse the shared platform report storage model based on `linkedin_reports`
- active GA4 report library actions should use the platform report routes, not stale campaign-level KPI report routes
- stale campaign-level report route/UI code should not be treated as a current product surface unless a current caller is traced first

## Reports Refresh Pattern

The intended pattern after daily auto-refresh is:

1. `Overview` refreshes first
2. `KPIs`, `Benchmarks`, `Ad Comparison`, and `Insights` refresh from those inputs
3. report outputs reflect that refreshed state when the report is generated, downloaded, or sent

Important meaning:

- reports should not maintain a separate stale analytics copy
- `Reports` sits at the end of the GA4 dependency chain:
  `Overview -> KPIs -> Benchmarks -> Ad Comparison -> Insights -> Reports`
- reports are an output view of the latest refreshed GA4 campaign state
- GA4 report Summary, KPI, and Benchmark traffic values use the saved initial-import boundary through the latest completed reporting day; the configured import depth is not converted into a rolling report window
- GA4 report Overview detail tables use that same fixed initial-import-to-latest-completed-day boundary; the separate Insights analysis window remains independent
- scheduled/server-generated GA4 reports must prove that cumulative boundary from the saved connection and fail closed when it cannot be established
- direct/browser and scheduled/server consumers must not substitute a narrower configured-lookback or rolling total for the cumulative current value
- editing a report changes report configuration, scheduling, and delivery settings; it does not directly edit stored campaign metrics
- generated report cards should not show a `Generated` status pill; generated state is already clear from the generated timestamp and download action

## Current-State Note

The exact deployed `a7271fc18058b6db78a11e88bf79b887abda5f44` boundary is clean-certified for the bounded surface in `GA4/REPORTS_CERTIFICATION_2026-09-21.md`. Exact-current Campaign Breakdown scheduled/server artifact parity is closed. The implementation at this boundary includes:

- ad hoc GA4 downloads are rendered client-side from live GA4 page state
- once the tab inputs are refreshed, on-demand GA4 downloads reflect the refreshed values
- scheduled report storage, snapshots, and email sending are real backend features
- server-side scheduled/test-send GA4 PDF generation now exists for:
  - `Overview`
  - `KPIs`
  - `Benchmarks`
  - `Ad Comparison`
  - `Insights`
  - `Custom`
- `Custom` server-side rendering reuses those same section renderers and respects the saved selected sections/subsections
- standard-template and custom-report PDFs should now be evaluated for section parity against the live tab, not against older lightweight cover-page output
- report delete status now reflects whether a row was actually deleted
- manual GA4 snapshot creation uses the shared report PDF builder and stores the resulting immutable PDF artifact
- direct GA4 snapshot PDF downloads return that stored artifact byte-for-byte; they do not rerun preflight or regenerate from later campaign state, and legacy snapshots without a valid artifact return `422`
- scheduled delivery skips or fails closed when a campaign-scoped report no longer has a valid campaign
- scheduled delivery deduplicates report rows before due checks
- scheduled report email delivery uses the configured email provider detected at send time; if Mailgun API credentials are present, scheduled reports use the Mailgun HTTP API instead of falling back to unauthenticated SMTP
- platform report test-send uses the same ownership guard and Mailgun HTTP API-compatible configuration path as scheduled report delivery
- scheduled/test-send report emails use a plain transactional `MimoSaaS report attached` payload and attach the generated PDF as the primary report artifact
- platform report test-send verifies Mailgun delivery status when the provider exposes events and returns failure when the provider later rejects the accepted message
- scheduled send events keep one audit/idempotency row per `reportId + scheduledKey`; successful rows must not display stale errors from earlier failed email audit rows
- a stale failed scheduled send with no `sentAt` can retry once after the underlying provider issue is fixed; if that retry fails, it is marked as a retry failure and does not loop every scheduler tick
- GA4 report validation passed across the consolidated focused regressions, TypeScript check, production build, exact-current owner-authenticated CRUD/manual-artifact validation, exact-current Campaign Breakdown server artifact parity, and an explicitly authorized natural scheduled send with immutable attachment parity, provider-delivered evidence, and user-confirmed resend receipt

Important caveats:

- saved report configurations do not have their own recompute job
- the current `Ad Comparison` report output reflects the current GA4 comparison implementation, which is campaign-row comparison rather than true ad/creative-level reporting
- the shared scheduler and report-link helper still contain legacy LinkedIn-oriented infrastructure details
- Campaign Diagnostics scheduled report visibility, campaign scoping, lifecycle actions, immutable artifacts, and the standalone fail-closed surface were certified for their exact historical runtime in `CAMPAIGN_DEEPDIVE_REPORTS_CERTIFICATION_2026-09-21.md`; this does not carry forward to current report presentation or broaden the separate GA4 Reports certificate
- The exact-current natural Benchmark send/resend packet is user-confirmed for its recorded recipient and attachment. The first provider-marked-delivered attempt was not observed in the inbox and is not counted as inbox evidence. Future recipients, scheduled slots, provider behavior, and report variants require their own runtime evidence
- provider acceptance alone must not be shown to users as successful delivery when the provider subsequently reports a failed delivery event

## Report Library Meaning

The report list should be treated as a library of saved report configurations and scheduled reports.

It should not be treated as a historical archive of every ad hoc report ever generated and downloaded.
