import { conversionCreditsMatch } from "../shared/metric-math";
import { storage, type GA4RefreshWriteInput } from "./storage";
import { GA4_CONVERSION_EVENTS_SNAPSHOT_VERSION, ga4Service, type GA4DailyTrafficCapture } from "./analytics";
import { runGA4DailyKPIAndBenchmarkJobs } from "./ga4-kpi-benchmark-jobs";
import { checkGA4PerformanceAlertsForCampaign, checkPerformanceAlerts } from "./kpi-scheduler";
import { checkGA4BenchmarkPerformanceAlertsForCampaign, checkBenchmarkPerformanceAlerts } from "./benchmark-notifications";
import { GA4_OVERVIEW_LEGACY_IMPORT_START_DATE, getGA4ExpectedScheduledRefreshAt as getExpectedScheduledRefreshAt, getLatestGA4ReportingDate as getLatestCompleteReportingDate, getGA4ReportingDateWindow as getReportingDateWindow, isCreatedThroughReportingDate, normalizeReportingTimeZone, resolveGA4ImportToDateWindow } from "./utils/reporting-timezone";
import { createHash } from "crypto";
import { addGA4InsightsDateDays, normalizeGA4InsightsDailyMetricValues } from "../shared/ga4-insights";
import { beginFinancialDailySnapshotRefreshObservation, getFinancialDailySnapshotRefreshEvidence, recordFinancialDailySnapshotRefreshEvidence } from "./utils/financial-daily-snapshot-observation";
import { writeFinancialDailySnapshotIfReady } from "./utils/financial-daily-snapshot-writer";
import { captureExecutiveSummarySnapshot } from "./executive-summary-snapshot-scheduler";
import { getAutoRefreshRunFailure, runDailyAutoRefreshOnce } from "./auto-refresh-scheduler";
import { recordCampaignMetrics } from "./scheduler";
import { filterActiveSchedulerCampaigns } from "./utils/campaign-scheduler-eligibility";
import { getCampaignMetricTotals } from "./utils/campaign-current-values";
import { verifyGA4InitialImport } from './ga4-source-verification';
import { SHOPIFY_CAMPAIGN_WINDOW_ERROR_CODE } from './utils/shopify-provider';

type CampaignFilter = string | string[] | undefined;
type GA4DailySchedulerConfig = {
  reportingTimeZone: string;
  hour: number;
  hours: number[];
  minute: number;
  runOnStartup: boolean;
};

type GA4DailyRunStatus = "idle" | "running" | "success" | "failed" | "skipped";
type GA4DailyRefreshPipelineOptions = {
  campaignId?: string;
  includeTargetDraft?: boolean;
  suppressAlerts?: boolean;
  refreshFinancialSources?: boolean;
  // Internal timer boundary; never supplied by an API request.
  scheduledWindow?: { after: Date; through: Date };
  // Internal opt-in only; timers/bootstrap do not enable ownership recovery yet.
  workDueAt?: Date;
  initialImportWorkId?: string;
  revenueChange?: boolean;
  assertWorkOwnership?: () => Promise<void>;
  signal?: AbortSignal;
} & GA4RefreshWriteInput;
const ownedRefreshAborts = new Set<AbortController>();
export type GA4DailyRefreshResult = {
  campaignIdsProcessed: string[];
  campaignIdsSkipped: string[];
  campaignIdsFailed: string[];
  propertyIdsProcessed: string[];
  propertyIdsFailed: string[];
  rowsUpserted: number;
  reportingDatesByCampaign: Record<string, string>;
  failureReasonsByCampaign?: Record<string, string[]>;
};

const ga4DailySchedulerStatus = {
  startedAt: null as Date | null,
  stoppedAt: null as Date | null,
  config: null as GA4DailySchedulerConfig | null,
  nextRunAt: null as Date | null,
  nextDataThroughDate: null as string | null,
  lastRunStartedAt: null as Date | null,
  lastRunFinishedAt: null as Date | null,
  lastRunTrigger: null as string | null,
  lastRunStatus: "idle" as GA4DailyRunStatus,
  lastSkippedAt: null as Date | null,
  lastErrorTime: null as Date | null,
  lastError: null as string | null,
  totalRuns: 0,
  totalStartupRuns: 0,
  totalScheduledRuns: 0,
  totalManualRuns: 0,
  totalSnapshotBootstrapRuns: 0,
  totalSkippedRuns: 0,
  lastRecomputeRecordedAt: null as Date | null,
  lastRecomputeEvidence: null as null | Record<string, string[]>,
  lastExecutiveSummarySnapshotRequestedAt: null as Date | null,
  lastExecutiveSummarySnapshotRequestFailures: [] as string[],
  lastAlignedRefreshFailures: [] as Array<{ campaignIdHash: string; stage: string }>,
  lastSnapshotBootstrapFailures: [] as Array<{ campaignIdHash: string; reason: string }>,
};

let executiveSummarySnapshotBaseUrl: string | null = null;
const alignedRefreshByCampaign = new Map<string, { reportingDate: string; completedAt: string }>();
let alignedCampaignIdsInCurrentRun = new Set<string>();
let campaignIdsInCurrentRun: Set<string> | null = null;
type GA4DailyRefreshAttempt = {
  reportingDate: string;
  startedAt: string;
  finishedAt: string | null;
  status: "running" | "success" | "failed";
};
// Process-local observations only; persisted daily facts remain the freshness authority.
const dailyRefreshAttempts = new Map<string, { scope: string; attempt: GA4DailyRefreshAttempt }>();
const getGA4RefreshAttemptScope = (campaign: any, connection: any): string => JSON.stringify([
  campaign?.ownerId, campaign?.clientId, connection?.propertyId, connection?.connectedAt,
  campaign?.ga4CampaignFilter, campaign?.reportingTimeZone, campaign?.currency, connection?.importStartDate,
]);

export function getGA4DailyRefreshAttempt(campaign: any, connection: any): GA4DailyRefreshAttempt | null {
  if (!campaign?.id || !connection?.id || connection?.campaignId !== campaign.id || connection.isActive === false) return null;
  const observed = dailyRefreshAttempts.get(JSON.stringify([campaign.id, connection.id]));
  return observed?.scope === getGA4RefreshAttemptScope(campaign, connection) ? { ...observed.attempt } : null;
}
const GA4_ALIGNED_REFRESH_MARKER_PREFIX = "ga4_aligned_refresh_v1:";

export function parseGA4AlignedRefreshMarker(notes: unknown, reportingDate: string): { reportingDate: string; completedAt: string } | null {
  const expectedPrefix = `${GA4_ALIGNED_REFRESH_MARKER_PREFIX}${reportingDate}:`;
  const value = String(notes || "");
  if (!value.startsWith(expectedPrefix)) return null;
  const completedAt = value.slice(expectedPrefix.length);
  return Number.isNaN(Date.parse(completedAt)) ? null : { reportingDate, completedAt };
}

export async function getGA4AlignedRefreshState(campaignId: string, reportingDate?: string): Promise<{ reportingDate: string; completedAt: string } | null> {
  const normalizedCampaignId = String(campaignId || "").trim();
  const normalizedReportingDate = String(reportingDate || "").trim();
  const cached = alignedRefreshByCampaign.get(normalizedCampaignId) || null;
  const completedCampaignIds = alignedCampaignIdsInCurrentRun;
  if ((global as any).__ga4DailyRefreshInProgress && (!campaignIdsInCurrentRun || campaignIdsInCurrentRun.has(normalizedCampaignId))
      && !completedCampaignIds.has(normalizedCampaignId)) return null;
  if (!normalizedReportingDate) return cached;
  const snapshots = await storage.getExecutiveSummaryDailyComparisonData(normalizedCampaignId, normalizedReportingDate, normalizedReportingDate);
  let persisted = parseGA4AlignedRefreshMarker(snapshots.current?.notes, normalizedReportingDate);
  if (!persisted && snapshots.current?.notes === null) {
    persisted = await storage.getCompletedGA4RefreshState(normalizedCampaignId, normalizedReportingDate);
  }
  // A newer run may have invalidated the marker while this database read was pending.
  if (completedCampaignIds !== alignedCampaignIdsInCurrentRun) return null;
  if (persisted) alignedRefreshByCampaign.set(normalizedCampaignId, persisted);
  else alignedRefreshByCampaign.delete(normalizedCampaignId);
  return persisted;
}

export function isGA4AlignedRefreshReady(
  state: { reportingDate: string; completedAt: string } | null,
  expectedReportingDate: string,
): boolean {
  return Boolean(state && state.reportingDate === String(expectedReportingDate || "").trim());
}

const toIsoOrNull = (value: Date | null) => value ? value.toISOString() : null;
const hashEvidenceIds = (values: unknown[]) => values
  .map((value) => createHash("sha256").update(String(value || "")).digest("hex").slice(0, 12))
  .sort();

type GA4DailyRecomputeResult = Awaited<ReturnType<typeof runGA4DailyKPIAndBenchmarkJobs>>;

export function getGA4DailyRecomputeFailure(
  result: Pick<GA4DailyRecomputeResult, "campaignsProcessed" | "campaignIdsFailed" | "kpiIdsFailed" | "benchmarkIdsFailed">,
  targetedCampaign: boolean,
): string | null {
  if (targetedCampaign && Number(result.campaignsProcessed || 0) <= 0) {
    return "GA4 KPI/Benchmark recompute skipped the target campaign";
  }
  const campaignFailures = result.campaignIdsFailed.length;
  const kpiFailures = result.kpiIdsFailed.length;
  const benchmarkFailures = result.benchmarkIdsFailed.length;
  if (campaignFailures === 0 && kpiFailures === 0 && benchmarkFailures === 0) return null;
  return `GA4 KPI/Benchmark recompute incomplete (${campaignFailures} campaign, ${kpiFailures} KPI, ${benchmarkFailures} Benchmark failures)`;
}

export function getGA4DailyRefreshFailure(result: GA4DailyRefreshResult, campaignId: string): string | null {
  if (!campaignId) {
    return result.campaignIdsFailed.length > 0
      ? `GA4 daily refresh failed for ${result.campaignIdsFailed.length} campaign(s)`
      : null;
  }
  if (result.campaignIdsFailed.includes(campaignId)) {
    const reason = result.failureReasonsByCampaign?.[campaignId]?.join(", ");
    return reason ? `GA4 daily refresh failed for the target campaign (${reason})` : "GA4 daily refresh failed for the target campaign";
  }
  if (!result.campaignIdsProcessed.includes(campaignId)) return "GA4 daily refresh skipped the target campaign";
  return null;
}

const parseBoundedInt = (value: any, fallback: number, min: number, max: number) => {
  const parsed = parseInt(String(value ?? ""), 10);
  const n = Number.isFinite(parsed) ? parsed : fallback;
  return Math.min(Math.max(n, min), max);
};

