import { resolveGA4KpiMetricIdentity } from "./ga4-kpi-metric-identity";

// Validate the saved list before any identity lookup, scoring or editor renders.
// Keep valid records unchanged; a bad row must not become an empty/zero target.
export function isValidGA4TargetList(value: unknown, campaignId: string, kind: "kpi" | "benchmark"): boolean {
  if (!Array.isArray(value)) return false;
  const ids = new Set<string>();
  const numeric = (v: unknown) => (typeof v === "number" || typeof v === "string" && v.trim() !== "") && Number.isFinite(Number(v));
  return value.every(row => {
    if (!row || typeof row !== "object" || Array.isArray(row)
      || row.campaignId !== campaignId || row.platformType !== "google_analytics"
      || !["id", "name", "unit", "category", "status"].every(key => typeof row[key] === "string" && row[key].trim())
      || ids.has(row.id) || !numeric(row[kind === "kpi" ? "targetValue" : "benchmarkValue"])) return false;
    ids.add(row.id);
    if (!["currentValue", "lastComputedValue", "variance", "alertThreshold"].every(key => row[key] == null || numeric(row[key]))) return false;
    if (!["metric", "description", "timeframe", "period", "rollingAverage", "priority", "benchmarkType", "sourceType", "metricKey",
      "source", "industry", "geoLocation", "competitorName", "confidenceLevel", "applyTo", "specificCampaignId", "linkedInCampaignName",
      "alertCondition", "alertFrequency", "emailRecipients"].every(key => row[key] == null || typeof row[key] === "string")) return false;
    if (!["alertsEnabled", "emailNotifications", "slackNotifications"].every(key => row[key] == null || typeof row[key] === "boolean")) return false;
    return row.trackingPeriod == null || Number.isInteger(row.trackingPeriod) && row.trackingPeriod > 0;
  });
}

export type GA4KpiInputState = "ready" | "loading" | "updating" | "unavailable" | "stale";
export type GA4KpiListState = "ready" | "loading" | "failed" | "stale";
export type GA4KpiConsumerStateCode =
  | "verified"
  | "loading"
  | "updating"
  | "failed"
  | "unavailable"
  | "stale"
  | "blocked"
  | "insufficient_data";

export type GA4KpiConsumerState = {
  code: GA4KpiConsumerStateCode;
  eligible: boolean;
  label: string;
  detail: string;
};

const state = (
  code: GA4KpiConsumerStateCode,
  label: string,
  detail: string,
): GA4KpiConsumerState => ({ code, eligible: code === "verified", label, detail });

export function getGA4KpiReportingWindowLabel(metric: unknown, name?: unknown): string {
  const identity = resolveGA4KpiMetricIdentity(metric, name);
  if (identity === "revenue" || identity === "roas" || identity === "roi" || identity === "cpa") {
    return "Connected-source financial inputs";
  }
  if (identity) return "Initial import through latest published reporting date";
  return "Saved custom value (no standard GA4 reporting window)";
}

export type GA4InsightTargetPeriodCompatibility = {
  comparable: boolean;
  currentWindow: string;
  configuredPeriod: string;
  reason: string | null;
};

export function resolveGA4InsightTargetPeriodCompatibility(input: {
  metric?: unknown;
  name?: unknown;
  timeframe?: unknown;
  trackingPeriod?: unknown;
  period?: unknown;
}): GA4InsightTargetPeriodCompatibility {
  const identity = resolveGA4KpiMetricIdentity(input.metric, input.name);
  const currentWindow = getGA4KpiReportingWindowLabel(input.metric, input.name);
  const configuredPeriod = String(input.period ?? input.timeframe ?? "").trim().toLowerCase();
  if (!identity) {
    return {
      comparable: false,
      currentWindow,
      configuredPeriod: configuredPeriod || "not specified",
      reason: "A standard GA4 reporting window cannot be verified for this custom value.",
    };
  }

  // Standard GA4 KPI/Benchmark targets are absolute goals. Legacy period fields
  // are metadata and must not replace the authoritative cumulative current value.
  return {
    comparable: true,
    currentWindow,
    configuredPeriod: configuredPeriod || "absolute target",
    reason: null,
  };
}

export function resolveGA4KpiConsumerState(input: {
  metric?: unknown;
  name?: unknown;
  listState: GA4KpiListState;
  trafficState: GA4KpiInputState;
  revenueState: GA4KpiInputState;
  spendState: GA4KpiInputState;
  financialConversionsState?: GA4KpiInputState;
  missingDependencies?: string[];
  sufficiencyReason?: string | null;
  entityLabel?: "KPI" | "Benchmark";
}): GA4KpiConsumerState {
  const entityLabel = input.entityLabel || "KPI";
  if (input.listState === "loading") {
    return state("loading", "Loading", `The ${entityLabel} list is still loading.`);
  }
  if (input.listState === "failed") {
    return state("failed", "Failed", `The ${entityLabel} list could not be loaded.`);
  }
  if (input.listState === "stale") {
    return state("stale", "Last-good — not verified", `The last loaded ${entityLabel} row is visible, but its current state was not freshly verified.`);
  }

  const identity = resolveGA4KpiMetricIdentity(input.metric, input.name);
  const requiredStates: GA4KpiInputState[] = [];
  if (identity === "revenue") requiredStates.push(input.revenueState);
  else if (identity === "roas" || identity === "roi") requiredStates.push(input.revenueState, input.spendState);
  else if (identity === "cpa") requiredStates.push(input.financialConversionsState ?? input.trafficState, input.spendState);
  else if (identity) requiredStates.push(input.trafficState);

  if (requiredStates.includes("unavailable")) {
    return state("unavailable", "Unavailable", "A required source input could not be verified.");
  }
  if (requiredStates.includes("stale")) {
    return state("stale", "Last-good — not verified", "The latest source update could not be verified. Showing the previously loaded value.");
  }
  if (requiredStates.includes("loading")) {
    return state("loading", "Loading", "Required source inputs are still loading.");
  }
  if (requiredStates.includes("updating")) {
    return state("updating", "Updating", "Checking the latest update. Scoring resumes automatically when verification finishes.");
  }
  const missing = input.missingDependencies || [];
  if (missing.length > 0) {
    return state("blocked", "Blocked", `Missing ${missing.join(" + ")}.`);
  }
  if (input.sufficiencyReason) {
    return state("insufficient_data", "Insufficient data", input.sufficiencyReason);
  }
  return state("verified", "Verified current value", "Required browser inputs are available for evaluation.");
}
