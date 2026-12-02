import { readFileSync } from "node:fs";
import ts from "typescript";
import { describe, expect, it, vi } from "vitest";
import { resolvePerformanceLiveMetricValue, buildPerformanceRecommendedActions } from "../client/src/lib/performance-recommended-actions";
import { isGA4FinancialTotalsCandidate } from "../shared/ga4-financial-source";
import { QueryClient, QueryObserver, keepPreviousData } from "@tanstack/react-query";
import { getGA4ReportingDateWindow } from "./utils/reporting-timezone";
import { getGA4PeriodTraffic } from "../shared/ga4-traffic-window";

const page = readFileSync("client/src/pages/campaign-performance.tsx", "utf8");
const compile = (code: string, values: Record<string, any>) => new Function(...Object.keys(values),
  ts.transpileModule(code, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText)(...Object.values(values));
const slice = (start: string, end: string) => page.slice(page.indexOf(start), page.indexOf(end, page.indexOf(start)));
const summary = () => ({
  startDate: "2026-10-19", endDate: "2026-11-18", dataThroughDate: "2026-11-18", overviewStartDate: "2026-09-04",
  latestStoredDailyDate: "2026-11-18",
  overviewTotals: { sessions: 4472, users: 4496, conversions: 440 },
  usersComparisons: [{ startDate: "2026-09-04", endDate: "2026-11-11", sessions: 4329, users: 4374 }],
  data: Array.from({ length: 7 }, (_, index) => ({ date: `2026-11-${12 + index}`, sessions: index === 0 ? 122 : 0, conversions: index === 0 ? 13 : 0 })),
});
const savedEndDate = (response: any, placeholder = false) => compile(
  slice("const performanceGA4FinancialEndDate =", "const { data: performanceGA4RevenueResponse") + "return performanceGA4FinancialEndDate;",
  { performanceGA4SummaryResponse: response, performanceGA4SummaryPlaceholder: placeholder });
const calendarDate = compile(slice("const getPerformanceCalendarDate =", "const resolveSpendComparisonEndDate =") + "return getPerformanceCalendarDate;", {});
const comparisonDate = compile(slice("const resolveSpendComparisonEndDate =", "const formatCompletedReportingDate =") + "return resolveSpendComparisonEndDate;", {});
const movement = (response: any, metric = "sessions", range = "7d", today = "2026-11-18", saved: Record<string, any> = {}) => compile(
  slice("const getGA4MovementComparison =", "// Calculate what's changed") + "return getGA4MovementComparison(metric);",
  { performanceGA4SummaryResponse: response, performanceGA4FinancialEndDate: savedEndDate(response), performanceComparisonDate: today, timeRange: range,
    resolveSpendComparisonEndDate: compile(slice("const resolveSpendComparisonEndDate =", "const formatCompletedReportingDate =") + "return resolveSpendComparisonEndDate;", {}), metric,
    displayedComparisonData: null, displayedComparisonDataError: false, displayedComparisonDataPlaceholder: false,
    performanceGA4SummaryError: false, performanceGA4ConnectionsError: false, performanceGA4Connections: [],
    campaign: null, campaignId: "campaign", performanceGA4PropertyId: "123", performanceReportingTimeZone: "Europe/Amsterdam",
    getGA4PeriodTraffic, ...saved });

describe("Performance Summary saved publication boundary", () => {
  it.each(["2026-11-18T22:59:59Z", "2026-11-18T23:00:00Z", "2026-11-19T06:59:59Z"])("preserves saved totals while calendar comparisons advance at campaign midnight: %s", now => {
    vi.stubEnv("GA4_INCLUDE_CURRENT_DAY", "true");
    try {
      const days = Number(page.match(/const PERFORMANCE_GA4_DAILY_DAYS = (\d+)/)![1]);
      const window = getGA4ReportingDateWindow(days, "Europe/Amsterdam", new Date(now));
      const response = { ...summary(), ...window, data: Array.from({ length: 31 }, (_, index) => ({
        date: new Date(Date.UTC(2026, 9, 19 + index)).toISOString().slice(0, 10), conversions: index === 24 ? 13 : 0,
      })) };
      expect(savedEndDate(response)).toBe("2026-11-18");
      const today = calendarDate("Europe/Amsterdam", new Date(now));
      const afterMidnight = today === "2026-11-19";
      expect(movement(response, "sessions", "7d", today)).toEqual(afterMidnight ? null : { current: 4472, previous: 4329, baselineDate: "2026-11-11" });
      expect(movement(response, "conversions", "24h", today)).toEqual({ current: 440, previous: 440, baselineDate: afterMidnight ? "2026-11-18" : "2026-11-17" });
      expect(movement(response, "conversions", "30d", today)).toEqual({ current: 440, previous: 427, baselineDate: afterMidnight ? "2026-10-19" : "2026-10-18" });
    } finally { vi.unstubAllEnvs(); }
  });

  it.each([8, 14, 20])("uses the publication available at the %s:00 slot without advancing on a delayed or failed attempt", hour => {
    const response = { ...summary(), dataThroughDate: "2026-11-19", refreshStatus: "failed", lastAttemptAt: `2026-11-19T${String(hour - 1).padStart(2, "0")}:00:00Z` };
    expect(savedEndDate(response)).toBe("2026-11-18");
    expect(savedEndDate({ ...response, latestStoredDailyDate: "2026-11-19", refreshStatus: "current" })).toBe("2026-11-19");
  });

  it("does not invent a date for absent history or a placeholder from another query", () => {
    expect(savedEndDate({ ...summary(), latestStoredDailyDate: null })).toBe("");
    expect(savedEndDate(summary(), true)).toBe("");
  });

  it("still requires the saved financial and traffic publication dates and timezones to agree", () => {
    const aligned = (date: string, zone = "Europe/Amsterdam") => compile(
      slice("const performanceDataThroughDate =", "// Helper function to safely parse numbers") + "return performanceDataThroughDate;",
      { demoMode: false, performanceSummary: { currentValueWindow: { dataThroughDate: date, reportingTimeZone: zone } },
        performanceGA4FinancialEndDate: "2026-11-18", performanceReportingTimeZone: "Europe/Amsterdam" });
    expect(aligned("2026-11-18")).toBe("2026-11-18");
    expect(aligned("2026-11-19")).toBe("");
    expect(aligned("2026-11-18", "Europe/London")).toBe("");
  });
});

describe("Recent Movement calendar dates independent of saved publication", () => {
  it.each([
    ["Europe/Amsterdam", "2026-11-18T23:00:00Z", "2026-11-19", ["2026-11-18", "2026-11-12", "2026-10-19"]],
    ["America/New_York", "2026-11-19T00:30:00Z", "2026-11-18", ["2026-11-17", "2026-11-11", "2026-10-18"]],
    ["Asia/Tokyo", "2026-11-18T15:00:00Z", "2026-11-19", ["2026-11-18", "2026-11-12", "2026-10-19"]],
    ["Europe/Amsterdam", "2028-03-31T10:00:00Z", "2028-03-31", ["2028-03-30", "2028-03-24", "2028-02-29"]],
  ])("uses %s calendar at %s", (zone, now, today, expected) => {
    expect(calendarDate(zone, new Date(now))).toBe(today);
    expect(["24h", "7d", "30d"].map(range => comparisonDate(today, range))).toEqual(expected);
  });
  it("fails closed for missing or invalid campaign timezones", () => {
    for (const zone of ["", "invalid/zone"]) expect(calendarDate(zone)).toBe("");
  });
  it.each(["sessions", "users", "conversions"])("compares the same exact saved cutoff for %s without inventing today's activity", metric => {
    const response: any = summary();
    expect(movement(response, metric, "24h", "2026-11-19")).toEqual({ current: response.overviewTotals[metric], previous: response.overviewTotals[metric], baselineDate: "2026-11-18" });
    response.providerRefreshWarning = "incomplete";
    expect(movement(response, metric, "24h", "2026-11-19")).toBeNull();
  });
  it("does not reverse a comparison when the saved publication is older than yesterday", () => {
    for (const metric of ["sessions", "users", "conversions"]) expect(movement(summary(), metric, "24h", "2026-11-20")).toBeNull();
  });
  it("uses the new exact calendar period, not an adjacent saved period", () => {
    const response = summary();
    response.usersComparisons.push({ startDate: "2026-09-04", endDate: "2026-11-12", sessions: 4472, users: 4496 });
    expect(movement(response, "sessions", "7d", "2026-11-19")?.previous).toBe(4472);
    expect(movement(response, "conversions", "7d", "2026-11-19")?.previous).toBe(440);
  });
});

describe("Performance Summary revenue loading order", () => {
  const native = { success: true, propertyId: "123", startDate: "2026-09-04", endDate: "2026-11-18", totals: { revenue: 114314.62, conversions: 440 } };
  const imported = { success: true, platformContext: "ga4", endDate: "2026-11-18", totalRevenue: 0 };
  const published = { snapshot: { campaignId: "campaign", reportingDate: "2026-11-18", metrics: { financialDaily: {
    currency: "EUR", currentValueWindow: { startDate: "2026-09-04", reportingTimeZone: "Europe/Amsterdam" },
    inputs: { revenue: { available: true, value: 114314.62 }, conversions: { available: true, value: 440 } },
  } } } };
  const setup = () => {
    const fetch = vi.fn(async (url: string) => ({ ok: true, json: async () => url.includes("/ga4-to-date?") ? native : url.includes("/revenue-to-date?") ? imported : published }));
    const options = (campaign: any): any => {
      let captured: any;
      compile(slice("const { data: performanceGA4RevenueResponse", "const { data: outcomeTotals"), {
        campaignId: "campaign", campaign, performanceGA4PropertyId: "123", performanceGA4FinancialEndDate: "2026-11-18", demoMode: false,
        performanceGA4SummaryResponse: { reportingTimeZone: "Europe/Amsterdam" }, keepPreviousData, fetch, PERFORMANCE_SUMMARY_REFRESH_MS: 30000,
        useQuery: (value: any) => { captured = value; return {}; },
      });
      return captured;
    };
    return { fetch, options };
  };
  it.each([undefined, { id: "campaign" }, { id: "campaign", currency: "" }, { id: "other", currency: "EUR" }])("waits for the current campaign currency before requesting revenue: %j", async campaign => {
    const { fetch, options } = setup();
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
    const observer = new QueryObserver(client, options(campaign));
    const stop = observer.subscribe(() => {});
    try {
      await Promise.resolve();
      expect(fetch).not.toHaveBeenCalled();
      observer.setOptions(options({ id: "campaign", currency: "EUR" }));
      await vi.waitFor(() => expect(observer.getCurrentResult().status).toBe("success"));
      expect(observer.getCurrentResult().data).toEqual({ native, imported, snapshot: published.snapshot });
      expect(fetch).toHaveBeenCalledTimes(3);
      expect(fetch.mock.calls.filter(([url]) => url.includes("/ga4-to-date?"))[0][0]).toContain("readOnly=1");
    } finally { stop(); client.clear(); }
  });
  it("still rejects a genuine currency mismatch and revalidates when currency changes", async () => {
    const { fetch, options } = setup();
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
    const observer = new QueryObserver(client, options({ id: "campaign", currency: "USD" }));
    const stop = observer.subscribe(() => {});
    try {
      await vi.waitFor(() => expect(observer.getCurrentResult().status).toBe("error"));
      expect(observer.getCurrentResult().error?.message).toBe("Revenue is awaiting a successful aligned refresh");
      observer.setOptions(options({ id: "campaign", currency: "EUR" }));
      await vi.waitFor(() => expect(observer.getCurrentResult().status).toBe("success"));
      expect(observer.getCurrentResult().data).toEqual({ native, imported, snapshot: published.snapshot });
      expect(fetch).toHaveBeenCalledTimes(6);
    } finally { stop(); client.clear(); }
  });
});

describe("Performance Summary saved traffic comparisons", () => {
  it("uses the exact cumulative GA4 Sessions period instead of subtracting daily Sessions", () => {
    expect(movement(summary())).toEqual({ current: 4472, previous: 4329, baselineDate: "2026-11-11" });
    expect(movement(summary(), "users")?.previous).toBe(4374);
    expect((4472 - movement(summary())!.previous) / 4329 * 100).toBeCloseTo(3.3033, 4);
  });
  it.each(["absent", "other start", "other end", "null", "negative", "fraction", "duplicate"])("withholds an unverified %s native period", condition => {
    const data: any = summary();
    if (condition === "absent") data.usersComparisons = [];
    if (condition === "other start") data.usersComparisons[0].startDate = "2026-09-05";
    if (condition === "other end") data.usersComparisons[0].endDate = "2026-11-10";
    if (condition === "null") data.usersComparisons[0].sessions = null;
    if (condition === "negative") data.usersComparisons[0].sessions = -1;
    if (condition === "fraction") data.usersComparisons[0].sessions = 1.5;
    if (condition === "duplicate") data.usersComparisons.push({ ...data.usersComparisons[0] });
    expect(movement(data)).toBeNull();
  });
  it("preserves exact zero baselines and does not require daily addition for native Sessions", () => {
    const data = summary(); data.usersComparisons[0].sessions = 0; data.data = [];
    expect(movement(data)?.previous).toBe(0);
    expect(movement(summary(), "sessions", "24h")).toBeNull();
  });
  it("requires every calendar day for additive Conversions, including recorded zero days", () => {
    expect(movement(summary(), "conversions")).toEqual({ current: 440, previous: 427, baselineDate: "2026-11-11" });
    expect(movement(summary(), "conversions", "24h")?.previous).toBe(440);
    for (const index of [0, 3, 6]) {
      const data = summary(); data.data.splice(index, 1);
      expect(movement(data, "conversions")).toBeNull();
    }
  });
  it.each([null, undefined, NaN, Infinity, -1])("rejects invalid daily or current values: %s", value => {
    const data: any = summary(); data.data[0].conversions = value;
    expect(movement(data, "conversions")).toBeNull();
    data.overviewTotals.conversions = value;
    expect(movement(data, "conversions")).toBeNull();
  });
  it("rejects duplicate rows and provider warnings", () => {
    const data: any = summary(); data.data.push({ ...data.data[0] });
    expect(movement(data, "conversions")).toBeNull();
    data.providerRefreshWarning = "incomplete";
    expect(movement(data)).toBeNull();
  });
});

describe("Recent Movement exact saved Sessions fallback", () => {
  const setup = () => {
    const snapshot = (endDate: string, sessions: number) => ({
      campaignId: "campaign", snapshotType: "platform_sync", notes: "ga4_refresh_work_v1:11111111-1111-4111-8111-111111111111",
      metrics: { ga4: { sessions: 116 }, performanceSummary: { totals: { sessions: { value: 116 } } }, performanceSummaryVerification: {
        version: 1, campaignId: "campaign", propertyId: "123", currency: "EUR", campaignFilter: '["coffee_bags","served_here"]',
        usersDefinition: "ga4_totalUsers_distinct_v1",
        nativeFinancialWindow: { startDate: "2026-09-04", endDate, dataThroughDate: endDate, reportingTimeZone: "Europe/Amsterdam" },
        distinctUsers: { version: 1, metric: "totalUsers", propertyId: "123", startDate: "2026-09-04", endDate,
          sessionTotalsVersion: 1, sessions, total: 11, engagedSessions: 96, engagementRate: 0.72 },
      } },
    });
    return { campaign: { id: "campaign", currency: "EUR", ga4CampaignFilter: '["coffee_bags","served_here"]' },
      performanceGA4Connections: [{ propertyId: "123" }],
      displayedComparisonData: { current: snapshot("2026-11-18", 4472), previous: snapshot("2026-11-17", 4472) },
    };
  };
  const compare = (saved = setup(), response: any = summary()) => movement(response, "sessions", "24h", "2026-11-18", saved);
  it("uses native full-period Sessions, never rolling snapshot totals, with no change to current values", () => {
    const saved = setup(), response = summary(), before = structuredClone({ saved, response });
    expect(compare(saved, response)).toEqual({ current: 4472, previous: 4472, baselineDate: "2026-11-17" });
    expect({ saved, response }).toEqual(before);
  });
  it("preserves zero baselines, native comparison priority, and unrelated metrics", () => {
    const saved = setup(); saved.displayedComparisonData.previous.metrics.performanceSummaryVerification.distinctUsers.sessions = 0;
    expect(compare(saved)?.previous).toBe(0);
    expect(movement(summary(), "sessions", "7d", "2026-11-18", saved)?.previous).toBe(4329);
    expect(movement(summary(), "users", "24h", "2026-11-18", saved)).toBeNull();
    expect(movement(summary(), "conversions", "24h", "2026-11-18", saved)?.previous).toBe(440);
  });
  it.each([null, "4472", -1, 1.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1])("rejects invalid prior Sessions %s", value => {
    const saved: any = setup(); saved.displayedComparisonData.previous.metrics.performanceSummaryVerification.distinctUsers.sessions = value;
    expect(compare(saved)).toBeNull();
  });
  it.each([
    ["snapshot campaign", "campaignId", "other"], ["snapshot type", "snapshotType", "daily"], ["unproven publication", "notes", ""],
    ["proof version", "metrics.performanceSummaryVerification.version", 0],
    ["proof campaign", "metrics.performanceSummaryVerification.campaignId", "other"],
    ["property", "metrics.performanceSummaryVerification.propertyId", "456"],
    ["currency", "metrics.performanceSummaryVerification.currency", "USD"],
    ["scope", "metrics.performanceSummaryVerification.campaignFilter", '["other"]'],
    ["definition", "metrics.performanceSummaryVerification.usersDefinition", "summed"],
    ["start", "metrics.performanceSummaryVerification.nativeFinancialWindow.startDate", "2026-10-01"],
    ["older cutoff", "metrics.performanceSummaryVerification.nativeFinancialWindow.endDate", "2026-11-16"],
    ["data cutoff", "metrics.performanceSummaryVerification.nativeFinancialWindow.dataThroughDate", "2026-11-16"],
    ["timezone", "metrics.performanceSummaryVerification.nativeFinancialWindow.reportingTimeZone", "Europe/London"],
    ["native start", "metrics.performanceSummaryVerification.distinctUsers.startDate", "2026-10-01"],
    ["native end", "metrics.performanceSummaryVerification.distinctUsers.endDate", "2026-11-16"],
    ["native property", "metrics.performanceSummaryVerification.distinctUsers.propertyId", "456"],
    ["native version", "metrics.performanceSummaryVerification.distinctUsers.sessionTotalsVersion", 0],
    ["missing proof", "metrics.performanceSummaryVerification", null],
  ])("rejects a mismatched or unavailable %s", (_label, path, value) => {
    const saved: any = setup(), keys = String(path).split(".");
    let node = saved.displayedComparisonData.previous;
    for (const key of keys.slice(0, -1)) node = node[key];
    node[keys.at(-1)!] = value;
    expect(compare(saved)).toBeNull();
  });
  it.each(["displayedComparisonDataError", "displayedComparisonDataPlaceholder", "performanceGA4SummaryError", "performanceGA4ConnectionsError"])("withholds a cached comparison on %s and recovers", flag => {
    const saved = setup(); expect(compare({ ...saved, [flag]: true })).toBeNull(); expect(compare(saved)?.previous).toBe(4472);
  });
  it("rejects absent, stale or foreign current snapshots and ambiguous connections", () => {
    for (const side of ["current", "previous"] as const) {
      const saved: any = setup(); saved.displayedComparisonData[side] = null; expect(compare(saved)).toBeNull();
    }
    const saved = setup(); saved.displayedComparisonData.current.metrics.performanceSummaryVerification.distinctUsers.sessions = 4473;
    expect(compare(saved)).toBeNull();
    expect(compare({ ...setup(), performanceGA4Connections: [{ propertyId: "123" }, { propertyId: "456" }] })).toBeNull();
    expect(compare({ ...setup(), campaign: { ...setup().campaign, id: "other" } })).toBeNull();
  });
  it("does not hide duplicate or invalid exact native comparison windows with the fallback", () => {
    const response: any = summary(); response.usersComparisons = [{ startDate: "2026-09-04", endDate: "2026-11-17", sessions: null }];
    expect(compare(setup(), response)).toBeNull();
    response.usersComparisons[0].sessions = 4472; response.usersComparisons.push({ ...response.usersComparisons[0] });
    expect(compare(setup(), response)).toBeNull();
  });
});

describe("Performance Summary native session conversion-rate scoring", () => {
  const scoring = (conversionRate: any) => compile(
    slice("const parseScoringNumber", "const kpiListState") + slice("const liveScoringTrafficTotals", "const scoringSessions") + "return { totals: scoringTrafficTotals, availability: scoringTrafficMetricAvailability };",
    { demoMode: false, performanceGA4SummaryResponse: { overviewTotals: { sessions: 4472, users: 4496, conversions: 440, pageviews: 7936, engagedSessions: 3246, conversionRate } } });
  it.each([9.593023255813954, 0, 100])("propagates native rate %s to health, priority and actions", rate => {
    const actual = scoring(rate);
    expect(actual.availability.conversion_rate).toBe(true);
    expect(resolvePerformanceLiveMetricValue({ item: { metric: "Conversion Rate" }, trafficTotals: actual.totals, financialRevenue: 0, financialSpend: 0, financialConversions: 440 })).toBe(Number(rate.toFixed(2)));
    const actions = buildPerformanceRecommendedActions({ kpis: [{ id: "rate", metric: "Conversion Rate", name: "Conversion Rate", targetValue: 12, priority: "high" }], benchmarks: [], kpiListState: "ready", benchmarkListState: "ready", trafficState: "ready", revenueState: "ready", spendState: "ready", financialConversionsState: "ready", trafficTotals: actual.totals, trafficMetricAvailability: actual.availability, financialRevenue: 0, financialSpend: 0, financialConversions: 440 });
    if (rate === 9.593023255813954) expect(JSON.stringify(actions)).toContain("9.59");
  });
  it.each([null, undefined, "9.6", NaN, Infinity, -1, 101])("does not invent a rate from counts when native rate is %s", rate => {
    const actual = scoring(rate);
    expect(actual.availability.conversion_rate).toBe(false);
    expect(resolvePerformanceLiveMetricValue({ item: { metric: "Conversion Rate" }, trafficTotals: actual.totals, financialRevenue: 0, financialSpend: 0, financialConversions: 440 })).toBeNull();
  });
});

const routes = ts.createSourceFile("routes-oauth.ts", readFileSync("server/routes-oauth.ts", "utf8"), ts.ScriptTarget.Latest, true);
let handler: ts.Node | undefined;
function visit(node: ts.Node) {
  if (ts.isCallExpression(node) && node.expression.getText(routes) === "app.get" && node.arguments[0]?.getText(routes) === '"/api/campaigns/:id/ga4-to-date"') handler = node.arguments.at(-1);
  ts.forEachChild(node, visit);
}
visit(routes);
const runRevenue = async (options: { endDate?: string; readOnly?: string; saved?: any; denied?: boolean; filter?: string; financialHistory?: string; history?: any } = {}) => {
  const connection = { campaignId: "campaign", propertyId: "123", method: "access_token", isActive: true, importStartDate: "2026-09-04", accessToken: "offline-only" };
  const totals = { sessions: 4472, users: 4496, conversions: 440, revenue: 114314.62 };
  const saved = options.saved === undefined ? { campaignId: "campaign", propertyId: "123", windowStart: "2026-09-04", windowEnd: "2026-11-18", campaignBreakdown: { totals, meta: { currencyCode: "EUR", revenueMetric: "totalRevenue" } } } : options.saved;
  const storage = { getGA4Connections: vi.fn(async () => [connection]), getGA4Connection: vi.fn(async () => connection), getGA4OverviewSnapshot: vi.fn(async () => saved), updateGA4ConnectionTokens: vi.fn(), getGA4HistoricalFinancialTotals: vi.fn(async () => options.history ?? null) };
  const ga4Service = { getTotalsWithRevenue: vi.fn(async () => ({ totals, currencyCode: "EUR" })), refreshAccessToken: vi.fn() };
  const response: any = { statusCode: 200, setHeader: vi.fn(), status(code: number) { this.statusCode = code; return this; }, json(body: any) { this.body = body; return this; } };
  const execute = compile(`return (${handler!.getText(routes)});`, { storage, ga4Service, ensureCampaignAccess: async () => options.denied ? null : ({ currency: "EUR", ga4CampaignFilter: options.filter ?? '["promo"]', reportingTimeZone: "Europe/Amsterdam" }), parseGA4CampaignFilter: JSON.parse, isNoRevenueFilter: () => false, getReportingDateWindow: () => ({ dataThroughDate: "2026-11-18" }), normalizePropertyIdForMock: (x: string) => x.replace(/^properties\//, ""), isYesopMockProperty: () => false, isSupportedGA4ConnectionMethod: () => true, resolveGA4ImportToDateWindow: (startDate: string) => ({ startDate }), isGA4FinancialTotalsCandidate, assertGA4InsightsFinancialCurrencyScope: () => {} });
  await execute({ params: { id: "campaign" }, query: { propertyId: "123", readOnly: options.readOnly ?? "1", endDate: options.endDate ?? "2026-11-18", financialHistory: options.financialHistory, includeImportedRevenue: options.includeImportedRevenue } }, response);
  return { response, storage, ga4Service };
};
describe("Performance Summary saved-only GA4 reads", () => {
  it("returns opt-in imported history separately without changing the native revenue field", async () => {
    const history = { revenue: 112.7, conversions: 2, importedRevenue: 0, historyBasis: { endDate: "2026-11-18", revenue: 211.25, importedRevenue: 200, revenueSourceIds: ["hubspot"] } };
    const result = await runRevenue({ endDate: "2026-11-11", financialHistory: "1", includeImportedRevenue: "1", history });
    expect(result.response.body).toMatchObject({ totals: { revenue: 112.7, conversions: 2 }, importedRevenue: 0, historyBasis: history.historyBasis, validationReadOnly: true });
    expect(result.storage.getGA4HistoricalFinancialTotals).toHaveBeenCalledWith("campaign", "123", "2026-09-04", "2026-11-11", expect.any(Object), true);
    expect(result.ga4Service.getTotalsWithRevenue).not.toHaveBeenCalled();
    expect(result.storage.updateGA4ConnectionTokens).not.toHaveBeenCalled();
  });
  it("recovers only an explicitly requested historical financial read, without provider calls or writes", async () => {
    const history = { revenue: 40.5, conversions: 1, historyBasis: { endDate: "2026-11-18", revenue: 40.5 } };
    const result = await runRevenue({ endDate: "2026-11-11", financialHistory: "1", history });
    expect(result.response.statusCode).toBe(200);
    expect(result.response.body).toMatchObject({ startDate: "2026-09-04", endDate: "2026-11-11", totals: { revenue: 40.5, conversions: 1 }, historyBasis: history.historyBasis, validationReadOnly: true });
    expect(result.storage.getGA4HistoricalFinancialTotals).toHaveBeenCalledWith("campaign", "123", "2026-09-04", "2026-11-11", expect.objectContaining({ currency: "EUR" }), false);
    expect(result.ga4Service.getTotalsWithRevenue).not.toHaveBeenCalled();
    expect(result.storage.updateGA4ConnectionTokens).not.toHaveBeenCalled();
    for (const options of [{}, { endDate: "2026-11-11" }, { denied: true, financialHistory: "1" }, { financialHistory: "1" }]) {
      const untouched = await runRevenue({ ...options, history });
      expect(untouched.storage.getGA4HistoricalFinancialTotals).not.toHaveBeenCalled();
    }
    expect((await runRevenue({ endDate: "2026-11-11", financialHistory: "1" })).response.statusCode).toBe(503);
  });
  it("does not mount the auto-refreshing GA4 metrics query", () => {
    expect(page).not.toContain("/ga4-metrics`");
    expect(page).toContain("{ metrics: performanceGA4SummaryResponse.overviewTotals }");
  });
  it.each(["2026-11-18", "2026-11-17", "2026-11-11", "2026-10-18"])("never contacts GA4 or resolves credentials for a read-only period ending %s", async endDate => {
    const { response, storage, ga4Service } = await runRevenue({ endDate });
    expect(response.statusCode).toBe(endDate === "2026-11-18" ? 200 : 503);
    if (endDate === "2026-11-18") expect(response.body.totals.revenue).toBe(114314.62);
    expect(storage.getGA4Connections).toHaveBeenCalledWith("campaign", { migrateLegacyTokens: false, resolveRuntimeCredentials: false });
    expect(storage.getGA4Connection).not.toHaveBeenCalled();
    expect(storage.updateGA4ConnectionTokens).not.toHaveBeenCalled();
    expect(ga4Service.getTotalsWithRevenue).not.toHaveBeenCalled();
    expect(ga4Service.refreshAccessToken).not.toHaveBeenCalled();
  });
  it("preserves the non-read-only historical provider path", async () => {
    const { response, ga4Service } = await runRevenue({ endDate: "2026-11-11", readOnly: "0" });
    expect(response.statusCode).toBe(200);
    expect(ga4Service.getTotalsWithRevenue).toHaveBeenCalledOnce();
  });
  it.each(["campaign", "property", "start", "end", "currency", "invalid totals"])("rejects a mismatched saved %s without provider fallback", async condition => {
    const saved: any = { campaignId: "campaign", propertyId: "123", windowStart: "2026-09-04", windowEnd: "2026-11-18", campaignBreakdown: { totals: { sessions: 4472, users: 4496, conversions: 440, revenue: 114314.62 }, meta: { currencyCode: "EUR" } } };
    if (condition === "campaign") saved.campaignId = "other";
    if (condition === "property") saved.propertyId = "456";
    if (condition === "start") saved.windowStart = "2026-09-05";
    if (condition === "end") saved.windowEnd = "2026-11-17";
    if (condition === "currency") saved.campaignBreakdown.meta.currencyCode = "USD";
    if (condition === "invalid totals") saved.campaignBreakdown.totals.revenue = null;
    const result = await runRevenue({ saved });
    expect(result.response.statusCode).toBe(503);
    expect(result.ga4Service.getTotalsWithRevenue).not.toHaveBeenCalled();
  });
  it("fails closed for absent saved data, unfiltered campaigns and denied access", async () => {
    for (const filter of ['["promo"]', '[]']) {
      const result = await runRevenue({ saved: null, filter });
      expect(result.response.statusCode).toBe(503);
      expect(result.ga4Service.getTotalsWithRevenue).not.toHaveBeenCalled();
    }
    const denied = await runRevenue({ denied: true });
    expect(denied.storage.getGA4Connections).not.toHaveBeenCalled();
    expect(denied.ga4Service.getTotalsWithRevenue).not.toHaveBeenCalled();
  });
});
