import { describe, expect, it } from "vitest";
import {
  expandTrendRowsToCalendarWindow, filterTrendRowsToCalendarWindow, formatTrendComparison,
  isValidTrendDate, resolveSavedTrendNativeRevenue, validateTrendAggregateResponse,
} from "../client/src/lib/trend-analysis-cumulative";

const args = () => ({
  campaignId: "campaign", propertyId: "property", comparisonDate: "2026-11-17", currency: "EUR",
  outcomeTotals: {
    performanceSummary: {
      campaignId: "campaign", sources: [{ id: "ga4", connected: true, category: "web_analytics" }],
      currentValueWindow: { startDate: "2025-11-20", dataThroughDate: "2026-12-01" },
      totals: { revenue: { available: true, value: 40.5 } },
    },
    financialInputs: { revenue: [{ id: "ga4_native_revenue", value: 40.5, campaignId: "campaign", currency: "EUR",
      currencyVerified: true, scopeMode: "campaign_to_date", startDate: "2025-11-20", endDate: "2026-12-01" }] },
  },
});
const history = () => ({ success: true, validationReadOnly: true, propertyId: "property", currencyCode: "EUR",
  startDate: "2025-11-20", endDate: "2026-11-17", revenueMetric: "totalRevenue", totals: { revenue: 0 },
  historyBasis: { endDate: "2026-12-01", revenue: 40.5 } });

describe("Trend saved revenue compatibility", () => {
  it("combines the exact saved native and HubSpot baselines while preserving current totals", () => {
    const current: any = args(), saved: any = history();
    current.outcomeTotals.financialInputs.revenue[0].value = 211.25;
    current.outcomeTotals.financialInputs.revenue.push({ id: "hubspot", campaignId: "campaign", currency: "EUR", currencyVerified: true,
      scopeMode: "source_to_date", startDate: "1900-01-01", endDate: "2026-12-01", value: 200 });
    current.outcomeTotals.performanceSummary.totals.revenue.value = 411.25;
    saved.totals.revenue = 112.7; saved.importedRevenue = 0;
    Object.assign(saved.historyBasis, { revenue: 211.25, importedRevenue: 200, revenueSourceIds: ["hubspot"] });
    const before = structuredClone(current);
    expect(resolveSavedTrendNativeRevenue(saved, current)).toBe(112.7);
    expect(formatTrendComparison({ current: 411.25, previous: 112.7, comparisonDate: current.comparisonDate, kind: "currency", currency: "EUR" })?.value).toBe("+€298.55 (+264.9%)");
    expect(current).toEqual(before);
    for (const change of [
      (s: any) => delete s.importedRevenue, (s: any) => s.importedRevenue = "0", (s: any) => s.historyBasis.importedRevenue = 201,
      (s: any) => s.historyBasis.importedRevenue = NaN, (s: any) => s.historyBasis.revenueSourceIds = ["other"],
    ]) { const invalid = structuredClone(saved); change(invalid); expect(resolveSavedTrendNativeRevenue(invalid, current)).toBeNull(); }
  });
  it.each([0, 40.5, -12.5])("uses verified saved revenue %s without requiring a materialized comparison snapshot", value => {
    expect(resolveSavedTrendNativeRevenue({ ...history(), totals: { revenue: value } }, args())).toBe(value);
  });
  it.each(["property", "currency", "cutoff", "start", "metric", "read-only", "basis-date", "basis-total", "missing", "malformed"])("withholds a mismatched %s response", mismatch => {
    const saved: any = history();
    if (mismatch === "property") saved.propertyId = "other";
    if (mismatch === "currency") saved.currencyCode = "USD";
    if (mismatch === "cutoff") saved.endDate = "2026-11-16";
    if (mismatch === "start") saved.startDate = "2026-11-01";
    if (mismatch === "metric") saved.revenueMetric = "purchaseRevenue";
    if (mismatch === "read-only") saved.validationReadOnly = false;
    if (mismatch === "basis-date") saved.historyBasis.endDate = "2026-11-30";
    if (mismatch === "basis-total") saved.historyBasis.revenue = 999;
    if (mismatch === "missing") saved.totals.revenue = null;
    if (mismatch === "malformed") saved.totals.revenue = "40.50";
    expect(resolveSavedTrendNativeRevenue(saved, args())).toBeNull();
  });
  it.each(["campaign", "native-currency", "native-scope", "native-date", "amount", "imported", "paid-source"])("does not use native-only history for incompatible current %s", mismatch => {
    const current: any = args(), totals = current.outcomeTotals;
    if (mismatch === "campaign") totals.performanceSummary.campaignId = "other";
    if (mismatch === "native-currency") totals.financialInputs.revenue[0].currencyVerified = false;
    if (mismatch === "native-scope") totals.financialInputs.revenue[0].scopeMode = "source_to_date";
    if (mismatch === "native-date") totals.financialInputs.revenue[0].endDate = "2026-11-30";
    if (mismatch === "amount") totals.performanceSummary.totals.revenue.value = 999;
    if (mismatch === "imported") totals.financialInputs.revenue.push({ ...totals.financialInputs.revenue[0], id: "shopify" });
    if (mismatch === "paid-source") totals.performanceSummary.sources.push({ id: "meta", connected: true });
    expect(resolveSavedTrendNativeRevenue(history(), current)).toBeNull();
  });
});

