import { describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import ts from "typescript";
import { validateFinancialAnalysisResponse } from "../client/src/lib/financial-executive-actions";
import { buildExecutiveSummaryDailySnapshotInput, evaluateExecutiveSummaryTrajectory, evaluateExecutiveSummaryTrajectoryFromFinancialDaily, parseExecutiveSummaryDailySnapshot } from "./utils/executive-summary-daily-snapshot";
import { resolveCampaignCumulativeFinancials } from "./utils/campaign-cumulative-financials";
import { build } from "esbuild";
import { chromium } from "@playwright/test";
import { createServer } from "node:http";
import path from "node:path";

const page = readFileSync("client/src/pages/executive-summary.tsx", "utf8");
const validators = page.slice(page.indexOf("const executiveNumber"), page.indexOf("function formatExecutiveCurrency")).replaceAll("export function", "function");
const { validateExecutiveSummaryResponse, validateExecutiveOutcomeResponse, validateExecutiveTrajectoryResponse, validateExecutiveTargetConsistency } = new Function("validateFinancialAnalysisResponse",
  ts.transpileModule(`${validators}; return { validateExecutiveSummaryResponse, validateExecutiveOutcomeResponse, validateExecutiveTrajectoryResponse, validateExecutiveTargetConsistency };`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText)(validateFinancialAnalysisResponse);

function fixture() {
  const campaign = { id: "campaign", ownerId: "owner", clientId: "client", name: "Campaign", currency: "EUR", reportingTimeZone: "Europe/London", ga4CampaignFilter: '["coffee_bags","served_here"]' };
  const metric = (value: number | null, available = true) => ({ value, available, sources: available ? ["ga4"] : [], unavailableReasons: available ? [] : ["Unavailable"] });
  const window = { mode: "initial_import_to_latest_available_day", startDate: "2025-11-20", endDate: "2026-12-02", dataThroughDate: "2026-12-02", reportingTimeZone: "Europe/London" };
  const totals: any = { users: metric(11), sessions: metric(133), conversions: metric(1), revenue: metric(40.5), cvr: metric(0.7518796992481203), engagementRate: metric(72.18) };
  for (const name of ["spend", "roi", "roas", "cpa", "cpc", "cpm", "ctr", "clicks", "impressions", "leads"]) totals[name] = metric(null, false);
  const outcome: any = { success: true, campaignId: campaign.id, ga4: { connected: true }, financialInputs: { revenue: [{ id: "ga4_native_revenue", label: "GA4 Revenue", value: 40.5, campaignId: campaign.id, currency: "EUR", currencyVerified: true, scopeMode: "campaign_to_date", startDate: window.startDate, endDate: window.endDate }], spend: [] },
    performanceSummary: { campaignId: campaign.id, version: "performance_summary_aggregate_v3", currentValueWindow: window, totals,
      sources: [{ id: "ga4", label: "Google Analytics", category: "web_analytics", connected: true, includedMetrics: ["users", "sessions", "conversions", "revenue"], metrics: { users: 11, sessions: 133, conversions: 1, revenue: 40.5 } }] } };
  const empty = { configured: 0, evaluated: 0, unavailable: 0, readFailed: false };
  const summary: any = { campaign: { id: campaign.id, name: campaign.name }, kpiProgress: [], benchmarkComparison: [], targetCoverage: { kpis: { ...empty }, benchmarks: { ...empty } }, dataFreshness: { warnings: [] }, health: {} };
  const trajectory: any = { success: true, campaignId: campaign.id, reportingDate: window.endDate, comparisonDate: "2026-11-25", available: true, trajectory: "stable", trendPercentage: 0, reason: null, source: "financial_daily_fallback", basis: { currency: "EUR", currentValueWindow: { ...window }, revenue: { ...totals.revenue } } };
  return { campaign, outcome, summary, trajectory };
}

function withTargets(f = fixture()) {
  f.summary.ga4TargetWindow = { startDate: "2025-11-20", endDate: "2026-12-02", reportingTimeZone: "Europe/London", currency: "EUR", campaignFilter: f.campaign.ga4CampaignFilter };
  f.summary.kpiProgress = [{ kpiId: "revenue", name: "Revenue", metricKey: "revenue", current: 40.5, target: 70, unit: "EUR" }];
  f.summary.benchmarkComparison = [{ metric: "Conversions", metricKey: "conversions", yours: 1, benchmark: 3, unit: "count" }];
  for (const kind of ["kpis", "benchmarks"]) f.summary.targetCoverage[kind] = { configured: 1, evaluated: 1, unavailable: 0, readFailed: false };
  return f;
}

describe("Executive target/total coherence", () => {
  it("preserves aligned goals and values, including zero and rounding", () => {
    const f = withTargets(), before = structuredClone(f);
    expect(validateExecutiveTargetConsistency(f.summary, f.outcome, f.campaign)).toBe(f.summary);
    expect(f).toEqual(before);
    f.summary.benchmarkComparison[0].yours = f.outcome.performanceSummary.totals.conversions.value = 0;
    f.summary.kpiProgress[0].current = 40.50001;
    expect(validateExecutiveTargetConsistency(f.summary, f.outcome, f.campaign)).toBe(f.summary);
  });
  it.each(["revenue", "conversions", "missing-window", "startDate", "endDate", "currency", "reportingTimeZone", "campaignFilter", "unavailable"])("rejects stale or incompatible %s", issue => {
    const f = withTargets();
    if (issue === "revenue") f.outcome.performanceSummary.totals.revenue.value = 81;
    else if (issue === "conversions") f.summary.benchmarkComparison[0].yours = 0;
    else if (issue === "missing-window") delete f.summary.ga4TargetWindow;
    else if (issue === "unavailable") f.outcome.performanceSummary.totals.revenue.available = false;
    else f.summary.ga4TargetWindow[issue] = "different";
    expect(() => validateExecutiveTargetConsistency(f.summary, f.outcome, f.campaign)).toThrow();
  });
  it("accepts aligned imported revenue and native percentage targets", () => {
    const f = withTargets(); f.outcome.performanceSummary.totals.revenue.value = f.summary.kpiProgress[0].current = 50.5;
    f.summary.kpiProgress.push({ kpiId: "rate", name: "Engagement", metricKey: "engagement_rate", current: 72.18, target: 80, unit: "%" });
    expect(validateExecutiveTargetConsistency(f.summary, f.outcome, f.campaign)).toBe(f.summary);
  });
  it("does not round away a mismatched conversion count", () => {
    const f = withTargets(); f.summary.benchmarkComparison[0].yours = 1.001;
    expect(() => validateExecutiveTargetConsistency(f.summary, f.outcome, f.campaign)).toThrow();
  });
  it("does not replace platform targets with mixed-source totals or change empty-target behavior", () => {
    const empty = fixture(); expect(validateExecutiveTargetConsistency(empty.summary, empty.outcome, empty.campaign)).toBe(empty.summary);
    const f = withTargets(); f.outcome.performanceSummary.sources.push({ id: "linkedin", connected: true, category: "paid_media" });
    f.outcome.performanceSummary.totals.revenue.value = 500;
    expect(validateExecutiveTargetConsistency(f.summary, f.outcome, f.campaign)).toBe(f.summary);
  });
});

describe("Executive Summary response boundaries", () => {
  it("preserves valid metrics, native rates and empty target states", () => {
    const f = fixture(), before = structuredClone(f);
    expect(validateExecutiveSummaryResponse(f.summary, f.campaign.id)).toBe(f.summary);
    expect(validateExecutiveOutcomeResponse(f.outcome, f.campaign)).toBe(f.outcome);
    expect(validateExecutiveTrajectoryResponse(f.trajectory, f.outcome, f.campaign)).toBe(f.trajectory);
    expect(f).toEqual(before);
  });
  it.each([null, undefined, "", "bad", {}, true, Infinity, NaN])("rejects malformed values instead of displaying zero: %s", value => {
    for (const key of ["users", "sessions", "conversions", "revenue", "cvr", "engagementRate"]) {
      const f = fixture(); f.outcome.performanceSummary.totals[key].value = value;
      expect(() => validateExecutiveOutcomeResponse(f.outcome, f.campaign)).toThrow();
    }
  });
  it.each(["campaign", "window", "currency", "financial-total", "reasons"])("rejects mismatched outcome %s", issue => {
    const f = fixture();
    if (issue === "campaign") f.outcome.performanceSummary.campaignId = "other";
    if (issue === "window") f.outcome.performanceSummary.currentValueWindow.startDate = "2025-99-99";
    if (issue === "currency") f.outcome.financialInputs.revenue[0].currency = "USD";
    if (issue === "financial-total") f.outcome.performanceSummary.totals.revenue.value = 999;
    if (issue === "reasons") f.outcome.performanceSummary.totals.users.unavailableReasons = [{}];
    expect(() => validateExecutiveOutcomeResponse(f.outcome, f.campaign)).toThrow();
  });
  it.each(["empty", "campaign", "kpi", "benchmark", "warning", "coverage", "null-current"])("rejects malformed summary %s", issue => {
    const f = fixture();
    if (issue === "empty") f.summary = {};
    if (issue === "campaign") f.summary.campaign.id = "other";
    if (issue === "kpi") f.summary.kpiProgress = [null];
    if (issue === "benchmark") f.summary.benchmarkComparison = [null];
    if (issue === "warning") f.summary.dataFreshness.warnings = [null];
    if (issue === "coverage") f.summary.targetCoverage.kpis.evaluated = 1;
    if (issue === "null-current") { f.summary.kpiProgress = [{ kpiId: "kpi", name: "Conversions", metricKey: "conversions", current: null, target: 10, unit: "count" }]; f.summary.targetCoverage.kpis = { configured: 1, evaluated: 1, unavailable: 0, readFailed: false }; }
    expect(() => validateExecutiveSummaryResponse(f.summary, f.campaign.id)).toThrow();
  });
  it("accepts measured zero targets and incomplete coverage without inventing target success", () => {
    const f = fixture(); f.summary.kpiProgress = [{ kpiId: "kpi", name: "Conversions", metricKey: "conversions", current: 0, target: 10, unit: "count" }];
    f.summary.targetCoverage.kpis = { configured: 2, evaluated: 1, unavailable: 1, readFailed: false };
    expect(validateExecutiveSummaryResponse(f.summary, f.campaign.id)).toBe(f.summary);
    f.summary.kpiProgress = []; f.summary.targetCoverage.kpis = { configured: null, evaluated: 0, unavailable: null, readFailed: true };
    expect(validateExecutiveSummaryResponse(f.summary, f.campaign.id)).toBe(f.summary);
  });
  it.each(["campaign", "date", "comparison-date", "currency", "window", "total", "basis", "label", "percent", "empty"])("rejects mismatched trajectory %s", issue => {
    const f = fixture();
    if (issue === "campaign") f.trajectory.campaignId = "other";
    if (issue === "date") f.trajectory.reportingDate = "2026-11-20";
    if (issue === "comparison-date") f.trajectory.comparisonDate = "2026-11-24";
    if (issue === "currency") f.trajectory.basis.currency = "USD";
    if (issue === "window") f.trajectory.basis.currentValueWindow.startDate = "2026-11-20";
    if (issue === "total") f.trajectory.basis.revenue.value = 99;
    if (issue === "basis") f.trajectory.basis = null;
    if (issue === "label") f.trajectory.trajectory = "excellent";
    if (issue === "percent") f.trajectory.trendPercentage = "0";
    if (issue === "empty") f.trajectory = {};
    expect(() => validateExecutiveTrajectoryResponse(f.trajectory, f.outcome, f.campaign)).toThrow();
  });
  it("allows explicit unavailable history and zero/signed current revenue without a percentage", () => {
    const f = fixture(); Object.assign(f.trajectory, { available: false, trajectory: null, trendPercentage: null, reason: "not_enough_history", basis: null });
    expect(validateExecutiveTrajectoryResponse(f.trajectory, f.outcome, f.campaign)).toBe(f.trajectory);
    for (const revenue of [0, -5.5]) { f.outcome.performanceSummary.totals.revenue.value = revenue; f.outcome.financialInputs.revenue[0].value = revenue; expect(validateExecutiveOutcomeResponse(f.outcome, f.campaign)).toBe(f.outcome); }
  });
  it("preserves the existing non-cumulative contract and valid connected financial inputs", () => {
    const f = fixture();
    f.outcome.performanceSummary.totals.spend = { value: 20, available: true, sources: ["imported_spend"], unavailableReasons: [] };
    f.outcome.financialInputs.spend = [{ id: "source", label: "Spend", value: 20, campaignId: "campaign", currency: "EUR", currencyVerified: true, scopeMode: "source_to_date", startDate: "1900-01-01", endDate: "2026-12-02" }];
    expect(validateExecutiveOutcomeResponse(f.outcome, f.campaign)).toBe(f.outcome);
    f.outcome.performanceSummary.version = "performance_summary_aggregate_v2";
    delete f.outcome.performanceSummary.currentValueWindow;
    delete f.outcome.financialInputs;
    expect(validateExecutiveOutcomeResponse(f.outcome, f.campaign)).toBe(f.outcome);
  });
});

describe("Executive Summary historical route", () => {
  const source = ts.createSourceFile("routes.ts", readFileSync("server/routes-oauth.ts", "utf8"), ts.ScriptTarget.Latest, true);
  let handler = "";
  function visit(node: ts.Node) { if (ts.isCallExpression(node) && node.arguments[0]?.getText(source) === '"/api/campaigns/:id/executive-summary/trajectory"') handler = node.arguments.at(-1)!.getText(source); ts.forEachChild(node, visit); }
  visit(source);
  async function run(issue = "complete") {
    const f = fixture();
    const snapshot = buildExecutiveSummaryDailySnapshotInput({ campaignId: f.campaign.id, currency: "EUR", ga4PropertyId: "123", ga4CampaignFilter: f.campaign.ga4CampaignFilter, performanceSummary: f.outcome.performanceSummary });
    const current: any = { campaignId: f.campaign.id, reportingDate: snapshot.reportingDate, snapshotType: "executive_summary_daily", metrics: { executiveSummaryDaily: snapshot } };
    const history: any = { revenue: 40.5, conversions: 1, historyBasis: { endDate: "2026-12-02", revenue: 40.5 } };
    if (issue.startsWith("hubspot")) {
      snapshot.sourceSignature.push("revenue_source:hubspot:configuration_sha256:verified");
      snapshot.totals.revenue = { ...snapshot.totals.revenue, value: 411.25 };
      history.revenue = issue === "hubspot-zero" ? 0 : 112.7; history.importedRevenue = 0;
      Object.assign(history.historyBasis, { revenue: 211.25, importedRevenue: 200, revenueSourceSignature: ["revenue_source:hubspot:configuration_sha256:verified"] });
      if (issue === "hubspot-changed-source") history.historyBasis.revenueSourceSignature = ["other"];
      if (issue === "hubspot-changed-total") history.historyBasis.importedRevenue = 199;
      if (issue === "hubspot-changed-date") history.historyBasis.endDate = "2026-12-01";
    }
    if (issue === "basis-date") history.historyBasis.endDate = "2026-12-01";
    if (issue === "basis-total") history.historyBasis.revenue = 99;
    if (issue === "currency") f.campaign.currency = "USD";
    if (issue === "scope") f.campaign.ga4CampaignFilter = '["other"]';
    const storage = { getExecutiveSummaryDailyComparisonData: vi.fn().mockResolvedValue({ current, previous: null }),
      getRevenueSources: vi.fn().mockResolvedValue(issue === "imported-revenue" || issue.startsWith("hubspot") ? [{ id: "imported" }] : []),
      getGA4HistoricalFinancialTotals: vi.fn().mockResolvedValue(issue === "incomplete" ? null : history) };
    const deps = { storage, parseExecutiveSummaryDailySnapshot, evaluateExecutiveSummaryTrajectory, evaluateExecutiveSummaryTrajectoryFromFinancialDaily, resolveCampaignCumulativeFinancials, getReportingDateWindow: () => ({ endDate: "2026-12-02" }) };
    const execute = new Function(...Object.keys(deps), ts.transpileModule(`return (${handler});`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText)(...Object.values(deps));
    const res: any = { json: vi.fn(), status: vi.fn().mockReturnThis() };
    await execute({ params: { id: f.campaign.id }, query: { reportingDate: "2026-12-02" }, _campaign: f.campaign }, res);
    expect(res.status).not.toHaveBeenCalled();
    return { data: res.json.mock.calls[0][0], storage, f };
  }
  it("uses only the existing verified saved-history reader and returns the current comparison basis", async () => {
    const { data, storage, f } = await run();
    expect(storage.getGA4HistoricalFinancialTotals).toHaveBeenCalledWith("campaign", "123", "2025-11-20", "2026-11-25", f.campaign);
    expect(data).toMatchObject({ campaignId: "campaign", available: true, trajectory: "stable", trendPercentage: 0, basis: { currency: "EUR", revenue: { value: 40.5, available: true } } });
    expect(validateExecutiveTrajectoryResponse(data, f.outcome, f.campaign)).toBe(data);
    expect(handler).not.toContain("resolveFinancialDailyComparisonPrevious");
  });
  it("uses verified HubSpot history only in memory and keeps the current revenue unchanged", async () => {
    const { data, storage, f } = await run("hubspot");
    expect(storage.getGA4HistoricalFinancialTotals).toHaveBeenCalledWith("campaign", "123", "2025-11-20", "2026-11-25", f.campaign, true);
    expect(data).toMatchObject({ available: true, trajectory: "accelerating", source: "dated_revenue_history", basis: { revenue: { value: 411.25 } } });
    expect(data.trendPercentage).toBeCloseTo(264.9068, 3);
    expect(handler).not.toContain("upsert");
  });
  it.each(["incomplete", "basis-date", "basis-total", "currency", "scope", "imported-revenue", "hubspot-zero", "hubspot-changed-source", "hubspot-changed-total", "hubspot-changed-date"])("withholds a comparison for %s history", async issue => {
    const { data } = await run(issue); expect(data.available).toBe(false); expect(data.trendPercentage).toBeNull();
  });
});

it("keeps coherent desktop results through request ordering, outages, retry and same/new-day updates", async () => {
  const bundle = await build({ stdin: { contents: `import React from 'react';import{createRoot}from'react-dom/client';import{QueryClientProvider}from'@tanstack/react-query';import{Route}from'wouter';import{createAppQueryClient}from'@/lib/queryClient';import Executive from '@/pages/executive-summary';const q=createAppQueryClient();window.q=q;createRoot(document.getElementById('root')).render(<QueryClientProvider client={q}><Route path='/campaigns/:id/executive-summary' component={Executive}/></QueryClientProvider>);`, resolveDir: process.cwd(), loader: "tsx" }, bundle: true, write: false, format: "esm", jsx: "automatic", logLevel: "silent", alias: { "@": path.resolve("client/src"), "@shared": path.resolve("shared") }, define: { "process.env.NODE_ENV": '"production"', "import.meta.env": "{}" }, plugins: [{ name: "isolated-shell", setup(b) { b.onResolve({ filter: /^@\/components\/layout\/(navigation|sidebar)$/ }, a => ({ path: a.path, namespace: "shell" })); b.onLoad({ filter: /.*/, namespace: "shell" }, () => ({ loader: "js", contents: "export default function Shell(){return null;}" })); } }] });
  const server = createServer((req, res) => { res.setHeader("content-type", req.url === "/app.js" ? "application/javascript" : "text/html"); res.end(req.url === "/app.js" ? bundle.outputFiles[0].contents : '<div id="root"></div><script type="module" src="/app.js"></script>'); });
  await new Promise<void>(r => server.listen(0, "127.0.0.1", r));
  const origin = `http://127.0.0.1:${(server.address() as any).port}`, browser = await chromium.launch({ headless: true });
  try {
    for (const mode of ["normal", "campaign-last", "summary-last", "totals-last", "trajectory-last", "campaign-error", "summary-error", "totals-error", "trajectory-error", "campaign-403", "campaign-404", "refetch-campaign", "refetch-summary", "refetch-totals", "refetch-trajectory", "same-day", "new-day", "access-lost", "invalid-values", "target-same-day", "target-new-day"]) {
      const context = await browser.newContext({ viewport: { width: 1486, height: 1100 }, serviceWorkers: "block" }), page = await context.newPage(), errors: string[] = [];
      const f = mode.startsWith("target-") ? withTargets() : fixture(); let phase = "initial", releaseTrajectory: (() => void) | undefined;
      page.setDefaultTimeout(5000); page.on("pageerror", e => errors.push(e.message));
      await page.route("**/*", async route => {
        const u = new URL(route.request().url()); if (u.origin !== origin) return route.abort(); if (!u.pathname.startsWith("/api/")) return route.continue();
        expect(route.request().method()).toBe("GET");
        const type = u.pathname.endsWith("/campaign") ? "campaign" : u.pathname.endsWith("/outcome-totals") ? "totals" : u.pathname.endsWith("/trajectory") ? "trajectory" : "summary";
        const data = structuredClone(type === "campaign" ? f.campaign : type === "totals" ? f.outcome : type === "trajectory" ? f.trajectory : f.summary);
        let status = (phase === "initial" && mode === `${type}-error` || phase === "failed" && mode === `refetch-${type}`) ? 503 : 200;
        if (type === "campaign" && mode === "campaign-403" || phase === "failed" && mode === "access-lost" && type === "summary") status = 403;
        if (type === "campaign" && mode === "campaign-404") status = 404;
        if (phase === "initial" && mode === `${type}-last`) await new Promise(r => setTimeout(r, 120));
        if (phase === "initial" && mode === "invalid-values" && type === "totals") data.performanceSummary.totals.revenue.value = null;
        if (phase !== "initial" && mode.startsWith("target-")) {
          const nextDay = mode === "target-new-day";
          if (type === "totals") { data.performanceSummary.totals.revenue.value = 81; data.financialInputs.revenue[0].value = 81; if (nextDay) data.performanceSummary.currentValueWindow.endDate = data.performanceSummary.currentValueWindow.dataThroughDate = data.financialInputs.revenue[0].endDate = "2026-12-03"; }
          if (type === "trajectory") { data.trajectory = "accelerating"; data.trendPercentage = 100; data.basis.revenue.value = 81; if (nextDay) { data.reportingDate = data.basis.currentValueWindow.endDate = data.basis.currentValueWindow.dataThroughDate = "2026-12-03"; data.comparisonDate = "2026-11-26"; } }
          if (type === "summary" && phase === "recovered") { data.kpiProgress[0].current = 81; if (nextDay) data.ga4TargetWindow.endDate = "2026-12-03"; }
        }
        if (phase === "updated" && ["same-day", "new-day"].includes(mode)) {
          if (type === "totals") { data.performanceSummary.totals.revenue.value = 81; data.financialInputs.revenue[0].value = 81; if (mode === "new-day") { data.performanceSummary.currentValueWindow.endDate = data.performanceSummary.currentValueWindow.dataThroughDate = "2026-12-03"; data.financialInputs.revenue[0].endDate = "2026-12-03"; } }
          if (type === "trajectory") { await new Promise<void>(r => { releaseTrajectory = r; }); data.trajectory = "accelerating"; data.trendPercentage = 100; data.basis.revenue.value = 81; if (mode === "new-day") { data.reportingDate = data.basis.currentValueWindow.endDate = data.basis.currentValueWindow.dataThroughDate = "2026-12-03"; data.comparisonDate = "2026-11-26"; } }
        }
        return route.fulfill({ status, contentType: "application/json", body: JSON.stringify(status === 200 ? data : { message: "Simulated error" }) });
      });
      const text = () => page.locator("main").innerText();
      const waitText = (value: string) => page.waitForFunction(value => document.querySelector("main")?.textContent?.includes(value), value);
      await page.goto(`${origin}/campaigns/campaign/executive-summary`);
      if (mode.includes("error") || mode === "invalid-values") {
        await waitText("Unable to Load Executive Summary"); expect(await text()).not.toContain("Campaign Not Found"); expect(await text()).not.toContain("€0.00");
        phase = "recovered"; await page.getByRole("button", { name: "Retry", exact: true }).click(); await waitText("€40.50");
      } else if (mode.includes("403") || mode.includes("404")) {
        await waitText(mode.includes("404") ? "Campaign Not Found" : "Executive Summary Access Unavailable"); expect(await text()).not.toContain("€40.50");
      } else {
        await waitText("€40.50"); expect(await text()).toContain("stable (0.0%)");
        if (mode.startsWith("target-")) {
          phase = "updated"; await page.evaluate(() => (window as any).q.invalidateQueries());
          await waitText("Could not update Executive Summary"); expect(await text()).toContain("€40.50"); expect(await text()).not.toContain("€81.00");
          phase = "recovered"; await page.getByRole("button", { name: "Retry", exact: true }).click(); await waitText("€81.00");
          expect(await text()).toContain("No KPI Exceptions"); expect(await text()).not.toContain("Below Target");
          expect(await text()).toContain("Benchmarks Needing Attention"); expect(await text()).not.toContain("Could not update Executive Summary");
        }
        if (mode.startsWith("refetch-") || mode === "access-lost") {
          phase = "failed"; await page.evaluate(() => (window as any).q.invalidateQueries());
          if (mode === "access-lost") { await waitText("Executive Summary Access Unavailable"); expect(await text()).not.toContain("€40.50"); }
          else { await waitText("Could not update Executive Summary"); expect(await text()).toContain("€40.50"); phase = "recovered"; await page.getByRole("button", { name: "Retry", exact: true }).click(); await page.waitForFunction(() => document.querySelector("main")?.textContent?.includes("€40.50") && !document.querySelector('[role="alert"]')); }
        }
        if (["same-day", "new-day"].includes(mode)) {
          phase = "updated"; await page.evaluate(() => { void (window as any).q.invalidateQueries({ queryKey: ["/api/campaigns/campaign/outcome-totals"] }); });
          for (let i = 0; i < 80 && !releaseTrajectory; i++) await page.waitForTimeout(25);
          expect(releaseTrajectory).toBeTypeOf("function"); expect(await text()).toContain("€40.50"); expect(await text()).not.toContain("€81.00");
          releaseTrajectory!(); await waitText("€81.00"); expect(await text()).toContain("accelerating (100.0%)");
        }
      }
      expect(errors, mode).toEqual([]); await context.close();
    }
  } finally { await browser.close(); await new Promise<void>(r => server.close(() => r())); }
}, 120000);
