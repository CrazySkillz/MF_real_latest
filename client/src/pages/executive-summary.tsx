import { formatConversionCredit, formatRoasRatio } from "@shared/metric-math";
import { useParams } from "wouter";
import { useQuery } from "@tanstack/react-query";
import { useRef } from "react";
import { Button } from "@/components/ui/button";
import { validateFinancialAnalysisResponse } from "@/lib/financial-executive-actions";
import { Briefcase, TrendingUp, TrendingDown, Target, Users, DollarSign, Award, AlertTriangle, CheckCircle, Zap, Eye, BarChart3, Clock, ArrowUpRight, ArrowDownRight, Brain, Activity, ChevronDown, Percent } from "lucide-react";
import Navigation from "@/components/layout/navigation";
import Sidebar from "@/components/layout/sidebar";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import { LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, PieChart, Pie, Cell, AreaChart, Area, BarChart, Bar } from "recharts";
import { format } from "date-fns";
import { classifyKpiBandWithPolicy, computeAttainmentFillPct, computeAttainmentPct, computeBenchmarkThresholdResult, isLowerIsBetterKpi, resolveKpiThresholdPolicy } from "@shared/kpi-math";

const executiveNumber = (value: unknown) => (typeof value === "number" || typeof value === "string"
  && /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(value.trim())) && Number.isFinite(Number(value));

export function validateExecutiveSummaryResponse(data: any, campaignId: string) {
  const invalid = () => { throw new Error("Executive Summary inputs could not be verified"); };
  if (data?.campaign?.id !== campaignId || !Array.isArray(data.kpiProgress) || !Array.isArray(data.benchmarkComparison)
    || !Array.isArray(data.dataFreshness?.warnings)) invalid();
  for (const [kind, rows] of [["kpis", data.kpiProgress], ["benchmarks", data.benchmarkComparison]] as const) {
    const coverage = data.targetCoverage?.[kind];
    if (!coverage || typeof coverage.readFailed !== "boolean" || coverage.evaluated !== rows.length
      || (coverage.configured === null ? !coverage.readFailed || coverage.unavailable !== null
        : !Number.isInteger(coverage.configured) || coverage.configured < rows.length
          || coverage.unavailable !== coverage.configured - rows.length)) invalid();
    for (const row of rows) {
      if (!row || typeof row.metricKey !== "string" || !row.metricKey.trim() || typeof row.unit !== "string"
        || (kind === "kpis" ? typeof row.name !== "string" || typeof row.kpiId !== "string"
          || !executiveNumber(row.current) || !executiveNumber(row.target) || Number(row.target) <= 0
          : typeof row.metric !== "string" || !executiveNumber(row.yours)
            || !executiveNumber(row.benchmark) || Number(row.benchmark) <= 0)) invalid();
    }
  }
  if (data.dataFreshness.warnings.some((warning: any) => !warning || typeof warning.source !== "string"
    || typeof warning.message !== "string" || !["low", "medium", "high"].includes(warning.severity))) invalid();
  if (data.health?.trajectory != null && (!["accelerating", "stable", "declining"].includes(data.health.trajectory)
    || typeof data.health.trendPercentage !== "number" || !Number.isFinite(data.health.trendPercentage))) invalid();
  return data;
}

export function validateExecutiveOutcomeResponse(data: any, campaign: any) {
  validateFinancialAnalysisResponse(data, campaign);
  const totals = data.performanceSummary.totals;
  for (const name of ["users", "sessions", "impressions", "clicks", "leads", "engagementRate"]) {
    const metric = totals[name];
    if (name === "engagementRate" && metric == null) continue;
    if (!metric || typeof metric.available !== "boolean" || !Array.isArray(metric.sources) || !Array.isArray(metric.unavailableReasons)
      || metric.available && (!executiveNumber(metric.value) || Number(metric.value) < 0 || metric.sources.length === 0
        || (name === "engagementRate" ? Number(metric.value) > 100 : !Number.isInteger(Number(metric.value))))) {
      throw new Error("Executive Summary metrics could not be verified");
    }
  }
  if (Object.values(totals).some((metric: any) => !metric || !Array.isArray(metric.sources)
    || metric.sources.some((source: any) => typeof source !== "string") || !Array.isArray(metric.unavailableReasons)
    || metric.unavailableReasons.some((reason: any) => typeof reason !== "string"))) throw new Error("Invalid Executive Summary metric details");
  return data;
}

export function validateExecutiveTrajectoryResponse(data: any, outcome: any, campaign: any) {
  const summary = outcome.performanceSummary, window = summary.currentValueWindow;
  const comparison = new Date(`${window.endDate}T00:00:00.000Z`); comparison.setUTCDate(comparison.getUTCDate() - 7);
  const basis = data?.basis;
  if (data?.success !== true || data.campaignId !== campaign.id || data.reportingDate !== window.endDate
    || data.comparisonDate !== comparison.toISOString().slice(0, 10) || typeof data.available !== "boolean"
    || (data.available ? !["accelerating", "stable", "declining"].includes(data.trajectory)
      || typeof data.trendPercentage !== "number" || !Number.isFinite(data.trendPercentage)
      || data.trajectory !== (data.trendPercentage > 10 ? "accelerating" : data.trendPercentage < -10 ? "declining" : "stable")
      || !basis || data.reason != null
      : data.trajectory !== null || data.trendPercentage !== null || typeof data.reason !== "string")) {
    throw new Error("Executive Summary comparison could not be verified");
  }
  if (basis && (basis.currency !== String(campaign.currency || "USD").trim().toUpperCase()
    || ["mode", "startDate", "endDate", "dataThroughDate", "nativeDataThroughDate", "reportingTimeZone"]
      .some(key => basis.currentValueWindow?.[key] !== window[key])
    || basis.revenue?.available !== summary.totals.revenue.available
    || basis.revenue.available && (!executiveNumber(basis.revenue.value)
      || Math.abs(Number(basis.revenue.value) - Number(summary.totals.revenue.value)) >= 0.005))) {
    throw new Error("Executive Summary comparison does not match the current totals");
  }
  return data;
}

export function validateExecutiveTargetConsistency(data: any, outcome: any, campaign: any) {
  const targets = [...data.kpiProgress.map((row: any) => ({ ...row, value: row.current })),
    ...data.benchmarkComparison.map((row: any) => ({ ...row, value: row.yours }))];
  const sources = outcome.performanceSummary.sources.filter((source: any) => source.connected === true && source.category !== "financial");
  // GA4-only goals and totals share the campaign's imported scope. Never substitute
  // a multi-platform aggregate for a platform-scoped target assessment.
  if (!targets.length || sources.length !== 1 || sources[0].id !== "ga4") return data;
  const basis = data.ga4TargetWindow, window = outcome.performanceSummary.currentValueWindow;
  if (!basis || basis.currency !== campaign.currency || basis.campaignFilter !== (campaign.ga4CampaignFilter || null)
    || ["startDate", "endDate", "reportingTimeZone"].some(key => basis[key] !== window[key])) {
    throw new Error("Executive Summary targets do not match the current reporting window");
  }
  for (const row of targets) {
    const metric = outcome.performanceSummary.totals[row.metricKey === "engagement_rate" ? "engagementRate" : row.metricKey];
    const difference = Math.abs(Number(row.value) - Number(metric?.value));
    if (metric?.available !== true || !executiveNumber(metric.value)
      || (["users", "sessions", "conversions", "clicks", "impressions"].includes(row.metricKey) ? difference !== 0 : difference >= 0.005)) {
      throw new Error("Executive Summary targets do not match the current saved values");
    }
  }
  return data;
}

function formatExecutiveCurrency(amount: number, currencyCode: unknown, showCents: boolean = false): string {
  const normalizedCurrency = String(currencyCode || "").trim().toUpperCase();
  if (!/^[A-Z]{3}$/.test(normalizedCurrency)) return "Unavailable";
  try {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: normalizedCurrency,
      minimumFractionDigits: showCents ? 2 : 0,
      maximumFractionDigits: showCents ? 2 : 0,
    }).format(amount);
  } catch {
    return "Unavailable";
  }
}

