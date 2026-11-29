# Preserve historical Users in live monitor verification

Colombian_Coffee_365's scheduled check independently matched all 731 saved
historical Users totals. It nevertheless reported 368 missing rows because
the monitor removed verified seven-day periods from a temporary publication
before the newer shared verifier requested those periods again.

The live application's pinned monitor replay now preserves the complete
publication. Separate seven-day checks, property/date scope validation,
missing/duplicate/invalid-row guards and numeric comparisons remain active.
The legacy test-app replay is unchanged: its shared verifier still requests
legacy comparison periods and needs the existing separate seven-day check.

Runtime change: three lines in `checkRollingUsersWindows` within the existing
`monitor-current-day-ga4-empty-tail.patch`, with an exact before/after hash
added to that replay manifest. No app runtime, stored data, provider query,
enrolment, scheduled time or deployment reference is changed.

`monitor-historical-users-replay.test.ts` materializes both real replay
variants and runs their actual provider-check orchestration and shared
verification functions with offline provider responses. It covers full-year
history, preserving the input bytes, changed/missing/duplicate/invalid and
unexpected windows, wrong property scope, and incorrect 30-day/calendar-month
totals. Existing legacy rolling-Users and snapshot-reader tests remain intact.

Before deployment, require exact-revision CI and replay validation. After
deployment, verify the deployed commit, unchanged campaign-value fingerprints,
unchanged app versions and schedule/configuration fingerprints, and a normal
monitor run. A run outside the provider-comparison window is only a smoke
check; it does not certify unrelated monitor findings or whole-app accuracy.
