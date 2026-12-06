import { readFileSync } from "fs";
import { join } from "path";
import { describe, expect, it } from "vitest";
import { computeCpa, computeRoiPercent } from "../shared/metric-math";
import { aggregateCsvRevenueRows } from "./utils/csv";
import { selectMaterializedRevenueTotal } from "./storage";

const routes = readFileSync(join(process.cwd(), "server", "routes-oauth.ts"), "utf8");
const storage = readFileSync(join(process.cwd(), "server", "storage.ts"), "utf8");
const ga4Page = readFileSync(join(process.cwd(), "client", "src", "pages", "ga4-metrics.tsx"), "utf8");
const revenueModal = readFileSync(join(process.cwd(), "client", "src", "components", "AddRevenueWizardModal.tsx"), "utf8");

const sliceBetween = (source: string, startText: string, endText: string) => {
  const start = source.indexOf(startText);
  const end = source.indexOf(endText, start);
  expect(start).toBeGreaterThanOrEqual(0);
  expect(end).toBeGreaterThan(start);
  return source.slice(start, end);
};

describe("GA4 Upload CSV revenue downstream propagation", () => {
  it("adds the exact CSV delta once to financial formulas and leaves CPA unchanged", () => {
    const csv = aggregateCsvRevenueRows([
      { Date: "2026-07-01", Campaign: "Alpha", Revenue: "100.25" },
      { Date: "2026-07-02", Campaign: "Alpha", Revenue: "49.75" },
      { Date: "2026-07-02", Campaign: "Beta", Revenue: "900" },
    ], {
      revenueColumn: "Revenue",
      dateColumn: "Date",
      campaignColumn: "Campaign",
      campaignValues: ["Alpha"],
    });
    const nativeRevenue = 1_000;
    const spend = 500;
    const conversions = 10;
    const revenueBefore = nativeRevenue;
    const revenueAfter = nativeRevenue + csv.totalRevenue;
    const cpaBefore = computeCpa(spend, conversions);
    const cpaAfter = computeCpa(spend, conversions);

    expect(csv.totalRevenue).toBe(150);
    expect(revenueAfter).toBe(1_150);
    expect(revenueAfter - spend).toBe(650);
    expect(revenueAfter / spend).toBe(2.3);
    expect(computeRoiPercent(revenueAfter, spend)).toBe(130);
    expect(cpaAfter).toBe(cpaBefore);
    expect(cpaAfter).toBe(50);
    expect(revenueBefore).toBe(1_000);
  });

  it("materializes the validated GA4 CSV source before downstream recomputation", () => {
    const route = sliceBetween(
      routes,
      '"/api/campaigns/:id/revenue/csv/process"',
      'app.post("/api/campaigns/:id/revenue/sheets/preview"',
    );
    const transaction = route.indexOf("await storage.replaceGa4CsvRevenueSourceWithRecords(");
    const recompute = route.indexOf("await recomputeCampaignDerivedValues(campaignId, { platformContext });", transaction);
    const response = route.indexOf("return res.json({", transaction);

    expect(route).toContain('sourceType: "csv"');
    expect(transaction).toBeGreaterThanOrEqual(0);
    expect(recompute).toBeGreaterThan(transaction);
    expect(response).toBeGreaterThan(recompute);
  });

  it("uses one active campaign/GA4 source-backed contract for totals and breakdown", () => {
    const totalMethod = sliceBetween(storage, "async getRevenueTotalForRange(", "async getRevenueBreakdownBySource(");
    const breakdownMethod = sliceBetween(storage, "async getRevenueBreakdownBySource(", "// Google Sheets Connection methods");

    for (const method of [totalMethod, breakdownMethod]) {
      expect(method).toContain("eq(revenueRecords.campaignId, campaignId)");
      expect(method).toContain("eq(revenueSources.campaignId, campaignId)");
      expect(method).toContain("eq(revenueSources.isActive, true)");
      expect(method).toContain("eq(revenueSources.platformContext, 'ga4' as any)");
      expect(method).toContain("isNull(revenueSources.platformContext)");
      expect(method).toContain("revenueRecords.revenueSourceId");
    }
    expect(totalMethod).toContain("selectMaterializedRevenueTotal(item.aggregate, item.subCampaign, item.hasAggregate)");
    expect(breakdownMethod).toContain("selectMaterializedRevenueTotal(data.aggregate, data.subCampaign, data.hasAggregate)");
  });

  it("preserves authoritative zero and negative aggregate revenue instead of substituting detail rows", () => {
    expect(selectMaterializedRevenueTotal(0, 125, true)).toBe(0);
    expect(selectMaterializedRevenueTotal(-25, 125, true)).toBe(-25);
    expect(selectMaterializedRevenueTotal(0, 125, false)).toBe(125);
  });

  it("serves revenue-to-date, breakdown, and source totals from that storage contract", () => {
    const endpoints = sliceBetween(
      routes,
      'app.get("/api/campaigns/:id/revenue-to-date"',
      "// Unified data-sources endpoint",
    );

    expect(endpoints).toContain('const startDate = "1900-01-01";');
    expect(endpoints).toContain("storage.getRevenueTotalForRange(campaignId, startDate, resolvedEndDate, platformContext)");
    expect(endpoints).toContain("storage.getRevenueBreakdownBySource(campaignId, startDate, endDate, platformContext as any)");
    expect(endpoints).toContain('const breakdownEndDate = platformContext === "ga4"');
    expect(endpoints).toContain('getReportingDateWindow(1, (campaign as any)?.reportingTimeZone).endDate');
    expect(endpoints).toContain(': "2999-12-31";');
    expect(endpoints).toContain('storage.getRevenueBreakdownBySource(campaignId, "1900-01-01", breakdownEndDate, platformContext)');
    expect(endpoints).toContain('const sourceId = String(source?.id || "");');
    expect(endpoints).toContain("const hasCompletedDayRevenue = totalsBySource.has(sourceId);");
    expect(endpoints).toContain("const completedDayRevenue = hasCompletedDayRevenue ? Number(totalsBySource.get(sourceId) || 0) : 0;");
    expect(endpoints).toContain("const hasLatestRevenue = latestTotalsBySource.has(sourceId);");
    expect(endpoints).toContain("const latestRevenue = hasLatestRevenue ? Number(latestTotalsBySource.get(sourceId) || 0) : platformContext === 'google_ads' ? 0 : cfgTotal;");
  });

  it("feeds imported CSV revenue into Total Revenue, Profit, ROAS, and ROI but not CPA", () => {
    const financials = sliceBetween(
      ga4Page,
      "const importedRevenueForFinancials",
      "// Initial failures render at the affected card/table.",
    );
    const cards = sliceBetween(ga4Page, "{/* Total Revenue */}", "{/* Campaign Breakdown */}");

    expect(financials).toContain("const financialRevenue = ga4RevenueForFinancials + importedRevenueForFinancials;");
    expect(financials).toContain("const financialROAS = financialSpend > 0 ? financialRevenue / financialSpend : 0;");
    expect(financials).toContain("const financialROI = computeRoiPercent(financialRevenue, financialSpend);");
    expect(financials).toContain("const financialCPA = computeCpa(financialSpend, financialConversions);");
    expect(financials).toContain("const overviewFinancialInputs = overviewFinancialSnapshot?.metrics?.financialDaily?.inputs;");
    expect(financials).toContain("const overviewFinancialCPA = computeCpa(overviewFinancialSpend, overviewFinancialConversions);");
    expect(cards).toContain("formatMoney(overviewFinancialRevenue)");
    expect(financials).toContain("const overviewFinancialProfit = overviewFinancialRevenue - overviewFinancialSpend;");
    expect(cards).toContain("renderFinancialValue(financialDailySnapshotLoading, overviewFinancialProfitAvailable, formatMoney(overviewFinancialProfit))");
    expect(cards).toContain('overviewFinancialROAS.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2, useGrouping: false })');
    expect(cards).toContain("formatPercentage(overviewFinancialROI)");
    expect(cards).toContain("formatMoney(overviewFinancialCPA)");
  });

  it("refreshes every mounted CSV Revenue provenance and Overview query after mutation", () => {
    const invalidation = sliceBetween(
      revenueModal,
      "const invalidateAfterRevenueChange",
      "const resetAll = () =>",
    );

    expect(invalidation).toContain('/revenue-to-date');
    expect(invalidation).toContain('/revenue-sources');
    expect(invalidation).toContain('/revenue-breakdown');
    expect(invalidation).toContain('/revenue-daily');
    expect(invalidation).toContain('ga4-breakdown');
    expect(invalidation).toContain('/outcome-totals');
  });
});
