import { afterEach, beforeEach, expect, it, vi } from "vitest";

const pdfText = vi.hoisted((): string[] => []);
const storageMock = vi.hoisted(() => ({
  getCampaign: vi.fn(), getGA4Connections: vi.fn(), getGA4DailyMetrics: vi.fn(),
  getRevenueSources: vi.fn(), getSpendSources: vi.fn(),
  getRevenueBreakdownBySource: vi.fn(), getSpendBreakdownBySource: vi.fn(),
  getPlatformKPIs: vi.fn(), getPlatformBenchmarks: vi.fn(),
  getGA4OverviewSnapshot: vi.fn(), getLatestFinancialDailySnapshot: vi.fn(),
}));
const ga4ServiceMock = vi.hoisted(() => ({
  getMetricsWithAutoRefresh: vi.fn(), getAcquisitionBreakdown: vi.fn(),
  getLandingPagesReport: vi.fn(), getConversionEventsReport: vi.fn(),
  getTimeSeriesData: vi.fn(), getTotalsWithRevenue: vi.fn(),
}));

vi.mock("./storage", () => ({ storage: storageMock }));
vi.mock("./analytics", () => ({ ga4Service: ga4ServiceMock }));
vi.mock("./db", () => ({ db: null, pool: null }));
vi.mock("jspdf", () => ({ jsPDF: class {
  setFillColor() {} rect() {} roundedRect() {} setFontSize() {} setFont() {}
  setTextColor() {} setDrawColor() {} setLineWidth() {} line() {} circle() {}
  getTextWidth(value: unknown) { return String(value).length * 2; }
  addPage() {} splitTextToSize(value: unknown) { return [String(value)]; }
  text(value: unknown) { pdfText.push(String(value)); }
  output() { return Buffer.from("%PDF" + "x".repeat(256)); }
} }));

