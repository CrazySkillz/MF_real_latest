# Performance Summary target response validation

## Scope and root causes

The read-only Colombian_Coffee_365 audit found correct live values at revision `69324b5bfd47b59763d81ff140761006a832cd20`, but reproduced two failures in isolated browser responses:

1. Performance Summary validated target lists only as objects with IDs. A malformed Revenue KPI name reached the Top Priority Action React child and crashed the section.
2. `Number(null)` converted missing Overview Conversions to zero before the finite-number availability check. Campaign Health and Recommended Actions then treated that zero as verified.

## Localized correction

`client/src/pages/campaign-performance.tsx` now uses the existing shared `isValidGA4TargetList` at both KPI and Benchmark query boundaries. Invalid, duplicate or wrong-scope rows enter the existing list error state; valid rows are returned unchanged. The existing read cadence and focus recheck recover after a valid response.

The conversion scoring input accepts only finite, nonnegative numeric values or nonempty numeric strings. Missing values, booleans, objects and invalid numbers remain unavailable. Recorded zero and fractional conversion credit remain valid. The existing complete-inventory gate withholds a health percentage and Top Priority Action when Conversions cannot be verified; the recommendation identifies the unavailable input instead of asserting zero.

No endpoint, storage, schema, target definition, calculation formula, financial input, provider-refresh or schedule implementation is changed. The Revenue KPI remains €40.50 against €70; the Conversions Benchmark remains 1 against 3. Their normal Health result is 0% Critical (0 of 2 on track); Revenue remains the KPI-first Top Priority Action.

## Validation and release boundary

- Regression tests exercise actual query functions, malformed and cross-scope records, duplicate IDs, missing/invalid conversions, valid zero/fractional values, and unchanged session conversion-rate propagation.
- Isolated desktop component replay uses saved live responses, blocks all external requests, and covers the reproduced failures, normal results, Benchmark fallback, all-targets-met, source/list failure and recovery.
- Release evidence is kept in `audit-temp/performance-targets-fix-20261202`: exact deployed baseline and limited diff, tests/typecheck, browser replay, read-only before/after campaign fingerprints, startup simulation with provider execution blocked, and unchanged schedule/config checks.
- No existing data repair is needed: the audit found no malformed live records or persisted false zero. Both defects were browser response handling failures.

This is a bounded fix for the two audited response failures. It does not certify target lifecycle mutations, Reports, alert delivery, future provider publications, other source mixes or all Campaign Diagnostics sections.
