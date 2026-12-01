import { describe, expect, it } from "vitest";
import { readFileSync } from "fs";
import { join } from "path";
import {
  deriveExactCumulativeGA4Traffic,
  deriveTrendFinancialRatios,
  filterTrendRowsToCalendarWindow,
  formatExactTrendCount,
  formatTrendComparison,
  resolveVerifiedTrendGA4DailyRows,
  resolveCompatibleTrendFinancialDaily,
  resolveTrendConsumerMode,
  resolveTrendComparisonDate,
} from "../client/src/lib/trend-analysis-cumulative";

describe("Trend Analysis Overview regression guard", () => {
  it("reads KPI targets from GA4 and preserves GA4 ROAS ratio semantics", () => {
    const page = readFileSync(join(process.cwd(), "client", "src", "pages", "trend-analysis.tsx"), "utf-8");

    expect(page).toContain('queryKey: [`/api/platforms/google_analytics/kpis`, campaignId]');
    expect(page).toContain('fetch(`/api/platforms/google_analytics/kpis?campaignId=${encodeURIComponent(String(campaignId))}`)');
    expect(page).not.toContain('queryKey: [`/api/campaigns/${campaignId}/kpis`]');
    expect(page).toContain('y={kpiTargets.roas}');
    expect(page).toContain('y={kpiTargets.roas} ifOverflow="extendDomain"');
    expect(page).toContain('y={kpiTargets.revenue} ifOverflow="extendDomain"');
    expect(page).not.toContain('y={kpiTargets.roas / 100}');
    expect(page).toContain("const candidates: Record<'revenue' | 'conversions' | 'roas', number[]>");
    expect(page).toContain("if (candidates[metric].length === 1) targets[metric] = candidates[metric][0];");
    expect(page).not.toContain("targets.revenue = parseFloat(k.targetValue)");
  });

  it("wires the Overview tab to the source-aware trend aggregate contract", () => {
    const page = readFileSync(join(process.cwd(), "client", "src", "pages", "trend-analysis.tsx"), "utf-8");
    const overviewStart = page.indexOf('<TabsContent value="overview"');
    const overviewEnd = page.indexOf('<TabsContent value="efficiency"', overviewStart);
    const overview = page.slice(overviewStart, overviewEnd);

    expect(page).toContain('<Tabs value="overview" className="space-y-6">');
    expect(page).not.toContain("<TabsList");
    expect(page).not.toContain("<TabsTrigger");
    expect(page).toContain('queryKey: [`/api/campaigns/${campaignId}/trend-analysis`, trendDateRange, perfDays]');
    expect(page).toContain("trend-analysis?dateRange=${trendDateRange}&days=${perfDays * 2}");
    expect(page).toContain("const responseTrendAggregate = (trendAnalysisResponse as any)?.trendAnalysis;");
    expect(page).toContain("responseTrendAggregate?.campaignId === campaignId");
    expect(page).toContain("responseTrendAggregate?.dateRange === trendDateRange");
    expect(page).toContain("const overviewTrendData = useMemo<any>(() => {");
    expect(page).toContain("normalizeRateToPercent");
    expect(overview).toContain("overviewTrendData.availableSeries.map");
    expect(overview).toContain("overviewVisibleSeries.has('sessions')");
    expect(overview).toContain("overviewVisibleSeries.has('users')");
    expect(overview).toContain("overviewVisibleSeries.has('revenue')");
    expect(overview).toContain("No connected source trend data available");
    expect(overview).not.toContain("crossPlatformData");
    expect(overview).not.toContain("Connect a platform (GA4, LinkedIn, Meta, or Google Ads) to see performance trends.");
  });

  it("holds the executive render until campaign source scope resolves", () => {
    expect(resolveTrendConsumerMode({
      outcomeTotalsFetched: false,
      performanceSummary: undefined,
      campaignId: "campaign-1",
    })).toBe("pending");
    expect(resolveTrendConsumerMode({
      outcomeTotalsFetched: true,
      performanceSummary: { campaignId: "campaign-2", version: "performance_summary_aggregate_v3", sources: [] },
      campaignId: "campaign-1",
    })).toBe("unavailable");
    expect(resolveTrendConsumerMode({
      outcomeTotalsFetched: true,
      performanceSummary: {
        campaignId: "campaign-1",
        version: "performance_summary_aggregate_v3",
        sources: [{ id: "ga4", connected: true, category: "web_analytics" }],
      },
      campaignId: "campaign-1",
    })).toBe("cumulative_ga4");
    expect(resolveTrendConsumerMode({
      outcomeTotalsFetched: true,
      performanceSummary: {
        campaignId: "campaign-1",
        version: "performance_summary_aggregate_v3",
        sources: [
          { id: "ga4", connected: true, category: "web_analytics" },
          { id: "meta", connected: true, category: "paid_media" },
        ],
      },
      campaignId: "campaign-1",
    })).toBe("aggregate");
  });

  it("keeps loading, empty, unavailable, failed, and stale Trend states distinct", () => {
    const page = readFileSync(join(process.cwd(), "client", "src", "pages", "trend-analysis.tsx"), "utf-8");
    const overviewStart = page.indexOf('<TabsContent value="overview"');
    const overviewEnd = page.indexOf('<TabsContent value="efficiency"', overviewStart);
    const overview = page.slice(overviewStart, overviewEnd);

    expect(page).toContain("error: trendGA4ConnectionsError");
    expect(page).toContain("error: trendGA4DailyError");
    expect(page).toContain("error: outcomeTotalsError");
    expect(page).toContain("error: trendAnalysisError");
    expect(page).toContain('if (!resp.ok || !data) throw new Error(data?.error || "Failed to fetch Trend Analysis");');
    expect(page).toContain("const trendInitialLoadFailed = Boolean(");
    expect(page).toContain("const trendRetainedRefreshFailed = Boolean(");
    expect(page).toContain("ga4Daily?.refreshIsStale === true");
    expect(overview).toContain("Trend data may be stale");
    expect(overview).toContain("Some Trend data is unavailable");
    expect(overview).toContain("This is not being treated as an empty campaign");
    expect(overview).toContain('trendConsumerMode === "unavailable"');
    expect(overview).toContain("Connected-source scope or the current reporting-window contract could not be verified");
    expect(overview).toContain("No connected source trend data available");
    expect(overview.indexOf("trendInitialLoadFailed && !overviewHasData"))
      .toBeLessThan(overview.indexOf("No connected source trend data available"));
  });

  it("uses one complete scheduler-stored history for all four campaign performance windows", () => {
    const storedDailyRows = Array.from({ length: 90 }, (_, index) => {
      const date = new Date("2026-06-22T00:00:00.000Z");
      date.setUTCDate(date.getUTCDate() + index);
      return index === 89
        ? { date: "2026-09-19", users: 0, sessions: 0, conversions: 0 }
        : { date: date.toISOString().slice(0, 10), users: index + 1, sessions: index + 2, conversions: index % 8 };
    });
    const dailyResponse = {
      success: true,
      propertyId: "542352127",
      startDate: "2026-06-22",
      endDate: "2026-09-19",
      dataThroughDate: "2026-09-19",
      overviewStartDate: "2026-06-01",
      reportingTimeZone: "Europe/Amsterdam",
      validationReadOnly: true,
      providerRefreshAttempted: false,
      providerRefreshOutcome: "read_only",
      schedulerCoverageComplete: true,
      lastCompletedRefreshAt: "2026-09-20T03:05:00.000Z",
      data: storedDailyRows,
    };
    const resolve = (selectedStartDate: string) => resolveVerifiedTrendGA4DailyRows({
      dailyResponse, propertyId: "542352127", selectedStartDate,
    });

    expect(resolve("2026-09-13")).toHaveLength(7);
    expect(resolve("2026-09-06")).toHaveLength(14);
    expect(resolve("2026-08-21")).toHaveLength(30);
    expect(resolve("2026-06-22")).toHaveLength(90);
    expect(resolve("2026-09-13")?.at(-1)).toEqual({ date: "2026-09-19", users: 0, sessions: 0, conversions: 0 });
    expect(resolveVerifiedTrendGA4DailyRows({
      dailyResponse: { ...dailyResponse, schedulerCoverageComplete: false }, propertyId: "542352127", selectedStartDate: "2026-09-13",
    })).toBeNull();
    expect(resolveVerifiedTrendGA4DailyRows({
      dailyResponse: { ...dailyResponse, propertyId: "other-property" }, propertyId: "542352127", selectedStartDate: "2026-09-13",
    })).toBeNull();
    expect(resolveVerifiedTrendGA4DailyRows({
      dailyResponse: { ...dailyResponse, data: storedDailyRows.filter((row) => row.date !== "2026-09-18") }, propertyId: "542352127", selectedStartDate: "2026-09-13",
    })).toBeNull();
  });

  it("uses cumulative current values and exact-date history only for the compatible GA4 consumer", () => {
    const page = readFileSync(join(process.cwd(), "client", "src", "pages", "trend-analysis.tsx"), "utf-8");
    const routes = readFileSync(join(process.cwd(), "server", "routes-oauth.ts"), "utf-8");
    const outcomeRouteStart = routes.indexOf('app.get("/api/campaigns/:id/outcome-totals"');
    const outcomeRouteEnd = routes.indexOf("const campaignOutcomeTotalsRoute", outcomeRouteStart);
    const outcomeRoute = routes.slice(outcomeRouteStart, outcomeRouteEnd);
    const overviewStart = page.indexOf("const overviewTrendData = useMemo<any>(() => {");
    const overviewEnd = page.indexOf("const overviewVisibleSeries", overviewStart);
    const overviewModel = page.slice(overviewStart, overviewEnd);

    expect(page).toContain("ga4-connections?readOnly=1");
    expect(page).toContain("ga4-daily?days=${TREND_GA4_DAILY_DAYS}&propertyId=${encodeURIComponent(trendGA4PropertyId)}&readOnly=1");
    expect(page).not.toContain("ga4-insights-trends-coverage");
    expect(page).toContain("resolveVerifiedTrendGA4DailyRows({");
    expect(overviewModel).toContain("(verifiedTrendGA4DailyRows || []).map");
    expect(page).toContain("trendGA4DailyHistoryVerified && overviewTrendData.series.length > 0");
    expect(page).toContain("Campaign performance daily values are withheld because complete scheduler-stored GA4 history is unavailable.");
    expect(page).toContain('queryKey: [`/api/campaigns/${campaignId}/outcome-totals`, "90days", "persisted-only"]');
    expect(page).toContain("outcome-totals?dateRange=90days&persistedOnly=1");
    expect(page).toContain("snapshotType=financial_daily&comparisonDate=${trendComparisonDate}&persistedOnly=1`");
    expect(page).not.toContain("snapshotType=financial_daily&comparisonDate=${trendComparisonDate}`");
    expect(page).toContain("snapshot: trendFinancialComparison?.current");
    expect(page).toContain("expectedInputs: performanceSummary?.totals");
    expect(page).toContain('const currentRevenue = financialSnapshotValue(compatibleCurrentFinancialDaily, "revenue")');
    expect(page).toContain('?? aggregateMetricValue("revenue");');
    expect(page).toContain('const currentSpend = financialSnapshotValue(compatibleCurrentFinancialDaily, "spend")');
    expect(page).toContain('?? aggregateMetricValue("spend");');
    expect(page).toContain('revenue: usesCumulativeGA4Consumer ? authoritativeTrendCurrent?.revenue ?? null : aggregateMetricValue("revenue")');
    expect(page).toContain('spend: usesCumulativeGA4Consumer ? authoritativeTrendCurrent?.spend ?? null : aggregateMetricValue("spend")');
    expect(outcomeRoute).toContain('let persistedOnly = String(req.query.persistedOnly || "").trim() === "1";');
    expect(outcomeRoute).toContain('persistedOnly = persistedOnly || useSavedOverview;');
    expect(outcomeRoute).toContain("} else if (!persistedOnly) {");
    expect(outcomeRoute).toContain('if (!persistedOnly && isSupportedGA4ConnectionMethod(primaryGA4?.method) && primaryGA4?.accessToken)');
    expect(page).toContain('performanceSummary?.version === "performance_summary_aggregate_v3"');
    expect(page).toContain("performanceSummary?.campaignId === campaignId");
    expect(page).toContain('const usesCumulativeGA4Consumer = trendConsumerMode === "cumulative_ga4";');
    expect(page).toContain('if (trendConsumerMode === "pending" || trendConsumerMode === "unavailable") return null;');
    expect(page).toContain("ga4Daily?.providerRefreshAttempted === false");
    expect(page).not.toContain("&& ga4Daily?.refreshIsStale === false");
    expect(page).toContain('String(ga4Daily?.propertyId || "") === trendGA4PropertyId');
    expect(page).toContain('const fmtTrendCurrency = (value: number) => fmtCur(value, campaignCurrency);');
    expect(page).toContain('name={`Spend (${campaignCurrency})`}');
    expect(page).toContain('name={`Revenue (${campaignCurrency})`}');
    expect(page).not.toContain('name="Spend ($)"');
    expect(page).not.toContain('name="Revenue ($)"');
    expect(overviewModel).toContain("const current = usesCumulativeGA4Consumer ? authoritativeTrendCurrent : buildSummary(currentPeriod);");
    expect(overviewModel).toContain("const previous = usesCumulativeGA4Consumer ? authoritativeTrendPrevious : buildSummary(previousPeriod);");
    expect(overviewModel).toContain("(!usesCumulativeGA4Consumer || Number(previousValue) >= 0)");
    expect(overviewModel).toContain('hasPrevious: Object.values(comparison).some((value) => typeof value === "number")');
    expect(overviewModel).toContain("currentPeriodDays: currentPeriod.length");
    expect(overviewModel).toContain("requestedPeriodDays: perfDays");
    expect(page.match(/usesCumulativeGA4Consumer \? resolveVerifiedTrendGA4DailyRows\(\{/g)).toHaveLength(3);
    expect(page).toContain("Scheduler daily values:");
    expect(page).toContain("complete scheduler-stored GA4 history is unavailable");
    expect(page).toContain("(verifiedTrendGA4DailyRows || []).map");
    const cumulativeQueryStart = page.indexOf("data: ga4Daily");
    const cumulativeQueryEnd = page.indexOf("const { data: linkedinDaily", cumulativeQueryStart);
    expect(page.slice(cumulativeQueryStart, cumulativeQueryEnd)).not.toContain("placeholderData: keepPreviousData");
    const trendQueryStart = page.indexOf("data: trendAnalysisResponse");
    const trendQueryEnd = page.indexOf("// Unified Cross-Platform Data Layer", trendQueryStart);
    const trendQuery = page.slice(trendQueryStart, trendQueryEnd);
    expect(trendQuery).not.toContain("placeholderData: keepPreviousData");
    expect(trendQuery).toContain("staleTime: 0");
    expect(trendQuery).toContain("refetchInterval: TREND_REFRESH_MS");
    expect(trendQuery).toContain("refetchIntervalInBackground: false");
    expect(trendQuery).toContain("refetchOnWindowFocus: true");
    expect(page).not.toContain("cumulativeGA4RefreshPending");
    expect(page).not.toContain("Latest available GA4 data — pending daily confirmation.");
    expect(page).toContain('|| trendConsumerMode === "pending"');
    expect(page).toContain("|| cumulativeConsumerLoading");
  });

  it("derives exact cumulative GA4 traffic and fails closed on incompatible coverage", () => {
    const response = {
      validationReadOnly: true,
      overviewStartDate: "2026-07-02",
      startDate: "2026-05-24",
      endDate: "2026-08-22",
      dataThroughDate: "2026-08-22",
      overviewTotals: { users: 1184, sessions: 1183, conversions: 152, engagedSessions: 809, conversionRate: 12.1 },
      usersComparisons: [{ startDate: "2026-07-02", endDate: "2026-07-23", users: 867, sessions: 866, engagedSessions: 592 }, { startDate: "2026-07-02", endDate: "2026-08-08", users: 975, sessions: 974, engagedSessions: 666 }, { startDate: "2026-07-02", endDate: "2026-08-15", users: 1184, sessions: 1183, engagedSessions: 809 }],
      data: [
        { date: "2026-08-08", users: 108, sessions: 108, conversions: 14, engagedSessions: 74 },
        { date: "2026-08-09", users: 106, sessions: 106, conversions: 14, engagedSessions: 72 },
        { date: "2026-08-10", users: 103, sessions: 103, conversions: 14, engagedSessions: 71 },
      ],
    };

    // Every date, including zero activity, is required for additive conversion subtraction.
    response.data = Array.from({ length: 30 }, (_, index) => {
      const date = new Date("2026-07-24T00:00:00Z");
      date.setUTCDate(date.getUTCDate() + index);
      const key = date.toISOString().slice(0, 10);
      return response.data.find(row => row.date === key)
        || { date: key, users: 0, sessions: 0, conversions: 0, engagedSessions: 0 };
    });

    expect(resolveTrendComparisonDate("2026-08-22", 7)).toBe("2026-08-15");
    expect(resolveTrendComparisonDate("2026-08-22", 30)).toBe("2026-07-23");
    expect(resolveTrendComparisonDate("2026-08-22", 90)).toBe("2026-05-24");
    expect(resolveTrendComparisonDate("2026-02-30", 7)).toBe("");

    const exact = deriveExactCumulativeGA4Traffic(response, "2026-07-23");
    expect(exact?.current).toMatchObject({ users: 1184, sessions: 1183, conversions: 152, engagedSessions: 809 });
    expect(exact?.current.engagementRate).toBeCloseTo((809 / 1183) * 100, 10);
    expect(exact?.current.cvr).toBe(12.1);
    expect(exact?.previous).toMatchObject({ users: 867, sessions: 866, conversions: 110, engagedSessions: 592 });
    expect(exact?.previous.engagementRate).toBeCloseTo((592 / 866) * 100, 10);
    expect(exact?.previous.cvr).toBeNull();
    expect(deriveExactCumulativeGA4Traffic(response, "2026-08-08")?.previous)
      .toMatchObject({ users: 975, sessions: 974, conversions: 124, engagedSessions: 666 });
    expect(deriveExactCumulativeGA4Traffic(response, "2026-08-15")?.previous)
      .toMatchObject({ users: 1184, sessions: 1183, conversions: 152, engagedSessions: 809 });
    expect(deriveExactCumulativeGA4Traffic(response, "2026-07-01")).toBeNull();
    expect(deriveExactCumulativeGA4Traffic({ ...response, providerRefreshWarning: "stale" }, "2026-07-23")).toBeNull();
    expect(deriveExactCumulativeGA4Traffic({ ...response, startDate: "2026-08-22" }, "2026-07-23")).toBeNull();
    expect(deriveExactCumulativeGA4Traffic({ ...response, data: [...response.data, response.data[1]] }, "2026-07-23")).toBeNull();
    expect(deriveExactCumulativeGA4Traffic({ ...response, overviewTotals: { ...response.overviewTotals, users: null } }, "2026-07-23")?.current.users).toBeNaN();
    expect(deriveExactCumulativeGA4Traffic({ ...response, data: [{ ...response.data[0], engagedSessions: null }] }, "2026-07-23")).toBeNull();
  });

  it("uses calendar windows and accepts only an exact compatible financial snapshot", () => {
    const rows = ["2026-08-14", "2026-08-16", "2026-08-20", "2026-08-22", "2026-08-23"].map((date) => ({ date }));
    expect(filterTrendRowsToCalendarWindow(rows, "2026-08-22", 7).map((row) => row.date))
      .toEqual(["2026-08-16", "2026-08-20", "2026-08-22"]);

    const currentValueWindow = {
      startDate: "2026-07-02",
      reportingTimeZone: "Europe/Amsterdam",
    };
    const snapshot = {
      campaignId: "campaign-1",
      snapshotType: "financial_daily",
      reportingDate: "2026-08-15",
      metrics: {
        financialDaily: {
          version: "financial_daily_snapshot_v1",
          currency: "USD",
          currentValueWindow: {
            mode: "initial_import_to_latest_completed_day",
            startDate: "2026-07-02",
            endDate: "2026-08-15",
            dataThroughDate: "2026-08-15",
            reportingTimeZone: "Europe/Amsterdam",
          },
          inputs: { spend: { available: true, value: 10, sources: ["sheet"] } },
        },
      },
    };
    const args = { snapshot, campaignId: "campaign-1", comparisonDate: "2026-08-15", campaignCurrency: "USD", currentValueWindow };
    expect(resolveCompatibleTrendFinancialDaily(args)).toBe(snapshot.metrics.financialDaily);
    const expectedInputs = {
      spend: { value: 10, available: true, sources: ["canonical-spend"] },
      revenue: { value: 100, available: true, sources: ["ga4"] },
      conversions: { value: 5, available: true, sources: ["ga4"] },
    };
    const reconciledSnapshot = {
      ...snapshot,
      metrics: { financialDaily: { ...snapshot.metrics.financialDaily, inputs: expectedInputs } },
    };
    expect(resolveCompatibleTrendFinancialDaily({ ...args, snapshot: reconciledSnapshot, expectedInputs }))
      .toBe(reconciledSnapshot.metrics.financialDaily);
    expect(resolveCompatibleTrendFinancialDaily({
      ...args,
      snapshot: reconciledSnapshot,
      expectedInputs: { ...expectedInputs, spend: { ...expectedInputs.spend, value: 20 } },
    })).toBeNull();
    expect(resolveCompatibleTrendFinancialDaily({
      ...args,
      snapshot: reconciledSnapshot,
      expectedInputs: { ...expectedInputs, spend: { value: null, available: false, sources: [] } },
    })).toBeNull();
    const withoutSpend = { ...snapshot, metrics: { financialDaily: { ...snapshot.metrics.financialDaily, inputs: { ...snapshot.metrics.financialDaily.inputs, spend: { value: null, available: false, sources: [] } } } } };
    expect(resolveCompatibleTrendFinancialDaily({ ...args, snapshot: withoutSpend })).toBe(withoutSpend.metrics.financialDaily);
    expect(resolveCompatibleTrendFinancialDaily({ ...args, comparisonDate: "2026-08-14" })).toBeNull();
    expect(resolveCompatibleTrendFinancialDaily({ ...args, campaignCurrency: "EUR" })).toBeNull();
    expect(resolveCompatibleTrendFinancialDaily({ ...args, campaignId: "campaign-2" })).toBeNull();

    const preImportSnapshot = {
      ...snapshot,
      reportingDate: "2026-06-21",
      metrics: {
        financialDaily: {
          ...snapshot.metrics.financialDaily,
          currentValueWindow: {
            ...snapshot.metrics.financialDaily.currentValueWindow,
            startDate: "1900-01-01",
            endDate: "2026-06-21",
            dataThroughDate: "2026-06-21",
          },
        },
      },
    };
    expect(resolveCompatibleTrendFinancialDaily({ ...args, snapshot: preImportSnapshot, comparisonDate: "2026-06-21" }))
      .toBe(preImportSnapshot.metrics.financialDaily);
    expect(resolveCompatibleTrendFinancialDaily({
      ...args,
      snapshot: {
        ...preImportSnapshot,
        metrics: { financialDaily: { ...preImportSnapshot.metrics.financialDaily, currentValueWindow: { ...preImportSnapshot.metrics.financialDaily.currentValueWindow, startDate: "2026-06-21" } } },
      },
      comparisonDate: "2026-06-21",
    })).toBeNull();

    const ratios = deriveTrendFinancialRatios({ spend: 2699.75, revenue: 72766.69, conversions: 251 });
    expect(ratios.roas).toBeCloseTo(72766.69 / 2699.75, 10);
    expect(ratios.roi).toBeCloseTo(((72766.69 - 2699.75) / 2699.75) * 100, 10);
    expect(ratios.cpa).toBeCloseTo(2699.75 / 251, 10);
    expect(deriveTrendFinancialRatios({ spend: 0, revenue: 72766.69, conversions: 0 }))
      .toEqual({ roas: null, roi: null, cpa: null });
  });

  it("presents exact counts and unambiguous cumulative comparisons", () => {
    expect(formatExactTrendCount(1183)).toBe("1,183");
    expect(formatExactTrendCount(1184)).toBe("1,184");
    expect(formatTrendComparison({ current: 1183, previous: 866, comparisonDate: "2026-07-23", kind: "count" }))
      .toEqual({ value: "+317 (+36.6%)", context: "vs Jul 23, 2026" });
    expect(formatTrendComparison({ current: 12.8486897718, previous: 12.7020785219, comparisonDate: "2026-07-23", kind: "rate" }))
      .toEqual({ value: "+0.15 percentage points", context: "vs Jul 23, 2026" });
    expect(formatTrendComparison({ current: 68.3854606932, previous: 68.3602771363, comparisonDate: "2026-07-23", kind: "rate" }))
      .toEqual({ value: "+0.03 percentage points", context: "vs Jul 23, 2026" });
    expect(formatTrendComparison({ current: 10, previous: 0, comparisonDate: "2026-07-23", kind: "count" }))
      .toEqual({ value: "+10", context: "vs Jul 23, 2026" });

    const page = readFileSync(join(process.cwd(), "client", "src", "pages", "trend-analysis.tsx"), "utf-8");
    expect(page).toContain("formatExactTrendCount(authoritativeHeadlineCurrent.sessions)");
    expect(page).toContain("formatExactTrendCount(authoritativeHeadlineCurrent.users)");
    expect(page).toContain('<h2 className="text-xl font-semibold text-foreground">Trend Analysis</h2>');
    expect(page).not.toContain("Connected-Source Performance Summary");
    expect(page).toContain('className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5"');
    expect(page).toContain('const schedulerFinancialCardLabels = new Set(["Revenue", "Spend", "ROAS", "ROI", "CPA"]);');
    expect(page).toContain("card.value !== null || (usesCumulativeGA4Consumer && schedulerFinancialCardLabels.has(card.label))");
    expect(page).toContain('schedulerFinancialUnavailable ? "Unavailable" : card.value');
    expect(page).toContain("formatRoasRatio(authoritativeHeadlineCurrent.roas)");
    expect(page).not.toContain("Waiting for daily scheduler");
    expect(page).toContain("Verified financial inputs are unavailable");
    expect(page).toContain("const cumulativeComparison = usesCumulativeGA4Consumer && comparisonKey && trendComparisonDate");
    expect(page).toContain('<div className={`flex items-center ${comparisonColorClass}`}>');
    expect(page).toContain("{cumulativeComparison.value}");
    expect(page).toContain('<div className="text-muted-foreground">{cumulativeComparison.context}</div>');
    expect(page).toContain("{usesCumulativeGA4Consumer && comparisonDateLabel && (");
    expect(page.match(/<div(?: className="text-muted-foreground")?>vs \{comparisonDateLabel\}<\/div>/g)).toHaveLength(2);
    const cumulativeRenderStart = page.indexOf("cumulativeComparison ? (");
    const cumulativeRenderEnd = page.indexOf(") : (", cumulativeRenderStart);
    expect(page.slice(cumulativeRenderStart, cumulativeRenderEnd)).toContain("ArrowUpRight");
    expect(page.slice(cumulativeRenderStart, cumulativeRenderEnd)).toContain("ArrowDownRight");
    expect(page).toContain('Number(card.change) > 0');
    expect(page).toContain('const invertComparisonColor = card.label === "CPA";');
    expect(page).toContain('? invertComparisonColor ? "text-red-600" : "text-green-600"');
    expect(page).toContain('Number(card.change) < 0');
    expect(page).toContain('? invertComparisonColor ? "text-green-600" : "text-red-600"');
    expect(page).not.toContain("card.invertColor ? card.change <= 0 : card.change >= 0");
    expect(page).not.toContain("const isFinancialCard");
    expect(page).toContain('hasAuthoritativeHeadlineWindow && comparisonDateLabel && typeof card.change !== "number" && !("comparisonPending" in card && card.comparisonPending)');
    expect(page.match(/comparisonPending: !trendFinancialComparisonFetched/g)).toHaveLength(5);
    expect(page).toContain("<div>Comparison unavailable</div>");
    expect(page).toContain("<div>vs {comparisonDateLabel}</div>");
    expect(page).not.toContain("Financial KPIs are campaign-to-date");
    expect(page).not.toContain("current campaign-to-date financial KPIs remain visible");
    expect(page).not.toContain("Traffic cards are cumulative from the initial import");
    expect(page).toContain("const authoritativeTrendPrevious = exactTrafficComparison || compatibleHistoricalFinancialDaily || savedNativeRevenue !== null ? {");
    expect(page).toContain("users: exactTrafficComparison?.previous.users ?? null");
  });

  it("wires the Efficiency Metrics tab to aggregate-backed derived metrics", () => {
    const page = readFileSync(join(process.cwd(), "client", "src", "pages", "trend-analysis.tsx"), "utf-8");
    const efficiencyStart = page.indexOf('<TabsContent value="efficiency"');
    const efficiencyEnd = page.indexOf('<TabsContent value="funnel"', efficiencyStart);
    const efficiency = page.slice(efficiencyStart, efficiencyEnd);

    expect(page).toContain("const efficiencyTrendData = useMemo<any>(() => {");
    expect(page).toContain("roas: toMetric(metrics.roas)");
    expect(page).toContain("roi: toMetric(metrics.roi)");
    expect(page).toContain("cpa: toMetric(metrics.cpa)");
    expect(page).toContain("engagementRate === null ? null : normalizeRateToPercent(engagementRate)");
    expect(page).toContain('const compatibleRows = (items: any[], key: string)');
    expect(page).toContain('roas: roasRows.length > 0 && roasSpend > 0');
    expect(page).toContain('cpa: cpaRows.length > 0 && sum(cpaRows, "conversions") > 0');
    expect(page).toContain('ctr: ctrRows.length > 0 && sum(ctrRows, "impressions") > 0');
    expect(page).toContain('cvr: cvrRows.length > 0');
    expect(page).toContain("hasCompleteCurrentPeriod: usesCumulativeGA4Consumer ? Boolean(authoritativeTrendCurrent) : currentPeriod.length >= perfDays");
    expect(page).toContain('hasFinancialEfficiency: !usesCumulativeGA4Consumer && (hasValue("roas") || hasValue("roi"))');
    expect(page).toContain("Daily ROAS and ROI trends are unavailable because no compatible cumulative financial series exists.");
    expect(page).toContain("if (usesCumulativeGA4Consumer && !authoritativeTrendCurrent) return null;");
    expect(page).toContain("Validate full-period efficiency trends after enough daily history exists.");
    expect(page).toContain('dataKey="cvr" stroke="#8b5cf6" strokeWidth={2} dot={usesCumulativeGA4Consumer ? { r: 2 } : false}');
    expect(page).toContain('dataKey="engagementRate" stroke="#10b981" strokeWidth={2} dot={usesCumulativeGA4Consumer ? { r: 2 } : false}');
    expect(efficiency).toContain("No connected source efficiency metrics available");
    expect(efficiency).toContain("ROAS and ROI require both spend and revenue from connected source data.");
    expect(efficiency).not.toContain("crossPlatformData");
    expect(efficiency).not.toContain("Avg ROAS");
  });

  it("wires the Conversion Funnel tab to aggregate-backed source capabilities", () => {
    const page = readFileSync(join(process.cwd(), "client", "src", "pages", "trend-analysis.tsx"), "utf-8");
    const funnelStart = page.indexOf('<TabsContent value="funnel"');
    const funnelEnd = page.indexOf('<TabsContent value="platforms"', funnelStart);
    const funnel = page.slice(funnelStart, funnelEnd);
    const funnelModelStart = page.indexOf("const conversionFunnelData = useMemo<any>(() => {");
    const funnelModel = page.slice(funnelModelStart, page.indexOf("const platformBreakdownData", funnelModelStart));

    expect(page).toContain("const conversionFunnelData = useMemo<any>(() => {");
    expect(page).toContain('source.includedMetrics.includes("sessions")');
    expect(page).toContain('const conversions = webMetricTotal("conversions");');
    expect(page).toContain('webAvailable: usesCumulativeGA4Consumer ? Boolean(authoritativeTrendCurrent) : webSources.length > 0');
    expect(funnelModel).not.toContain('const conversions = hasMetric("conversions")');
    expect(page).toContain('aggregate.sources.filter((source: any) => source?.category === "paid_media")');
    expect(page).toContain('const paidConversions = paidMetricTotal("conversions");');
    expect(page).toContain('paidCvr: clicks && clicks > 0 && paidConversions !== null ? (paidConversions / clicks) * 100 : null');
    expect(page).toContain("conversionFunnelData.current.paidConversions");
    expect(funnelModel).not.toContain('(conversions / clicks) * 100');
    expect(funnel).toContain("Web Analytics Funnel");
    expect(funnel).toContain("Paid-Media Funnel");
    expect(funnel).toContain("Paid-media funnel metrics require a connected paid-media source with impressions or clicks.");
    expect(funnel).toContain("Validate full-period funnel trends after enough daily history exists.");
    expect(funnel).not.toContain("crossPlatformData");
    expect(funnel).not.toContain("Connect an ad platform to see conversion funnel trends.");
  });

  it("wires the Platform Breakdown tab to aggregate-backed connected sources", () => {
    const page = readFileSync(join(process.cwd(), "client", "src", "pages", "trend-analysis.tsx"), "utf-8");
    const platformsStart = page.indexOf('<TabsContent value="platforms"');
    const platformsEnd = page.indexOf('<TabsContent value="market"', platformsStart);
    const platforms = page.slice(platformsStart, platformsEnd);

    expect(page).toContain("const platformBreakdownData = useMemo<any>(() => {");
    expect(page).toContain("const sources = Array.isArray(aggregate?.sources) ? aggregate.sources : [];");
    expect(platforms).toContain("platformBreakdownData.sources.map");
    expect(platforms).toContain("No connected main source provides source-level spend for this selection.");
    expect(platforms).toContain("CPA and CPC require source-level spend plus conversions or clicks from a connected main source.");
    expect(platforms).toContain("p.unavailable.join");
    expect(platforms).not.toContain("crossPlatformData");
    expect(platforms).not.toContain("Connect at least one ad platform to see breakdown analysis.");
    expect(platforms).not.toContain("li_${platformMetric}");
  });

  it("presents one comprehensive executive view without duplicate tab navigation", () => {
    const page = readFileSync(join(process.cwd(), "client", "src", "pages", "trend-analysis.tsx"), "utf-8");
    const overviewStart = page.indexOf('<TabsContent value="overview"');
    const overviewEnd = page.indexOf('<TabsContent value="efficiency"', overviewStart);
    const executiveView = page.slice(overviewStart, overviewEnd);

    expect(page).not.toContain("activeTab");
    expect(page).not.toContain("setActiveTab");
    expect(page).not.toContain("<TabsList");
    expect(page).not.toContain("<TabsTrigger");
    expect(page).toContain('const [perfPeriod, setPerfPeriod] = useState<string>("7d")');
    expect(page).toContain("<Select value={perfPeriod} onValueChange={setPerfPeriod}>");
    expect(page).toContain("const trendInsights = useMemo<any[]>(() => {");
    expect(page).toContain("const executiveTrendInsights = trendInsights");
    expect(page).toContain("overviewTrendData?.hasPrevious");
    expect(page).toContain("efficiencyTrendData?.cards?.length");
    expect(page).toContain("conversionFunnelData?.webAvailable");
    expect(page).toContain("platformBreakdownData?.sources?.length === 1");
    expect(page).not.toContain('Source: {overviewTrendData.connectedSources.join(", ")}');
    expect(executiveView).not.toContain("Connected source coverage");
    expect(executiveView).not.toContain("Available decision signals");
    expect(executiveView).not.toContain("Unavailable as a comparable daily series");
    expect(executiveView).toContain("Campaign Performance Trend");
    expect(executiveView.indexOf("Campaign Performance Trend")).toBeLessThan(executiveView.indexOf("Metric Toggle Row"));
    expect(executiveView.match(/Campaign Performance Trend/g)).toHaveLength(1);
    expect(executiveView).toContain('card.key === "roi"');
    expect(executiveView).toContain('card.key === "cpc"');
    expect(executiveView).toContain('card.key === "cpm"');
    expect(executiveView).not.toContain("formatPct(overviewTrendData.current.roi)");
    expect(executiveView).not.toContain("fmtTrendCurrency(overviewTrendData.current.cpc)");
    expect(executiveView).not.toContain("fmtTrendCurrency(overviewTrendData.current.cpm)");
    expect(executiveView).toContain("Efficiency Trends");
    expect(executiveView).toContain("Track conversion quality over time.");
    expect(executiveView).toContain('<CardTitle className="text-xl font-semibold leading-7 tracking-normal text-foreground">Conversion Quality Trend</CardTitle>');
    expect(executiveView).not.toContain("Return and cost trends are unavailable");
    expect(executiveView).not.toContain("financial KPIs above");
    expect(executiveView).toContain("<Legend />");
    expect(executiveView).toContain('<Card className="lg:col-span-2">');
    expect(executiveView).toContain('label={{ value: "ROAS Target"');
    expect(executiveView).toContain("Paid Acquisition Funnel");
    expect(executiveView).toContain("Website Engagement &amp; Conversion Summary");
    expect(executiveView).toContain("Cumulative from initial import through {cumulativeDataThroughLabel}.");
    expect(executiveView).toContain("Engaged Sessions");
    expect(executiveView).toContain("formatExactTrendCount(conversionFunnelData.current.sessions)");
    expect(executiveView).toContain("Conversions per 100 sessions");
    expect(executiveView).not.toContain("Session conversion rate");
    expect(executiveView).not.toContain("index < stages.length - 1");
    expect(executiveView).toContain("Source Contribution");
    expect(executiveView).toContain("Coverage notes");
    expect(executiveView).toContain("source.unavailable.join");
    expect(executiveView).toContain("Contribution Over Time");
    expect(executiveView).toContain("Executive Recommendations");
    expect(executiveView).toContain("executiveTrendInsights.map");
    expect(executiveView).toContain('executiveTrendInsights.length === 2 ? "lg:grid-cols-2" : "lg:grid-cols-3"');
    expect(page).not.toContain("Selected-Window Comparison");
    expect(page).toContain("Conversions Increased — Validate the Drivers");
    expect(page).toContain("Connected-Source ROAS");
    expect(page).toContain('financialDecisionContext?.version === "financial_decision_context_v1"');
    expect(page).toContain("ROAS Decision Context Not Verified");
    expect(page).toContain("withheld from executive budget guidance");
    expect(page).toContain("Connected-Source Conversion Volume");
    expect(page).toContain("conversions per 100 sessions");
    expect(executiveView).not.toContain("Prioritized actions based on");
    expect(executiveView).not.toContain("efficiencyTrendData.cards.map");
    expect(executiveView).not.toContain("Web Analytics Funnel");
    expect(executiveView).not.toContain("Platform Performance Comparison");
    expect(executiveView).not.toContain("Conversion Funnel");
    expect(page).toContain('? ["users", "sessions", "conversions"]');
    expect(executiveView).toContain("isAnimationActive={false}");
  });

  it("stores scheduler snapshots with the Trend Analysis aggregate contract", () => {
    const scheduler = readFileSync(join(process.cwd(), "server", "scheduler.ts"), "utf-8");

    expect(scheduler).toContain('import { buildTrendAnalysisAggregate }');
    expect(scheduler).toContain("const includeTrendAnalysis = options.includeTrendAnalysis !== false;");
    expect(scheduler).toContain("const trendAnalysis = includeTrendAnalysis ? buildTrendAnalysisAggregate({");
    expect(scheduler).toContain('dateRange: "90days"');
    expect(scheduler).toContain("financialDailyRows: trendFinancialDailyRows");
    expect(scheduler).toContain("storage.getGA4DailyMetrics(campaignId");
    expect(scheduler).toContain("storage.getLinkedInDailyMetrics(campaignId, startDate, endDate)");
    expect(scheduler).toContain("storage.getMetaDailyMetrics(campaignId, startDate, endDate)");
    expect(scheduler).toContain("storage.getGoogleAdsDailyMetrics(campaignId, startDate, endDate)");
    expect(scheduler).toContain("storage.getInstagramDailyMetrics(campaignId, startDate, endDate)");
    expect(scheduler).toContain('id: "instagram"');
    expect(scheduler).toContain("trendAnalysis,");
  });

  it("keeps mock GA4 Trend Analysis rows aligned with the GA4 mock source path", () => {
    const routes = readFileSync(join(process.cwd(), "server", "routes-oauth.ts"), "utf-8");
    const routeStart = routes.indexOf('app.get("/api/campaigns/:id/trend-analysis"');
    const routeEnd = routes.indexOf("// Limits + timeouts", routeStart);
    const route = routes.slice(routeStart, routeEnd);

    expect(route).toContain("isYesopMockProperty(primaryGA4PropertyId)");
    expect(route).toContain('days >= 90 ? "90days" : days >= 60 ? "60days" : days >= 14 ? "30days" : "7days"');
    expect(route).toContain("const sim = simulateGA4({");
    expect(route).toContain("const simDates = new Set(simRows.map((row: any) => String(row.date)));");
    expect(route).toContain("ga4Rows = simRows.map((row: any) => {");
    expect(route).toContain("if (row?.date && !simDates.has(String(row.date))) ga4Rows.push(row);");
  });
});

  describe("exact saved comparison inputs", () => {
    const response = {
      overviewStartDate: "2026-10-01", startDate: "2026-10-01", endDate: "2026-10-18", dataThroughDate: "2026-10-18",
      overviewTotals: { users: 30, sessions: 40, conversions: 10.5, engagedSessions: 28, conversionRate: 20 },
      usersComparisons: [{ startDate: "2026-10-01", endDate: "2026-10-16", users: 20, sessions: 25, engagedSessions: 18, sessionKeyEventRate: 0.16 }],
      data: [
        { date: "2026-10-17", users: 9, sessions: 10, engagedSessions: 7, conversions: 2.5 },
        { date: "2026-10-18", users: 0, sessions: 0, engagedSessions: 0, conversions: 0 },
      ],
    };
    it("uses exact sessions, preserves fractional conversions and recorded zeros", () => {
      const result = deriveExactCumulativeGA4Traffic(response, "2026-10-16");
      expect(result?.previous).toMatchObject({ sessions: 25, conversions: 8, engagedSessions: 18, cvr: 16 });
      expect(result?.current.cvr).toBe(20);
    });
    it("withholds sessions and rates independently when exact baseline metadata is missing", () => {
      const result = deriveExactCumulativeGA4Traffic({ ...response, usersComparisons: [] }, "2026-10-16");
      expect(result?.previous).toMatchObject({ users: null, sessions: null, conversions: 8, engagedSessions: null, engagementRate: null, cvr: null });
      expect(result?.current.sessions).toBe(40);
    });
    it("withholds conversion and CPA comparisons for a missing date, including a missing zero day", () => {
      for (const removed of response.data) {
        const result = deriveExactCumulativeGA4Traffic({ ...response, data: response.data.filter(row => row !== removed) }, "2026-10-16");
        expect(result?.previous).toMatchObject({ sessions: 25, conversions: null, cvr: 16 });
        expect(deriveTrendFinancialRatios({ spend: 100, revenue: 200, conversions: result!.previous.conversions }).cpa).toBeNull();
      }
    });
    it("rejects invalid rates and ambiguous historical metadata", () => {
      for (const value of [null, -1, 101, Infinity, "20"]) {
        expect(deriveExactCumulativeGA4Traffic({ ...response, overviewTotals: { ...response.overviewTotals, conversionRate: value } }, "2026-10-16")?.current.cvr).toBeNull();
      }
      const result = deriveExactCumulativeGA4Traffic({ ...response, usersComparisons: [...response.usersComparisons, ...response.usersComparisons] }, "2026-10-16");
      expect(result?.previous.sessions).toBeNull();
      expect(result?.previous.conversions).toBe(8);
    });
  });