import { buildGA4ScheduledPdfAttachment } from "./ga4-scheduled-report-pdf";
import { createReportPdfArtifact } from "./utils/report-pdf-artifact";

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-09-16T12:00:00.000Z"));
  pdfText.length = 0;
  for (const mock of Object.values(storageMock)) mock.mockReset();
  for (const mock of Object.values(ga4ServiceMock)) mock.mockReset();
  const campaign = { id: "campaign-1", name: "Campaign", currency: "USD", reportingTimeZone: "Europe/Amsterdam", ga4CampaignFilter: "campaign-a", startDate: new Date("2026-09-01T00:00:00.000Z") };
  storageMock.getCampaign.mockResolvedValue(campaign);
  storageMock.getGA4Connections.mockResolvedValue([{ id: "ga4-1", campaignId: campaign.id, propertyId: "123", method: "access_token", accessToken: "token", isPrimary: true, lookbackDays: 30, importStartDate: "2026-09-01" }]);
  storageMock.getGA4DailyMetrics.mockResolvedValue(Array.from({ length: 15 }, (_, i) => ({ date: `2026-09-${String(i + 1).padStart(2, "0")}`, sessions: i === 14 ? 10 : 0, users: i === 14 ? 10 : 0, conversions: i === 14 ? 1 : 0, revenue: i === 14 ? "100" : "0", engagedSessions: i === 14 ? 5 : 0 })));
  storageMock.getGA4OverviewSnapshot.mockResolvedValue({ campaignId: campaign.id, propertyId: "123", windowStart: "2026-09-01", windowEnd: "2026-09-15",
    campaignBreakdown: { rows: [{ campaign: "campaign-a", sessions: 10, users: 10, conversions: 1, revenue: 100, sessionKeyEventRate: 0.1 }], totals: { sessions: 10, users: 10, conversions: 1, revenue: 100 }, meta: { currencyCode: "USD", revenueMetric: "totalRevenue" } }, landingPages: { rows: [] }, conversionEvents: { rows: [] } });
  storageMock.getLatestFinancialDailySnapshot.mockResolvedValue({ campaignId: campaign.id, reportingDate: "2026-09-15", metrics: { financialDaily: {
    version: "financial_daily_snapshot_v1", currency: "USD", currentValueWindow: { mode: "initial_import_to_latest_completed_day", startDate: "2026-09-01", endDate: "2026-09-15", dataThroughDate: "2026-09-15", reportingTimeZone: "Europe/Amsterdam" },
    inputs: { revenue: { available: true, value: "110.00", sources: ["ga4", "revenue-source:source-1"] }, spend: { available: false, value: null, sources: [] }, conversions: { available: true, value: 1, sources: ["ga4"] } },
  } } });
  storageMock.getRevenueSources.mockResolvedValue([{ id: "source-1", campaignId: campaign.id, sourceType: "csv", displayName: "Imported source", currency: "USD", isActive: true, mappingConfig: JSON.stringify({ campaignValueRevenueTotals: [{ campaignValue: "campaign-a", revenue: 15 }] }) }]);
  storageMock.getSpendSources.mockResolvedValue([]);
  storageMock.getRevenueBreakdownBySource.mockImplementation(async (_id, _start, end) => [{ sourceId: "source-1", sourceType: "csv", displayName: "Imported source", currency: "USD", revenue: end === "2026-09-16" ? 15 : 10 }]);
  storageMock.getSpendBreakdownBySource.mockResolvedValue([]);
  storageMock.getPlatformKPIs.mockResolvedValue([]);
  storageMock.getPlatformBenchmarks.mockResolvedValue([]);
  ga4ServiceMock.getMetricsWithAutoRefresh.mockResolvedValue({ sessions: 10, users: 10, conversions: 1, revenue: 100 });
  ga4ServiceMock.getAcquisitionBreakdown.mockResolvedValue({ rows: [{ campaign: "campaign-a", sessions: 10, users: 10, conversions: 1, revenue: 100, sessionKeyEventRate: 0.1 }], totals: { sessions: 10, users: 10, conversions: 1, revenue: 100 } });
  ga4ServiceMock.getLandingPagesReport.mockResolvedValue({ rows: [] });
  ga4ServiceMock.getConversionEventsReport.mockResolvedValue({ rows: [] });
  ga4ServiceMock.getTimeSeriesData.mockResolvedValue([]);
  ga4ServiceMock.getTotalsWithRevenue.mockResolvedValue({ revenueMetric: "totalRevenue", currencyCode: "USD", totals: { sessions: 10, users: 10, conversions: 1, revenue: 100 } });
});

afterEach(() => vi.useRealTimers());

it.each(["ads", "custom"])("refuses a %s conversion-rate chart when exact saved period metadata is missing", async reportType => {
  await expect(buildGA4ScheduledPdfAttachment({ report: { id: "missing-rate", campaignId: "campaign-1", reportType,
    configuration: JSON.stringify({ adComparisonMetric: "conversionRate", sections: { ads: true }, subsections: { ads: { topCampaigns: true } } }) },
    reportName: "Missing rate", windowStart: "2026-09-01", windowEnd: "2026-09-15", campaignName: "Campaign" }))
    .rejects.toThrow("GA4 session conversion rate is unavailable for this report window");
  expect(ga4ServiceMock.getAcquisitionBreakdown).not.toHaveBeenCalled();
});

