import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import ts from "typescript";
import { describe, expect, it, vi } from "vitest";
import { and, eq, gte, lte, getTableName } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import { campaigns, ga4Connections, ga4OverviewSnapshots, ga4DailyMetrics } from "../shared/schema";
import { normalizeGA4InsightsDailyMetricValues } from "../shared/ga4-insights";
import { parseGA4FinancialNumber } from "../shared/ga4-financial-source";
import { datedNativeRevenueResponsesCompatible } from "../client/src/lib/performance-financial-source-dates";

const source = readFileSync("server/storage.ts", "utf8");
const ast = ts.createSourceFile("storage.ts", source, ts.ScriptTarget.Latest, true);
const declaration = ast.statements.find(n => ts.isClassDeclaration(n) && n.name?.text === "DatabaseStorage") as ts.ClassDeclaration;
const method = declaration.members.find(n => n.name?.getText(ast) === "getGA4HistoricalFinancialTotals")!.getText(ast);
const factory = ts.transpileModule(`return new class { ${method} readGA4PublicationVersion = publication; };`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
const fixture = () => {
  const campaign: any = { id: "campaign", ownerId: "owner", clientId: "client", currency: "EUR", ga4CampaignFilter: '["coffee_bags","served_here"]', reportingTimeZone: "Europe/London" };
  const connection: any = { id: "connection", campaignId: "campaign", propertyId: "123", importStartDate: "2026-11-20", connectedAt: "2026-11-20T08:00:00Z", method: "service_account", isPrimary: true, isActive: true };
  const scope = createHash("sha256").update(JSON.stringify([campaign.id, connection.id, connection.method, connection.isPrimary, JSON.stringify([
    campaign.ownerId, campaign.clientId, connection.propertyId, connection.connectedAt, campaign.ga4CampaignFilter, campaign.reportingTimeZone, campaign.currency, connection.importStartDate,
  ])])).digest("hex");
  const saved: any = { campaignId: "campaign", propertyId: "123", windowStart: "2026-11-20", windowEnd: "2026-12-01", campaignBreakdown: {
    meta: { propertyId: "123", currencyCode: "EUR", revenueMetric: "totalRevenue", dailyHistoryRefresh: { version: 1, scope, reportingDate: "2026-12-01" } },
    totals: { revenue: 40.5, conversions: 1 },
  } };
  const daily: any[] = Array.from({ length: 12 }, (_, i) => ({ campaignId: "campaign", propertyId: "123", date: new Date(Date.UTC(2026, 10, 20 + i)).toISOString().slice(0, 10),
    sessions: 1, users: 1, pageviews: 1, engagedSessions: 1, engagementRate: 1, revenue: i === 0 ? "40.50" : "0", conversions: i === 0 ? 1 : 0,
    revenueMetric: i === 0 ? "totalRevenue" : null, isSimulated: false }));
  return { campaign, connection, saved, daily, expected: structuredClone(campaign), version: "completed-publication", busy: false };
};
async function run(f = fixture(), endDate = "2026-11-24", startDate = "2026-11-20") {
  const queries: any[] = [], records: Record<string, any[]> = { campaigns: f.campaign ? [f.campaign] : [], ga4_connections: f.connection ? [f.connection] : [], ga4_overview_snapshots: f.saved ? [f.saved] : [], ga4_daily_metrics: f.daily };
  const tx = { select: () => ({ from: (table: any) => {
    const name = getTableName(table), rows = records[name];
    return { where: (where: any) => { queries.push({ table: name, ...new PgDialect().sqlToQuery(where) }); return {
      limit: async () => rows, orderBy: async () => rows, then: (resolve: any) => Promise.resolve(rows).then(resolve),
    }; } };
  } }) };
  const db = { transaction: vi.fn(async (fn: any) => fn(tx)) };
  const publication = vi.fn(async () => { if (f.busy) throw new Error("GA4_REFRESH_PUBLICATION_BUSY"); return f.version; });
  const bindings = { db, publication, campaigns, ga4Connections, ga4OverviewSnapshots, ga4DailyMetrics, and, eq, gte, lte, createHash, normalizeGA4InsightsDailyMetricValues, parseGA4FinancialNumber };
  const storage = new Function(...Object.keys(bindings), factory)(...Object.values(bindings));
  const result = await storage.getGA4HistoricalFinancialTotals("campaign", "123", startDate, endDate, f.expected);
  return { result, db, queries, publication };
}

describe("saved native financial history", () => {
  it("rejects an absent owner before reading any rows", async () => {
    const f = fixture(); f.expected.ownerId = null;
    const result = await run(f); expect(result.result).toBeNull(); expect(result.db.transaction).not.toHaveBeenCalled();
  });
  it("recovers an exact missing day without requiring an old financial snapshot or changing data", async () => {
    const f = fixture(), before = structuredClone(f), { result, db, queries } = await run(f);
    expect(result).toEqual({ revenue: 40.5, conversions: 1, historyBasis: { endDate: "2026-12-01", revenue: 40.5 } });
    expect(f).toEqual(before);
    expect(db.transaction).toHaveBeenCalledWith(expect.any(Function), { isolationLevel: "repeatable read", accessMode: "read only" });
    expect(queries[0].params).toEqual(["campaign", "owner"]);
    expect(queries.at(-1).params).toEqual(["campaign", "123", "2026-11-20", "2026-12-01"]);
  });
  it("handles recorded zeros, signed revenue, fractional conversion credits and the exact cutoff", async () => {
    const f = fixture(); f.daily[0].revenue = "0"; f.daily[0].conversions = 0;
    f.daily[5].revenue = "40.5"; f.daily[5].conversions = 1; f.daily[5].revenueMetric = "totalRevenue";
    expect((await run(f)).result?.revenue).toBe(0);
    expect((await run(f, "2026-11-25")).result?.revenue).toBe(40.5);
    f.daily[0].revenue = "-5.50"; f.daily[0].conversions = 0.25; f.saved.campaignBreakdown.totals = { revenue: 35, conversions: 1.25 };
    expect((await run(f)).result).toMatchObject({ revenue: -5.5, conversions: 0.25 });
  });
  it.each(["2026-11-19", "2026-12-01", "2026-12-02", "2026-11-31", "invalid"])("rejects an invalid or non-historical cutoff %s", async date => {
    expect((await run(fixture(), date)).result).toBeNull();
  });
  it.each([
    ["missing date", (f: any) => f.daily.splice(2, 1)],
    ["duplicate date", (f: any) => f.daily[2] = { ...f.daily[1] }],
    ["unordered dates", (f: any) => f.daily.reverse()],
    ["foreign campaign", (f: any) => f.daily[0].campaignId = "other"],
    ["foreign property", (f: any) => f.daily[0].propertyId = "other"],
    ["simulation", (f: any) => f.daily[0].isSimulated = true],
    ["wrong revenue metric", (f: any) => f.daily[0].revenueMetric = "purchaseRevenue"],
    ["untyped nonzero revenue", (f: any) => f.daily[0].revenueMetric = null],
    ["unreconciled revenue", (f: any) => f.daily[0].revenue = "45.50"],
    ["unreconciled conversions", (f: any) => f.daily[0].conversions = 2],
    ["missing scope", (f: any) => delete f.saved.campaignBreakdown.meta.dailyHistoryRefresh],
    ["scope version", (f: any) => f.saved.campaignBreakdown.meta.dailyHistoryRefresh.version = 2],
    ["scope date", (f: any) => f.saved.campaignBreakdown.meta.dailyHistoryRefresh.reportingDate = "2026-11-30"],
    ["scope hash", (f: any) => f.saved.campaignBreakdown.meta.dailyHistoryRefresh.scope = "other"],
    ["connection changed", (f: any) => f.connection.connectedAt = "2026-11-21T08:00:00Z"],
    ["owner changed", (f: any) => f.campaign.ownerId = "other"],
    ["currency changed", (f: any) => f.campaign.currency = "USD"],
    ["selection changed", (f: any) => f.campaign.ga4CampaignFilter = '["other"]'],
    ["timezone changed", (f: any) => f.campaign.reportingTimeZone = "UTC"],
    ["currency proof", (f: any) => f.saved.campaignBreakdown.meta.currencyCode = "USD"],
    ["property proof", (f: any) => f.saved.campaignBreakdown.meta.propertyId = "other"],
    ["aggregate metric", (f: any) => f.saved.campaignBreakdown.meta.revenueMetric = "purchaseRevenue"],
    ["import start", (f: any) => f.connection.importStartDate = "2026-11-21"],
    ["snapshot start", (f: any) => f.saved.windowStart = "2026-11-21"],
    ["missing publication", (f: any) => f.version = null],
    ["in-progress publication", (f: any) => f.busy = true],
  ])("fails closed for %s", async (_label, mutate) => {
    const f = fixture(); (mutate as Function)(f); expect((await run(f)).result).toBeNull();
  });
  it.each([null, undefined, "", "  ", "NaN", Infinity, {}, true])("rejects malformed financial values %s", async value => {
    for (const key of ["revenue", "conversions"]) { const f = fixture(); f.daily[0][key] = value; expect((await run(f)).result).toBeNull(); }
  });
});

describe("historical revenue publication compatibility", () => {
  const current = { success: true, propertyId: "123", currencyCode: "EUR", revenueMetric: "totalRevenue", startDate: "2025-11-20", endDate: "2026-12-01", totals: { revenue: 40.5 } };
  const prior = () => ({ ...current, endDate: "2026-11-24", historyBasis: { endDate: current.endDate, revenue: 40.5 } });
  it("accepts a reconciled baseline, including zero and negative prior revenue", () => {
    for (const revenue of [40.5, 0, -5.5]) expect(datedNativeRevenueResponsesCompatible(current, { ...prior(), totals: { revenue } })).toBe(true);
  });
  it.each([null, {}, { endDate: "2026-11-30", revenue: 40.5 }, { endDate: "2026-12-01", revenue: 41 }, { endDate: "2026-12-01", revenue: "40.5" }])("rejects stale or malformed history proof %j", historyBasis => {
    expect(datedNativeRevenueResponsesCompatible(current, { ...prior(), historyBasis })).toBe(false);
  });
  it("rejects a mixed import start and current/future historical cutoff", () => {
    expect(datedNativeRevenueResponsesCompatible(current, { ...prior(), startDate: "2026-01-01" })).toBe(false);
    expect(datedNativeRevenueResponsesCompatible(current, { ...prior(), endDate: current.endDate })).toBe(false);
  });
});
