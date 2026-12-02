# Verified initial-import status

CC_test's 2 December import completed with verified daily/Overview data and an atomically saved €211.25 financial snapshot. The normal daily endpoint correctly returned `current`, but the lightweight status endpoint required a scheduled Executive Summary alignment marker, returned `delayed`, and caused Insights to show a stale-financial warning. Initial activation intentionally does not create that scheduled-report marker.

The status endpoint now uses the existing read-only `getCompletedGA4InitialImportState` verifier when no scheduled marker exists. That verifier checks the latest work, completed status, campaign ownership/configuration, property/date scope, provider verification receipts and hashes of the saved daily/Overview data. The existing publication-version check rejects concurrent changes. Later failed, running or overdue refreshes retain their prior status behavior.

Initial-import evidence affects freshness only: it does not produce a publication token, scheduled-report readiness, snapshots, provider requests or database writes. Existing scheduled markers retain precedence. No metric, source, target, attribution, calculation, schedule or report behavior is changed.

Paths: campaign access guard → existing `ga4-daily?statusOnly=1` route → existing read-only initial-import verifier → existing refresh-status resolver → unchanged Insights financial-state rendering.

Validation records are in `audit-temp/cc-test-initial-status-fix-20261202/`: reproduced old behavior, focused route/UI-state/report/recovery regression checks, verification-receipt negative cases, deployed saved-data checks and before/after campaign/schedule fingerprints. This is a bounded status correction; it does not certify all financial-source lifecycle paths or Reports.
