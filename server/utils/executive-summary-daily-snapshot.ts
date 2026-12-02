import { z } from "zod";
import { createHash } from "crypto";
import { financialDailySnapshotInputSchema, type MetricSnapshot, type Campaign, type GA4Connection, type GA4DailyMetric, type RevenueSource, type RevenueRecord } from "../../shared/schema";
import { getGA4ExpectedDailyRefreshAt as getExpectedDailyRefreshAt } from "./reporting-timezone";
import { assertGa4RevenueCurrencyIntegrity, assertGa4RevenueMaterializationComplete, selectRevenueRecordTotal } from "./revenue-record-total";

const dateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const metricSchema = z.discriminatedUnion("available", [
  z.object({ value: z.number().finite(), available: z.literal(true), sources: z.array(z.string()) }).strict(),
  z.object({ value: z.null(), available: z.literal(false), sources: z.array(z.string()).length(0) }).strict(),
]);
const trackedMetricNames = ["users", "sessions", "conversions", "revenue", "spend", "cvr", "cpa", "roas", "roi"] as const;

export const executiveSummaryDailySnapshotInputSchema = z.object({
  version: z.literal("executive_summary_daily_snapshot_v2"),
  campaignId: z.string().trim().min(1),
  reportingDate: dateSchema,
  currency: z.string().regex(/^[A-Z]{3}$/),
  ga4PropertyId: z.string().trim().min(1),
  ga4CampaignFilter: z.string(),
  performanceSummaryVersion: z.literal("performance_summary_aggregate_v3"),
  currentValueWindow: z.object({
    mode: z.enum(["initial_import_to_latest_completed_day", "initial_import_to_latest_available_day"]),
    startDate: dateSchema,
    endDate: dateSchema,
    dataThroughDate: dateSchema,
    nativeDataThroughDate: dateSchema.optional(),
    reportingTimeZone: z.string().trim().min(1),
  }).strict(),
  sourceSignature: z.array(z.string()).min(1),
  totals: z.object(Object.fromEntries(trackedMetricNames.map((name) => [name, metricSchema])) as Record<(typeof trackedMetricNames)[number], typeof metricSchema>).strict(),
}).strict().superRefine((snapshot, ctx) => {
  const nativeDate = snapshot.currentValueWindow.nativeDataThroughDate;
  if (nativeDate && (nativeDate < snapshot.currentValueWindow.startDate || nativeDate > snapshot.reportingDate)) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["currentValueWindow", "nativeDataThroughDate"], message: "Native coverage must lie within the financial window" });
  }
  if (snapshot.currentValueWindow.startDate > snapshot.currentValueWindow.endDate) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["currentValueWindow", "startDate"], message: "Window start must not follow window end" });
  }
  if (snapshot.currentValueWindow.endDate !== snapshot.reportingDate || snapshot.currentValueWindow.dataThroughDate !== snapshot.reportingDate) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["reportingDate"], message: "Reporting date must match the data-through window" });
  }
});

export type ExecutiveSummaryDailySnapshotInput = z.infer<typeof executiveSummaryDailySnapshotInputSchema>;

export function hasRefreshedGA4RowsForExecutiveSummarySnapshot(input: {
  reportingDate: string;
  reportingTimeZone: string;
  rows: Array<{ updatedAt?: Date | string | null }>;
}): boolean {
  const reportingDayClosedAt = getExpectedDailyRefreshAt(input.reportingDate, input.reportingTimeZone, 0, 0);
  if (!reportingDayClosedAt || !Array.isArray(input.rows) || input.rows.length === 0) return false;
  return input.rows.some((row) => {
    const updatedAt = row?.updatedAt instanceof Date ? row.updatedAt : new Date(String(row?.updatedAt || ""));
    return !Number.isNaN(updatedAt.getTime()) && updatedAt.getTime() >= reportingDayClosedAt.getTime();
  });
}

const normalizeMetric = (metric: any) => metric?.available === true && Number.isFinite(Number(metric?.value))
  ? { value: Number(metric.value), available: true as const, sources: Array.isArray(metric?.sources) ? metric.sources.map(String).sort() : [] }
  : { value: null, available: false as const, sources: [] as string[] };

