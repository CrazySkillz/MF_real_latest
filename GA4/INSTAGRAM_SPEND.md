# Instagram spend in GA4 Total Spend

## Scope and user journey

Total Spend → Add spend source shows Instagram before Google Ads. Instagram connects through the existing Meta OAuth application with `ads_read`. The user chooses an accessible active Meta ad account, loads its campaigns, selects the campaigns belonging to this application campaign, and imports spend. Only Instagram publisher placements are accepted. Facebook, Messenger and Audience Network spend are excluded.

This is a GA4 financial source, not a new Connected Platform. It uses `instagram_connections` with `spend_only=true`, encrypted tokens, and `ga4_instagram_spend_v1`; a separate existing Instagram Connected Platform is preserved and blocks this connection. The source uses the existing `ad_platforms` spend contract, GA4 context, and dated spend records. No schema migration or new schedule is required.

## Dates, money and completeness

- The initial start is the saved GA4 import start. Edits and refreshes retain that source start. The end uses the application's existing GA4 reporting cutoff, including the current day when current-day reporting is enabled. Recent provider figures can change on subsequent scheduled reads.
- Account currency and canonical account time zone must match the campaign; no exchange-rate conversion or cross-zone allocation is invented.
- Meta v27 account Insights is requested by campaign, day and `publisher_platform`, filtered to Instagram and the selected campaign IDs. All pages are consumed using validated cursors; next-page URLs are never followed. Annual history is split into contiguous bounded requests. Requests, pages, rows, dates and amounts have explicit limits.
- Every returned fact must match the account currency, selected campaign, requested day and Instagram placement. Invalid/missing fields, duplicate facts, failed pages and incomplete pagination fail the whole import. Complete successful empty dates become zero; failed reads never become zero.
- Spend uses integer-cent accumulation and is saved as decimal money. The server fetches authoritative provider amounts again on Save; client-provided totals are ignored.

## Lifecycle and isolation

- OAuth state is signed, expires, and binds campaign plus authenticated actor. The callback returns an encrypted short-lived account-selection authorization and does not save a connection or spend. Selection verifies the actor, campaign, expiry, allowed account, live account status and currency before storing credentials.
- Preview reads provider data without writes. Save atomically replaces only this campaign/source's dated records and configuration, checking the unchanged connection, owner, currency, time zone and source mapping. Concurrent removal, reconnection or edits fail closed. Existing spend sources and other campaigns are preserved.
- Reconnect/Change account lists all authorized Meta ad accounts. A different account is previewed before any change, and Update campaign replaces that source's account and dated spend records in one transaction. Reconnecting the same account retains the source. A second active Instagram spend source for the campaign is rejected.
- Editing uses the existing source pencil and restores the selected IDs. Generic source removal uses the existing campaign/context-scoped deletion. Disconnect explicitly removes only that campaign's Instagram spend source, rows and spend-only connection, then recomputes existing financial outputs.
- Existing GA4 financial refresh work uses the saved source ID and selection under its lease and mapping checks. The independent Instagram platform scheduler skips spend-only connections. No schedule frequency, anchor, time zone or existing campaign configuration changes.
- Totals, Insights, KPIs/Benchmarks, Diagnostics and reports consume the existing spend records/publication flow. Instagram is admitted to the existing Insights financial-source validator alongside Google Ads; unrelated source handling and calculations are unchanged.

## Evidence and limits (2026-12-03)

A real CC_test import saved EUR 0.63 and 367 dated records, but Total Spend retained its prior unavailable snapshot because the durable financial recovery allowlist admitted Google Ads and excluded Instagram. Recovery now accepts only the matching campaign/account/connection with the Instagram spend-only v1 contract; unrelated platforms and mismatched connections remain excluded. Startup also recognizes the exact queued financial-work scope, preventing an unnecessary native GA4 bootstrap while that saved-input publication is pending. No source records, calculations or schedules are changed by these guards.

Both failures were reproduced in isolated PostgreSQL tests. Recovery, ownership, source isolation, unsupported mappings, wrong owner and future-slot checks pass. A read-only live preflight executed the saved-input selection and reconciliation with provider calls blocked: spend EUR 0.63, revenue EUR 411.25, native GA4 revenue EUR 211.25, and zero GA4 rows fetched or upserted. Release evidence is retained in `audit-temp/instagram-spend-display-20261203`; natural provider refresh and external-customer Meta approval remain separate checks.

The first real authorization exposed an unnecessary `business` field in the shared ad-account read, which Meta rejects without `business_management`. Instagram spend now reads only account identity, name, status, currency and time zone with its existing `ads_read` scope. Account selection and preview/save/scheduled reads use this narrow request; the legacy Meta account request is unchanged. The permission regression reproduces the rejection and verifies successful spend reads without broadening permissions. Real authorization and amount reconciliation still require a connected user account.

Focused provider/route tests exercise publisher filtering, annual windows, pagination, invalid facts, currency/time-zone mismatches, authorization scope, source identity, provider failures and scheduled ownership. Isolated PostgreSQL tests exercise atomic replacement, stale-input rejection, source isolation, encrypted credentials, disconnect and rollback. Desktop tests execute the actual wizard with intercepted HTTP to check order, Back, edit selection, save, disconnect cancellation and preview error recovery. Existing Google Ads and spend publication tests cover adjacent behavior.

Release and live unchanged-data/schedule evidence is recorded in `audit-temp/instagram-spend-20261203`. No live Instagram account is selected or imported by these checks. Real Meta account authorization, permissions/app-review availability, actual provider amount reconciliation and a natural scheduled refresh remain to be verified after a user connects an account. Passing fixture tests does not certify those external paths.
