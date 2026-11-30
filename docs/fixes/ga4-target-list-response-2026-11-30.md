# GA4 KPI and Benchmark list response validation

## Confirmed cause and localized fix

The campaign-scoped KPI and Benchmark GETs returned parsed JSON without
checking the response container. A successful HTTP response containing an
object, null or primitive was converted to an empty array by the UI fallback,
while the query remained successful. This falsely showed a verified empty list.

Both existing query functions in `client/src/pages/ga4-metrics.tsx` now reject
non-array responses. Cold failures use the existing unavailable/error state;
failed rereads retain the existing stale-list disclosure. Genuine empty arrays
and populated arrays are returned unchanged. This correction validates the
list container, not every field of a populated target record.

No endpoint, storage method, row contract, calculation, target, notification,
provider request, schedule or global query behavior changes. The existing GET
routes verify campaign access and read exact campaign/platform rows; the GA4
branch does not trigger the other platforms' recomputation hooks.

## Validation and boundaries

`server/ga4-target-list-response.test.ts` executes the actual query functions.
It covers malformed success containers, valid empty/populated lists, encoded
campaign scope, HTTP failures and invalid JSON. Fourteen rejection cases failed
before correction. Adjacent KPI/Benchmark tracker and Insights list-error
regressions are included in the focused check.

The isolated desktop replay uses the actual page and saved responses from
Colombian_Coffee_365. It tests delayed, failed, denied and malformed list reads,
including a malformed reread of a cached empty list, followed by recovery.
No production outage or GA4 refresh is induced. Live empty-state checks verify
zero counts, unavailable average progress, Create/Cancel controls and no writes.

Release verification compares saved campaign/financial rows and schedule
settings before and after deployment. Configured-target create/edit/delete,
alerts, emails, reports and provider lifecycles remain separate validation.
This is a bounded list-response correction, not whole-tab certification.
