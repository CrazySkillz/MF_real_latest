import { formatConversionCredit } from "@shared/metric-math";
const ISO_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const hasNonNegativeMetric = (value: any) => value !== null && typeof value !== "undefined" && value !== ""
  && Number.isFinite(Number(value)) && Number(value) >= 0;

export const isValidTrendDate = (value: unknown): value is string => {
  if (typeof value !== "string" || !ISO_DATE_PATTERN.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
};

export const validateTrendAggregateResponse = (data: any, campaignId: string, dateRange: string) => {
  const aggregate = data?.trendAnalysis;
  if (data?.success !== true || aggregate?.campaignId !== campaignId || aggregate?.dateRange !== dateRange
    || aggregate?.version !== "trend_analysis_aggregate_v1" || !isValidTrendDate(aggregate.startDate)
    || !isValidTrendDate(aggregate.endDate) || aggregate.startDate > aggregate.endDate
    || !Array.isArray(aggregate.dailyTotals) || !Array.isArray(aggregate.sources)
    || aggregate.sources.some((source: any) => !source || typeof source.id !== "string" || !Array.isArray(source.includedMetrics))
    || aggregate.dailyTotals.some((row: any) => !isValidTrendDate(row?.date) || !row.metrics || typeof row.metrics !== "object" || Array.isArray(row.metrics)
      || row.date < aggregate.startDate || row.date > aggregate.endDate
      || Object.values(row.metrics).some(value => value != null && (typeof value !== "number" || !Number.isFinite(value))))
    || new Set(aggregate.dailyTotals.map((row: any) => row.date)).size !== aggregate.dailyTotals.length) {
    throw new Error("Trend history could not be verified. Please retry.");
  }
  return data;
};

export const resolveSavedTrendNativeRevenue = (response: any, args: {
  campaignId: string; propertyId: string; comparisonDate: string; currency: string; outcomeTotals: any;
}): number | null => {
  const { campaignId, propertyId, comparisonDate, currency, outcomeTotals } = args;
  const summary = outcomeTotals?.performanceSummary, window = summary?.currentValueWindow;
  const inputs = outcomeTotals?.financialInputs?.revenue;
  const native = Array.isArray(inputs) ? inputs.find((input: any) => input.id === "ga4_native_revenue") : null;
  const imported = Array.isArray(inputs) ? inputs.filter((input: any) => input.id !== "ga4_native_revenue") : [];
  const importedCurrent = imported.reduce((sum: number, input: any) => sum + input.value, 0);
  if (!Array.isArray(inputs) || new Set(inputs.map((input: any) => input.id)).size !== inputs.length
    || imported.some((input: any) => !input.id || input.campaignId !== campaignId || input.currency !== currency
      || input.currencyVerified !== true || input.scopeMode !== "source_to_date" || input.startDate !== "1900-01-01"
      || input.endDate !== window?.dataThroughDate || typeof input.value !== "number" || !Number.isFinite(input.value))
    || (imported.length > 0 && (typeof response?.importedRevenue !== "number" || !Number.isFinite(response.importedRevenue)
      || typeof response.historyBasis?.importedRevenue !== "number" || !Number.isFinite(response.historyBasis.importedRevenue)
      || Math.abs(response.historyBasis.importedRevenue - importedCurrent) >= 0.005
      || JSON.stringify(response.historyBasis?.revenueSourceIds) !== JSON.stringify(imported.map((input: any) => input.id).sort())))
    || (!imported.length && response?.importedRevenue !== undefined && response.importedRevenue !== 0)) return null;
  const mainSources = summary?.sources?.filter((source: any) => source?.connected === true && source.category !== "financial");
  if (summary?.campaignId !== campaignId || mainSources?.length !== 1 || mainSources[0]?.id !== "ga4"
    || native?.id !== "ga4_native_revenue" || native.campaignId !== campaignId || native.currency !== currency
    || native.currencyVerified !== true || native.scopeMode !== "campaign_to_date"
    || native.startDate !== window?.startDate || native.endDate !== window?.dataThroughDate
    || summary?.totals?.revenue?.available !== true
    || response?.success !== true || response.validationReadOnly !== true || response.propertyId !== propertyId
    || response.currencyCode !== currency || response.revenueMetric !== "totalRevenue"
    || !isValidTrendDate(comparisonDate) || response.endDate !== comparisonDate
    || response.startDate !== native.startDate || comparisonDate < native.startDate || comparisonDate >= native.endDate
    || response.historyBasis?.endDate !== native.endDate
    || [native.value, response.totals?.revenue, response.historyBasis?.revenue].some(value => typeof value !== "number" || !Number.isFinite(value))
    || Math.abs(response.historyBasis.revenue - native.value) >= 0.005
    || Math.abs(Number(summary.totals.revenue.value) - native.value - importedCurrent) >= 0.005) return null;
  return response.totals.revenue + (response.importedRevenue ?? 0);
};

export type TrendConsumerMode = "pending" | "unavailable" | "cumulative_ga4" | "aggregate";

export type TrendAnomaly = {
  date: string;
  label: string;
  metric: string;
  value: number;
  expected: number;
  severity: "warning" | "critical";
};

export const detectTrendAnomalies = (series: any[], metrics: string[]): TrendAnomaly[] => {
  const anomalies: TrendAnomaly[] = [];
  metrics.forEach((metric) => {
    const values: Array<number | null> = series.map((row) => {
      const rawValue = row?.[metric];
      if (rawValue === null || typeof rawValue === "undefined" || rawValue === "") return null;
      const value = Number(rawValue);
      return Number.isFinite(value) ? value : null;
    });
    if (values.length < 8) return;
    const firstActivityIndex = values.findIndex((value) => value !== null && value !== 0);
    if (firstActivityIndex < 0) return;
    for (let i = Math.max(7, firstActivityIndex + 7); i < values.length; i++) {
      const window = values.slice(i - 7, i);
      const value = values[i];
      if (value === null || window.some((candidate) => candidate === null)) continue;
      const comparableWindow = window as number[];
      const mean = comparableWindow.reduce((sum, candidate) => sum + candidate, 0) / comparableWindow.length;
      const variance = comparableWindow.reduce((sum, candidate) => sum + (candidate - mean) ** 2, 0) / comparableWindow.length;
      const stddev = Math.sqrt(variance);
      if (stddev <= 0) continue;
      const deviations = Math.abs(value - mean) / stddev;
      if (deviations > 2) {
        anomalies.push({
          date: series[i].date,
          label: series[i].label,
          metric,
          value,
          expected: mean,
          severity: deviations > 3 ? "critical" : "warning",
        });
      }
    }
  });
  return anomalies;
};

export const resolveTrendConsumerMode = (args: {
  outcomeTotalsFetched: boolean;
  performanceSummary: any;
  campaignId: string;
}): TrendConsumerMode => {
  const { outcomeTotalsFetched, performanceSummary, campaignId } = args;
  if (!outcomeTotalsFetched) return "pending";
  if (performanceSummary?.campaignId !== campaignId
    || performanceSummary?.version !== "performance_summary_aggregate_v3"
    || !Array.isArray(performanceSummary?.sources)) return "unavailable";
  const mainSources = performanceSummary.sources
    .filter((source: any) => source?.connected === true && source?.category !== "financial");
  return mainSources.length === 1 && mainSources[0]?.id === "ga4" ? "cumulative_ga4" : "aggregate";
};

export const resolveTrendComparisonDate = (dataThroughDate: string, comparisonDays: number) => {
  if (!ISO_DATE_PATTERN.test(dataThroughDate) || ![7, 14, 30, 90].includes(comparisonDays)) return "";
  const date = new Date(`${dataThroughDate}T00:00:00.000Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== dataThroughDate) return "";
  date.setUTCDate(date.getUTCDate() - comparisonDays);
  return date.toISOString().slice(0, 10);
};

export const formatExactTrendCount = (value: number) => formatConversionCredit(Number(value));

export const formatTrendComparison = (args: {
  current: number;
  previous: number;
  comparisonDate: string;
  kind: "count" | "rate" | "currency" | "ratio";
  currency?: string;
}) => {
  const { current, previous, comparisonDate, kind } = args;
  if (!isValidTrendDate(comparisonDate) || !Number.isFinite(current)
    || !Number.isFinite(previous) || previous < 0) return null;
  const dateLabel = new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(`${comparisonDate}T00:00:00.000Z`));
  const delta = current - previous;
  const sign = delta > 0 ? "+" : "";
  const context = `vs ${dateLabel}`;
  if (kind === "rate") return { value: `${sign}${delta.toFixed(2)} percentage points`, context };
  const deltaLabel = kind === "currency"
    ? new Intl.NumberFormat("en-US", { style: "currency", currency: args.currency || "USD" }).format(delta)
    : kind === "ratio" ? `${delta.toFixed(2)}x` : formatExactTrendCount(delta);
  if (previous === 0) return { value: `${sign}${deltaLabel}`, context };
  const change = ((current - previous) / previous) * 100;
  return {
    value: `${sign}${deltaLabel} (${change >= 0 ? "+" : ""}${change.toFixed(1)}%)`,
    context,
  };
};

export const filterTrendRowsToCalendarWindow = (rows: any[], dataThroughDate: string, days: number, minimumDate = "") => {
  if (!isValidTrendDate(dataThroughDate) || !Number.isInteger(days) || days < 1
    || (minimumDate && !isValidTrendDate(minimumDate))) return [];
  const start = new Date(`${dataThroughDate}T00:00:00.000Z`);
  start.setUTCDate(start.getUTCDate() - (days - 1));
  const requestedStartDate = start.toISOString().slice(0, 10);
  if (minimumDate && minimumDate > requestedStartDate) return [];
  const startDate = requestedStartDate;
  return (Array.isArray(rows) ? rows : []).filter((row) => {
    const date = String(row?.date || "").slice(0, 10);
    return isValidTrendDate(date) && date >= startDate && date <= dataThroughDate;
  });
};

export const expandTrendRowsToCalendarWindow = (rows: any[], dataThroughDate: string, days: number, minimumDate = "") => {
  if (!isValidTrendDate(dataThroughDate) || !Number.isInteger(days) || days < 1
    || (minimumDate && !isValidTrendDate(minimumDate))) return [];
  const filteredRows = filterTrendRowsToCalendarWindow(rows, dataThroughDate, days, minimumDate);
  const end = new Date(`${dataThroughDate}T00:00:00.000Z`);
  const start = new Date(end);
  start.setUTCDate(start.getUTCDate() - (days - 1));
  if (minimumDate && minimumDate > start.toISOString().slice(0, 10)) start.setTime(new Date(`${minimumDate}T00:00:00.000Z`).getTime());
  const rowsByDate = new Map(filteredRows.map((row) => [String(row.date).slice(0, 10), row]));
  const result: any[] = [];
  for (const date = new Date(start); date <= end; date.setUTCDate(date.getUTCDate() + 1)) {
    const key = date.toISOString().slice(0, 10);
    result.push(rowsByDate.get(key) || { date: key });
  }
  return result;
};

export const resolveVerifiedTrendGA4DailyRows = (args: {
  dailyResponse: any;
  propertyId: string;
  selectedStartDate: string;
}): any[] | null => {
  const { dailyResponse, propertyId, selectedStartDate } = args;
  const dataThroughDate = String(dailyResponse?.dataThroughDate || "");
  const overviewStartDate = String(dailyResponse?.overviewStartDate || "");
  const responseStartDate = String(dailyResponse?.startDate || "");
  const providerRefreshOutcome = String(dailyResponse?.providerRefreshOutcome || "");
  const schedulerBacked = providerRefreshOutcome === "read_only"
    && dailyResponse?.schedulerCoverageComplete === true
    && Boolean(String(dailyResponse?.lastCompletedRefreshAt || "").trim());
  const simulated = providerRefreshOutcome === "simulated";
  if (dailyResponse?.success !== true || dailyResponse?.validationReadOnly !== true
    || dailyResponse?.providerRefreshAttempted !== false || (!schedulerBacked && !simulated)
    || !Array.isArray(dailyResponse?.data) || !ISO_DATE_PATTERN.test(selectedStartDate)
    || !ISO_DATE_PATTERN.test(dataThroughDate) || !ISO_DATE_PATTERN.test(overviewStartDate)
    || !ISO_DATE_PATTERN.test(responseStartDate) || selectedStartDate > dataThroughDate
    || responseStartDate > dataThroughDate || overviewStartDate > dataThroughDate
    || String(dailyResponse?.endDate || "") !== dataThroughDate
    || !String(dailyResponse?.reportingTimeZone || "").trim()
    || String(dailyResponse?.propertyId || "").replace(/^properties\//i, "") !== String(propertyId || "").replace(/^properties\//i, "")
  ) return null;
  const effectiveStartDate = selectedStartDate > overviewStartDate ? selectedStartDate : overviewStartDate;
  if (responseStartDate > effectiveStartDate) return null;
  const rowsByDate = new Map<string, any>();
  const seenDates = new Set<string>();
  for (const row of dailyResponse.data) {
    const date = String(row?.date || "").slice(0, 10);
    if (!ISO_DATE_PATTERN.test(date) || date < responseStartDate || date > dataThroughDate || seenDates.has(date)
      || !["users", "sessions", "conversions"].every((metric) => hasNonNegativeMetric(row?.[metric]))) return null;
    seenDates.add(date);
    if (date >= effectiveStartDate) rowsByDate.set(date, { ...row, date });
  }
  for (const date = new Date(`${effectiveStartDate}T00:00:00.000Z`); date.toISOString().slice(0, 10) <= dataThroughDate; date.setUTCDate(date.getUTCDate() + 1)) {
    if (!rowsByDate.has(date.toISOString().slice(0, 10))) return null;
  }
  return Array.from(rowsByDate.values()).sort((a, b) => String(a.date).localeCompare(String(b.date)));
};

export const deriveExactCumulativeGA4Traffic = (response: any, comparisonDate: string) => {
  const dataThroughDate = String(response?.dataThroughDate || "");
  const overviewStartDate = String(response?.overviewStartDate || "");
  const responseStartDate = String(response?.startDate || "");
  const responseEndDate = String(response?.endDate || "");
  if (!ISO_DATE_PATTERN.test(comparisonDate) || !ISO_DATE_PATTERN.test(dataThroughDate)
    || !ISO_DATE_PATTERN.test(overviewStartDate) || !ISO_DATE_PATTERN.test(responseStartDate)
    || !ISO_DATE_PATTERN.test(responseEndDate) || comparisonDate < overviewStartDate
    || comparisonDate >= dataThroughDate || responseEndDate < dataThroughDate
    || response?.providerRefreshWarning) return null;

  const firstRecentDate = new Date(`${comparisonDate}T00:00:00.000Z`);
  firstRecentDate.setUTCDate(firstRecentDate.getUTCDate() + 1);
  if (responseStartDate > firstRecentDate.toISOString().slice(0, 10)) return null;

  const currentRaw = response?.overviewTotals || {};
  if ([currentRaw.sessions, currentRaw.conversions, currentRaw.engagedSessions]
    .some((value) => !hasNonNegativeMetric(value))) return null;
  const current = {
    users: hasNonNegativeMetric(currentRaw.users) ? Number(currentRaw.users) : Number.NaN,
    sessions: Number(currentRaw.sessions),
    conversions: Number(currentRaw.conversions),
    engagedSessions: Number(currentRaw.engagedSessions),
  };
  const recent = { users: 0, sessions: 0, conversions: 0, engagedSessions: 0 };
  const seenDates = new Set<string>();
  for (const row of Array.isArray(response?.data) ? response.data : []) {
    const date = String(row?.date || "").slice(0, 10);
    if (!ISO_DATE_PATTERN.test(date) || date < responseStartDate || date > responseEndDate || seenDates.has(date)) return null;
    seenDates.add(date);
    if (date <= comparisonDate || date > dataThroughDate) continue;
    for (const key of Object.keys(recent) as Array<keyof typeof recent>) {
      if (!hasNonNegativeMetric(row?.[key])) return null;
      recent[key] += Number(row[key]);
    }
  }

  let completeRecentHistory = true;
  for (const date = new Date(firstRecentDate); date.toISOString().slice(0, 10) <= dataThroughDate; date.setUTCDate(date.getUTCDate() + 1)) {
    if (!seenDates.has(date.toISOString().slice(0, 10))) completeRecentHistory = false;
  }
  const previousPeriods = Array.isArray(response?.usersComparisons)
    ? response.usersComparisons.filter((window: any) => window.startDate === overviewStartDate && window.endDate === comparisonDate)
    : [];
  const previousPeriod = previousPeriods.length === 1 ? previousPeriods[0] : null;
  const exactCount = (value: any) => Number.isSafeInteger(value) && value >= 0 ? value : null;
  const savedRate = (value: any, maximum: number) => typeof value === "number" && Number.isFinite(value)
    && value >= 0 && value <= maximum ? value : null;
  const previousConversionRate = savedRate(previousPeriod?.sessionKeyEventRate, 1);
  const previous = {
    users: exactCount(previousPeriod?.users),
    sessions: exactCount(previousPeriod?.sessions),
    conversions: completeRecentHistory && current.conversions >= recent.conversions ? current.conversions - recent.conversions : null,
    engagedSessions: exactCount(previousPeriod?.engagedSessions),
  };
  return {
    current: {
      ...current,
      engagementRate: current.sessions > 0 ? (current.engagedSessions / current.sessions) * 100 : null,
      cvr: savedRate(currentRaw.conversionRate, 100),
    },
    previous: {
      ...previous,
      engagementRate: previous.sessions !== null && previous.sessions > 0 && previous.engagedSessions !== null
        && previous.engagedSessions <= previous.sessions ? (previous.engagedSessions / previous.sessions) * 100 : null,
      cvr: previousConversionRate === null ? null : previousConversionRate * 100,
    },
    comparisonDate,
  };
};

export const resolveVerifiedProviderCumulativeGA4Traffic = (args: {
  dailyResponse: any;
  coverageResponse: any;
  propertyId: string;
  comparisonDate: string;
}) => {
  const { dailyResponse, coverageResponse, propertyId, comparisonDate } = args;
  const providerWindow = coverageResponse?.providerCumulativeWindow;
  const dataThroughDate = String(dailyResponse?.dataThroughDate || "");
  const overviewStartDate = String(dailyResponse?.overviewStartDate || "");
  if (providerWindow?.currentVerified !== true || !ISO_DATE_PATTERN.test(comparisonDate)
    || !ISO_DATE_PATTERN.test(dataThroughDate) || !ISO_DATE_PATTERN.test(overviewStartDate)
    || providerWindow?.startDate !== overviewStartDate || providerWindow?.endDate !== dataThroughDate
    || providerWindow?.comparisonDate !== comparisonDate
    || String(coverageResponse?.propertyId || "").replace(/^properties\//i, "") !== String(propertyId || "").replace(/^properties\//i, "")
    || String(coverageResponse?.reportingTimeZone || "") !== String(dailyResponse?.reportingTimeZone || "")) return null;
  const normalize = (raw: any) => {
    if ([raw?.users, raw?.sessions, raw?.conversions, raw?.engagedSessions]
      .some((value) => !hasNonNegativeMetric(value))) return null;
    const users = Number(raw.users);
    const sessions = Number(raw.sessions);
    const conversions = Number(raw.conversions);
    const engagedSessions = Number(raw.engagedSessions);
    return {
      users, sessions, conversions, engagedSessions,
      engagementRate: sessions > 0 ? (engagedSessions / sessions) * 100 : null,
      cvr: raw?.conversionRate ?? null,
    };
  };
  const current = normalize(providerWindow.currentTotals);
  if (!current) return null;
  const previous = providerWindow.comparisonVerified === true
    ? normalize(providerWindow.comparisonTotals)
    : null;
  return { current, previous, comparisonDate };
};

export const resolveCompatibleTrendFinancialDaily = (args: {
  snapshot: any;
  campaignId: string;
  comparisonDate: string;
  campaignCurrency: string;
  currentValueWindow: any;
  expectedInputs?: any;
}) => {
  const { snapshot, campaignId, comparisonDate, campaignCurrency, currentValueWindow, expectedInputs } = args;
  const financialDaily = snapshot?.metrics?.financialDaily;
  const expectedStartDate = comparisonDate < String(currentValueWindow?.startDate || "")
    ? "1900-01-01"
    : currentValueWindow?.startDate;
  const compatible = snapshot?.campaignId === campaignId
    && snapshot?.snapshotType === "financial_daily"
    && snapshot?.reportingDate === comparisonDate
    && financialDaily?.version === "financial_daily_snapshot_v1"
    && financialDaily?.currency === campaignCurrency
    && (financialDaily?.currentValueWindow?.mode === "initial_import_to_latest_completed_day" || financialDaily?.currentValueWindow?.mode === "initial_import_to_latest_available_day")
    && financialDaily?.currentValueWindow?.startDate === expectedStartDate
    && financialDaily?.currentValueWindow?.endDate === comparisonDate
    && financialDaily?.currentValueWindow?.dataThroughDate === comparisonDate
    && financialDaily?.currentValueWindow?.reportingTimeZone === currentValueWindow?.reportingTimeZone;
  if (!compatible) return null;
  if (!expectedInputs) return financialDaily;
  const reconciles = (["spend", "revenue", "conversions"] as const).every((metricName) => {
    const actual = financialDaily?.inputs?.[metricName];
    const expected = expectedInputs?.[metricName];
    return actual?.available === true && expected?.available === true
      && Array.isArray(actual.sources) && actual.sources.length > 0
      && Array.isArray(expected.sources) && expected.sources.length > 0
      && (hasNonNegativeMetric(actual.value) || (metricName === "revenue" && Number.isFinite(Number(actual.value)) && Number(actual.value) < 0))
      && (hasNonNegativeMetric(expected.value) || (metricName === "revenue" && Number.isFinite(Number(expected.value)) && Number(expected.value) < 0))
      && Math.abs(Number(actual.value) - Number(expected.value)) < 0.005;
  });
  return reconciles ? financialDaily : null;
};

export const deriveTrendFinancialRatios = (inputs: {
  spend: number | null;
  revenue: number | null;
  conversions: number | null;
}) => ({
  roas: inputs.spend !== null && inputs.revenue !== null && inputs.spend > 0
    ? inputs.revenue / inputs.spend
    : null,
  roi: inputs.spend !== null && inputs.revenue !== null && inputs.spend > 0
    ? ((inputs.revenue - inputs.spend) / inputs.spend) * 100
    : null,
  cpa: inputs.spend !== null && inputs.conversions !== null && inputs.conversions > 0
    ? inputs.spend / inputs.conversions
    : null,
});
