# GA4 report download date alignment — 1 December 2026

## Root cause and scope

The live browser at `21b838d84319ab8dbae5df16abc396f7d6208399` requested `/ga4-to-date` without an end date. After midnight in the campaign's reporting timezone, the route default advanced to 1 December while Colombian_Coffee_365's synchronized Overview and financial publication still ended on 30 November. The route returned 503 and the unchanged report financial-alignment guard correctly rejected the inconsistent inputs. The earlier report repair's browser replay used a fixed 30 November clock and missed this boundary.

Source trace: the ordered refresh persists `ga4_overview_snapshots` and the financial snapshot; `/ga4-daily` exposes `latestStoredDailyDate`; the page derives `ga4OverviewExpectedEndDate`; `/ga4-to-date` validates the exact campaign, property, import start, requested end and currency against the saved snapshot; `downloadGA4Report` verifies that the financial window and amounts agree before generating a PDF. No persisted data loss or repair is involved.

## Correction

Only the existing browser financial query changes. Real properties wait for the saved end date, include it in the query key, and send it as `endDate` with `readOnly=1`. This also prevents an old-date request racing a newer publication from falling through to a provider query. A changed publication gets a distinct cache key. The explicit `yesop` demo path retains its existing request semantics.

The report guard, calculations, response contracts, server readers, imports, report saves, schedules and storage are unchanged. Overview, financial KPI inputs, Campaign Comparison, Insights and browser reports share the corrected saved totals. Server-generated/scheduled reports are not modified. KPI and Benchmark tabs retain their independent loading/recovery behaviour while the financial query waits for the saved date; the existing delayed-publication browser regression covers this interaction.

CI source assertions now expect the dated financial query. The Comparison certification gate's obsolete wording marker is aligned with the existing property-imported-dates copy, including its marker-removal negative test; its UNVERIFIED status, evidence requirements and certification checks are unchanged.

## Evidence and limits

- Regression test executes the page's actual query configuration: pre-midnight, post-midnight and delayed-refresh dates; date/campaign/property/currency cache isolation; missing-date gating; demo behavior; failed-read and reconnect rejection. Five cases fail against the old query and pass with the correction.
- 345 targeted tests pass, including report preflight guards, publication transitions, saved readers and financial integration negative cases.
- A live authenticated audit browser reproduced the original failure. Overriding only its financial request to the exact saved end date generated the combined Custom Report successfully, with no failed requests or campaign mutations. Supporting channel requests were read-only; no GA4 refresh or report send was triggered.
- The saved period remains 20 November 2025–30 November 2026: 133 Sessions, 11 distinct Users, 1 Conversion and EUR 40.50 Revenue.
- Release evidence is kept under `audit-temp/reports-alignment-fix-20261201/`: exact source diff, browser artifacts, tests, read-only before/after fingerprints, startup/recovery preflight, service settings and scheduler verification.

Deployment acceptance requires repeating the live download without a request override and comparing all five campaigns' saved values, financial records, refresh work and schedule settings. Passing this correction does not certify every report lifecycle or actual scheduled email delivery.