const volatileFinancialConfigurationKeys = new Set([
  "breakdown", "campaignValueRevenueTotals", "csvHeaders", "csvRowCount", "csvSampleRows",
  "csvStoredRevenueRows", "csvStoredSpendRows", "dateRange", "fetchedAt", "lastConversionValue",
  "lastGoodAt", "lastMatchedOrderCount", "lastRefreshAttemptAt", "lastRefreshError",
  "lastRefreshFailureAt", "lastRefreshRunId", "lastRefreshSuccessAt", "lastRefreshTrigger",
  "lastSyncedAt", "lastTotalRevenue", "pipelineCurrency", "pipelineLastUpdatedAt",
  "pipelineProxyMode", "pipelineTotalToDate", "pipelineValueRevenueTotals", "pipelineWarning",
  "providerQueryAudit", "refreshStatus", "sheetHeaders", "sheetRowCount", "sheetSampleRows",
]);

const normalizeFinancialConfiguration = (value: any): any => {
  if (Array.isArray(value)) return value.map(normalizeFinancialConfiguration);
  if (value && typeof value === "object") {
    return Object.keys(value).sort().reduce((normalized: Record<string, any>, key) => {
      if (!volatileFinancialConfigurationKeys.has(key)) normalized[key] = normalizeFinancialConfiguration(value[key]);
      return normalized;
    }, {});
  }
  return value ?? null;
};

export function buildExecutiveSummaryFinancialSourceIdentity(source: any) {
  const id = String(source?.id || "").trim();
  if (!id) throw new Error("Executive Summary financial source identity is unavailable");
  let mappingConfig: any = source?.mappingConfig ?? null;
  if (typeof mappingConfig === "string" && mappingConfig.trim()) {
    try {
      mappingConfig = JSON.parse(mappingConfig);
    } catch {
      mappingConfig = { unparseableMappingConfig: mappingConfig };
    }
  }
  const configuration = normalizeFinancialConfiguration({
    sourceType: String(source?.sourceType || "").trim().toLowerCase(),
    platformContext: String(source?.platformContext || "ga4").trim().toLowerCase(),
    currency: String(source?.currency || "").trim().toUpperCase(),
    mappingConfig,
  });
  return {
    id,
    configurationFingerprint: createHash("sha256").update(JSON.stringify(configuration)).digest("hex"),
  };
}

export const formatFinancialSourceIdentity = (kind: "revenue_source" | "spend_source", identity: any) => {
  if (identity && typeof identity === "object" && !Array.isArray(identity)) {
    const id = String(identity.id || "").trim();
    const fingerprint = String(identity.configurationFingerprint || "").trim().toLowerCase();
    if (!id || !/^[a-f0-9]{64}$/.test(fingerprint)) throw new Error("Executive Summary financial source configuration identity is unavailable");
    return `${kind}:${id}:configuration_sha256:${fingerprint}`;
  }
  const id = String(identity || "").trim();
  return id ? `${kind}:${id}` : "";
};

