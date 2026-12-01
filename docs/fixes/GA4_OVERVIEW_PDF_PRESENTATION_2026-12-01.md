# Overview PDF presentation — 1 December 2026

The browser Overview PDF used a separate two-column metadata block instead of the website's scope header. It omitted Client and imported dates and rendered the serialized campaign filter. It also repeated date, schedule, user-count and provisional notes that the user requested removed.

Both browser and server-generated Overview PDFs now show Client, Campaign, GA4 Property ID, Property Campaigns and Property imported dates. The browser uses the same values as the website; server reports use the saved report publication and an owner-scoped client lookup. Custom PDFs that include Overview use the same presentation. Other standalone report headers remain unchanged.

The requested normal-status notes and Performance Overview heading are removed. The website no longer renders the pending-refresh message. Failed, overdue, in-progress and retained-data warnings remain; financial publication validation and all calculations are unchanged. A server PDF still distinguishes native GA4 coverage from a different financial-source cutoff when applicable.

Validation covers actual saved-data browser downloads for all six report types, PDF rendering, full landing-page output, client ownership, current-day saved publications, genuine refresh warnings, incompatible publication rejection and unchanged financial values. Live release checks compare saved campaign data and schedule settings before and after deployment without fetching GA4. Scheduled delivery and inbox receipt are outside this presentation change.
