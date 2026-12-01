import { describe, expect, it } from "vitest";
import { validateFinancialAnalysisResponse } from "../client/src/lib/financial-executive-actions";

const campaign = { id: "coffee", currency: "EUR", reportingTimeZone: "Europe/London" };
const fixture = () => ({
  success: true, campaignId: campaign.id,
  performanceSummary: {
    campaignId: campaign.id, version: "performance_summary_aggregate_v3",
    currentValueWindow: { mode: "initial_import_to_latest_available_day", startDate: "2025-11-20", endDate: "2026-12-01", dataThroughDate: "2026-12-01", reportingTimeZone: campaign.reportingTimeZone } as any,
    totals: Object.fromEntries(["spend", "revenue", "conversions", "roas", "roi", "cpa", "cpc", "cpm", "ctr", "cvr"].map(key => [key, {
      available: ["revenue", "conversions", "cvr"].includes(key), value: key === "revenue" ? 40.5 : key === "conversions" ? 1 : key === "cvr" ? 0.7518796992481203 : null,
      sources: ["revenue", "conversions", "cvr"].includes(key) ? ["ga4"] : [], unavailableReasons: [],
    }])),
    sources: [{ id: "ga4", label: "Google Analytics", connected: true, includedMetrics: ["revenue", "conversions"], metrics: { revenue: 40.5, conversions: 1 } }],
  },
  financialInputs: { revenue: [{ id: "ga4_native_revenue", label: "GA4 Revenue", value: 40.5, campaignId: campaign.id, scopeMode: "campaign_to_date", startDate: "2025-11-20", endDate: "2026-12-01", currency: "EUR", currencyVerified: true }], spend: [] as any[] },
});

describe("Budget financial response validation", () => {
  it("retains the saved values and native session conversion rate without recalculating", () => {
    const data = fixture(), before = structuredClone(data);
    expect(validateFinancialAnalysisResponse(data, campaign)).toBe(data);
    expect(data).toEqual(before);
  });
  it("preserves the existing non-cumulative contract while still rejecting invalid values and campaign scope", () => {
    const data = fixture(); data.performanceSummary.version = "performance_summary_aggregate_v2";
    delete data.performanceSummary.currentValueWindow;
    expect(validateFinancialAnalysisResponse(data, campaign)).toBe(data);
    data.performanceSummary.totals.revenue.value = null;
    expect(() => validateFinancialAnalysisResponse(data, campaign)).toThrow();
    data.performanceSummary.totals.revenue.value = 40.5; data.campaignId = "other";
    expect(() => validateFinancialAnalysisResponse(data, campaign)).toThrow();
  });
  it.each([null, undefined, "", "  ", false, true, [], {}, "bad", "0x10", NaN, Infinity])("rejects malformed available financial values: %s", value => {
    const data = fixture(); data.performanceSummary.totals.revenue.value = value as any;
    expect(() => validateFinancialAnalysisResponse(data, campaign)).toThrow("could not be verified");
  });
  it.each([0, "0", -10, "-10", 40.5])("preserves known zero and signed revenue: %s", value => {
    const data = fixture(); data.performanceSummary.totals.revenue.value = value as any; data.financialInputs.revenue[0].value = value as any;
    expect(validateFinancialAnalysisResponse(data, campaign)).toBe(data);
  });
  it.each([
    (d: any) => { d.campaignId = "other"; },
    (d: any) => { d.performanceSummary.campaignId = "other"; },
    (d: any) => { delete d.performanceSummary.currentValueWindow; },
    (d: any) => { d.performanceSummary.version = "old"; },
    (d: any) => { d.performanceSummary.currentValueWindow.endDate = "2026-02-30"; },
    (d: any) => { d.performanceSummary.currentValueWindow.startDate = "2027-01-01"; },
    (d: any) => { d.performanceSummary.currentValueWindow.dataThroughDate = "2026-11-30"; },
    (d: any) => { d.performanceSummary.currentValueWindow.reportingTimeZone = "Europe/Amsterdam"; },
    (d: any) => { d.financialInputs.revenue[0].value = 999; },
    (d: any) => { d.financialInputs.revenue[0].campaignId = "other"; },
    (d: any) => { d.financialInputs.revenue[0].currency = "USD"; },
    (d: any) => { d.financialInputs.revenue[0].currencyVerified = false; },
    (d: any) => { d.financialInputs.revenue[0].startDate = "2026-11-01"; },
    (d: any) => { d.financialInputs.revenue[0].endDate = "2026-11-30"; },
    (d: any) => { d.financialInputs.revenue[0].scopeMode = "source_to_date"; },
    (d: any) => { d.financialInputs.revenue.push(d.financialInputs.revenue[0]); },
    (d: any) => { d.financialInputs.revenue = []; },
    (d: any) => { d.performanceSummary.sources = [null]; },
    (d: any) => { d.performanceSummary.sources[0].metrics.revenue = null; },
  ])("rejects incompatible scope, dates and provenance %#", change => {
    const data = fixture(); change(data);
    expect(() => validateFinancialAnalysisResponse(data, campaign)).toThrow();
  });
  it("accepts exact source-to-date refunds and zero spend without excluding older imported history", () => {
    const data = fixture();
    data.financialInputs.revenue.push({ ...data.financialInputs.revenue[0], id: "refund", label: "Saved refund", value: -10, scopeMode: "source_to_date", startDate: "1900-01-01" });
    data.performanceSummary.totals.revenue.value = 30.5;
    data.financialInputs.spend.push({ ...data.financialInputs.revenue[1], id: "spend", value: 0 });
    data.performanceSummary.totals.spend = { available: true, value: 0, sources: ["canonical_spend_sources"], unavailableReasons: [] };
    data.performanceSummary.totals.cpa = { available: true, value: 0, sources: ["spend", "conversions"], unavailableReasons: [] };
    expect(validateFinancialAnalysisResponse(data, campaign)).toBe(data);
    data.financialInputs.spend[0].value = -1;
    expect(() => validateFinancialAnalysisResponse(data, campaign)).toThrow();
  });
  it("accepts an explicitly identified earlier native cutoff while source history reaches the current cutoff", () => {
    const data = fixture(); data.performanceSummary.currentValueWindow.nativeDataThroughDate = "2026-11-30";
    data.financialInputs.revenue[0].endDate = "2026-11-30";
    expect(validateFinancialAnalysisResponse(data, campaign)).toBe(data);
    data.performanceSummary.currentValueWindow.nativeDataThroughDate = "2026-12-02";
    expect(() => validateFinancialAnalysisResponse(data, campaign)).toThrow();
  });
});