it.each(["ads", "custom"])("uses unrounded revenues for highest/lowest cards in the %s PDF", async reportType => {
  const campaign = await storageMock.getCampaign();
  campaign.ga4CampaignFilter = JSON.stringify(["campaign-a", "campaign-b"]);
  const snapshot = await storageMock.getGA4OverviewSnapshot();
  snapshot.campaignBreakdown.rows = [
    { campaign: "campaign-a", sessions: 5, users: 2, conversions: 0, revenue: 1.002, sessionKeyEventRate: 0 },
    { campaign: "campaign-b", sessions: 5, users: 2, conversions: 0, revenue: 1.001, sessionKeyEventRate: 0 },
  ];
  snapshot.campaignBreakdown.totals.revenue = 2;
  storageMock.getRevenueSources.mockResolvedValue([]);
  storageMock.getRevenueBreakdownBySource.mockResolvedValue([]);
  const financial = await storageMock.getLatestFinancialDailySnapshot();
  financial.metrics.financialDaily.inputs.revenue.value = "2.00";
  await buildGA4ScheduledPdfAttachment({ report: { id: "exact-rank", campaignId: "campaign-1", reportType,
    configuration: JSON.stringify({ adComparisonMetric: "revenue", sections: { ads: true }, subsections: { ads: { topCampaigns: true, bestWorst: true } } }) },
    reportName: "Exact ranking", windowStart: "2026-09-01", windowEnd: "2026-09-15", campaignName: "Campaign" });
  const highest = pdfText.findIndex(text => text.toLowerCase() === "highest revenue");
  const lowest = pdfText.findIndex(text => text.toLowerCase() === "lowest revenue");
  expect(highest).toBeGreaterThan(-1); expect(lowest).toBeGreaterThan(-1);
  expect(pdfText[highest + 1]).toContain("campaign-a");
  expect(pdfText[lowest + 1]).toContain("campaign-b");
  expect(pdfText).not.toContain("campaign-a, campaign-b (tie)");
  expect(pdfText).toContain("USD 1.00");
});

it.each(["ads", "custom"].flatMap(reportType => [0, 10].map(sessions => ({ reportType, sessions }))))("matches Overview conversion rate in the scheduled $reportType PDF with $sessions sessions", async ({ reportType, sessions }) => {
  const snapshot = await storageMock.getGA4OverviewSnapshot();
  snapshot.campaignBreakdown.rows[0].sessionKeyEventRate = 0.5;
  snapshot.campaignBreakdown.rows[0].sessions = sessions;
  snapshot.campaignBreakdown.totals.sessions = sessions;
  snapshot.campaignBreakdown.meta.propertyId = "123";
  snapshot.campaignBreakdown.meta.distinctUsers = { version: 1, sessionTotalsVersion: 1, metric: "totalUsers", propertyId: "123", startDate: "2026-09-01", endDate: "2026-09-15", total: 10,
    sessions, engagedSessions: 0, engagementRate: 0, sessionKeyEventRate: sessions ? 0.5 : 0,
    campaigns: [{ name: "campaign-a", users: 10, sessions, engagedSessions: 0, engagementRate: 0, sessionKeyEventRate: sessions ? 0.5 : 0 }] };
  const daily = await storageMock.getGA4DailyMetrics();
  daily[daily.length - 1].sessions = sessions;
  const pdf = await buildGA4ScheduledPdfAttachment({ report: { id: "rate-parity", campaignId: "campaign-1", reportType,
    configuration: JSON.stringify({ adComparisonMetric: "conversionRate", sections: { overview: true, ads: true },
      subsections: { overview: { summary: true, campaignBreakdown: true }, ads: { topCampaigns: true, summary: true } } }) },
    reportName: "Conversion parity", windowStart: "2026-09-01", windowEnd: "2026-09-15", campaignName: "Campaign" });
  expect(createReportPdfArtifact(pdf)?.verification?.inputs.comparisonRateDefinition).toBe("ga4_session_key_event_rate");
  expect(createReportPdfArtifact(pdf)?.verification?.inputs.summary.conversionRate).toBe(sessions ? 50 : 0);
  expect(pdfText).toContain(sessions ? "50%" : "0%");
  expect(pdfText).not.toContain("10%");
  expect(snapshot.campaignBreakdown.rows[0].conversions).toBe(1);
});