describe("Trend zero baselines and date validation", () => {
  it("shows absolute conversion and revenue increases and rate-point changes from zero", () => {
    const base = { previous: 0, comparisonDate: "2026-11-17" };
    expect(formatTrendComparison({ ...base, current: 1, kind: "count" })?.value).toBe("+1");
    expect(formatTrendComparison({ ...base, current: 40.5, kind: "currency", currency: "EUR" })?.value).toBe("+€40.50");
    expect(formatTrendComparison({ ...base, current: 0.751879699, kind: "rate" })?.value).toBe("+0.75 percentage points");
    expect(formatTrendComparison({ ...base, current: 0, kind: "count" })?.value).toBe("0");
    expect(formatTrendComparison({ ...base, current: -12.5, kind: "currency", currency: "EUR" })?.value).toBe("-€12.50");
  });
  it("preserves positive-baseline percentages and withholds unknown and negative baselines", () => {
    expect(formatTrendComparison({ current: 133, previous: 93, comparisonDate: "2026-11-01", kind: "count" })?.value).toBe("+40 (+43.0%)");
    for (const previous of [NaN, Infinity, -1]) expect(formatTrendComparison({ current: 1, previous, comparisonDate: "2026-11-01", kind: "count" })).toBeNull();
  });
  it.each(["invalid", "2026-99-99", "2026-02-29", "2026-11-31", "2026-1-01"])("rejects invalid date %s without a render exception", date => {
    expect(isValidTrendDate(date)).toBe(false);
    expect(filterTrendRowsToCalendarWindow([], date, 7)).toEqual([]);
    expect(expandTrendRowsToCalendarWindow([], date, 7)).toEqual([]);
    expect(formatTrendComparison({ current: 1, previous: 0, comparisonDate: date, kind: "count" })).toBeNull();
  });
  it("accepts real leap days", () => expect(isValidTrendDate("2024-02-29")).toBe(true));
});

describe("Trend aggregate response validation", () => {
  const response = () => ({ success: true, trendAnalysis: { version: "trend_analysis_aggregate_v1", campaignId: "campaign",
    dateRange: "7days", startDate: "2026-11-18", endDate: "2026-12-01", sources: [{ id: "ga4", includedMetrics: ["sessions"] }],
    dailyTotals: [{ date: "2026-12-01", metrics: { sessions: 0, revenue: -25, cvr: null } }] } });
  it("accepts available zero, refunds and unavailable rates", () => {
    const data = response(); expect(validateTrendAggregateResponse(data, "campaign", "7days")).toBe(data);
  });
  it.each(["campaign", "window", "start", "date", "duplicate", "row", "source", "metric"])("rejects malformed %s before it replaces cached data", mismatch => {
    const data: any = response(), aggregate = data.trendAnalysis;
    if (mismatch === "campaign") aggregate.campaignId = "other";
    if (mismatch === "window") aggregate.dateRange = "90days";
    if (mismatch === "start") aggregate.startDate = "2026-99-99";
    if (mismatch === "date") aggregate.dailyTotals[0].date = "invalid";
    if (mismatch === "duplicate") aggregate.dailyTotals.push(aggregate.dailyTotals[0]);
    if (mismatch === "row") aggregate.dailyTotals = [null];
    if (mismatch === "source") aggregate.sources = [null];
    if (mismatch === "metric") aggregate.dailyTotals[0].metrics.sessions = "broken";
    expect(() => validateTrendAggregateResponse(data, "campaign", "7days")).toThrow("could not be verified");
  });
});
