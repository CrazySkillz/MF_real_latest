import { build } from "esbuild";
import { chromium, expect as browserExpect } from "@playwright/test";
import { describe, expect, it } from "vitest";

describe("GA4 publication in the rendered page", () => {
  it("updates an open page after completion, retains failed data, and pauses hidden polling", async () => {
    const bundle = await build({
      stdin: { contents: `import React from 'react'; import {createRoot} from 'react-dom/client';
        import {QueryClientProvider, focusManager} from '@tanstack/react-query';
        import {TooltipProvider} from './client/src/components/ui/tooltip';
        import {createAppQueryClient} from './client/src/lib/queryClient'; import Page from './client/src/pages/ga4-metrics';
        const queryClient = createAppQueryClient();
        if (location.search.includes('cached=1')) {
          queryClient.setQueryData(['/api/campaigns', 'a', 'ga4-daily', 30, '123', 'EUR'], {success:true, propertyId:'123', refreshIsStale:true, overviewTotals:{sessions:2977,users:2978,conversions:262,revenue:65659.50}, data:[]});
          queryClient.setQueryData(['/api/campaigns', 'a', 'ga4-publication-status', '123'], {success:true, campaignId:'a', propertyId:'123', publicationToken:null, refreshStatus:'failed'});
        }
        window.testFocus = value => focusManager.setFocused(value);
        window.testCurrency = currency => queryClient.setQueryData(['/api/campaigns', 'a'], current => ({...current, currency}));
        window.testRefreshPublication = () => queryClient.invalidateQueries({queryKey: ['/api/campaigns', 'a']});
        window.testRefreshStatus = () => queryClient.invalidateQueries({queryKey: ['/api/campaigns', 'a', 'ga4-publication-status']});
        window.testPublicationStatus = () => queryClient.getQueryData(['/api/campaigns', 'a', 'ga4-publication-status', '123']);
        window.testRefreshGoals = () => Promise.all(['kpis','benchmarks'].map(kind => queryClient.invalidateQueries({queryKey: ['/api/platforms/google_analytics/'+kind, 'a']})));
        createRoot(document.getElementById('root')).render(<QueryClientProvider client={queryClient}><TooltipProvider><Page /></TooltipProvider></QueryClientProvider>);`,
        loader: "tsx", resolveDir: process.cwd() },
      bundle: true, write: false, platform: "browser", format: "iife", jsx: "automatic",
      define: { "process.env.NODE_ENV": '"test"', "import.meta.env": "{}" },
      plugins: [{ name: "isolate-unrelated-auth-and-setup", setup(builder) {
        builder.onResolve({ filter: /^@\/(components\/layout\/(navigation|sidebar)|lib\/clientContext|components\/(GA4ConnectionFlow|AddSpendWizardModal|AddRevenueWizardModal))$/ }, args => ({ path: args.path, namespace: "fixture" }));
        builder.onLoad({ filter: /.*/, namespace: "fixture" }, args => ({ contents: args.path.endsWith("clientContext")
          ? "export const useClient = () => ({clients: []});"
          : args.path.includes("layout/") ? "export default function Stub(){return null}"
          : args.path.endsWith("AddSpendWizardModal") ? "export function AddSpendWizardModal(props){window.testSpendSaved=props.onProcessed;return null}"
          : args.path.endsWith("AddRevenueWizardModal") ? "export function AddRevenueWizardModal(props){window.testRevenueSaved=props.onSuccess;return null}"
          : `export function ${args.path.split("/").at(-1)}(){return null}`, loader: "js" }));
      } }],
    });
    const browser = await chromium.launch({ headless: true });
    const context = await browser.newContext({ viewport: { width: 1400, height: 1050 }, serviceWorkers: "block" });
    const page = await context.newPage();
    const errors: string[] = []; const requests: string[] = [];
    page.on("pageerror", error => errors.push(error.message));
    let generation = 1; let failDaily = false; let failStatus = false; let incomplete = false;
    let nextScheduledCheck = "2026-10-18T18:00:00.000Z";
    let day = "2026-10-17";
    let campaignCurrency = "EUR"; let financialCurrency = "EUR"; let financialRevenue: number | undefined; let failNative = false;
    let conversionCredit: number | undefined;
    let financialPublished = false;
    let provisional = false; let publishedProxy = 200; let confirmedCRM = 0;
    let financialRequests = 0;
    let spendEvidence: { amount: number; sources?: any[]; campaignId?: string } | undefined;
    const updatedAt = () => `${day === "2026-10-17" ? "2026-10-18" : "2026-10-19"}T${generation === 1 ? "06" : "12"}:06:00.000Z`;
    const totals = () => ({ sessions: generation === 1 ? 2977 : 3100, users: generation === 1 ? 2978 : 3101, conversions: conversionCredit ?? (generation === 1 ? 262 : 275), revenue: financialRevenue ?? (generation === 1 ? 65659.50 : 68000), engagedSessions: 2200, engagementRate: 0.724, pageviews: 4100 });
    let releaseFinancial: (() => void) | undefined;
    let waitFinancial: Promise<void> | undefined;
    let releaseInitialStatus: (() => void) | undefined; let releaseInitialDaily: (() => void) | undefined;
    let waitInitialStatus: Promise<void> | undefined; let waitInitialDaily: Promise<void> | undefined;
    await page.clock.install({ time: new Date("2026-10-18T12:20:00Z") });
    await context.route("**/*", async route => {
      const request = route.request(); const url = new URL(request.url());
      if (url.hostname !== "ga4-fixture.test") { errors.push(`Unexpected host: ${url.hostname}`); await route.abort(); return; }
      if (url.pathname === "/fixture.js") { await route.fulfill({ contentType: "application/javascript", body: bundle.outputFiles[0].text }); return; }
      if (!url.pathname.startsWith("/api/")) { await route.fulfill({ contentType: "text/html", body: '<html><body><div id="root"></div><script src="/fixture.js"></script></body></html>' }); return; }
      requests.push(`${request.method()} ${url.pathname}${url.search}`);
      if (request.method() !== "GET") { errors.push(`Unexpected mutation: ${request.method()} ${url.pathname}`); await route.abort(); return; }
      let data: any = { success: true }; let status = 200;
      const property = { propertyId: "123", propertyName: "Local fixture", isPrimary: true, lookbackDays: 30 };
      if (url.pathname === "/api/campaigns/a") data = { id: "a", name: "Local GA4", currency: campaignCurrency, status: "active", reportingTimeZone: "Europe/Amsterdam", ga4CampaignFilter: '["search"]', createdAt: "2026-09-04T00:00:00Z" };
      else if (url.pathname.startsWith("/api/ga4/check-connection/") || url.pathname.endsWith("/ga4-connections")) data = { success: true, connected: true, connections: [property] };
      else if (url.searchParams.has("statusOnly")) {
        if (waitInitialStatus) await waitInitialStatus;
        data = { success: !failStatus, campaignId: "a", propertyId: "123", publicationToken: incomplete ? null : `p${generation}`, refreshStatus: incomplete ? "running" : "current",
          nextCheckAt: incomplete ? new Date(await page.evaluate(() => Date.now()) + 60_000).toISOString() : nextScheduledCheck };
        if (failStatus) status = 503;
      } else if (url.pathname.endsWith("/ga4-daily")) {
        if (waitInitialDaily) await waitInitialDaily;
        data = { success: !failDaily, propertyId: "123", startDate: "2026-09-18", overviewStartDate: "2026-09-04", endDate: day, dataThroughDate: day, latestStoredDailyDate: day, historyDataThroughDate: day, reportingTimeZone: "Europe/Amsterdam", lastUpdated: updatedAt(), lastCompletedRefreshAt: updatedAt(), refreshStatus: "current", refreshIsStale: false, overviewTotals: totals(), data: [{ date: day, ...totals() }], refreshScheduleHours: [8, 14, 20], refreshScheduleMinute: 0, refreshScheduleTimeZone: "Europe/Amsterdam" };
        if (failDaily) status = 503;
      } else if (url.pathname.endsWith("/financial-daily-snapshot")) {
        financialRequests++;
        if (waitFinancial) await waitFinancial;
        data = { success: true, snapshot: { campaignId: "a", reportingDate: day, recordedAt: updatedAt(), metrics: { financialDaily: { currency: financialCurrency, currentValueWindow: { startDate: "2026-09-04", endDate: day, reportingTimeZone: "Europe/Amsterdam" }, inputs: { revenue: { available: true, value: financialRevenue ?? totals().revenue }, spend: { available: false }, conversions: { available: true, value: totals().conversions } } } } } };
        if (!financialPublished) data.snapshot = null;
      } else if (url.pathname.endsWith("/ga4-breakdown")) data = { success: true, propertyId: "123", startDate: "2026-09-04", endDate: day, lastUpdated: updatedAt(), totals: totals(), rows: [{ campaign: "search", campaignName: "search", ...totals(), sessionKeyEventRate: 0.088 }], revenueWindow: { source: "ga4", startDate: "2026-09-04", endDate: day }, meta: { currencyCode: "EUR" } };
      else if (url.pathname.endsWith("/ga4-to-date")) data = { success: true, propertyId: "123", startDate: "2026-09-04", endDate: day, currencyCode: "EUR", revenueMetric: "totalRevenue", totals: totals() };
      else if (url.pathname.endsWith("/ga4-conversion-events")) data = { success: true, propertyId: "123", startDate: "2026-09-04", endDate: day, lastUpdated: updatedAt(), rows: [{ eventName: "purchase", conversions: totals().conversions, eventCount: totals().conversions, users: 250 }] };
      else if (url.pathname.endsWith("/ga4-landing-pages")) data = { success: true, propertyId: "123", startDate: "2026-09-04", endDate: day, lastUpdated: updatedAt(), rows: [] };
      else if (url.pathname.endsWith("/platforms/google_analytics/kpis")) data = [{ id: "k-a", name: "Sessions target", metric: "sessions", currentValue: String(totals().sessions), targetValue: "4000", unit: "number", platformType: "google_analytics", category: "traffic", status: "active", campaignId: "a", timeframe: "campaign-to-date", alertsEnabled: false }];
      else if (url.pathname.endsWith("/platforms/google_analytics/benchmarks")) data = [{ id: "b-a", name: "Sessions comparison", metric: "sessions", currentValue: String(totals().sessions), benchmarkValue: "4000", unit: "number", platformType: "google_analytics", category: "traffic", status: "active", campaignId: "a", benchmarkType: "custom", alertsEnabled: false }];
      else if (url.pathname.includes("/platforms/google_analytics/")) data = [];
      else if (url.pathname.includes("revenue") || url.pathname.includes("spend")) data = { success: true, sources: [], sourceIds: [], totalRevenue: 0, totalSpend: 0, spendToDate: 0, rows: [], endDate: day };
      if (provisional && url.pathname.endsWith("/ga4-daily")) data.reportingMode = "initial_import_to_latest_available_day";
      if (provisional && data.snapshot?.metrics?.financialDaily) {
        const financial = data.snapshot.metrics.financialDaily;
        financial.currentValueWindow.mode = "initial_import_to_latest_available_day";
        data.snapshot.metrics.revenuePublication = { version: 1, reportingDate: day, sources: { crm: "verified" }, pendingSourceIds: [],
          display: { nativeRevenue: 100, sources: [{ sourceId: "crm", sourceType: "hubspot", displayName: "Deals", revenue: confirmedCRM,
            mappingConfig: { platformContext: "ga4", selectedValues: ["search"], pipelineEnabled: true, pipelineStageId: "open", pipelineStageLabel: "Open",
              pipelineTotalToDate: publishedProxy, pipelineValueRevenueTotals: publishedProxy ? [{ campaignValue: "search", revenue: publishedProxy }] : [],
              pipelineCurrency: financialCurrency, pipelineLastUpdatedAt: updatedAt(), pipelineProxyMode: "current_stage" } }] } };
      }
      if (spendEvidence && data.snapshot?.metrics?.financialDaily) {
        data.snapshot.campaignId = spendEvidence.campaignId || "a";
        data.snapshot.metrics.financialDaily.inputs.spend = { available: true, value: spendEvidence.amount };
        data.snapshot.metrics.revenuePublication = { display: { nativeRevenue: financialRevenue, sources: [], spendSources: spendEvidence.sources } };
      }
      if (provisional && url.pathname.endsWith("/pipeline-proxy")) data = { success: true, sourceId: "crm", pipelineEnabled: true,
        mode: "current_stage", totalToDate: 0, pipelineValueRevenueTotals: [], currency: financialCurrency, lastUpdatedAt: updatedAt() };
      if (conversionCredit !== undefined && /\/platforms\/google_analytics\/(kpis|benchmarks)$/.test(url.pathname)) {
        data.push({ id: "fraction", name: "Conversion credit", category: "conversion", status: "active", metric: "conversions", currentValue: String(conversionCredit), unit: "count", platformType: "google_analytics", campaignId: "a", timeframe: "campaign-to-date", period: "campaign-to-date", targetValue: "10", benchmarkValue: "10", benchmarkType: "goal", alertsEnabled: false });
      }
      if (failNative && /\/ga4-(daily|breakdown|to-date|conversion-events|landing-pages)$/.test(url.pathname) && !url.searchParams.has("statusOnly")) {
        status = 503; data = { success: false, message: "New-currency native publication unavailable" };
      }
      if (data.meta?.currencyCode) data.meta.currencyCode = campaignCurrency;
      if (data.currencyCode) data.currencyCode = campaignCurrency;
      await route.fulfill({ status, contentType: "application/json", body: JSON.stringify(data) });
    });
    try {
      // Page entry must not present the previous failed receipt (or a still-loading
      // first read) as a new failure while current requests are outstanding.
      for (const [cached, statusFirst] of [[true, false], [true, true], [false, false]]) {
        waitInitialStatus = new Promise(resolve => { releaseInitialStatus = resolve; });
        waitInitialDaily = new Promise(resolve => { releaseInitialDaily = resolve; });
        await page.addInitScript(() => {
          (window as any).benchmarkWarnings = [];
          new MutationObserver(() => {
            const text = document.body?.innerText || '';
            if (/Some Benchmarks Are Not Freshly Verified|Last-good|not treated as a current breach/.test(text)) (window as any).benchmarkWarnings.push(text);
          }).observe(document, {childList:true, subtree:true});
        });
        await page.goto(`http://ga4-fixture.test/campaigns/a/ga4-metrics?readOnly=1&tab=benchmarks${cached ? '&cached=1' : ''}`);
        const entryCard = page.locator('#ga4-benchmark-b-a');
        await browserExpect(entryCard).toBeVisible();
        await browserExpect(page.getByText('Some Benchmarks Are Not Freshly Verified', {exact:true})).toHaveCount(0);
        await browserExpect(entryCard).not.toContainText(/Last-good|not treated as a current breach|Checking the latest/);
        await browserExpect(entryCard.getByText('Performance', {exact:true})).toHaveCount(0);
        if (statusFirst) {
          releaseInitialStatus!(); waitInitialStatus = undefined;
          await browserExpect.poll(() => page.evaluate(() => (window as any).testPublicationStatus()?.refreshStatus)).toBe('current');
          await browserExpect(entryCard).not.toContainText(/Last-good|not treated as a current breach/);
          await browserExpect(entryCard.getByText('Performance', {exact:true})).toHaveCount(0);
        }
        releaseInitialDaily!(); waitInitialDaily = undefined;
        await browserExpect(entryCard).toContainText('2,977');
        if (!statusFirst) await browserExpect(entryCard.getByText('Performance', {exact:true})).toHaveCount(0);
        releaseInitialStatus!(); waitInitialStatus = undefined;
        await browserExpect(entryCard.getByText('Performance', {exact:true})).toBeVisible();
        await browserExpect(entryCard).not.toContainText(/Last-good|Updating/);
        expect(await page.evaluate(() => (window as any).benchmarkWarnings)).toEqual([]);
      }
      // A failed first verification must settle as unverified, not stay silently pending.
      failStatus = true;
      await page.goto('http://ga4-fixture.test/campaigns/a/ga4-metrics?readOnly=1&tab=benchmarks&cached=1');
      await browserExpect(page.locator('#ga4-benchmark-b-a')).toContainText('Last-good');
      await browserExpect(page.locator('#ga4-benchmark-b-a').getByText('Performance', {exact:true})).toHaveCount(0);
      failStatus = false;
      await page.evaluate(() => (window as any).testRefreshStatus());
      await browserExpect(page.locator('#ga4-benchmark-b-a').getByText('Performance', {exact:true})).toBeVisible();
      await page.goto("http://ga4-fixture.test/campaigns/a/ga4-metrics?readOnly=1");
      await browserExpect(page.getByText("2,977", { exact: true }).first()).toBeVisible();
      await browserExpect(page.getByTestId("ga4-publication-display-status")).toHaveCount(0);
      // Native source detail alone cannot substitute for the first synchronized financial publication.
      const initialRevenueCard = page.getByText("Total Revenue", { exact: true }).locator("../..");
      await browserExpect(initialRevenueCard).toContainText("Unavailable");
      await initialRevenueCard.getByRole("button", { name: "Sources (1)", exact: true }).click();
      await browserExpect(page.getByRole("dialog")).toContainText("€65,659.50");
      await page.keyboard.press("Escape");
      financialPublished = true;
      await page.evaluate(() => (window as any).testRefreshPublication());
      await browserExpect(initialRevenueCard).toContainText("€65,659.50");
      const dailyRequests = () => requests.filter(value => value.includes("/ga4-daily?") && !value.includes("statusOnly")).length;
      const initialDailyRequests = dailyRequests();
      const initialRequests = requests.length;
      await page.clock.runFor(15 * 60_000);
      expect(requests.length).toBe(initialRequests);
      expect(dailyRequests()).toBe(initialDailyRequests);

      // Partial work is observed without loading its candidate metrics.
      incomplete = true; generation = 2;
      await page.clock.fastForward(Date.parse(nextScheduledCheck) - await page.evaluate(() => Date.now()));
      await browserExpect(page.getByTestId("ga4-refresh-status")).toHaveText("GA4 refresh in progress");
      await browserExpect(page.getByText("2,977", { exact: true }).first()).toBeVisible();
      expect(dailyRequests()).toBe(initialDailyRequests);
      await page.getByRole("tab", { name: "Benchmarks", exact: true }).click();
      const benchmark = page.locator("#ga4-benchmark-b-a");
      await browserExpect(benchmark).toContainText("2,977");
      await browserExpect(benchmark).not.toContainText("failed to refresh");
      await browserExpect(benchmark).not.toContainText("Updating");
      await browserExpect(page.getByText("Some Benchmarks Are Not Freshly Verified", { exact: true })).toHaveCount(0);
      await browserExpect(benchmark.getByText("Performance", { exact: true })).toHaveCount(0);
      await page.getByRole("tab", { name: "Overview", exact: true }).click();

      incomplete = false; waitFinancial = new Promise(resolve => { releaseFinancial = resolve; });
      nextScheduledCheck = "2026-10-19T06:00:00.000Z";
      const beforePublicationRead = financialRequests;
      await page.clock.runFor(60_000);
      await browserExpect.poll(() => financialRequests).toBeGreaterThan(beforePublicationRead);
      await browserExpect(page.getByTestId("ga4-publication-display-status")).toHaveCount(0);
      await browserExpect(page.getByText("€65,659.50", { exact: true }).first()).toBeVisible();
      await page.getByRole("tab", { name: "Benchmarks", exact: true }).click();
      await browserExpect(benchmark).not.toContainText("Updating");
      await browserExpect(benchmark).not.toContainText("failed to refresh");
      await browserExpect(page.getByText("Some Benchmarks Are Not Freshly Verified", { exact: true })).toHaveCount(0);
      releaseFinancial!(); waitFinancial = undefined;
      await browserExpect(benchmark).not.toContainText("Updating");
      await browserExpect(benchmark.getByText("Performance", { exact: true })).toBeVisible();
      await page.getByRole("tab", { name: "Overview", exact: true }).click();
      await browserExpect(page.getByText("3,100", { exact: true }).first()).toBeVisible();
      await browserExpect(page.getByText("€68,000.00", { exact: true }).first()).toBeVisible();
      await browserExpect(page.getByTestId("ga4-publication-display-status")).toHaveCount(0);

      // Failed metric reads retain data and remain visibly unverified until retry.
      generation = 3; failDaily = true;
      await page.evaluate(() => (window as any).testSpendSaved());
      await browserExpect(page.getByTestId("ga4-publication-display-status")).toContainText("could not refresh");
      await browserExpect(page.getByText("3,100", { exact: true }).first()).toBeVisible();
      await page.getByRole("tab", { name: "Benchmarks", exact: true }).click();
      await browserExpect(benchmark).toContainText("Last-good");
      await browserExpect(benchmark).not.toContainText("Updating");
      await browserExpect(page.getByText("Some Benchmarks Are Not Freshly Verified", { exact: true })).toBeVisible();
      await browserExpect(benchmark.getByText("Performance", { exact: true })).toHaveCount(0);
      failDaily = false;
      await page.clock.runFor(60_000);
      await browserExpect(page.getByTestId("ga4-publication-display-status")).toHaveCount(0);
      await browserExpect(benchmark.getByText("Performance", { exact: true })).toBeVisible();

      await page.getByRole("tab", { name: "KPIs", exact: true }).click();
      await browserExpect(page.locator("#ga4-kpi-k-a")).toContainText("3,100");
      await page.getByRole("tab", { name: "Benchmarks", exact: true }).click();
      await browserExpect(page.locator("#ga4-benchmark-b-a")).toContainText("3,100");
      await page.getByRole("tab", { name: "Overview", exact: true }).click();

      // A new reporting date keeps the prior financial card visible while its
      // new-date query runs; the existing warning identifies the older date.
      generation = 4; day = "2026-10-18";
      waitFinancial = new Promise(resolve => { releaseFinancial = resolve; });
      const beforeNextDayRead = financialRequests;
      await page.evaluate(() => (window as any).testRevenueSaved());
      await browserExpect.poll(() => financialRequests).toBeGreaterThan(beforeNextDayRead);
      await browserExpect(page.getByTestId("ga4-publication-display-status")).toHaveCount(0);
      await browserExpect(page.getByText("€68,000.00", { exact: true }).first()).toBeVisible();
      releaseFinancial!(); waitFinancial = undefined;
      await browserExpect(page.getByTestId("ga4-overview-reporting-dates")).toContainText("Last successful update: Oct 19, 2026");
      await browserExpect(page.getByTestId("ga4-publication-display-status")).toHaveCount(0);

      const beforeHidden = requests.length;
      await page.evaluate(() => (window as any).testFocus(false));
      await page.clock.runFor(600_000);
      expect(requests.length).toBe(beforeHidden);
      failStatus = true;
      await page.evaluate(() => (window as any).testFocus(true));
      await browserExpect(page.getByTestId("ga4-publication-display-status")).toContainText("could not refresh");
      await browserExpect(page.getByText("3,100", { exact: true }).first()).toBeVisible();
      // V1-087: a cached EUR publication cannot become a USD financial card.
      // The edit invalidates native history; a failed refresh cannot relabel its cache.
      campaignCurrency = "USD"; failNative = true;
      await page.evaluate(() => (window as any).testCurrency("USD"));
      const revenueCard = page.getByText("Total Revenue", { exact: true }).locator("../..");
      await browserExpect(revenueCard).toContainText("Unavailable");
      await browserExpect(page.getByText("$68,000.00", { exact: true })).toHaveCount(0);
      // V1-036: a newly verified signed publication renders as a real refund.
      financialCurrency = "USD"; financialRevenue = -15; failNative = false; failStatus = false;
      await page.evaluate(() => (window as any).testRefreshPublication());
      await browserExpect(revenueCard).toContainText("-$15.00");
      conversionCredit = 0.75;
      await page.evaluate(() => (window as any).testRefreshPublication());
      await browserExpect(page.getByText("0.75", { exact: true }).first()).toBeVisible();
      conversionCredit = 0.000075;
      await page.evaluate(() => (window as any).testRefreshPublication());
      await page.evaluate(() => (window as any).testRefreshGoals());
      await browserExpect(page.getByText("0.000075", { exact: true }).first()).toBeVisible();
      await page.getByRole("tab", { name: "KPIs", exact: true }).click();
      await browserExpect(page.locator("#ga4-kpi-fraction")).toContainText("0.000075");
      await browserExpect(page.locator("#ga4-kpi-k-a")).toContainText("3,100");
      await page.getByRole("tab", { name: "Benchmarks", exact: true }).click();
      await browserExpect(page.locator("#ga4-benchmark-fraction")).toContainText("0.000075");
      // The provider cache has already moved the deal to Closed Won. Both cards
      // must retain their saved update until the complete financial publication arrives.
      await page.getByRole("tab", { name: "Overview", exact: true }).click();
      provisional = true; financialRevenue = 100; confirmedCRM = 0;
      await page.evaluate(() => (window as any).testRefreshPublication());
      await browserExpect(page.getByTestId("ga4-provisional-notice")).toHaveCount(0);
      const pipelineCard = page.getByText("Expected Revenue", { exact: true }).locator("../..");
      await browserExpect(pipelineCard).toContainText("$200.00");
      await browserExpect(revenueCard).toContainText("$100.00");
      publishedProxy = 0; confirmedCRM = 200; financialRevenue = 300;
      await page.evaluate(() => (window as any).testRefreshPublication());
      await browserExpect(pipelineCard).toContainText("$0.00");
      await browserExpect(revenueCard).toContainText("$300.00");
      await page.getByRole("tab", { name: "KPIs", exact: true }).click();
      await browserExpect(page.getByTestId("ga4-provisional-notice")).toContainText("provisional");
      await page.getByRole("tab", { name: "Overview", exact: true }).click();
      await browserExpect(page.getByTestId("ga4-provisional-notice")).toHaveCount(0);
      // The source label must come from the same reconciled publication as Spend.
      // Independent source endpoints intentionally have no details in this fixture.
      campaignCurrency = financialCurrency = "EUR"; financialRevenue = 118014.62;
      conversionCredit = 440; provisional = false;
      spendEvidence = { amount: 1100, sources: [{ sourceId: "csv-spend", sourceType: "csv", displayName: "Test_spend.csv", spend: 1100 }] };
      await page.goto("http://ga4-fixture.test/campaigns/a/ga4-metrics?readOnly=1&tab=insights");
      const executive = page.getByTestId("insights-executive-financials");
      await browserExpect(executive).toContainText("Spend: Test_spend.csv");
      await browserExpect(executive).not.toContainText("Source details unavailable");
      for (const [field, value] of [["spend", "€1,100.00"], ["revenue", "€118,014.62"], ["profit", "€116,914.62"], ["roas", "107.29x"], ["roi", "10628.6%"]]) {
        await browserExpect(page.getByTestId("insights-financial-" + field)).toContainText(value);
      }
      for (const sources of [undefined, [{ sourceId: "csv-spend", displayName: "Wrong.csv", spend: 999 }]]) {
        spendEvidence = { amount: 1100, sources };
        await page.goto("http://ga4-fixture.test/campaigns/a/ga4-metrics?readOnly=1&tab=insights");
        await browserExpect(executive).toContainText("Spend: Source details unavailable");
        await browserExpect(executive).not.toContainText("Test_spend.csv");
        await browserExpect(executive).not.toContainText("Wrong.csv");
        await browserExpect(page.getByTestId("insights-financial-spend")).toContainText("€1,100.00");
      }
      spendEvidence = { amount: 0, sources: [{ sourceId: "csv-zero", displayName: "Zero.csv", spend: 0 }] };
      await page.goto("http://ga4-fixture.test/campaigns/a/ga4-metrics?readOnly=1&tab=insights");
      await browserExpect(executive).toContainText("Spend: Zero.csv");
      await browserExpect(page.getByTestId("insights-financial-spend")).toContainText("€0.00");
      spendEvidence.campaignId = "another-client";
      await page.goto("http://ga4-fixture.test/campaigns/a/ga4-metrics?readOnly=1&tab=insights");
      await browserExpect(page.getByTestId("insights-financial-spend")).toContainText("Unavailable");
      await browserExpect(executive).not.toContainText("Zero.csv");
      expect(errors).toEqual([]);
    } catch (error) {
      console.error({ browserErrors: errors, requests, pageText: (await page.locator("body").innerText()).slice(0, 4000) });
      throw error;
    } finally { releaseInitialStatus?.(); releaseInitialDaily?.(); releaseFinancial?.(); await context.close(); await browser.close(); }
  }, 90_000);
});