it.each(["ads", "overview", "custom"])("keeps Promo's display cents and unmapped CSV separate in the scheduled %s PDF", async reportType => {
  const campaign = await storageMock.getCampaign();
  storageMock.getCampaign.mockResolvedValue({ ...campaign, currency: "EUR", ga4CampaignFilter: JSON.stringify(["campaign-a", "campaign-b"]) });
  const snapshot = await storageMock.getGA4OverviewSnapshot();
  snapshot.campaignBreakdown.meta.currencyCode = "EUR";
  snapshot.campaignBreakdown.totals.revenue = 80433.85;
  snapshot.campaignBreakdown.rows = [
    { campaign: "campaign-a", sessions: 6, users: 6, conversions: 0.6, sessionKeyEventRate: 0.1, revenue: 66625.346347 },
    { campaign: "campaign-b", sessions: 4, users: 4, conversions: 0.4, sessionKeyEventRate: 0.1, revenue: 13808.508329999999 },
  ];
  storageMock.getGA4OverviewSnapshot.mockResolvedValue(snapshot);
  storageMock.getRevenueSources.mockResolvedValue([{ id: "source-1", campaignId: campaign.id, sourceType: "csv",
    displayName: "CSV", currency: "EUR", isActive: true, mappingConfig: JSON.stringify({ campaignColumn: "Campaign" }) }]);
  storageMock.getRevenueBreakdownBySource.mockResolvedValue([{ sourceId: "source-1", sourceType: "csv", currency: "EUR", revenue: 250 }]);
  const financial = await storageMock.getLatestFinancialDailySnapshot();
  financial.metrics.financialDaily.currency = "EUR";
  financial.metrics.financialDaily.inputs.revenue.value = "80683.85";
  storageMock.getLatestFinancialDailySnapshot.mockResolvedValue(financial);
  await buildGA4ScheduledPdfAttachment({ report: { id: "promo-report", campaignId: campaign.id, reportType,
    configuration: JSON.stringify({ adComparisonMetric: "revenue", sections: { overview: true, ads: true },
      subsections: { overview: { campaignBreakdown: true }, ads: { topCampaigns: true, revenueBreakdown: true } } }) }, reportName: "Promo comparison",
    windowStart: "2026-09-01", windowEnd: "2026-09-15", campaignName: "Promo" });
  if (reportType !== "overview") expect(pdfText).toContain("EUR 80,433.85");
  expect(pdfText).toContain("EUR 80,683.85");
  expect(pdfText).not.toContain("EUR 80,433.86");
  expect(pdfText).toContain("EUR 66,625.34");
  expect(pdfText).toContain("EUR 13,808.51");
});

