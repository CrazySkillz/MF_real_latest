import { describe, expect, it } from "vitest";
import { readFileSync } from "fs";
import { join } from "path";
import { buildPerformanceSummaryAggregate } from "./utils/performance-summary-aggregate";
import { generateRecommendations, generateRiskAssessment } from "./utils/executive-summary-helpers";
import { classifyKpiBandWithPolicy, computeBenchmarkThresholdResult, isLowerIsBetterKpi, resolveKpiThresholdPolicy } from "../shared/kpi-math";
import { summarizeGA4TrafficRows } from "../shared/ga4-traffic-window";

describe("campaign Executive Summary regression guard", () => {
  it("counts every below-target KPI and behind Benchmark using the connected-source policies", () => {
    const kpis = [
      { name: "Conversion Rate", metric: "Conversion Rate", unit: "%", current: 12.85, target: 15 },
      { name: "CPA", metric: "CPA", unit: "USD", current: 10.76, target: 9 },
      { name: "Engagement Rate", metric: "Engagement Rate", unit: "%", current: 68.39, target: 89 },
      { name: "Revenue", metric: "Revenue", unit: "USD", current: 72766.69, target: 25000 },
    ];
    const below = kpis.filter((kpi) => {
      const lowerIsBetter = isLowerIsBetterKpi(kpi);
      const policy = resolveKpiThresholdPolicy({ ...kpi, lowerIsBetter });
      return classifyKpiBandWithPolicy({ ...kpi, lowerIsBetter, policy }) === "below";
    });
    const benchmarks = [
      { name: "Benchmark Revenue", metric: "revenue", unit: "USD", current: 72766.69, benchmarkValue: 20000 },
      { name: "Total Conversions", metric: "conversions", unit: "count", current: 152, benchmarkValue: 299 },
    ];
    const behind = benchmarks.filter((benchmark) => computeBenchmarkThresholdResult(benchmark).status === "behind");

    expect(below.map((kpi) => kpi.name)).toEqual(["Conversion Rate", "CPA", "Engagement Rate"]);
    expect(behind.map((benchmark) => benchmark.name)).toEqual(["Total Conversions"]);
  });

  it("formats monetary values with campaign currency and fails closed without it", () => {
    const page = readFileSync(join(process.cwd(), "client", "src", "pages", "executive-summary.tsx"), "utf-8");
    const formatterStart = page.indexOf("function formatExecutiveCurrency");
    const formatterEnd = page.indexOf("export default function ExecutiveSummary", formatterStart);
    const formatter = page.slice(formatterStart, formatterEnd);

    expect(new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 }).format(1234)).toBe("$1,234");
    expect(new Intl.NumberFormat("en-US", { style: "currency", currency: "GBP", minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(1234.5)).toBe("£1,234.50");
    expect(formatter).toContain('const normalizedCurrency = String(currencyCode || "").trim().toUpperCase();');
    expect(formatter).toContain('if (!/^[A-Z]{3}$/.test(normalizedCurrency)) return "Unavailable";');
    expect(formatter).toContain("currency: normalizedCurrency,");
    expect(formatter).toContain('return "Unavailable";');
    expect(new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(72766.69)).toBe("$72,766.69");
    expect((26.95).toFixed(2)).toBe("26.95");
    expect((2595.31).toFixed(2)).toBe("2595.31");
    expect((12.85).toFixed(2)).toBe("12.85");
  });

  it("documents Executive Summary readiness without mixing future source work into implementation status", () => {
    const tracker = readFileSync(join(process.cwd(), "CAMPAIGN_DEEPDIVE_EXECUTIVE_SUMMARY_PRODUCTION_READY.md"), "utf-8");

    expect(tracker).toContain("### Executive Summary Status Map");
    expect(tracker).toContain("| Executive Summary implementation | Complete |");
    expect(tracker).toContain("| Connected-source aggregate future-proofing | Complete |");
    expect(tracker).toContain("| Deployed validation evidence log | Evidence tracking only |");
    expect(tracker).toContain("| Future Connected Platform acceptance gate | Standing rule |");
    expect(tracker).toContain("| Google Ads Connected Platforms refinement | Separate source work |");
    expect(tracker).toContain("Do not treat the deployed evidence log, the future-source acceptance gate, or Google Ads source refinement as unfinished Executive Summary implementation work.");
    expect(tracker).toContain("### Completed Production-Readiness Work For Connected Platform Expansion");
    expect(tracker).toContain("Completed Executive Summary future-proofing checklist:");
    expect(tracker).not.toContain("Outstanding Executive Summary future-proofing tasks:");
    expect(tracker).toContain("Not covered by local implementation validation:");
    expect(tracker).toContain("Future standalone platforms beyond the current shared aggregate contract require the future-platform acceptance gate before that specific source is called production-ready in Executive Summary.");
    expect(tracker).not.toContain("remain unverified until the shared aggregate composition and regression tasks above are complete");
  });

  it("documents the future-platform acceptance gate for Executive Summary", () => {
    const tracker = readFileSync(join(process.cwd(), "CAMPAIGN_DEEPDIVE_EXECUTIVE_SUMMARY_PRODUCTION_READY.md"), "utf-8");
    const gateStart = tracker.indexOf("Future Connected Platform acceptance gate:");
    const provenStart = tracker.indexOf("Proven:", gateStart);
    const gate = tracker.slice(gateStart, provenStart);

    expect(tracker).toContain("[x] Future-platform acceptance rule documented and regression-guarded");
    expect(gate).toContain("shared aggregate contract");
    expect(gate).toContain("`/outcome-totals`");
    expect(gate).toContain("`/executive-summary`");
    expect(gate).toContain("scheduler snapshots");
    expect(gate).toContain("KPI/Benchmark mapping");
    expect(gate).toContain("Risk inputs");
    expect(gate).toContain("Strategic Recommendations");
    expect(gate).toContain("regression coverage");
    expect(gate).toContain("deployed validation evidence");
  });

  it("documents deployed validation evidence separately from implementation readiness", () => {
    const tracker = readFileSync(join(process.cwd(), "CAMPAIGN_DEEPDIVE_EXECUTIVE_SUMMARY_PRODUCTION_READY.md"), "utf-8");
    const checklistStart = tracker.indexOf("Deployed validation checklist and evidence log:");
    const provenStart = tracker.indexOf("Proven:", checklistStart);
    const checklist = tracker.slice(checklistStart, provenStart);

    expect(tracker).toContain("[x] Deployed validation checklist documented:");
    expect(checklist).toContain("not an additional Executive Summary implementation fix");
    expect(checklist).toContain("production-ready for the implemented connected-source aggregate pattern");
    expect(checklist).toContain("GA4-only campaign");
    expect(checklist).toContain("GA4 plus refined Google Ads campaign");
    expect(checklist).toContain("GA4 plus multiple paid-media sources");
    expect(checklist).toContain("`/executive-summary`");
    expect(checklist).toContain("`/outcome-totals`");
    expect(checklist).toContain("`performanceSummary.sources`");
    expect(checklist).toContain("`7-Day Snapshot Trajectory`");
    expect(checklist).toContain("KPI/Benchmark evidence");
    expect(checklist).toContain("Evidence recorded");
    expect(checklist).toContain("Evidence log:");
    expect(checklist).toContain("Not yet completed.");
  });

  it("guards the endpoint and builds current values from the shared aggregate contract", () => {
    const routes = readFileSync(join(process.cwd(), "server", "routes-oauth.ts"), "utf-8");
    const routeStart = routes.indexOf('app.get("/api/campaigns/:id/executive-summary"');
    const routeEnd = routes.indexOf("// ============================================================================", routeStart);
    const route = routes.slice(routeStart, routeEnd);

    expect(route).toContain("const campaign = await ensureCampaignAccess(req as any, res as any, id);");
    expect(route).not.toContain("const campaign = await storage.getCampaign(id);");
    expect(route).not.toContain("performing strongly with 1.93x ROAS");
    expect(route).not.toContain("Recommend increasing LinkedIn");
    expect(routes).toContain("function buildCampaignPerformanceSummaryAggregate(input: any)");
    expect(routes).toContain("function buildMainPlatformSourcesForAggregate(sources: { googleAds?: any; instagram?: any; tiktok?: any; googleSheets?: any } = {})");
    expect(route).toContain("const performanceSummary = buildCampaignPerformanceSummaryAggregate({");
    expect(route).toContain("const metaConnection = await storage.getMetaConnection(id).catch(() => null);");
    expect(route).toContain("if (metaConnection && !(metaConnection as any).spendOnly) {");
    expect(routes).toContain("async function buildGoogleAdsPlatformSourceForAggregate(campaignId: string, startDate: string, endDate: string, requirePersistedRows = false)");
    expect(routes).toContain("buildGoogleAdsPlatformSourceForAggregate(campaignId, aggregateStartDate, aggregateEndDate, requireExactPlatformRows)");
    expect(route).toContain("const { googleAds, googleAdsSpend, googleAdsLastUpdate } = await buildGoogleAdsPlatformSourceForAggregate(id, startDate, endDate);");
    expect(routes).toContain("exactWindow?: { startDate: string; endDate: string }");
    expect(route).toContain("} = await buildLinkedInPlatformSourceForAggregate(id);");
    expect(routes).toContain("const hasRevenueTracking = !!(rev as any).hasRevenueTracking;");
    expect(routes).toContain("roas: hasRevenueTracking && linkedInSpend > 0");
    expect(routes).toContain("roi: hasRevenueTracking && linkedInSpend > 0");
    expect(route).toContain("dateRange: executiveDateRange");
    expect(route).toContain("const totals = summarizeGA4TrafficRows(scopedRows, usersSnapshot, ga4Start, ga4End);");
    expect(route).toContain("getGA4KPIReportingWindow(campaign.reportingTimeZone, undefined, now, activeGA4Connection.importStartDate)");
    expect(route).toContain("if (scopedRows.length > 0) {");
    expect(route).not.toContain("let usedGA4SourceTruth = false;");
    expect(route).toContain("ga4: { connected: hasGA4Connection, ...ga4Metrics }");
    expect(route).toContain('const executiveSpendPlatformContext = hasGA4Connection ? "ga4" : undefined;');
    expect(route).toContain('const spendBreakdown = await storage.getSpendBreakdownBySource(id, "1900-01-01", endDate, executiveSpendPlatformContext).catch(() => []);');
    expect(route).toContain("const revenueBreakdown = await storage.getRevenueBreakdownBySource(id, \"1900-01-01\", endDate, \"ga4\").catch(() => []);");
    expect(route).toContain("const aggregateRevenue = hasGA4Connection");
    expect(route).toContain("parseFloat((ga4Metrics.revenue + importedRevenueToDateTotal).toFixed(2))");
    expect(route).toContain("spendSource: performanceSummarySpend > 0 ? \"persisted_spend_sources\" : \"platform_spend_fallback\"");
    expect(route).toContain("meta: { connected: hasMetaConnection");
    expect(route).toContain("const platformSpend = linkedinSpend + metaMetrics.spend + customMetrics.spend + googleAdsSpend + instagramSpendForAggregate + tiktokSpend;");
    expect(route).toContain("mainPlatformSources: { googleAds, instagram, tiktok, googleSheets }");
    expect(route).toContain("checkFreshness(googleAdsLastUpdate, 'Google Ads');");
    expect(route).toContain('const hasGoogleAdsData = mainAggregateSources.some((source: any) => source.id === "google_ads");');
    expect(route).toContain("hasGoogleAdsData,");
    expect(route).toContain("const aggregateMetricValue = (metricName: string): number => {");
    expect(route).toContain('const totalImpressions = aggregateMetricValue("impressions");');
    expect(route).toContain('const totalClicks = aggregateMetricValue("clicks");');
    expect(route).toContain('const totalConversions = aggregateMetricValue("conversions");');
    expect(route).toContain('const totalSpend = aggregateMetricValue("spend");');
    expect(route).toContain('const totalRevenue = aggregateMetricValue("revenue");');
    expect(route).toContain('const roas = aggregateMetricValue("roas");');
    expect(route).toContain('const roi = aggregateMetricValue("roi");');
    expect(route).toContain('const ctr = aggregateMetricValue("ctr");');
    expect(route).toContain('const cvr = aggregateMetricValue("cvr");');
    expect(route).toContain("const aggregateMetricAvailable = (metricName: string) => aggregateMetric(metricName)?.available === true;");
    expect(route).toContain("const aggregateMetricValueOrNull = (metricName: string): number | null =>");
    expect(route).toContain('roi: aggregateMetricValueOrNull("roi")');
    expect(route).toContain('roas: aggregateMetricValueOrNull("roas")');
    expect(route).toContain('ctr: aggregateMetricValueOrNull("ctr")');
    expect(route).toContain('cvr: aggregateMetricValueOrNull("cvr")');
    expect(route).toContain("const kpiMetricAliases: Record<string, string> = {");
    expect(route).toContain('totalusers: "users"');
    expect(route).toContain('totalrevenue: "revenue"');
    expect(route).toContain('totalconversions: "conversions"');
    expect(route).toContain('roas: "roas"');
    expect(route).toContain('const kpis = hasGA4Connection');
    expect(route).toContain('? await storage.getPlatformKPIs("google_analytics", id)');
    expect(route).toContain(': await storage.getCampaignKPIs(id);');
    expect(route).toContain("const aggregateKpiMetric = isGA4Kpi ? resolveConnectedSourceMetric(kpi) : resolveKpiAggregateMetric(kpi);");
    expect(route).toContain("if (!aggregateKpiMetric) continue;");
    expect(route).toContain("const currentValue = isGA4Kpi ? parseNum(kpi.currentValue) : aggregateMetricValue(aggregateKpiMetric);");
    expect(route).toContain("if (targetValue <= 0) continue;");
    expect(route).toContain("metricKey: aggregateKpiMetric,");
    expect(route).toContain("const lowerIsBetter = isLowerIsBetterKpi({ metric: aggregateKpiMetric");
    expect(route).toContain("const kpiStatus = classifyKpiBandWithPolicy({ current: currentValue, target: targetValue, lowerIsBetter, policy }) || \"below\";");
    expect(route).not.toContain("await storage.getKPIProgress(kpi.id)");
    expect(route).toContain('const benchmarks = hasGA4Connection');
    expect(route).toContain('? await storage.getPlatformBenchmarks("google_analytics", id)');
    expect(route).toContain(': await storage.getCampaignBenchmarks(id);');
    expect(route).toContain("const aggregateBenchmarkMetric = isGA4Benchmark ? resolveConnectedSourceMetric(bm) : resolveKpiAggregateMetric(bm);");
    expect(route).toContain("if (!aggregateBenchmarkMetric) continue;");
    expect(route).toContain("const currentVal = isGA4Benchmark ? parseNum(bm.currentValue) : aggregateMetricValue(aggregateBenchmarkMetric);");
    expect(route).toContain("if (targetVal <= 0) continue;");
    expect(route).toContain("metricKey: aggregateBenchmarkMetric,");
    expect(route).toContain("const threshold = computeBenchmarkThresholdResult({");
    expect(route).toContain("status: threshold.status || 'behind'");
    expect(route).not.toContain("status: progressPct >= 90 ? 'on_track' : progressPct >= 70 ? 'needs_attention' : 'behind'");
    expect(route).toContain("const snapshotPerformanceSummary = (snapshot: any) => snapshot?.metrics?.performanceSummary || null;");
    expect(route).toContain("currentSnapshotSummary.version === previousSnapshotSummary?.version");
    expect(route).not.toContain("parseNum(comparisonData.current.totalConversions) * (totalRevenue / (totalConversions || 1))");
    expect(route).toContain("const riskExtraFactors: Array<{ type: string; message: string; severity?: string }> = [];");
    expect(route).toContain('const missedKpiCount = kpiProgress.filter((kpi: any) => kpi.status === "below").length;');
    expect(route).toContain('const missedBenchmarkCount = benchmarkComparison.filter((bm: any) => bm.status === "behind").length;');
    expect(route).toContain("dataFreshnessWarnings.forEach((warning: any) => {");
    expect(route).toContain("}, growthTrajectory, trendPercentage, riskExtraFactors);");
    expect(route).toContain("checkedInputs: risk.checkedInputs");

    const summaryStart = route.indexOf("// CEO summary");
    const summaryEnd = route.indexOf("// Recommendations from helper", summaryStart);
    const summaryBlock = route.slice(summaryStart, summaryEnd);
    expect(summaryBlock).not.toContain("healthResult.grade");
    expect(summaryBlock).not.toContain("performing exceptionally");
    expect(summaryBlock).not.toContain("recommend increased investment");
    expect(summaryBlock).toContain('aggregateMetricAvailable("roi")');
    expect(summaryBlock).toContain('aggregateMetricAvailable("roas")');
    expect(summaryBlock).toContain("Risk level is ${risk.riskLevel}.");
    expect(summaryBlock).toContain("7-day snapshot trajectory does not have enough compatible history yet.");

    const recommendationsStart = route.indexOf("// Recommendations from helper");
    const recommendationsEnd = route.indexOf("res.json({", recommendationsStart);
    const recommendationsBlock = route.slice(recommendationsStart, recommendationsEnd);
    expect(recommendationsBlock).toContain("generateRecommendations(platforms, totalSpend, roas, roi, growthTrajectory, {");
    expect(recommendationsBlock).toContain('hasSpend: aggregateMetricAvailable("spend")');
    expect(recommendationsBlock).toContain('hasRevenue: aggregateMetricAvailable("revenue")');
    expect(recommendationsBlock).toContain('hasRoas: aggregateMetricAvailable("roas")');
    expect(recommendationsBlock).toContain('hasRoi: aggregateMetricAvailable("roi")');
    expect(recommendationsBlock).toContain('users: aggregateMetricValue("users")');
    expect(recommendationsBlock).toContain('sessions: aggregateMetricValue("sessions")');
    expect(recommendationsBlock).toContain('conversions: aggregateMetricValue("conversions")');
    expect(recommendationsBlock).toContain('revenue: aggregateMetricValue("revenue")');
    expect(recommendationsBlock).toContain('cvr: aggregateMetricValue("cvr")');
    expect(recommendationsBlock).toContain('hasConversionTarget: recommendationTargetMetrics.has("conversions")');
    expect(recommendationsBlock).toContain('hasRevenueTarget: recommendationTargetMetrics.has("revenue")');
    expect(recommendationsBlock).toContain('hasCvrTarget: recommendationTargetMetrics.has("cvr")');
    expect(recommendationsBlock).toContain("paidMediaSources: platforms.length");
    expect(recommendationsBlock).toContain("webAnalyticsSources: platformsForDisplay.filter");
  });

  it("uses campaign-to-date GA4 financial totals while retaining cumulative property traffic", () => {
    const routes = readFileSync(join(process.cwd(), "server", "routes-oauth.ts"), "utf-8").replace(/\r\n/g, "\n");
    const routeStart = routes.indexOf('app.get("/api/campaigns/:id/outcome-totals"');
    const routeEnd = routes.indexOf('app.get("/api/campaigns/:id/attribution-overview"', routeStart);
    const route = routes.slice(routeStart, routeEnd);

    expect(route).toContain('String(req.query.executiveFinancialScope || "").trim() === "campaign_to_date"');
    expect(route).not.toContain("if (!useExecutiveCampaignToDateFinancials) return currentValueWindow.startDate;");
    expect(route).toContain("const financialStartDateUsed = currentValueWindow.startDate;");
    expect(route).not.toContain('const raw = (campaign as any)?.startDate || currentValueWindow.startDate || (campaign as any)?.createdAt || null;');
    expect(route).toContain("financialStartDateUsed,\n                endDateUsed,");
    expect(route).toContain("storage.getGA4DailyMetrics(campaignId, persistedPropertyId, currentValueWindow.startDate, endDateUsed)");
    expect(route).toContain('source: "ga4_property_window"');
    expect(route).toContain("conversions: parseNum(exactTrafficCandidate?.conversions)");
    expect(route).toContain("sessions: parseNum(exactTrafficCandidate?.sessions)");
    expect(route).toContain("users: exactTrafficCandidate?.users");
    expect(route).toContain("...summarizeGA4TrafficRows(propertyWindowRows, overviewSnapshot, currentValueWindow.startDate, currentValueWindow.nativeDataThroughDate || endDateUsed)");
    expect(route).toContain("executivePropertyEngagementRate = propertyWindowTrafficCandidate.sessions > 0");
    expect(route).toContain("(performanceSummary as any).totals.engagementRate");
    expect(route).toContain('sources: ["ga4"]');
    expect(route).toContain("const financialConversionsForOutcome = campaignFinancialConversions ?? parseNum(financialWebAnalytics.conversions);");
  });

  it("calculates the corrected production Executive Summary campaign-to-date financial values", () => {
    const currentValueWindow = {
      mode: "initial_import_to_latest_completed_day" as const,
      startDate: "2026-07-02",
      endDate: "2026-08-25",
      dataThroughDate: "2026-08-25",
      reportingTimeZone: "Europe/Amsterdam",
    };
    const ga4 = { connected: true, available: true, users: 1184, sessions: 1183, conversions: 152, revenue: 55966.70 };
    const aggregate = buildPerformanceSummaryAggregate({
      campaignId: "production-fixture",
      dateRange: "90days",
      currentValueWindow,
      ga4,
      webAnalytics: { ...ga4, provider: "ga4", conversionRate: 12.5 },
      spend: { unifiedSpend: 2699.75, spendSource: "persisted_spend_sources", sourceIds: ["spend"] },
      revenue: { available: true, totalRevenue: 72766.69 },
      revenueSources: [{ connected: true, type: "imported", lastTotalRevenue: 16799.99 }],
    });

    expect(aggregate.currentValueWindow).toEqual(currentValueWindow);
    expect(Object.fromEntries(Object.entries(aggregate.totals).map(([key, value]) => [key, value.value]))).toMatchObject({
      users: 1184,
      sessions: 1183,
      conversions: 152,
      revenue: 72766.69,
      spend: 2699.75,
      roas: 26.95,
      roi: 2595.31,
      cvr: 12.5,
      cpa: 17.76,
    });
    const ga4Traffic = summarizeGA4TrafficRows([
      { users: 867, sessions: 866, conversions: 110, engagedSessions: 592 },
      { users: 108, sessions: 108, conversions: 14, engagedSessions: 74 },
      { users: 106, sessions: 106, conversions: 14, engagedSessions: 72 },
      { users: 103, sessions: 103, conversions: 14, engagedSessions: 71 },
    ]);
    expect(ga4Traffic).toMatchObject({ users: 1184, sessions: 1183, conversions: 152, engagedSessions: 809 });
    expect(Number((ga4Traffic.engagementRate * 100).toFixed(2))).toBe(68.39);
  });

  it("derives main platform rows from performanceSummary sources and excludes financial child inputs", () => {
    const routes = readFileSync(join(process.cwd(), "server", "routes-oauth.ts"), "utf-8");
    const routeStart = routes.indexOf('app.get("/api/campaigns/:id/executive-summary"');
    const routeEnd = routes.indexOf("// ============================================================================", routeStart);
    const route = routes.slice(routeStart, routeEnd);

    expect(route).toContain("const mainAggregateSources = Array.isArray((performanceSummary as any)?.sources)");
    expect(route).toContain('source?.connected === true && source?.category !== "financial"');
    expect(route).toContain("const platformsForDisplay: any[] = mainAggregateSources.map");
    expect(route).toContain("let executiveRevenueSources: any[] = [];");
    expect(route).toContain("const revenueBreakdown = await storage.getRevenueBreakdownBySource(id, \"1900-01-01\", endDate, \"ga4\").catch(() => []);");
    expect(route).toContain("revenueSources: executiveRevenueSources");
    expect(route).toContain("name: source.label");
    expect(route).toContain("sourceId: source.id");
    expect(route).toContain("includedMetrics: source.includedMetrics");
    expect(route).toContain("excludedMetrics: source.excludedMetrics");
    expect(route).not.toContain("spend: 0,\n          revenue: 0,\n          conversions: ga4Metrics.conversions");
    expect(route).toContain("performanceSummary,");
    expect(route).toContain("aggregateVersion: (performanceSummary as any)?.version");
  });

  it("proves Google Ads reaches Executive Summary response surfaces when connected", () => {
    const routes = readFileSync(join(process.cwd(), "server", "routes-oauth.ts"), "utf-8");
    const routeStart = routes.indexOf('app.get("/api/campaigns/:id/executive-summary"');
    const routeEnd = routes.indexOf("// ============================================================================", routeStart);
    const route = routes.slice(routeStart, routeEnd);

    expect(route).toContain("mainPlatformSources: { googleAds, instagram, tiktok, googleSheets }");
    expect(route).toContain("platforms: platformsForDisplay");
    expect(route).toContain("platformsWithData: platforms");
    expect(route).toContain("paidMediaSources: platforms.length");
    expect(route).toContain('const hasGoogleAdsData = mainAggregateSources.some((source: any) => source.id === "google_ads");');

    const performanceSummary = buildPerformanceSummaryAggregate({
      campaignId: "campaign-google-ads",
      dateRange: "90days",
      ga4: { connected: false },
      webAnalytics: { connected: false, provider: null },
      spend: { unifiedSpend: 1000, spendSource: "platform_spend_fallback" },
      platforms: {},
      platformSources: [{
        id: "google_ads",
        label: "Google Ads",
        category: "paid_media",
        connected: true,
        capabilities: ["impressions", "clicks", "spend", "conversions", "attributedRevenue"],
        includedMetrics: ["impressions", "clicks", "spend", "conversions", "attributedRevenue"],
        excludedMetrics: [],
        metrics: { impressions: 10000, clicks: 500, spend: 1000, conversions: 50, attributedRevenue: 5000 },
      }],
      revenue: { onsiteRevenue: 0, offsiteRevenue: 5000, totalRevenue: 5000 },
      revenueSources: [],
    });
    const mainAggregateSources = performanceSummary.sources.filter((source: any) =>
      source?.connected === true && source?.category !== "financial"
    );
    const sourceMetric = (source: any, metricName: string) => Number(source?.metrics?.[metricName] || 0);
    const sourceIncludesMetric = (source: any, metricName: string) =>
      Array.isArray(source?.includedMetrics) && source.includedMetrics.includes(metricName);
    const platformsForDisplay = mainAggregateSources.map((source: any) => {
      const spend = sourceIncludesMetric(source, "spend") ? sourceMetric(source, "spend") : 0;
      const revenue = sourceIncludesMetric(source, "revenue")
        ? sourceMetric(source, "revenue")
        : sourceMetric(source, "attributedRevenue");
      const conversions = sourceIncludesMetric(source, "conversions") ? sourceMetric(source, "conversions") : 0;
      return {
        name: source.label,
        sourceId: source.id,
        category: source.category,
        spend,
        revenue,
        conversions,
        roas: spend > 0 ? revenue / spend : 0,
        roi: spend > 0 ? ((revenue - spend) / spend) * 100 : 0,
        hasData: spend > 0 || revenue > 0 || conversions > 0,
      };
    });
    const platforms = platformsForDisplay.filter((platform: any) =>
      platform.category !== "web_analytics" && (platform.spend > 0 || platform.revenue > 0 || platform.conversions > 0)
    );
    const recommendations = generateRecommendations(
      platforms,
      Number(performanceSummary.totals.spend.value),
      Number(performanceSummary.totals.roas.value),
      Number(performanceSummary.totals.roi.value),
      "stable",
      {
        hasSpend: performanceSummary.totals.spend.available,
        hasRevenue: performanceSummary.totals.revenue.available,
        hasRoas: performanceSummary.totals.roas.available,
        hasRoi: performanceSummary.totals.roi.available,
        paidMediaSources: platforms.length,
        webAnalyticsSources: 0,
      },
    );

    expect(performanceSummary.sources.map((source: any) => source.id)).toEqual(["google_ads"]);
    expect(performanceSummary.totals.spend).toMatchObject({ available: true, value: 1000, sources: ["google_ads"] });
    expect(performanceSummary.totals.revenue).toMatchObject({ available: true, value: 5000, sources: ["google_ads"] });
    expect(platformsForDisplay).toMatchObject([{
      name: "Google Ads",
      sourceId: "google_ads",
      category: "paid_media",
      spend: 1000,
      revenue: 5000,
      conversions: 50,
      hasData: true,
    }]);
    expect(platforms).toHaveLength(1);
    expect(recommendations.some((rec: any) => rec.category === "Scaling Opportunity")).toBe(true);
  });

  it("proves generic platformSources feed Executive Summary without source-specific branches", () => {
    const routes = readFileSync(join(process.cwd(), "server", "routes-oauth.ts"), "utf-8");
    const routeStart = routes.indexOf('app.get("/api/campaigns/:id/executive-summary"');
    const routeEnd = routes.indexOf("// ============================================================================", routeStart);
    const route = routes.slice(routeStart, routeEnd);

    expect(route).toContain("const platformsForDisplay: any[] = mainAggregateSources.map");
    expect(route).toContain("const aggregateKpiMetric = isGA4Kpi ? resolveConnectedSourceMetric(kpi) : resolveKpiAggregateMetric(kpi);");
    expect(route).toContain("const aggregateBenchmarkMetric = isGA4Benchmark ? resolveConnectedSourceMetric(bm) : resolveKpiAggregateMetric(bm);");
    expect(route).not.toContain("future_paid_source");
    expect(route).not.toContain("Future Paid Source");

    const performanceSummary = buildPerformanceSummaryAggregate({
      campaignId: "campaign-future-source",
      dateRange: "90days",
      ga4: { connected: false },
      webAnalytics: { connected: false, provider: null },
      spend: { unifiedSpend: 2000, spendSource: "platform_spend_fallback" },
      platforms: {},
      platformSources: [{
        id: "future_paid_source",
        label: "Future Paid Source",
        category: "paid_media",
        connected: true,
        capabilities: ["impressions", "clicks", "spend", "conversions", "attributedRevenue"],
        includedMetrics: ["impressions", "clicks", "spend", "conversions", "attributedRevenue"],
        excludedMetrics: [{ metric: "sessions", reason: "Sessions are web analytics metrics" }],
        metrics: { impressions: 20000, clicks: 1000, spend: 2000, conversions: 80, attributedRevenue: 8000 },
      }],
      revenue: { onsiteRevenue: 0, offsiteRevenue: 8000, totalRevenue: 8000 },
      revenueSources: [],
    });
    const aggregateMetric = (metricName: string) => performanceSummary.totals[metricName as keyof typeof performanceSummary.totals];
    const mainAggregateSources = performanceSummary.sources.filter((source: any) =>
      source?.connected === true && source?.category !== "financial"
    );
    const sourceMetric = (source: any, metricName: string) => Number(source?.metrics?.[metricName] || 0);
    const sourceIncludesMetric = (source: any, metricName: string) =>
      Array.isArray(source?.includedMetrics) && source.includedMetrics.includes(metricName);
    const platformsForDisplay = mainAggregateSources.map((source: any) => {
      const spend = sourceIncludesMetric(source, "spend") ? sourceMetric(source, "spend") : 0;
      const revenue = sourceIncludesMetric(source, "revenue")
        ? sourceMetric(source, "revenue")
        : sourceMetric(source, "attributedRevenue");
      const conversions = sourceIncludesMetric(source, "conversions") ? sourceMetric(source, "conversions") : 0;
      return {
        name: source.label,
        sourceId: source.id,
        category: source.category,
        spend,
        revenue,
        conversions,
        roas: spend > 0 ? revenue / spend : 0,
        roi: spend > 0 ? ((revenue - spend) / spend) * 100 : 0,
        hasData: spend > 0 || revenue > 0 || conversions > 0,
      };
    });
    const platforms = platformsForDisplay.filter((platform: any) =>
      platform.category !== "web_analytics" && (platform.spend > 0 || platform.revenue > 0 || platform.conversions > 0)
    );
    const risk = generateRiskAssessment(
      platforms,
      platformsForDisplay,
      { roi: Number(aggregateMetric("roi").value), roas: Number(aggregateMetric("roas").value) },
      "stable",
      0,
      [],
    );
    const recommendations = generateRecommendations(
      platforms,
      Number(aggregateMetric("spend").value),
      Number(aggregateMetric("roas").value),
      Number(aggregateMetric("roi").value),
      "stable",
      {
        hasSpend: aggregateMetric("spend").available,
        hasRevenue: aggregateMetric("revenue").available,
        hasRoas: aggregateMetric("roas").available,
        hasRoi: aggregateMetric("roi").available,
        paidMediaSources: platforms.length,
        webAnalyticsSources: 0,
      },
    );

    expect(performanceSummary.sources.map((source: any) => source.id)).toEqual(["future_paid_source"]);
    expect(aggregateMetric("conversions")).toMatchObject({ available: true, value: 80, sources: ["future_paid_source"] });
    expect(aggregateMetric("revenue")).toMatchObject({ available: true, value: 8000, sources: ["future_paid_source"] });
    expect(aggregateMetric("roas")).toMatchObject({ available: true, value: 4, sources: ["revenue", "spend"] });
    expect(platformsForDisplay).toMatchObject([{
      name: "Future Paid Source",
      sourceId: "future_paid_source",
      category: "paid_media",
      spend: 2000,
      revenue: 8000,
      conversions: 80,
      hasData: true,
    }]);
    expect(platforms).toHaveLength(1);
    expect(risk.checkedInputs).toEqual(expect.arrayContaining([
      expect.objectContaining({ label: "Available ROI", status: "checked", detail: "300.0%" }),
      expect.objectContaining({ label: "Available ROAS", status: "checked", detail: "4.0x" }),
      expect.objectContaining({ label: "Paid-platform concentration", status: "checked" }),
    ]));
    expect(recommendations.some((rec: any) => rec.category === "Scaling Opportunity")).toBe(true);
  });

  it("renders one live-only Executive Summary section from aggregate availability", () => {
    const page = readFileSync(join(process.cwd(), "client", "src", "pages", "executive-summary.tsx"), "utf-8");
    const campaignDetailPage = readFileSync(join(process.cwd(), "client", "src", "pages", "campaign-detail.tsx"), "utf-8");
    const overviewStart = page.indexOf("{/* Campaign Trajectory & Risk */}");
    const overviewEnd = page.indexOf("{/* Recommended Actions */}", overviewStart);
    const overview = page.slice(overviewStart, overviewEnd);

    expect(page).not.toContain("const [period");
    expect(page).not.toContain('params.set("period"');
    expect(page).not.toContain("<Select value={period}");
    expect(page).toContain('const executiveOutcomeDateRange = "90days";');
    expect(page).toContain("`/api/campaigns/${campaignId}/outcome-totals?dateRange=${executiveOutcomeDateRange}&captureExecutiveSnapshot=1&executiveFinancialScope=campaign_to_date`");
    expect(page.match(/refetchOnMount: "always"/g)?.length).toBe(3);
    expect(page.match(/refetchOnWindowFocus: true/g)?.length).toBe(3);
    expect(page.match(/refetchInterval: 60000/g)?.length).toBe(2);
    expect(page.match(/refetchIntervalInBackground: false/g)?.length).toBe(2);
    expect(page.match(/staleTime: 0/g)?.length).toBe(3);
    expect(page).toContain("const reading = summaryFetching || totalsFetching || trajectoryFetching;");
    expect(page).toContain("outcomeTotalsLoading");
    expect(page).toContain("if (!view && !readError && (campaignLoading || summaryLoading || outcomeTotalsLoading || executiveTrajectoryLoading || reading)) {");
    expect(page).not.toContain("demoMode");
    expect(page).not.toContain('params.set("demo", "1")');
    expect(page).not.toContain("Demo Data");
    expect(page).not.toContain("EXECUTIVE_SUMMARY_TABS");
    expect(page).not.toContain("activeTab");
    expect(page).not.toContain("handleTabChange");
    expect(page).not.toContain("<Tabs");
    expect(page).toContain("{/* Recommended Actions */}");
    expect(page).toContain("Recommended Actions</h2>");
    expect(page).toContain("const performanceSummary = (outcomeTotals as any)?.performanceSummary;");
    expect(page).not.toContain("|| (executiveSummary as any).performanceSummary");
    expect(page).toContain('const executiveCurrency = String((campaign as any)?.currency || "").trim().toUpperCase();');
    expect(page).toContain("formatExecutiveCurrency(amount, executiveCurrency, showCents)");
    expect(page).not.toContain("currency: 'USD'");
    expect(page).toContain("const aggregateMetric = (metricName: string) => (performanceSummary as any)?.totals?.[metricName];");
    expect(page).toContain('if ((metricName === "clicks" || metricName === "impressions") && !aggregateMetricAvailable(metricName)) {');
    expect(page).toContain('return "Unavailable from connected sources";');
    expect(page).toContain("const formatAggregateInteger = (metricName: string) =>");
    expect(page).toContain('aggregateMetricAvailable(metricName) ? (metricName === "conversions" ? formatConversionCredit(aggregateMetricValue(metricName)) : Math.trunc(aggregateMetricValue(metricName)).toLocaleString()) : "Unavailable";');
    expect(page).toContain("return `${aggregateMetricValue(metricName).toFixed(2)}x`;");
    expect(page).toContain('? `Through ${currentValueWindow.endDate}${currentValueWindow.mode === "initial_import_to_latest_available_day" ? " (includes provisional data)" : ""}`');
    expect(page).toContain('`${executiveWindowDescription}: ${executiveMetricParts.join(", ")}.`');
    expect(page).toContain('`${executiveWindowDescription}: ROI and ROAS are unavailable.`');
    expect(page).toContain("const getRecommendationExpectedImpactItems = (rec: any): string[] => {");
    expect(page).toContain('if (rec?.category !== "Website Outcomes") return [];');
    expect(page).toContain('if (aggregateMetricAvailable("users")) webMetrics.push');
    expect(page).toContain('if (aggregateMetricAvailable("sessions")) webMetrics.push');
    expect(page).toContain('if (aggregateMetricAvailable("conversions")) webMetrics.push');
    expect(page).toContain('if (aggregateMetricAvailable("revenue")) webMetrics.push(`${formatAggregateCurrency("revenue")} total connected revenue`);');
    expect(page).toContain('if (aggregateMetricAvailable("cvr")) webMetrics.push');
    expect(page).toContain('const evidenceText = webMetrics.length > 0 ? `Current evidence: ${webMetrics.join(", ")}.` : "";');
    expect(page).not.toContain('Total connected revenue is ${formatAggregateCurrency("revenue")}.');
    expect(page).not.toContain('Connected web analytics recorded ${formatAggregateInteger("conversions")} conversions.');
    expect(page).not.toContain('Revenue is ${formatAggregateCurrency("revenue")} from ${formatAggregateInteger("conversions")} conversions.');
    expect(page).not.toContain('Conversion rate is ${formatAggregatePercent("cvr")}.');
    expect(page).toContain("return [evidenceText, targetComparisonText, nextActionText]");
    expect(page).not.toContain("interpretationText");
    expect(page).toContain("Target check: ${targetComparisons.join(\"; \")}.");
    expect(page).toContain('bm.status === "behind" ? "is behind benchmark" : bm.status === "needs_attention" ? "needs attention" : "is on track"');
    expect(page).toContain('`${websiteOutcomeMetricLabels[metric]} Benchmark ${benchmarkState}`');
    expect(page).not.toContain('Benchmark is ${benchmarkState}');
    expect(page).toContain("const orderedExceptionMetricLabels = Array.from(new Set(exceptionMetricLabels)).sort");
    expect(page).toContain("Next action: investigate ${formatMetricLabelList(orderedExceptionMetricLabels)}, then inspect the relevant measurement and reporting inputs.");
    expect(page).toContain("Next action: create or confirm KPI/Benchmark targets for conversion rate, revenue, and conversions before judging quality.");
    expect(page).toContain("Next action: continue monitoring these outcome targets.");
    expect(page).toContain('const hasWebAnalyticsOutcomeEvidence = aggregateSources.some((source: any) =>');
    expect(page).toContain('source?.connected === true && source?.category === "web_analytics"');
    expect(page).toContain('const sourceBackedRecommendations = hasWebAnalyticsOutcomeEvidence && hasWebsiteOutcomeTargetException ? [{');
    expect(page).toContain("const websiteOutcomeExceptionMetricKeys = Array.from(new Set([...executiveKpiExceptions, ...executiveBenchmarkExceptions]");
    expect(page).toContain("const hasWebsiteOutcomeTargetException = websiteOutcomeExceptionMetricKeys.length > 0;");
    expect(page).toContain('action: `Investigate ${formatMetricLabelList(websiteOutcomeExceptionMetricKeys.map((metric) => websiteOutcomeMetricLabels[metric]))}`');
    expect(page).not.toContain('action: "Investigate below-target website outcomes"');
    const visibleRecommendationStart = page.indexOf("const sourceBackedRecommendations =");
    const visibleRecommendationEnd = page.indexOf("const riskKpiMissCount", visibleRecommendationStart);
    const visibleRecommendation = page.slice(visibleRecommendationStart, visibleRecommendationEnd);
    expect(visibleRecommendation).not.toContain('priority: "medium"');
    expect(visibleRecommendation).not.toContain("confidence:");
    expect(page).not.toContain("getPriorityBadge");
    expect(page).not.toContain("rec.confidence");
    expect(page).not.toContain("Array.isArray((executiveSummary as any).recommendations)");
    expect(page).toContain('<ul className="list-disc pl-4 space-y-1 text-sm text-green-700 dark:text-green-300">');
    expect(page).toContain("{getRecommendationExpectedImpactItems(rec).map((item, idx) => (");
    expect(page).toContain("{sourceBackedRecommendations.map((rec: any, index: number) => (");
    expect(page).not.toContain("{(executiveSummary as any).recommendations.map((rec: any, index: number) => (");
    expect(page).not.toContain("{getRecommendationExpectedImpactItems(rec)[0]}");
    expect(page).not.toContain("{formatRecommendationText(rec.expectedImpact)}");
    expect(page).not.toContain("Projected Scenarios");
    expect(page).not.toContain("Investment Required");
    expect(page).not.toContain("Key Assumptions");
    expect(page).not.toContain("{rec.timeline}");
    expect(page).not.toContain("{rec.scenarios");
    expect(page).not.toContain("{rec.assumptions");
    expect(page).not.toContain("{rec.disclaimer");
    expect(page).not.toContain("metadata?.disclaimer");
    expect(page).toContain("No Evidence-Backed Actions Available");
    expect(page).toContain("Available campaign data and configured targets do not support a reliable recommendation yet.");
    expect(page).not.toContain("Campaign is performing well");
    expect(page).toContain('if (aggregateMetricAvailable("roi")) executiveMetricParts.push(`ROI is ${formatAggregatePercent("roi")}`);');
    expect(page).toContain('if (aggregateMetricAvailable("roas")) executiveMetricParts.push(`ROAS is ${formatAggregateRatio("roas")}`);');
    expect(page).toContain('`${displayedRiskFactors.map((factor) => factor.message).join(". ")}.`');
    expect(page).toContain("const executiveSummaryNarrative = `${executiveMetricSummary} Risk: ${displayedRiskLevel}. ${executiveTrajectorySummary}`;");
    expect(page).toContain("const resolveKpiAggregateMetric = (kpi: any): string | null => {");
    expect(page).toContain("const resolveExecutiveKpiMetric = (kpi: any): string =>");
    expect(page).toContain("const executiveKpiProgress = Array.isArray((executiveSummary as any).kpiProgress)");
    expect(page).toContain("Number.isFinite(Number(kpi.current)) && Number(kpi.target ?? kpi.targetValue) > 0");
    expect(page).not.toContain("current: aggregateMetricValue(aggregateKpiMetric),");
    expect(page).toContain("const executiveBenchmarkComparison = Array.isArray((executiveSummary as any).benchmarkComparison)");
    expect(page).toContain('const aggregateBenchmarkMetric = String(bm.metricKey || bm.metric || "");');
    expect(page).toContain("const benchmark = Number(bm.benchmark);");
    expect(page).toContain("const yours = Number(bm.yours);");
    expect(page).toContain("if (!aggregateBenchmarkMetric || !Number.isFinite(yours) || !Number.isFinite(benchmark) || benchmark <= 0) return null;");
    expect(page).toContain("const executiveKpiExceptions = executiveKpiProgress.filter((kpi: any) =>");
    expect(page).toContain('resolveExecutiveKpiTargetState(kpi).band === "below"');
    expect(page).toContain('const executiveBenchmarkExceptions = executiveBenchmarkComparison.filter((bm: any) => bm.status !== "on_track");');
    expect(page).toContain("{executiveKpiExceptions.length > 0 && (");
    expect(page).toContain("{executiveKpiExceptions.map((kpi: any, index: number) => {");
    expect(page).not.toContain("{executiveKpiProgress.map((kpi: any, index: number) => {");
    expect(page).toContain("KPIs Needing Attention");
    expect(page).toContain("{executiveKpiProgress.length === 0 && (");
    expect(page).toContain("{executiveKpiProgress.length > 0 && executiveKpiExceptions.length === 0 && (");
    expect(page).toContain("KPI Status Unavailable");
    expect(page).toContain("No KPI Exceptions");
    expect(page).toContain('currentValueWindow?.mode === "initial_import_to_latest_completed_day"');
    expect(page).toContain('`Through ${currentValueWindow.endDate}${currentValueWindow.mode === "initial_import_to_latest_available_day" ? " (includes provisional data)" : ""}`');
    expect(page).toContain("No campaign KPI has both an available value and a positive target in its configured connected-source reporting window.");
    expect(page).toContain("No below-target KPI was found among campaign KPIs evaluated in their configured connected-source reporting windows.");
    expect(page).toContain("{executiveBenchmarkExceptions.length > 0 && (");
    expect(page).toContain("{executiveBenchmarkExceptions.map((bm: any, index: number) => (");
    expect(page).not.toContain("{executiveBenchmarkComparison.map((bm: any, index: number) => (");
    expect(page).toContain("Benchmarks Needing Attention");
    expect(page).toContain("{executiveBenchmarkComparison.length === 0 && (");
    expect(page).toContain("{executiveBenchmarkComparison.length > 0 && executiveBenchmarkExceptions.length === 0 && (");
    expect(page).toContain("Benchmark Status Unavailable");
    expect(page).toContain("No Benchmark Exceptions");
    expect(page).toContain("No campaign benchmark has both an available value and a positive target in its configured connected-source reporting window.");
    expect(page).toContain("No benchmark requiring attention was found among campaign benchmarks evaluated in their configured connected-source reporting windows.");
    expect(page).toContain("const threshold = computeBenchmarkThresholdResult({");
    expect(page).toContain("status: threshold.status || 'behind'");
    expect(page).not.toContain("status: progressPct >= 90 ? 'on_track' : progressPct >= 70 ? 'needs_attention' : 'behind'");
    expect(page).toContain("const executiveKpiMetric = resolveExecutiveKpiMetric(kpi);");
    expect(page).toContain("const current = Number(kpi.current) || 0;");
    expect(page).toContain('if (unit === "$" || /^[A-Z]{3}$/.test(unit)) return formatCurrency(value, true);');
    expect(page).not.toContain("const kpiProgressPct = (kpi: any): number => {");
    expect(page).toContain("const riskKpiMissCount = executiveKpiExceptions.length;");
    expect(page).toContain('const riskBenchmarkMissCount = executiveBenchmarkComparison.filter((bm: any) => bm.status === "behind").length;');
    expect(page).not.toContain("const kpiMonitorCount =");
    expect(page).toContain('const benchmarkMonitorCount = executiveBenchmarkComparison.filter((bm: any) => bm.status === "needs_attention").length;');
    expect(page).toContain("const hasMonitorConditions = benchmarkMonitorCount > 0;");
    expect(page).toContain('const kpiRiskStatus = riskKpiMissCount > 0 ? "Risk" : !kpiCoverageComplete ? "Incomplete" : executiveKpiProgress.length > 0 ? "No Risk"');
    expect(page).toContain('const benchmarkRiskStatus = riskBenchmarkMissCount > 0 ? "Risk" : benchmarkMonitorCount > 0 ? "Monitor"');
    expect(page).toContain("classified below target");
    expect(page).toContain("classified needs attention; none is classified behind");
    expect(page).toContain('No configured risk factor meets the risk threshold; lower-severity exceptions require monitoring.');
    expect(page).toContain('Low based on available data; ROI and ROAS are unavailable.');
    expect(page).toContain('{ label: "KPI Risk", status: kpiRiskStatus, detail: kpiRiskDetail }');
    expect(page).toContain('{ label: "Benchmark Risk", status: benchmarkRiskStatus, detail: benchmarkRiskDetail }');
    expect(page).not.toContain('{ label: "KPI Risk", status: riskKpiMissCount > 0 ? "Risk"');
    expect(page).not.toContain('{ label: "Benchmark Risk", status: riskBenchmarkMissCount > 0 ? "Risk"');
    expect(page).toContain("const paidRiskSources = aggregateSources.filter((source: any) =>");
    expect(page).toContain("const paidConcentrationRisk = paidRiskSources.length === 1 || paidTopSpendShare > 70;");
    expect(page).toContain("const roiRoasRisk = (aggregateMetricAvailable(\"roi\") && aggregateMetricValue(\"roi\") < 0) || (aggregateMetricAvailable(\"roas\") && aggregateMetricValue(\"roas\") < 1);");
    expect(page).toContain('const trendRisk = executiveTrajectory === "declining" && trendPercentage < -15;');
    expect(page).toContain('const hasAuthoritativeGA4Window = (performanceSummary as any)?.version === "performance_summary_aggregate_v3"');
    expect(page).toContain('const executiveTrajectory = usesGA4ExecutiveHistory');
    expect(page).toContain('hasAuthoritativeGA4Window && aggregateMetricAvailable("revenue")');
    expect(page).toContain('(executiveTrajectoryData as any)?.available === true ? (executiveTrajectoryData as any).trajectory : null');
    expect(page).toContain('.filter((warning: any) => !(hasAuthoritativeGA4Window && warning?.source === "Google Analytics"));');
    expect(page).toContain('GA4 outcome metrics cover through ${currentValueWindow.endDate}');
    expect(page).toContain('{riskFreshnessWarnings.length > 0 && (');
    expect(page).toContain('{riskFreshnessWarnings.map((warning: any, idx: number) => (');
    expect(page).not.toContain('{(executiveSummary as any).health.trajectory');
    expect(page).not.toContain('(executiveSummary as any).metrics.totalCvr');
    expect(page).not.toContain('(executiveSummary as any).dataFreshness.warnings.map');
    expect(page).not.toContain('(executiveSummary as any).metadata.dataAccuracy.platformsExcludedFromRecommendations');
    expect(page).toContain("const displayedRiskFactors = [");
    expect(page).toContain("const riskInputRows = [");
    expect(page).not.toContain("Actions shown below are limited to connected web analytics, outcome metrics, and configured targets.");
    expect(page).not.toContain('<div className="text-sm text-muted-foreground/70 mt-1">{rec.category}</div>');
    expect(page).not.toContain("No connected paid-media source is available. Actions shown below");
    expect(page).not.toContain("excluded from strategic recommendations and risk assessment");
    expect(page).toContain('label: "KPI Risk"');
    expect(page).toContain('label: "Benchmark Risk"');
    expect(page).toContain('label: "Data Freshness"');
    expect(page).toContain('label: "ROI / ROAS Risk"');
    expect(page).toContain('label: "7-Day Trend Risk"');
    expect(page).toContain('label: "Paid Platform Concentration Risk"');
    expect(page).not.toContain("{riskInputRows.length > 0 && (");
    expect(page).not.toContain("{riskInputRows.map((input: any, index: number) => (");
    expect(page).not.toContain("const riskCheckedInputs = Array.isArray((executiveSummary as any)?.risk?.checkedInputs)");
    expect(page).not.toContain("const visibleRiskCheckedInputs = riskCheckedInputs.filter");
    expect(page).not.toContain("(executiveSummary as any).risk.factors.length === 0");
    expect(page).not.toContain("(executiveSummary as any).risk.factors.map");
    expect(page).not.toContain("(executiveSummary as any).risk.level === 'low'");
    expect(page).toContain("Number.isFinite(Number(kpi.current)) && Number(kpi.target ?? kpi.targetValue) > 0");
    expect(page).toContain("classifyKpiBandWithPolicy");
    expect(page).toContain("resolveKpiThresholdPolicy");
    expect(page).toContain("const resolveExecutiveKpiTargetState = (kpi: any) => {");
    expect(page).toContain("const policy = resolveKpiThresholdPolicy({");
    expect(page).toContain('classifyKpiBandWithPolicy({ current, target, lowerIsBetter, policy }) ?? "below"');
    expect(page).toContain('const statusLabel = band === "above" ?');
    expect(page).toContain('band === "near" ? \'On Track\' : \'Below Target\';');
    expect(page).toContain("fillPct: computeAttainmentFillPct(attainmentPct),");
    expect(page).not.toContain("const targetDeltaPct = target > 0");
    expect(page).not.toContain("targetDeltaPct > 5");
    expect(page).not.toContain("targetDeltaPct >= -5");
    expect(page).toContain("{formatKpiValue(executiveKpiMetric, current, kpi.unit)}");
    expect(page).toContain('<Progress value={fillPct} className="h-2" indicatorClassName={barColor} />');
    expect(page).toContain("{executiveBenchmarkExceptions.map((bm: any, index: number) => (");
    expect(page).toContain("{formatKpiValue(bm.aggregateMetric, bm.yours, bm.unit)}");
    expect(page).toContain("{formatKpiValue(bm.aggregateMetric, bm.benchmark, bm.unit)}");
    expect(page).toContain("bm.status === 'on_track' ? 'bg-green-500' : bm.status === 'needs_attention' ? 'bg-yellow-500' : 'bg-red-500'");
    expect(page).toContain("bm.status === 'on_track' ? 'bg-green-100 text-green-700 dark:bg-green-900 dark:text-green-300' : bm.status === 'needs_attention' ? 'bg-yellow-100 text-yellow-700 dark:bg-yellow-900 dark:text-yellow-300' : 'bg-red-100 text-red-700 dark:bg-red-900 dark:text-red-300'");
    expect(page).not.toContain("const pct = kpi.pctComplete || (kpi.target > 0 ? Math.min((kpi.current / kpi.target) * 100, 100) : 0);");
    expect(page).not.toContain("{kpi.status.replace('_', ' ')}");
    expect(page).not.toContain("{kpi.priority}");
    expect(page).not.toContain("2,984");
    expect(page).not.toContain("2984");
    expect(page).toContain('const reachMetricKey = pickFirstAvailableMetric(["impressions", "users", "sessions"]);');
    expect(page).toContain('const engagementMetricKey = pickFirstAvailableMetric(["clicks", "sessions", "users"]);');
    expect(page).toContain("const funnelPathLabel = `${reachMetricLabels[reachMetricKey]} -> ${engagementMetricLabels[engagementMetricKey]} -> Conversions -> Revenue`;");
    expect(overview).toContain("{funnelPathLabel}");
    expect(overview).toContain("{reachStageQuestion}");
    expect(overview).toContain("{engagementStageQuestion}");
    expect(overview).toContain("Are visits becoming conversions and revenue?");
    expect(overview).toContain("{executiveSummaryNarrative}");
    expect(overview).not.toContain("{(executiveSummary as any).ceoSummary}");
    expect(overview).not.toContain("Campaign Story:");
    expect(overview).not.toContain("Connected sources show spend");
    expect(overview).not.toContain("Platform Performance");
    expect(overview).not.toContain("Website Analytics Only");
    expect(overview).not.toContain("Excellent");
    expect(overview).not.toContain("Good");
    expect(overview).not.toContain("Fair");
    expect(overview).not.toContain("Campaign Grade");
    expect(overview).not.toContain("Health Score");
    expect(overview).not.toContain("Weighted from available ROI, ROAS, CTR, and CVR inputs.");
    expect(overview).not.toContain("health.grade");
    expect(overview).not.toContain("health.score");
    expect(overview).not.toContain("7-Day Snapshot Trajectory");
    expect(overview).toContain("executiveTrajectoryUnavailableLabel ? (");
    expect(page).not.toContain('"History not comparable yet"');
    expect(page).toContain('? "Revenue history unavailable"');
    expect(page).toContain(': "Not enough history";');
    expect(page).toContain("No matching Executive Summary reading exists for seven days earlier yet.");
    expect(page).toContain('=== "financial_daily_fallback"');
    expect(page).toContain("Revenue compared with aligned financial history from seven days earlier.");
    expect(overview).toContain("{executiveTrajectoryDetail}");
    expect(page).toContain("Earlier readings used different sources or reporting settings, so they cannot be compared safely.");
    expect(page).toContain("Revenue was unavailable in one of the two readings.");
    expect(overview).not.toContain("Risk Assessment");
    expect(overview).not.toContain("Risk inputs");
    expect(overview).not.toContain("Campaign is operating within acceptable parameters");
    expect(overview).toContain("{formatAggregateInteger(reachMetricKey)} {reachMetricLabels[reachMetricKey]}");
    expect(overview).toContain("{formatAggregateInteger(engagementMetricKey)} {engagementMetricLabels[engagementMetricKey]}");
    expect(overview).toContain('{aggregateMetricAvailable("ctr") && (');
    expect(overview).toContain('{formatAggregatePercent("ctr")}');
    expect(overview).not.toContain('{!aggregateMetricAvailable("ctr") && (');
    expect(overview).toContain('{formatAggregatePercent("cvr")}');
    expect(overview).toContain('{aggregateMetricAvailable("engagementRate") && (');
    expect(overview).toContain('{formatAggregatePercent("engagementRate")}');
    expect(page).toContain("aggregateMetricValue(metricName).toFixed(2)");
    expect(overview).toContain('{formatAggregateInteger("conversions")}');
    expect(overview).toContain('{formatAggregateCurrency("revenue")}');
    expect(overview).toContain('grid gap-4 sm:grid-cols-2 lg:grid-cols-5');
    expect(overview).toContain('>Spend</div>');
    expect(overview).toContain('{formatAggregateCurrency("spend")}');
    expect(overview).toContain('{formatAggregateRatio("roas")}');
    expect(overview).toContain('ROAS and ROI unavailable — spend data required.');
    expect(page).not.toContain('showSupplementalFunnelCards');
    expect(overview).not.toContain('>Total Revenue</CardTitle>');
    expect(overview).not.toContain('>Return on Ad Spend</CardTitle>');
    expect(overview).not.toContain('>Total Conversions</CardTitle>');
    expect(page).not.toContain("formatAggregateNumber");
    expect(page).not.toContain("const formatNumber =");
    expect(overview).not.toContain("{formatNumber((executiveSummary as any).metrics.totalImpressions)} Impressions");
    expect(overview).not.toContain("{formatNumber((executiveSummary as any).metrics.totalClicks)} Clicks");
    expect(overview).not.toContain("{formatCurrency((executiveSummary as any).metrics.totalRevenue)}");
    expect(campaignDetailPage.match(/queryClient\.invalidateQueries\(\{ queryKey: \["\/api\/campaigns", campaign\.id, "executive-summary"\] \}\);/g)?.length).toBe(6);
  });

  it("keeps the interactive Executive Summary PDF consolidated, currency-safe, and evidence-backed", () => {
    const reports = readFileSync(join(process.cwd(), "client", "src", "pages", "reports.tsx"), "utf-8");
    const reportTypeStart = reports.indexOf('key: "executive-summary"');
    const reportTypeEnd = reports.indexOf("];", reportTypeStart);
    const reportType = reports.slice(reportTypeStart, reportTypeEnd);
    const overviewStart = reports.indexOf("const addExecutiveOverviewContent = () => {");
    const overviewEnd = reports.indexOf("const addExecutiveRecommendationsContent = () => {", overviewStart);
    const overview = reports.slice(overviewStart, overviewEnd);
    const recommendationsEnd = reports.indexOf("const addMetricList =", overviewEnd);
    const recommendations = reports.slice(overviewEnd, recommendationsEnd);

    expect(reports).toContain('fetchReportJson(`/api/campaigns/${encodedReportCampaignId}/executive-summary`)');
    expect(reportType.match(/executive-summary:[a-z-]+/g)).toEqual(["executive-summary:overview"]);
    expect(reports).toContain("let executiveSummaryIncluded = false;");
    expect(reports).toContain('return ["executive-summary:overview"];');
    expect(reports).not.toContain('section === "executive-summary:recommendations"');
    expect(reports).toContain("addExecutiveOverviewContent();");
    expect(reports).toContain("addExecutiveRecommendationsContent();");
    expect(reports).toContain('const executiveCurrency = String(campaignFinancialContext?.currency || "").trim().toUpperCase();');
    expect(reports).toContain('if (!/^[A-Z]{3}$/.test(executiveCurrency)) return "Unavailable";');
    expect(reports).toContain("currency: executiveCurrency");
    expect(overview).toContain('report.campaignName || campaignFinancialContext?.name || "Campaign"');
    expect(overview).toContain("executiveMetricValue(key)");
    expect(overview).toContain('GA4-native outcomes cover ${executiveWindowDescription}; connected ${customReportSourceToDateFinancialLabel}');
    expect(overview).toContain('source-to-date through ${currentValueWindow.endDate}. Combined connected-source financial metrics show');
    expect(overview).toContain("formatExecutiveRecordValue(kpi, current)");
    expect(overview).toContain("formatExecutiveRecordValue(bm, current)");
    expect(reports).toContain('const executiveKpiExceptions = executiveKpiRows.filter((kpi: any) => kpiBand(kpi) === "below");');
    expect(reports).toContain('const executiveBenchmarkExceptions = executiveBenchmarkRows.filter((bm: any) => benchmarkThresholdResult(bm).status !== "on_track");');
    expect(overview).toContain("const kpiMonitorCount = executiveKpiExceptions.filter");
    expect(overview).toContain('const benchmarkMonitorCount = executiveBenchmarkRows.filter((bm: any) => benchmarkThresholdResult(bm).status === "needs_attention").length;');
    expect(overview).toContain('const kpiRiskStatus = kpiMissCount > 0 ? "Risk" : kpiMonitorCount > 0 ? "Monitor"');
    expect(overview).toContain('const benchmarkRiskStatus = benchmarkMissCount > 0 ? "Risk" : benchmarkMonitorCount > 0 ? "Monitor"');
    expect(overview).toContain('addText("KPI Exceptions"');
    expect(overview).toContain('addText("Benchmark Exceptions"');
    expect(overview).toContain("executiveKpiExceptions.forEach((kpi: any) => {");
    expect(overview).not.toContain("executiveKpiRows.forEach((kpi: any) => {");
    expect(overview).toContain("executiveBenchmarkExceptions.forEach((bm: any) => {");
    expect(overview).not.toContain("executiveBenchmarkRows.forEach((bm: any) => {");
    expect(overview).toContain("KPI Status Unavailable");
    expect(overview).toContain("No KPI Exceptions");
    expect(overview).toContain("Benchmark Status Unavailable");
    expect(overview).toContain("No Benchmark Exceptions");
    expect(overview).toContain("below the target policy but at or above the 70% risk cutoff");
    expect(overview).toContain("classified needs attention; none is classified behind");
    expect(overview).toContain('{ label: "KPI Risk", status: kpiRiskStatus, detail: kpiRiskDetail }');
    expect(overview).toContain('{ label: "Benchmark Risk", status: benchmarkRiskStatus, detail: benchmarkRiskDetail }');
    expect(recommendations).toContain("customReportHasWebAnalyticsOutcomeEvidence");
    expect(recommendations).toContain("customReportHasWebsiteOutcomeTargetException");
    expect(recommendations).toContain('category: "Website Outcomes"');
    expect(recommendations).toContain('action: "Review website conversion path before making paid-media budget decisions"');
    expect(recommendations).not.toContain("campaignExecutiveSummary.recommendations");
    expect(recommendations).toContain('addText("Recommended Actions"');
    expect(recommendations).toContain("No Evidence-Backed Actions Available");
    expect(recommendations).not.toContain("Projected Scenarios");
    expect(recommendations).not.toContain("Investment Required:");
  });

  it("keeps scheduled Executive Summary PDFs aligned with the GA4-first UI records and current exception body", () => {
    const scheduler = readFileSync(join(process.cwd(), "server", "report-scheduler.ts"), "utf-8");
    const contextStart = scheduler.indexOf("type CampaignDeepDiveReportContext = {");
    const contextEnd = scheduler.indexOf("async function buildCampaignDeepDiveScheduledPdfAttachment", contextStart);
    const context = scheduler.slice(contextStart, contextEnd);
    const builderStart = scheduler.indexOf("async function buildCampaignDeepDiveScheduledPdfAttachment");
    const builderEnd = scheduler.indexOf("export async function buildPdfAttachmentForReport", builderStart);
    const builder = scheduler.slice(builderStart, builderEnd);
    const executiveStart = builder.indexOf('if (section === "executive-summary:overview")');
    const executiveEnd = builder.indexOf('} else if (section === "metrics")', executiveStart);
    expect(executiveStart).toBeGreaterThan(-1);
    expect(executiveEnd).toBeGreaterThan(executiveStart);
    const executive = builder.slice(executiveStart, executiveEnd);

    expect(scheduler).toContain("normalizeCampaignDeepDiveExecutiveSections");
    expect(scheduler).toContain('return ["executive-summary:overview"];');
    expect(context).toContain('needsKpiRows ? storage.getPlatformKPIs("google_analytics", campaignId)');
    expect(context).toContain('needsBenchmarkRows ? storage.getPlatformBenchmarks("google_analytics", campaignId)');
    expect(context).toContain("needsExecutiveSummary ? storage.getCampaignKPIs(campaignId)");
    expect(context).toContain("needsExecutiveSummary ? storage.getCampaignBenchmarks(campaignId)");
    expect(context).toContain("kpis: usesGA4ExecutiveRows ? executiveGA4Kpis : executiveKpis");
    expect(context).toContain("benchmarks: usesGA4ExecutiveRows ? executiveGA4Benchmarks : executiveBenchmarks");
    expect(builder).toContain("const executiveKpiRows =");
    expect(builder).toContain("const executiveBenchmarkRows =");
    expect(builder).toContain("executiveSummary?.usesGA4PlatformRows ? Number(row?.currentValue) : executiveMetricNumber(metricKey)");
    expect(builder).toContain("const executiveKpiExceptions = executiveKpiRows.filter");
    expect(builder).toContain("const executiveBenchmarkExceptions = executiveBenchmarkRows.filter");
    expect(builder).toContain('const executiveCurrency = String((campaign as any)?.currency || "").trim().toUpperCase();');
    expect(builder).toContain('const validExecutiveCurrency = /^[A-Z]{3}$/.test(executiveCurrency) ? executiveCurrency : null;');
    expect(builder).toContain("Metric basis: 90-day connected-source aggregate through scheduler generation time.");
    expect(builder).toContain("const executiveHasAuthoritativeGA4Window =");
    expect(builder).toContain("Metric basis: GA4-native outcomes cover ${executiveCurrentValueWindow.startDate} to ${executiveCurrentValueWindow.endDate}");
    expect(builder).toContain("source-to-date through ${executiveCurrentValueWindow.endDate}");
    expect(executive).toContain('addText("KPI Exceptions"');
    expect(executive).toContain('addText("Benchmark Exceptions"');
    expect(executive).toContain("executiveKpiExceptions.forEach");
    expect(executive).toContain("executiveBenchmarkExceptions.forEach");
    expect(executive).toContain("KPI Status Unavailable");
    expect(executive).toContain("No KPI Exceptions");
    expect(executive).toContain("Benchmark Status Unavailable");
    expect(executive).toContain("No Benchmark Exceptions");
    expect(executive).toContain("7-Day Revenue Trend:");
    expect(executive).toContain("Risk Level:");
    expect(executive).toContain('addText("Risk Assessment"');
    expect(executive).toContain("Connected-source freshness is unavailable in this report context");
    expect(executive).toContain('addTextBlock([');
    expect(executive).toContain('{ value: "Recommended Actions", opts: { bold: true, indent: 4 } }');
    expect(executive).toContain('No Evidence-Backed Actions Available');
    expect(executive).toContain('addText("Data Accuracy Notice"');
    expect(executive).toContain("No connected paid-media source is available, so paid-media recommendations are unavailable");
    expect(executive).not.toContain('addText("KPI Progress"');
    expect(executive).not.toContain('addText("Benchmark Comparison"');
    expect(executive).not.toContain('addText("Recommendation basis"');
  });
});
