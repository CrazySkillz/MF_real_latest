# Accuracy monitor saved-data reader repair

Scope: monitor service only. Neither app, GA4 data, provider refresh logic, calculations, financial values nor schedules are changed.

## Root cause and traced path

The live application replay patch replaced the monitor's `server/storage.ts` with the live application's version. This deleted the monitor-only `getLiveNumberCheckSnapshot` method. The source phase then caught the missing-method error as `CAMPAIGN_READ_UNVERIFIED`; its absent fingerprint also blocked the output phase with `SOURCE_INPUT_FINGERPRINT_UNVERIFIED`.

Traced path: unchanged Render cron -> `check-hosted-monitors.ts` -> enrolled campaign configuration -> `check-live-number-run.ts` -> hash-verified application replay -> `check-live-numbers.ts` -> storage snapshot -> stable source fingerprint -> `check-live-number-outputs.ts` before/after snapshot checks. Enrollment uses the original monitor storage and was already working.

## Minimal correction

Append a patch restoring only the existing snapshot method and its interface signature to the live replay storage; update that file's expected after-hash. The method is identical to the original monitor reader. It retains campaign/client ownership joins, deleted-campaign exclusion, unambiguous hash resolution, 21 campaign-scoped tables, deterministic ordering, the 10,000-row fail-closed limit, and a repeatable-read/read-only transaction. All application storage code otherwise remains byte-identical to the previous pinned replay. Test-app replay, revision references, cron/start/build commands and schedules are unchanged.

Changed release files: the live replay patch and manifest, `server/monitor-snapshot-replay.test.ts`, and this evidence note. No application branch changes.

## Validation and limits

- Regression first: the actual live patch reproduced the missing reader before correction.
- The new regression materializes both current live and test patches and executes their exact reader method. It covers sorted scoped reads, invalid/missing/ambiguous scope, missing ownership and input overflow.
- Focused monitor regression packet: 112 tests passed.
- Direct read-only database verification: all 7 live and 5 test active campaigns returned 21 tables, passed scope validation and retained identical before/after fingerprints. Unknown/malformed campaign hashes failed closed. No provider requests were made.
- Before/after checks compare saved rows in 13 tables across 36 live-database campaigns, financial data, report schedules/history, service environment hashes, app revisions and scheduler anchors. Final deployment receipts are retained in the local `audit-temp/monitor-reader-20261129` evidence directory.
- Full provider comparisons and generated report-output audits are not rerun by this repair. Existing unresolved accuracy findings remain findings; no failure is converted to a pass or suppressed. This repairs the data-read path, not a certification of every analytics output.