it.each([1, -1, 0].flatMap(sign => [false, true].map(mapped => ({ sign, mapped }))))("preserves chart subtotal precision in scheduled PDFs (sign $sign, mapped $mapped)", async ({ sign, mapped }) => {
  const native = Number((7653.956333 * sign).toFixed(2));
  const campaign = await storageMock.getCampaign();
  storageMock.getCampaign.mockResolvedValue({ ...campaign, ga4CampaignFilter: JSON.stringify(["campaign-a", "campaign-b"]) });
  const snapshot = await storageMock.getGA4OverviewSnapshot();
  storageMock.getGA4OverviewSnapshot.mockResolvedValue({ ...snapshot, campaignBreakdown: {
    ...snapshot.campaignBreakdown, totals: { ...snapshot.campaignBreakdown.totals, revenue: native }, rows: [
      { campaign: "campaign-a", sessions: 6, users: 6, conversions: 0.6, sessionKeyEventRate: 0.1, revenue: 3400.434193 * sign },
      { campaign: "campaign-b", sessions: 4, users: 4, conversions: 0.4, sessionKeyEventRate: 0.1, revenue: 4253.52214 * sign },
    ],
  } });
  const sources = [{ id: "source-1", sourceType: "hubspot", displayName: "HubSpot", revenue: 250 }, { id: "source-2", sourceType: "salesforce", displayName: "Salesforce", revenue: 100 }];
  storageMock.getRevenueSources.mockResolvedValue(sources.map(source => ({ ...source, campaignId: campaign.id, currency: "USD", isActive: true,
    mappingConfig: JSON.stringify({ pipelineEnabled: true, pipelineTotalToDate: 3200,
      campaignMappings: mapped && source.id === "source-1" ? [{ crmValue: "deal-a", linkedinCampaignName: "campaign-a" }] : [],
      campaignValueRevenueTotals: [{ campaignValue: "deal-a", revenue: source.revenue }],
    }),
  })));
  storageMock.getRevenueBreakdownBySource.mockResolvedValue(sources.map(source => ({ ...source, sourceId: source.id, currency: "USD" })));
  const financial = await storageMock.getLatestFinancialDailySnapshot();
  financial.metrics.financialDaily.inputs.revenue.value = (native + 350).toFixed(2);
  storageMock.getLatestFinancialDailySnapshot.mockResolvedValue(financial);
  const artifact = await buildGA4ScheduledPdfAttachment({
    report: { id: "report-precision", campaignId: campaign.id, reportType: "ads", configuration: JSON.stringify({ adComparisonMetric: "revenue" }) },
    reportName: "Chart precision", windowStart: "2026-09-01", windowEnd: "2026-09-15", campaignName: "Campaign",
  });
  const campaignRows = createReportPdfArtifact(artifact)?.verification?.inputs.campaignRows;
  expect(Number(campaignRows.reduce((sum: number, row: any) => sum + row.revenue, 0).toFixed(2))).toBe(native + (mapped ? 250 : 0));
  const money = (value: number) => `USD ${value.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  expect(pdfText).toContain(money(native + 350));
  expect(pdfText).not.toContain("USD 3,200.00");
});

it("excludes today's imported source amount from the completed-day scheduled PDF", async () => {
  await buildGA4ScheduledPdfAttachment({
    report: { id: "report-1", campaignId: "campaign-1", reportType: "custom", configuration: JSON.stringify({ sections: { ads: true }, subsections: { ads: { revenueBreakdown: true } } }) },
    reportName: "Revenue Breakdown", windowStart: "2026-09-01", windowEnd: "2026-09-15", campaignName: "Campaign",
  });

  expect(storageMock.getRevenueBreakdownBySource).toHaveBeenCalledTimes(2);
  expect(storageMock.getRevenueBreakdownBySource.mock.calls.every((call) => call[2] === "2026-09-15")).toBe(true);
  expect(pdfText.join("\n")).toContain("USD 10.00");
  expect(pdfText.join("\n")).not.toContain("USD 15.00");
});

it("omits All Campaigns from a new standard Ad Comparison PDF", async () => {
  await buildGA4ScheduledPdfAttachment({
    report: { id: "report-2", campaignId: "campaign-1", reportType: "ads", configuration: "{}" },
    reportName: "Ad Comparison", windowStart: "2026-09-01", windowEnd: "2026-09-15", campaignName: "Campaign",
  });

  expect(pdfText.join("\n")).toContain("Revenue Breakdown");
  expect(pdfText.join("\n")).not.toContain("All Campaigns");
});

it("retains All Campaigns in an explicitly saved legacy custom PDF", async () => {
  await buildGA4ScheduledPdfAttachment({
    report: { id: "report-3", campaignId: "campaign-1", reportType: "custom", configuration: JSON.stringify({ sections: { ads: true }, subsections: { ads: { allCampaigns: true } } }) },
    reportName: "Legacy comparison", windowStart: "2026-09-01", windowEnd: "2026-09-15", campaignName: "Campaign",
  });

  expect(pdfText.join("\n")).toContain("All Campaigns");
});

it.each(["overview", "custom"])("includes every saved landing page, including a purchase after row 20 in %s", async reportType => {
  const snapshot = await storageMock.getGA4OverviewSnapshot();
  snapshot.landingPages.rows = Array.from({ length: 31 }, (_, i) => ({ landingPage: `/landing-${i + 1}`, source: "qr", medium: "packaging", sessions: 1, users: 1, conversions: i === 30 ? 1 : 0, conversionRate: i === 30 ? 1 : 0 }));
  await buildGA4ScheduledPdfAttachment({ report: { campaignId: "campaign-1", reportType, configuration: { sections: { overview: true }, subsections: { overview: { landingPages: true } } } }, reportName: "All pages", windowStart: "2026-09-01", windowEnd: "2026-09-15", campaignName: "Campaign" });
  for (let i = 1; i <= 31; i++) expect(pdfText.join(" ")).toContain(`/landing-${i}`);
});

it.each(["insights", "custom"])("uses all imported history rather than creation date or 60-day query for %s", async reportType => {
  const start = "2025-09-05", end = "2026-09-15";
  const campaign = await storageMock.getCampaign(); campaign.createdAt = "2026-09-05T00:00:00Z";
  const connections = await storageMock.getGA4Connections(); connections[0].importStartDate = start; connections[0].lookbackDays = 365;
  const snapshot = await storageMock.getGA4OverviewSnapshot(); snapshot.windowStart = start;
  const financial = await storageMock.getLatestFinancialDailySnapshot(); financial.metrics.financialDaily.currentValueWindow.startDate = start;
  const days = Array.from({ length: 376 }, (_, i) => {
    const date = new Date(Date.parse(start) + i * 86400000).toISOString().slice(0, 10), active = date === "2026-09-06";
    return { date, sessions: active ? 10 : 0, users: active ? 10 : 0, conversions: active ? 1 : 0, revenue: active ? "100" : "0", pageviews: active ? 15 : 0, engagedSessions: active ? 5 : 0 };
  });
  expect(days.at(-1)?.date).toBe(end);
  storageMock.getGA4DailyMetrics.mockImplementation(async (_id, _property, from, to) => days.filter(r => r.date >= from && r.date <= to));
  await buildGA4ScheduledPdfAttachment({ report: { campaignId: "campaign-1", reportType, configuration: { sections: { insights: true }, subsections: { insights: { actions: true } } } }, reportName: "Imported history", windowStart: start, windowEnd: end, campaignName: "Campaign" });
  const text = pdfText.join(" ");
  expect(text).toContain("376 completed GA4 days");
  for (const metric of ["Sessions", "Revenue", "Conversions"]) expect(text).toContain(`${metric} dropped 100.0% week-over-week`);
  expect(text).toContain("recorded zero sessions, pageviews, conversions and revenue");
  expect(text).not.toContain("Trend signals need more history");
  expect(text).not.toContain("Conversion rate dropped");
});

it.each([true, false])("includes quantity cards only for a verified saved quantity scope: %s", async verified => {
  const campaign = await storageMock.getCampaign(); campaign.ga4CampaignFilter = JSON.stringify(["campaign-a", "campaign-b"]);
  const snapshot = await storageMock.getGA4OverviewSnapshot();
  snapshot.campaignBreakdown.rows.push({ campaign: "campaign-b", sessions: 0, users: 0, conversions: 0, revenue: 0, sessionKeyEventRate: 0 });
  snapshot.campaignBreakdown.meta.propertyId = "123";
  snapshot.campaignBreakdown.meta.unitsSold = { version: 1, metric: "itemsPurchased", attribution: "sessionCampaignName", campaignId: "campaign-1", propertyId: verified ? "123" : "foreign", startDate: "2026-09-01", endDate: "2026-09-15", campaigns: [{ name: "campaign-a", units: 2 }, { name: "campaign-b", units: 0 }] };
  await buildGA4ScheduledPdfAttachment({ report: { campaignId: "campaign-1", reportType: "ads" }, reportName: "Quantity", windowStart: "2026-09-01", windowEnd: "2026-09-15", campaignName: "Campaign" });
  expect(pdfText.includes("Highest Units Sold")).toBe(verified);
  expect(pdfText.includes("Fewest Units Sold")).toBe(verified);
  expect(pdfText).toContain("GA4 - campaign-a"); expect(pdfText).toContain("GA4 - campaign-b");
  expect(pdfText).not.toContain("CAMPAIGNS COMPARED");
});