export function buildExecutiveSummaryDailySnapshotInput(input: {
  campaignId: string;
  currency: string;
  ga4PropertyId: string;
  ga4CampaignFilter: unknown;
  performanceSummary: any;
  financialSourceIdentities?: { revenue: unknown[]; spend: unknown[] };
}): ExecutiveSummaryDailySnapshotInput {
  const summary = input.performanceSummary;
  const window = summary?.currentValueWindow;
  const explicitFinancialSignature = input.financialSourceIdentities
    ? [
        ...input.financialSourceIdentities.revenue.map((identity) => formatFinancialSourceIdentity("revenue_source", identity)),
        ...input.financialSourceIdentities.spend.map((identity) => formatFinancialSourceIdentity("spend_source", identity)),
      ].filter(Boolean)
    : null;
  const summarySourceSignature = (Array.isArray(summary?.sources) ? summary.sources : [])
    .filter((source: any) => source?.connected === true)
    .filter((source: any) => explicitFinancialSignature === null || source?.category !== "financial")
    .map((source: any) => [
      String(source?.id || ""),
      String(source?.category || ""),
      ...(Array.isArray(source?.includedMetrics) ? source.includedMetrics.map(String).sort() : []),
    ].join(":"))
    .filter(Boolean)
    .sort();
  const sourceSignature = Array.from(new Set([
    ...summarySourceSignature,
    ...(explicitFinancialSignature || []),
  ])).sort();
  const totals = Object.fromEntries(trackedMetricNames.map((name) => [name, normalizeMetric(summary?.totals?.[name])])) as ExecutiveSummaryDailySnapshotInput["totals"];
  return executiveSummaryDailySnapshotInputSchema.parse({
    version: "executive_summary_daily_snapshot_v2",
    campaignId: String(input.campaignId || "").trim(),
    reportingDate: String(window?.endDate || ""),
    currency: String(input.currency || "").trim().toUpperCase(),
    ga4PropertyId: String(input.ga4PropertyId || "").replace(/^properties\//, "").trim(),
    ga4CampaignFilter: String(input.ga4CampaignFilter || "").trim(),
    performanceSummaryVersion: summary?.version,
    currentValueWindow: window,
    sourceSignature,
    totals,
  });
}

export function parseExecutiveSummaryDailySnapshot(snapshot: MetricSnapshot | null | undefined): ExecutiveSummaryDailySnapshotInput | null {
  const daily = (snapshot?.metrics as any)?.executiveSummaryDaily;
  if (!snapshot || !daily || snapshot.snapshotType !== "executive_summary_daily") return null;
  const parsed = executiveSummaryDailySnapshotInputSchema.safeParse({
    ...daily,
    campaignId: snapshot.campaignId,
    reportingDate: snapshot.reportingDate,
  });
  return parsed.success ? parsed.data : null;
}

const daysBetween = (later: string, earlier: string) =>
  (new Date(`${later}T00:00:00.000Z`).getTime() - new Date(`${earlier}T00:00:00.000Z`).getTime()) / 86400000;

export type ExecutiveSummaryRevenueHistory = {
  publicationMatches: boolean;
  campaign: Pick<Campaign, "id" | "currency" | "ga4CampaignFilter" | "reportingTimeZone">;
  connections: Pick<GA4Connection, "campaignId" | "propertyId" | "importStartDate" | "isActive">[];
  sources: Pick<RevenueSource, "id" | "campaignId" | "isActive" | "platformContext" | "currency" | "sourceType" | "mappingConfig">[];
  daily: Pick<GA4DailyMetric, "campaignId" | "propertyId" | "date" | "revenue" | "isSimulated">[];
  records: Pick<RevenueRecord, "campaignId" | "revenueSourceId" | "date" | "revenue" | "currency" | "subCampaignUrn">[];
};

// Reconstruct both cutoffs from one read-only database view. Never relabel or
// overwrite the saved snapshots, and never mix current mappings with old totals.
function reconcileExecutiveRevenueHistory(current: ExecutiveSummaryDailySnapshotInput, previous: ExecutiveSummaryDailySnapshotInput, history?: ExecutiveSummaryRevenueHistory): number | null {
  if (!history?.publicationMatches || !current.totals.revenue.available) return null;
  const { campaign, connections, sources, daily, records } = history;
  const connection = connections.length === 1 ? connections[0] : null;
  if (campaign?.id !== current.campaignId || campaign.currency !== current.currency
    || String(campaign.ga4CampaignFilter || "").trim() !== current.ga4CampaignFilter
    || campaign.reportingTimeZone !== current.currentValueWindow.reportingTimeZone
    || !connection?.isActive || connection.campaignId !== current.campaignId || connection.propertyId !== current.ga4PropertyId
    || connection.importStartDate !== current.currentValueWindow.startDate) return null;
  const nonFinancial = (snapshot: ExecutiveSummaryDailySnapshotInput) => snapshot.sourceSignature.filter(id => !/^(revenue|spend)_source:/.test(id));
  if (JSON.stringify(nonFinancial(current)) !== JSON.stringify(nonFinancial(previous))
    || nonFinancial(current).length !== 1 || !nonFinancial(current)[0].startsWith("ga4:web_analytics:")) return null;
  if (sources.some(source => source.campaignId !== current.campaignId || source.isActive !== true
    || (source.platformContext !== null && source.platformContext !== "ga4") || source.currency !== current.currency)) return null;
  const identities = sources.map(source => formatFinancialSourceIdentity("revenue_source", buildExecutiveSummaryFinancialSourceIdentity(source))).sort();
  if (JSON.stringify(identities) !== JSON.stringify(current.sourceSignature.filter(id => id.startsWith("revenue_source:")).sort())) return null;
  const expectedDays = daysBetween(current.reportingDate, current.currentValueWindow.startDate) + 1;
  if (daily.length !== expectedDays || new Set(daily.map(row => row.date)).size !== expectedDays
    || daily.some(row => row.campaignId !== current.campaignId || row.propertyId !== current.ga4PropertyId || row.isSimulated
      || !dateSchema.safeParse(row.date).success || row.date < current.currentValueWindow.startDate || row.date > current.reportingDate
      || !Number.isFinite(Date.parse(row.date)) || new Date(row.date).toISOString().slice(0, 10) !== row.date
      || row.revenue === null || String(row.revenue).trim() === "" || !Number.isFinite(Number(row.revenue)))) return null;
  const sourceById = new Map(sources.map(source => [source.id, source]));
  if (records.some(row => row.campaignId !== current.campaignId || !sourceById.has(row.revenueSourceId)
    || !dateSchema.safeParse(row.date).success || row.date < "1900-01-01" || row.date > current.reportingDate
    || !Number.isFinite(Date.parse(row.date)) || new Date(row.date).toISOString().slice(0, 10) !== row.date
    || row.revenue === null || String(row.revenue).trim() === "" || !Number.isFinite(Number(row.revenue)))) return null;
  try {
    assertGa4RevenueMaterializationComplete(sources, records);
    assertGa4RevenueCurrencyIntegrity(records.map(row => ({ ...row, sourceCurrency: sourceById.get(row.revenueSourceId)?.currency })), current.currency);
  } catch { return null; }
  const revenueAt = (date: string) => {
    const totals = new Map<string, { aggregate: number; attributed: number; hasAggregate: boolean }>();
    for (const row of records.filter(row => row.date <= date)) {
      const total = totals.get(row.revenueSourceId) || { aggregate: 0, attributed: 0, hasAggregate: false };
      if (row.subCampaignUrn) total.attributed += Number(row.revenue);
      else { total.aggregate += Number(row.revenue); total.hasAggregate = true; }
      totals.set(row.revenueSourceId, total);
    }
    return daily.filter(row => row.date <= date).reduce((sum, row) => sum + Number(row.revenue), 0)
      + Array.from(totals.values()).reduce((sum, total) => sum + selectRevenueRecordTotal(total), 0);
  };
  if (Math.abs(revenueAt(current.reportingDate) - current.totals.revenue.value) >= 0.005) return null;
  const prior = revenueAt(previous.reportingDate);
  return Number.isFinite(prior) ? Number(prior.toFixed(2)) : null;
}

export function evaluateExecutiveSummaryTrajectory(currentRow: MetricSnapshot | null, previousRow: MetricSnapshot | null, revenueHistory?: ExecutiveSummaryRevenueHistory) {
  const current = parseExecutiveSummaryDailySnapshot(currentRow);
  const previous = parseExecutiveSummaryDailySnapshot(previousRow);
  if (!current || !previous) return { available: false as const, trajectory: null, trendPercentage: null, reason: "not_enough_history" };
  const sameContract = current.campaignId === previous.campaignId
    && current.currency === previous.currency
    && current.ga4PropertyId === previous.ga4PropertyId
    && current.ga4CampaignFilter === previous.ga4CampaignFilter
    && current.performanceSummaryVersion === previous.performanceSummaryVersion
    && current.currentValueWindow.mode === previous.currentValueWindow.mode
    && current.currentValueWindow.startDate === previous.currentValueWindow.startDate
    && current.currentValueWindow.reportingTimeZone === previous.currentValueWindow.reportingTimeZone
    && daysBetween(current.reportingDate, previous.reportingDate) === 7;
  if (!sameContract) return { available: false as const, trajectory: null, trendPercentage: null, reason: "incompatible_history" };
  const sameSources = JSON.stringify(current.sourceSignature) === JSON.stringify(previous.sourceSignature);
  const reconstructedRevenue = sameSources ? null : reconcileExecutiveRevenueHistory(current, previous, revenueHistory);
  if (!sameSources && reconstructedRevenue === null) return { available: false as const, trajectory: null, trendPercentage: null, reason: "incompatible_history" };
  const currentRevenue = current.totals.revenue;
  const previousRevenue = reconstructedRevenue === null ? previous.totals.revenue : { available: true, value: reconstructedRevenue };
  if (!currentRevenue.available || !previousRevenue.available || previousRevenue.value <= 0) {
    return { available: false as const, trajectory: null, trendPercentage: null, reason: "revenue_history_unavailable" };
  }
  const trendPercentage = ((currentRevenue.value - previousRevenue.value) / previousRevenue.value) * 100;
  const trajectory = trendPercentage > 10 ? "accelerating" : trendPercentage < -10 ? "declining" : "stable";
  return { available: true as const, trajectory, trendPercentage, reason: null,
    ...(reconstructedRevenue === null ? {} : { source: "dated_revenue_history" as const }) };
}

export function evaluateExecutiveSummaryTrajectoryFromFinancialDaily(
  currentRow: MetricSnapshot | null,
  previousFinancialRow: MetricSnapshot | null,
) {
  const current = parseExecutiveSummaryDailySnapshot(currentRow);
  const financialDaily = (previousFinancialRow?.metrics as any)?.financialDaily;
  const previous = financialDailySnapshotInputSchema.safeParse({
    ...financialDaily,
    campaignId: previousFinancialRow?.campaignId,
    reportingDate: previousFinancialRow?.reportingDate,
  });
  if (!current || !previous.success) {
    return { available: false as const, trajectory: null, trendPercentage: null, reason: "not_enough_history" };
  }
  const previousSnapshot = previous.data;
  const currentRevenue = current.totals.revenue;
  const previousRevenue = previousSnapshot.inputs.revenue;
  const ga4OnlyRevenue = currentRevenue.available && previousRevenue.available
    && currentRevenue.sources.length === 1 && currentRevenue.sources[0] === "ga4"
    && previousRevenue.sources.length === 1 && previousRevenue.sources[0] === "ga4"
    && !current.sourceSignature.some((identity) => identity.startsWith("revenue_source:"));
  const sameContract = ga4OnlyRevenue
    && current.campaignId === previousSnapshot.campaignId
    && current.currency === previousSnapshot.currency
    && current.currentValueWindow.mode === previousSnapshot.currentValueWindow.mode
    && current.currentValueWindow.startDate === previousSnapshot.currentValueWindow.startDate
    && current.currentValueWindow.reportingTimeZone === previousSnapshot.currentValueWindow.reportingTimeZone
    && daysBetween(current.reportingDate, previousSnapshot.reportingDate) === 7;
  if (!sameContract) {
    return { available: false as const, trajectory: null, trendPercentage: null, reason: "incompatible_history" };
  }
  const previousRevenueValue = Number(previousRevenue.value);
  if (!Number.isFinite(previousRevenueValue) || previousRevenueValue <= 0) {
    return { available: false as const, trajectory: null, trendPercentage: null, reason: "revenue_history_unavailable" };
  }
  const trendPercentage = ((currentRevenue.value - previousRevenueValue) / previousRevenueValue) * 100;
  const trajectory = trendPercentage > 10 ? "accelerating" : trendPercentage < -10 ? "declining" : "stable";
  return { available: true as const, trajectory, trendPercentage, reason: null, source: "financial_daily_fallback" as const };
}
