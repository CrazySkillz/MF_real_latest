import { getGA4KpiMetricDependencies, resolveGA4KpiMetricIdentity } from "./ga4-kpi-metric-identity";

// Event counts are not converting-session counts; only an exact saved GA4 rate is usable.
export const getGA4InsightsSessionConversionRate = (windows: unknown, rollup: { startDate: string | null; endDate: string | null; complete: boolean }): number | null => {
  if (!rollup.complete || !rollup.startDate || !rollup.endDate || rollup.startDate > rollup.endDate || !Array.isArray(windows)) return null;
  const matches = windows.filter(row => row?.startDate === rollup.startDate && row?.endDate === rollup.endDate);
  const rate = matches.length === 1 ? matches[0].sessionKeyEventRate : null;
  return typeof rate === 'number' && Number.isFinite(rate) && rate >= 0 && rate <= 1 ? rate * 100 : null;
};

// Recommendation evidence uses raw saved fields: normalization may default absent metrics to zero.
export const buildGA4InsightsDeclineRecommendation = (
  metric: 'sessions' | 'conversions' | 'revenue', rawRows: unknown,
  current: GA4InsightsRollup, previous: GA4InsightsRollup, nativeWindows: unknown,
): string => {
  const unavailable = 'Some daily activity evidence is unavailable. Check the saved dates and metric coverage before investigating the decline.';
  const fields = ['sessions', 'pageviews', 'conversions', 'revenue'] as const;
  const evidence = (period: GA4InsightsRollup) => {
    if (!period.complete || !period.startDate || !period.endDate || ![3, 7].includes(period.expectedDays) || !Array.isArray(rawRows)) return null;
    const rows = rawRows.filter(row => typeof row?.date === 'string' && row.date.trim() >= period.startDate! && row.date.trim() <= period.endDate!)
      .map(row => ({ ...row, date: row.date.trim() })).sort((a, b) => a.date.localeCompare(b.date));
    if (rows.length !== period.expectedDays || rows.some((row, i) => row.date !== addGA4InsightsDateDays(period.startDate!, i)) || rows.at(-1)?.date !== period.endDate) return null;
    for (const field of fields) {
      for (const row of rows) {
        const value = row[field];
        if (typeof value === 'string' && !/^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(value.trim())) return null;
        if ((typeof value !== 'number' && typeof value !== 'string') || String(value).trim() === '' || !Number.isFinite(Number(value)) || (field !== 'revenue' && Number(value) < 0)) return null;
        row[field] = Number(value);
        if ((field === 'sessions' || field === 'pageviews') && !Number.isSafeInteger(row[field])) return null;
      }
      const total = rows.reduce((sum, row) => sum + row[field], 0);
      if (!Number.isFinite(total) || !Number.isFinite(period[field]) || Math.abs(total - period[field]) > 1e-8 * Math.max(1, Math.abs(total))) return null;
    }
    return rows;
  };
  if (current.expectedDays !== previous.expectedDays || !previous.endDate || addGA4InsightsDateDays(previous.endDate, 1) !== current.startDate) return unavailable;
  const now = evidence(current), prior = evidence(previous);
  if (!now || !prior) return unavailable;
  const active = now.filter(row => row.sessions > 0).length, priorActive = prior.filter(row => row.sessions > 0).length;
  const reversed = [...now].reverse();
  const zeroDays = countGA4InsightsConsecutiveDays(reversed, row => row.date, row => fields.every(field => row[field] === 0));
  const parts: string[] = [];
  if (metric === 'sessions' && active < priorActive) parts.push(`Sessions were recorded on ${active} of ${now.length} days versus ${priorActive} of ${prior.length} in the prior window.`);
  if (metric === 'revenue') {
    const revenueDays = now.filter(row => row.revenue !== 0);
    if (revenueDays.length === 1 && revenueDays[0].revenue > 0) parts.push(`All recorded revenue in this window is on ${revenueDays[0].date}.`);
  }
  if (zeroDays > 0) {
    const start = reversed[zeroDays - 1].date;
    const dates = start === current.endDate ? start : `${start} to ${current.endDate}`;
    parts.push(`${dates}: recorded zero sessions, pageviews, conversions and revenue. Check whether this inactivity was expected; if activity was expected, verify measurement and the saved campaign scope for these dates first.`);
  } else {
    parts.push(`Compare the saved daily ${metric} for ${current.startDate} to ${current.endDate} with ${previous.startDate} to ${previous.endDate} to locate the decline.`);
    if (metric === 'sessions' && active < priorActive) parts.push('Check whether fewer days with sessions were expected.');
  }
  if (metric === 'conversions') {
    const a = getGA4InsightsSessionConversionRate(nativeWindows, current), b = getGA4InsightsSessionConversionRate(nativeWindows, previous);
    if (current.sessions === 0 || previous.sessions === 0) {
      parts.push('A window has no sessions, so conversion efficiency cannot be compared.');
    } else if (a === null || b === null) {
      parts.push('An exact GA4 session conversion-rate comparison is unavailable; conversion counts alone do not establish an efficiency decline.');
    } else {
      parts.push(`GA4 session conversion rate is ${a.toFixed(1)}% versus ${b.toFixed(1)}% previously.`);
      parts.push(a >= b ? 'This does not support a conversion-efficiency decline; review the recorded volume changes first.' : 'Review conversion recording and traffic mix for these windows; the saved rate does not establish the cause.');
    }
  }
  return parts.join(' ');
};

