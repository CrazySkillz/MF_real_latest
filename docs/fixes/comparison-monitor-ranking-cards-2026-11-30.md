# Campaign Comparison monitor ranking cards

The live screen intentionally replaced Total Sessions, Total Users, Total
Conversions and Overall Conversion Rate with highest/lowest revenue, conversion
rate and verified units cards. The browser monitor still looked for the retired
totals and returned four `unverified` warnings for absent labels.

`scripts/live-number-browser-checks.ts` now derives independent ranking
expectations from the existing saved-input campaign rows and checks all current
cards after each of the five metric selections. Checks cover exact campaign
names, ties, raw-value ranking before currency rounding, displayed currency and
precision, supporting sessions, unavailable states, and card presence/counts.
Quantity requires the saved itemsPurchased/sessionCampaignName receipt for the
same campaign, property, full imported dates and exact campaign set, with safe
nonnegative integer quantities. Missing/unverified quantities require hidden
units cards; they are not inferred from conversions.

The contract is selected from the pinned replay source, not from DOM presence.
The older pinned test app retains its existing total-card checks. Existing
chart, provider, report and other-section checks remain unchanged. No application
code, saved values, credentials, schedule, or provider-refresh path is changed.

Validation: focused unit/browser negative cases in
`server/live-number-card-browser.test.ts`, neighboring monitor regressions, and
guarded read-only live checks using Colombian_Coffee_365's saved annual period.
All six cards match across five metric selections. Deliberately wrong currency,
value, campaign, tie, sessions, units, missing/hidden/duplicate cards and invalid
quantity scopes fail. Before/after campaign and schedule hashes are retained in
the local release receipt. The next normally scheduled full provider comparison
remains a separate check; this change does not manually run it or certify Reports.