const formatISODateUTC = (d: Date) => {
  const yyyy = d.getUTCFullYear();
  const mm = String(d.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(d.getUTCDate()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}`;
};

const parseGA4CampaignFilter = (raw: any): CampaignFilter => {
  if (!raw) return undefined;
  if (Array.isArray(raw)) return raw.map((v) => String(v || "").trim()).filter(Boolean);
  const s = String(raw || "").trim();
  if (!s) return undefined;
  try {
    const parsed = JSON.parse(s);
    if (Array.isArray(parsed)) return parsed.map((v) => String(v || "").trim()).filter(Boolean);
  } catch {
    // ignore
  }
  return s;
};

const getDateRange = (startDate: string, endDate: string): string[] => {
  const dates: string[] = [];
  for (let date: string | null = startDate; date && date <= endDate; date = addGA4InsightsDateDays(date, 1)) {
    dates.push(date);
  }
  return dates;
};

const getZonedParts = (date: Date, reportingTimeZone: string) => {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: reportingTimeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(date);
  const byType = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return {
    year: Number(byType.year),
    month: Number(byType.month),
    day: Number(byType.day),
    hour: Number(byType.hour),
    minute: Number(byType.minute),
    second: Number(byType.second),
  };
};

const getTimeZoneOffsetMs = (date: Date, reportingTimeZone: string) => {
  const p = getZonedParts(date, reportingTimeZone);
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - date.getTime();
};

const zonedDateTimeToUTC = (reportingTimeZone: string, year: number, month: number, day: number, hour: number, minute: number) => {
  const utcGuess = new Date(Date.UTC(year, month - 1, day, hour, minute, 0, 0));
  const first = new Date(utcGuess.getTime() - getTimeZoneOffsetMs(utcGuess, reportingTimeZone));
  return new Date(utcGuess.getTime() - getTimeZoneOffsetMs(first, reportingTimeZone));
};

const addCalendarDays = (year: number, month: number, day: number, days: number) => {
  const d = new Date(Date.UTC(year, month - 1, day + days, 0, 0, 0, 0));
  return { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate() };
};

export function getGA4DailySchedulerConfig(env: NodeJS.ProcessEnv = process.env): GA4DailySchedulerConfig {
  const reportingTimeZone = normalizeReportingTimeZone(env.GA4_DAILY_REFRESH_TIME_ZONE || "UTC");
  const legacyHour = parseBoundedInt(env.GA4_DAILY_REFRESH_HOUR, 3, 0, 23);
  const configuredHours = String(env.GA4_DAILY_REFRESH_HOURS || "")
    .split(",")
    .map((value) => value.trim())
    .filter((value) => /^\d{1,2}$/.test(value))
    .map(Number)
    .filter((value) => value >= 0 && value <= 23);
  const hours = configuredHours.length > 0
    ? Array.from(new Set(configuredHours)).sort((a, b) => a - b)
    : env.GA4_DAILY_REFRESH_HOUR ? [legacyHour] : [8, 14, 20];
  const hour = hours[0];
  const minute = parseBoundedInt(env.GA4_DAILY_REFRESH_MINUTE, 0, 0, 59);
  const runOnStartup = false;
  return { reportingTimeZone, hour, hours, minute, runOnStartup };
}

export function getNextGA4DailyRunAt(now = new Date(), config: GA4DailySchedulerConfig = getGA4DailySchedulerConfig()): Date {
  const tz = normalizeReportingTimeZone(config.reportingTimeZone);
  const nowParts = getZonedParts(now, tz);
  const hours = config.hours?.length ? config.hours : [config.hour];
  const todayTargets = hours.map((hour) =>
    zonedDateTimeToUTC(tz, nowParts.year, nowParts.month, nowParts.day, hour, config.minute)
  );
  const nextToday = todayTargets.find((target) => target.getTime() > now.getTime());
  if (nextToday) return nextToday;
  const nextDay = addCalendarDays(nowParts.year, nowParts.month, nowParts.day, 1);
  return zonedDateTimeToUTC(tz, nextDay.year, nextDay.month, nextDay.day, hours[0], config.minute);
}

const formatSchedulerLocalTime = (date: Date, reportingTimeZone: string) =>
  new Intl.DateTimeFormat("en-US", {
    timeZone: reportingTimeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    timeZoneName: "short",
  }).format(date);

export async function refreshAllGA4DailyMetrics(opts: GA4DailyRefreshPipelineOptions = {}, now = new Date()): Promise<GA4DailyRefreshResult> {
  const campaignId = String(opts.campaignId || "").trim();
  if ("refreshScope" in opts && (!opts.refreshScope || opts.refreshScope.campaignId !== campaignId)) throw new Error("GA4_REFRESH_TARGET_SCOPE_CHANGED");
  const provider = opts.signal ? ga4Service.withAbortSignal(opts.signal) : ga4Service;
  const lookbackDays = Math.min(
    Math.max(parseInt(process.env.GA4_DAILY_LOOKBACK_DAYS || "90", 10) || 90, 7),
    365
  );

  console.log(`[GA4 Daily] Refresh starting (lookbackDays=${lookbackDays}${campaignId ? `, campaignId=${campaignId}` : ""})`);

  const campaigns = filterActiveSchedulerCampaigns(
    campaignId
      ? [await storage.getCampaign(campaignId).catch(() => undefined)].filter(Boolean) as any[]
      : await storage.getCampaigns().catch(() => []),
    opts.includeTargetDraft ? campaignId : "",
  );
  let upserted = 0;
  const campaignIdsProcessed: string[] = [];
  const campaignIdsSkipped: string[] = [];
  const campaignIdsFailed: string[] = [];
  const propertyIdsProcessed: string[] = [];
  const propertyIdsFailed: string[] = [];
  const reportingDatesByCampaign: Record<string, string> = {};
  const failureReasonsByCampaign: Record<string, string[]> = {};

  for (let c of campaigns) {
    const currentCampaignId = String((c as any)?.id || "");
    let conns;
    let previousWorkVersion: string | null = null;
    try {
      if (!opts.refreshScope) previousWorkVersion = await storage.getGA4PublicationVersion(currentCampaignId);
      c = await storage.getCampaign(currentCampaignId);
      if (!c || !filterActiveSchedulerCampaigns([c], opts.includeTargetDraft ? currentCampaignId : "").length) throw new Error("GA4_REFRESH_TARGET_SCOPE_CHANGED");
      conns = await storage.getGA4Connections(currentCampaignId, ...(opts.refreshScope ? [{ migrateLegacyTokens: false }] : []));
    } catch (error: any) {
      campaignIdsFailed.push(currentCampaignId);
      failureReasonsByCampaign[currentCampaignId] = [getGA4DailyFailureReason(error)];
      console.warn(`[GA4 Daily] Connection lookup failed for campaign ${currentCampaignId}:`, error?.message || error);
      continue;
    }
    const activeConnections = conns.filter((connection: any) =>
      connection?.isActive !== false && String(connection?.propertyId || "").trim()
    );
    if (activeConnections.length === 0) { campaignIdsSkipped.push(currentCampaignId); continue; }
    const campaignFilter = parseGA4CampaignFilter((c as any)?.ga4CampaignFilter);
    const reportingWindow = getReportingDateWindow(lookbackDays, (c as any)?.reportingTimeZone, now);
    if (opts.refreshScope && (opts.refreshScope.ownerId !== c.ownerId || opts.refreshScope.reportingDate !== reportingWindow.endDate || !campaignFilter?.length)) {
      throw new Error("GA4_REFRESH_TARGET_SCOPE_CHANGED");
    }
    reportingDatesByCampaign[currentCampaignId] = reportingWindow.endDate;
    const providerConnections = new Map<string, any>();
    const providerStorage = {
      getCampaign: storage.getCampaign.bind(storage),
      getGA4Connection: async (id: string, propertyId?: string) => {
        const connection = await storage.getGA4Connection(id, propertyId);
        if (connection) providerConnections.set(connection.id, connection);
        return connection;
      },
      updateGA4ConnectionTokens: async (id: string, tokens: Parameters<typeof storage.updateGA4ConnectionTokens>[1]) => {
        const saved = await storage.updateGA4ConnectionTokens(id, tokens, opts.refreshScope ? { refreshScope: opts.refreshScope } : {
          publicationVersion: { campaignId: currentCampaignId, version: previousWorkVersion }, expectedConnection: providerConnections.get(id),
        });
        if (saved) providerConnections.set(id, saved);
        return saved;
      },
    };
    let failed = false;
    for (const connection of activeConnections) {
      const attempt: GA4DailyRefreshAttempt = {
        reportingDate: reportingWindow.endDate, startedAt: new Date().toISOString(), finishedAt: null, status: "running",
      };
      if (connection.id && connection.campaignId === currentCampaignId) {
        dailyRefreshAttempts.set(JSON.stringify([currentCampaignId, connection.id]), {
          scope: getGA4RefreshAttemptScope(c, connection), attempt,
        });
      }
      try {
        const previousOverview = (campaignFilter?.length || 0) > 0
          ? await storage.getGA4OverviewSnapshot(currentCampaignId, String(connection.propertyId)) : undefined;
        const configuredImportStartDate = String(connection?.importStartDate || "").trim();
        const hasCampaignFilter = Array.isArray(campaignFilter)
          ? campaignFilter.length > 0
          : Boolean(String(campaignFilter || "").trim());
        const importWindow = resolveGA4ImportToDateWindow(configuredImportStartDate, c.reportingTimeZone, now);
        if (hasCampaignFilter && !importWindow) throw new Error("GA4 daily import has an invalid completed-day window");
        const overviewStartDate = importWindow?.startDate || GA4_OVERVIEW_LEGACY_IMPORT_START_DATE;
        const propertyId = String(connection.propertyId);
        const existingOverviewRows = hasCampaignFilter
          ? await withGA4DailyStage("overview_daily_storage", storage.getGA4DailyMetrics(currentCampaignId, propertyId, overviewStartDate, reportingWindow.endDate))
          : [];
        // A recent window is an optimization, never a claim that older data is final.
        // Recheck all imported dates on the first successful run for each reporting day.
        const historyScope = createHash("sha256").update(JSON.stringify([
          currentCampaignId, connection.id, connection.method, connection.isPrimary,
          getGA4RefreshAttemptScope(c, connection),
        ])).digest("hex");
        const previousHistory = (previousOverview?.campaignBreakdown as any)?.meta?.dailyHistoryRefresh;
        const historyDates = new Set((existingOverviewRows || []).map((row: any) => String(row.date)));
        const expectedHistoryDates = hasCampaignFilter ? getDateRange(overviewStartDate, reportingWindow.endDate) : [];
        const completeHistory = hasCampaignFilter && Array.isArray(existingOverviewRows) &&
          historyDates.size === existingOverviewRows.length && historyDates.size === expectedHistoryDates.length &&
          expectedHistoryDates.every(date => historyDates.has(date)) &&
          existingOverviewRows.every((row: any) => row.campaignId === currentCampaignId && row.propertyId === propertyId &&
            row.isSimulated === false && normalizeGA4InsightsDailyMetricValues(row));
        const canUseRecentWindow = process.env.GA4_INCREMENTAL_REFRESH_ENABLED !== "false" && !opts.includeTargetDraft && completeHistory &&
          previousOverview?.windowStart === overviewStartDate && previousOverview?.windowEnd === reportingWindow.endDate &&
          (previousOverview?.campaignBreakdown as any)?.meta?.distinctUsers?.version === 1 &&
          previousHistory?.version === 1 && previousHistory?.scope === historyScope && previousHistory?.reportingDate === reportingWindow.endDate;
        const recentStartDate = getReportingDateWindow(14, c.reportingTimeZone, now).startDate;
        let storageStartDate = hasCampaignFilter
          ? canUseRecentWindow && recentStartDate > overviewStartDate ? recentStartDate : overviewStartDate
          : /^\d{4}-\d{2}-\d{2}$/.test(configuredImportStartDate)
          ? configuredImportStartDate > reportingWindow.startDate ? configuredImportStartDate : reportingWindow.startDate
          : reportingWindow.startDate;
        if (storageStartDate > reportingWindow.endDate) throw new Error("GA4 daily import starts after the completed-day window");
        const fetchWindow = async (storageStartDate: string) => {
          const overviewDailyTraffic: GA4DailyTrafficCapture | undefined = overviewStartDate === storageStartDate
            ? { campaignId: currentCampaignId } : undefined;
          const initialSeries = await withGA4DailyStage("daily_series", provider.getTimeSeriesData(
            currentCampaignId,
            providerStorage,
            storageStartDate,
            propertyId,
            campaignFilter,
            reportingWindow.endDate,
            String((c as any)?.currency || "").trim().toUpperCase(),
            overviewDailyTraffic,
          ));
          const providerResult = hasCampaignFilter
            ? await (async () => {
                const refreshedConnection = await storage.getGA4Connection(currentCampaignId, propertyId);
                if (!refreshedConnection?.accessToken) throw new Error("GA4 access token is unavailable for daily presence verification");
                return withGA4DailyStage("daily_presence", provider.getTrendsDailyPresenceWithToken(
                  propertyId,
                  String(refreshedConnection.accessToken),
                  storageStartDate,
                  reportingWindow.endDate,
                  campaignFilter,
                  String((c as any)?.currency || "").trim().toUpperCase(),
                  overviewDailyTraffic,
                  initialSeries,
                ));
              })()
            : { dailyRows: initialSeries, presentDates: (Array.isArray(initialSeries) ? initialSeries : []).map((row: any) => String(row?.date || "")) };
          const rows = Array.isArray(providerResult.dailyRows) ? providerResult.dailyRows : [];
          const normalizedRows = rows.map((r: any) => normalizeGA4InsightsDailyMetricValues({
            campaignId: currentCampaignId,
            propertyId,
            date: String(r?.date || "").trim(),
            users: r?.users,
            sessions: r?.sessions,
            engagedSessions: r?.engagedSessions,
            pageviews: r?.pageviews,
            conversions: r?.conversions,
            revenue: r?.revenue ?? 0,
            engagementRate: (r as any)?.engagementRate ?? null,
            revenueMetric: (r as any)?.revenueMetric ?? null,
            isSimulated: false,
          }));
          if (normalizedRows.some((row) => !row)) throw new Error("GA4 returned an invalid daily metric value");
          const toUpsert = normalizedRows as any[];
          if (toUpsert.some((row: any) =>
            !/^\d{4}-\d{2}-\d{2}$/.test(String(row.date || "")) ||
            row.date < storageStartDate ||
            row.date > reportingWindow.endDate
          )) throw new Error("GA4 returned a daily row outside the requested completed-day window");
          const rowsByDate = new Map(toUpsert.map((row: any) => [String(row.date), row]));
          if (rowsByDate.size !== toUpsert.length) throw new Error("GA4 returned duplicate daily rows");
          for (const presentDate of providerResult.presentDates) {
            if (!rowsByDate.has(String(presentDate))) {
              throw new Error("GA4 reported activity for a date without a complete daily metric row");
            }
          }
          const completeRows = getDateRange(storageStartDate, reportingWindow.endDate).map((date) => rowsByDate.get(date) || {
            campaignId: currentCampaignId,
            propertyId,
            date,
            users: 0,
            sessions: 0,
            engagedSessions: 0,
            pageviews: 0,
            conversions: 0,
            revenue: 0,
            engagementRate: 0,
            revenueMetric: null,
            isSimulated: false,
          });

          let overviewSnapshot: any = undefined;
          if (hasCampaignFilter) {
            const expectedDailyConversions = Object.fromEntries([
              ...(Array.isArray(existingOverviewRows) ? existingOverviewRows : []).filter((row: any) => String(row.date) < storageStartDate),
              ...completeRows,
            ].filter((row: any) => String(row.date) >= overviewStartDate && String(row.date) <= reportingWindow.endDate)
              .map((row: any) => [String(row.date), Number(row?.conversions || 0)]));
            const [campaignBreakdown, landingPages] = await Promise.all([
              withGA4DailyStage("overview_campaign_breakdown", provider.getAcquisitionBreakdown(
                currentCampaignId, providerStorage, overviewStartDate, propertyId, 10000, campaignFilter,
                reportingWindow.endDate, false, false, String((c as any)?.currency || "").trim().toUpperCase(), true,
                { ...overviewDailyTraffic, campaignId: currentCampaignId, rollingUsersStartDate: overviewStartDate },
              )),
              withGA4DailyStage("overview_landing_pages", provider.getLandingPagesReport(
                currentCampaignId, providerStorage, overviewStartDate, propertyId, 50, campaignFilter, reportingWindow.endDate, false, expectedDailyConversions,
              )),
            ]);
            const distinctDaily = new Map(campaignBreakdown.meta.distinctUsers?.daily.map(row => [row.date, row.users]));
            if (campaignBreakdown.meta.distinctUsers?.version !== 1 || completeRows.some(row => !distinctDaily.has(String(row.date)))) {
              throw Object.assign(new Error('GA4_DISTINCT_USERS_UNVERIFIED'), { ga4DailyStage: 'overview_users' });
            }
            // Correct only Users; sessions, conversion credits and financial inputs stay unchanged.
            for (const row of completeRows) row.users = distinctDaily.get(String(row.date))!;
            const overviewRowsByDate = new Map(
              (Array.isArray(existingOverviewRows) ? existingOverviewRows : [])
                .filter((row: any) => String(row.date) < storageStartDate)
                .map((row: any) => [String(row.date), row]),
            );
            for (const row of completeRows) overviewRowsByDate.set(String(row.date), row);
            const overviewRows = Array.from(overviewRowsByDate.values()).filter((row: any) =>
              String(row.date) >= overviewStartDate && String(row.date) <= reportingWindow.endDate
            );
            const expected = overviewRows.reduce((totals: any, row: any) => ({
              sessions: totals.sessions + Number(row?.sessions || 0),
              conversions: totals.conversions + Number(row?.conversions || 0),
              revenue: totals.revenue + Number(row?.revenue || 0),
            }), { sessions: 0, conversions: 0, revenue: 0 });
            const conversionEvents = await withGA4DailyStage("overview_conversion_events", provider.getConversionEventsReport(
              currentCampaignId, providerStorage, overviewStartDate, propertyId, 50, campaignFilter,
              reportingWindow.endDate, false, expectedDailyConversions,
            ));
            const campaignCurrency = String((c as any)?.currency || "").trim().toUpperCase();
            const verifiedOverviewCurrency = String(campaignBreakdown?.meta?.currencyCode || "").trim().toUpperCase();
            if (!/^[A-Z]{3}$/.test(campaignCurrency) || verifiedOverviewCurrency !== campaignCurrency) {
              throw Object.assign(new Error("GA4_CURRENCY_UNVERIFIED: GA4 Overview report currency is unverified"), {
                code: "GA4_CURRENCY_UNVERIFIED",
                ga4DailyStage: "overview_campaign_breakdown",
              });
            }
            // Retained legacy daily rows may still have cent precision until repaired.
            // Keep their bounded reconciliation allowance; new imports preserve fractions.
            const revenueRoundingTolerance = overviewRows.length * 0.005 + 1e-9;
            const breakdownTotals = campaignBreakdown?.totals || {};
            const eventTotals = conversionEvents?.totals || {};
            const eventConversionTotal = Number(eventTotals.conversions || 0);
            const eventConversionSource = String((conversionEvents as any)?._reconciliationSource || "unknown")
              .replace(/[^a-z0-9_]/gi, "_");
            const reconciliationMismatches = [
              overviewRows.some(row => Number(row.users) !== distinctDaily.get(String(row.date))) ? "daily_users" : "",
              Number(campaignBreakdown.meta.dailySessions ?? breakdownTotals.sessions ?? 0) !== expected.sessions ? "breakdown_sessions" : "",
              !conversionCreditsMatch(Number(breakdownTotals.conversions || 0), expected.conversions, Math.max(1, overviewRows.length + (campaignBreakdown?.rows?.length || 0))) ? "breakdown_conversions" : "",
              Math.abs(Number(breakdownTotals.revenue || 0) - expected.revenue) > revenueRoundingTolerance ? "breakdown_revenue" : "",
              !conversionCreditsMatch(eventConversionTotal, expected.conversions, Math.max(1, overviewRows.length + (conversionEvents?.rows?.length || 0)))
                ? `event_conversions_${eventConversionSource}_${eventConversionTotal < expected.conversions ? "low" : "high"}`
                : "",
            ].filter(Boolean);
            if (reconciliationMismatches.length > 0) throw Object.assign(
              new Error(`GA4 Overview detail totals do not reconcile with scheduler daily facts: ${reconciliationMismatches.join("+")}`),
              { ga4DailyStage: "overview_reconciliation" },
            );
            overviewSnapshot = {
              windowStart: overviewStartDate,
              windowEnd: reportingWindow.endDate,
              campaignBreakdown: { ...campaignBreakdown, meta: { ...campaignBreakdown.meta,
                dailyHistoryRefresh: { version: 1, scope: historyScope, reportingDate: reportingWindow.endDate },
              } },
              landingPages,
              conversionEvents,
              refreshScope: {
                campaign: Object.fromEntries(["ownerId", "clientId", "status", "ga4CampaignFilter", "currency", "reportingTimeZone"].map((key) => [key, (c as any)[key] ?? null])),
                connection: Object.fromEntries(["id", "propertyId", "importStartDate", "isPrimary"].map((key) => [key, (connection as any)[key] ?? null])),
                previousUpdatedAt: previousOverview?.updatedAt ? new Date(previousOverview.updatedAt).toISOString() : null,
                previousWorkVersion,
                ...(opts.refreshScope ? { work: opts.refreshScope.work } : {}),
              },
            };
          }
          return { completeRows, overviewSnapshot };
        };

        let fetched;
        try {
          fetched = await fetchWindow(storageStartDate);
        } catch (error: any) {
          // Cumulative reports can reveal a correction outside the recent window.
          // Repair the full history once, before any write; keep every existing guard.
          const needsHistoryRepair = error?.ga4DailyStage === "overview_reconciliation" ||
            ["GA4_CONVERSION_EVENT_DAILY_RECONCILIATION_FAILED", "GA4_OVERVIEW_CAMPAIGN_ATTRIBUTION_UNVERIFIED"].includes(error?.message);
          if (!hasCampaignFilter || storageStartDate === overviewStartDate || !needsHistoryRepair) throw error;
          opts.signal?.throwIfAborted();
          await opts.assertWorkOwnership?.();
          storageStartDate = overviewStartDate;
          fetched = await fetchWindow(storageStartDate);
        }
        const { completeRows, overviewSnapshot } = fetched;

        await opts.assertWorkOwnership?.();
        const res = await storage.replaceGA4DailyMetricsWindow(
          currentCampaignId,
          propertyId,
          storageStartDate,
          reportingWindow.endDate,
          completeRows as any,
          overviewSnapshot,
        );
        upserted += Number(res?.replaced || 0);
        propertyIdsProcessed.push(propertyId);
        attempt.status = "success";
      } catch (e: any) {
        attempt.status = "failed";
        failed = true;
        propertyIdsFailed.push(String(connection.propertyId));
        const reason = getGA4DailyFailureReason(e);
        failureReasonsByCampaign[currentCampaignId] = Array.from(new Set([...(failureReasonsByCampaign[currentCampaignId] || []), reason]));
        console.warn(`[GA4 Daily] Refresh failed for campaign ${currentCampaignId}, property ${String(connection.propertyId)}:`, e?.message || e);
        if (opts.refreshScope) throw e;
      } finally {
        attempt.finishedAt = new Date().toISOString();
      }
    }
    if (failed) campaignIdsFailed.push(currentCampaignId);
    else campaignIdsProcessed.push(currentCampaignId);
  }

  console.log(`[GA4 Daily] Refresh done (campaignsProcessed=${campaignIdsProcessed.length}, campaignsFailed=${campaignIdsFailed.length}, rowsUpserted=${upserted})`);
  return { campaignIdsProcessed, campaignIdsSkipped, campaignIdsFailed, propertyIdsProcessed, propertyIdsFailed, rowsUpserted: upserted, reportingDatesByCampaign, failureReasonsByCampaign };
}

export async function runGA4DailyRefreshPipelineForTrigger(trigger: string, opts: GA4DailyRefreshPipelineOptions = {}, parentRun?: Set<string>): Promise<void> {
  const campaignId = String(opts.campaignId || "").trim();
  const requestedStoppedAt = ga4DailySchedulerStatus.stoppedAt;
  if (parentRun && (!(global as any).__ga4DailyRefreshInProgress || parentRun !== alignedCampaignIdsInCurrentRun || !campaignId || !opts.workDueAt)) throw new Error("GA4_REFRESH_WORK_OWNERSHIP_LOST");
  if (campaignId && !opts.workDueAt && process.env.GA4_DURABLE_RECOVERY_ENABLED !== "false" && await storage.isGA4NativeRecoveryEligible(campaignId, { includeFinancialSources: true })) {
    const now = new Date();
    const target = await storage.getCampaign(campaignId);
    const config = { ...getGA4DailySchedulerConfig(), reportingTimeZone: normalizeReportingTimeZone(target?.reportingTimeZone) };
    const date = getLatestCompleteReportingDate(config.reportingTimeZone, now);
    let due = getExpectedScheduledRefreshAt(date, config, now);
    if (due && due > now) due = getExpectedScheduledRefreshAt(addGA4InsightsDateDays(date, -1), config, now);
    // Bootstrap must not replay an older scheduled slot after a newer manual publication.
    if (trigger === "manual" || trigger === "snapshot_bootstrap") due = now;
    if (due) opts = { ...opts, workDueAt: due, refreshFinancialSources: true };
  }
  // Claims are acquired here, never accepted from a caller or request body.
  if (requestedStoppedAt !== ga4DailySchedulerStatus.stoppedAt) throw new Error("GA4_REFRESH_WORK_STOPPED");
  if ("refreshScope" in opts || ("workDueAt" in opts && (!campaignId || !(opts.workDueAt instanceof Date) || !Number.isFinite(opts.workDueAt.getTime()) || opts.workDueAt > new Date()))) {
    throw new Error("GA4_REFRESH_TARGET_SCOPE_CHANGED");
  }
  if (opts.initialImportWorkId && (!opts.workDueAt || process.env.GA4_DURABLE_RECOVERY_ENABLED === "false")) throw new Error("GA4_REFRESH_TARGET_SCOPE_CHANGED");
  if ((global as any).__ga4DailyRefreshInProgress && !parentRun) {
    ga4DailySchedulerStatus.totalSkippedRuns += 1;
    ga4DailySchedulerStatus.lastRunTrigger = trigger;
    ga4DailySchedulerStatus.lastRunStatus = "skipped";
    ga4DailySchedulerStatus.lastSkippedAt = new Date();
    console.log(`[GA4 Daily] Skipping ${trigger} pipeline (already in progress)`);
    return;
  }

  (global as any).__ga4DailyRefreshInProgress = true;
  const completedCampaignIds = parentRun || new Set<string>();
  alignedCampaignIdsInCurrentRun = completedCampaignIds;
  if (!parentRun) campaignIdsInCurrentRun = null;
  if (!parentRun) beginFinancialDailySnapshotRefreshObservation("ga4_daily");
  const startedAtDate = new Date();
  const startedAt = Date.now();
  const schedulerStoppedAt = ga4DailySchedulerStatus.stoppedAt;
  let refreshWriteInput: GA4RefreshWriteInput = {};
  let heartbeat: ReturnType<typeof setTimeout> | undefined;
  let renewal: Promise<void> | undefined;
  let ownershipError: unknown;
  let workCompleted = false;
  let revenueChangeWork = false;
  let scheduleDiscovered = !opts.scheduledWindow;
  let closing = false;
  let attemptFailure: { retryable: boolean; code: string; retryAfterMs?: number } | undefined;
  const controller = opts.workDueAt ? new AbortController() : undefined;
  if (controller) ownedRefreshAborts.add(controller);
  const deadline = controller ? setTimeout(() => controller.abort(new Error("GA4_REFRESH_WORK_DEADLINE_EXCEEDED")), 900_000) : undefined;
  const checkOwnership = async () => {
    if (!refreshWriteInput.refreshScope) return;
    const scope = refreshWriteInput.refreshScope;
    if (ownershipError) throw ownershipError;
    if (closing || schedulerStoppedAt !== ga4DailySchedulerStatus.stoppedAt || completedCampaignIds !== alignedCampaignIdsInCurrentRun || Date.now() - startedAt >= 900_000) {
      throw new Error("GA4_REFRESH_WORK_OWNERSHIP_LOST");
    }
    const renewed = await storage.updateGA4RefreshWorkLease(scope.campaignId, scope.ownerId, scope.work.id, scope.work.leaseToken, "renew", 120_000);
    if (!renewed) throw new Error("GA4_REFRESH_WORK_OWNERSHIP_LOST");
    const target = await storage.getCampaign(scope.campaignId);
    if (!target || getLatestCompleteReportingDate(target.reportingTimeZone, opts.initialImportWorkId ? opts.workDueAt : undefined) !== scope.reportingDate) throw new Error("GA4_REFRESH_TARGET_SCOPE_CHANGED");
    const [revenue, spend] = await Promise.all([storage.getRevenueSources(scope.campaignId), storage.getSpendSources(scope.campaignId)]);
    if (opts.initialImportWorkId && [...revenue, ...spend].some(source => source.isActive !== false)) throw new Error("GA4_REFRESH_SOURCE_OWNERSHIP_NOT_INTEGRATED");
    if (!opts.initialImportWorkId && !await storage.isGA4NativeRecoveryEligible(scope.campaignId, { includeFinancialSources: true, ...(opts.revenueChange ? { revenueChange: true } : {}) })) throw new Error("GA4_REFRESH_TARGET_SCOPE_CHANGED");
  };
  const scheduleHeartbeat = () => {
    heartbeat = setTimeout(() => {
      renewal = checkOwnership().catch(error => { ownershipError = error; controller?.abort(error); }).finally(() => {
        if (!closing && !ownershipError) scheduleHeartbeat();
      });
    }, 30_000);
    heartbeat.unref?.();
  };
  const alignedRefreshFailures: Array<{ campaignId: string; stage: string }> = [];
  if (!parentRun) {
  ga4DailySchedulerStatus.totalRuns += 1;
  if (trigger === "startup") ga4DailySchedulerStatus.totalStartupRuns += 1;
  else if (trigger === "scheduled") ga4DailySchedulerStatus.totalScheduledRuns += 1;
  else if (trigger === "manual") ga4DailySchedulerStatus.totalManualRuns += 1;
  else if (trigger === "snapshot_bootstrap") ga4DailySchedulerStatus.totalSnapshotBootstrapRuns += 1;
  ga4DailySchedulerStatus.lastRunStartedAt = startedAtDate;
  ga4DailySchedulerStatus.lastRunFinishedAt = null;
  ga4DailySchedulerStatus.lastRunTrigger = trigger;
  ga4DailySchedulerStatus.lastRunStatus = "running";
  }
  console.log(`[GA4 Daily] Pipeline starting (trigger=${trigger}${campaignId ? `, campaignId=${campaignId}` : ""})`);
  try {
    await withGA4DailyStage("owned_pipeline", (async () => {
    const targets = filterActiveSchedulerCampaigns(campaignId ? [await storage.getCampaign(campaignId)].filter(Boolean) as any[] : await storage.getCampaigns(), opts.initialImportWorkId ? campaignId : "")
      .filter(target => !opts.scheduledWindow || getNextGA4DailyRunAt(opts.scheduledWindow.after, {
        ...getGA4DailySchedulerConfig(), reportingTimeZone: normalizeReportingTimeZone(target.reportingTimeZone),
      }) <= opts.scheduledWindow.through);
    scheduleDiscovered = true;
    if (!parentRun) campaignIdsInCurrentRun = new Set(targets.map(target => target.id));
    if (opts.scheduledWindow && !targets.length) return;
    const nativeRecoveryTargets = new Set<string>();
    const ordinaryWriteInputs = new Map<string, GA4RefreshWriteInput>();
    const writeInputFor = (id: string): GA4RefreshWriteInput => refreshWriteInput.refreshScope ? refreshWriteInput : ordinaryWriteInputs.get(id) || {};
    if (opts.workDueAt) {
      const target = targets[0];
      if (!target || !target.ownerId || !parseGA4CampaignFilter(target.ga4CampaignFilter)?.length) throw new Error("GA4_REFRESH_TARGET_SCOPE_CHANGED");
      // Initial imports remain native-only; ongoing recovery accepts only integrated source families.
      const [revenue, spend] = await Promise.all([storage.getRevenueSources(campaignId), storage.getSpendSources(campaignId)]);
      if (opts.initialImportWorkId && [...revenue, ...spend].some(source => source.isActive !== false)) throw new Error("GA4_REFRESH_SOURCE_OWNERSHIP_NOT_INTEGRATED");
      if (!opts.initialImportWorkId && !await storage.isGA4NativeRecoveryEligible(campaignId, { includeFinancialSources: true, ...(opts.revenueChange ? { revenueChange: true } : {}) })) throw new Error("GA4_REFRESH_TARGET_SCOPE_CHANGED");
      const reportingDate = getLatestCompleteReportingDate(target.reportingTimeZone, opts.initialImportWorkId ? opts.workDueAt : startedAtDate);
      const work = opts.initialImportWorkId
        ? await storage.getGA4InitialImportWork(campaignId, target.ownerId, opts.initialImportWorkId)
        : await storage.ensureGA4RefreshWork(campaignId, target.ownerId, opts.workDueAt, reportingDate, { suppressAlerts: opts.suppressAlerts === true, ...(opts.revenueChange ? { revenueChange: true } : {}) });
      if (!work) throw new Error("GA4_REFRESH_WORK_OWNERSHIP_LOST");
      if (opts.initialImportWorkId && (work.reportingDate !== reportingDate || work.dueAt.getTime() !== opts.workDueAt.getTime())) throw new Error("GA4_REFRESH_TARGET_SCOPE_CHANGED");
      if (work.status === "completed") {
        if (opts.initialImportWorkId) return;
        const saved = await storage.getExecutiveSummaryDailyComparisonData(campaignId, reportingDate, reportingDate);
        if (parseGA4AlignedRefreshMarker(saved.current?.notes, reportingDate)) completedCampaignIds.add(campaignId);
        return;
      }
      opts = { ...opts, suppressAlerts: work.suppressAlerts };
      const claimed = await storage.claimGA4RefreshWork(campaignId, target.ownerId, work.id, 120_000);
      if (!claimed?.leaseToken) throw new Error("GA4_REFRESH_WORK_OWNERSHIP_LOST");
      refreshWriteInput = { refreshScope: { campaignId, ownerId: target.ownerId, reportingDate, work: { id: work.id, leaseToken: claimed.leaseToken } } };
      revenueChangeWork = opts.revenueChange === true && (work.scope as any)?.kind === "revenue_change";
      scheduleHeartbeat();
      if (revenueChangeWork) console.log("[GA4 Daily] Revenue publication timing", JSON.stringify({ campaignId, workId: work.id, stage: "work_claimed", elapsedMs: Date.now() - startedAt }));
    }
    if (opts.initialImportWorkId) {
      await checkOwnership();
      const imported = await refreshAllGA4DailyMetrics({ campaignId, includeTargetDraft: true, ...refreshWriteInput,
        assertWorkOwnership: checkOwnership, signal: controller?.signal }, opts.workDueAt);
      const failure = getGA4DailyRefreshFailure(imported, campaignId);
      if (failure) throw new Error(failure);
      await checkOwnership();
      if (process.env.GA4_INITIAL_IMPORT_VERIFICATION_ENABLED === 'true') {
        await withGA4DailyStage('initial_import_verification', verifyGA4InitialImport(storage, refreshWriteInput.refreshScope!, checkOwnership, controller?.signal), controller?.signal);
      }
      if (heartbeat) clearTimeout(heartbeat);
      closing = true;
      await renewal;
      if (ownershipError) throw ownershipError;
      const scope = refreshWriteInput.refreshScope!;
      const completed = await storage.updateGA4RefreshWorkLease(campaignId, scope.ownerId, scope.work.id, scope.work.leaseToken, "complete_initial_import");
      if (!completed) throw new Error("GA4_REFRESH_WORK_OWNERSHIP_LOST");
      workCompleted = true;
      return;
    }
    for (const target of targets) {
      if (!campaignId && trigger === "scheduled" && process.env.GA4_DURABLE_RECOVERY_ENABLED !== "false" && await storage.isGA4NativeRecoveryEligible(target.id, { includeFinancialSources: true })) {
        nativeRecoveryTargets.add(target.id);
        continue;
      }
      if (!refreshWriteInput.refreshScope) {
        // Rollback/unsupported configurations retire old tokens before using the ordinary path.
        await storage.retireGA4RefreshWork(target.id);
        ordinaryWriteInputs.set(target.id, { publicationVersion: { campaignId: target.id, version: await storage.getGA4PublicationVersion(target.id) } });
      }
      await checkOwnership();
      alignedRefreshByCampaign.delete(target.id);
      await storage.invalidateExecutiveSummaryDailySnapshotAlignment(target.id, getLatestCompleteReportingDate(target.reportingTimeZone, startedAtDate), writeInputFor(target.id));
    }
    const refreshFinancialSources = Boolean(refreshWriteInput.refreshScope) || (trigger === "scheduled" && !campaignId)
      || (["snapshot_bootstrap", "manual"].includes(trigger) && Boolean(campaignId) && opts.refreshFinancialSources === true);
    let savedRevenueRefresh: GA4DailyRefreshResult | undefined;
    let savedOverviewCompletedAt: string | undefined;
    if (revenueChangeWork && refreshWriteInput.refreshScope) {
      // A revenue edit changes normalized financial inputs, not the already imported GA4 facts.
      // Reuse a reconciled saved import for the exact selection, retaining its actual coverage date.
      const target = targets[0];
      const connections = (await storage.getGA4Connections(campaignId, { migrateLegacyTokens: false }))
        .filter(connection => connection.isActive !== false && String(connection.propertyId || "").trim());
      const connection = connections.length === 1 ? connections[0] : undefined;
      const window = connection && resolveGA4ImportToDateWindow(connection.importStartDate, target.reportingTimeZone, startedAtDate);
      if (connection && window && window.endDate === refreshWriteInput.refreshScope.reportingDate) {
        const overview = await storage.getGA4OverviewSnapshot(campaignId, String(connection.propertyId));
        const history = (overview?.campaignBreakdown as any)?.meta?.dailyHistoryRefresh;
        const historyScope = createHash("sha256").update(JSON.stringify([
          campaignId, connection.id, connection.method, connection.isPrimary, getGA4RefreshAttemptScope(target, connection),
        ])).digest("hex");
        const updatedAt = new Date(overview?.updatedAt || "");
        if (overview?.campaignId === campaignId && overview.propertyId === connection.propertyId &&
            overview.windowStart === window.startDate && overview.windowEnd >= window.startDate && overview.windowEnd <= window.endDate &&
            history?.version === 1 && history.scope === historyScope && history.reportingDate === overview.windowEnd &&
            Number.isFinite(updatedAt.getTime()) && updatedAt <= startedAtDate &&
            getLatestCompleteReportingDate(target.reportingTimeZone, updatedAt) === overview.windowEnd) {
          const rows = await storage.getGA4DailyMetrics(campaignId, String(connection.propertyId), window.startDate, overview.windowEnd);
          const totals = await getCampaignMetricTotals(campaignId, true, true);
          if (rows.length > 0 && rows.every(row => row.isSimulated === false && normalizeGA4InsightsDailyMetricValues(row)) &&
              totals?.ga4FinancialSource === "persisted_overview" && totals.ga4Available === true &&
              totals.ga4RevenueAvailable === true && totals.financialConversionsAvailable === true &&
              totals.revenueAvailable === true && totals.spendAvailable === true &&
              totals.revenueBreakdownAvailable === true && totals.spendBreakdownAvailable === true) {
            await checkOwnership();
            savedOverviewCompletedAt = updatedAt.toISOString();
            savedRevenueRefresh = { campaignIdsProcessed: [campaignId], campaignIdsSkipped: [], campaignIdsFailed: [],
              propertyIdsProcessed: [String(connection.propertyId)], propertyIdsFailed: [], rowsUpserted: 0,
              reportingDatesByCampaign: { [campaignId]: window.endDate } };
          }
        }
      }
    }
    if (revenueChangeWork) console.log("[GA4 Daily] Revenue publication timing", JSON.stringify({ campaignId, workId: refreshWriteInput.refreshScope?.work.id, stage: "inputs_checked", elapsedMs: Date.now() - startedAt, savedInputs: Boolean(savedRevenueRefresh) }));
    const recomputeEvidence = {
      campaignIdsProcessed: [] as string[], campaignIdsSkipped: [] as string[], campaignIdsFailed: [] as string[],
      kpiIdsUpdated: [] as string[], kpiIdsSkipped: [] as string[], kpiIdsFailed: [] as string[],
      benchmarkIdsUpdated: [] as string[], benchmarkIdsSkipped: [] as string[], benchmarkIdsFailed: [] as string[],
    };
    const refreshFailures: string[] = [];
    const executiveSummarySnapshotFailures: string[] = [];
    const publishRefresh = async (refreshResult: GA4DailyRefreshResult) => {
      if (revenueChangeWork) console.log("[GA4 Daily] Revenue publication timing", JSON.stringify({ campaignId, workId: refreshWriteInput.refreshScope?.work.id, stage: "inputs_ready", elapsedMs: Date.now() - startedAt }));
      await checkOwnership();
      const refreshFailure = getGA4DailyRefreshFailure(refreshResult, campaignId);
      if (refreshFailure) refreshFailures.push(refreshFailure);
      if (campaignId && refreshFailure) throw new Error(refreshFailure);
      const recomputedCampaignIds: string[] = [];
      for (const processedCampaignId of refreshResult.campaignIdsProcessed) {
        // Do not overwrite current values/history after this campaign's financial-source refresh failed.
        if (refreshFinancialSources) {
          const sourceRefresh = getFinancialDailySnapshotRefreshEvidence("financial_sources", processedCampaignId);
          if (!sourceRefresh || sourceRefresh.reportingDate !== refreshResult.reportingDatesByCampaign[processedCampaignId] ||
              sourceRefresh.status !== "success" || sourceRefresh.failures.length > 0 ||
              !(Date.parse(sourceRefresh.completedAt || "") >= startedAt)) {
            alignedRefreshFailures.push({ campaignId: processedCampaignId, stage: "financial_sources_refresh_failed" });
            console.warn(`[GA4 Daily] Skipping KPI/Benchmark recompute for campaign ${processedCampaignId}: financial-source refresh did not succeed in this run`);
            continue;
          }
        }
        await checkOwnership();
        const recomputeResult = await runGA4DailyKPIAndBenchmarkJobs({ campaignId: processedCampaignId, suppressAlerts: true, useSavedOverview: true, ...writeInputFor(processedCampaignId) });
        await checkOwnership();
        for (const key of Object.keys(recomputeEvidence) as Array<keyof typeof recomputeEvidence>) {
          recomputeEvidence[key].push(...recomputeResult[key]);
        }
        const recomputeFailure = getGA4DailyRecomputeFailure(recomputeResult, true);
        if (recomputeFailure) {
          alignedRefreshFailures.push({ campaignId: processedCampaignId, stage: "kpi_benchmark_recompute_failed" });
          console.warn(`[GA4 Daily] KPI/Benchmark recompute failed for campaign ${processedCampaignId}: ${recomputeFailure}`);
        } else {
          recomputedCampaignIds.push(processedCampaignId);
        }
      }
      ga4DailySchedulerStatus.lastRecomputeRecordedAt = new Date();
      ga4DailySchedulerStatus.lastRecomputeEvidence = {
        campaignIdsProcessed: hashEvidenceIds(recomputeEvidence.campaignIdsProcessed),
        campaignIdsSkipped: hashEvidenceIds(recomputeEvidence.campaignIdsSkipped),
        campaignIdsFailed: hashEvidenceIds(recomputeEvidence.campaignIdsFailed),
        kpiIdsUpdated: hashEvidenceIds(recomputeEvidence.kpiIdsUpdated),
        kpiIdsSkipped: hashEvidenceIds(recomputeEvidence.kpiIdsSkipped),
        kpiIdsFailed: hashEvidenceIds(recomputeEvidence.kpiIdsFailed),
        benchmarkIdsUpdated: hashEvidenceIds(recomputeEvidence.benchmarkIdsUpdated),
        benchmarkIdsSkipped: hashEvidenceIds(recomputeEvidence.benchmarkIdsSkipped),
        benchmarkIdsFailed: hashEvidenceIds(recomputeEvidence.benchmarkIdsFailed),
      };
      console.log(`[GA4 Daily] KPI/Benchmark recompute result ${JSON.stringify(recomputeEvidence)}`);
      if (revenueChangeWork) console.log("[GA4 Daily] Revenue publication timing", JSON.stringify({ campaignId, workId: refreshWriteInput.refreshScope?.work.id, stage: "recompute_complete", elapsedMs: Date.now() - startedAt }));

      const completedAt = new Date().toISOString();
      const alignedSnapshotCampaignIds: string[] = [];
      for (const processedCampaignId of recomputedCampaignIds) {
        await checkOwnership();
        const reportingDate = refreshResult.reportingDatesByCampaign[processedCampaignId] || "";
        recordFinancialDailySnapshotRefreshEvidence("ga4_daily", {
          campaignId: processedCampaignId,
          reportingDate,
          status: "success",
          completedAt: savedOverviewCompletedAt || completedAt,
          ...(savedRevenueRefresh ? { basis: "saved_inputs" as const } : {}),
          failures: [],
        });
        try {
          const writeResult = await writeFinancialDailySnapshotIfReady({ campaignId: processedCampaignId, reportingDate, ...writeInputFor(processedCampaignId) });
          console.log(`[GA4 Daily] Financial snapshot ${writeResult.status} for campaign ${processedCampaignId}${writeResult.reasons.length > 0 ? ` (${writeResult.reasons.join(", ")})` : ""}`);
          if (writeResult.status === "written") alignedSnapshotCampaignIds.push(processedCampaignId);
          else alignedRefreshFailures.push({ campaignId: processedCampaignId, stage: `financial_snapshot_${writeResult.status}` });
        } catch (error: any) {
          if (refreshWriteInput.refreshScope) throw error;
          alignedRefreshFailures.push({ campaignId: processedCampaignId, stage: "financial_snapshot_failed" });
          console.warn(`[GA4 Daily] Financial snapshot write failed for campaign ${processedCampaignId}:`, error?.message || error);
        }
      }
      if (revenueChangeWork) console.log("[GA4 Daily] Revenue publication timing", JSON.stringify({ campaignId, workId: refreshWriteInput.refreshScope?.work.id, stage: "financial_snapshot_complete", elapsedMs: Date.now() - startedAt }));
      const alignedAggregateSnapshotCampaignIds: string[] = [];
      for (const processedCampaignId of alignedSnapshotCampaignIds) {
        await checkOwnership();
        if (await recordCampaignMetrics(processedCampaignId, { allowScheduledGA4: true, ...writeInputFor(processedCampaignId) })) {
          alignedAggregateSnapshotCampaignIds.push(processedCampaignId);
        } else {
          alignedRefreshFailures.push({ campaignId: processedCampaignId, stage: "aggregate_snapshot_failed" });
        }
      }

      if (revenueChangeWork) console.log("[GA4 Daily] Revenue publication timing", JSON.stringify({ campaignId, workId: refreshWriteInput.refreshScope?.work.id, stage: "aggregate_snapshot_complete", elapsedMs: Date.now() - startedAt }));
      const executiveSummaryCapturedCampaignIds: string[] = [];
      if (executiveSummarySnapshotBaseUrl) {
        for (const processedCampaignId of alignedAggregateSnapshotCampaignIds) {
          await checkOwnership();
          const captured = await captureExecutiveSummarySnapshot(executiveSummarySnapshotBaseUrl, processedCampaignId, ...("refreshScope" in refreshWriteInput ? [{ ...refreshWriteInput, signal: controller?.signal }] : []));
          if (captured) executiveSummaryCapturedCampaignIds.push(processedCampaignId);
          else {
            executiveSummarySnapshotFailures.push(processedCampaignId);
            alignedRefreshFailures.push({ campaignId: processedCampaignId, stage: "executive_snapshot_failed" });
          }
        }
        ga4DailySchedulerStatus.lastExecutiveSummarySnapshotRequestedAt = new Date();
        ga4DailySchedulerStatus.lastExecutiveSummarySnapshotRequestFailures = hashEvidenceIds(executiveSummarySnapshotFailures);
      }
      if (revenueChangeWork) console.log("[GA4 Daily] Revenue publication timing", JSON.stringify({ campaignId, workId: refreshWriteInput.refreshScope?.work.id, stage: "executive_snapshot_complete", elapsedMs: Date.now() - startedAt }));
      if (opts.suppressAlerts && refreshWriteInput.refreshScope && executiveSummaryCapturedCampaignIds.includes(campaignId)) {
        await checkOwnership();
        const scope = refreshWriteInput.refreshScope;
        if (heartbeat) clearTimeout(heartbeat);
        closing = true;
        await renewal;
        const completed = await storage.updateGA4RefreshWorkLease(scope.campaignId, scope.ownerId, scope.work.id, scope.work.leaseToken,
          "complete_without_alerts", 120_000, new Date().toISOString());
        if (!completed) throw new Error("GA4_REFRESH_WORK_OWNERSHIP_LOST");
        workCompleted = true;
      }
      if (!opts.suppressAlerts && (!campaignId || trigger === "snapshot_bootstrap" || refreshWriteInput.refreshScope)) {
        const alignedAlertCampaignIds: string[] = [];
        for (const processedCampaignId of executiveSummaryCapturedCampaignIds) {
          const providerCoverageThroughDate = refreshResult.reportingDatesByCampaign[processedCampaignId];
          if (!providerCoverageThroughDate) continue;
          try {
            await checkOwnership();
            await checkGA4PerformanceAlertsForCampaign(processedCampaignId, providerCoverageThroughDate, writeInputFor(processedCampaignId));
            await checkOwnership();
            await checkGA4BenchmarkPerformanceAlertsForCampaign(processedCampaignId, providerCoverageThroughDate, writeInputFor(processedCampaignId));
            alignedAlertCampaignIds.push(processedCampaignId);
          } catch (e: any) {
            if (refreshWriteInput.refreshScope) throw e;
            alignedRefreshFailures.push({ campaignId: processedCampaignId, stage: "campaign_alerts_failed" });
            console.warn(`[GA4 Daily] Campaign-scoped alert check failed for ${processedCampaignId}:`, e?.message || e);
          }
        }
        if (revenueChangeWork) console.log("[GA4 Daily] Revenue publication timing", JSON.stringify({ campaignId, workId: refreshWriteInput.refreshScope?.work.id, stage: "alerts_complete", elapsedMs: Date.now() - startedAt }));
        const alignedCompletedAt = new Date().toISOString();
        for (const processedCampaignId of alignedAlertCampaignIds) {
          const reportingDate = refreshResult.reportingDatesByCampaign[processedCampaignId];
          try {
            await checkOwnership();
            if (refreshWriteInput.refreshScope) {
              const scope = refreshWriteInput.refreshScope;
              if (heartbeat) clearTimeout(heartbeat);
              closing = true;
              await renewal;
              const completed = await storage.updateGA4RefreshWorkLease(scope.campaignId, scope.ownerId, scope.work.id, scope.work.leaseToken, "complete", 120_000, alignedCompletedAt);
              if (!completed) throw new Error("GA4_REFRESH_WORK_OWNERSHIP_LOST");
              workCompleted = true;
            } else {
              const persisted = await storage.markExecutiveSummaryDailySnapshotAligned(processedCampaignId, reportingDate, alignedCompletedAt, writeInputFor(processedCampaignId));
              if (!persisted) throw new Error("Executive Summary daily snapshot was not found");
            }
            alignedRefreshByCampaign.set(processedCampaignId, { reportingDate, completedAt: alignedCompletedAt });
            completedCampaignIds.add(processedCampaignId);
          } catch (e: any) {
            if (refreshWriteInput.refreshScope) throw e;
            alignedRefreshFailures.push({ campaignId: processedCampaignId, stage: "report_readiness_persist_failed" });
            console.warn(`[GA4 Daily] Report-readiness persistence failed for campaign ${processedCampaignId}:`, e?.message || e);
          }
        }
      }
    };
    const finishEachCampaign = trigger === "scheduled" && !campaignId;
    const finishedCampaignIds = new Set<string>();
    if (savedRevenueRefresh) {
      recordFinancialDailySnapshotRefreshEvidence("financial_sources", { campaignId,
        reportingDate: refreshWriteInput.refreshScope!.reportingDate, status: "success", basis: "saved_inputs",
        completedAt: new Date().toISOString(), failures: [] });
    } else if (refreshFinancialSources && refreshWriteInput.refreshScope) {
      const [revenue, spend] = await Promise.all([storage.getRevenueSources(campaignId, "ga4"), storage.getSpendSources(campaignId, "ga4")]);
      if ([...revenue, ...spend].some(source => source.isActive !== false) || await storage.getPendingFivetranSpendSource(campaignId)) {
        const financial = await runDailyAutoRefreshOnce(trigger === "scheduled" ? "scheduled" : "manual", { campaignId, financialSourcesOnly: true, deferDownstream: true, ...refreshWriteInput });
        await checkOwnership();
        if (!financial || getAutoRefreshRunFailure(financial)) throw new Error("GA4_FINANCIAL_REFRESH_INCOMPLETE");
      } else {
        recordFinancialDailySnapshotRefreshEvidence("financial_sources", { campaignId, reportingDate: refreshWriteInput.refreshScope.reportingDate,
          status: "success", completedAt: new Date().toISOString(), failures: [] });
      }
    } else if (refreshFinancialSources) {
      const financialRefresh = await runDailyAutoRefreshOnce(trigger === "scheduled" ? "scheduled" : "manual", {
        financialSourcesOnly: true,
        deferDownstream: true,
        excludeCampaignIds: Array.from(nativeRecoveryTargets),
        ...(opts.scheduledWindow ? { campaignIds: targets.map(target => target.id) } : {}),
        ...(campaignId ? { campaignId } : {}),
        ...(finishEachCampaign ? { campaignConcurrency: 2, onCampaignRefreshed: async (id: string) => {
          if (finishedCampaignIds.has(id) || !targets.some(target => target.id === id)) return;
          finishedCampaignIds.add(id);
          try {
            if (!nativeRecoveryTargets.has(id)) {
              ordinaryWriteInputs.set(id, { publicationVersion: { campaignId: id, version: await storage.getGA4PublicationVersion(id) } });
              await publishRefresh(await refreshAllGA4DailyMetrics({ campaignId: id }));
            }
          } catch (error: any) {
            alignedRefreshFailures.push({ campaignId: id, stage: "campaign_pipeline_failed" });
            console.warn(`[GA4 Daily] Campaign pipeline failed for ${id}:`, error?.message || error);
          }
        } } : {}),
      });
      if (!financialRefresh) throw new Error("Financial source refresh did not start");
      const financialRefreshFailure = getAutoRefreshRunFailure(financialRefresh);
      if (financialRefreshFailure) {
        console.warn(`[GA4 Daily] Financial source refresh was incomplete; affected campaigns will fail the aligned snapshot gate: ${financialRefreshFailure}`);
      }
      // The ordinary financial runner has released its guard. Owned attempts must not nest inside it.
      const ownedTargets = Array.from(nativeRecoveryTargets);
      let nextOwnedTarget = 0;
      await Promise.all(Array.from({ length: 2 }, async () => {
        while (nextOwnedTarget < ownedTargets.length) {
          const id = ownedTargets[nextOwnedTarget++];
          try {
            const target = targets.find(target => target.id === id)!;
            const config = { ...getGA4DailySchedulerConfig(), reportingTimeZone: normalizeReportingTimeZone(target.reportingTimeZone) };
            const dueThrough = opts.scheduledWindow?.through || startedAtDate;
            const date = getLatestCompleteReportingDate(config.reportingTimeZone, dueThrough);
            let due = getExpectedScheduledRefreshAt(date, config, dueThrough);
            if (due && due > dueThrough) due = getExpectedScheduledRefreshAt(addGA4InsightsDateDays(date, -1), config, dueThrough);
            if (!due || due > startedAtDate) throw new Error("GA4_REFRESH_TARGET_SCOPE_CHANGED");
            await runGA4DailyRefreshPipelineForTrigger("scheduled", { campaignId: id, workDueAt: due, refreshFinancialSources: true }, completedCampaignIds);
          } catch (error: any) {
            alignedRefreshFailures.push({ campaignId: id, stage: "campaign_pipeline_failed" });
            console.warn(`[GA4 Daily] Owned campaign pipeline failed for ${id}:`, error?.message || error);
          }
        }
      }));
    }
    if (!finishEachCampaign && !refreshWriteInput.refreshScope) {
      for (const target of targets) ordinaryWriteInputs.set(target.id, {
        publicationVersion: { campaignId: target.id, version: await storage.getGA4PublicationVersion(target.id) },
      });
    }
    if (!finishEachCampaign) await publishRefresh(savedRevenueRefresh || await refreshAllGA4DailyMetrics({ campaignId, ...refreshWriteInput,
      ...(refreshWriteInput.refreshScope ? { assertWorkOwnership: checkOwnership, signal: controller?.signal } : {}),
    }));
    const refreshFailure = refreshFailures.join("; ") || null;
    if (!opts.scheduledWindow && !opts.suppressAlerts && !campaignId && !refreshFailure && alignedRefreshFailures.length === 0) {
      try { await checkPerformanceAlerts(); } catch (e: any) {
        console.warn("[GA4 Daily] KPI alert check failed:", e?.message || e);
      }
      try { await checkBenchmarkPerformanceAlerts(); } catch (e: any) {
        console.warn("[GA4 Daily] Benchmark alert check failed:", e?.message || e);
      }
    } else if (!opts.suppressAlerts && !campaignId && (refreshFailure || alignedRefreshFailures.length > 0)) {
      console.warn(`[GA4 Daily] Skipping global alert sweeps because ${refreshFailure || `${alignedRefreshFailures.length} campaign stage(s) failed`}`);
    }
    if (refreshFailure || alignedRefreshFailures.length > 0) {
      throw new Error(refreshFailure || `Aligned GA4 publication failed for ${alignedRefreshFailures.length} campaign stage(s)`);
    }
    })(), controller?.signal);
  } catch (e: any) {
    if (!scheduleDiscovered) e.ga4ScheduleDiscoveryFailed = true;
    const message = String(e?.message || "");
    const transient = /GA4_TRANSIENT_ERROR|GA4_TEMPORARY_UNAVAILABLE|timeout|WORK_DEADLINE_EXCEEDED|WORK_STOPPED|\b(40001|40P01|53300|57014|57P0[123]|ECONNRESET|ECONNREFUSED|ETIMEDOUT)\b/i.test(`${message} ${e?.code || ""} ${e?.cause?.code || ""}`);
    const initialVerificationFailure = opts.initialImportWorkId && /^GA4_INITIAL_VERIFICATION_(DIFFERENCE|UNVERIFIED|INPUT_CHANGED)$/.test(message);
    attemptFailure = { retryable: transient || Boolean(initialVerificationFailure), code: initialVerificationFailure ? message : transient ? "GA4_TRANSIENT_ERROR" : getGA4DailyFailureReason(e),
      ...(e?.retryAfterMs !== undefined ? { retryAfterMs: e.retryAfterMs, code: "GA4_PROVIDER_BACKOFF" } : {}) };
    if (!parentRun && completedCampaignIds === alignedCampaignIdsInCurrentRun) {
      ga4DailySchedulerStatus.lastRunStatus = "failed";
      ga4DailySchedulerStatus.lastErrorTime = new Date();
      ga4DailySchedulerStatus.lastError = e?.message || String(e);
    }
    throw e;
  } finally {
    closing = true;
    if (deadline) clearTimeout(deadline);
    controller?.abort(new Error("GA4_REFRESH_WORK_CLOSED"));
    if (controller) ownedRefreshAborts.delete(controller);
    if (heartbeat) clearTimeout(heartbeat);
    try { await withGA4DailyStage("lease_cleanup", renewal || Promise.resolve(), undefined, 12_000); }
    catch { console.warn("[GA4 Daily] Lease renewal cleanup exceeded its wait; the database lease remains authoritative"); }
    if (refreshWriteInput.refreshScope && !workCompleted) {
      const scope = refreshWriteInput.refreshScope;
      try { await withGA4DailyStage("lease_release", storage.updateGA4RefreshWorkLease(scope.campaignId, scope.ownerId, scope.work.id, scope.work.leaseToken, "release", 120_000, undefined, attemptFailure || { retryable: false, code: "GA4_PUBLICATION_INCOMPLETE" }), undefined, 12_000); }
      catch { console.warn("[GA4 Daily] Work release failed; its database lease will expire"); }
    }
    if (!parentRun && completedCampaignIds === alignedCampaignIdsInCurrentRun) {
      ga4DailySchedulerStatus.lastAlignedRefreshFailures = alignedRefreshFailures.map(({ campaignId, stage }) => ({
        campaignIdHash: hashEvidenceIds([campaignId])[0],
        stage,
      }));
      (global as any).__ga4DailyRefreshInProgress = false;
      ga4DailySchedulerStatus.lastRunFinishedAt = new Date();
      if (ga4DailySchedulerStatus.lastRunStatus === "running") {
        ga4DailySchedulerStatus.lastRunStatus = "success";
        ga4DailySchedulerStatus.lastError = null;
      }
    }
    console.log(`[GA4 Daily] Pipeline done (trigger=${trigger}, elapsedSeconds=${Math.round((Date.now() - startedAt) / 1000)})`);
    if (revenueChangeWork) console.log("[GA4 Daily] Revenue publication timing", JSON.stringify({ campaignId, workId: refreshWriteInput.refreshScope?.work.id, stage: "pipeline_finished", elapsedMs: Date.now() - startedAt, completed: workCompleted }));
  }
}

export async function runGA4DailyRefreshPipelineForCampaignNow(campaignId: string): Promise<"completed" | "skipped"> {
  const normalizedCampaignId = String(campaignId || "").trim();
  if (!normalizedCampaignId) throw new Error("campaignId is required");
  if ((global as any).__ga4DailyRefreshInProgress) return "skipped";
  await runGA4DailyRefreshPipelineForTrigger("manual", {
    campaignId: normalizedCampaignId,
    suppressAlerts: true,
    refreshFinancialSources: true,
  });
  return "completed";
}

const getGA4DailyFailureReason = (error: any) => {
  const stage = String(error?.ga4DailyStage || "unknown").replace(/[^a-z0-9_-]/gi, "_");
  const message = String(error?.message || error || "");
  if (error?.code === "GA4_TRANSIENT_ERROR") return `${stage}:GA4_TRANSIENT_ERROR`;
  if (error?.code === SHOPIFY_CAMPAIGN_WINDOW_ERROR_CODE) return `${stage}:${SHOPIFY_CAMPAIGN_WINDOW_ERROR_CODE}`;
  const knownCode = [
    "TOKEN_EXPIRED", "NO_GA4_CONNECTION", "GA4_CURRENCY_UNVERIFIED",
    "GA4_DATA_QUALITY_UNAVAILABLE", "GA4_FINANCIAL_REFRESH_INCOMPLETE", "GA4_REFRESH_FINANCIAL_MAPPING_INCOMPLETE",
    "GA4_API_PAGINATION_INCOMPLETE", "GA4_CONVERSION_EVENT_PROVIDER_VALUE_UNSAFE",
    "GA4_CONVERSION_EVENT_DAILY_RECONCILIATION_FAILED", "GA4_CONVERSION_EVENT_REVENUE_METRIC_MISMATCH",
    "GA4_CONVERSION_EVENT_LIMIT_EXCEEDED", "GA4_CONVERSION_EVENT_EXPECTED_DAILY_VALUES_UNSAFE",
  ].find((code) => message.includes(code));
  if (knownCode) return `${stage}:${knownCode}`;
  if (message.includes("do not reconcile")) {
    const mismatches = message.match(/facts:\s*([a-z_+]+)/i)?.[1];
    return `${stage}:GA4_OVERVIEW_RECONCILIATION_FAILED${mismatches ? `:${mismatches}` : ""}`;
  }
  const providerStatus = message.match(/\"status\"\s*:\s*\"([A-Z_]+)\"/i)?.[1];
  if (providerStatus) {
    const issue = /incompatib/i.test(message)
      ? "INCOMPATIBLE_FIELDS"
      : /not a valid metric/i.test(message)
        ? "INVALID_METRIC"
        : /not a valid dimension/i.test(message)
          ? "INVALID_DIMENSION"
          : "UNCLASSIFIED";
    const fields = [
      "eventName", "sessionCampaignName", "campaignName", "conversions", "keyEvents",
      "eventCount", "totalUsers", "totalRevenue", "purchaseRevenue", "startDate", "endDate",
    ].filter((field) => message.includes(field));
    return `${stage}:GA4_PROVIDER_${providerStatus.toUpperCase()}:${issue}${fields.length > 0 ? `:${fields.join("+")}` : ""}`;
  }
  return `${stage}:GA4_PROVIDER_REQUEST_FAILED`;
};

const withGA4DailyStage = async <T>(stage: string, operation: Promise<T>, signal?: AbortSignal, maxWaitMs?: number): Promise<T> => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let abort: (() => void) | undefined;
  try {
    if (!signal && !maxWaitMs) return await operation;
    return await new Promise<T>((resolve, reject) => {
      abort = () => reject(signal!.reason);
      signal?.addEventListener("abort", abort, { once: true });
      if (signal?.aborted) abort();
      if (maxWaitMs) timer = setTimeout(() => reject(new Error("GA4_REFRESH_STAGE_WAIT_TIMEOUT")), maxWaitMs);
      operation.then(resolve, reject);
    });
  } catch (error: any) {
    error.ga4DailyStage = stage;
    throw error;
  } finally {
    if (timer) clearTimeout(timer);
    if (abort) signal?.removeEventListener("abort", abort);
  }
};

type GA4DailyPipelineRunner = (trigger: string, opts?: GA4DailyRefreshPipelineOptions) => Promise<void>;

export async function backfillMissingGA4OverviewSnapshots(
  runPipeline: GA4DailyPipelineRunner = runGA4DailyRefreshPipelineForTrigger,
): Promise<string[]> {
  ga4DailySchedulerStatus.lastSnapshotBootstrapFailures = [];
  const attemptedCampaignIds: string[] = [];
  const schedulerStartedAt = ga4DailySchedulerStatus.startedAt;
  const schedulerStoppedAt = ga4DailySchedulerStatus.stoppedAt;
  while (schedulerStartedAt === ga4DailySchedulerStatus.startedAt && schedulerStoppedAt === ga4DailySchedulerStatus.stoppedAt) {
    if ((global as any).__ga4DailyRefreshInProgress) {
      await new Promise(resolve => setTimeout(resolve, 1000));
      continue;
    }
    let discoveryRun = alignedCampaignIdsInCurrentRun;
    const now = new Date();
    const campaigns = filterActiveSchedulerCampaigns(await storage.getCampaigns())
      .filter(campaign => !attemptedCampaignIds.includes(campaign.id));
    const campaignIds: string[] = [];
    const financialBootstrapCampaignIds = new Set<string>();
    const overdueCampaignIds = new Set<string>();
    for (const campaign of campaigns) {
      const config = { ...getGA4DailySchedulerConfig(), reportingTimeZone: normalizeReportingTimeZone(campaign.reportingTimeZone) };
      const scheduleDate = getLatestCompleteReportingDate(config.reportingTimeZone, now);
      let latestDueAt = getExpectedScheduledRefreshAt(scheduleDate, config, now);
      if (latestDueAt && latestDueAt > now) {
        latestDueAt = getExpectedScheduledRefreshAt(addGA4InsightsDateDays(scheduleDate, -1), config, now);
      }
      const campaignId = String((campaign as any)?.id || "").trim();
      const campaignFilter = parseGA4CampaignFilter((campaign as any)?.ga4CampaignFilter);
      const hasCampaignFilter = Array.isArray(campaignFilter)
        ? campaignFilter.length > 0
        : Boolean(String(campaignFilter || "").trim());
      if (!campaignId || !hasCampaignFilter) continue;
      try {
      const connections = await storage.getGA4Connections(campaignId);
      const activeConnections = connections.filter((connection: any) =>
        connection?.isActive !== false && String(connection?.propertyId || "").trim()
      );
      const primaryConnection = activeConnections.find((connection: any) => connection?.isPrimary) || activeConnections[0];
      let needsBootstrap = false;
      let latestPrimaryDate = "";
      let savedInputPublicationDate = "";
      for (const connection of activeConnections) {
        const propertyId = String(connection.propertyId);
        const expectedStartDate = /^\d{4}-\d{2}-\d{2}$/.test(String(connection?.importStartDate || ""))
          ? String(connection.importStartDate)
          : GA4_OVERVIEW_LEGACY_IMPORT_START_DATE;
        const [snapshot, latestDaily] = await Promise.all([
          storage.getGA4OverviewSnapshot(campaignId, propertyId),
          storage.getLatestGA4DailyMetric(campaignId, propertyId),
        ]);
        const expectedCurrency = String((campaign as any)?.currency || "").trim().toUpperCase();
        const snapshotCurrency = String((snapshot as any)?.campaignBreakdown?.meta?.currencyCode || "").trim().toUpperCase();
        if (!snapshot || !latestDaily || String(snapshot.windowStart) !== expectedStartDate ||
            String(snapshot.windowEnd) !== String(latestDaily.date) ||
            String((snapshot as any)?.conversionEvents?.version || "") !== GA4_CONVERSION_EVENTS_SNAPSHOT_VERSION ||
            (/^[A-Z]{3}$/.test(expectedCurrency) && snapshotCurrency !== expectedCurrency)) {
          needsBootstrap = true;
        }
        if (connection !== primaryConnection || !latestDaily) continue;
        latestPrimaryDate = String(latestDaily.date);
        const [spendSources, financial] = await Promise.all([
          storage.getSpendSources(campaignId, "ga4"),
          storage.getFinancialDailyComparisonData(campaignId, String(latestDaily.date), String(latestDaily.date)),
        ]);
        const spendConfigured = spendSources.some((source: any) =>
          source?.isActive !== false && isCreatedThroughReportingDate(source?.createdAt, String(latestDaily.date), (campaign as any)?.reportingTimeZone)
        );
        const financialDaily = (financial.current?.metrics as any)?.financialDaily;
        const requiredInputs = [...(spendConfigured ? ["spend"] : []), "revenue", "conversions"];
        const inputsReady = requiredInputs.every((key) => financialDaily?.inputs?.[key]?.available === true);
        // A revenue-only publication can cross midnight without fetching GA4 again.
        // Restore its marker only while those saved GA4 facts still cover the latest due slot.
        const nativeUpdatedAt = new Date(snapshot?.updatedAt || "").getTime();
        if (activeConnections.length === 1 && latestDueAt && scheduleDate > latestPrimaryDate &&
            nativeUpdatedAt >= latestDueAt.getTime() && nativeUpdatedAt <= now.getTime()) {
          const current = await storage.getFinancialDailyComparisonData(campaignId, scheduleDate, scheduleDate);
          const published = (current.current?.metrics as any)?.financialDaily;
          const window = published?.currentValueWindow;
          if (published?.currency === (expectedCurrency || "USD") &&
              window?.mode === "initial_import_to_latest_available_day" && window.startDate === expectedStartDate &&
              window.endDate === scheduleDate && window.dataThroughDate === scheduleDate &&
              window.nativeDataThroughDate === latestPrimaryDate && window.reportingTimeZone === config.reportingTimeZone &&
              requiredInputs.every(key => published.inputs?.[key]?.available === true)) savedInputPublicationDate = scheduleDate;
        }
        if (!financialDaily || financialDaily.currency !== (expectedCurrency || "USD") ||
            financialDaily.currentValueWindow?.startDate !== expectedStartDate ||
            financialDaily.currentValueWindow?.reportingTimeZone !== normalizeReportingTimeZone((campaign as any)?.reportingTimeZone) || !inputsReady) {
          needsBootstrap = true;
          financialBootstrapCampaignIds.add(campaignId);
        }
      }
      if (primaryConnection && latestDueAt) {
        // A restart can miss a slot even when the older snapshots are structurally valid.
        const reportingDate = getLatestCompleteReportingDate((campaign as any)?.reportingTimeZone, latestDueAt);
        let aligned = await getGA4AlignedRefreshState(campaignId, reportingDate);
        let completedAt = Date.parse(aligned?.completedAt || "");
        // An overnight publication can supersede the prior slot's reporting date.
        if (!(completedAt >= latestDueAt.getTime() && completedAt <= now.getTime()) &&
            latestPrimaryDate > reportingDate && latestPrimaryDate <= getLatestCompleteReportingDate((campaign as any)?.reportingTimeZone, now)) {
          aligned = await getGA4AlignedRefreshState(campaignId, latestPrimaryDate);
          completedAt = Date.parse(aligned?.completedAt || "");
        }
        if (!(completedAt >= latestDueAt.getTime() && completedAt <= now.getTime()) && savedInputPublicationDate > reportingDate) {
          aligned = await getGA4AlignedRefreshState(campaignId, savedInputPublicationDate);
          completedAt = Date.parse(aligned?.completedAt || "");
        }
        // Initial imports publish verified native inputs, but intentionally do not mark reports ready.
        if (!needsBootstrap && !(completedAt >= latestDueAt.getTime() && completedAt <= now.getTime()) &&
            latestPrimaryDate >= reportingDate && latestPrimaryDate <= scheduleDate) {
          const imported = await storage.getCompletedGA4InitialImportState(campaignId, latestPrimaryDate);
          completedAt = Date.parse(imported?.completedAt || "");
        }
        if (!(completedAt >= latestDueAt.getTime() && completedAt <= now.getTime())) {
          needsBootstrap = true;
          financialBootstrapCampaignIds.add(campaignId);
          overdueCampaignIds.add(campaignId);
        }
      }
      // Existing queued/failed work owns this slot and its retry policy. A restart must not create a fresh attempt.
      if (needsBootstrap && latestDueAt && process.env.GA4_DURABLE_RECOVERY_ENABLED !== "false" &&
          await storage.hasUnfinishedGA4RefreshSince(campaignId, campaign.ownerId || "", latestDueAt)) continue;
      if (needsBootstrap) campaignIds.push(campaignId);
      } catch (error: any) {
        ga4DailySchedulerStatus.lastSnapshotBootstrapFailures.push({
          campaignIdHash: hashEvidenceIds([campaignId])[0],
          reason: `discovery: ${String(error?.message || error || "GA4 snapshot discovery failed")}`.slice(0, 300),
        });
        console.warn(`[GA4 Daily] Daily publication discovery failed for campaign ${campaignId}:`, error?.message || error);
      }
    }

    // A concurrent refresh may have completed or invalidated the candidates during discovery.
    if ((global as any).__ga4DailyRefreshInProgress || discoveryRun !== alignedCampaignIdsInCurrentRun) continue;
    for (const campaignId of campaignIds) {
      if ((global as any).__ga4DailyRefreshInProgress || discoveryRun !== alignedCampaignIdsInCurrentRun ||
          schedulerStartedAt !== ga4DailySchedulerStatus.startedAt || schedulerStoppedAt !== ga4DailySchedulerStatus.stoppedAt) break;
      attemptedCampaignIds.push(campaignId);
      try {
        await runPipeline("snapshot_bootstrap", {
          campaignId,
          suppressAlerts: !overdueCampaignIds.has(campaignId),
          ...(financialBootstrapCampaignIds.has(campaignId) ? { refreshFinancialSources: true } : {}),
        });
      } catch (error: any) {
        ga4DailySchedulerStatus.lastSnapshotBootstrapFailures.push({
          campaignIdHash: hashEvidenceIds([campaignId])[0],
          reason: String(error?.message || error || "GA4 snapshot bootstrap failed").slice(0, 300),
        });
        console.warn(`[GA4 Daily] Daily publication bootstrap failed for campaign ${campaignId}:`, error?.message || error);
      } finally {
        discoveryRun = alignedCampaignIdsInCurrentRun;
      }
    }
    if (campaignIds.every(campaignId => attemptedCampaignIds.includes(campaignId))) break;
  }
  return attemptedCampaignIds;
}

export async function recoverInterruptedGA4Refreshes(targetCampaignId?: string): Promise<void> {
  if (process.env.GA4_DURABLE_RECOVERY_ENABLED === "false" || (global as any).__ga4DailyRefreshInProgress) return;
  if ((global as any).__autoRefreshInProgress || (global as any).__googleSheetsSpendRefreshInProgress ||
      (global as any).__salesforcePipelineRefreshInProgress) return;
  const stoppedAt = ga4DailySchedulerStatus.stoppedAt;
  const work = (await storage.getRecoverableGA4RefreshWork()).filter(item => !targetCampaignId || item.campaignId === targetCampaignId);
  if (!work.length || (global as any).__ga4DailyRefreshInProgress || stoppedAt !== ga4DailySchedulerStatus.stoppedAt) return;
  const completed = new Set<string>();
  const recoveryFailures = new Set<string>();
  alignedCampaignIdsInCurrentRun = completed;
  (global as any).__ga4DailyRefreshInProgress = true;
  // The health monitor needs the start of this active batch, not a previous scheduled run.
  ga4DailySchedulerStatus.lastRunStartedAt = new Date();
  beginFinancialDailySnapshotRefreshObservation("ga4_daily");
  const campaigns = new Set<string>();
  const pending = work.filter(item => {
    if (campaigns.has(item.campaignId)) return false;
    campaigns.add(item.campaignId); return true;
  });
  campaignIdsInCurrentRun = campaigns;
  let next = 0;
  try {
    await Promise.all(Array.from({ length: Math.min(2, pending.length) }, async () => {
      while (next < pending.length && stoppedAt === ga4DailySchedulerStatus.stoppedAt) {
        const item = pending[next++];
        try {
          const campaign = await storage.getCampaign(item.campaignId);
          const initialImport = (item.scope as any)?.kind === "initial_import";
          const revenueChange = (item.scope as any)?.kind === "revenue_change";
          if (revenueChange && campaign?.ownerId && campaign.ownerId === (item.scope as any)?.campaign?.ownerId
            && item.reportingDate !== getLatestCompleteReportingDate(campaign.reportingTimeZone)) {
            await storage.ensureGA4RefreshWork(item.campaignId, campaign.ownerId, new Date(),
              getLatestCompleteReportingDate(campaign.reportingTimeZone), { revenueChange: true });
            continue;
          }
          if (!campaign || campaign.ownerId !== (item.scope as any)?.campaign?.ownerId ||
              getLatestCompleteReportingDate(campaign.reportingTimeZone, initialImport ? item.dueAt : undefined) !== item.reportingDate ||
              (initialImport ? campaign.status !== "draft" : !await storage.isGA4NativeRecoveryEligible(item.campaignId, { includeFinancialSources: true, ...(revenueChange ? { revenueChange: true } : {}) }))) continue;
          await runGA4DailyRefreshPipelineForTrigger("recovery", { campaignId: item.campaignId, workDueAt: item.dueAt,
            suppressAlerts: item.suppressAlerts, refreshFinancialSources: true, revenueChange, ...(initialImport ? { initialImportWorkId: item.id } : {}) }, completed);
        } catch (error: any) {
          recoveryFailures.add(item.campaignId);
          console.warn(`[GA4 Daily] Recovery attempt failed for campaign ${item.campaignId}:`, error?.message || error);
        }
      }
    }));
  } finally {
    if (completed === alignedCampaignIdsInCurrentRun) {
      // Only full, owned publication resolves that campaign's recorded stage failure.
      if (ga4DailySchedulerStatus.lastRunStatus === "failed" && ga4DailySchedulerStatus.lastAlignedRefreshFailures.length > 0 &&
          /^Aligned GA4 publication failed for \d+ campaign stage\(s\)$/.test(ga4DailySchedulerStatus.lastError || "")) {
        const recovered = new Set(hashEvidenceIds(Array.from(completed)));
        ga4DailySchedulerStatus.lastAlignedRefreshFailures = ga4DailySchedulerStatus.lastAlignedRefreshFailures
          .filter(failure => !recovered.has(failure.campaignIdHash));
        for (const campaignIdHash of hashEvidenceIds(Array.from(recoveryFailures))) {
          if (!ga4DailySchedulerStatus.lastAlignedRefreshFailures.some(failure => failure.campaignIdHash === campaignIdHash))
            ga4DailySchedulerStatus.lastAlignedRefreshFailures.push({ campaignIdHash, stage: "campaign_pipeline_failed" });
        }
        if (ga4DailySchedulerStatus.lastAlignedRefreshFailures.length === 0) {
          ga4DailySchedulerStatus.lastRunStatus = "success";
          ga4DailySchedulerStatus.lastError = null;
          ga4DailySchedulerStatus.lastRunFinishedAt = new Date();
        }
      }
      (global as any).__ga4DailyRefreshInProgress = false;
    }
  }
}

export function getGA4DailySchedulerStatus() {
  const config = ga4DailySchedulerStatus.config || getGA4DailySchedulerConfig();
  return {
    started: Boolean(ga4DailySchedulerStatus.startedAt),
    timerScheduled: Boolean((global as any).ga4DailySchedulerTimer),
    inProgress: Boolean((global as any).__ga4DailyRefreshInProgress),
    config,
    startedAt: toIsoOrNull(ga4DailySchedulerStatus.startedAt),
    stoppedAt: toIsoOrNull(ga4DailySchedulerStatus.stoppedAt),
    nextRunAt: toIsoOrNull(ga4DailySchedulerStatus.nextRunAt),
    nextDataThroughDate: ga4DailySchedulerStatus.nextDataThroughDate,
    lastRunStartedAt: toIsoOrNull(ga4DailySchedulerStatus.lastRunStartedAt),
    lastRunFinishedAt: toIsoOrNull(ga4DailySchedulerStatus.lastRunFinishedAt),
    lastRunTrigger: ga4DailySchedulerStatus.lastRunTrigger,
    lastRunStatus: ga4DailySchedulerStatus.lastRunStatus,
    lastSkippedAt: toIsoOrNull(ga4DailySchedulerStatus.lastSkippedAt),
    lastErrorTime: toIsoOrNull(ga4DailySchedulerStatus.lastErrorTime),
    lastError: ga4DailySchedulerStatus.lastError,
    totalRuns: ga4DailySchedulerStatus.totalRuns,
    totalStartupRuns: ga4DailySchedulerStatus.totalStartupRuns,
    totalScheduledRuns: ga4DailySchedulerStatus.totalScheduledRuns,
    totalManualRuns: ga4DailySchedulerStatus.totalManualRuns,
    totalSnapshotBootstrapRuns: ga4DailySchedulerStatus.totalSnapshotBootstrapRuns,
    totalSkippedRuns: ga4DailySchedulerStatus.totalSkippedRuns,
    lastRecomputeRecordedAt: toIsoOrNull(ga4DailySchedulerStatus.lastRecomputeRecordedAt),
    lastRecomputeEvidence: ga4DailySchedulerStatus.lastRecomputeEvidence,
    lastExecutiveSummarySnapshotRequestedAt: toIsoOrNull(ga4DailySchedulerStatus.lastExecutiveSummarySnapshotRequestedAt),
    lastExecutiveSummarySnapshotRequestFailures: ga4DailySchedulerStatus.lastExecutiveSummarySnapshotRequestFailures,
    lastAlignedRefreshFailures: ga4DailySchedulerStatus.lastAlignedRefreshFailures,
    alignedRefreshCampaigns: Array.from(alignedRefreshByCampaign.entries()).map(([campaignId, state]) => ({
      campaignIdHash: hashEvidenceIds([campaignId])[0],
      reportingDate: state.reportingDate,
      completedAt: state.completedAt,
    })),
    lastSnapshotBootstrapFailures: ga4DailySchedulerStatus.lastSnapshotBootstrapFailures,
  };
}

/**
 * Start the GA4 daily refresh scheduler
 * Runs only at the configured local reporting times.
 */
export function startGA4DailyScheduler(port?: number): void {
  if (typeof port === "number" && Number.isInteger(port) && port > 0) {
    executiveSummarySnapshotBaseUrl = `http://127.0.0.1:${port}`;
  }
  if ((global as any).ga4DailySchedulerTimer || (global as any).ga4DailySchedulerInterval ||
      (ga4DailySchedulerStatus.startedAt && !ga4DailySchedulerStatus.stoppedAt)) {
    console.log("[GA4 Daily] Scheduler already running");
    return;
  }

  const config = getGA4DailySchedulerConfig();
  ga4DailySchedulerStatus.startedAt = new Date();
  ga4DailySchedulerStatus.stoppedAt = null;
  ga4DailySchedulerStatus.config = config;
  const lifecycle = ga4DailySchedulerStatus.startedAt;
  let checkedThrough = lifecycle;
  const scheduleNextRun = async () => {
    if (ga4DailySchedulerStatus.startedAt !== lifecycle || ga4DailySchedulerStatus.stoppedAt) return;
    try {
    const campaigns = filterActiveSchedulerCampaigns(await storage.getCampaigns());
    if (ga4DailySchedulerStatus.startedAt !== lifecycle || ga4DailySchedulerStatus.stoppedAt) return;
    const nextRuns = campaigns.map(campaign => {
      const reportingTimeZone = normalizeReportingTimeZone(campaign.reportingTimeZone);
      return { reportingTimeZone, at: getNextGA4DailyRunAt(checkedThrough, { ...config, reportingTimeZone }) };
    }).sort((a, b) => a.at.getTime() - b.at.getTime());
    const nextRunAt = nextRuns[0]?.at || getNextGA4DailyRunAt(new Date(), config);
    const reportingTimeZone = nextRuns[0]?.reportingTimeZone || config.reportingTimeZone;
    const dataThroughDate = getLatestCompleteReportingDate(reportingTimeZone, nextRunAt);
    // Re-read saved timezones at least once a minute, including newly activated/edited campaigns.
    const delayMs = Math.max(1, Math.min(60_000, nextRunAt.getTime() - Date.now()));
    if (ga4DailySchedulerStatus.nextRunAt?.getTime() !== nextRunAt.getTime()) {
      console.log(`[GA4 Daily] Next scheduled run at ${nextRunAt.toISOString()} (${formatSchedulerLocalTime(nextRunAt, reportingTimeZone)}, timezone=${reportingTimeZone}, dataThroughDate=${dataThroughDate})`);
    }
    ga4DailySchedulerStatus.nextRunAt = nextRunAt;
    ga4DailySchedulerStatus.nextDataThroughDate = dataThroughDate;
    const runScheduled = () => {
      if (ga4DailySchedulerStatus.startedAt !== lifecycle || ga4DailySchedulerStatus.stoppedAt) return;
      if (Date.now() < nextRunAt.getTime()) { void scheduleNextRun(); return; }
      // Keep the elapsed slot pending while startup recovery or a manual run owns the lock.
      if ((global as any).__ga4DailyRefreshInProgress) {
        console.log(`[GA4 Daily] Scheduled pipeline deferred (already in progress; due=${nextRunAt.toISOString()}; retry in 60 seconds)`);
        (global as any).ga4DailySchedulerTimer = setTimeout(runScheduled, 60_000);
        return;
      }
      const through = new Date();
      let retryDiscovery = false;
      runGA4DailyRefreshPipelineForTrigger("scheduled", { scheduledWindow: { after: checkedThrough, through } }).catch((e) => {
        retryDiscovery = e?.ga4ScheduleDiscoveryFailed === true;
        console.warn("[GA4 Daily] Scheduled pipeline failed:", (e as any)?.message || e);
      }).finally(() => {
        if (ga4DailySchedulerStatus.startedAt !== lifecycle || ga4DailySchedulerStatus.stoppedAt) return;
        if (retryDiscovery) (global as any).ga4DailySchedulerTimer = setTimeout(() => void scheduleNextRun(), 60_000);
        else { checkedThrough = through; void scheduleNextRun(); }
      });
    };
    (global as any).ga4DailySchedulerTimer = setTimeout(runScheduled, delayMs);
    } catch (error: any) {
      console.warn("[GA4 Daily] Schedule discovery failed:", error?.message || error);
      if (ga4DailySchedulerStatus.startedAt === lifecycle && !ga4DailySchedulerStatus.stoppedAt) {
        (global as any).ga4DailySchedulerTimer = setTimeout(() => void scheduleNextRun(), 60_000);
      }
    }
  };

  const configuredTimes = config.hours
    .map((hour) => `${String(hour).padStart(2, "0")}:${String(config.minute).padStart(2, "0")}`)
    .join(",");
  console.log(`[GA4 Daily] Scheduler started (times=${configuredTimes}, timezone=campaign-selected, startupRun=${config.runOnStartup})`);
  const recover = () => {
    if (ga4DailySchedulerStatus.startedAt !== lifecycle || ga4DailySchedulerStatus.stoppedAt) return;
    // Avoid repeatedly colliding with the financial scheduler's one-minute timer.
    const retryAfterMs = (global as any).__ga4DailyRefreshInProgress || (global as any).__autoRefreshInProgress ||
      (global as any).__googleSheetsSpendRefreshInProgress || (global as any).__salesforcePipelineRefreshInProgress ? 5_000 : 60_000;
    void recoverInterruptedGA4Refreshes().catch(error => console.warn("[GA4 Daily] Recovery discovery failed:", error?.message || error))
      .finally(() => {
        if (ga4DailySchedulerStatus.startedAt === lifecycle && !ga4DailySchedulerStatus.stoppedAt) {
          (global as any).ga4DailyRecoveryTimer = setTimeout(recover, retryAfterMs);
        }
      });
  };
  (global as any).ga4DailyRecoveryTimer = setTimeout(recover, 60_000);
  if (Date.parse(process.env.GA4_SKIP_STARTUP_BOOTSTRAP_UNTIL || "") > Date.now()) {
    console.log("[GA4 Daily] Unscheduled publication bootstrap skipped for this rollout");
  } else {
    void backfillMissingGA4OverviewSnapshots().then((campaignIds) => {
      if (campaignIds.length > 0) {
        console.log(`[GA4 Daily] Daily publication bootstrap attempted for ${campaignIds.length} campaign(s)`);
      }
    }).catch((error: any) => {
      console.warn("[GA4 Daily] Daily publication bootstrap discovery failed:", error?.message || error);
    });
  }
  void scheduleNextRun();
}

export function stopGA4DailyScheduler(): void {
  for (const controller of Array.from(ownedRefreshAborts)) controller.abort(new Error("GA4_REFRESH_WORK_STOPPED"));
  if ((global as any).ga4DailyRecoveryTimer) {
    clearTimeout((global as any).ga4DailyRecoveryTimer);
    (global as any).ga4DailyRecoveryTimer = null;
  }
  if ((global as any).ga4DailySchedulerTimer) {
    clearTimeout((global as any).ga4DailySchedulerTimer);
    (global as any).ga4DailySchedulerTimer = null;
  }
  if ((global as any).ga4DailySchedulerInterval) {
    clearInterval((global as any).ga4DailySchedulerInterval);
    (global as any).ga4DailySchedulerInterval = null;
  }
  (global as any).__ga4DailyRefreshInProgress = false;
  ga4DailySchedulerStatus.stoppedAt = new Date();
  ga4DailySchedulerStatus.nextRunAt = null;
  ga4DailySchedulerStatus.nextDataThroughDate = null;
  console.log("[GA4 Daily] Scheduler stopped");
}