// Multi-day Users must use GA4's exact window; daily distinct counts are not additive.
export const getGA4InsightsPeriodUsers = (windows: unknown, rollup: { startDate: string | null; endDate: string | null; complete: boolean }): number | null => {
  if (!rollup.complete || !rollup.startDate || !rollup.endDate || rollup.startDate > rollup.endDate || !Array.isArray(windows)) return null;
  const matches = windows.filter(row => row?.startDate === rollup.startDate && row?.endDate === rollup.endDate);
  const value = matches.length === 1 ? matches[0].users : null;
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null;
};

export const getGA4InsightsSevenDayUsers = (windows: unknown, rollup: { startDate: string | null; endDate: string | null; complete: boolean }): number | null =>
  rollup.startDate && addGA4InsightsDateDays(rollup.startDate, 6) === rollup.endDate ? getGA4InsightsPeriodUsers(windows, rollup) : null;

export const getGA4InsightsMonthlyUsers = (windows: unknown, rows: GA4InsightsDailyRow[], month: string, importStart: string, cutoff: string): number | null => {
  if (!/^\d{4}-\d{2}$/.test(month)) return null;
  const [year, number] = month.split('-').map(Number);
  const startDate = [month + '-01', importStart].sort()[1];
  const endDate = [new Date(Date.UTC(year, number, 0)).toISOString().slice(0, 10), cutoff].sort()[0];
  if (startDate > endDate) return null;
  const days = (Date.parse(endDate) - Date.parse(startDate)) / 86400000 + 1;
  return getGA4InsightsPeriodUsers(windows, buildGA4InsightsCalendarRollup(rows, endDate, days));
};

export type GA4InsightsDailyRow = {
  date: string;
  sessions?: number;
  users?: number;
  conversions?: number;
  revenue?: number;
  pageviews?: number;
  engagementRate?: number;
  engagedSessions?: number | null;
  [key: string]: unknown;
};

export type GA4InsightsRollup = {
  sessions: number;
  users: number;
  conversions: number;
  revenue: number;
  pageviews: number;
  engagedSessions: number;
  cr: number;
  pvps: number;
  engagementRate: number;
  startDate: string | null;
  endDate: string | null;
  days: number;
  expectedDays: number;
  complete: boolean;
};

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

const toGA4InsightsDateOnly = (value: unknown): string | null => {
  if (value instanceof Date && !Number.isNaN(value.getTime())) return value.toISOString().slice(0, 10);
  const normalized = String(value || "").trim().slice(0, 10);
  return DATE_ONLY.test(normalized) ? normalized : null;
};

