import { readFileSync } from "node:fs";
import ts from "typescript";
import { describe, expect, it, vi } from "vitest";
import { keepPreviousData } from "@tanstack/react-query";
import { savedNativeRevenueComparison } from "../client/src/lib/performance-financial-source-dates";
import { isValidGA4TargetList } from "../shared/ga4-kpi-consumer-state";

const page = readFileSync("client/src/pages/campaign-performance.tsx", "utf8");
const ast = ts.createSourceFile("page.tsx", page, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
function options(binding: string, fetch: any) {
  let node: ts.VariableDeclaration | undefined;
  const visit = (n: ts.Node) => { if (ts.isVariableDeclaration(n) && ts.isObjectBindingPattern(n.name)
    && n.name.elements.some(e => e.name.getText(ast) === binding)) node = n; ts.forEachChild(n, visit); };
  visit(ast);
  const code = (node!.initializer as ts.CallExpression).arguments[0].getText(ast);
  const values = { fetch, keepPreviousData, isValidGA4TargetList, campaignId: "campaign", campaign: { id: "campaign", currency: "EUR" }, demoMode: false,
    performanceGA4PropertyId: "123", performanceGA4FinancialEndDate: "2026-12-01", requestedRevenueComparisonEndDate: "2026-11-30",
    requestedSpendComparisonEndDate: "2026-11-30", performanceGA4SummaryResponse: { reportingTimeZone: "Europe/London" }, PERFORMANCE_SUMMARY_REFRESH_MS: 30000 };
  return new Function(...Object.keys(values), ts.transpileModule(`return (${code});`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText)(...Object.values(values));
}
const response = (body: any, status = 200) => ({ ok: status < 400, status, json: async () => body });
const imported = (date: string) => ({ success: true, platformContext: "ga4", currency: "EUR", totalRevenue: 0, sourceIds: [], endDate: date });
const snapshot = (date: string, amount = "40.50") => ({ campaignId: "campaign", snapshotType: "financial_daily", reportingDate: date, metrics: {
  financialDaily: { version: "financial_daily_snapshot_v1", currency: "EUR", currentValueWindow: { mode: "initial_import_to_latest_available_day", startDate: "2025-11-20", endDate: date, dataThroughDate: date, reportingTimeZone: "Europe/London" }, inputs: { revenue: { value: amount, available: true, sources: ["ga4"] } } },
  revenuePublication: { version: 1, reportingDate: date, workId: "completed-work", sources: {}, pendingSourceIds: [], display: { nativeRevenue: Number(amount), sources: [] } },
} });
const fixture = () => ({ current: { native: { success: true, propertyId: "123", revenueMetric: "totalRevenue", currencyCode: "EUR", startDate: "2025-11-20", endDate: "2026-12-01", totals: { revenue: 40.5 } }, imported: imported("2026-12-01"), snapshot: snapshot("2026-12-01") }, prior: { native: null, imported: imported("2026-11-30"), snapshot: snapshot("2026-11-30") } });

describe("Performance Summary malformed target lists", () => {
  it.each(["kpis", "benchmarks"])("rejects malformed %s without treating errors as an empty list", async binding => {
    for (const body of [null, {}, { success: false }, "invalid", 1, [null], [1], [{}], [{ id: " " }]]) await expect(options(binding, async () => response(body)).queryFn()).rejects.toThrow(/Invalid GA4/);
    const row = { id: "target", campaignId: "campaign", platformType: "google_analytics", name: "Revenue", metric: "revenue", unit: "EUR", category: "performance", status: "active", currentValue: "40.50", targetValue: "70", benchmarkValue: "70" };
    for (const body of [[], [row]]) await expect(options(binding, async () => response(body)).queryFn()).resolves.toEqual(body);
    for (const bad of [{ name: { unexpected: "Revenue" } }, { metric: [] }, { unit: {} }, { campaignId: "other" }, { platformType: "linkedin" }, { targetValue: "bad", benchmarkValue: "bad" }]) {
      await expect(options(binding, async () => response([{ ...row, ...bad }])).queryFn()).rejects.toThrow(/Invalid GA4/);
    }
    await expect(options(binding, async () => response([row, row])).queryFn()).rejects.toThrow(/Invalid GA4/);
    await expect(options(binding, async () => response([], 503)).queryFn()).rejects.toThrow(/Failed to fetch/);
  });
});

describe("Performance Summary conversion availability", () => {
  const scoring = (conversions: unknown) => {
    const parser = page.slice(page.indexOf("const parseScoringNumber ="), page.indexOf("const kpiListState:"));
    const totals = page.slice(page.indexOf("const liveScoringTrafficTotals ="), page.indexOf("const scoringSessions ="));
    return new Function("performanceGA4SummaryResponse", "demoMode", ts.transpileModule(`${parser}\n${totals}\nreturn { totals: scoringTrafficTotals, available: scoringTrafficMetricAvailability.conversions };`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText)(
      { overviewTotals: { sessions: 133, users: 11, conversions, pageviews: 1137, engagedSessions: 96, conversionRate: 0.7518796992481203 } }, false,
    );
  };
  it.each([null, undefined, "", " ", false, true, [], [1], {}, "bad", Infinity, -1])("withholds missing or invalid conversions %j instead of a verified zero", value => {
    const result = scoring(value);
    expect(result.available).toBe(false);
    expect(Number.isNaN(result.totals.conversions)).toBe(true);
    expect(result.totals.sessions).toBe(133);
    expect(result.totals.users).toBe(11);
  });
  it.each([0, "0", 1, "1", 0.25])("preserves recorded conversions including zero and fractional credit: %j", value => {
    expect(scoring(value)).toMatchObject({ available: true, totals: { conversions: Number(value), sessions: 133, users: 11 } });
  });
});

describe("Performance Summary saved financial read recovery", () => {
  it.each(["performanceGA4RevenueResponse", "historicalRevenueResponse", "performanceGA4SpendResponse", "historicalSpendResponse", "performanceGA4SpendSourcesResponse", "performanceGA4RevenueSourcesResponse"])("rechecks %s on the existing refresh cadence and focus", binding => {
    const query = options(binding, vi.fn());
    expect(query).toMatchObject({ staleTime: 0, refetchInterval: 30000, refetchIntervalInBackground: false, refetchOnWindowFocus: true });
  });
  it("reads an exact historical snapshot when the native Overview period is unavailable", async () => {
    const fetch = vi.fn(async (url: string) => url.includes("/ga4-to-date?") ? response({}, 503)
      : url.includes("/revenue-to-date?") ? response(imported("2026-11-30")) : response({ success: true, snapshot: snapshot("2026-11-30") }));
    await expect(options("historicalRevenueResponse", fetch).queryFn()).resolves.toEqual(fixture().prior);
    expect(fetch.mock.calls.map(([url]) => url)).toEqual([
      "/api/campaigns/campaign/ga4-to-date?propertyId=123&insightsScope=1&readOnly=1&financialHistory=1&endDate=2026-11-30",
      "/api/campaigns/campaign/revenue-to-date?platformContext=ga4&endDate=2026-11-30",
      "/api/campaigns/campaign/financial-daily-snapshot?throughDate=2026-11-30&verifyNativeScope=1",
    ]);
  });
  it.each([401, 403, 404, 500])("does not fall back around native access/HTTP %s failures", async status => {
    const fetch = vi.fn(async (url: string) => url.includes("/ga4-to-date?") ? response({}, status) : response(imported("2026-11-30")));
    await expect(options("historicalRevenueResponse", fetch).queryFn()).rejects.toThrow();
    expect(fetch).toHaveBeenCalledTimes(2);
  });
  it.each(["wrong campaign", "wrong date", "missing", "failed"])("rejects %s snapshot responses instead of using a nearby day", async mode => {
    const saved: any = { success: true, snapshot: snapshot("2026-11-30") };
    if (mode === "wrong campaign") saved.snapshot.campaignId = "other";
    if (mode === "wrong date") saved.snapshot.reportingDate = "2026-11-29";
    if (mode === "missing") saved.snapshot = null;
    const fetch = vi.fn(async (url: string) => url.includes("/ga4-to-date?") ? response({}, 503)
      : url.includes("/revenue-to-date?") ? response(imported("2026-11-30")) : response(saved, mode === "failed" ? 503 : 200));
    await expect(options("historicalRevenueResponse", fetch).queryFn()).rejects.toThrow("Exact saved Revenue history is unavailable");
  });
});

describe("Exact saved native revenue compatibility", () => {
  const value = (f: any, ids: string[] | null = []) => savedNativeRevenueComparison(f.current, f.prior, "campaign", "2026-11-30", ids);
  it("returns the persisted prior value, preserving zero and refunds", () => {
    for (const amount of ["40.50", "0.00", "-12.25"]) { const f = fixture(); f.prior.snapshot = snapshot("2026-11-30", amount); expect(value(f)).toBe(Number(amount)); }
  });
  it.each([null, ["new-source"]])("rejects unknown or imported active source sets: %j", ids => expect(value(fixture(), ids)).toBeNull());
  const changes: Array<[string, (f: any) => void]> = [
    ["campaign", f => f.prior.snapshot.campaignId = "other"],
    ["date", f => f.prior.snapshot.reportingDate = "2026-11-29"],
    ["type", f => f.prior.snapshot.snapshotType = "daily"],
    ["version", f => f.prior.snapshot.metrics.financialDaily.version = "old"],
    ["currency", f => f.prior.snapshot.metrics.financialDaily.currency = "USD"],
    ["start", f => f.prior.snapshot.metrics.financialDaily.currentValueWindow.startDate = "2026-11-01"],
    ["end", f => f.prior.snapshot.metrics.financialDaily.currentValueWindow.endDate = "2026-11-29"],
    ["coverage", f => f.prior.snapshot.metrics.financialDaily.currentValueWindow.dataThroughDate = "2026-11-29"],
    ["native coverage", f => f.prior.snapshot.metrics.financialDaily.currentValueWindow.nativeDataThroughDate = "2026-11-29"],
    ["timezone", f => f.prior.snapshot.metrics.financialDaily.currentValueWindow.reportingTimeZone = "Europe/Amsterdam"],
    ["mode", f => f.prior.snapshot.metrics.financialDaily.currentValueWindow.mode = "initial_import_to_latest_completed_day"],
    ["unavailable", f => f.prior.snapshot.metrics.financialDaily.inputs.revenue.available = false],
    ["mixed", f => f.prior.snapshot.metrics.financialDaily.inputs.revenue.sources.push("revenue-source:old")],
    ["null value", f => f.prior.snapshot.metrics.financialDaily.inputs.revenue.value = null],
    ["NaN", f => f.prior.snapshot.metrics.financialDaily.inputs.revenue.value = "NaN"],
    ["publication date", f => f.prior.snapshot.metrics.revenuePublication.reportingDate = "2026-11-29"],
    ["publication version", f => f.prior.snapshot.metrics.revenuePublication.version = 0],
    ["publication pending", f => f.prior.snapshot.metrics.revenuePublication.pendingSourceIds.push("pending")],
    ["publication source", f => f.prior.snapshot.metrics.revenuePublication.sources.old = {}],
    ["display source", f => f.prior.snapshot.metrics.revenuePublication.display.sources.push({})],
    ["display mismatch", f => f.prior.snapshot.metrics.revenuePublication.display.nativeRevenue = 50],
    ["imported amount", f => f.prior.imported.totalRevenue = 1],
    ["imported IDs", f => f.prior.imported.sourceIds.push("old")],
    ["imported date", f => f.prior.imported.endDate = "2026-11-29"],
    ["current mismatch", f => f.current.native.totals.revenue = 50],
    ["current metric", f => f.current.native.revenueMetric = "purchaseRevenue"],
    ["current unavailable", f => f.current.snapshot.metrics.financialDaily.inputs.revenue.available = false],
    ["missing snapshot", f => f.prior.snapshot = null],
  ];
  it.each(changes)("withholds %s rather than estimating revenue", (_, change) => { const f = fixture(); change(f); expect(value(f)).toBeNull(); });
});

describe("Historical financial scope verification", () => {
  const source = readFileSync("server/storage.ts", "utf8");
  const tree = ts.createSourceFile("storage.ts", source, ts.ScriptTarget.Latest, true);
  const cls = tree.statements.find(n => ts.isClassDeclaration(n) && n.name?.text === "DatabaseStorage") as ts.ClassDeclaration;
  const method = cls.members.find(n => n.name?.getText(tree) === "getLatestFinancialDailySnapshot")!.getText(tree);
  const setup = (mode = "valid") => {
    const saved: any = snapshot("2026-11-30"), work: any = { scopeHash: "verified-scope" };
    if (mode === "missing receipt") delete saved.metrics.revenuePublication;
    if (mode === "invalidated") work.scopeHash = "invalidated:old-work";
    const tables: any = Object.fromEntries(["metricSnapshots", "campaigns", "ga4RefreshWork"].map(name => [name, new Proxy({ name }, { get: (t, key) => key in t ? t[key as keyof typeof t] : name + "." + String(key) })]));
    const tx: any = { select: () => ({ from: (table: any) => { const query: any = { where: () => query, orderBy: () => query, limit: async () => table === tables.metricSnapshots ? [saved] : table === tables.campaigns ? [{ currency: "EUR", ownerId: "owner" }] : mode === "missing work" ? [] : [work] }; return query; } }) };
    const db = { ...tx, transaction: vi.fn(async (read: any, config: any) => { expect(config).toEqual({ isolationLevel: "repeatable read", accessMode: "read only" }); return read(tx); }) };
    const scope = vi.fn(async () => mode === "missing scope" ? null : { scopeHash: mode === "changed scope" ? "changed" : "verified-scope" });
    const values = { db, ...tables, eq: (...a: any[]) => a, and: (...a: any[]) => a, lte: (...a: any[]) => a, desc: (a: any) => a, financialDailySnapshotInputSchema: { safeParse: () => ({ success: mode !== "invalid schema" }) }, scope };
    const instance = new Function(...Object.keys(values), ts.transpileModule(`return new class { readGA4RefreshWorkScope = scope; ${method} };`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText)(...Object.values(values));
    return { instance, db, scope, saved };
  };
  it("preserves the default snapshot read without running scope verification", async () => {
    const f = setup(); expect(await f.instance.getLatestFinancialDailySnapshot("campaign", "2026-11-30")).toEqual(f.saved);
    expect(f.scope).not.toHaveBeenCalled(); expect(f.db.transaction).not.toHaveBeenCalled();
  });
  it("requires completed work in the current campaign scope inside a read-only transaction", async () => {
    const f = setup(); expect(await f.instance.getLatestFinancialDailySnapshot("campaign", "2026-11-30", true)).toEqual(f.saved);
    expect(f.scope).toHaveBeenCalledWith(expect.anything(), "campaign", "owner", { workId: "completed-work", readOnly: true });
    expect(f.db.transaction).toHaveBeenCalledTimes(1);
  });
  it.each(["missing receipt", "missing work", "invalidated", "changed scope", "missing scope", "invalid schema"])("withholds %s history", async mode => {
    const f = setup(mode); expect(await f.instance.getLatestFinancialDailySnapshot("campaign", "2026-11-30", true)).toBeNull();
  });
});
