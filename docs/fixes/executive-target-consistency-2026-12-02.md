# Executive Summary target consistency

## Root cause and corrected boundary

The Executive Summary page accepted independently fetched targets and totals once all requests finished. It checked the trajectory against current totals, but not the KPI/Benchmark assessment. An older Revenue KPI value could therefore remain below target while the funnel and recommendation evidence displayed newer Revenue.

Target queries now depend on the accepted outcome response's update timestamp. For GA4-only campaigns with evaluated targets, the existing executive-summary response additionally carries its imported reporting window, campaign filter, timezone and currency. Before committing a view, the page checks these against the authoritative current window and checks each evaluated target's current value against the corresponding available total (including the existing percentage precision). It does not recompute or overwrite goals. Inconsistent responses follow existing error/Retry behavior and retain the prior coherent view.

This scoped equality check applies only when GA4 is the sole main connected platform, including its financial child sources. Mixed-platform targets are not compared to campaign-wide totals; those pages still gain dependent target re-fetching but are not certified by the GA4-only equality guard. Empty-target behavior is preserved.

## Paths and files

- `server/routes-oauth.ts`: same campaign-access-guarded Executive Summary read, same saved source/target resolution; optional `ga4TargetWindow` response metadata only. No new storage read/write or provider request.
- `client/src/pages/executive-summary.tsx`: validate the target/date/value combination and key target reads to the current outcome response. Existing stable-view, Retry and access-loss behavior retained.
- `server/executive-summary-recovery.test.ts`: real component/browser reproduction of stale target responses on same-day and next-day updates, recovery once target evidence matches, and scope/value boundary tests.

No calculation, target, currency conversion, attribution, financial source, scheduler, refresh, report or storage logic is changed. The new response field is additive and existing response fields keep their meanings.

## Validation boundary

Focused tests include aligned and stale Revenue/Conversions targets, zero values, numeric precision, missing window, wrong dates/filter/currency/timezone, unavailable totals, imported financial value alignment, mixed-platform non-substitution, empty goals, request ordering, first-load errors, stale recovery and access loss. Current saved-data reconciliation and release fingerprints are recorded in `audit-temp/executive-target-consistency-20261202/`.

The current campaign values must remain 133 Sessions, 11 distinct Users, 1 Conversion, €40.50 Revenue, Revenue KPI €70 and Conversions Benchmark 3. No provider refresh is authorized. Live financial-source mutation lifecycles, mixed-platform target equality and Reports remain outside this fix's certification boundary.