export const resolveGA4InsightsRefreshIsStale = (input: {
  dailyResponse: any;
  dailyRequestError: unknown;
  coverageResponse: any;
  coverageRequestError: unknown;
  propertyId: unknown;
}): boolean => {
  const daily = input.dailyResponse;
  const coverage = input.coverageResponse;
  const dataThroughDate = String(daily?.dataThroughDate || "");
  const dailyStartDate = String(daily?.startDate || "");
  const coverageStartDate = String(coverage?.startDate || "");
  const coverageVerifiesCurrentHistory = !input.coverageRequestError && coverage?.verified === true &&
    coverage?.providerVerified === true && coverage?.providerZeroDatesVerified === true &&
    Array.isArray(coverage?.dailyRows) && DATE_ONLY.test(dataThroughDate) && DATE_ONLY.test(dailyStartDate) &&
    DATE_ONLY.test(coverageStartDate) && coverageStartDate >= dailyStartDate && coverageStartDate <= dataThroughDate &&
    String(coverage?.propertyId || "").replace(/^properties\//i, "") === String(input.propertyId || "").replace(/^properties\//i, "") &&
    String(coverage?.endDate || "") === dataThroughDate &&
    String(coverage?.reportingTimeZone || "") === String(daily?.reportingTimeZone || "");
  return Boolean(input.dailyRequestError && daily !== undefined) ||
    (Boolean(daily?.refreshIsStale) && !coverageVerifiesCurrentHistory);
};

export const countGA4InsightsConsecutiveDays = <T>(
  rows: T[],
  getRecordedAt: (row: T) => unknown,
  matches: (row: T) => boolean,
): number => {
  let previousDate: string | null = null;
  let count = 0;
  for (const row of Array.isArray(rows) ? rows : []) {
    const date = toGA4InsightsDateOnly(getRecordedAt(row));
    if (!date || !matches(row)) break;
    if (previousDate && addGA4InsightsDateDays(previousDate, -1) !== date) break;
    previousDate = date;
    count += 1;
  }
  return count;
};

export const buildGA4InsightsSpendSourceLabels = (
  persistedSpend: number,
  sourceIds: unknown,
  sources: unknown,
): string[] => {
  const definitions = Array.isArray(sources) ? sources : [];
  const ids = Array.isArray(sourceIds) ? sourceIds.map(String) : [];
  const selected = ids.length > 0
    ? ids.map((id) => definitions.find((source: any) => String(source?.id) === id)).filter(Boolean)
    : Number(persistedSpend || 0) === 0 ? definitions.filter((source: any) => source?.isActive !== false && source?.pendingCompletedDay !== true) : [];
  return Array.from(new Set(selected.map((source: any) =>
    String(source?.displayName || source?.sourceType || "").trim(),
  ).filter(Boolean)));
};

export const hasGA4InsightsAnalyticsHistory = (analytics: unknown, field: "progress" | "history") =>
  Array.isArray((analytics as any)?.[field]) && (analytics as any)[field].length > 0;

export const buildGA4InsightsHistoryScopeMarker = (
  propertyId: unknown,
  campaignFilter: unknown,
  reportingTimeZone: unknown = "UTC",
  currency: unknown = "USD",
) => {
  const property = String(propertyId || "").trim().replace(/^properties\//i, "");
  const timeZone = String(reportingTimeZone || "UTC").trim() || "UTC";
  const currencyCode = String(currency || "USD").trim().toUpperCase() || "USD";
  const rawFilters = Array.isArray(campaignFilter)
    ? campaignFilter
    : campaignFilter == null || String(campaignFilter).trim() === ""
      ? []
      : [campaignFilter];
  const filters = Array.from(new Set(rawFilters.map((value) => String(value || "").trim()).filter(Boolean))).sort();
  return `ga4_scope_v1:${encodeURIComponent(property)}:${encodeURIComponent(timeZone)}:${encodeURIComponent(currencyCode)}:${encodeURIComponent(JSON.stringify(filters))}`;
};

export const filterGA4InsightsHistoryByScope = <T extends { notes?: unknown }>(rows: T[], marker: string): T[] =>
  (Array.isArray(rows) ? rows : []).filter((row) =>
    String(row?.notes || "").split(";").some((part) => part === marker),
  );

export const assertGA4InsightsFinancialCurrencyScope = (
  campaign: any,
  sources: any[],
  observedCurrency: unknown,
  label: string,
  requireObserved = false,
) => {
  const activeSources = (Array.isArray(sources) ? sources : []).filter((source: any) => source?.isActive !== false);
  if (label === "Spend") {
    for (const source of activeSources) {
      const sourceType = String(source?.sourceType || "").trim().toLowerCase();
      let adPlatform = "";
      try {
        const mapping = typeof source?.mappingConfig === "string" ? JSON.parse(source.mappingConfig) : source?.mappingConfig || {};
        adPlatform = String(mapping?.platform || "").trim().toLowerCase();
      } catch { /* Invalid mappings remain outside the enabled scope. */ }
      const isEnabledGoogleAdsSpend = sourceType === "ad_platforms" && adPlatform === "google_ads";
      const isEnabledInstagramSpend = sourceType === "ad_platforms" && adPlatform === "instagram";
      if (sourceType !== "csv" && sourceType !== "google_sheets" && !isEnabledGoogleAdsSpend && !isEnabledInstagramSpend) {
        throw new Error("Spend source is outside the current GA4 Insights release scope");
      }
    }
  }
  if (label === "Imported revenue") {
    const excluded = new Set(["linkedin", "linkedin_api", "meta", "facebook", "instagram", "instagram_api"]);
    if (activeSources.some((source: any) => excluded.has(String(source?.sourceType || "").trim().toLowerCase()))) {
      throw new Error("Imported revenue source is outside the current GA4 Insights release scope");
    }
  }
  const expected = String(campaign?.currency || "USD").trim().toUpperCase();
  const observed = String(observedCurrency || "").trim().toUpperCase();
  const configured = activeSources
    .map((source: any) => String(source?.currency || "").trim().toUpperCase());
  if (requireObserved && !observed) throw new Error(`${label} currency is unavailable`);
  if (configured.some((currency) => !currency)) throw new Error(`${label} source currency is unavailable`);
  const currencies = new Set([...configured, observed].filter(Boolean));
  const actualCurrencies = Array.from(currencies).sort();
  if (actualCurrencies.length > 1) {
    throw new Error(`${label} currencies ${actualCurrencies.join(", ")} do not match one campaign currency ${expected}`);
  }
  if (actualCurrencies.length === 1 && actualCurrencies[0] !== expected) {
    throw new Error(`${label} currency ${actualCurrencies[0]} does not match campaign currency ${expected}`);
  }
};

const normalizeGA4InsightsPropertyId = (value: unknown) =>
  String(value || "").trim().replace(/^properties\//i, "");

export const isGA4InsightsAnalyticsHistoryInSelectedPropertyScope = (
  selectedPropertyId: unknown,
  primaryPropertyId: unknown,
) => {
  const selected = normalizeGA4InsightsPropertyId(selectedPropertyId);
  const primary = normalizeGA4InsightsPropertyId(primaryPropertyId);
  return selected.length > 0 && primary.length > 0 && selected === primary;
};

export const calculateGA4InsightsDeltaPct = (current: number, previous: number) =>
  previous !== 0
    ? ((current - previous) / Math.abs(previous)) * 100
    : current > 0 ? 100 : current < 0 ? -100 : 0;

export const selectUniqueLowestGA4InsightsConversionRateChannel = <T extends { cr: number }>(
  channels: T[],
): T | null => {
  const scored = channels
    .map((channel) => ({ channel, visibleRate: Math.round(Number(channel.cr) * 10) / 10 }))
    .filter(({ visibleRate }) => Number.isFinite(visibleRate));
  if (scored.length < 2) return null;
  const minimum = Math.min(...scored.map(({ visibleRate }) => visibleRate));
  const lowest = scored.filter(({ visibleRate }) => visibleRate === minimum);
  return lowest.length === 1 ? lowest[0].channel : null;
};

export const filterGA4InsightsBreakdownRowsToImportedDates = <T extends { date?: unknown }>(
  rows: T[],
  dailyRows: Array<{ date?: unknown }>,
  startDate: unknown,
  endDate: unknown,
): T[] => {
  const start = toGA4InsightsDateOnly(startDate);
  const end = toGA4InsightsDateOnly(endDate);
  if (!start || !end) return [];
  const importedDates = new Set((Array.isArray(dailyRows) ? dailyRows : [])
    .map((row) => toGA4InsightsDateOnly(row?.date))
    .filter((date): date is string => Boolean(date && date >= start && date <= end)));
  return (Array.isArray(rows) ? rows : []).filter((row) => {
    const date = toGA4InsightsDateOnly(row?.date);
    return Boolean(date && importedDates.has(date));
  });
};

export const addGA4InsightsDateDays = (value: string, days: number): string | null => {
  if (!DATE_ONLY.test(String(value || ""))) return null;
  const date = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(date.getTime())) return null;
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
};

export const areGA4InsightsMonthsAdjacent = (currentMonth: string, previousMonth: string) => {
  if (!/^\d{4}-\d{2}$/.test(currentMonth) || !/^\d{4}-\d{2}$/.test(previousMonth)) return false;
  const [currentYear, currentNumber] = currentMonth.split("-").map(Number);
  const [previousYear, previousNumber] = previousMonth.split("-").map(Number);
  return currentYear * 12 + currentNumber === previousYear * 12 + previousNumber + 1;
};

export const normalizeGA4InsightsDailyMetricValues = (row: any): GA4InsightsDailyRow | null => {
  const number = (value: unknown, options: { allowNegative?: boolean; missing?: number | null } = {}) => {
    if (value === null || typeof value === "undefined" || value === "") return Object.prototype.hasOwnProperty.call(options, "missing") ? options.missing! : 0;
    const parsed = Number(value);
    if (!Number.isFinite(parsed) || (!options.allowNegative && parsed < 0)) return null;
    return parsed;
  };
  const sessions = number(row?.sessions);
  const users = number(row?.users);
  const conversions = number(row?.conversions);
  const revenue = number(row?.revenue, { allowNegative: true });
  const pageviews = number(row?.pageviews);
  const engagementRate = number(row?.engagementRate);
  const engagedSessions = number(row?.engagedSessions, { missing: null });
  if ([sessions, users, conversions, revenue, pageviews, engagementRate].some((value) => value === null)) return null;
  if (engagedSessions !== null && (engagedSessions as number) > (sessions as number)) return null;
  if ((engagementRate as number) > 100) return null;
  return { ...row, sessions: sessions as number, users: users as number, conversions: conversions as number, revenue: revenue as number, pageviews: pageviews as number, engagementRate: engagementRate as number, engagedSessions };
};

export const normalizeGA4InsightsDailyRows = (
  rows: unknown,
  dataThroughDate?: string | null,
): GA4InsightsDailyRow[] => {
  const cutoff = DATE_ONLY.test(String(dataThroughDate || "")) ? String(dataThroughDate) : null;
  const byDate = new Map<string, GA4InsightsDailyRow>();
  for (const raw of Array.isArray(rows) ? rows : []) {
    const row = (raw || {}) as GA4InsightsDailyRow;
    const date = String(row.date || "").trim();
    if (!DATE_ONLY.test(date) || (cutoff && date > cutoff)) continue;
    const normalized = normalizeGA4InsightsDailyMetricValues(row);
    if (!normalized) continue;
    byDate.set(date, {
      ...normalized,
      date,
      // Stored rates may be rounded; preserve the exact counts for calculation.
      engagementRate: normalized.engagedSessions != null
        ? normalized.sessions ? normalized.engagedSessions / normalized.sessions : 0
        : normalized.engagementRate,
    });
  }
  return Array.from(byDate.values()).sort((a, b) => a.date.localeCompare(b.date));
};

export const buildGA4InsightsCalendarRollup = (
  rows: GA4InsightsDailyRow[],
  endDate: string | null,
  expectedDays: number,
): GA4InsightsRollup => {
  const safeDays = Math.max(1, Math.floor(expectedDays || 1));
  const startDate = endDate ? addGA4InsightsDateDays(endDate, -(safeDays - 1)) : null;
  const slice = startDate && endDate
    ? rows.filter((row) => row.date >= startDate && row.date <= endDate)
    : [];
  const sums = slice.reduce(
    (acc, row) => {
      const sessions = Number(row.sessions || 0) || 0;
      const explicitEngaged = Number(row.engagedSessions);
      const rate = Number(row.engagementRate || 0) || 0;
      acc.sessions += sessions;
      acc.users += Number(row.users || 0) || 0;
      acc.conversions += Number(row.conversions || 0) || 0;
      acc.revenue += Number(row.revenue || 0) || 0;
      acc.pageviews += Number(row.pageviews || 0) || 0;
      acc.engagedSessions += row.engagedSessions != null && Number.isFinite(explicitEngaged) && explicitEngaged >= 0
        ? explicitEngaged
        : sessions * (rate <= 1 ? rate : rate / 100);
      return acc;
    },
    { sessions: 0, users: 0, conversions: 0, revenue: 0, pageviews: 0, engagedSessions: 0 },
  );
  return {
    ...sums,
    cr: sums.sessions > 0 ? (sums.conversions / sums.sessions) * 100 : 0,
    pvps: sums.sessions > 0 ? sums.pageviews / sums.sessions : 0,
    engagementRate: sums.sessions > 0 ? (sums.engagedSessions / sums.sessions) * 100 : 0,
    startDate,
    endDate,
    days: slice.length,
    expectedDays: safeDays,
    complete: slice.length === safeDays,
  };
};

export const buildGA4InsightsRollups = (
  rawRows: unknown,
  dataThroughDate?: string | null,
) => {
  const rows = normalizeGA4InsightsDailyRows(rawRows, dataThroughDate);
  const cutoff = DATE_ONLY.test(String(dataThroughDate || ""))
    ? String(dataThroughDate)
    : rows[rows.length - 1]?.date || null;
  const rollup = (days: number, offset: number) =>
    buildGA4InsightsCalendarRollup(rows, cutoff ? addGA4InsightsDateDays(cutoff, -offset) : null, days);
  const last3 = rollup(3, 0);
  const prior3 = rollup(3, 3);
  const last7 = rollup(7, 0);
  const prior7 = rollup(7, 7);
  const last30 = rollup(30, 0);
  const prior30 = rollup(30, 30);
  return {
    rows,
    cutoff,
    availableDays: rows.length,
    last3,
    prior3,
    last7,
    prior7,
    last30,
    prior30,
    deltas: {
      sessions3: calculateGA4InsightsDeltaPct(last3.sessions, prior3.sessions),
      conversions3: calculateGA4InsightsDeltaPct(last3.conversions, prior3.conversions),
      revenue3: calculateGA4InsightsDeltaPct(last3.revenue, prior3.revenue),
      cr3: calculateGA4InsightsDeltaPct(last3.cr, prior3.cr),
      pvps3: calculateGA4InsightsDeltaPct(last3.pvps, prior3.pvps),
      sessions7: calculateGA4InsightsDeltaPct(last7.sessions, prior7.sessions),
      conversions7: calculateGA4InsightsDeltaPct(last7.conversions, prior7.conversions),
      revenue7: calculateGA4InsightsDeltaPct(last7.revenue, prior7.revenue),
      cr7: calculateGA4InsightsDeltaPct(last7.cr, prior7.cr),
      pvps7: calculateGA4InsightsDeltaPct(last7.pvps, prior7.pvps),
      users7: calculateGA4InsightsDeltaPct(last7.users, prior7.users),
      engRate7: calculateGA4InsightsDeltaPct(last7.engagementRate, prior7.engagementRate),
      sessions30: calculateGA4InsightsDeltaPct(last30.sessions, prior30.sessions),
      conversions30: calculateGA4InsightsDeltaPct(last30.conversions, prior30.conversions),
      revenue30: calculateGA4InsightsDeltaPct(last30.revenue, prior30.revenue),
      cr30: calculateGA4InsightsDeltaPct(last30.cr, prior30.cr),
      pvps30: calculateGA4InsightsDeltaPct(last30.pvps, prior30.pvps),
      users30: calculateGA4InsightsDeltaPct(last30.users, prior30.users),
      engRate30: calculateGA4InsightsDeltaPct(last30.engagementRate, prior30.engagementRate),
    },
  };
};

// Navigation bounds affect presentation/comparison dates, never metric formulas.
export const getGA4InsightsTrendsRange = (start: string, cutoff: string, selected: string, mode: string) => {
  const valid = (date: string) => DATE_ONLY.test(date) && Number.isFinite(Date.parse(date)) && new Date(date).toISOString().slice(0, 10) === date;
  if (!valid(start) || !valid(cutoff) || start > cutoff) return { startDate: '', endDate: '', previousDate: '', nextDate: '' };
  const endDate = valid(selected) ? [start, selected, cutoff].sort()[1] : cutoff;
  const [year, month] = endDate.split('-').map(Number);
  const displayStart = new Date(Date.UTC(year, month - (mode === 'monthly' ? 12 : 1), 1)).toISOString().slice(0, 10);
  const previousDate = new Date(Date.UTC(year, month - 1, 0)).toISOString().slice(0, 10);
  const nextMonthEnd = new Date(Date.UTC(year, month + 1, 0)).toISOString().slice(0, 10);
  return {
    startDate: [start, displayStart].sort()[1], endDate,
    previousDate: previousDate >= start ? previousDate : '',
    nextDate: endDate < cutoff ? [nextMonthEnd, cutoff].sort()[0] : '',
  };
};

export const buildGA4InsightsMonthlySeries = (
  rawRows: unknown,
  dataThroughDate: string | null,
  metric: string,
) => {
  const rows = normalizeGA4InsightsDailyRows(rawRows, dataThroughDate);
  const cutoff = DATE_ONLY.test(String(dataThroughDate || "")) ? String(dataThroughDate) : rows.at(-1)?.date || "";
  const cutoffMonth = cutoff.slice(0, 7);
  const byMonth = new Map<string, GA4InsightsDailyRow[]>();
  for (const row of rows) {
    const month = row.date.slice(0, 7);
    byMonth.set(month, [...(byMonth.get(month) || []), row]);
  }
  return Array.from(byMonth.entries()).sort(([a], [b]) => a.localeCompare(b)).map(([month, monthRows]) => {
    const [year, monthNumber] = month.split("-").map(Number);
    const calendarDays = new Date(Date.UTC(year, monthNumber, 0)).getUTCDate();
    const expectedDays = month === cutoffMonth ? Number(cutoff.slice(8, 10)) : calendarDays;
    const sessions = monthRows.reduce((sum, row) => sum + (Number(row.sessions || 0) || 0), 0);
    const engagedSessions = monthRows.reduce((sum, row) => {
      const explicit = Number(row.engagedSessions);
      const rate = Number(row.engagementRate || 0) || 0;
      return sum + (row.engagedSessions != null && Number.isFinite(explicit) && explicit >= 0
        ? explicit
        : (Number(row.sessions || 0) || 0) * (rate <= 1 ? rate : rate / 100));
    }, 0);
    const value = metric === "engagementRate"
      ? (sessions > 0 ? (engagedSessions / sessions) * 100 : 0)
      : monthRows.reduce((sum, row) => sum + (Number(row[metric] || 0) || 0), 0);
    return {
      month,
      value,
      days: monthRows.length,
      expectedDays,
      calendarDays,
      partial: monthRows.length < expectedDays || expectedDays < calendarDays,
    };
  });
};

export const resolveGA4InsightsRevenueWindowState = (input: {
  noCompletedWindow: boolean;
  hasImportedRevenueSource: boolean;
  revenueMetricAvailable: boolean;
}) => {
  const awaitingFirstCompletedDay = input.noCompletedWindow && !input.hasImportedRevenueSource;
  return {
    awaitingFirstCompletedDay,
    missingRevenueDependency: !input.revenueMetricAvailable && !input.noCompletedWindow,
    sufficiencyReason: awaitingFirstCompletedDay
      ? "No completed GA4 reporting day is available for native revenue yet."
      : null,
    unavailableLabel: awaitingFirstCompletedDay ? "No completed GA4 day" : "Unavailable",
  };
};

export const resolveGA4InsightsCampaignToDateSufficiencyReason = (input: {
  noCompletedWindow: boolean;
  hasImportedRevenueSource: boolean;
  metric: unknown;
  name?: unknown;
}) => {
  if (!input.noCompletedWindow) return null;
  const identity = resolveGA4KpiMetricIdentity(input.metric, input.name);
  const dependencies = getGA4KpiMetricDependencies(input.metric, input.name);
  return identity === "cpa" || dependencies.requiresRevenue && !input.hasImportedRevenueSource
    ? "No completed GA4 reporting day is available for this connected-source value yet."
    : null;
};