export default function ExecutiveSummary() {
  const { id: campaignId } = useParams();

  const { data: campaign, isLoading: campaignLoading, error: campaignError, refetch: retryCampaign } = useQuery<any>({
    queryKey: ["/api/campaigns", campaignId],
    enabled: !!campaignId,
    queryFn: async () => {
      const response = await fetch(`/api/campaigns/${campaignId}`, { credentials: "include" });
      if (!response.ok) throw Object.assign(new Error("Unable to load campaign"), { status: response.status });
      const data = await response.json();
      if (data?.id !== campaignId || typeof data.name !== "string") throw new Error("Campaign response could not be verified");
      return data;
    },
  });
  const executiveScope = JSON.stringify([campaignId, campaign?.currency, campaign?.reportingTimeZone, campaign?.ga4CampaignFilter]);

  const executiveOutcomeDateRange = "90days";
  const { data: latestTotals, dataUpdatedAt: outcomeTotalsUpdatedAt, isLoading: outcomeTotalsLoading, isFetching: totalsFetching, error: outcomeTotalsError, refetch: retryTotals } = useQuery<any>({
    queryKey: [`/api/campaigns/${campaignId}/outcome-totals`, executiveOutcomeDateRange, "live", "executive-summary", executiveScope],
    enabled: !!campaignId && campaign?.id === campaignId,
    queryFn: async () => {
      const url = `/api/campaigns/${campaignId}/outcome-totals?dateRange=${executiveOutcomeDateRange}&captureExecutiveSnapshot=1&executiveFinancialScope=campaign_to_date`;
      const resp = await fetch(url, { credentials: "include" });
      if (!resp.ok) throw Object.assign(new Error(`Executive Summary outcome totals request failed (${resp.status})`), { status: resp.status });
      return validateExecutiveOutcomeResponse(await resp.json(), campaign);
    },
    refetchOnMount: "always",
    refetchOnWindowFocus: true,
    refetchInterval: 60000,
    refetchIntervalInBackground: false,
    staleTime: 0,
  });

  const { data: latestSummary, isLoading: summaryLoading, isFetching: summaryFetching, error: summaryError, refetch: retrySummary } = useQuery<any>({
    queryKey: ["/api/campaigns", campaignId, "executive-summary", "live", executiveScope, outcomeTotalsUpdatedAt],
    enabled: !!latestTotals && campaign?.id === campaignId,
    queryFn: async () => {
      const resp = await fetch(`/api/campaigns/${campaignId}/executive-summary`);
      if (!resp.ok) throw Object.assign(new Error("Unable to load Executive Summary"), { status: resp.status });
      return validateExecutiveTargetConsistency(validateExecutiveSummaryResponse(await resp.json(), String(campaignId)), latestTotals, campaign);
    },
    refetchOnMount: "always",
    refetchOnWindowFocus: true,
    refetchInterval: 60000,
    refetchIntervalInBackground: false,
    staleTime: 0,
  });

  const executiveTrajectoryReportingDate = String(latestTotals?.performanceSummary?.currentValueWindow?.endDate || "");
  const { data: latestTrajectory, isLoading: executiveTrajectoryLoading, isFetching: trajectoryFetching, error: executiveTrajectoryError, refetch: retryTrajectory } = useQuery<any>({
    queryKey: ["/api/campaigns", campaignId, "executive-summary", "trajectory", executiveTrajectoryReportingDate, outcomeTotalsUpdatedAt, executiveScope],
    enabled: !!campaignId && /^\d{4}-\d{2}-\d{2}$/.test(executiveTrajectoryReportingDate),
    queryFn: async () => {
      const resp = await fetch(`/api/campaigns/${campaignId}/executive-summary/trajectory?reportingDate=${encodeURIComponent(executiveTrajectoryReportingDate)}`, { credentials: "include" });
      if (!resp.ok) throw Object.assign(new Error(`Executive Summary trajectory request failed (${resp.status})`), { status: resp.status });
      return validateExecutiveTrajectoryResponse(await resp.json(), latestTotals, campaign);
    },
    refetchOnMount: "always",
    refetchOnWindowFocus: true,
    staleTime: 0,
  });

  const verifiedView = useRef<{ scope: string; summary: any; totals: any; trajectory: any } | null>(null);
  const readErrors = [campaignError, summaryError, outcomeTotalsError, executiveTrajectoryError];
  const readError = readErrors.find(Boolean);
  const accessLost = readErrors.some((error: any) => [401, 403, 404].includes(error?.status));
  const reading = summaryFetching || totalsFetching || trajectoryFetching;
  if (verifiedView.current?.scope !== executiveScope || accessLost) verifiedView.current = null;
  if (!readError && !reading && campaign?.id === campaignId && latestSummary && latestTotals
    && (!executiveTrajectoryReportingDate || latestTrajectory)) {
    verifiedView.current = { scope: executiveScope, summary: latestSummary, totals: latestTotals, trajectory: latestTrajectory };
  }
  const view = verifiedView.current;
  const executiveSummary = view?.summary, outcomeTotals = view?.totals, executiveTrajectoryData = view?.trajectory;
  const retryExecutiveReads = async () => {
    const checkedCampaign = await retryCampaign();
    if (checkedCampaign.error || checkedCampaign.data?.id !== campaignId) return;
    if (!campaign) return; // Newly enabled queries load after the campaign request succeeds.
    await Promise.all([retrySummary(), retryTotals()]);
    if (executiveTrajectoryReportingDate) await retryTrajectory();
  };

  if (!view && !readError && (campaignLoading || summaryLoading || outcomeTotalsLoading || executiveTrajectoryLoading || reading)) {
    return (
      <div className="min-h-screen bg-background">
        <Navigation />
        <div className="flex">
          <Sidebar />
          <main className="flex-1 p-8">
            <div className="animate-pulse space-y-6">
              <div className="h-8 bg-muted rounded w-1/3"></div>
              <div className="grid gap-4 md:grid-cols-4">
                {Array.from({ length: 4 }).map((_, i) => (
                  <div key={i} className="h-24 bg-muted rounded"></div>
                ))}
              </div>
            </div>
          </main>
        </div>
      </div>
    );
  }

  if (!view || !campaign) {
    return (
      <div className="min-h-screen bg-background">
        <Navigation />
        <div className="flex">
          <Sidebar />
          <main className="flex-1 p-8">
            <div className="text-center py-8">
              <h1 className="text-xl font-semibold text-foreground mb-2">
                {(campaignError as any)?.status === 404 ? 'Campaign Not Found' : accessLost ? 'Executive Summary Access Unavailable' : 'Unable to Load Executive Summary'}
              </h1>
              <p className="text-muted-foreground/70">
                {accessLost ? 'Campaign access is unavailable. Return to your campaigns or sign in again.' : 'Executive Summary data could not be loaded safely. Please try again.'}
              </p>
              {!accessLost && <Button variant="outline" className="mt-3" onClick={retryExecutiveReads}>Retry</Button>}
            </div>
          </main>
        </div>
      </div>
    );
  }

  const executiveCurrency = String((campaign as any)?.currency || "").trim().toUpperCase();
  const formatCurrency = (amount: number, showCents: boolean = false) =>
    formatExecutiveCurrency(amount, executiveCurrency, showCents);

  // Format text strings that contain dollar amounts with commas
  const formatRecommendationText = (text: string): string => {
    if (!text) return text;
    // Match dollar amounts like $123456 or -$123456 and format them with commas
    return text.replace(/([+-]?)\$(\d+)(?!\.\d)/g, (match, sign, number) => {
      const formatted = parseInt(number).toLocaleString('en-US');
      return `${sign}$${formatted}`;
    });
  };

  const getInsightIcon = (type: string) => {
    switch (type) {
      case 'success':
        return <CheckCircle className="w-5 h-5 text-green-600" />;
      case 'opportunity':
        return <Target className="w-5 h-5 text-blue-600" />;
      case 'risk':
        return <AlertTriangle className="w-5 h-5 text-orange-600" />;
      case 'trend':
        return <TrendingUp className="w-5 h-5 text-purple-600" />;
      default:
        return <Eye className="w-5 h-5 text-muted-foreground" />;
    }
  };

  const performanceSummary = (outcomeTotals as any)?.performanceSummary;
  const currentValueWindow = (performanceSummary as any)?.currentValueWindow;
  const aggregateSources = Array.isArray((performanceSummary as any)?.sources) ? (performanceSummary as any).sources : [];
  const ga4AggregateSource = aggregateSources.find((source: any) => source?.id === "ga4" && source?.connected === true);
  const usesGA4ExecutiveHistory = Boolean(ga4AggregateSource) || (outcomeTotals as any)?.ga4?.connected === true;
  const hasAuthoritativeGA4Window = (performanceSummary as any)?.version === "performance_summary_aggregate_v3"
    && (currentValueWindow?.mode === "initial_import_to_latest_completed_day" || currentValueWindow?.mode === "initial_import_to_latest_available_day")
    && currentValueWindow?.dataThroughDate === currentValueWindow?.endDate
    && /^\d{4}-\d{2}-\d{2}$/.test(String(currentValueWindow?.startDate || ""))
    && /^\d{4}-\d{2}-\d{2}$/.test(String(currentValueWindow?.endDate || ""))
    && currentValueWindow.startDate <= currentValueWindow.endDate && usesGA4ExecutiveHistory;
  const executiveWindowDescription = (currentValueWindow?.mode === "initial_import_to_latest_completed_day" || currentValueWindow?.mode === "initial_import_to_latest_available_day")
    && /^\d{4}-\d{2}-\d{2}$/.test(String(currentValueWindow?.startDate || ""))
    && /^\d{4}-\d{2}-\d{2}$/.test(String(currentValueWindow?.endDate || ""))
    && currentValueWindow.startDate <= currentValueWindow.endDate
    ? `Through ${currentValueWindow.endDate}${currentValueWindow.mode === "initial_import_to_latest_available_day" ? " (includes provisional data)" : ""}`
    : "Current view";
  const aggregateMetric = (metricName: string) => (performanceSummary as any)?.totals?.[metricName];
  const aggregateMetricAvailable = (metricName: string) => aggregateMetric(metricName)?.available === true;
  const aggregateMetricValue = (metricName: string): number => {
    const metric = aggregateMetric(metricName);
    return metric?.available === true && metric?.value !== null ? Number(metric.value) || 0 : 0;
  };
  const aggregateMetricReason = (metricName: string): string => {
    if ((metricName === "clicks" || metricName === "impressions") && !aggregateMetricAvailable(metricName)) {
      return "Unavailable from connected sources";
    }
    const reasons = aggregateMetric(metricName)?.unavailableReasons;
    return Array.isArray(reasons) && reasons.length > 0 ? reasons[0] : "Not available from connected sources";
  };
  const aggregateMetricSourceLabel = (metricName: string): string => {
    const sources = aggregateMetric(metricName)?.sources;
    return Array.isArray(sources) && sources.length > 0 ? `Sources: ${sources.join(", ")}` : aggregateMetricReason(metricName);
  };
  const formatAggregateInteger = (metricName: string) =>
    aggregateMetricAvailable(metricName) ? (metricName === "conversions" ? formatConversionCredit(aggregateMetricValue(metricName)) : Math.trunc(aggregateMetricValue(metricName)).toLocaleString()) : "Unavailable";
  const formatAggregateCurrency = (metricName: string, showCents: boolean = true) =>
    aggregateMetricAvailable(metricName) ? formatCurrency(aggregateMetricValue(metricName), showCents) : "Unavailable";
  const formatAggregatePercent = (metricName: string) =>
    aggregateMetricAvailable(metricName) ? `${aggregateMetricValue(metricName).toFixed(2)}%` : "Unavailable";
  const formatAggregateRatio = (metricName: string) => {
    if (!aggregateMetricAvailable(metricName)) return "Unavailable";
    return `${aggregateMetricValue(metricName).toFixed(2)}x`;
  };
  const websiteOutcomeMetricLabels: Record<string, string> = { cvr: "Conversion Rate", revenue: "Revenue", conversions: "Conversions" };
  const formatMetricLabelList = (labels: string[]): string => labels.length <= 1
    ? labels[0] || "website outcomes"
    : labels.length === 2
      ? `${labels[0]} and ${labels[1]}`
      : `${labels.slice(0, -1).join(", ")}, and ${labels[labels.length - 1]}`;
  const getRecommendationExpectedImpactItems = (rec: any): string[] => {
    if (rec?.category !== "Website Outcomes") return [];
    const webMetrics: string[] = [];
    if (aggregateMetricAvailable("users")) webMetrics.push(`${formatAggregateInteger("users")} users`);
    if (aggregateMetricAvailable("sessions")) webMetrics.push(`${formatAggregateInteger("sessions")} sessions`);
    if (aggregateMetricAvailable("conversions")) webMetrics.push(`${formatAggregateInteger("conversions")} conversions`);
    if (aggregateMetricAvailable("revenue")) webMetrics.push(`${formatAggregateCurrency("revenue")} total connected revenue`);
    if (aggregateMetricAvailable("cvr")) webMetrics.push(`${formatAggregatePercent("cvr")} conversion rate`);
    const expectedImpact = String(rec?.expectedImpact || "");
    const unavailableTargetText = "No KPI or Benchmark target is available for conversion rate, revenue, or conversions, so quality cannot be judged yet.";
    const targetText = expectedImpact.includes(unavailableTargetText)
      ? unavailableTargetText
      : (expectedImpact.match(/KPI or Benchmark targets exist for [^.]+; compare against those targets before judging quality\./)?.[0] || "");
    const evidenceText = webMetrics.length > 0 ? `Current evidence: ${webMetrics.join(", ")}.` : "";
    const targetMetrics = new Set(Object.keys(websiteOutcomeMetricLabels));
    const targetComparisons: string[] = [];
    const exceptionMetricLabels: string[] = [];
    executiveKpiProgress.forEach((kpi: any) => {
      const metric = resolveExecutiveKpiMetric(kpi);
      if (!metric || !targetMetrics.has(metric)) return;
      const target = Number(kpi.target) || 0;
      if (target <= 0) return;
      const targetState = resolveExecutiveKpiTargetState(kpi);
      if (!targetState) return;
      const isBelow = targetState?.band === "below";
      if (isBelow) exceptionMetricLabels.push(websiteOutcomeMetricLabels[metric]);
      targetComparisons.push(`${websiteOutcomeMetricLabels[metric]} KPI is ${isBelow ? "below target" : "on track"}`);
    });
    executiveBenchmarkComparison.forEach((bm: any) => {
      const metric = bm.aggregateMetric || resolveKpiAggregateMetric(bm);
      if (!metric || !targetMetrics.has(metric)) return;
      const benchmark = Number(bm.benchmark) || 0;
      if (benchmark <= 0) return;
      const isBelow = bm.status !== "on_track";
      if (isBelow) exceptionMetricLabels.push(websiteOutcomeMetricLabels[metric]);
      const benchmarkState = bm.status === "behind" ? "is behind benchmark" : bm.status === "needs_attention" ? "needs attention" : "is on track";
      targetComparisons.push(`${websiteOutcomeMetricLabels[metric]} Benchmark ${benchmarkState}`);
    });
    targetComparisons.splice(0, targetComparisons.length, ...Array.from(new Set(targetComparisons)).sort((left, right) => left.localeCompare(right)));
    const orderedExceptionMetricLabels = Array.from(new Set(exceptionMetricLabels)).sort((left, right) => left.localeCompare(right));
    const targetComparisonText = targetComparisons.length > 0
      ? `Target check: ${targetComparisons.join("; ")}.`
      : targetText
        ? targetText
        : "";
    const nextActionText = targetComparisons.length === 0
      ? "Next action: create or confirm KPI/Benchmark targets for conversion rate, revenue, and conversions before judging quality."
      : orderedExceptionMetricLabels.length > 0
        ? `Next action: investigate ${formatMetricLabelList(orderedExceptionMetricLabels)}, then inspect the relevant measurement and reporting inputs.`
        : "Next action: continue monitoring these outcome targets.";
    return [evidenceText, targetComparisonText, nextActionText]
      .filter(Boolean)
      .map((item) => formatRecommendationText(item));
  };
  const pickFirstAvailableMetric = (metricNames: string[]) =>
    metricNames.find((metricName) => aggregateMetricAvailable(metricName)) || metricNames[0];
  const reachMetricKey = pickFirstAvailableMetric(["impressions", "users", "sessions"]);
  const reachMetricLabels: Record<string, string> = {
    impressions: "Impressions",
    users: "Users",
    sessions: "Sessions",
  };
  const engagementMetricKey = pickFirstAvailableMetric(["clicks", "sessions", "users"]);
  const engagementMetricLabels: Record<string, string> = {
    clicks: "Clicks",
    sessions: "Sessions",
    users: "Users",
  };
  const conversionRateLabel = performanceSummary?.totals?.cvr?.sources?.includes("clicks") ? "Click-Through CVR" : "Conversion Rate";
  const roiAvailable = aggregateMetricAvailable("roi");
  const roiValue = aggregateMetricValue("roi");
  const executiveMetricParts: string[] = [];
  if (aggregateMetricAvailable("roi")) executiveMetricParts.push(`ROI is ${formatAggregatePercent("roi")}`);
  if (aggregateMetricAvailable("roas")) executiveMetricParts.push(`ROAS is ${formatAggregateRatio("roas")}`);
  const executiveMetricSummary = executiveMetricParts.length > 0
    ? `${executiveWindowDescription}: ${executiveMetricParts.join(", ")}.`
    : `${executiveWindowDescription}: ROI and ROAS are unavailable.`;
  const executiveTrajectory = usesGA4ExecutiveHistory
    ? hasAuthoritativeGA4Window && aggregateMetricAvailable("revenue") && (executiveTrajectoryData as any)?.available === true ? (executiveTrajectoryData as any).trajectory : null
    : (executiveSummary as any)?.health?.trajectory;
  const executiveTrajectoryPercentage = usesGA4ExecutiveHistory
    ? (executiveTrajectoryData as any)?.trendPercentage
    : (executiveSummary as any)?.health?.trendPercentage;
  const executiveTrajectoryLabel = executiveTrajectory && typeof executiveTrajectoryPercentage === "number" && Number.isFinite(executiveTrajectoryPercentage)
    ? `${executiveTrajectory} (${executiveTrajectoryPercentage.toFixed(1)}%)`
    : executiveTrajectory;
  const executiveTrajectoryUnavailableReason = usesGA4ExecutiveHistory
    ? !hasAuthoritativeGA4Window ? "reporting_window_unavailable"
      : !aggregateMetricAvailable("revenue") ? "revenue_history_unavailable" : String((executiveTrajectoryData as any)?.reason || "")
    : "";
  const executiveTrajectoryUnavailableLabel = executiveTrajectoryUnavailableReason === "revenue_history_unavailable"
    ? "Revenue history unavailable"
    : executiveTrajectoryUnavailableReason === "reporting_window_unavailable"
      ? "Reporting window unavailable"
    : executiveTrajectoryUnavailableReason === "incompatible_history"
      ? ""
      : "Not enough history";
  const executiveTrajectoryUnavailableDetail = usesGA4ExecutiveHistory
    ? executiveTrajectoryUnavailableReason === "reporting_window_unavailable"
      ? "The current GA4 reporting window could not be verified."
      : executiveTrajectoryUnavailableReason === "incompatible_history"
      ? "Earlier readings used different sources or reporting settings, so they cannot be compared safely."
      : executiveTrajectoryUnavailableReason === "revenue_history_unavailable"
        ? "Revenue was unavailable in one of the two readings."
        : "No matching Executive Summary reading exists for seven days earlier yet."
    : "Based on compatible aggregate snapshots, not the removed date selector.";
  const executiveTrajectoryDetail = executiveTrajectory
    ? usesGA4ExecutiveHistory
      ? (executiveTrajectoryData as any)?.source === "dated_revenue_history"
        ? "Revenue compared at both dates using the current sources and their dated records."
        : (executiveTrajectoryData as any)?.source === "financial_daily_fallback"
        ? "Revenue compared with aligned financial history from seven days earlier."
        : "Revenue compared with the matching Executive Summary reading from seven days earlier."
      : "Based on compatible aggregate snapshots, not the removed date selector."
    : executiveTrajectoryUnavailableDetail;
  const executiveTrajectorySummary = executiveTrajectory
    ? `7-day trend: ${executiveTrajectoryLabel}.`
    : executiveTrajectoryUnavailableReason === "incompatible_history"
      ? "The 7-day trend is not comparable yet."
      : ["revenue_history_unavailable", "reporting_window_unavailable"].includes(executiveTrajectoryUnavailableReason)
        ? "The 7-day trend is unavailable."
        : "The 7-day trend needs more history.";
  const kpiMetricAliases: Record<string, string> = {
    totalusers: "users",
    users: "users",
    user: "users",
    totalsessions: "sessions",
    sessions: "sessions",
    totalrevenue: "revenue",
    revenue: "revenue",
    totalconversions: "conversions",
    conversions: "conversions",
    totalspend: "spend",
    spend: "spend",
    totalclicks: "clicks",
    clicks: "clicks",
    totalimpressions: "impressions",
    impressions: "impressions",
    roas: "roas",
    roi: "roi",
    ctr: "ctr",
    cvr: "cvr",
    conversionrate: "cvr",
    cpa: "cpa",
    cpc: "cpc",
    cpm: "cpm",
  };
  const resolveKpiAggregateMetric = (kpi: any): string | null => {
    for (const candidate of [kpi?.metricKey, kpi?.metric, kpi?.name]) {
      const normalized = String(candidate || "").toLowerCase().replace(/[^a-z0-9]/g, "");
      const metricName = kpiMetricAliases[normalized];
      if (metricName && aggregateMetricAvailable(metricName)) return metricName;
    }
    return null;
  };
  const resolveExecutiveKpiMetric = (kpi: any): string =>
    String(kpi?.metricKey || kpi?.metric || "__custom__");
  const resolveExecutiveKpiTargetState = (kpi: any) => {
    const executiveKpiMetric = resolveExecutiveKpiMetric(kpi);
    const current = Number(kpi.current) || 0;
    const target = Number(kpi.target ?? kpi.targetValue) || 0;
    const lowerIsBetter = isLowerIsBetterKpi({ metric: executiveKpiMetric, name: kpi?.name || kpi?.metric });
    const policy = resolveKpiThresholdPolicy({
      metric: executiveKpiMetric,
      name: kpi?.name || kpi?.metric,
      unit: kpi?.unit,
      current,
      target,
      lowerIsBetter,
    });
    const band = target > 0
      ? classifyKpiBandWithPolicy({ current, target, lowerIsBetter, policy }) ?? "below"
      : "near";
    const attainmentPct = computeAttainmentPct({ current, target, lowerIsBetter }) ?? 0;
    return {
      executiveKpiMetric,
      current,
      target,
      band,
      fillPct: computeAttainmentFillPct(attainmentPct),
    };
  };
  const executiveKpiProgress = Array.isArray((executiveSummary as any).kpiProgress)
    ? (executiveSummary as any).kpiProgress.filter((kpi: any) =>
      Number.isFinite(Number(kpi.current)) && Number(kpi.target ?? kpi.targetValue) > 0
    )
    : [];
  const executiveBenchmarkComparison = Array.isArray((executiveSummary as any).benchmarkComparison)
    ? (executiveSummary as any).benchmarkComparison
      .map((bm: any) => {
        const aggregateBenchmarkMetric = String(bm.metricKey || bm.metric || "");
        const yours = Number(bm.yours);
        const benchmark = Number(bm.benchmark);
        if (!aggregateBenchmarkMetric || !Number.isFinite(yours) || !Number.isFinite(benchmark) || benchmark <= 0) return null;
        const threshold = computeBenchmarkThresholdResult({
          metric: aggregateBenchmarkMetric,
          name: bm?.name || bm?.metric,
          unit: bm?.unit,
          current: yours,
          benchmarkValue: benchmark,
        });
        const deltaPct = threshold.effectiveDeltaPct ?? 0;
        return {
          ...bm,
          aggregateMetric: aggregateBenchmarkMetric,
          yours,
          delta: `${deltaPct >= 0 ? '+' : ''}${deltaPct.toFixed(1)}%`,
          status: threshold.status || 'behind',
        };
      })
      .filter(Boolean)
    : [];
  const executiveKpiExceptions = executiveKpiProgress.filter((kpi: any) =>
    resolveExecutiveKpiTargetState(kpi).band === "below"
  );
  const executiveBenchmarkExceptions = executiveBenchmarkComparison.filter((bm: any) => bm.status !== "on_track");
  const hasWebAnalyticsOutcomeEvidence = aggregateSources.some((source: any) =>
    source?.connected === true && source?.category === "web_analytics"
  ) && (aggregateMetricAvailable("users") || aggregateMetricAvailable("sessions"))
    && (aggregateMetricAvailable("conversions") || aggregateMetricAvailable("revenue"));
  const websiteOutcomeExceptionMetricKeys = Array.from(new Set([...executiveKpiExceptions, ...executiveBenchmarkExceptions]
    .map((record: any) => String(record?.metricKey || record?.aggregateMetric || record?.metric || ""))
    .filter((metric) => Object.prototype.hasOwnProperty.call(websiteOutcomeMetricLabels, metric))))
    .sort((left, right) => websiteOutcomeMetricLabels[left].localeCompare(websiteOutcomeMetricLabels[right]));
  const hasWebsiteOutcomeTargetException = websiteOutcomeExceptionMetricKeys.length > 0;
  const sourceBackedRecommendations = hasWebAnalyticsOutcomeEvidence && hasWebsiteOutcomeTargetException ? [{
    category: "Website Outcomes",
    action: `Investigate ${formatMetricLabelList(websiteOutcomeExceptionMetricKeys.map((metric) => websiteOutcomeMetricLabels[metric]))}`,
  }] : [];
  const riskKpiMissCount = executiveKpiExceptions.length;
  const riskBenchmarkMissCount = executiveBenchmarkComparison.filter((bm: any) => bm.status === "behind").length;
  const benchmarkMonitorCount = executiveBenchmarkComparison.filter((bm: any) => bm.status === "needs_attention").length;
  const hasMonitorConditions = benchmarkMonitorCount > 0;
  const targetCoverage = (executiveSummary as any)?.targetCoverage;
  const [kpiCoverageComplete, benchmarkCoverageComplete] = [[targetCoverage?.kpis, executiveKpiProgress.length], [targetCoverage?.benchmarks, executiveBenchmarkComparison.length]]
    .map(([coverage, evaluated]) => coverage?.readFailed === false && Number.isInteger(coverage?.configured)
      && coverage.configured >= 0 && coverage.configured === evaluated && coverage.evaluated === evaluated && coverage.unavailable === 0);
  const targetCoverageComplete = kpiCoverageComplete && benchmarkCoverageComplete;
  const targetCoverageWarning = "Some KPI or Benchmark checks are unavailable. The risk assessment is incomplete.";
  const executiveFreshnessWarnings = Array.isArray((executiveSummary as any)?.dataFreshness?.warnings) ? (executiveSummary as any).dataFreshness.warnings : [];
  const riskFreshnessWarnings = executiveFreshnessWarnings
    .filter((warning: any) => !(hasAuthoritativeGA4Window && warning?.source === "Google Analytics"));
  if (hasAuthoritativeGA4Window) {
    riskFreshnessWarnings.push(...executiveFreshnessWarnings.filter((warning: any) =>
      warning?.source === "Google Analytics" && warning?.verificationStatus === "stale"
    ));
  }
  const orderedFreshnessWarnings = Array.from(new Map(riskFreshnessWarnings.map((warning: any) => [
    `${String(warning?.severity || "")}\u0000${String(warning?.source || "")}\u0000${String(warning?.message || "")}`,
    warning,
  ])).values()).sort((left: any, right: any) => {
    const severityOrder = Number(right?.severity === "high") - Number(left?.severity === "high");
    return severityOrder || String(left?.source || "").localeCompare(String(right?.source || "")) || String(left?.message || "").localeCompare(String(right?.message || ""));
  });
  riskFreshnessWarnings.splice(0, riskFreshnessWarnings.length, ...orderedFreshnessWarnings);
  const trendPercentage = usesGA4ExecutiveHistory
    ? executiveTrajectory ? Number((executiveTrajectoryData as any)?.trendPercentage) || 0 : 0
    : Number((executiveSummary as any)?.health?.trendPercentage) || 0;
  const paidRiskSources = aggregateSources.filter((source: any) =>
    source?.connected === true &&
    source?.category === "paid_media" &&
    Array.isArray(source?.includedMetrics) &&
    ["spend", "revenue", "conversions"].some((metricName) => source.includedMetrics.includes(metricName))
  );
  const paidSpendTotal = paidRiskSources.reduce((sum: number, source: any) => sum + (Number(source?.metrics?.spend) || 0), 0);
  const paidTopSpendShare = paidSpendTotal > 0
    ? Math.max(...paidRiskSources.map((source: any) => ((Number(source?.metrics?.spend) || 0) / paidSpendTotal) * 100))
    : 0;
  const paidConcentrationRisk = paidRiskSources.length === 1 || paidTopSpendShare > 70;
  const roiRoasRisk = (aggregateMetricAvailable("roi") && aggregateMetricValue("roi") < 0) || (aggregateMetricAvailable("roas") && aggregateMetricValue("roas") < 1);
  const trendRisk = executiveTrajectory === "declining" && trendPercentage < -15;
  const displayedRiskFactors = [
    ...(paidConcentrationRisk && paidRiskSources.length > 0 ? [{ type: "concentration", message: paidRiskSources.length === 1 ? "Single paid platform connected" : `${paidTopSpendShare.toFixed(0)}% paid spend concentration` }] : []),
    ...(trendRisk ? [{ type: "trend", message: `Performance declining ${Math.abs(trendPercentage).toFixed(0)}% - intervention needed` }] : []),
    ...(aggregateMetricAvailable("roi") && aggregateMetricValue("roi") < 0 ? [{ type: "performance", message: "Negative ROI - immediate optimization required" }] : []),
    ...(aggregateMetricAvailable("roas") && aggregateMetricValue("roas") < 1 ? [{ type: "performance", message: "ROAS below breakeven - review campaign strategy" }] : []),
    ...(riskKpiMissCount > 0 ? [{ type: "kpi", message: `${riskKpiMissCount} KPI${riskKpiMissCount === 1 ? " is" : "s are"} below target` }] : []),
    ...(riskBenchmarkMissCount > 0 ? [{ type: "benchmark", message: `${riskBenchmarkMissCount} benchmark${riskBenchmarkMissCount === 1 ? " is" : "s are"} classified behind benchmark` }] : []),
    ...riskFreshnessWarnings.map((warning: any) => ({ type: "freshness", message: warning.message })),
  ];
  const displayedRiskLevel = (aggregateMetricAvailable("roi") && aggregateMetricValue("roi") < 0) || riskFreshnessWarnings.some((warning: any) => warning.severity === "high")
    ? "high"
    : displayedRiskFactors.length > 0 ? "medium" : targetCoverageComplete ? "low" : "incomplete";
  const displayedRiskExplanation = (displayedRiskLevel === "low"
    ? hasMonitorConditions
      ? "No configured risk factor meets the risk threshold; lower-severity exceptions require monitoring."
      : !aggregateMetricAvailable("roi") && !aggregateMetricAvailable("roas")
        ? "Low based on available data; ROI and ROAS are unavailable."
        : "No configured risk factors identified from available connected-source inputs."
    : displayedRiskFactors.length > 0 ? `${displayedRiskFactors.map((factor) => factor.message).join(". ")}.` : "")
    + (targetCoverageComplete ? "" : ` ${targetCoverageWarning}`);
  const executiveSummaryNarrative = `${executiveMetricSummary} Risk: ${displayedRiskLevel}. ${executiveTrajectorySummary}`;
  const executiveSummaryBullets = [
    ...(executiveMetricParts.length > 0 ? executiveMetricParts.map((part) => `${part}.`) : ["ROI and ROAS are unavailable."]),
    `Risk: ${displayedRiskLevel}.`,
    executiveTrajectorySummary,
  ];
  const kpiRiskStatus = riskKpiMissCount > 0 ? "Risk" : !kpiCoverageComplete ? "Incomplete" : executiveKpiProgress.length > 0 ? "No Risk" : "Not Applicable";
  const kpiRiskDetail = (riskKpiMissCount > 0
    ? `${riskKpiMissCount} KPI${riskKpiMissCount === 1 ? " is" : "s are"} classified below target`
    : executiveKpiProgress.length > 0 ? "Mapped KPIs meet the configured target policy" : "No evaluable campaign KPIs available")
    + (kpiCoverageComplete ? "" : ". Some configured KPI checks could not be evaluated.");
  const benchmarkRiskStatus = riskBenchmarkMissCount > 0 ? "Risk" : benchmarkMonitorCount > 0 ? "Monitor" : !benchmarkCoverageComplete ? "Incomplete" : executiveBenchmarkComparison.length > 0 ? "No Risk" : "Not Applicable";
  const benchmarkRiskDetail = (riskBenchmarkMissCount > 0
    ? `${riskBenchmarkMissCount} benchmark${riskBenchmarkMissCount === 1 ? " is" : "s are"} classified behind${benchmarkMonitorCount > 0 ? `; ${benchmarkMonitorCount} additional benchmark${benchmarkMonitorCount === 1 ? " is" : "s are"} classified needs attention` : ""}`
    : benchmarkMonitorCount > 0
      ? `${benchmarkMonitorCount} benchmark${benchmarkMonitorCount === 1 ? " is" : "s are"} classified needs attention; none is classified behind`
      : executiveBenchmarkComparison.length > 0 ? "Mapped benchmarks are on track" : "No evaluable campaign benchmarks available")
    + (benchmarkCoverageComplete ? "" : ". Some configured Benchmark checks could not be evaluated.");
  const riskInputRows = [
    { label: "KPI Risk", status: kpiRiskStatus, detail: kpiRiskDetail },
    { label: "Benchmark Risk", status: benchmarkRiskStatus, detail: benchmarkRiskDetail },
    { label: "Data Freshness", status: riskFreshnessWarnings.length > 0 ? "Risk" : "No Risk", detail: riskFreshnessWarnings.length > 0 ? `${riskFreshnessWarnings.length} stale source warning${riskFreshnessWarnings.length === 1 ? "" : "s"}` : hasAuthoritativeGA4Window ? `GA4 outcome metrics cover through ${currentValueWindow.endDate}` : "No stale connected-source warnings" },
    { label: "ROI / ROAS Risk", status: roiRoasRisk ? "Risk" : aggregateMetricAvailable("roi") || aggregateMetricAvailable("roas") ? "No Risk" : "Not Applicable", detail: aggregateMetricAvailable("roi") || aggregateMetricAvailable("roas") ? [aggregateMetricAvailable("roi") ? `ROI ${formatAggregatePercent("roi")}` : null, aggregateMetricAvailable("roas") ? `ROAS ${formatAggregateRatio("roas")}` : null].filter(Boolean).join(", ") : "ROI and ROAS unavailable from connected sources" },
    { label: "7-Day Trend Risk", status: trendRisk ? "Risk" : executiveTrajectory ? "No Risk" : "Not Enough History", detail: executiveTrajectory ? `${executiveTrajectory}${trendPercentage ? ` (${trendPercentage.toFixed(1)}%)` : ""}` : executiveTrajectoryUnavailableDetail },
    { label: "Paid Platform Concentration Risk", status: paidRiskSources.length === 0 ? "Not Applicable" : paidConcentrationRisk ? "Risk" : "No Risk", detail: paidRiskSources.length === 0 ? "No connected paid-media source" : paidConcentrationRisk ? (paidRiskSources.length === 1 ? "Only one paid platform connected" : `${paidTopSpendShare.toFixed(0)}% of paid spend is concentrated`) : "Paid source mix is not concentrated" },
  ];
  const formatKpiValue = (metricName: string | null, value: number, unit: string = "") => {
    if (metricName && ["revenue", "spend", "cpa", "cpc", "cpm"].includes(metricName)) return formatCurrency(value, true);
    if (metricName && ["roi", "ctr", "cvr"].includes(metricName)) return `${value.toFixed(2)}%`;
    if (metricName === "conversions") return formatConversionCredit(value);
    if (metricName === "roas") return `${formatRoasRatio(value)}x`;
    if (metricName && ["users", "sessions", "conversions", "clicks", "impressions"].includes(metricName)) return Math.trunc(value).toLocaleString();
    if (unit === "$" || /^[A-Z]{3}$/.test(unit)) return formatCurrency(value, true);
    if (unit === "%") return `${value.toFixed(2)}%`;
    if (unit === "ratio") return `${value.toFixed(2)}x`;
    if (unit === "count") return Math.trunc(value).toLocaleString();
    return `${value}${unit}`;
  };
  const funnelPathLabel = `${reachMetricLabels[reachMetricKey]} -> ${engagementMetricLabels[engagementMetricKey]} -> Conversions -> Revenue`;
  const reachStageQuestion = reachMetricKey === "impressions" ? "Are enough people seeing the campaign?" : "Are enough people reaching the site?";
  const engagementStageQuestion = engagementMetricKey === "clicks" ? "Are people clicking through?" : "Are people starting sessions?";

  return (
    <div className="min-h-screen bg-background">
      <Navigation />
      
      <div className="flex">
        <Sidebar />
        
        <main className="flex-1 p-8">
          {/* Executive Summary */}
          <div className="space-y-6">
              <h2 className="text-xl font-semibold text-foreground">Executive Summary</h2>
              {(readError || reading) && <div role={readError ? "alert" : "status"} className="flex items-center justify-between gap-4 text-sm text-muted-foreground">
                <span>{readError ? "Could not update Executive Summary. Showing the last verified values." : "Updating Executive Summary. Showing the last verified values."}</span>
                {readError && <Button variant="outline" onClick={retryExecutiveReads}>Retry</Button>}
              </div>}
              {/* Campaign Trajectory & Risk */}
              <Card className="mb-6">
                <CardContent className="p-6">
                  <div className="flex items-center justify-between">
                    <div className="flex items-start space-x-6">
                      <div>
                        {executiveTrajectory ? (
                          <div className="flex items-center space-x-2">
                            {executiveTrajectory === 'accelerating' && <TrendingUp className="w-5 h-5 text-green-600" />}
                            {executiveTrajectory === 'declining' && <TrendingDown className="w-5 h-5 text-red-600" />}
                            {executiveTrajectory === 'stable' && <Activity className="w-5 h-5 text-blue-600" />}
                            <span className="text-lg font-medium text-foreground capitalize">
                              {executiveTrajectoryLabel}
                            </span>
                          </div>
                        ) : executiveTrajectoryUnavailableLabel ? (
                          <div className="text-lg font-medium text-muted-foreground">{executiveTrajectoryUnavailableLabel}</div>
                        ) : null}
                        <p className={executiveTrajectoryUnavailableReason === "incompatible_history"
                          ? "text-sm text-muted-foreground/70 mb-1"
                          : "text-xs text-muted-foreground/70 mt-1"
                        }>{executiveTrajectoryDetail}</p>
                      </div>
                      <div className="border-l border-border pl-6">
                        <div className="text-sm text-muted-foreground/70 mb-1">Risk Level</div>
                        <Badge className={
                          displayedRiskLevel === 'low' ? 'bg-green-100 text-green-700 dark:bg-green-900 dark:text-green-300' :
                          displayedRiskLevel === 'medium' ? 'bg-yellow-100 text-yellow-700 dark:bg-yellow-900 dark:text-yellow-300' :
                          displayedRiskLevel === 'high' ? 'bg-red-100 text-red-700 dark:bg-red-900 dark:text-red-300' :
                          'bg-muted text-muted-foreground'
                        }>
                          {displayedRiskLevel.toUpperCase()}
                        </Badge>
                        <p className="text-xs text-muted-foreground/70 mt-2 max-w-xs">
                          {displayedRiskExplanation}
                        </p>
                      </div>
                    </div>
                  </div>
                  
                  {/* CEO Summary */}
                  <div className="mt-6 p-4 bg-muted rounded-lg border border-border">
                    <div className="flex items-start space-x-3">
                      <Briefcase className="w-5 h-5 text-muted-foreground/70 mt-0.5" />
                      <div>
                        <div className="text-sm font-semibold text-foreground mb-1">Executive Summary</div>
                        <ul
                          className="list-disc pl-5 space-y-1 text-sm text-foreground/80/60 leading-relaxed"
                          data-full-summary={executiveSummaryNarrative}
                        >
                          {executiveSummaryBullets.map((item) => <li key={item}>{item}</li>)}
                        </ul>
                      </div>
                    </div>
                  </div>
                </CardContent>
              </Card>

              {/* Marketing Funnel Visualization */}
              <Card className="bg-gradient-to-br from-slate-50 to-blue-50 dark:from-slate-800 dark:to-blue-900/20">
                <CardHeader>
                  <div className="space-y-1">
                    <CardTitle className="flex items-center space-x-2 text-xl">
                      <BarChart3 className="w-5 h-5" />
                      <span>Marketing Funnel Performance</span>
                    </CardTitle>
                    <p className="text-sm text-muted-foreground/70">{funnelPathLabel}</p>
                  </div>
                </CardHeader>
                <CardContent>
                  <div className="space-y-6">
                    {/* Top of Funnel - Audience Reach */}
                    <div className="relative">
                      <div className="flex items-center justify-between bg-orange-100 dark:bg-orange-900/30 rounded-lg p-6 border-2 border-orange-300 dark:border-orange-700">
                        <div className="flex items-center space-x-4">
                          <div className="w-12 h-12 bg-orange-500 rounded-full flex items-center justify-center">
                            <Eye className="w-6 h-6 text-white" />
                          </div>
                          <div>
                            <div className="text-sm font-semibold text-orange-900 dark:text-orange-300 uppercase tracking-wide">Top of Funnel</div>
                            <div className="text-xs text-orange-700 dark:text-orange-400 mt-1">{reachStageQuestion}</div>
                            <div className="text-2xl font-bold text-orange-900 dark:text-orange-100 mt-1">
                              {formatAggregateInteger(reachMetricKey)} {reachMetricLabels[reachMetricKey]}
                            </div>
                            <div className="text-xs text-orange-600 dark:text-orange-400 mt-1 font-medium">
                              {aggregateMetricSourceLabel(reachMetricKey)}
                              {reachMetricKey === "users" && performanceSummary?.totals?.users?.sources?.includes("ga4") && <span className="block">Distinct GA4 users for the displayed dates and selected campaigns.</span>}
                            </div>
                          </div>
                        </div>
                        {aggregateMetricAvailable("ctr") && (
                          <div className="text-right">
                            <div className="text-sm text-orange-700 dark:text-orange-400">Click-Through Rate</div>
                            <div className="text-3xl font-bold text-orange-900 dark:text-orange-100">{formatAggregatePercent("ctr")}</div>
                          </div>
                        )}
                      </div>
                      <div className="flex justify-center my-2">
                        <ArrowDownRight className="w-8 h-8 text-muted-foreground/70" />
                      </div>
                    </div>

                    {/* Mid Funnel - Clicks */}
                    <div className="relative ml-8 mr-8">
                      <div className="flex items-center justify-between bg-indigo-100 dark:bg-indigo-900/30 rounded-lg p-6 border-2 border-indigo-300 dark:border-indigo-700">
                        <div className="flex items-center space-x-4">
                          <div className="w-12 h-12 bg-indigo-500 rounded-full flex items-center justify-center">
                            <Target className="w-6 h-6 text-white" />
                          </div>
                          <div>
                            <div className="text-sm font-semibold text-indigo-900 dark:text-indigo-300 uppercase tracking-wide">Mid Funnel</div>
                            <div className="text-xs text-indigo-700 dark:text-indigo-400 mt-1">{engagementStageQuestion}</div>
                            <div className="text-2xl font-bold text-indigo-900 dark:text-indigo-100 mt-1">
                              {formatAggregateInteger(engagementMetricKey)} {engagementMetricLabels[engagementMetricKey]}
                            </div>
                            <div className="text-xs text-indigo-600 dark:text-indigo-400 mt-1 font-medium">
                              {aggregateMetricSourceLabel(engagementMetricKey)}
                            </div>
                          </div>
                        </div>
                        <div className="text-right">
                          <div className="space-y-2">
                            {aggregateMetricAvailable("engagementRate") && (
                              <div>
                                <div className="text-xs text-indigo-600 dark:text-indigo-400 uppercase tracking-wide">
                                  Engagement Rate
                                </div>
                                <div className="text-2xl font-bold text-indigo-900 dark:text-indigo-100">
                                  {formatAggregatePercent("engagementRate")}
                                </div>
                              </div>
                            )}
                            <div>
                              <div className="text-xs text-indigo-600 dark:text-indigo-400 uppercase tracking-wide">
                                {conversionRateLabel}
                              </div>
                              <div className="text-2xl font-bold text-indigo-900 dark:text-indigo-100">
                                {formatAggregatePercent("cvr")}
                              </div>
                              {!aggregateMetricAvailable("cvr") && (
                                <div className="text-xs text-indigo-600 dark:text-indigo-400 mt-1 max-w-48">
                                  {aggregateMetricReason("cvr")}
                                </div>
                              )}
                            </div>
                          </div>
                        </div>
                      </div>
                      <div className="flex justify-center my-2">
                        <ArrowDownRight className="w-8 h-8 text-muted-foreground/70" />
                      </div>
                    </div>

                    {/* Bottom of Funnel - Conversions & Revenue */}
                    <div className="relative ml-16 mr-16">
                      <div className="bg-gradient-to-r from-purple-100 to-green-100 dark:from-purple-900/30 dark:to-green-900/30 rounded-lg p-6 border-2 border-purple-300 dark:border-purple-700">
                        <div className="text-center mb-4">
                          <div className="text-sm font-semibold text-purple-900 dark:text-purple-300 uppercase tracking-wide">Bottom of Funnel</div>
                          <div className="text-xs text-purple-700 dark:text-purple-400 mt-1">Are visits becoming conversions and revenue?</div>
                        </div>
                        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
                          <div className="text-center">
                            <div className="flex justify-center mb-2">
                              <div className="w-10 h-10 bg-purple-500 rounded-full flex items-center justify-center">
                                <Zap className="w-5 h-5 text-white" />
                              </div>
                            </div>
                            <div className="text-sm text-purple-700 dark:text-purple-400">Conversions</div>
                            <div className="text-2xl font-bold text-purple-900 dark:text-purple-100">
                              {formatAggregateInteger("conversions")}
                            </div>
                          </div>
                          <div className="text-center lg:border-l lg:border-border lg:dark:border-slate-600">
                            <div className="flex justify-center mb-2">
                              <div className="w-10 h-10 bg-green-500 rounded-full flex items-center justify-center">
                                <DollarSign className="w-5 h-5 text-white" />
                              </div>
                            </div>
                            <div className="text-sm text-green-700 dark:text-green-400">Revenue</div>
                            <div className="text-2xl font-bold text-green-900 dark:text-green-100">
                              {formatAggregateCurrency("revenue")}
                            </div>
                          </div>
                          <div className="text-center lg:border-l lg:border-border lg:dark:border-slate-600">
                            <div className="flex justify-center mb-2">
                              <div className="w-10 h-10 bg-amber-500 rounded-full flex items-center justify-center">
                                <DollarSign className="w-5 h-5 text-white" />
                              </div>
                            </div>
                            <div className="text-sm text-amber-700 dark:text-amber-400">Spend</div>
                            <div className="text-2xl font-bold text-amber-900 dark:text-amber-100">
                              {formatAggregateCurrency("spend")}
                            </div>
                          </div>
                          <div className="text-center lg:border-l lg:border-border lg:dark:border-slate-600">
                            <div className="flex justify-center mb-2">
                              <div className="w-10 h-10 bg-blue-500 rounded-full flex items-center justify-center">
                                <TrendingUp className="w-5 h-5 text-white" />
                              </div>
                            </div>
                            <div className="text-sm text-blue-700 dark:text-blue-400">ROAS</div>
                            <div className="text-2xl font-bold text-blue-900 dark:text-blue-100">
                              {formatAggregateRatio("roas")}
                            </div>
                          </div>
                          <div className="text-center lg:border-l lg:border-border lg:dark:border-slate-600">
                            <div className="flex justify-center mb-2">
                              <div className="w-10 h-10 bg-emerald-500 rounded-full flex items-center justify-center">
                                <Percent className="w-5 h-5 text-white" />
                              </div>
                            </div>
                            <div className="text-sm text-emerald-700 dark:text-emerald-400">Return on Investment</div>
                            <div className={`text-2xl font-bold ${!roiAvailable ? 'text-muted-foreground' : roiValue >= 0 ? 'text-green-600 dark:text-green-400' : 'text-red-600 dark:text-red-400'}`}>
                              {formatAggregatePercent("roi")}
                            </div>
                          </div>
                        </div>
                        {aggregateMetricAvailable("revenue")
                          && !aggregateMetricAvailable("spend")
                          && !aggregateMetricAvailable("roas")
                          && !aggregateMetricAvailable("roi") && (
                          <div className="mt-4 text-center text-xs text-muted-foreground">
                            ROAS and ROI unavailable — spend data required.
                          </div>
                        )}
                      </div>
                    </div>

                  </div>
                </CardContent>
              </Card>

              <section className="space-y-6" aria-labelledby="kpis-benchmarks-heading">
              <div className="pt-2">
                <h2 id="kpis-benchmarks-heading" className="text-xl font-semibold text-foreground">KPIs &amp; Benchmarks</h2>
              </div>

              {/* KPI Exceptions */}
              {!targetCoverageComplete && <p className="text-sm text-muted-foreground" role="status">{targetCoverageWarning}</p>}
              {executiveKpiProgress.length === 0 && (
                <Card>
                  <CardHeader>
                    <CardTitle className="flex items-center space-x-2">
                      <Target className="w-5 h-5" />
                      <span>KPI Status Unavailable</span>
                    </CardTitle>
                  </CardHeader>
                  <CardContent>
                    <p className="text-sm text-muted-foreground">
                      No campaign KPI has both an available value and a positive target in its configured connected-source reporting window.
                    </p>
                  </CardContent>
                </Card>
              )}
              {executiveKpiProgress.length > 0 && executiveKpiExceptions.length === 0 && (
                <Card>
                  <CardHeader>
                    <CardTitle className="flex items-center space-x-2">
                      <CheckCircle className="w-5 h-5 text-green-600" />
                      <span>No KPI Exceptions</span>
                    </CardTitle>
                  </CardHeader>
                  <CardContent>
                    <p className="text-sm text-muted-foreground">
                      No below-target KPI was found among campaign KPIs evaluated in their configured connected-source reporting windows.
                    </p>
                  </CardContent>
                </Card>
              )}
              {executiveKpiExceptions.length > 0 && (
                <Card>
                  <CardHeader>
                    <CardTitle className="flex items-center space-x-2 text-lg">
                      <Target className="w-5 h-5" />
                      <span>KPIs Needing Attention</span>
                    </CardTitle>
                  </CardHeader>
                  <CardContent>
                    <div className="space-y-4">
                      {executiveKpiExceptions.map((kpi: any, index: number) => {
                        const targetState = resolveExecutiveKpiTargetState(kpi);
                        const { executiveKpiMetric, current, target, band, fillPct } = targetState;
                        const statusLabel = band === "above" ? 'Above Target' :
                          band === "near" ? 'On Track' : 'Below Target';
                        const statusColor = band === "above" ? 'text-green-600 dark:text-green-400' :
                          band === "near" ? 'text-blue-600 dark:text-blue-400' : 'text-red-600 dark:text-red-400';
                        const barColor = band === "above" ? 'bg-green-500' :
                          band === "near" ? 'bg-blue-500' : 'bg-red-500';
                        return (
                          <div key={index} className="space-y-2">
                            <div className="flex items-center justify-between">
                              <div className="flex items-center space-x-2">
                                <span className="text-sm font-medium text-foreground">{kpi.name}</span>
                              </div>
                              <div className="flex items-center space-x-2">
                                <span className="text-sm text-muted-foreground/70">
                                  {formatKpiValue(executiveKpiMetric, current, kpi.unit)}
                                  {' / '}
                                  {formatKpiValue(executiveKpiMetric, target, kpi.unit)}
                                </span>
                                <span className={`text-xs font-medium ${statusColor}`}>
                                  {statusLabel}
                                </span>
                              </div>
                            </div>
                            <Progress value={fillPct} className="h-2" indicatorClassName={barColor} />
                          </div>
                        );
                      })}
                    </div>
                  </CardContent>
                </Card>
              )}

              {/* Benchmark Exceptions */}
              {executiveBenchmarkComparison.length === 0 && (
                <Card>
                  <CardHeader>
                    <CardTitle className="flex items-center space-x-2">
                      <Award className="w-5 h-5" />
                      <span>Benchmark Status Unavailable</span>
                    </CardTitle>
                  </CardHeader>
                  <CardContent>
                    <p className="text-sm text-muted-foreground">
                      No campaign benchmark has both an available value and a positive target in its configured connected-source reporting window.
                    </p>
                  </CardContent>
                </Card>
              )}
              {executiveBenchmarkComparison.length > 0 && executiveBenchmarkExceptions.length === 0 && (
                <Card>
                  <CardHeader>
                    <CardTitle className="flex items-center space-x-2 text-lg">
                      <CheckCircle className="w-5 h-5 text-green-600" />
                      <span>No Benchmark Exceptions</span>
                    </CardTitle>
                  </CardHeader>
                  <CardContent>
                    <p className="text-sm text-muted-foreground">
                      No benchmark requiring attention was found among campaign benchmarks evaluated in their configured connected-source reporting windows.
                    </p>
                  </CardContent>
                </Card>
              )}
              {executiveBenchmarkExceptions.length > 0 && (
                <Card>
                  <CardHeader>
                    <CardTitle className="flex items-center space-x-2">
                      <Award className="w-5 h-5" />
                      <span>Benchmarks Needing Attention</span>
                    </CardTitle>
                  </CardHeader>
                  <CardContent>
                    <div className="space-y-3">
                      {executiveBenchmarkExceptions.map((bm: any, index: number) => (
                        <div key={index} className="flex items-center justify-between p-3 rounded-lg border border-border">
                          <div className="flex items-center space-x-3">
                            <div className={`w-2 h-8 rounded-full ${bm.status === 'on_track' ? 'bg-green-500' : bm.status === 'needs_attention' ? 'bg-yellow-500' : 'bg-red-500'}`} />
                            <div>
                              <div className="text-sm font-medium text-foreground">{bm.metric}</div>
                              {bm.category && <div className="text-xs text-muted-foreground">{bm.category}</div>}
                            </div>
                          </div>
                          <div className="flex items-center space-x-6">
                            <div className="text-right">
                              <div className="text-xs text-muted-foreground">Yours</div>
                              <div className="text-sm font-semibold text-foreground">
                                {formatKpiValue(bm.aggregateMetric, bm.yours, bm.unit)}
                              </div>
                            </div>
                            <div className="text-right">
                              <div className="text-xs text-muted-foreground">Benchmark</div>
                              <div className="text-sm font-semibold text-muted-foreground/70">
                                {formatKpiValue(bm.aggregateMetric, bm.benchmark, bm.unit)}
                              </div>
                            </div>
                            <Badge className={bm.status === 'on_track' ? 'bg-green-100 text-green-700 dark:bg-green-900 dark:text-green-300' : bm.status === 'needs_attention' ? 'bg-yellow-100 text-yellow-700 dark:bg-yellow-900 dark:text-yellow-300' : 'bg-red-100 text-red-700 dark:bg-red-900 dark:text-red-300'}>
                              {bm.delta}
                            </Badge>
                          </div>
                        </div>
                      ))}
                    </div>
                  </CardContent>
                </Card>
              )}
              </section>

              {/* Recommended Actions */}
              <div className="pt-2">
                <h2 className="text-xl font-semibold text-foreground">Recommended Actions</h2>
              </div>
              {/* Data Freshness Warnings */}
              {riskFreshnessWarnings.length > 0 && (
                <Card className="border-yellow-200 bg-yellow-50 dark:bg-yellow-900/20">
                  <CardContent className="p-4">
                    <div className="flex items-start space-x-3">
                      <AlertTriangle className="w-5 h-5 text-yellow-600 dark:text-yellow-400 mt-0.5 flex-shrink-0" />
                      <div className="space-y-2 flex-1">
                        <div className="font-semibold text-yellow-900 dark:text-yellow-100">
                          Data Freshness Alert
                        </div>
                        {riskFreshnessWarnings.map((warning: any, idx: number) => (
                          <div key={idx} className="text-sm text-yellow-800 dark:text-yellow-200">
                            <strong>{warning.source}:</strong> {warning.message}
                          </div>
                        ))}
                      </div>
                    </div>
                  </CardContent>
                </Card>
              )}

              {sourceBackedRecommendations.length === 0 ? (
                <Card>
                  <CardContent className="p-8 text-center text-muted-foreground/70">
                    <div className="mb-4">
                      <Zap className="w-12 h-12 mx-auto text-muted-foreground/70" />
                    </div>
                    <h3 className="text-lg font-semibold text-foreground mb-2">
                      No Evidence-Backed Actions Available
                    </h3>
                    <p>Available campaign data and configured targets do not support a reliable recommendation yet.</p>
                  </CardContent>
                </Card>
              ) : (
                <div className="space-y-4">
                  {sourceBackedRecommendations.map((rec: any, index: number) => (
                    <Card key={index}>
                      <CardHeader>
                        <div className="flex items-center justify-between">
                          <div className="flex-1">
                            <div className="flex items-center space-x-3">
                              <CardTitle className="text-lg">{formatRecommendationText(rec.action)}</CardTitle>
                            </div>
                          </div>
                        </div>
                      </CardHeader>
                      <CardContent>
                        <div className="p-3 bg-green-50 dark:bg-green-900/20 rounded-lg">
                          <div className="text-sm font-medium text-green-800 dark:text-green-200 mb-1">Current Evidence and Next Step</div>
                          <ul className="list-disc pl-4 space-y-1 text-sm text-green-700 dark:text-green-300">
                            {getRecommendationExpectedImpactItems(rec).map((item, idx) => (
                              <li key={idx}>{item}</li>
                            ))}
                          </ul>

                        </div>
                      </CardContent>
                    </Card>
                  ))}
                </div>
              )}
          </div>
        </main>
      </div>
    </div>
  );
}
