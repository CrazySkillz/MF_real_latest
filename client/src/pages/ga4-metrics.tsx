import { conversionCreditsMatch, formatRoasRatio } from "@shared/metric-math";
import { getGA4InsightsPeriodUsers, getGA4InsightsMonthlyUsers, getGA4InsightsTrendsRange } from "@shared/ga4-insights";
import { requestReportSaveFile, writeReportSaveFile } from "@/lib/pdfExport";
import { useQuery, useMutation, useQueryClient, useQueries, useIsFetching, isCancelledError } from "@tanstack/react-query";
import { useState, useCallback, useEffect, useLayoutEffect, useMemo, useRef } from "react";
import { useLocation, useRoute, useSearch } from "wouter";
import { ArrowLeft, BarChart3, Users, MousePointer, TrendingUp, Clock, Globe, Target, Plus, X, Trash2, Edit, Pencil, MoreVertical, TrendingDown, DollarSign, BadgeCheck, AlertTriangle, AlertCircle, CheckCircle2, Download, FileText, Settings, Activity, Info, Trophy } from "lucide-react";
import { Link } from "wouter";
import { SiGoogleanalytics } from "react-icons/si";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { LineChart, Line, XAxis, YAxis, CartesianGrid, ResponsiveContainer, BarChart, Bar, PieChart, Pie, Cell, Tooltip, Legend } from "recharts";
import Navigation from "@/components/layout/navigation";
import Sidebar from "@/components/layout/sidebar";
import InteractiveWorldMap from "@/components/InteractiveWorldMap";
import SimpleGeographicMap from "@/components/SimpleGeographicMap";
import WorldMapSVG from "@/components/WorldMapSVG";
import { GA4ConnectionFlow } from "@/components/GA4ConnectionFlow";
import { AddSpendWizardModal } from "@/components/AddSpendWizardModal";
import { AddRevenueWizardModal } from "@/components/AddRevenueWizardModal";
import GA4AdComparison from "@/pages/ga4-ad-comparison";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger, DialogClose } from "@/components/ui/dialog";
import { Checkbox } from "@/components/ui/checkbox";
import { Tooltip as UITooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from "@/components/ui/alert-dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { useToast } from "@/hooks/use-toast";
import { useClient } from "@/lib/clientContext";
import { computeCpa, computeConversionRatePercent, computeProgress, computeRoiPercent, computeRoasPercent, normalizeRateToPercent, formatPct, formatConversionCredit } from "@shared/metric-math";
import { formatGA4AdComparisonCardPct, selectGA4AdComparisonLeaderCards, selectGA4UnitsSoldCards } from "@shared/ga4-ad-comparison-cards";
import { ga4ProvisionalNotice, publishedGA4PipelineData, normalizeGA4CampaignAllocationKey, resolveGA4OverviewFinancialRefreshWarning, selectGA4FinancialTotalsSource } from "@shared/ga4-financial-source";
import { resolveExactGA4CampaignBreakdownRevenue, roundGA4CampaignRevenueForDisplay } from "@shared/ga4-campaign-breakdown";
import { resolveGA4InsightsExecutiveFinancials } from "@/lib/ga4-insights-executive-financials";
import { isLowerIsBetterKpi, computeEffectiveDeltaPct, classifyKpiBandWithPolicy, computeAttainmentPct, computeAttainmentFillPct, resolveKpiThresholdPolicy, resolveKpiDataSufficiency, computeBenchmarkThresholdResult, resolveBenchmarkDataSufficiency } from "@shared/kpi-math";
import { resolveGA4KpiLiveValue } from "@shared/ga4-kpi-live-value";
import { getGA4DistinctUsers, getGA4PeriodTraffic } from "@shared/ga4-traffic-window";
import { getGA4KpiMetricDependencies, resolveGA4KpiMetricIdentity } from "@shared/ga4-kpi-metric-identity";
import { isValidGA4TargetList, getGA4KpiReportingWindowLabel, resolveGA4InsightTargetPeriodCompatibility, resolveGA4KpiConsumerState, type GA4KpiInputState, type GA4KpiListState } from "@shared/ga4-kpi-consumer-state";
import { addGA4InsightsDateDays, areGA4InsightsMonthsAdjacent, buildGA4InsightsCalendarRollup, buildGA4InsightsMonthlySeries, buildGA4InsightsRollups, buildGA4InsightsSpendSourceLabels, calculateGA4InsightsDeltaPct, countGA4InsightsConsecutiveDays, filterGA4InsightsBreakdownRowsToImportedDates, buildGA4InsightsDeclineRecommendation, getGA4InsightsSessionConversionRate, isGA4InsightsAnalyticsHistoryInSelectedPropertyScope, normalizeGA4InsightsDailyRows, resolveGA4InsightsCampaignToDateSufficiencyReason, resolveGA4InsightsRevenueWindowState } from "@shared/ga4-insights";

interface Campaign {
  id: string;
  name: string;
  clientId?: string | null;
  platform?: string;
  status: string;
  ga4CampaignFilter?: string;
}


interface GA4Metrics {
  impressions: number;
  clicks: number;
  sessions: number;
  pageviews: number;
  bounceRate: number;
  averageSessionDuration: number;
  conversions: number;
  newUsers?: number;
  userEngagementDuration?: number;
  engagedSessions?: number;
  engagementRate?: number;
  eventCount?: number;
  eventsPerSession?: number;
  screenPageViewsPerSession?: number;
}

const SELECT_UNIT = "__select_unit__";
const BENCHMARK_DESC_MAX = 200;
const KPI_DESC_MAX = 200;
const VALID_GA4_TABS = ["overview", "kpis", "benchmarks", "campaigns", "insights", "reports"] as const;
const DEFAULT_GA4_TRENDS_REPORTING_TIME_ZONE = "UTC";
const DEFAULT_KPI_ALERT_SCHEDULE_HOUR = "09";
const DEFAULT_KPI_ALERT_SCHEDULE_DAY = "monday";
const GA4_SCHEDULE_HOUR_OPTIONS = Array.from({ length: 13 }, (_, index) => {
  const value = String(index + 6).padStart(2, "0");
  return { value, label: `${value}:00` };
});
let cachedMimoSaaSReportLogo: Promise<string | null> | null = null;
const loadMimoSaaSReportLogo = () => {
  if (!cachedMimoSaaSReportLogo) {
    cachedMimoSaaSReportLogo = fetch("/logo_fff8f3_bg_orange_fill.jpg")
      .then(async (response) => {
        if (!response.ok) return null;
        const blob = await response.blob();
        return await new Promise<string | null>((resolve) => {
          const reader = new FileReader();
          reader.onload = () => resolve(typeof reader.result === "string" ? reader.result : null);
          reader.onerror = () => resolve(null);
          reader.readAsDataURL(blob);
        });
      })
      .catch(() => null);
  }
  return cachedMimoSaaSReportLogo;
};
const KPI_ALERT_DAY_OPTIONS = [
  { value: "monday", label: "Monday" },
  { value: "tuesday", label: "Tuesday" },
  { value: "wednesday", label: "Wednesday" },
  { value: "thursday", label: "Thursday" },
  { value: "friday", label: "Friday" },
  { value: "saturday", label: "Saturday" },
  { value: "sunday", label: "Sunday" },
];

const formatKpiTolerancePolicyLabel = (policy?: ReturnType<typeof resolveKpiThresholdPolicy> | null) => {
  if (!policy) return "metric-specific";
  return formatPct(Number(policy.nearTargetBandPct || 0));
};


const summarizeKpiToleranceLabels = (labels: string[]) => {
  if (labels.length === 0) return "each KPI's tolerance";
  if (labels.length === 1) return `${labels[0]} tolerance`;
  return "each KPI's tolerance";
};

const parseEmailRecipients = (value: string) =>
  value.split(",").map((email) => email.trim()).filter(Boolean);

const normalizeReportRecipients = (value: string) =>
  parseEmailRecipients(value).sort();

const getAlertEmailRecipientsError = (enabled: boolean, value: unknown): string | null => {
  if (!enabled) return null;
  const recipients = parseEmailRecipients(String(value || ""));
  if (recipients.length === 0) return "Enter at least one email recipient";
  return recipients.some((recipient) => !z.string().email().safeParse(recipient).success)
    ? "Enter valid email addresses separated by commas"
    : null;
};

const getGA4ReportFormSignature = (values: {
  name: string;
  description: string;
  reportType: string;
  configuration: any;
  scheduleEnabled: boolean;
  scheduleFrequency: string;
  scheduleDayOfWeek: string;
  scheduleDayOfMonth: string;
  quarterTiming: string;
  scheduleTime: string;
  emailRecipients: string;
  status: string;
}) => JSON.stringify({
  ...values,
  name: values.name.trim(),
  description: values.description.trim(),
  emailRecipients: normalizeReportRecipients(values.emailRecipients),
});

const normalizeClientReportingTimeZone = (value: any) => {
  const tz = String(value || "").trim();
  if (!tz) return DEFAULT_GA4_TRENDS_REPORTING_TIME_ZONE;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz }).format(new Date(0));
    return tz;
  } catch {
    return DEFAULT_GA4_TRENDS_REPORTING_TIME_ZONE;
  }
};

const getTrendsCampaignStartDate = (createdAt: Date | string | null | undefined, reportingTimeZone: string) => {
  if (!createdAt) return "";
  const created = createdAt instanceof Date ? createdAt : new Date(createdAt);
  if (Number.isNaN(created.getTime())) return "";
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-US", {
    timeZone: reportingTimeZone, year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(created).map((part) => [part.type, part.value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
};

const formatReportingTimeZoneLabel = (value: any) => {
  const tz = normalizeClientReportingTimeZone(value);
  if (tz === "UTC") return "UTC";
  const location = tz.split("/").filter(Boolean).pop() || tz;
  return location.replace(/_/g, " ");
};

const formatReportingDateLabel = (value: any) => {
  const s = String(value || "").trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return "Not available yet";
  const d = new Date(`${s}T00:00:00Z`);
  return Number.isNaN(d.getTime())
    ? s
    : new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" }).format(d);
};

const formatReportingTimestampLabel = (value: any, reportingTimeZone: string) => {
  if (!value) return "Not available yet";
  const d = new Date(value);
  const tz = normalizeClientReportingTimeZone(reportingTimeZone);
  return Number.isNaN(d.getTime())
    ? String(value)
    : new Intl.DateTimeFormat("en-US", {
      month: "short",
      day: "numeric",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      timeZone: tz,
      timeZoneName: "short",
    }).format(d);
};

const kpiFormSchema = z.object({
  name: z.string().min(1, "KPI name is required"),
  metric: z.string().optional(),
  description: z.string().optional(),
  unit: z.string().min(1, "Unit is required"),
  currentValue: z.string().min(1, "Current value is required"),
  targetValue: z.string().min(1, "Target value is required"),
  priority: z.enum(["low", "medium", "high"]).default("medium"),
  targetDate: z.string().optional(),
  alertsEnabled: z.boolean().default(false),
  alertThreshold: z.string().optional(),
  alertCondition: z.enum(["below", "above", "equals"]).default("below"),
  alertFrequency: z.enum(["immediate", "daily", "weekly"]).default("immediate"),
  alertScheduleHour: z.string().default(DEFAULT_KPI_ALERT_SCHEDULE_HOUR),
  alertScheduleDayOfWeek: z.string().default(DEFAULT_KPI_ALERT_SCHEDULE_DAY),
  emailNotifications: z.boolean().default(false),
  emailRecipients: z.string().optional(),
});

type KPIFormData = z.infer<typeof kpiFormSchema>;

const KPI_FORM_COMPARE_FIELDS: Array<keyof KPIFormData> = [
  "name", "metric", "description", "unit", "currentValue", "targetValue", "priority", "targetDate",
  "alertsEnabled", "alertThreshold", "alertCondition", "alertFrequency", "alertScheduleHour", "alertScheduleDayOfWeek", "emailNotifications", "emailRecipients",
];

const normalizeKpiFormCompareValue = (value: unknown) => String(value ?? "").trim();

const areKpiFormValuesEqual = (current: Partial<KPIFormData>, initial: Partial<KPIFormData>) =>
  KPI_FORM_COMPARE_FIELDS.every((field) => normalizeKpiFormCompareValue(current[field]) === normalizeKpiFormCompareValue(initial[field]));

const BENCHMARK_FORM_COMPARE_FIELDS = [
  "name", "category", "benchmarkType", "unit", "benchmarkValue", "currentValue", "metric", "industry", "geoLocation",
  "description", "source", "alertsEnabled", "alertThreshold", "alertCondition", "alertFrequency", "alertScheduleHour", "alertScheduleDayOfWeek", "emailNotifications", "emailRecipients",
] as const;

const areBenchmarkFormValuesEqual = (current: Record<string, unknown>, initial: Record<string, unknown>) =>
  BENCHMARK_FORM_COMPARE_FIELDS.every((field) => normalizeKpiFormCompareValue(current[field]) === normalizeKpiFormCompareValue(initial[field]));

interface Benchmark {
  id: string;
  campaignId?: string;
  platformType: string;
  category: string;
  name: string;
  description?: string;
  metric?: string;
  benchmarkValue: string;
  currentValue?: string;
  unit: string;
  benchmarkType: string;
  source?: string;
  industry?: string;
  geoLocation?: string;
  period: string;
  status: string;
  variance?: string;
  confidenceLevel?: string;
  lastUpdated: string;
  createdAt: string;
  updatedAt: string;
}

// --- Insights engine thresholds (extracted for readability and future tuning) ---
// Anomaly detection: negative WoW deltas (drop thresholds)
const ANOMALY_CR_DROP_PCT = -15;
const ANOMALY_ENGAGEMENT_DROP_PCT = -20;
const ANOMALY_SESSIONS_DROP_PCT = -20;
const ANOMALY_REVENUE_DROP_PCT = -25;
const ANOMALY_CONVERSIONS_DROP_PCT = -20;
// Short-window (3d vs 3d) thresholds — higher to reduce false positives from smaller samples
const ANOMALY_SHORT_CR_DROP_PCT = -25;
const ANOMALY_SHORT_ENGAGEMENT_DROP_PCT = -30;
const ANOMALY_SHORT_SESSIONS_DROP_PCT = -30;
const ANOMALY_SHORT_REVENUE_DROP_PCT = -35;
const ANOMALY_SHORT_CONVERSIONS_DROP_PCT = -30;
// Positive signal thresholds
const POSITIVE_SESSIONS_UP_PCT = 15;
const POSITIVE_SESSIONS_MIN_PRIOR = 50;
const POSITIVE_REVENUE_UP_PCT = 20;
const POSITIVE_CONVERSIONS_UP_PCT = 15;
const POSITIVE_CONVERSIONS_MIN_PRIOR = 5;
const POSITIVE_KPI_EXCEEDS_PCT = 110;
// Minimum daily history for anomaly detection
const buildExecutiveFinancialsDescription = (spendLabels: string[], revenueLabels: string[], ga4NoCompletedWindow = false) => {
  const hasSpend = spendLabels.length > 0;
  const hasRevenue = revenueLabels.length > 0;
  const revenueText = revenueLabels.join(", ");
  if (hasSpend && hasRevenue) return `Uses source-backed spend-to-date and total revenue from ${revenueText}.`;
  if (hasRevenue) return `Uses total revenue from ${revenueText}; no spend source is connected.`;
  if (ga4NoCompletedWindow) return hasSpend
    ? "Uses source-backed spend-to-date; GA4 native revenue awaits the first completed reporting day."
    : "GA4 native revenue awaits the first completed reporting day; no spend source is connected.";
  if (hasSpend) return "Uses source-backed spend-to-date; no revenue source is connected.";
  return "No spend or revenue source is connected.";
};

export default function GA4Metrics() {
  const [location] = useLocation();
  const search = useSearch();
  const [, params] = useRoute("/campaigns/:id/ga4-metrics");
  const campaignId = params?.id;
  const currentCampaignIdRef = useRef(campaignId);
  currentCampaignIdRef.current = campaignId;
  const { clients } = useClient();
  const initialSearchParams = typeof window !== "undefined" ? new URLSearchParams(window.location.search) : new URLSearchParams();
  const initialTabParam = initialSearchParams.get("tab");
  const initialTab = initialTabParam && VALID_GA4_TABS.includes(initialTabParam as any)
    ? initialTabParam
    : "overview";
  const initialHighlight = initialSearchParams.get("highlight") || "";

  // Scroll to top on mount (smooth transition from campaign detail)
  useEffect(() => {
    if (!initialHighlight || !["kpis", "benchmarks"].includes(initialTab)) {
      window.scrollTo(0, 0);
    }
  }, []);

  const [activeTab, setActiveTab] = useState<string>(initialTab);
  const insightsValidationReadOnly = new URLSearchParams(search).get("readOnly") === "1";
  const [highlightedItemId, setHighlightedItemId] = useState<string>(initialHighlight);
  useEffect(() => {
    const nextSearchParams = new URLSearchParams(search);
    const nextTabParam = nextSearchParams.get("tab");
    const nextTab = nextTabParam && VALID_GA4_TABS.includes(nextTabParam as any)
      ? nextTabParam
      : "overview";
    const nextHighlight = nextSearchParams.get("highlight") || "";
    setActiveTab((prev) => (prev === nextTab ? prev : nextTab));
    setHighlightedItemId((prev) => (prev === nextHighlight ? prev : nextHighlight));
  }, [location, search]);
  const handleActiveTabChange = useCallback((nextTab: string) => {
    setActiveTab(nextTab);
    setHighlightedItemId("");
    if (typeof window === "undefined") return;
    const url = new URL(window.location.href);
    if (nextTab === "overview") {
      url.searchParams.delete("tab");
    } else {
      url.searchParams.set("tab", nextTab);
    }
    url.searchParams.delete("highlight");
    window.history.replaceState({}, "", `${url.pathname}${url.search}`);
  }, []);
  const [showAutoRefresh, setShowAutoRefresh] = useState(false);
  const [showKPIDialog, setShowKPIDialog] = useState(false);
  const [selectedKPITemplate, setSelectedKPITemplate] = useState<any>(null);
  const [editingKPI, setEditingKPI] = useState<any>(null);
  const [kpiEditInitialValues, setKpiEditInitialValues] = useState<KPIFormData | null>(null);
  const [deleteKPIId, setDeleteKPIId] = useState<string | null>(null);
  const [showSpendDialog, setShowSpendDialog] = useState(false);
  // showDeleteSpendDialog removed — dead code, was never triggered
  const [showRevenueDialog, setShowRevenueDialog] = useState(false);
  const [editingRevenueSource, setEditingRevenueSource] = useState<any>(null);
  const [deletingRevenueSourceId, setDeletingRevenueSourceId] = useState<string | null>(null);
  const [deletingPipelineProxySource, setDeletingPipelineProxySource] = useState<{ sourceId: string; sourceType: "salesforce" | "hubspot"; providerLabel: string } | null>(null);
  const [deletingPipelineProxySourcePending, setDeletingPipelineProxySourcePending] = useState(false);
  const [deletingHubSpotRevenueItem, setDeletingHubSpotRevenueItem] = useState<{ source: any; campaignValue: string; isLastSelectedValue: boolean } | null>(null);
  const [deletingHubSpotRevenueItemPending, setDeletingHubSpotRevenueItemPending] = useState(false);
  const [deletingSalesforceRevenueItem, setDeletingSalesforceRevenueItem] = useState<{ source: any; campaignValue: string; isLastSelectedValue: boolean } | null>(null);
  const [deletingSalesforceRevenueItemPending, setDeletingSalesforceRevenueItemPending] = useState(false);
  const [editingSpendSource, setEditingSpendSource] = useState<any>(null);
  const [deletingSpendSourceId, setDeletingSpendSourceId] = useState<string | null>(null);
  const [deletingSpendSourcePending, setDeletingSpendSourcePending] = useState(false);
  const addSpendSourceRef = useRef<HTMLButtonElement>(null);
  const [showRevenueSourcesDialog, setShowRevenueSourcesDialog] = useState(false);
  const [showSpendSourcesDialog, setShowSpendSourcesDialog] = useState(false);
  const [showPipelineProxySourcesDialog, setShowPipelineProxySourcesDialog] = useState(false);
  const [deleteBenchmarkId, setDeleteBenchmarkId] = useState<string | null>(null);
  const [showDeleteBenchmarkDialog, setShowDeleteBenchmarkDialog] = useState(false);
  // Spend ingestion is handled via AddSpendWizardModal and persisted server-side.

  // Benchmark-related state
  const [showCreateBenchmark, setShowCreateBenchmark] = useState(false);
  const [selectedBenchmarkTemplate, setSelectedBenchmarkTemplate] = useState<any>(null);
  const [editingBenchmark, setEditingBenchmark] = useState<Benchmark | null>(null);
  const benchmarkEditFocusRestoreRef = useRef(false);
  const [showGA4ReportModal, setShowGA4ReportModal] = useState(false);
  const [ga4ReportModalStep, setGa4ReportModalStep] = useState<"standard" | "custom">("standard");
  const [editingGA4ReportId, setEditingGA4ReportId] = useState<string | null>(null);
  const [ga4ReportEditInitialSignature, setGa4ReportEditInitialSignature] = useState<string | null>(null);
  const [deleteGA4ReportId, setDeleteGA4ReportId] = useState<string | null>(null);
  const [expandedCustomReportSections, setExpandedCustomReportSections] = useState<Record<string, boolean>>({});
  // Ad Comparison tab state
  const [adComparisonMetric, setAdComparisonMetric] = useState<string>("sessions");
  // Insights Trends state
  const [insightsTrendMode, setInsightsTrendMode] = useState<"daily" | "7d" | "30d" | "monthly">("daily");
  const [insightsTrendMetric, setInsightsTrendMetric] = useState<string>("sessions");
  const [insightsTrendDate, setInsightsTrendDate] = useState("");
  useEffect(() => { setInsightsTrendDate(""); }, [campaignId]);
  const [insightsDailyShowMore, setInsightsDailyShowMore] = useState(false);
  const [ga4ReportForm, setGa4ReportForm] = useState({
    name: "",
    description: "",
    reportType: "",
    configuration: {
      sections: { overview: false, kpis: false, benchmarks: false, ads: false, insights: false },
    } as any,
    scheduleEnabled: false,
    scheduleFrequency: "daily",
    scheduleDayOfWeek: "monday",
    scheduleDayOfMonth: "first",
    quarterTiming: "end",
    scheduleTime: "9:00 AM",
    emailRecipients: "",
    status: "active" as const,
  });
  const [ga4ReportFormErrors, setGa4ReportFormErrors] = useState<{ emailRecipients?: string }>({});
  // Timezone helpers for report scheduling and alert reminder scheduling.
  const getBrowserTimeZone = () => {
    try {
      return Intl.DateTimeFormat().resolvedOptions().timeZone || "";
    } catch {
      return "";
    }
  };
  const [userTimeZone, setUserTimeZone] = useState(getBrowserTimeZone);
  useEffect(() => {
    setUserTimeZone(getBrowserTimeZone());
  }, []);
  const getTimeZoneDisplay = () => {
    if (!userTimeZone) return '';
    try {
      const now = new Date();
      const formatter = new Intl.DateTimeFormat('en-US', { timeZone: userTimeZone, timeZoneName: 'short' });
      const parts = formatter.formatToParts(now);
      const timeZonePart = parts.find(part => part.type === 'timeZoneName');
      return timeZonePart?.value || userTimeZone;
    } catch { return userTimeZone; }
  };
  const kpiAlertScheduleTimeZone = normalizeClientReportingTimeZone(userTimeZone || DEFAULT_GA4_TRENDS_REPORTING_TIME_ZONE);
  const kpiAlertScheduleTimeZoneLabel = kpiAlertScheduleTimeZone || DEFAULT_GA4_TRENDS_REPORTING_TIME_ZONE;
  const getOrdinalSuffix = (day: number) => {
    if (day > 3 && day < 21) return 'th';
    switch (day % 10) { case 1: return 'st'; case 2: return 'nd'; case 3: return 'rd'; default: return 'th'; }
  };
  const dayOfWeekKeyToInt = (v: any): number | null => {
    const key = String(v || '').trim().toLowerCase();
    const map: Record<string, number> = { sunday: 0, monday: 1, tuesday: 2, wednesday: 3, thursday: 4, friday: 5, saturday: 6 };
    return typeof map[key] === 'number' ? map[key] : null;
  };
  const dayOfWeekIntToKey = (v: any): string => {
    const n = Number(v);
    const map: Record<number, string> = { 0: 'sunday', 1: 'monday', 2: 'tuesday', 3: 'wednesday', 4: 'thursday', 5: 'friday', 6: 'saturday' };
    return map[n] || 'monday';
  };
  const dayOfMonthToInt = (v: any): number | null => {
    const raw = String(v || '').trim().toLowerCase();
    if (!raw) return null;
    if (raw === 'last') return 0;
    if (raw === 'first') return 1;
    if (raw === 'mid') return 15;
    const n = parseInt(raw, 10);
    if (!Number.isFinite(n)) return null;
    return Math.max(0, Math.min(31, n));
  };
  const to24HourHHMM = (v: any): string => {
    const s = String(v || '').trim();
    const m = s.match(/^(\d{1,2}):(\d{2})\s*(AM|PM)$/i);
    if (!m) {
      const m2 = s.match(/^(\d{1,2}):(\d{2})$/);
      if (m2) return `${String(parseInt(m2[1], 10)).padStart(2, '0')}:${m2[2]}`;
      return '09:00';
    }
    let hh = parseInt(m[1], 10);
    const mm = m[2];
    const ampm = String(m[3] || '').toUpperCase();
    if (ampm === 'AM') { if (hh === 12) hh = 0; } else { if (hh !== 12) hh += 12; }
    return `${String(hh).padStart(2, '0')}:${mm}`;
  };
  const from24HourTo12Hour = (v: any): string => {
    const s = String(v || '').trim();
    const m = s.match(/^(\d{1,2}):(\d{2})$/);
    if (!m) return '9:00 AM';
    let hh = parseInt(m[1], 10);
    const mm = m[2];
    const ampm = hh >= 12 ? 'PM' : 'AM';
    if (hh === 0) hh = 12;
    if (hh > 12) hh -= 12;
    return `${hh}:${mm} ${ampm}`;
  };
  const validateGA4ScheduledReportFields = (): boolean => {
    if (!ga4ReportForm.scheduleEnabled) { setGa4ReportFormErrors({}); return true; }
    const recipients = normalizeReportRecipients(ga4ReportForm.emailRecipients);
    if (recipients.length === 0) {
      setGa4ReportFormErrors({ emailRecipients: "Enter at least one email recipient" });
      return false;
    }
    if (recipients.some((recipient) => !z.string().email().safeParse(recipient).success)) {
      setGa4ReportFormErrors({ emailRecipients: "Enter valid email addresses separated by commas" });
      return false;
    }
    setGa4ReportFormErrors({});
    return true;
  };

  const [newBenchmark, setNewBenchmark] = useState({
    name: "",
    category: "",
    benchmarkType: "custom",
    unit: SELECT_UNIT as any,
    benchmarkValue: "",
    currentValue: "",
    metric: "",
    industry: "",
    geoLocation: "",
    description: "",
    source: "",
    alertsEnabled: false,
    alertThreshold: "",
    alertCondition: "below",
    alertFrequency: "immediate",
    alertScheduleHour: DEFAULT_KPI_ALERT_SCHEDULE_HOUR,
    alertScheduleDayOfWeek: DEFAULT_KPI_ALERT_SCHEDULE_DAY,
    emailNotifications: false,
    emailRecipients: "",
  });
  const [benchmarkEditInitialValues, setBenchmarkEditInitialValues] = useState<typeof newBenchmark | null>(null);

  const { toast } = useToast();
  const queryClient = useQueryClient();
  const refreshNotificationQueries = useCallback(async () => {
    await queryClient.invalidateQueries({ queryKey: ["/api/notifications"], refetchType: "none" });
    await queryClient.refetchQueries({ queryKey: ["/api/notifications"], exact: true });
  }, [queryClient]);

  const [selectedGA4PropertyId, setSelectedGA4PropertyId] = useState<string>("");

  const parseStoredGa4CampaignFilter = (raw: any): string[] => {
    if (raw === null || raw === undefined) return [];
    const s = String(raw || "").trim();
    if (!s) return [];
    if (s.startsWith("[") && s.endsWith("]")) {
      try {
        const parsed = JSON.parse(s);
        if (Array.isArray(parsed)) return parsed.map((v) => String(v || "").trim()).filter(Boolean);
      } catch {
        // ignore
      }
    }
    return [s];
  };

  // Spend is now persisted server-side (via the Add Spend wizard), so we no longer store
  // manual overrides or spend mode in localStorage.

  const kpiForm = useForm<KPIFormData>({
    resolver: zodResolver(kpiFormSchema),
    defaultValues: {
      name: "",
      metric: "",
      description: "",
      unit: "%",
      currentValue: "",
      targetValue: "",
      priority: "medium",
      targetDate: "",
      alertsEnabled: false,
      alertThreshold: "",
      alertCondition: "below",
      alertFrequency: "immediate",
      alertScheduleHour: DEFAULT_KPI_ALERT_SCHEDULE_HOUR,
      alertScheduleDayOfWeek: DEFAULT_KPI_ALERT_SCHEDULE_DAY,
      emailNotifications: false,
      emailRecipients: "",
    },
  });
  const getEmptyKpiFormValues = (): KPIFormData => ({
    name: "",
    metric: "",
    description: "",
    unit: "%",
    currentValue: "",
    targetValue: "",
    priority: "medium",
    targetDate: "",
    alertsEnabled: false,
    alertThreshold: "",
    alertCondition: "below",
    alertFrequency: "immediate",
    alertScheduleHour: DEFAULT_KPI_ALERT_SCHEDULE_HOUR,
    alertScheduleDayOfWeek: DEFAULT_KPI_ALERT_SCHEDULE_DAY,
    emailNotifications: false,
    emailRecipients: "",
  });
  const getAlertScheduleFormValues = (row: any): Pick<KPIFormData, "alertScheduleHour" | "alertScheduleDayOfWeek"> => {
    const schedule = row?.calculationConfig?.alertEmailSchedule;
    const hour = Number(schedule?.hour);
    const hourValue = Number.isInteger(hour) && GA4_SCHEDULE_HOUR_OPTIONS.some((option) => option.value === String(hour).padStart(2, "0"))
      ? String(hour).padStart(2, "0")
      : DEFAULT_KPI_ALERT_SCHEDULE_HOUR;
    const rawDay = String(schedule?.dayOfWeek || "").toLowerCase();
    const dayValue = KPI_ALERT_DAY_OPTIONS.some((option) => option.value === rawDay)
      ? rawDay
      : DEFAULT_KPI_ALERT_SCHEDULE_DAY;
    return { alertScheduleHour: hourValue, alertScheduleDayOfWeek: dayValue };
  };

  const buildAlertScheduleCalculationConfig = (baseConfig: any, values: {
    alertFrequency?: string;
    alertScheduleHour?: string;
    alertScheduleDayOfWeek?: string;
    emailNotifications?: boolean;
  }) => {
    const base = baseConfig && typeof baseConfig === "object" && !Array.isArray(baseConfig) ? { ...baseConfig } : {};
    const hadSchedule = Object.prototype.hasOwnProperty.call(base, "alertEmailSchedule");
    delete (base as any).alertEmailSchedule;

    if (values.emailNotifications && (values.alertFrequency === "daily" || values.alertFrequency === "weekly")) {
      const selectedHour = String(values.alertScheduleHour || DEFAULT_KPI_ALERT_SCHEDULE_HOUR).padStart(2, "0");
      const hour = Number(GA4_SCHEDULE_HOUR_OPTIONS.some((option) => option.value === selectedHour) ? selectedHour : DEFAULT_KPI_ALERT_SCHEDULE_HOUR);
      const schedule: Record<string, unknown> = { frequency: values.alertFrequency, hour, timeZone: kpiAlertScheduleTimeZone };
      if (values.alertFrequency === "weekly") {
        const day = KPI_ALERT_DAY_OPTIONS.some((option) => option.value === values.alertScheduleDayOfWeek)
          ? values.alertScheduleDayOfWeek
          : DEFAULT_KPI_ALERT_SCHEDULE_DAY;
        schedule.dayOfWeek = day;
      }
      return { ...base, alertEmailSchedule: schedule };
    }

    if (Object.keys(base).length > 0) return base;
    return hadSchedule ? null : undefined;
  };

  const buildKpiRequestPayload = (values: KPIFormData, baseConfig?: any) => {
    const { alertScheduleHour, alertScheduleDayOfWeek, ...apiValues } = values;
    const calculationConfig = buildAlertScheduleCalculationConfig(baseConfig, values);
    return typeof calculationConfig === "undefined"
      ? apiValues
      : { ...apiValues, calculationConfig };
  };
  const getKpiTemplateForEdit = (kpi: any) => {
    const values = [kpi?.metric, kpi?.name].map((v) => String(v || "").trim().toLowerCase()).filter(Boolean);
    const templates = [
      { name: "ROAS", aliases: ["roas"] },
      { name: "ROI", aliases: ["roi"] },
      { name: "CPA", aliases: ["cpa"] },
      { name: "Revenue", aliases: ["revenue"] },
      { name: "Total Conversions", aliases: ["conversions", "total conversions"] },
      { name: "Engagement Rate", aliases: ["engagementrate", "engagement rate"] },
      { name: "Conversion Rate", aliases: ["conversionrate", "conversion rate"] },
      { name: "Total Users", aliases: ["users", "total users"] },
      { name: "Total Sessions", aliases: ["sessions", "total sessions"] },
    ];
    return templates.find((template) => values.some((value) => value === template.name.toLowerCase() || template.aliases.includes(value))) || null;
  };

  const stripNumberFormatting = (s: string) => String(s || "").replace(/,/g, "").trim();

  const isIsoCurrencyCode = (unit: string) => /^[A-Z]{3}$/.test(String(unit || "").trim());

  const formatNumberByUnit = (raw: string, unit: string, observed = false) => {
    const cleaned = stripNumberFormatting(raw);
    if (!cleaned) return "";
    const n = Number(cleaned);
    if (!Number.isFinite(n)) return raw;
    const normalizedUnit = String(unit || "").trim();
    if (!normalizedUnit || normalizedUnit === SELECT_UNIT) {
      return n.toLocaleString(undefined, { minimumFractionDigits: 0, maximumFractionDigits: 2 });
    }
    if (normalizedUnit === "count" && observed) return formatConversionCredit(n);
    if (normalizedUnit === "count") return n.toLocaleString(undefined, { minimumFractionDigits: 0, maximumFractionDigits: 0 });
    if (normalizedUnit === "%" || normalizedUnit === "ratio") {
      // Smart formatting: whole numbers when possible, 1 decimal when needed
      const rounded = Math.round(n * 10) / 10;
      if (rounded === Math.floor(rounded)) return Math.round(rounded).toLocaleString();
      return rounded.toLocaleString(undefined, { minimumFractionDigits: 1, maximumFractionDigits: 1 });
    }
    // Currency and other units: always 2 decimals
    return n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  };

  // UX-friendly formatting that updates while typing (keeps decimals as typed; adds commas).
  // Final normalization (e.g., forcing 2 decimals) still happens onBlur via formatNumberByUnit.
  const formatNumberAsYouType = (raw: string, unit: string) => {
    const input = String(raw || "");
    const noCommas = stripNumberFormatting(input);
    if (!noCommas) return "";

    const neg = noCommas.startsWith("-");
    const body = neg ? noCommas.slice(1) : noCommas;

    if (unit === "count") {
      const digitsOnly = body.replace(/\D+/g, "");
      if (!digitsOnly) return neg ? "-" : "";
      const grouped = digitsOnly.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
      return `${neg ? "-" : ""}${grouped}`;
    }

    const sanitized = body.replace(/[^0-9.]/g, "");
    if (!sanitized) return neg ? "-" : "";
    const dotIdx = sanitized.indexOf(".");
    const hasDot = dotIdx >= 0;
    let intPart = hasDot ? sanitized.slice(0, dotIdx) : sanitized;
    let fracPart = hasDot ? sanitized.slice(dotIdx + 1).replace(/\./g, "") : "";

    // If user types "." first, show "0."
    if (hasDot && !intPart) intPart = "0";
    // Avoid empty integer part (but keep empty when user is typing "-")
    if (!intPart && !hasDot) return neg ? "-" : "";

    const intGrouped = intPart.replace(/^0+(?=\d)/, "").replace(/\B(?=(\d{3})+(?!\d))/g, ",") || (hasDot ? "0" : "");

    return `${neg ? "-" : ""}${intGrouped}${hasDot ? "." : ""}${fracPart}`;
  };

  const openCreateKPI = () => {
    setEditingKPI(null);
    setKpiEditInitialValues(null);
    setSelectedKPITemplate(null);
    kpiForm.reset(getEmptyKpiFormValues());
    setShowKPIDialog(true);
  };

  const getDefaultKpiDescription = (name: string): string | undefined => {
    const n = String(name || "").trim();
    switch (n) {
      case "ROAS":
        return "Revenue generated per dollar of spend as an x ratio";
      case "ROI":
        return "Return relative to spend (revenue-based ROI)";
      case "CPA":
        return "Average cost per conversion";
      case "Revenue":
        return "Total revenue in GA4 for the selected period";
      case "Total Conversions":
        return "Total GA4 conversions for the selected period";
      case "Engagement Rate":
        return "Percent of sessions that were engaged (GA4 engagement rate)";
      case "Conversion Rate":
        return "Overall conversion rate for the selected period";
      case "Total Users":
        return "Distinct GA4 users for the displayed dates and selected campaigns";
      case "Total Sessions":
        return "Total sessions for the selected period";
      default:
        return undefined;
    }
  };

  // KPI templates should be executive-grade and consistent with the GA4 Overview's spend/revenue logic.
  // We compute "current" values live elsewhere; this helper is used only when creating a KPI from a template
  // (to store an initial snapshot value) and uses strict daily values.
  const calculateKPIValueFromSources = (templateName: string, sources: {
    revenue: number;
    conversions: number;
    sessions: number;
    users: number;
    engagementRate?: number;
    conversionRate?: number | null;
    spend: number;
  }) => {
    try {
      const revenue = Number(sources.revenue || 0);
      const conversions = Number(sources.conversions || 0);
      const sessions = Number(sources.sessions || 0);
      const users = Number(sources.users || 0);
      const engagementRate = Number(sources.engagementRate || 0);
      const spend = Number(sources.spend || 0);

      switch (templateName) {
        case "Revenue":
          return revenue.toFixed(2);
        case "Total Conversions":
          return String(conversions);
        case "Conversion Rate":
          return sources.conversionRate == null || !Number.isFinite(sources.conversionRate) ? "Unavailable" : sources.conversionRate.toFixed(2);
        case "Engagement Rate":
          return normalizeRateToPercent(engagementRate).toFixed(2);
        case "Total Users":
          return String(Math.round(users));
        case "Total Sessions":
          return String(Math.round(sessions));
        case "ROAS":
          // ROAS as ratio (e.g., 48.91) to match Overview display
          return spend > 0 ? (revenue / spend).toFixed(2) : "0.00";
        case "ROI":
          return spend > 0 ? (((revenue - spend) / spend) * 100).toFixed(2) : "0.00";
        case "CPA":
          return conversions > 0 ? (spend / conversions).toFixed(2) : "0.00";
        default:
          return "0.00";
      }
    } catch (e) {
      console.error("Error calculating KPI value:", e);
      return "0.00";
    }
  };

  // Create KPI mutation
  const createKPIMutation = useMutation({
    onMutate: () => {
      setShowKPIDialog(false);
      return { campaignId };
    },
    mutationFn: async (data: KPIFormData) => {
      // Store an initial snapshot currentValue, matching the GA4 Overview source model.
      if (selectedKPITemplate?.name === "Conversion Rate" && (breakdownTotals.conversionRate == null || !Number.isFinite(breakdownTotals.conversionRate))) throw new Error("GA4 Conversion Rate is unavailable. Wait for a successful refresh.");
      let calculatedValue = "0.00";
      if (selectedKPITemplate && !(selectedKPITemplate as any)?._isCustom) {
        try {
          const templateName = selectedKPITemplate.name;
          const useLifetimeRevenue = templateName === "Revenue" || templateName === "ROAS" || templateName === "ROI";
          const useLifetimeConversions = templateName === "CPA";
          calculatedValue = calculateKPIValueFromSources(templateName, {
            revenue: useLifetimeRevenue ? Number(financialRevenue || 0) : Number(breakdownTotals.revenue || 0),
            conversions: useLifetimeConversions
              ? Number(financialConversions || 0)
              : Number(breakdownTotals.conversions || 0),
            sessions: Number(breakdownTotals.sessions || 0),
            users: Number(breakdownTotals.users || 0),
            engagementRate: overviewEngagementRate,
            conversionRate: breakdownTotals.conversionRate,
            spend: Number(financialSpend || 0),
          });
        } catch (error) {
          console.error("Error fetching platform data for KPI calculation:", error);
        }
      }

      const response = await fetch(`/api/platforms/google_analytics/kpis`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          ...buildKpiRequestPayload(data),
          campaignId, // Scope KPI to this MimoSaaS campaign
          // Prefer the user-visible current value (prefilled live when selecting a template).
          // Fallback to the computed value if for any reason the field is empty.
          currentValue: stripNumberFormatting((data as any)?.currentValue) || calculatedValue,
          targetValue: stripNumberFormatting((data as any)?.targetValue),
        }),
      });

      if (!response.ok) {
        const errorData = await response.json().catch(() => null);
        const createError = new Error(errorData?.message || "Failed to create KPI");
        (createError as any).code = errorData?.code;
        throw createError;
      }

      return response.json();
    },
    onSuccess: () => {
      setShowKPIDialog(false);
      kpiForm.reset();
      toast({ title: "KPI created successfully" });
      void Promise.all([
        queryClient.invalidateQueries({ queryKey: [`/api/platforms/google_analytics/kpis`, campaignId] }),
        refreshNotificationQueries(),
      ]).catch((error) => console.warn("KPI post-create refresh failed:", error));
    },
    onError: (error: any, _variables, context) => {
      if (context?.campaignId === currentCampaignIdRef.current) setShowKPIDialog(true);
      console.error("KPI creation error:", error);
      toast({
        title: error?.code === "GA4_KPI_ACTIVE_METRIC_CONFLICT" ? "KPI already exists" : "Failed to create KPI",
        description: error.message || "An unexpected error occurred",
        variant: "destructive"
      });
    },
  });

  const updateKPIMutation = useMutation({
    onMutate: () => {
      setShowKPIDialog(false);
      return { campaignId };
    },
    mutationFn: async (payload: { kpiId: string; data: KPIFormData }) => {
      const resp = await fetch(`/api/platforms/google_analytics/kpis/${encodeURIComponent(payload.kpiId)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          ...buildKpiRequestPayload(payload.data, editingKPI?.calculationConfig),
          campaignId,
          currentValue: stripNumberFormatting((payload.data as any)?.currentValue),
          targetValue: stripNumberFormatting((payload.data as any)?.targetValue),
        }),
      });
      const json = await resp.json().catch(() => null);
      if (!resp.ok) throw new Error(json?.message || json?.error || "Failed to update KPI");
      return json;
    },
    onSuccess: () => {
      setShowKPIDialog(false);
      setEditingKPI(null);
      setKpiEditInitialValues(null);
      kpiForm.reset();
      toast({ title: "KPI updated successfully" });
      void Promise.all([
        queryClient.invalidateQueries({ queryKey: [`/api/platforms/google_analytics/kpis`, campaignId] }),
        refreshNotificationQueries(),
      ]).catch((error) => console.warn("KPI post-update refresh failed:", error));
    },
    onError: (error: any, _variables, context) => {
      if (context?.campaignId === currentCampaignIdRef.current) setShowKPIDialog(true);
      toast({
        title: "Failed to update KPI",
        description: error?.message || "An unexpected error occurred",
        variant: "destructive",
      });
    },
  });

  // Delete KPI mutation
  const deleteKPIMutation = useMutation({
    mutationFn: async (kpiId: string) => {
      const response = await fetch(`/api/platforms/google_analytics/kpis/${kpiId}`, {
        method: "DELETE",
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
        },
      });

      if (!response.ok) {
        let errorMessage = "Failed to delete KPI";
        try {
          const errorData = await response.json();
          errorMessage = errorData.message || errorMessage;
        } catch {
          // If JSON parsing fails, use the status text
          errorMessage = response.statusText || errorMessage;
        }
        throw new Error(errorMessage);
      }

      // Handle successful response
      try {
        return await response.json();
      } catch {
        // If response is not JSON (e.g., empty body), return success
        return { message: "KPI deleted successfully" };
      }
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: [`/api/platforms/google_analytics/kpis`, campaignId] });
      await refreshNotificationQueries();
      toast({ title: "KPI deleted successfully" });
    },
    onError: (error) => {
      console.error("KPI deletion error:", error);
      toast({
        title: "Failed to delete KPI",
        description: error.message || "An unexpected error occurred",
        variant: "destructive"
      });
    },
  });
  // GA4 Reports (stored as platform reports)
  const { data: ga4Reports, isLoading: ga4ReportsLoading, isError: ga4ReportsError } = useQuery<any[]>({
    queryKey: ["/api/platforms/google_analytics/reports", campaignId],
    enabled: !!campaignId && (!insightsValidationReadOnly || activeTab === "reports"),
    staleTime: 0,
    refetchOnWindowFocus: true,
    queryFn: async () => {
      const resp = await fetch(`/api/platforms/google_analytics/reports?campaignId=${encodeURIComponent(String(campaignId))}`);
      const json = await resp.json().catch(() => null);
      if (!resp.ok) throw new Error(json?.message || "Failed to load saved reports");
      if (!Array.isArray(json) || json.some((row: any) => !row || typeof row !== "object" ||
        typeof row.id !== "string" || !row.id || typeof row.name !== "string" ||
        row.campaignId !== campaignId || row.platformType !== "google_analytics" ||
        !["overview", "kpis", "benchmarks", "ads", "insights", "custom"].includes(row.reportType) ||
        ["description", "configuration", "status", "scheduleFrequency", "scheduleTime", "scheduleTimeZone", "quarterTiming"].some(key => row[key] != null && typeof row[key] !== "string") ||
        (row.scheduleEnabled != null && typeof row.scheduleEnabled !== "boolean") ||
        (row.scheduleRecipients != null && (!Array.isArray(row.scheduleRecipients) || row.scheduleRecipients.some((value: any) => typeof value !== "string"))) ||
        ["createdAt", "updatedAt", "lastSentAt"].some(key => row[key] != null && (typeof row[key] !== "string" || !Number.isFinite(Date.parse(row[key])))) ||
        ["scheduleDayOfWeek", "scheduleDayOfMonth"].some(key => row[key] != null && !Number.isInteger(row[key])))) throw new Error("Invalid saved reports response");
      return json;
    },
  });

  const createGA4ReportMutation = useMutation({
    mutationFn: async (payload: any) => {
      const resp = await fetch(`/api/platforms/google_analytics/reports`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify(payload),
      });
      const json = await resp.json().catch(() => null);
      if (!resp.ok) throw new Error(json?.message || json?.error || "Failed to create report");
      return json;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/platforms/google_analytics/reports", campaignId] });
      setShowGA4ReportModal(false);
      setEditingGA4ReportId(null);
      setGa4ReportEditInitialSignature(null);
      toast({ title: "Report saved" });
    },
    onError: (err: any) => {
      toast({ title: "Failed to save report", description: err?.message, variant: "destructive" });
    },
  });

  const updateGA4ReportMutation = useMutation({
    mutationFn: async ({ reportId, payload }: { reportId: string; payload: any }) => {
      const resp = await fetch(`/api/platforms/google_analytics/reports/${encodeURIComponent(reportId)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify(payload),
      });
      const json = await resp.json().catch(() => null);
      if (!resp.ok) throw new Error(json?.message || json?.error || "Failed to update report");
      return json;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/platforms/google_analytics/reports", campaignId] });
      setShowGA4ReportModal(false);
      setEditingGA4ReportId(null);
      setGa4ReportEditInitialSignature(null);
      toast({ title: "Report updated" });
    },
    onError: (err: any) => {
      toast({ title: "Failed to update report", description: err?.message, variant: "destructive" });
    },
  });

  const deleteGA4ReportMutation = useMutation({
    mutationFn: async (reportId: string) => {
      const resp = await fetch(`/api/platforms/google_analytics/reports/${encodeURIComponent(reportId)}`, { method: "DELETE", credentials: "include" });
      const json = await resp.json().catch(() => null);
      if (!resp.ok) throw new Error(json?.message || json?.error || "Failed to delete report");
      return json;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/platforms/google_analytics/reports", campaignId] });
      toast({ title: "Report deleted" });
    },
    onError: (err: any) => {
      toast({ title: "Failed to delete report", description: err?.message, variant: "destructive" });
    },
  });

  const onSubmitKPI = async (data: KPIFormData) => {
    const cleaned: KPIFormData = {
      ...data,
      currentValue: stripNumberFormatting(data.currentValue),
      targetValue: stripNumberFormatting(data.targetValue),
      alertThreshold: data.alertThreshold ? stripNumberFormatting(String(data.alertThreshold)) : data.alertThreshold,
    };

    const emailRecipientsError = getAlertEmailRecipientsError(
      cleaned.alertsEnabled && cleaned.emailNotifications,
      cleaned.emailRecipients,
    );
    if (emailRecipientsError) {
      toast({ title: "Invalid email recipients", description: emailRecipientsError, variant: "destructive" });
      return;
    }

    // For custom KPIs, require an explicit unit selection.
    if (!cleaned.unit || String(cleaned.unit) === SELECT_UNIT) {
      toast({
        title: "Select a unit",
        description: "Please choose a unit before saving this KPI.",
        variant: "destructive",
      });
      return;
    }

    // If Description is blank, use the template default (exec-friendly).
    const desc = String(cleaned.description || "").trim();
    if (desc.length > KPI_DESC_MAX) {
      toast({
        title: "Description is too long",
        description: `Please keep the description under ${KPI_DESC_MAX} characters.`,
        variant: "destructive",
      });
      return;
    }
    if (!desc) {
      const defaultDesc = getDefaultKpiDescription(cleaned.name);
      if (defaultDesc) cleaned.description = defaultDesc;
    }

    if (editingKPI?.id) {
      updateKPIMutation.mutate({ kpiId: String(editingKPI.id), data: cleaned });
      return;
    }
    createKPIMutation.mutate(cleaned);
  };

  const onDeleteKPI = (kpiId: string) => {
    setDeleteKPIId(kpiId);
  };

  const confirmDeleteKPI = () => {
    if (deleteKPIId) {
      deleteKPIMutation.mutate(deleteKPIId);
      setDeleteKPIId(null);
    }
  };

  // Benchmark mutations
  const createBenchmarkMutation = useMutation({
    onMutate: () => {
      setShowCreateBenchmark(false);
      return { campaignId };
    },
    mutationFn: async (benchmarkData: any) => {
      const response = await fetch("/api/benchmarks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          ...benchmarkData,
          // Enterprise-grade: benchmarks are campaign-scoped by default.
          // Platform-level (campaignId=null) benchmarks are treated as "library/templates" and should not
          // appear as active benchmarks inside a newly created campaign.
          campaignId: String(campaignId || ""),
          platformType: "google_analytics",
          period: "monthly",
          status: "active"
        }),
      });
      if (!response.ok) throw new Error("Failed to create benchmark");
      return response.json();
    },
    onSuccess: () => {
      setShowCreateBenchmark(false);
      setSelectedBenchmarkTemplate(null);
      setBenchmarkEditInitialValues(null);
      setEditingBenchmark(null);
      setNewBenchmark({
        name: "",
        category: "",
        benchmarkType: "custom",
        unit: SELECT_UNIT as any,
        benchmarkValue: "",
        currentValue: "",
        metric: "",
        industry: "",
        geoLocation: "",
        description: "",
        source: "",
        alertsEnabled: false,
        alertThreshold: "",
        alertCondition: "below",
        alertFrequency: "immediate",
        alertScheduleHour: DEFAULT_KPI_ALERT_SCHEDULE_HOUR,
        alertScheduleDayOfWeek: DEFAULT_KPI_ALERT_SCHEDULE_DAY,
        emailNotifications: false,
        emailRecipients: "",
      });
      toast({ title: "Benchmark created successfully" });
      void Promise.all([
        queryClient.invalidateQueries({ queryKey: [`/api/platforms/google_analytics/benchmarks`, String(campaignId || "")] }),
        refreshNotificationQueries(),
      ]).catch((error) => console.warn("Benchmark post-create refresh failed:", error));
    },
    onError: (error, _variables, context) => {
      if (context?.campaignId === currentCampaignIdRef.current) setShowCreateBenchmark(true);
      toast({ title: "Failed to create benchmark", description: error.message, variant: "destructive" });
    },
  });

  const updateBenchmarkMutation = useMutation({
    onMutate: () => {
      setShowCreateBenchmark(false);
      return { campaignId };
    },
    mutationFn: async ({ benchmarkId, data }: { benchmarkId: string; data: any }) => {
      const response = await fetch(`/api/benchmarks/${benchmarkId}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          ...data,
          campaignId: String(campaignId || ""),
          platformType: "google_analytics",
          period: "monthly",
          status: "active",
        }),
      });
      if (!response.ok) throw new Error("Failed to update benchmark");
      return response.json();
    },
    onSuccess: () => {
      setShowCreateBenchmark(false);
      setSelectedBenchmarkTemplate(null);
      setBenchmarkEditInitialValues(null);
      setEditingBenchmark(null);
      setNewBenchmark({
        name: "",
        category: "",
        benchmarkType: "custom",
        unit: SELECT_UNIT as any,
        benchmarkValue: "",
        currentValue: "",
        metric: "",
        industry: "",
        geoLocation: "",
        description: "",
        source: "",
        alertsEnabled: false,
        alertThreshold: "",
        alertCondition: "below",
        alertFrequency: "immediate",
        alertScheduleHour: DEFAULT_KPI_ALERT_SCHEDULE_HOUR,
        alertScheduleDayOfWeek: DEFAULT_KPI_ALERT_SCHEDULE_DAY,
        emailNotifications: false,
        emailRecipients: "",
      });
      toast({ title: "Benchmark updated successfully" });
      void Promise.all([
        queryClient.invalidateQueries({ queryKey: [`/api/platforms/google_analytics/benchmarks`, String(campaignId || "")] }),
        refreshNotificationQueries(),
      ]).catch((error) => console.warn("Benchmark post-update refresh failed:", error));
    },
    onError: (error, _variables, context) => {
      if (context?.campaignId === currentCampaignIdRef.current) setShowCreateBenchmark(true);
      toast({ title: "Failed to update benchmark", description: error.message, variant: "destructive" });
    },
  });

  const deleteBenchmarkMutation = useMutation({
    mutationFn: async (benchmarkId: string) => {
      const response = await fetch(`/api/platforms/google_analytics/benchmarks/${benchmarkId}`, {
        method: "DELETE",
        credentials: "include",
      });
      if (!response.ok) throw new Error("Failed to delete benchmark");
      return response.json();
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: [`/api/platforms/google_analytics/benchmarks`, String(campaignId || "")] });
      await refreshNotificationQueries();
      toast({ title: "Benchmark deleted successfully" });
    },
    onError: (error) => {
      toast({ title: "Failed to delete benchmark", description: error.message, variant: "destructive" });
    },
  });

  // Benchmark handlers
  const handleCreateBenchmark = (e: React.FormEvent) => {
    e.preventDefault();
    if (String(newBenchmark.benchmarkType || "custom") === "industry" && !newBenchmark.metric) {
      toast({ title: "Please select a benchmark metric", variant: "destructive" });
      return;
    }
    const { alertScheduleHour, alertScheduleDayOfWeek, ...benchmarkValues } = newBenchmark;
    const calculationConfig = buildAlertScheduleCalculationConfig((editingBenchmark as any)?.calculationConfig, newBenchmark);
    const cleanedBenchmark = {
      ...benchmarkValues,
      ...(typeof calculationConfig === "undefined" ? {} : { calculationConfig }),
      currentValue: stripNumberFormatting(String(newBenchmark.currentValue || "")),
      benchmarkValue: stripNumberFormatting(String(newBenchmark.benchmarkValue || "")),
      // Backward-compatible storage: use 'goal' for custom benchmarks in the DB.
      benchmarkType: String(newBenchmark.benchmarkType || "custom") === "custom" ? "goal" : (newBenchmark.benchmarkType || "industry"),
      alertThreshold: newBenchmark.alertsEnabled ? stripNumberFormatting(String(newBenchmark.alertThreshold || "")) : null,
      alertCondition: newBenchmark.alertCondition || "below",
      alertsEnabled: newBenchmark.alertsEnabled || false,
      alertFrequency: newBenchmark.alertFrequency || "immediate",
      emailNotifications: newBenchmark.emailNotifications || false,
      emailRecipients: newBenchmark.emailRecipients || "",
    };
    const emailRecipientsError = getAlertEmailRecipientsError(
      cleanedBenchmark.alertsEnabled && cleanedBenchmark.emailNotifications,
      cleanedBenchmark.emailRecipients,
    );
    if (emailRecipientsError) {
      toast({ title: "Invalid email recipients", description: emailRecipientsError, variant: "destructive" });
      return;
    }
    // Benchmarks table requires a category; for fully custom benchmarks (no metric selected),
    // default to a generic category.
    if (!String(cleanedBenchmark.category || "").trim()) {
      cleanedBenchmark.category = newBenchmark.metric ? deriveBenchmarkCategoryFromMetric(String(newBenchmark.metric)) : "performance";
    }
    if (!String(cleanedBenchmark.description || "").trim()) {
      cleanedBenchmark.description = getDefaultBenchmarkDescription(String(newBenchmark.metric || ""));
    }
    if (String(cleanedBenchmark.description || "").length > BENCHMARK_DESC_MAX) {
      toast({
        title: "Description is too long",
        description: `Please keep the description under ${BENCHMARK_DESC_MAX} characters.`,
        variant: "destructive",
      });
      return;
    }
    if (!cleanedBenchmark.unit || !String(cleanedBenchmark.unit).trim() || String(cleanedBenchmark.unit) === SELECT_UNIT) {
      toast({
        title: "Select a unit",
        description: "Please choose a unit before saving this benchmark.",
        variant: "destructive",
      });
      return;
    }
    if (String(newBenchmark.benchmarkType || "custom") === "custom" && !String(cleanedBenchmark.currentValue || "").trim()) {
      toast({
        title: "Current Value is required",
        description: "Please enter a Current Value for a custom benchmark.",
        variant: "destructive",
      });
      return;
    }
    if (!cleanedBenchmark.name || !cleanedBenchmark.category || !cleanedBenchmark.benchmarkValue || !cleanedBenchmark.unit) {
      toast({ title: "Please fill in all required fields", variant: "destructive" });
      return;
    }
    if (editingBenchmark?.id) {
      updateBenchmarkMutation.mutate({ benchmarkId: String(editingBenchmark.id), data: cleanedBenchmark });
      return;
    }
    createBenchmarkMutation.mutate(cleanedBenchmark);
  };

  const handleEditBenchmark = (benchmark: Benchmark) => {
    benchmarkEditFocusRestoreRef.current = true;
    setEditingBenchmark(benchmark);
    setShowCreateBenchmark(true);
    const metric = (benchmark as any).metric || "";
    const liveCurrentValue =
      metric && metric !== "__custom__"
        ? String(getLiveBenchmarkCurrentValue(metric, (benchmark as any)?.name, (benchmark as any)?.currentValue))
        : String(benchmark.currentValue ?? "");
    const normalizedType = "custom";
    setSelectedBenchmarkTemplate(metric ? { metric } : null);
    const editValues = {
      name: benchmark.name || "",
      category: benchmark.category || "",
      benchmarkType: normalizedType,
      unit: benchmark.unit || "",
      benchmarkValue: formatNumberByUnit(String(benchmark.benchmarkValue ?? ""), String(benchmark.unit || "%")),
      currentValue: formatNumberByUnit(liveCurrentValue, String(benchmark.unit || "%"), true),
      metric: metric,
      industry: benchmark.industry || "",
      geoLocation: benchmark.geoLocation || "",
      description: benchmark.description || "",
      source: benchmark.source || "",
      alertsEnabled: (benchmark as any).alertsEnabled || false,
      alertThreshold: (benchmark as any).alertThreshold
        ? formatNumberByUnit(String((benchmark as any).alertThreshold), String(benchmark.unit || "%"))
        : "",
      alertCondition: (benchmark as any).alertCondition || "below",
      alertFrequency: String((benchmark as any).alertFrequency || "immediate").toLowerCase(),
      ...getAlertScheduleFormValues(benchmark),
      emailNotifications: (benchmark as any).emailNotifications || false,
      emailRecipients: (benchmark as any).emailRecipients || "",
    };
    setNewBenchmark(editValues);
    setBenchmarkEditInitialValues(editValues);
  };

  const handleDeleteBenchmark = (benchmarkId: string) => {
    setDeleteBenchmarkId(benchmarkId);
    setShowDeleteBenchmarkDialog(true);
  };

  const confirmDeleteBenchmark = () => {
    if (!deleteBenchmarkId) return;
    deleteBenchmarkMutation.mutate(deleteBenchmarkId);
    setDeleteBenchmarkId(null);
    setShowDeleteBenchmarkDialog(false);
  };

  const getBenchmarkMetricLabel = (metricKey: string | undefined, fallbackName?: string) => {
    const m = String(metricKey || "").trim();
    switch (m) {
      case "roas":
        return "ROAS";
      case "roi":
        return "ROI";
      case "cpa":
        return "CPA";
      case "revenue":
        return "Revenue";
      case "conversions":
        return "Total Conversions";
      case "conversionRate":
        return "Conversion Rate";
      case "engagementRate":
        return "Engagement Rate";
      case "users":
        return "Total Users";
      case "sessions":
        return "Total Sessions";
      default:
        return String(fallbackName || m || "Benchmark");
    }
  };

  const getDefaultBenchmarkDescription = (metricKey: string): string => {
    switch (String(metricKey || "")) {
      case "roas":
        return "Revenue generated per dollar of spend as an x ratio";
      case "roi":
        return "Return relative to spend (revenue-based ROI)";
      case "cpa":
        return "Average cost per conversion";
      case "revenue":
        return "Total revenue in GA4 for the selected period";
      case "conversions":
        return "Total GA4 conversions for the selected period";
      case "conversionRate":
        return "Overall conversion rate for the selected period";
      case "engagementRate":
        return "Percent of sessions that were engaged (GA4 engagement rate)";
      case "users":
        return "Distinct GA4 users for the displayed dates and selected campaigns";
      case "sessions":
        return "Total sessions for the selected period";
      default:
        return "Benchmark target for this metric.";
    }
  };

  // UX: format numbers while typing without forcing trailing decimals.
  const formatNumberWhileTyping = (raw: string, unit: string) => {
    const cleaned = stripNumberFormatting(String(raw || ""));
    if (cleaned === "") return "";
    if (cleaned === "-" || cleaned === "." || cleaned === "-.") return cleaned;

    const isCount = String(unit) === "count";
    const neg = cleaned.startsWith("-") ? "-" : "";
    const unsigned = cleaned.replace(/^-/, "");

    if (isCount) {
      const digitsOnly = unsigned.replace(/[^\d]/g, "");
      if (!digitsOnly) return neg ? "-" : "";
      const n = Number(digitsOnly);
      if (!Number.isFinite(n)) return raw;
      return `${neg}${n.toLocaleString(undefined, { maximumFractionDigits: 0 })}`;
    }

    const parts = unsigned.split(".");
    const intPart = parts[0].replace(/[^\d]/g, "");
    const fracPart = (parts[1] ?? "").replace(/[^\d]/g, "");
    const intFormatted = intPart ? Number(intPart).toLocaleString(undefined, { maximumFractionDigits: 0 }) : "0";
    if (unsigned.includes(".")) return `${neg}${intFormatted}.${fracPart}`;
    return `${neg}${intFormatted}`;
  };

  const resetBenchmarkDraft = () => {
    if (editingBenchmark) {
      const metric = (editingBenchmark as any).metric || "";
      const liveCurrentValue =
        metric && metric !== "__custom__"
          ? String(getLiveBenchmarkCurrentValue(metric, (editingBenchmark as any)?.name, (editingBenchmark as any)?.currentValue))
          : String((editingBenchmark as any).currentValue ?? "");
      const normalizedType = "custom";
      setSelectedBenchmarkTemplate(metric ? { metric } : null);
      setNewBenchmark({
        name: editingBenchmark.name || "",
        category: editingBenchmark.category || "",
        benchmarkType: normalizedType,
        unit: editingBenchmark.unit || "",
        benchmarkValue: formatNumberByUnit(String((editingBenchmark as any).benchmarkValue ?? ""), String((editingBenchmark as any).unit || "%")),
        currentValue: formatNumberByUnit(liveCurrentValue, String((editingBenchmark as any).unit || "%"), true),
        metric: metric,
        industry: (editingBenchmark as any).industry || "",
        geoLocation: (editingBenchmark as any).geoLocation || "",
        description: (editingBenchmark as any).description || "",
        source: (editingBenchmark as any).source || "",
        alertsEnabled: (editingBenchmark as any).alertsEnabled || false,
        alertThreshold: (editingBenchmark as any).alertThreshold
          ? formatNumberByUnit(String((editingBenchmark as any).alertThreshold), String((editingBenchmark as any).unit || "%"))
          : "",
        alertCondition: (editingBenchmark as any).alertCondition || "below",
        alertFrequency: String((editingBenchmark as any).alertFrequency || "immediate").toLowerCase(),
        ...getAlertScheduleFormValues(editingBenchmark),
        emailNotifications: (editingBenchmark as any).emailNotifications || false,
        emailRecipients: (editingBenchmark as any).emailRecipients || "",
      });
      return;
    }

    setSelectedBenchmarkTemplate(null);
    setNewBenchmark({
      name: "",
      category: "",
      benchmarkType: "custom",
      unit: SELECT_UNIT as any,
      benchmarkValue: "",
      currentValue: "",
      metric: "",
      industry: "",
      geoLocation: "",
      description: "",
      source: "",
      alertsEnabled: false,
      alertThreshold: "",
      alertCondition: "below",
      alertFrequency: "immediate",
      alertScheduleHour: DEFAULT_KPI_ALERT_SCHEDULE_HOUR,
      alertScheduleDayOfWeek: DEFAULT_KPI_ALERT_SCHEDULE_DAY,
      emailNotifications: false,
      emailRecipients: "",
    });
  };

  const { data: campaign, isLoading: campaignLoading, error: campaignError, refetch: refetchCampaign } = useQuery<Campaign>({
    queryKey: ["/api/campaigns", campaignId],
    enabled: !!campaignId,
    refetchOnWindowFocus: query => query.state.status === "error" && (query.state.error as any)?.status !== 404 ? "always" : false,
    refetchOnReconnect: query => query.state.status === "error" && (query.state.error as any)?.status !== 404 ? "always" : false,
  });

  // Helper functions for KPI display
  const campaignCurrency = String((campaign as any)?.currency || "USD");
  const formatMoney = useCallback((n: number) => {
    const num = Number(n || 0);
    try {
      return new Intl.NumberFormat("en-US", {
        style: "currency",
        currency: campaignCurrency,
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      }).format(num);
    } catch {
      return `$${num.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
    }
  }, [campaignCurrency]);
  const getKpiUnitOptions = (selectedUnit?: string) => {
    const baseOptions = [
      { value: "%", label: "Percentage (%)" },
      { value: campaignCurrency, label: `Currency (${campaignCurrency})` },
      { value: "count", label: "Count" },
      { value: "ratio", label: "Ratio (x)" },
    ];
    const current = String(selectedUnit || "").trim();
    if (current && current !== SELECT_UNIT && !baseOptions.some((option) => option.value === current)) {
      baseOptions.push({ value: current, label: current === "$" ? "Currency ($ legacy)" : `Current unit (${current})` });
    }
    return baseOptions;
  };

  const formatValue = (value: string, unit: string) => {
    const numValue = parseFloat(value);
    switch (unit) {
      case "count": return formatConversionCredit(numValue);
      case "%":
        return formatPct(numValue);
      case "$": {
        // Legacy stored KPIs may use "$" as the unit; render using the campaign's configured currency.
        return formatMoney(numValue);
      }
      case "ratio":
        return `${numValue.toFixed(2)}x`;
      default:
        if (isIsoCurrencyCode(unit)) {
          try {
            return new Intl.NumberFormat("en-US", { style: "currency", currency: unit, minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(numValue);
          } catch {
            return numValue.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
          }
        }
        return numValue.toLocaleString();
    }
  };

  const formatKpiCardValue = (value: string, unit: string) => {
    if (unit !== "%") return formatValue(value, unit);
    const numValue = parseFloat(value);
    if (!Number.isFinite(numValue)) return formatValue(value, unit);
    const rounded = Math.round(numValue * 100) / 100;
    return `${rounded.toLocaleString(undefined, { maximumFractionDigits: 2 })}%`;
  };

  const getStatusColor = (status: string) => {
    switch (status) {
      case "achieved":
        return "bg-green-100 text-green-800 border-green-200";
      case "tracking":
        return "bg-blue-100 text-blue-800 border-blue-200";
      case "at_risk":
        return "bg-yellow-100 text-yellow-800 border-yellow-200";
      case "critical":
        return "bg-red-100 text-red-800 border-red-200";
      default:
        return "bg-gray-100 text-gray-800 border-gray-200";
    }
  };

  const getPriorityColor = (priority: string) => {
    switch (priority) {
      case "critical":
        return "bg-red-500";
      case "high":
        return "bg-orange-500";
      case "medium":
        return "bg-yellow-500";
      case "low":
        return "bg-green-500";
      default:
        return "bg-gray-500";
    }
  };

  const getKpiIcon = (kpiName: string) => {
    const metric = resolveGA4KpiMetricIdentity(kpiName);
    if (metric === "revenue") return { Icon: DollarSign, color: "text-emerald-600" };
    if (metric === "roas" || metric === "roi") return { Icon: TrendingUp, color: "text-violet-600" };
    if (metric === "cpa") return { Icon: Target, color: "text-blue-600" };
    if (metric === "conversions" || metric === "conversion_rate") return { Icon: Target, color: "text-indigo-600" };
    if (metric === "engagement_rate") return { Icon: MousePointer, color: "text-orange-600" };
    if (metric === "sessions") return { Icon: Clock, color: "text-muted-foreground" };
    if (metric === "users") return { Icon: Users, color: "text-muted-foreground" };
    const name = String(kpiName || "").toLowerCase();
    if (name.includes("conversion")) return { Icon: Target, color: "text-indigo-600" };
    if (name.includes("engagement")) return { Icon: MousePointer, color: "text-orange-600" };
    if (name.includes("session")) return { Icon: Clock, color: "text-muted-foreground" };
    if (name.includes("user")) return { Icon: Users, color: "text-muted-foreground" };
    return { Icon: BarChart3, color: "text-muted-foreground" };
  };

  // Helper function for benchmark values
  const formatBenchmarkValue = (value: string | undefined, unit: string) => {
    if (!value) return "N/A";
    const numValue = parseFloat(value);
    if (isNaN(numValue)) return "N/A";

    switch (unit) {
      case "%":
        return formatPct(numValue);
      case "$": {
        // Legacy stored Benchmarks may use "$" as the unit; render using the campaign's configured currency.
        return formatMoney(numValue);
      }
      case "ratio":
        return `${numValue.toFixed(2)}x`;
      case "seconds":
        return `${numValue.toFixed(1)}s`;
      case "count":
        return formatConversionCredit(numValue);
      default:
        if (isIsoCurrencyCode(unit)) {
          try {
            return new Intl.NumberFormat("en-US", { style: "currency", currency: unit, minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(numValue);
          } catch {
            return numValue.toLocaleString();
          }
        }
        return numValue.toLocaleString();
    }
  };

  const selectedGa4CampaignFilterList = useMemo(() => {
    return parseStoredGa4CampaignFilter((campaign as any)?.ga4CampaignFilter);
  }, [campaign]);

  const ga4CampaignFilterLabel = useMemo(() => {
    const items = selectedGa4CampaignFilterList;
    if (!items || items.length === 0) return "All campaigns";
    if (items.length === 1) return items[0];
    if (items.length <= 3) return items.join(" + ");
    return `${items.slice(0, 2).join(" + ")} + ${items.length - 2} more`;
  }, [selectedGa4CampaignFilterList]);

  // Helper: safely parse numbers from API payloads
  const parseNum = (val: any): number => {
    if (val === null || val === undefined || val === "") return 0;
    const n = typeof val === "string" ? parseFloat(val) : Number(val);
    return Number.isFinite(n) ? n : 0;
  };

  // Check GA4 connection status - Updated for multiple connections
  const { data: ga4Connection, isLoading: ga4ConnLoading, isError: ga4ConnectionError } = useQuery({
    queryKey: ["/api/ga4/check-connection", campaignId, insightsValidationReadOnly],
    enabled: !!campaignId,
    // Make the page frictionless: keep connection state fresh without requiring manual refresh.
    staleTime: 0,
    refetchOnWindowFocus: true,
    refetchOnReconnect: true,
    refetchInterval: false,
    refetchIntervalInBackground: false,
    queryFn: async () => {
      const response = await fetch(`/api/ga4/check-connection/${campaignId}${insightsValidationReadOnly ? "?readOnly=1" : ""}`);
      const json = await response.json().catch(() => null);
      if (!response.ok || !json) throw new Error(json?.message || json?.error || "Failed to check the GA4 connection");
      return json;
    },
  });

  // Get all GA4 connections for this campaign
  const { data: allGA4Connections } = useQuery({
    queryKey: ["/api/campaigns", campaignId, "ga4-connections", insightsValidationReadOnly],
    enabled: !!campaignId && !!ga4Connection?.connected,
    staleTime: 0,
    refetchOnWindowFocus: true,
    refetchOnReconnect: true,
    refetchInterval: false,
    refetchIntervalInBackground: false,
    queryFn: async () => {
      const response = await fetch(`/api/campaigns/${campaignId}/ga4-connections${insightsValidationReadOnly ? "?readOnly=1" : ""}`);
      const json = await response.json().catch(() => null);
      if (!response.ok || !json || json?.success === false) {
        throw new Error(json?.message || json?.error || "Failed to fetch GA4 connections");
      }
      return json;
    },
  });

  const ga4PropsFromCheck: Array<{ propertyId: string; displayName?: string; propertyName?: string; isPrimary?: boolean; lookbackDays?: number }> =
    Array.isArray((ga4Connection as any)?.connections) ? (ga4Connection as any).connections : [];
  const ga4PropsFromAll: Array<{ propertyId: string; displayName?: string; propertyName?: string; isPrimary?: boolean; lookbackDays?: number }> =
    Array.isArray((allGA4Connections as any)?.connections) ? (allGA4Connections as any).connections : [];
  const availableGA4Properties: Array<{ propertyId: string; displayName?: string; propertyName?: string; isPrimary?: boolean; lookbackDays?: number }> =
    (ga4PropsFromCheck.length > 0 ? ga4PropsFromCheck : ga4PropsFromAll)
      .filter((property) => String(property?.propertyId || "").trim().length > 0)
      .filter((property) => [30, 365].includes(Number(property?.lookbackDays)));
  const ga4ConnectionUsable = !!ga4Connection?.connected && availableGA4Properties.length > 0;
  const primaryGA4PropertyId = String((availableGA4Properties.find((property) => property?.isPrimary) || availableGA4Properties[0])?.propertyId || "");
  const insightsAnalyticsHistoryMatchesSelectedProperty = isGA4InsightsAnalyticsHistoryInSelectedPropertyScope(
    selectedGA4PropertyId,
    primaryGA4PropertyId,
  );

  const GA4_DAILY_LOOKBACK_DAYS = 30;
  const GA4_INSIGHTS_DAILY_LOOKBACK_DAYS = 60;
  const dateRange = `${GA4_DAILY_LOOKBACK_DAYS}days`;

  // Always scope GA4 metrics to a single selected property (default: primary).
  useEffect(() => {
    const props = Array.isArray(availableGA4Properties) ? availableGA4Properties : [];
    if (props.length === 0) return;
    const exists = selectedGA4PropertyId && props.some((p) => String(p?.propertyId) === String(selectedGA4PropertyId));
    if (exists) return;
    const primary = props.find((p) => p?.isPrimary) || props[0];
    if (primary?.propertyId) setSelectedGA4PropertyId(String(primary.propertyId));
  }, [availableGA4Properties, selectedGA4PropertyId]);

  // Fetch platform KPIs
  const { data: platformKPIData, isLoading: kpisLoading, isError: kpisError } = useQuery({
    queryKey: [`/api/platforms/google_analytics/kpis`, campaignId],
    enabled: !!campaignId,
    queryFn: async () => {
      const response = await fetch(`/api/platforms/google_analytics/kpis?campaignId=${encodeURIComponent(String(campaignId))}`);
      if (!response.ok) throw new Error("Failed to fetch KPIs");
      const data = await response.json();
      if (!isValidGA4TargetList(data, String(campaignId), "kpi")) throw new Error("Invalid KPI list response");
      return data;
    },
  });
  const platformKPIs = Array.isArray(platformKPIData) ? platformKPIData : [];

  // Fetch campaign-scoped benchmarks only (new campaigns should start empty).
  const { data: benchmarkData, isLoading: benchmarksLoading, isError: benchmarksError } = useQuery<Benchmark[]>({
    queryKey: [`/api/platforms/google_analytics/benchmarks`, String(campaignId || "")],
    enabled: !!campaignId,
    queryFn: async () => {
      const response = await fetch(`/api/platforms/google_analytics/benchmarks?campaignId=${encodeURIComponent(String(campaignId || ""))}`);
      if (!response.ok) throw new Error("Failed to fetch benchmarks");
      const data = await response.json();
      if (!isValidGA4TargetList(data, String(campaignId), "benchmark")) throw new Error("Invalid Benchmark list response");
      return data;
    },
  });
  const benchmarks = Array.isArray(benchmarkData) ? benchmarkData : [];
  useLayoutEffect(() => {
    if (!highlightedItemId || !["kpis", "benchmarks"].includes(activeTab)) return;
    const prefix = activeTab === "kpis" ? "ga4-kpi-" : "ga4-benchmark-";
    const el = document.getElementById(`${prefix}${highlightedItemId}`);
    if (!el) return;
    const frame = window.requestAnimationFrame(() => {
      const top = Math.max(0, el.getBoundingClientRect().top + window.scrollY - 96);
      window.scrollTo({ top, behavior: "smooth" });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [activeTab, highlightedItemId, platformKPIs, benchmarks]);
  const defaultCustomReportSections = useMemo(
    () => ({ overview: false, kpis: false, benchmarks: false, ads: false, insights: false }),
    []
  );
  const defaultCustomReportSubsections = useMemo(
    () => ({
      overview: { summary: false, revenue: false, spend: false, performance: false, campaignBreakdown: false, landingPages: false, conversionEvents: false },
      kpis: { items: false },
      benchmarks: { items: false },
      ads: { topCampaigns: false, allCampaigns: false, bestWorst: false, revenueBreakdown: false },
      insights: { summaryCards: false, trends: false, dataSummary: false, actions: false },
    }),
    []
  );
  const allCustomKpiIds = useMemo(() => (Array.isArray(platformKPIs) ? platformKPIs : []).map((k: any) => String(k.id)), [platformKPIs]);
  const allCustomBenchmarkIds = useMemo(() => (Array.isArray(benchmarks) ? benchmarks : []).map((b: any) => String(b.id)), [benchmarks]);
  const normalizeCustomReportConfig = (cfg: any = {}) => ({
    ...cfg,
    sections: { ...defaultCustomReportSections, ...(cfg?.sections || {}) },
    subsections: {
      overview: { ...defaultCustomReportSubsections.overview, ...(cfg?.subsections?.overview || {}) },
      kpis: { ...defaultCustomReportSubsections.kpis, ...(cfg?.subsections?.kpis || {}) },
      benchmarks: { ...defaultCustomReportSubsections.benchmarks, ...(cfg?.subsections?.benchmarks || {}) },
      ads: {
        ...defaultCustomReportSubsections.ads,
        ...(cfg?.subsections?.ads || {}),
        topCampaigns: cfg?.subsections?.ads?.topCampaigns === true || cfg?.subsections?.ads?.summary === true,
      },
      insights: { ...defaultCustomReportSubsections.insights, ...(cfg?.subsections?.insights || {}) },
    },
    selectedKpiIds: Array.isArray(cfg?.selectedKpiIds) ? cfg.selectedKpiIds.map(String) : [],
    selectedBenchmarkIds: Array.isArray(cfg?.selectedBenchmarkIds) ? cfg.selectedBenchmarkIds.map(String) : [],
  });

  // Fetch industries list (used for Benchmarks -> Industry type)
  const { data: industryData } = useQuery<{ industries: Array<{ value: string; label: string }> }>({
    queryKey: ["/api/industry-benchmarks"],
    enabled: !insightsValidationReadOnly,
    // Keep fresh so newly-added industries appear without requiring a hard refresh.
    staleTime: 0,
    queryFn: async () => {
      // Cache-proof for hosted deployments (CDNs/proxies can aggressively cache GET responses).
      const resp = await fetch(`/api/industry-benchmarks?ts=${Date.now()}`, { cache: "no-store" as any });
      if (!resp.ok) return { industries: [] };
      return resp.json().catch(() => ({ industries: [] }));
    },
  });

  const industries = industryData?.industries || [];

  // Stored-series analytics (used to make Insights richer: streaks/trends/volatility)
  const kpiAnalyticsQueries = useQueries({
    queries: (Array.isArray(platformKPIs) ? platformKPIs : []).map((k: any) => ({
      queryKey: ["/api/kpis", String(k?.id || ""), "analytics", "30d", selectedGA4PropertyId],
      enabled: (activeTab === "insights" || activeTab === "reports") && !!k?.id && !!selectedGA4PropertyId,
      staleTime: 0,
      queryFn: async () => {
        const id = String(k?.id || "");
        const resp = await fetch(`/api/kpis/${encodeURIComponent(id)}/analytics?timeframe=30d&ga4Scope=1&propertyId=${encodeURIComponent(selectedGA4PropertyId)}`);
        const json = await resp.json().catch(() => null);
        if (!resp.ok) throw new Error(json?.message || json?.error || "Failed to fetch KPI analytics history");
        return json;
      },
    })),
  });

  const benchmarkAnalyticsQueries = useQueries({
    queries: (Array.isArray(benchmarks) ? benchmarks : []).map((b: any) => ({
      queryKey: ["/api/benchmarks", String(b?.id || ""), "analytics", selectedGA4PropertyId],
      enabled: (activeTab === "insights" || activeTab === "reports") && !!b?.id && !!selectedGA4PropertyId,
      staleTime: 0,
      queryFn: async () => {
        const id = String(b?.id || "");
        const resp = await fetch(`/api/benchmarks/${encodeURIComponent(id)}/analytics?ga4Scope=1&propertyId=${encodeURIComponent(selectedGA4PropertyId)}`);
        const json = await resp.json().catch(() => null);
        if (!resp.ok) throw new Error(json?.message || json?.error || "Failed to fetch Benchmark analytics history");
        return json;
      },
    })),
  });

  const kpiAnalyticsById = useMemo(() => {
    const map = new Map<string, any>();
    (kpiAnalyticsQueries || []).forEach((q: any, idx: number) => {
      const k = (Array.isArray(platformKPIs) ? platformKPIs : [])[idx];
      const id = String((k as any)?.id || "");
      if (!id) return;
      if (q?.data && !q.isError) map.set(id, q.data);
    });
    return map;
  }, [kpiAnalyticsQueries, platformKPIs]);

  const benchmarkAnalyticsById = useMemo(() => {
    const map = new Map<string, any>();
    (benchmarkAnalyticsQueries || []).forEach((q: any, idx: number) => {
      const b = (Array.isArray(benchmarks) ? benchmarks : [])[idx];
      const id = String((b as any)?.id || "");
      if (!id) return;
      if (q?.data && !q.isError) map.set(id, q.data);
    });
    return map;
  }, [benchmarkAnalyticsQueries, benchmarks]);
  const kpiAnalyticsFailed = kpiAnalyticsQueries.some((query: any) => query?.isError);
  const benchmarkAnalyticsFailed = benchmarkAnalyticsQueries.some((query: any) => query?.isError);

  const ga4PublicationScope = JSON.stringify([campaignId, selectedGA4PropertyId]);
  const [spendImportFollowUp, setSpendImportFollowUp] = useState({ scope: "", until: 0 });
  const ga4PublicationReceipt = useRef({ scope: "", token: "", pending: false });
  const [ga4PublicationSync, setGA4PublicationSync] = useState({ scope: "", pending: false, failed: false });
  const { data: ga4PublicationStatus, dataUpdatedAt: ga4PublicationCheckedAt, isError: ga4PublicationStatusError, isFetchedAfterMount: ga4PublicationStatusChecked, refetch: refetchGA4PublicationStatus } = useQuery<any>({
    queryKey: ["/api/campaigns", campaignId, "ga4-publication-status", selectedGA4PropertyId],
    enabled: !!campaignId && ga4ConnectionUsable && /^\d+$/.test(selectedGA4PropertyId),
    staleTime: 0,
    refetchInterval: query => {
      if (query.state.status === "error" || ga4PublicationSync.scope === ga4PublicationScope && ga4PublicationSync.failed) return 60_000;
      const nextCheckAt = Date.parse(query.state.data?.nextCheckAt || "");
      const delay = Number.isFinite(nextCheckAt) ? (nextCheckAt > Date.now() ? nextCheckAt - Date.now() : 60_000) : false;
      // Follow a just-saved Revenue or Spend import briefly; values still wait for verified publication.
      return delay && spendImportFollowUp.scope === ga4PublicationScope && spendImportFollowUp.until > Date.now()
        && ["running", "delayed"].includes(query.state.data?.refreshStatus) ? Math.min(delay, 5_000) : delay;
    },
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: true, refetchOnReconnect: true,
    queryFn: async ({ signal }) => {
      const response = await fetch(`/api/campaigns/${campaignId}/ga4-daily?statusOnly=1&propertyId=${encodeURIComponent(selectedGA4PropertyId)}`, { signal, cache: "no-store" });
      const data = await response.json();
      if (!response.ok || data?.success !== true || data.campaignId !== campaignId || data.propertyId !== selectedGA4PropertyId) {
        throw new Error("Could not check the latest completed GA4 refresh");
      }
      return data;
    },
  });
  const isGA4PublicationQuery = ({ queryKey: key }: { queryKey: readonly unknown[] }) => {
    if (key[0] === "/api/campaigns" && key[1] === campaignId) {
      if (key[2] === "financial-daily-snapshot") return true;
      return ["ga4-daily", "ga4-insights-daily", "ga4-breakdown", "ga4-ad-comparison-breakdown", "ga4-landing-pages", "ga4-conversion-events", "ga4-geographic"].includes(String(key[2]))
        && key[4] === selectedGA4PropertyId;
    }
    if (["/api/platforms/google_analytics/kpis", "/api/platforms/google_analytics/benchmarks", "/api/platforms/google_analytics/reports"].includes(String(key[0]))) return key[1] === campaignId;
    if (key[0] === "/api/kpis") return key[2] === "analytics" && key[4] === selectedGA4PropertyId && platformKPIs.some((k: any) => k.id === key[1]);
    if (key[0] === "/api/benchmarks") return key[2] === "analytics" && key[3] === selectedGA4PropertyId && benchmarks.some((b: any) => b.id === key[1]);
    if (key[0] === `/api/campaigns/${campaignId}/ga4-to-date`) return key[1] === selectedGA4PropertyId;
    if (["/api/hubspot", "/api/salesforce"].includes(String(key[0]))) return key[1] === campaignId && key[2] === "pipeline-proxy";
    return ["revenue-to-date", "revenue-sources", "revenue-breakdown", "revenue-daily",
      "spend-to-date?platformContext=ga4", "spend-sources?platformContext=ga4", "spend-breakdown?platformContext=ga4", "spend-daily?platformContext=ga4"]
      .some(path => key[0] === `/api/campaigns/${campaignId}/${path}`);
  };
  const isGA4InsightsContextQuery = ({ queryKey: key }: { queryKey: readonly unknown[] }) =>
    key[0] === "/api/campaigns" && key[1] === campaignId && key[4] === selectedGA4PropertyId &&
    (key[2] === "ga4-insights-daily" || key[2] === "ga4-breakdown" && key[5] === true);
  const isGA4IndependentPublicationQuery = (query: { queryKey: readonly unknown[] }) => {
    const key = query.queryKey;
    return isGA4InsightsContextQuery(query)
      || key[0] === "/api/campaigns" && key[1] === campaignId && key[4] === selectedGA4PropertyId && ["ga4-landing-pages", "ga4-conversion-events", "ga4-geographic"].includes(String(key[2]))
      || ["/api/hubspot", "/api/salesforce"].includes(String(key[0])) && key[1] === campaignId && key[2] === "pipeline-proxy"
      || key[0] === "/api/platforms/google_analytics/reports" && key[1] === campaignId;
  };
  const ga4InsightsContextFetching = useIsFetching({ predicate: isGA4InsightsContextQuery });
  const ga4PublicationFetching = useIsFetching({ predicate: query => query.queryKey[0] === "/api/campaigns" && isGA4PublicationQuery(query) && !isGA4IndependentPublicationQuery(query) });
  useEffect(() => {
    const token = ga4PublicationStatus?.publicationToken;
    if (!token || ga4PublicationStatusError || ga4PublicationStatus?.campaignId !== campaignId
      || ga4PublicationStatus?.propertyId !== selectedGA4PropertyId) return;
    const previous = ga4PublicationReceipt.current;
    if (previous.scope === ga4PublicationScope && (previous.pending || previous.token === token)) {
      // Retry failed section reads without holding the financial publication open.
      void queryClient.invalidateQueries({ predicate: query => isGA4IndependentPublicationQuery(query) && query.state.status === "error" }, { cancelRefetch: false });
      return;
    }
    const receipt = { scope: ga4PublicationScope, token, pending: true };
    ga4PublicationReceipt.current = receipt;
    setGA4PublicationSync({ scope: ga4PublicationScope, pending: true, failed: false });
    // Section-only inputs and report definitions must not block unrelated report types.
    void queryClient.invalidateQueries({ predicate: isGA4IndependentPublicationQuery });
    // Inactive tabs are marked stale; only mounted, enabled queries are fetched.
    const refreshPublishedQueries = async () => {
      let cancelRefetch = true;
      while (ga4PublicationReceipt.current === receipt) {
        try {
          await queryClient.invalidateQueries({ predicate: query => isGA4PublicationQuery(query) && !isGA4IndependentPublicationQuery(query) }, { throwOnError: true, cancelRefetch });
          return;
        } catch (error) {
          if (!isCancelledError(error)) throw error;
          // A source refresh replaced this read. Await its replacement without cancelling it again.
          cancelRefetch = false;
        }
      }
    };
    void refreshPublishedQueries().then(async () => {
      if (ga4PublicationReceipt.current !== receipt) return;
      // Let a newer status receipt start its own reads; a normal publication
      // handoff is pending verification, not a failed request.
      receipt.pending = false;
      const checked = await refetchGA4PublicationStatus();
      if (ga4PublicationReceipt.current !== receipt) return;
      if (checked.isError) throw new Error("Could not verify the GA4 publication after refreshing");
      if (checked.data?.publicationToken !== token) {
        receipt.token = "";
        return;
      }
      setGA4PublicationSync({ scope: receipt.scope, pending: false, failed: false });
    }).catch(() => {
      if (ga4PublicationReceipt.current !== receipt) return;
      receipt.pending = false;
      receipt.token = ""; // Retry on the next status check, retaining cached values.
      setGA4PublicationSync({ scope: receipt.scope, pending: false, failed: true });
    });
  }, [campaignId, selectedGA4PropertyId, ga4PublicationCheckedAt, ga4PublicationStatusError, queryClient]);
  // Cached receipts do not describe the outcome of this page entry's verification.
  const ga4PublicationInitialCheckPending = ga4ConnectionUsable && !!selectedGA4PropertyId
    && (!ga4PublicationStatusChecked || !ga4PublicationStatusError && !!ga4PublicationStatus?.publicationToken && ga4PublicationSync.scope !== ga4PublicationScope);
  const ga4PublicationDisplayPending = ga4PublicationInitialCheckPending || ga4PublicationSync.scope === ga4PublicationScope
    && (ga4PublicationSync.pending || ga4PublicationFetching > 0);
  const ga4PublicationDisplayFailed = ga4PublicationStatusError
    || ga4PublicationSync.scope === ga4PublicationScope && ga4PublicationSync.failed;
  const ga4FailedPublicationQuery = ga4PublicationDisplayFailed ? queryClient.getQueryCache().findAll({ type: "active",
    predicate: query => isGA4PublicationQuery(query) && !isGA4IndependentPublicationQuery(query) && query.state.status === "error",
  })[0]?.queryKey : undefined;
  const ga4FailedPublicationSection = ga4PublicationStatusError ? "refresh status" : ga4FailedPublicationQuery
    ? String(ga4FailedPublicationQuery[0] === "/api/campaigns" ? ga4FailedPublicationQuery[2] : ga4FailedPublicationQuery[0])
      .split("/").pop()!.split("?")[0].replace(/^ga4-/, "").replace(/-/g, " ")
    : "refresh verification";
  const retryGA4Targets = async (resource: "kpis" | "benchmarks") => {
    await queryClient.invalidateQueries({ queryKey: [`/api/platforms/google_analytics/${resource}`, campaignId] });
    // Retry saved verification too, without waiting for the automatic status poll.
    await refetchGA4PublicationStatus();
  };
  const ga4PublicationRefreshStale = ["running", "failed", "delayed"].includes(ga4PublicationStatus?.refreshStatus);

  const deriveBenchmarkCategoryFromMetric = (metric: string): string => {
    const m = String(metric || "").toLowerCase();
    if (m === "revenue") return "revenue";
    if (m === "conversions" || m === "conversionrate") return "conversion";
    if (m === "roas" || m === "roi" || m === "cpa") return "financial";
    if (m === "users" || m === "sessions" || m === "pageviews") return "traffic";
    if (m === "engagementrate") return "engagement";
    return "performance";
  };

  const getLiveBenchmarkCurrentValue = (metric: string, name?: string, currentValue?: unknown): number =>
    Number(getLiveKpiValue({ metric, name, currentValue })) || 0;

  const { data: ga4DailyResp, isLoading: ga4Loading, error: ga4Error, isPlaceholderData: ga4DailyPlaceholder } = useQuery<any>({
    queryKey: ["/api/campaigns", campaignId, "ga4-daily", GA4_DAILY_LOOKBACK_DAYS, selectedGA4PropertyId, campaignCurrency],
    enabled: !!campaignId && !!ga4Connection?.connected && !!selectedGA4PropertyId,
    placeholderData: (previousData: any, previousQuery: any) => previousQuery?.queryKey?.[1] === campaignId
      && previousQuery.queryKey[4] === selectedGA4PropertyId && previousQuery.queryKey[5] === campaignCurrency ? previousData : undefined,
    staleTime: 0,
    refetchOnWindowFocus: !ga4PublicationStatus || ga4PublicationStatusError,
    refetchOnReconnect: !ga4PublicationStatus || ga4PublicationStatusError,
    refetchInterval: false,
    refetchIntervalInBackground: false,
    queryFn: async () => {
      const response = await fetch(
        `/api/campaigns/${campaignId}/ga4-daily?days=${encodeURIComponent(String(GA4_DAILY_LOOKBACK_DAYS))}&propertyId=${encodeURIComponent(
          String(selectedGA4PropertyId)
        )}&readOnly=1`
      );
      const data = await response.json().catch(() => null);
      if (!response.ok && data?.requiresReauthorization) {
        throw new Error(data?.message || "Google Analytics needs to be reconnected.");
      }
      if (!response.ok || !data || data?.success === false) {
        throw new Error(data?.message || data?.error || "Failed to fetch GA4 daily metrics");
      }
      return data;
    },
  });

  const {
    data: ga4InsightsDailyResp,
    isLoading: ga4InsightsDailyLoading,
    error: ga4InsightsDailyError,
  } = useQuery<any>({
    queryKey: ["/api/campaigns", campaignId, "ga4-insights-daily", GA4_INSIGHTS_DAILY_LOOKBACK_DAYS, selectedGA4PropertyId, campaignCurrency, "full-trends-history"],
    enabled: (activeTab === "insights" || activeTab === "reports") && !!campaignId && !!ga4Connection?.connected && !!selectedGA4PropertyId,
    staleTime: 0,
    refetchOnWindowFocus: !ga4PublicationStatus || ga4PublicationStatusError,
    refetchOnReconnect: !ga4PublicationStatus || ga4PublicationStatusError,
    refetchInterval: query => query.state.status === "error" ? 60_000 : false,
    refetchIntervalInBackground: false,
    queryFn: async () => {
      const response = await fetch(
        `/api/campaigns/${campaignId}/ga4-daily?days=${GA4_INSIGHTS_DAILY_LOOKBACK_DAYS}&propertyId=${encodeURIComponent(String(selectedGA4PropertyId))}&readOnly=1&includeMonthly=1&includeTrendsHistory=1`
      );
      const data = await response.json().catch(() => null);
      if (!response.ok || !data || data?.success === false) {
        throw new Error(data?.message || data?.error || "Failed to fetch GA4 Insights daily history");
      }
      if (String(data?.propertyId || "") !== String(selectedGA4PropertyId)) {
        throw new Error("GA4 Insights daily history returned for a different property");
      }
      return data;
    },
  });

  const ga4DailyDataThroughDate = String((ga4DailyResp as any)?.dataThroughDate || (ga4DailyResp as any)?.endDate || "").trim();

  const ga4DailyRows = useMemo<any[]>(() => {
    const rows = Array.isArray(ga4DailyResp?.data) ? ga4DailyResp.data : Array.isArray(ga4DailyResp) ? ga4DailyResp : [];
    return rows
      .map((r: any) => ({
        date: String(r?.date || "").trim(),
        users: Number(r?.users || 0) || 0,
        sessions: Number(r?.sessions || 0) || 0,
        pageviews: Number(r?.pageviews || 0) || 0,
        conversions: Number(r?.conversions || 0) || 0,
        revenue: Number(r?.revenue || 0) || 0,
        engagementRate: Number(r?.engagementRate || 0) || 0,
        engagedSessions: Number(r?.engagedSessions || 0) || 0,
        eventCount: Number(r?.eventCount || 0) || 0,
        eventsPerSession: Number(r?.eventsPerSession || 0) || 0,
        bounceRate: Number(r?.bounceRate || 0) || 0,
        avgSessionDuration: Number(r?.avgSessionDuration || 0) || 0,
        _raw: r,
      }))
      .filter((r: any) => {
        const d = String(r.date || "");
        return /^\d{4}-\d{2}-\d{2}$/.test(d) && (!ga4DailyDataThroughDate || d <= ga4DailyDataThroughDate);
      })
      .sort((a: any, b: any) => String(a.date).localeCompare(String(b.date)));
  }, [ga4DailyResp, ga4DailyDataThroughDate]);

  const ga4ReportDate = useMemo<string | null>(() => {
    // Prefer the most recent completed reporting day returned by the server.
    const cutoff = ga4DailyDataThroughDate;
    const rows = ga4DailyRows;
    if (rows.length === 0) return null;
    if (!cutoff) return String(rows[rows.length - 1]?.date || "") || null;
    for (let i = rows.length - 1; i >= 0; i--) {
      const d = String(rows[i]?.date || "");
      if (d && d <= cutoff) return d;
    }
    return null;
  }, [ga4DailyRows, ga4DailyDataThroughDate]);
  const ga4OverviewExpectedEndDate = String((ga4DailyResp as any)?.latestStoredDailyDate || ga4ReportDate || "").trim();
  const financialSnapshotThroughDate = ga4DailyDataThroughDate || ga4OverviewExpectedEndDate;

  const { data: financialDailySnapshotResp, isLoading: financialDailySnapshotLoading, isError: financialDailySnapshotError } = useQuery<any>({
    queryKey: ["/api/campaigns", campaignId, "financial-daily-snapshot", financialSnapshotThroughDate, campaignCurrency],
    enabled: !!campaignId && !!ga4OverviewExpectedEndDate,
    placeholderData: (previousData: any, previousQuery: any) => previousQuery?.queryKey?.[1] === campaignId
      && previousData?.snapshot?.campaignId === campaignId
      && previousData?.snapshot?.metrics?.financialDaily?.currency === campaignCurrency ? previousData : undefined,
    staleTime: 0,
    // Successful reads follow publication; failed saved-snapshot reads can recover independently.
    refetchOnWindowFocus: query => query.state.status === "error",
    refetchOnReconnect: query => query.state.status === "error",
    refetchInterval: query => query.state.status === "error" ? 60_000 : false,
    refetchIntervalInBackground: false,
    queryFn: async () => {
      const resp = await fetch(`/api/campaigns/${campaignId}/financial-daily-snapshot?throughDate=${encodeURIComponent(financialSnapshotThroughDate)}`);
      const json = await resp.json().catch(() => null);
      if (!resp.ok || !json || json?.success === false) throw new Error(json?.message || "Failed to fetch synchronized financial snapshot");
      return json;
    },
  });

  const ga4Metrics = useMemo<any>(() => {
    if (!ga4ReportDate) return null;
    const row = ga4DailyRows.find((r: any) => String(r?.date) === String(ga4ReportDate));
    if (!row) return null;
    return {
      date: ga4ReportDate,
      sessions: row.sessions,
      users: row.users,
      pageviews: row.pageviews,
      conversions: row.conversions,
      revenue: row.revenue,
      engagementRate: row.engagementRate,
      engagedSessions: row.engagedSessions,
      eventCount: row.eventCount,
      eventsPerSession: row.eventsPerSession,
      bounceRate: row.bounceRate,
      avgSessionDuration: row.avgSessionDuration,
      propertyId: ga4DailyResp?.propertyId,
      displayName: ga4DailyResp?.displayName,
      propertyName: ga4DailyResp?.propertyName,
      lastUpdated: ga4DailyResp?.lastUpdated,
      _isDaily: true,
    };
  }, [ga4DailyRows, ga4ReportDate, ga4DailyResp]);

  // Diagnostics (provenance + report shape checks)
  const { data: ga4Diagnostics } = useQuery<any>({
    queryKey: ["/api/campaigns", campaignId, "ga4-diagnostics", dateRange, selectedGA4PropertyId, campaignCurrency],
    enabled: !insightsValidationReadOnly && !!campaignId && !!ga4Connection?.connected && !!selectedGA4PropertyId,
    staleTime: 0,
    refetchOnWindowFocus: false,
    refetchOnReconnect: true,
    queryFn: async () => {
      const resp = await fetch(
        `/api/campaigns/${campaignId}/ga4-diagnostics?dateRange=${encodeURIComponent(dateRange)}&propertyId=${encodeURIComponent(
          String(selectedGA4PropertyId)
        )}`
      );
      const json = await resp.json().catch(() => null);
      if (!resp.ok || !json || json?.success === false) {
        throw new Error(json?.message || json?.error || "Failed to fetch GA4 diagnostics");
      }
      return json;
    },
  });

  // Insights uses an isolated 60-day query so two exact 30-day windows can be compared.
  const ga4InsightsDataThroughDate = String((ga4InsightsDailyResp as any)?.dataThroughDate || "").trim();
  const ga4InsightsTimeSeries: any[] = useMemo(
    () => normalizeGA4InsightsDailyRows((ga4InsightsDailyResp as any)?.data, ga4InsightsDataThroughDate),
    [ga4InsightsDailyResp, ga4InsightsDataThroughDate],
  );
  const ga4TimeSeries: any[] = ga4DailyRows;
  const timeSeriesLoading = ga4InsightsDailyLoading;
  const trendsReportingTimeZone = normalizeClientReportingTimeZone((ga4InsightsDailyResp as any)?.reportingTimeZone);
  const trendsReportingTimeZoneLabel = formatReportingTimeZoneLabel(trendsReportingTimeZone);
  const trendsCampaignStartDate = useMemo(() => getTrendsCampaignStartDate((campaign as any)?.createdAt, trendsReportingTimeZone), [(campaign as any)?.createdAt, trendsReportingTimeZone]);
  const trendsDataThroughDate = String((ga4InsightsDailyResp as any)?.historyDataThroughDate || ga4InsightsDataThroughDate || "").trim();
  const trendsDataThroughLabel = formatReportingDateLabel(trendsDataThroughDate);
  const trendsLastRefreshValue = Object.prototype.hasOwnProperty.call((ga4InsightsDailyResp as any) || {}, "lastCompletedRefreshAt")
    ? (ga4InsightsDailyResp as any)?.lastCompletedRefreshAt
    : (ga4InsightsDailyResp as any)?.lastUpdated;
  const trendsLastRefreshedLabel = formatReportingTimestampLabel(trendsLastRefreshValue, trendsReportingTimeZone);
  const trendsImportStartDate = String(ga4InsightsDailyResp?.overviewStartDate || trendsCampaignStartDate || "");
  const trendsDailyRows = useMemo(() => !/^\d{4}-\d{2}-\d{2}$/.test(trendsImportStartDate) || !/^\d{4}-\d{2}-\d{2}$/.test(trendsDataThroughDate) ? [] : normalizeGA4InsightsDailyRows(
    ga4InsightsDailyResp?.trendsData ?? ga4InsightsDailyResp?.data, trendsDataThroughDate,
  ).filter((row) => row.date >= trendsImportStartDate), [ga4InsightsDailyResp, trendsDataThroughDate, trendsImportStartDate]);
  const trendsMonthlyRows = trendsDailyRows;
  const trendsLatestImportedDate = String(trendsDailyRows.at(-1)?.date || "");
  const trendsLatestImportedDateLabel = trendsLatestImportedDate ? formatReportingDateLabel(trendsLatestImportedDate) : "Not available";
  const trendsRange = getGA4InsightsTrendsRange(trendsImportStartDate, trendsDataThroughDate, insightsTrendDate, insightsTrendMode);
  const trendsVisibleDate = (date: string) => date >= trendsRange.startDate && date <= trendsRange.endDate;
  const trendsRollups = useMemo(() => buildGA4InsightsRollups(trendsDailyRows, trendsRange.endDate), [trendsDailyRows, trendsRange.endDate]);
  const periodUsers = (rollup: { startDate: string | null; endDate: string | null; complete: boolean }) => getGA4InsightsPeriodUsers(ga4InsightsDailyResp?.usersComparisons, rollup);
  const monthlyUsers = (month: string) => getGA4InsightsMonthlyUsers(ga4InsightsDailyResp?.usersComparisons, trendsMonthlyRows, month, trendsImportStartDate, trendsRange.endDate);
  const monthlyComparisonReasons = (month: string): string[] => {
    const recorded = new Set(trendsMonthlyRows.filter(row => row.date <= trendsRange.endDate).map(row => row.date));
    const [year, number] = month.split("-").map(Number);
    const priorMonth = new Date(Date.UTC(year, number - 2, 1)).toISOString().slice(0, 7);
    return [month, priorMonth].flatMap(ym => {
      const [y, m] = ym.split("-").map(Number);
      const label = new Date(Date.UTC(y, m - 1, 1)).toLocaleString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
      const end = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
      for (let date = ym + "-01"; date && date <= end; date = addGA4InsightsDateDays(date, 1) || "") {
        if (!recorded.has(date)) return [`${label} is incomplete.`];
      }
      return insightsTrendMetric === "users" && monthlyUsers(ym) === null ? [`${label} GA4 Users total is unavailable.`] : [];
    }).slice(0, 1);
  };

  const {
    data: ga4Breakdown,
    isLoading: breakdownLoading,
    isError: breakdownError,
    isPlaceholderData: breakdownPlaceholder,
  } = useQuery({
    queryKey: ["/api/campaigns", campaignId, "ga4-breakdown", activeTab === "insights" ? dateRange : "import-to-date", selectedGA4PropertyId, activeTab === "insights", insightsValidationReadOnly, activeTab === "insights" ? "" : ga4OverviewExpectedEndDate, campaignCurrency],
    enabled: !!campaignId && !!ga4Connection?.connected && !!selectedGA4PropertyId && (activeTab === "insights" || !!ga4OverviewExpectedEndDate),
    placeholderData: (previousData: any, previousQuery: any) => {
      const previousKey = previousQuery?.queryKey;
      const currentWindow = activeTab === "insights" ? dateRange : "import-to-date";
      return previousKey?.[1] === campaignId && previousKey?.[3] === currentWindow && previousKey?.[4] === selectedGA4PropertyId && previousKey?.[7] === (activeTab === "insights" ? "" : ga4OverviewExpectedEndDate) && previousKey?.[8] === campaignCurrency
        ? previousData
        : undefined;
    },
    staleTime: 0,
    refetchOnWindowFocus: activeTab === "insights" || !ga4PublicationStatus || ga4PublicationStatusError,
    refetchOnReconnect: activeTab === "insights" || !ga4PublicationStatus || ga4PublicationStatusError,
    refetchInterval: false,
    refetchIntervalInBackground: false,
    queryFn: async () => {
      const resp = await fetch(
        `/api/campaigns/${campaignId}/ga4-breakdown?${activeTab === "insights" ? `dateRange=${encodeURIComponent(dateRange)}` : "window=import-to-date"}&propertyId=${encodeURIComponent(
          String(selectedGA4PropertyId)
        )}${activeTab === "insights" ? "&insightsChannelAttribution=1" : `&overviewCampaignBreakdown=1&snapshotEndDate=${encodeURIComponent(ga4OverviewExpectedEndDate)}`}${insightsValidationReadOnly ? "&readOnly=1" : ""}`
      );
      const json = await resp.json().catch(() => null);
      if (!resp.ok || !json || json?.success === false) {
        throw new Error(json?.message || json?.error || "Failed to fetch GA4 breakdown");
      }
      return json as any;
    },
  });

  // Reports need the same dated channel inputs as Insights, independently of cumulative Overview rows.
  const { data: reportInsightsBreakdown, isLoading: reportInsightsBreakdownLoading, isError: reportInsightsBreakdownError } = useQuery({
    queryKey: ["/api/campaigns", campaignId, "ga4-breakdown", "30daysAgo", selectedGA4PropertyId, true, true, "", campaignCurrency],
    enabled: activeTab === "reports" && !!campaignId && !!ga4Connection?.connected && !!selectedGA4PropertyId,
    staleTime: 0,
    queryFn: async () => {
      const resp = await fetch(`/api/campaigns/${campaignId}/ga4-breakdown?dateRange=30daysAgo&propertyId=${encodeURIComponent(String(selectedGA4PropertyId))}&insightsChannelAttribution=1&readOnly=1`);
      const json = await resp.json().catch(() => null);
      if (!resp.ok || !json || json?.success === false) throw new Error(json?.message || json?.error || "Failed to fetch GA4 breakdown");
      return json;
    },
  });

  const {
    data: adComparisonBreakdown,
    isLoading: adComparisonBreakdownLoading,
    isError: adComparisonBreakdownError,
    isPlaceholderData: adComparisonBreakdownPlaceholder,
  } = useQuery({
    queryKey: ["/api/campaigns", campaignId, "ga4-ad-comparison-breakdown", "import-to-date", selectedGA4PropertyId, campaignCurrency],
    enabled: (activeTab === "campaigns" || activeTab === "reports") && !!campaignId && !!ga4Connection?.connected && !!selectedGA4PropertyId,
    placeholderData: (previousData: any, previousQuery: any) => previousQuery?.queryKey?.[1] === campaignId
      && previousQuery.queryKey[4] === selectedGA4PropertyId && previousQuery.queryKey[5] === campaignCurrency ? previousData : undefined,
    staleTime: 0,
    refetchOnWindowFocus: !ga4PublicationStatus || ga4PublicationStatusError,
    refetchOnReconnect: !ga4PublicationStatus || ga4PublicationStatusError,
    refetchInterval: false,
    refetchIntervalInBackground: false,
    queryFn: async () => {
      const resp = await fetch(
        `/api/campaigns/${campaignId}/ga4-breakdown?window=import-to-date&propertyId=${encodeURIComponent(
          String(selectedGA4PropertyId)
        )}&adComparisonCampaignBreakdown=1`
      );
      const json = await resp.json().catch(() => null);
      if (!resp.ok || !json || json?.success === false) {
        throw new Error(json?.message || json?.error || "Failed to fetch GA4 Ad Comparison breakdown");
      }
      return json as any;
    },
  });

  const { data: ga4LandingPages, isLoading: landingPagesLoading, isFetching: landingPagesFetching, isError: landingPagesError } = useQuery<any>({
    queryKey: ["/api/campaigns", campaignId, "ga4-landing-pages", "import-to-date", selectedGA4PropertyId, ga4OverviewExpectedEndDate, campaignCurrency],
    enabled: !!campaignId && !!ga4Connection?.connected && !!selectedGA4PropertyId && !!ga4OverviewExpectedEndDate,
    placeholderData: (previousData: any, previousQuery: any) => {
      const previousKey = previousQuery?.queryKey;
      return previousKey?.[1] === campaignId && previousKey?.[3] === "import-to-date" && previousKey?.[4] === selectedGA4PropertyId && previousKey?.[5] === ga4OverviewExpectedEndDate && previousKey?.[6] === campaignCurrency
        ? previousData
        : undefined;
    },
    staleTime: 0,
    refetchOnWindowFocus: !ga4PublicationStatus || ga4PublicationStatusError,
    refetchOnReconnect: !ga4PublicationStatus || ga4PublicationStatusError,
    refetchInterval: false,
    refetchIntervalInBackground: false,
    queryFn: async () => {
      const params = new URLSearchParams({
        propertyId: String(selectedGA4PropertyId),
        window: 'import-to-date',
        limit: '50',
        snapshotEndDate: ga4OverviewExpectedEndDate,
      });
      if (insightsValidationReadOnly) params.set('readOnly', '1');
      const resp = await fetch(
        `/api/campaigns/${campaignId}/ga4-landing-pages?${params.toString()}`
      );
      const json = await resp.json().catch(() => null);
      if (!resp.ok || !json || json?.success === false) {
        throw new Error(json?.message || json?.error || "Failed to fetch GA4 landing pages");
      }
      return json;
    },
  });

  const { data: ga4ConversionEvents, isLoading: conversionEventsLoading, isFetching: conversionEventsFetching, isError: conversionEventsError } = useQuery<any>({
    queryKey: ["/api/campaigns", campaignId, "ga4-conversion-events", "import-to-date", selectedGA4PropertyId, ga4OverviewExpectedEndDate, campaignCurrency],
    enabled: !!campaignId && !!ga4Connection?.connected && !!selectedGA4PropertyId && !!ga4OverviewExpectedEndDate,
    placeholderData: (previousData: any, previousQuery: any) => {
      const previousKey = previousQuery?.queryKey;
      return previousKey?.[1] === campaignId && previousKey?.[3] === "import-to-date" && previousKey?.[4] === selectedGA4PropertyId && previousKey?.[5] === ga4OverviewExpectedEndDate && previousKey?.[6] === campaignCurrency
        ? previousData
        : undefined;
    },
    staleTime: 0,
    refetchOnWindowFocus: !ga4PublicationStatus || ga4PublicationStatusError,
    refetchOnReconnect: !ga4PublicationStatus || ga4PublicationStatusError,
    refetchInterval: false,
    refetchIntervalInBackground: false,
    queryFn: async () => {
      const params = new URLSearchParams({
        propertyId: String(selectedGA4PropertyId),
        window: 'import-to-date',
        limit: '50',
        snapshotEndDate: ga4OverviewExpectedEndDate,
      });
      if (insightsValidationReadOnly) params.set('readOnly', '1');
      const resp = await fetch(
        `/api/campaigns/${campaignId}/ga4-conversion-events?${params.toString()}`
      );
      const json = await resp.json().catch(() => null);
      if (!resp.ok || !json || json?.success === false) {
        throw new Error(json?.message || json?.error || "Failed to fetch GA4 conversion events");
      }
      return json;
    },
  });

  // Spend/Revenue to-date for executive financial metrics (lifetime).
  const { data: spendToDateResp, isLoading: spendToDateLoading, isError: spendToDateError } = useQuery<any>({
    queryKey: [`/api/campaigns/${campaignId}/spend-to-date?platformContext=ga4`],
    enabled: !!campaignId,
    staleTime: 0,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    refetchInterval: false,
    refetchIntervalInBackground: false,
    queryFn: async () => {
      const resp = await fetch(`/api/campaigns/${campaignId}/spend-to-date?platformContext=ga4`);
      const json = await resp.json().catch(() => null);
      if (!resp.ok || !json || json?.success === false) {
        throw new Error(json?.message || json?.error || "Failed to fetch campaign spend");
      }
      return json;
    },
  });

  // Financial reads follow the saved publication, including after midnight before the next refresh.
  const ga4FinancialEndDate = selectedGA4PropertyId === "yesop" ? "" : ga4OverviewExpectedEndDate;
  const { data: ga4ToDateResp, error: ga4ToDateError, isLoading: ga4ToDateLoading } = useQuery<any>({
    queryKey: [`/api/campaigns/${campaignId}/ga4-to-date`, selectedGA4PropertyId, "campaign-currency", insightsValidationReadOnly, campaignCurrency, ga4FinancialEndDate],
    enabled: !!campaignId && !!ga4Connection?.connected && !!selectedGA4PropertyId && (selectedGA4PropertyId === "yesop" || !!ga4FinancialEndDate),
    staleTime: 0,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    refetchInterval: false,
    refetchIntervalInBackground: false,
    queryFn: async () => {
      const resp = await fetch(
        `/api/campaigns/${campaignId}/ga4-to-date?propertyId=${encodeURIComponent(String(selectedGA4PropertyId))}&insightsScope=1${ga4FinancialEndDate ? `&endDate=${encodeURIComponent(ga4FinancialEndDate)}&readOnly=1` : insightsValidationReadOnly ? "&readOnly=1" : ""}`
      );
      const json = await resp.json().catch(() => null);
      if (!resp.ok || !json || json?.success === false) {
        // Maintain existing GA4 reconnect UX.
        if (json?.requiresReauthorization) throw new Error(json?.message || "Google Analytics needs to be reconnected.");
        throw new Error(json?.message || json?.error || "Failed to fetch GA4 to-date totals");
      }
      return json;
    },
  });

  // Sum all daily rows for a ground-truth total (avoids mismatch between ga4-to-date and ga4-daily endpoints).
  const dailySummedTotals = useMemo(() => {
    const rows = ga4DailyRows;
    let sessions = 0, users = 0, conversions = 0, revenue = 0, engagedSessions = 0, pageviews = 0;
    for (const r of rows) {
      sessions += r.sessions;
      users += r.users;
      conversions += r.conversions;
      revenue += r.revenue;
      engagedSessions += r.engagedSessions || 0;
      pageviews += r.pageviews || 0;
    }
    return {
      sessions, users, conversions, pageviews, engagedSessions,
      revenue: Number(revenue.toFixed(2)),
      engagementRate: sessions > 0 ? engagedSessions / sessions : 0,
      bounceRate: sessions > 0 ? 1 - (engagedSessions / sessions) : 0,
    };
  }, [ga4DailyRows]);

  const ga4BreakdownTotals = useMemo(() => {
    const totals = (ga4Breakdown as any)?.totals || {};
    const rows = Array.isArray((ga4Breakdown as any)?.rows) ? (ga4Breakdown as any).rows : [];
    const summed = rows.reduce(
      (acc: { sessions: number; users: number; conversions: number; revenue: number; engagedSessions: number }, row: any) => ({
        sessions: acc.sessions + (Number(row?.sessions || 0) || 0),
        users: acc.users + (Number(row?.users || 0) || 0),
        conversions: acc.conversions + (Number(row?.conversions || 0) || 0),
        revenue: acc.revenue + (Number(row?.revenue || 0) || 0),
        engagedSessions: acc.engagedSessions + (Number(row?.engagedSessions || 0) || 0),
      }),
      { sessions: 0, users: 0, conversions: 0, revenue: 0, engagedSessions: 0 }
    );
    const sessions = Number(totals?.sessions ?? totals?.sessionsRaw);
    const engagedSessions = Number(totals?.engagedSessions);
    const resolvedSessions = Number.isFinite(sessions) ? sessions : summed.sessions;
    const resolvedEngagedSessions = Number.isFinite(engagedSessions) ? engagedSessions : summed.engagedSessions;
    return {
      sessions: resolvedSessions,
      users: Number.isFinite(Number(totals?.users)) ? Number(totals.users) : summed.users,
      conversions: Number.isFinite(Number(totals?.conversions)) ? Number(totals.conversions) : summed.conversions,
      revenue: Number((Number.isFinite(Number(totals?.revenue)) ? Number(totals.revenue) : summed.revenue).toFixed(2)),
      engagedSessions: resolvedEngagedSessions,
      engagementRate: resolvedSessions > 0 ? resolvedEngagedSessions / resolvedSessions : 0,
    };
  }, [ga4Breakdown]);

  const ga4ToDateOverviewTotals = {
    sessions: Number((ga4ToDateResp as any)?.totals?.sessions || 0),
    conversions: Number((ga4ToDateResp as any)?.totals?.conversions || 0),
    revenue: Number((ga4ToDateResp as any)?.totals?.revenue || 0),
    users: Number((ga4ToDateResp as any)?.totals?.users || 0),
  };
  const hasBreakdownOverviewTotals = Boolean((ga4Breakdown as any)?.totals) ||
    (Array.isArray((ga4Breakdown as any)?.rows) && (ga4Breakdown as any).rows.length > 0);
  const hasBreakdownOverviewResponse = ga4Breakdown !== undefined;
  const hasDailyOverviewResponse = ga4DailyResp !== undefined;
  const overviewSummarySource = Object.prototype.hasOwnProperty.call((ga4DailyResp as any) || {}, 'overviewTotals')
    ? (ga4DailyResp as any).overviewTotals
    : null;
  const overviewTotalsSource = overviewSummarySource ?? (hasDailyOverviewResponse ? dailySummedTotals : null);
  const overviewSummaryAvailable = overviewSummarySource !== null;
  const overviewEngagementRate = (() => {
    const rate = Number(overviewTotalsSource?.engagementRate ?? 0);
    if (!Number.isFinite(rate)) return 0;
    return Math.max(0, rate > 1 ? rate / 100 : rate);
  })();

  // KPI and Benchmark current values use the same fixed import-to-date traffic
  // boundary as Summary; the initial historical window must never roll forward.
  const breakdownTotals = {
    date: ga4ReportDate,
    conversionRate: overviewTotalsSource?.conversionRate ?? null,
    sessions: Number(overviewTotalsSource?.sessions || 0),
    conversions: Number(overviewTotalsSource?.conversions || 0),
    revenue: Number(overviewTotalsSource?.revenue || 0),
    users: overviewSummarySource?.users ?? null,
    pageviews: Number(overviewTotalsSource?.pageviews || 0),
  };
  const overviewSummaryTotals = {
    conversionRate: overviewSummarySource?.conversionRate ?? null,
    sessions: Number(overviewSummarySource?.sessions || 0),
    conversions: Number(overviewSummarySource?.conversions || 0),
    revenue: Number(overviewSummarySource?.revenue || 0),
    users: overviewSummarySource?.users ?? null,
    pageviews: Number(overviewSummarySource?.pageviews || 0),
  };
  const overviewSummaryEngagementRate = (() => {
    const rate = Number(overviewSummarySource?.engagementRate ?? 0);
    if (!Number.isFinite(rate)) return 0;
    return Math.max(0, rate > 1 ? rate / 100 : rate);
  })();

  const getImportedRevenueRefetchInterval = (data?: any) => {
    const sources = data || queryClient.getQueryData<any>([`/api/campaigns/${campaignId}/revenue-sources`]);
    // Follow a saved import until publication; idle sources wait for the scheduled run.
    return sources?.sources?.some((source: any) => source.publicationStatus === "pending" && !source.pendingCompletedDay) ? 60_000 : false;
  };

  const { data: importedRevenueToDateResp, isLoading: importedRevenueLoading, isError: importedRevenueError } = useQuery<any>({
    queryKey: [`/api/campaigns/${campaignId}/revenue-to-date`],
    enabled: !!campaignId,
    staleTime: 0,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    refetchInterval: false,
    refetchIntervalInBackground: false,
    queryFn: async () => {
      const resp = await fetch(`/api/campaigns/${campaignId}/revenue-to-date`);
      const json = await resp.json().catch(() => null);
      if (!resp.ok || !json || json?.success === false) {
        throw new Error(json?.message || json?.error || "Failed to fetch campaign revenue");
      }
      return json;
    },
  });

  const { data: revenueSourcesResp, isLoading: revenueSourcesLoading, isError: revenueSourcesError } = useQuery<any>({
    queryKey: [`/api/campaigns/${campaignId}/revenue-sources`],
    enabled: !!campaignId,
    staleTime: 0,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    refetchInterval: (query) => getImportedRevenueRefetchInterval(query.state.data),
    refetchIntervalInBackground: false,
    queryFn: async () => {
      const resp = await fetch(`/api/campaigns/${campaignId}/revenue-sources`);
      const json = await resp.json().catch(() => null);
      if (!resp.ok || !json || json?.success === false) {
        throw new Error(json?.message || json?.error || "Failed to fetch revenue sources");
      }
      return json;
    },
  });

  const revenuePublicationToken = JSON.stringify((revenueSourcesResp?.sources || []).map((source: any) =>
    [source.id, source.publicationStatus, source.publicationHash]));
  useEffect(() => {
    if (!campaignId || !(revenueSourcesResp?.sources || []).some((source: any) => ["published", "pending"].includes(source.publicationStatus))) return;
    void queryClient.invalidateQueries({ queryKey: ["/api/campaigns", campaignId, "ga4-publication-status"] });
    void queryClient.invalidateQueries({ queryKey: ["/api/campaigns", campaignId, "financial-daily-snapshot"] });
    for (const kind of ["kpis", "benchmarks", "reports"]) {
      void queryClient.invalidateQueries({ queryKey: [`/api/platforms/google_analytics/${kind}`, campaignId] });
    }
  }, [campaignId, queryClient, revenuePublicationToken]);

  const configuredPipelineSourceTypes = useMemo(() => {
    const result = new Set<string>();
    const sources = Array.isArray(revenueSourcesResp?.sources) ? revenueSourcesResp.sources : [];
    for (const source of sources) {
      let cfg: any = {};
      try { cfg = typeof source?.mappingConfig === "string" ? JSON.parse(source.mappingConfig) : source?.mappingConfig || {}; } catch {}
      const sourceType = String(source?.sourceType || "").trim().toLowerCase();
      if (source?.isActive !== false && cfg?.pipelineEnabled === true && (cfg?.pipelineStageLabel || cfg?.pipelineStageName || cfg?.pipelineStageId)) {
        result.add(sourceType);
      }
    }
    return result;
  }, [revenueSourcesResp]);

  const { data: hubspotPipelineProxyData, isLoading: hubspotPipelineProxyLoading, isError: hubspotPipelineProxyError } = useQuery<any>({
    queryKey: ["/api/hubspot", campaignId, "pipeline-proxy"],
    enabled: !insightsValidationReadOnly && !!campaignId && configuredPipelineSourceTypes.has("hubspot"),
    staleTime: 0,
    retry: false,
    refetchInterval: false,
    refetchIntervalInBackground: false,
    queryFn: async () => {
      const resp = await fetch(`/api/hubspot/${encodeURIComponent(String(campaignId))}/pipeline-proxy?platformContext=ga4`);
      const json = await resp.json().catch(() => null);
      if (!resp.ok || !json || json?.success === false) {
        throw new Error(json?.message || json?.error || "Failed to fetch HubSpot Pipeline Proxy");
      }
      return json;
    },
  });

  const { data: salesforcePipelineProxyData, isLoading: salesforcePipelineProxyLoading, isError: salesforcePipelineProxyError } = useQuery<any>({
    queryKey: ["/api/salesforce", campaignId, "pipeline-proxy", "ga4"],
    enabled: !insightsValidationReadOnly && !!campaignId && configuredPipelineSourceTypes.has("salesforce"),
    staleTime: 0,
    retry: false,
    refetchInterval: false,
    refetchIntervalInBackground: false,
    queryFn: async () => {
      const resp = await fetch(`/api/salesforce/${encodeURIComponent(String(campaignId))}/pipeline-proxy?platformContext=ga4`);
      const json = await resp.json().catch(() => null);
      if (!resp.ok || !json || json?.success === false) {
        throw new Error(json?.message || json?.error || "Failed to fetch Salesforce Pipeline Proxy");
      }
      return json;
    },
  });

  useEffect(() => {
    if (!campaignId || (!salesforcePipelineProxyData?.lastUpdatedAt && !hubspotPipelineProxyData?.lastUpdatedAt)) return;
    void queryClient.refetchQueries({ queryKey: [`/api/campaigns/${campaignId}/revenue-to-date`], exact: false });
    void queryClient.refetchQueries({ queryKey: [`/api/campaigns/${campaignId}/revenue-sources`], exact: false });
    void queryClient.refetchQueries({ queryKey: [`/api/campaigns/${campaignId}/revenue-breakdown`], exact: false });
  }, [campaignId, hubspotPipelineProxyData?.lastUpdatedAt, queryClient, salesforcePipelineProxyData?.lastUpdatedAt]);

  // Note: In GA4 daily mode we do NOT auto-fallback to LinkedIn spend.
  // For accuracy, spend must come from explicit spend sources (CSV/Sheets/manual/connector) that materialize daily spend rows.

  // Resolve spend source labels for the Financial section (so we don't show a broken/undefined label).
  const { data: spendSourcesResp, isLoading: spendSourcesLoading, isError: spendSourcesError } = useQuery<any>({
    queryKey: [`/api/campaigns/${campaignId}/spend-sources?platformContext=ga4`],
    enabled: !!campaignId,
    staleTime: 0,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    refetchInterval: false,
    refetchIntervalInBackground: false,
    queryFn: async () => {
      const resp = await fetch(`/api/campaigns/${campaignId}/spend-sources?platformContext=ga4`);
      const json = await resp.json().catch(() => null);
      if (!resp.ok || !json || json?.success === false) {
        throw new Error(json?.message || json?.error || "Failed to fetch spend sources");
      }
      return json;
    },
  });

  // Breakdown queries for inline source-level display
  const { data: revenueBreakdownResp, isLoading: revenueBreakdownLoading, isError: revenueBreakdownError } = useQuery<any>({
    queryKey: [`/api/campaigns/${campaignId}/revenue-breakdown`],
    enabled: !!campaignId,
    staleTime: 0,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    refetchInterval: false,
    refetchIntervalInBackground: false,
    queryFn: async () => {
      const resp = await fetch(`/api/campaigns/${campaignId}/revenue-breakdown`);
      const json = await resp.json().catch(() => null);
      if (!resp.ok || !json || json?.success === false) {
        throw new Error(json?.message || json?.error || "Failed to fetch revenue breakdown");
      }
      return json;
    },
  });

  const { data: spendBreakdownResp, isLoading: spendBreakdownLoading, isError: spendBreakdownError } = useQuery<any>({
    queryKey: [`/api/campaigns/${campaignId}/spend-breakdown?platformContext=ga4`],
    enabled: !!campaignId,
    staleTime: 0,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    refetchInterval: false,
    refetchIntervalInBackground: false,
    queryFn: async () => {
      const resp = await fetch(`/api/campaigns/${campaignId}/spend-breakdown?platformContext=ga4`);
      const json = await resp.json().catch(() => null);
      if (!resp.ok || !json || json?.success === false) {
        throw new Error(json?.message || json?.error || "Failed to fetch spend breakdown");
      }
      return json;
    },
  });

  // Latest-day endpoints default to the server's previous complete UTC day.
  const { data: spendDailyResp, isError: spendDailyError } = useQuery<any>({
    queryKey: [`/api/campaigns/${campaignId}/spend-daily?platformContext=ga4`, "latest"],
    enabled: !insightsValidationReadOnly && !!campaignId,
    staleTime: 0,
    refetchOnWindowFocus: true,
    queryFn: async () => {
      const resp = await fetch(`/api/campaigns/${campaignId}/spend-daily?platformContext=ga4`);
      if (!resp.ok) throw new Error("Failed to fetch latest-day spend");
      return resp.json().catch(() => ({ success: false, totalSpend: 0 }));
    },
  });

  const { data: revenueDailyResp, isError: revenueDailyError } = useQuery<any>({
    queryKey: [`/api/campaigns/${campaignId}/revenue-daily`, "latest"],
    enabled: !insightsValidationReadOnly && !!campaignId,
    staleTime: 0,
    queryFn: async () => {
      const resp = await fetch(`/api/campaigns/${campaignId}/revenue-daily`, { credentials: "include" });
      if (!resp.ok) throw new Error("Failed to fetch latest-day revenue");
      return resp.json().catch(() => ({ success: false, totalRevenue: 0 }));
    },
  });
  // Daily revenue endpoint remains available; the MVP Overview renders only to-date revenue.

  const spendSourceLabels = useMemo(() => {
    const persistedSpend = Number(spendToDateResp?.spendToDate || 0);
    const sources = Array.isArray(spendSourcesResp?.sources) ? spendSourcesResp.sources : Array.isArray(spendSourcesResp) ? spendSourcesResp : [];
    return buildGA4InsightsSpendSourceLabels(persistedSpend, spendToDateResp?.sourceIds, sources);
  }, [spendToDateResp?.spendToDate, spendToDateResp?.sourceIds, spendSourcesResp]);

  const activeSpendSource = useMemo(() => {
    const sources = Array.isArray(spendSourcesResp?.sources) ? spendSourcesResp.sources : Array.isArray(spendSourcesResp) ? spendSourcesResp : [];
    // Backend returns only active sources; pick the most recent if multiple.
    return sources?.[0] || null;
  }, [spendSourcesResp]);

  // Friendly labels for spend source types
  const spendSourceTypeLabel = (type: string) => {
    const map: Record<string, string> = {
      google_sheets: "Google Sheets", csv: "CSV", manual: "Manual",
      linkedin_api: "LinkedIn Ads", meta_api: "Meta Ads", google_ads_api: "Google Ads",
      ad_platforms: "Ad Platform",
    };
    return map[type] || type;
  };

  const revenueSourceTypeLabel = (type: string) => {
    const map: Record<string, string> = {
      manual: "Manual", csv: "CSV", google_sheets: "Google Sheets",
      hubspot: "HubSpot", salesforce: "Salesforce", shopify: "Shopify",
      ga4: "GA4 Revenue", custom: "Custom",
    };
    return map[type] || type || "Revenue";
  };

  const revenueSourceDisplayLabel = (source: any) => {
    const rawLabel = String(source?.displayName || revenueSourceTypeLabel(source?.sourceType) || "").trim();
    if (String(source?.sourceType || "").trim().toLowerCase() === "ga4" || rawLabel === "GA4 Revenue") {
      return "Imported GA4 Revenue";
    }
    if (String(source?.sourceType || "").trim().toLowerCase() === "shopify") {
      return "Shopify";
    }
    return rawLabel || "Revenue";
  };

  const revenueSourceMappedCampaignLabel = (source: any, cfg: any) => {
    const sourceType = String(source?.sourceType || "").trim().toLowerCase();
    if (sourceType !== "shopify") return "";
    const mappings = Array.isArray(cfg?.campaignMappings) ? cfg.campaignMappings : [];
    const labels = mappings
      .map((mapping: any) => String(mapping?.linkedinCampaignName || mapping?.platformCampaignName || mapping?.campaignName || mapping?.linkedinCampaignUrn || "").trim())
      .filter(Boolean);
    return Array.from(new Set(labels)).join(", ");
  };

  // Keep completed-day contribution separate from the latest imported source value.
  const spendDisplaySources = useMemo(() => {
    const defs = Array.isArray(spendSourcesResp?.sources) ? spendSourcesResp.sources : Array.isArray(spendSourcesResp) ? spendSourcesResp : [];
    const defsMap = new Map<string, any>();
    for (const d of defs) if (d) defsMap.set(String(d.id), d);

    const breakdownSources = Array.isArray(spendBreakdownResp?.sources) ? spendBreakdownResp.sources : [];
    if (breakdownSources.length > 0) {
      const rows = breakdownSources.map((s: any) => {
        const definition = defsMap.get(String(s.sourceId));
        return {
          ...s,
          mappingConfig: definition?.mappingConfig || null,
          latestSpend: definition?.latestTotalSpend != null && Number.isFinite(Number(definition.latestTotalSpend)) ? Number(definition.latestTotalSpend) : Number(s.spend || 0),
          completedDaySpend: Number(s.spend || 0),
          pendingCompletedDay: definition?.pendingCompletedDay === true,
          completedDayEndDate: spendSourcesResp?.completedDayEndDate || spendBreakdownResp?.endDate || null,
        };
      });
      const shownIds = new Set(rows.map((s: any) => String(s.sourceId || "")));
      for (const d of defs.filter((source: any) => source?.isActive !== false)) {
        if (shownIds.has(String(d.id))) continue;
        rows.push({
          sourceId: String(d.id), displayName: String(d.displayName || d.sourceType || "Unknown"), sourceType: String(d.sourceType || "unknown"),
          spend: d.completedDaySpend != null && Number.isFinite(Number(d.completedDaySpend)) ? Number(d.completedDaySpend) : null,
          latestSpend: d.latestTotalSpend != null && Number.isFinite(Number(d.latestTotalSpend)) ? Number(d.latestTotalSpend) : null,
          mappingConfig: d.mappingConfig || null, pendingCompletedDay: d.pendingCompletedDay === true,
          completedDayEndDate: spendSourcesResp?.completedDayEndDate || spendBreakdownResp?.endDate || null,
        });
      }
      return rows;
    }
    // Fallback: use spend source definitions when no spend_records exist (e.g., no date column mapped)
    return defs.filter((s: any) => s && s.isActive !== false).map((s: any) => ({
      sourceId: String(s.id),
      displayName: String(s.displayName || s.sourceType || 'Unknown'),
      sourceType: String(s.sourceType || 'unknown'),
      spend: null, // amount unknown — will show total spend instead
      mappingConfig: s.mappingConfig || null,
      latestSpend: s.latestTotalSpend != null && Number.isFinite(Number(s.latestTotalSpend)) ? Number(s.latestTotalSpend) : null,
      completedDaySpend: s.completedDaySpend != null && Number.isFinite(Number(s.completedDaySpend)) ? Number(s.completedDaySpend) : 0,
      pendingCompletedDay: s.pendingCompletedDay === true,
      completedDayEndDate: spendSourcesResp?.completedDayEndDate || spendBreakdownResp?.endDate || null,
    }));
  }, [spendBreakdownResp, spendSourcesResp]);
  const activeRevenueSource = useMemo(() => {
    const sources = Array.isArray(revenueSourcesResp?.sources) ? revenueSourcesResp.sources : Array.isArray(revenueSourcesResp) ? revenueSourcesResp : [];
    return sources?.[0] || null;
  }, [revenueSourcesResp]);

  // Revenue display sources — merges breakdown (per-source amounts) with source definitions (fallback)
  const revenueDisplaySources = useMemo(() => {
    const defs = Array.isArray(revenueSourcesResp?.sources) ? revenueSourcesResp.sources : Array.isArray(revenueSourcesResp) ? revenueSourcesResp : [];
    const getPublicationStatus = (source: any) => {
      if (source?.publicationStatus !== "published") return source?.publicationStatus;
      const receipt = financialDailySnapshotResp?.snapshot?.metrics?.revenuePublication;
      return receipt?.reportingDate === financialDailySnapshotResp?.snapshot?.reportingDate
        && receipt?.reportingDate <= source.completedDayEndDate && receipt?.sources?.[source.id] === source.publicationHash
        ? "published" : "pending";
    };
    const getDefinitionRevenue = (source: any) => source?.materializedRevenueStatus === "available" && Number.isFinite(Number(source?.lastTotalRevenue))
      ? Number(source.lastTotalRevenue)
      : null;
    const getCompletedDayRevenue = (source: any) => source?.completedDayRevenue != null && Number.isFinite(Number(source.completedDayRevenue))
      ? Number(source.completedDayRevenue)
      : getDefinitionRevenue(source);
    const defsMap = new Map<string, any>();
    for (const d of defs) if (d) defsMap.set(String(d.id), d);
    const breakdownSources = Array.isArray((revenueBreakdownResp as any)?.sources) ? (revenueBreakdownResp as any).sources : [];
    if (breakdownSources.length > 0) {
      const rows = breakdownSources.filter((s: any) => revenueSourcesResp === undefined ||
        (defsMap.has(String(s.sourceId)) && defsMap.get(String(s.sourceId))?.isActive !== false)).map((s: any) => {
        const definition = defsMap.get(String(s.sourceId));
        return {
          ...s,
          mappingConfig: definition?.mappingConfig || null,
          materializedRevenueStatus: "available",
          boundedRevenueZero: definition?.boundedRevenueZero === true,
          latestRevenue: getDefinitionRevenue(definition),
          pendingCompletedDay: definition?.pendingCompletedDay === true,
          publicationStatus: getPublicationStatus(definition),
          completedDayEndDate: definition?.completedDayEndDate || revenueBreakdownResp?.endDate || null,
        };
      });
      const shownIds = new Set(rows.map((s: any) => String(s.sourceId || "")));
      for (const d of defs.filter((d: any) => d?.isActive !== false)) {
        if (!shownIds.has(String(d.id))) {
          rows.push({ sourceId: d.id, sourceType: d.sourceType, displayName: d.displayName, revenue: getCompletedDayRevenue(d), latestRevenue: getDefinitionRevenue(d), mappingConfig: d.mappingConfig, materializedRevenueStatus: d.materializedRevenueStatus, boundedRevenueZero: d.boundedRevenueZero === true, pendingCompletedDay: d.pendingCompletedDay === true, publicationStatus: getPublicationStatus(d), completedDayEndDate: d.completedDayEndDate || revenueBreakdownResp?.endDate || null });
        }
      }
      return rows;
    }
    return defs.filter((d: any) => d?.isActive !== false).map((d: any) => ({
      sourceId: d.id,
      sourceType: d.sourceType,
      displayName: d.displayName,
      revenue: getCompletedDayRevenue(d),
      latestRevenue: getDefinitionRevenue(d),
      mappingConfig: d.mappingConfig,
      materializedRevenueStatus: d.materializedRevenueStatus,
      boundedRevenueZero: d.boundedRevenueZero === true,
      pendingCompletedDay: d.pendingCompletedDay === true,
      publicationStatus: getPublicationStatus(d),
      completedDayEndDate: d.completedDayEndDate || revenueBreakdownResp?.endDate || null,
    }));
  }, [revenueSourcesResp, revenueBreakdownResp, financialDailySnapshotResp]);
  const persistedFinancialSourceCleanupAvailable =
    revenueDisplaySources.length > 0 || spendDisplaySources.length > 0;
  const pipelineProxyData = useMemo(() => {
    const snapshot = financialDailySnapshotResp?.snapshot;
    const publishedMode = ga4DailyResp?.reportingMode === "initial_import_to_latest_available_day"
      || snapshot?.metrics?.financialDaily?.currentValueWindow?.mode === "initial_import_to_latest_available_day";
    const publishedSources = snapshot?.campaignId === campaignId && snapshot?.metrics?.financialDaily?.currency === campaignCurrency
      && snapshot?.metrics?.financialDaily?.currentValueWindow?.mode === "initial_import_to_latest_available_day"
      ? snapshot?.metrics?.revenuePublication?.display?.sources : null;
    const sourceDefs = publishedMode && Array.isArray(publishedSources)
      ? publishedSources.map((source: any) => ({ ...source, id: source.sourceId, platformContext: "ga4" }))
      : Array.isArray(revenueSourcesResp?.sources) ? revenueSourcesResp.sources : Array.isArray(revenueSourcesResp) ? revenueSourcesResp : [];
    const scopedCampaignValues = Array.isArray(selectedGa4CampaignFilterList)
      ? selectedGa4CampaignFilterList.map((v: any) => String(v || "").trim()).filter(Boolean)
      : [];
    const normalizeValue = (value: any) => String(value || "").trim().toLowerCase().replace(/[^a-z0-9]+/g, "");
    const scopedCampaignSet = new Set(scopedCampaignValues.map(normalizeValue).filter(Boolean));
    const parseMappingConfig = (source: any) => typeof source?.mappingConfig === "string"
      ? (() => { try { return JSON.parse(source.mappingConfig); } catch { return {}; } })()
      : (source?.mappingConfig || {});
    const hasPipelineConfig = (source: any) => {
      const cfg = parseMappingConfig(source);
      return cfg?.pipelineEnabled === true && !!(cfg.pipelineStageLabel || cfg.pipelineStageName || cfg.pipelineStageId);
    };
    const getSourceScopeValues = (source: any) => {
      const cfg = parseMappingConfig(source);
      const selected = Array.isArray(cfg.selectedValues) ? cfg.selectedValues.map((v: any) => String(v || "").trim()).filter(Boolean) : [];
      const totals = Array.isArray(cfg.pipelineValueRevenueTotals) ? cfg.pipelineValueRevenueTotals : [];
      const totalValues = totals.map((item: any) => String(item?.campaignValue || "").trim()).filter(Boolean);
      const mappedGa4Values = String(source?.sourceType || "").trim().toLowerCase() === "hubspot" && Array.isArray(cfg.campaignMappings)
        ? cfg.campaignMappings.flatMap((item: any) => [item?.linkedinCampaignUrn, item?.linkedinCampaignName])
        : [];
      return Array.from(new Set([...selected, ...totalValues, ...mappedGa4Values]));
    };
    const sourceMatchesGa4Scope = (source: any) => {
      if (scopedCampaignSet.size === 0) return true;
      return getSourceScopeValues(source).some((value) => scopedCampaignSet.has(normalizeValue(value)));
    };
    const selectPipelineSource = (sources: any[]) => {
      const sorted = [...sources].sort((a: any, b: any) => new Date(b?.connectedAt || b?.createdAt || 0).getTime() - new Date(a?.connectedAt || a?.createdAt || 0).getTime());
      return sorted.find(sourceMatchesGa4Scope) || null;
    };
    const getPipelineSourceData = (sourceType: "salesforce" | "hubspot", endpointData: any, label: string, requestFailed: boolean) => {
      if (publishedMode) {
        const published = Array.isArray(publishedSources) ? publishedSources.filter((source: any) => source.sourceType === sourceType && source.mappingConfig?.pipelineEnabled === true) : [];
        const selected = selectPipelineSource(published.map((source: any) => ({ ...source, id: source.sourceId }))) || (published.length === 1 ? published[0] : null);
        endpointData = selected ? publishedGA4PipelineData(selected, campaignCurrency) : null;
        requestFailed = !endpointData?.success;
      }
      const eligible = [...sourceDefs, ...(!publishedMode && Array.isArray(revenueDisplaySources) ? revenueDisplaySources : [])].filter((s: any) =>
        s?.isActive !== false && String(s?.sourceType || "").toLowerCase() === sourceType && hasPipelineConfig(s));
      const endpointSource = eligible.find((source: any) => String(source?.id || "") === String(endpointData?.sourceId || "")
        && (sourceMatchesGa4Scope(source) || sourceDefs.filter((s: any) =>
          s?.isActive !== false && String(s?.sourceType || "").toLowerCase() === sourceType && hasPipelineConfig(s)).length === 1
          && String(source?.platformContext || "").toLowerCase() === "ga4" && parseMappingConfig(source)?.platformContext === "ga4"));
      const crmSource = endpointSource || selectPipelineSource(eligible);
      if (!crmSource) return null;
      const cfg = parseMappingConfig(crmSource);
      const items = Array.isArray(endpointData?.pipelineValueRevenueTotals) ? endpointData.pipelineValueRevenueTotals : [];
      const available = !requestFailed && !!endpointSource && endpointData?.success === true && endpointData?.pipelineEnabled === true
        && endpointData?.mode === "current_stage" && !endpointData?.warning && Number.isFinite(Date.parse(endpointData?.lastUpdatedAt))
        && typeof endpointData?.totalToDate === "number" && Number.isFinite(endpointData.totalToDate)
        && (endpointData.currency === campaignCurrency || (endpointData.totalToDate === 0 && !endpointData.currency))
        && Array.isArray(endpointData.pipelineValueRevenueTotals) && items.every((item: any) => typeof item?.revenue === "number" && Number.isFinite(item.revenue))
        && Math.abs(items.reduce((sum: number, item: any) => sum + item.revenue, 0) - endpointData.totalToDate) < 0.01;
      return {
        success: available, totalToDate: available ? endpointData.totalToDate : null,
        pipelineValueRevenueTotals: available ? items : [], selectedValues: [],
        providerLabel: label, pipelineStageLabel: endpointData?.pipelineStageLabel || cfg.pipelineStageLabel || cfg.pipelineStageName || cfg.pipelineStageId,
        sourceId: String(crmSource.id), sourceType, displayName: crmSource.displayName || label, mappingConfig: crmSource.mappingConfig,
        lastUpdatedAt: endpointData?.lastUpdatedAt || null, currency: endpointData?.currency || null,
        warning: available ? null : endpointData?.warning || "Pipeline Proxy is unavailable. Saved revenue is unchanged.",
      };
    };
    const entries = [
      getPipelineSourceData("salesforce", salesforcePipelineProxyData, "Salesforce", salesforcePipelineProxyError),
      getPipelineSourceData("hubspot", hubspotPipelineProxyData, "HubSpot", hubspotPipelineProxyError),
    ].filter((entry): entry is NonNullable<typeof entry> => entry !== null);
    if (entries.length === 0) return null;
    const missingConfiguredProvider = ["salesforce", "hubspot"].some(sourceType =>
      sourceDefs.some((source: any) => source?.isActive !== false && String(source?.sourceType || "").toLowerCase() === sourceType && hasPipelineConfig(source))
      && !entries.some(entry => entry.sourceType === sourceType));
    if (missingConfiguredProvider || entries.some(entry => !entry?.success)) return { success: false, totalToDate: null, providerEntries: entries };
    const totalsByCampaign = new Map<string, number>();
    for (const entry of entries) {
      for (const item of Array.isArray(entry.pipelineValueRevenueTotals) ? entry.pipelineValueRevenueTotals : []) {
        const campaignValue = String(item?.campaignValue || "").trim();
        if (!campaignValue) continue;
        totalsByCampaign.set(campaignValue, (totalsByCampaign.get(campaignValue) || 0) + Number(item?.revenue || 0));
      }
    }
    return {
      success: true,
      totalToDate: entries.reduce((sum: number, entry: any) => sum + Number(entry?.totalToDate || 0), 0),
      providerLabel: entries.map((entry: any) => entry.providerLabel).filter(Boolean).join(" + "),
      pipelineStageLabel: Array.from(new Set(entries.map((entry: any) => String(entry?.pipelineStageLabel || "").trim()).filter(Boolean))).join(" + "),
      pipelineValueRevenueTotals: Array.from(totalsByCampaign.entries()).map(([campaignValue, revenue]) => ({ campaignValue, revenue })),
      selectedValues: Array.from(new Set(entries.flatMap((entry: any) => Array.isArray(entry.selectedValues) ? entry.selectedValues : []))),
      providerEntries: entries.map((entry: any) => ({
        providerLabel: entry.providerLabel,
        pipelineStageLabel: entry.pipelineStageLabel,
        totalToDate: Number(entry.totalToDate || 0),
        sourceId: entry.sourceId || null,
        sourceType: entry.sourceType || null,
        displayName: entry.displayName || entry.providerLabel,
        mappingConfig: entry.mappingConfig || null,
        lastUpdatedAt: entry.lastUpdatedAt, currency: entry.currency, warning: entry.warning,
        campaignValues: Array.isArray(entry.pipelineValueRevenueTotals) && entry.pipelineValueRevenueTotals.length > 0
          ? entry.pipelineValueRevenueTotals.map((item: any) => String(item?.campaignValue || "").trim()).filter(Boolean)
          : Array.isArray(entry.selectedValues) ? entry.selectedValues.map((value: any) => String(value || "").trim()).filter(Boolean) : [],
      })),
    };
  }, [hubspotPipelineProxyData, hubspotPipelineProxyError, revenueDisplaySources, revenueSourcesResp, salesforcePipelineProxyData, salesforcePipelineProxyError, selectedGa4CampaignFilterList, campaignCurrency, campaignId, financialDailySnapshotResp, ga4DailyResp?.reportingMode]);
  // Availability flags for UI gating (KPI/Benchmark templates):
  // - Spend is "available" if a spend source exists (even if value is 0).
  // - Revenue is "available" if GA4 has a revenue metric configured OR an imported revenue source exists.
  const spendMetricAvailable = useMemo(() => {
    const ids = Array.isArray(spendToDateResp?.sourceIds) ? spendToDateResp.sourceIds : [];
    return !!activeSpendSource || ids.length > 0;
  }, [activeSpendSource, spendToDateResp?.sourceIds]);
  const ga4RevenueMetricName = String((ga4ToDateResp as any)?.revenueMetric || "").trim();
  const ga4NoCompletedWindow = (ga4ToDateResp as any)?.noCompletedWindow === true;
  const hasImportedRevenueSource = !!activeRevenueSource
    || (Array.isArray((importedRevenueToDateResp as any)?.sourceIds) && (importedRevenueToDateResp as any).sourceIds.length > 0);
  const requiresVerifiedNativeCurrency = hasImportedRevenueSource && !!selectedGA4PropertyId;
  const ga4NativeCurrencyVerified = String((ga4ToDateResp as any)?.currencyCode || "").trim().toUpperCase()
    === campaignCurrency.trim().toUpperCase();
  const ga4FinancialCandidates = requiresVerifiedNativeCurrency
    ? [ga4NativeCurrencyVerified ? (ga4ToDateResp as any)?.totals : null]
    : [(ga4ToDateResp as any)?.totals, !ga4DailyPlaceholder && ga4DailyRows.length > 0 ? dailySummedTotals : null, !breakdownPlaceholder && hasBreakdownOverviewTotals ? ga4BreakdownTotals : null];
  const ga4FinancialTotalsSource = selectGA4FinancialTotalsSource(ga4FinancialCandidates, ga4ToDateOverviewTotals);
  const ga4FinancialNativeAvailable = requiresVerifiedNativeCurrency
    ? ga4NativeCurrencyVerified && ga4ToDateResp !== undefined
    : ga4ToDateResp !== undefined || (!ga4DailyPlaceholder && ga4DailyRows.length > 0) || (!breakdownPlaceholder && hasBreakdownOverviewResponse);
  const ga4RevenueForFinancials = Number(ga4FinancialTotalsSource.revenue || 0);
  const ga4HasRevenueMetric = !!ga4RevenueMetricName || ga4RevenueForFinancials !== 0;

  const revenueMetricAvailable = useMemo(() => {
    // Revenue-dependent KPIs, Benchmarks, and Insights must follow the same GA4
    // financial source used by Total Revenue, not only the Summary-card source.
    return !!activeRevenueSource || ga4HasRevenueMetric;
  }, [activeRevenueSource, ga4HasRevenueMetric]);
  const ga4RevenueWindowState = resolveGA4InsightsRevenueWindowState({
    noCompletedWindow: ga4NoCompletedWindow,
    hasImportedRevenueSource: !!activeRevenueSource,
    revenueMetricAvailable,
  });

  const getMissingDependenciesForMetric = (metricKey: string) => {
    const { requiresSpend, requiresRevenue } = getGA4KpiMetricDependencies(metricKey);
    const missing: Array<"Spend" | "Revenue"> = [];
    if (requiresSpend && !overviewFinancialSpendAvailable) missing.push("Spend");
    if (requiresRevenue && !overviewFinancialRevenueAvailable) missing.push("Revenue");
    return { requiresSpend, requiresRevenue, missing };
  };

  const isBoundedRateMetric = (metricKey: any, name: any) => {
    const metric = resolveGA4KpiMetricIdentity(metricKey, name);
    return metric === "conversion_rate" || metric === "engagement_rate";
  };

  const getInvalidComparisonConfigReason = (input: {
    rawValue: any;
    metricKey: any;
    name: any;
    label: "target" | "benchmark";
  }) => {
    const raw = stripNumberFormatting(String(input.rawValue ?? ""));
    const value = Number(raw);
    const label = input.label === "target" ? "Target" : "Benchmark";
    if (!raw || !Number.isFinite(value)) return `${label} value must be a valid number.`;
    if (value <= 0) return `${label} value must be greater than 0.`;
    if (isBoundedRateMetric(input.metricKey, input.name) && value > 100) {
      return `${label} value cannot exceed 100% for percentage rate metrics.`;
    }
    return "";
  };

  const getInvalidKpiConfigReason = (kpi: any) =>
    getInvalidComparisonConfigReason({
      rawValue: kpi?.targetValue,
      metricKey: kpi?.metric,
      name: kpi?.name,
      label: "target",
    });

  const getInvalidBenchmarkConfigReason = (benchmark: any) =>
    getInvalidComparisonConfigReason({
      rawValue: benchmark?.benchmarkValue,
      metricKey: benchmark?.metric,
      name: benchmark?.name,
      label: "benchmark",
    });
  // Prefer the scoped breakdown response. The scoped spend-to-date endpoint is a
  // source-backed fallback only; it never reads the denormalized campaign.spend cache.
  const hasSpendSources = spendDisplaySources.length > 0;
  const totalSpendForFinancials = hasSpendSources ? Number(spendBreakdownResp?.totalSpend ?? spendToDateResp?.spendToDate ?? 0) : 0;
  const usingAutoLinkedInSpend = false;

  const importedRevenueForFinancials = Number((importedRevenueToDateResp as any)?.totalRevenue || 0);
  const revenueSourceDefinitionsKnownEmpty =
    revenueSourcesResp !== undefined &&
    Array.isArray(revenueSourcesResp?.sources) &&
    revenueSourcesResp.sources.length === 0;
  const importedRevenueAvailable = importedRevenueToDateResp !== undefined || revenueSourceDefinitionsKnownEmpty;
  const financialRevenueAvailable = activeTab === "insights"
    ? ga4ToDateResp !== undefined && (!requiresVerifiedNativeCurrency || ga4NativeCurrencyVerified) && importedRevenueAvailable && revenueMetricAvailable
    : ga4FinancialNativeAvailable && importedRevenueAvailable && revenueMetricAvailable;
  const financialRevenueLoading =
    !financialRevenueAvailable &&
    (ga4ToDateLoading || ga4Loading || breakdownLoading || importedRevenueLoading || revenueSourcesLoading);
  const spendSourceDefinitionsKnownEmpty =
    spendSourcesResp !== undefined &&
    Array.isArray(spendSourcesResp?.sources) &&
    spendSourcesResp.sources.length === 0;
  const financialSpendAvailable =
    hasSpendSources &&
    (spendBreakdownResp !== undefined ||
      spendToDateResp !== undefined ||
      spendSourceDefinitionsKnownEmpty) &&
    spendMetricAvailable;
  const financialSpendLoading =
    !financialSpendAvailable &&
    (spendBreakdownLoading || spendToDateLoading || spendSourcesLoading);
  // GA4 page: Total Revenue = GA4 native revenue + any imported revenue (manual, CSV, Sheets, CRM).
  // This matches what executives expect: the full revenue picture for this campaign.
  const financialRevenue = ga4RevenueForFinancials + importedRevenueForFinancials;
  const revenueSourceLabels = useMemo(() => {
    const labels: string[] = [];
    if (ga4HasRevenueMetric) labels.push("GA4 native revenue");
    const sourceIds = new Set(
      (Array.isArray((importedRevenueToDateResp as any)?.sourceIds) ? (importedRevenueToDateResp as any).sourceIds : [])
        .map(String),
    );
    const importedSources = sourceIds.size > 0
      ? revenueDisplaySources.filter((source: any) => sourceIds.has(String(source?.sourceId || source?.id || "")))
      : importedRevenueForFinancials === 0 ? revenueDisplaySources.filter((source: any) => source?.pendingCompletedDay !== true) : [];
    for (const s of importedSources) {
      const label = String((s as any)?.displayName || revenueSourceTypeLabel(String((s as any)?.sourceType || ""))).trim();
      if (label && !labels.includes(label)) labels.push(label);
    }
    return labels;
  }, [ga4HasRevenueMetric, importedRevenueForFinancials, importedRevenueToDateResp, revenueDisplaySources]);
  const executiveFinancialsDescription = useMemo(
    () => buildExecutiveFinancialsDescription(spendSourceLabels, revenueSourceLabels, ga4NoCompletedWindow),
    [spendSourceLabels, revenueSourceLabels, ga4NoCompletedWindow]
  );
  const financialWindowDescription = useMemo(() => {
    const windows: string[] = [];
    if (ga4HasRevenueMetric && (ga4ToDateResp as any)?.startDate && (ga4ToDateResp as any)?.endDate) {
      windows.push(`GA4 native revenue ${String((ga4ToDateResp as any).startDate)} to ${String((ga4ToDateResp as any).endDate)}${ga4ProvisionalNotice(ga4DailyResp?.reportingMode) ? " (includes provisional data)" : " completed days"}`);
    }
    if (revenueDisplaySources.length > 0 && (importedRevenueToDateResp as any)?.endDate) {
      windows.push(`imported revenue source-to-date through ${ga4ProvisionalNotice(ga4DailyResp?.reportingMode) ? "available" : "completed"} ${trendsReportingTimeZoneLabel} day ${String((importedRevenueToDateResp as any).endDate)}`);
    }
    if (spendDisplaySources.length > 0 && (spendToDateResp as any)?.endDate) {
      windows.push(`spend source-to-date through ${ga4ProvisionalNotice(ga4DailyResp?.reportingMode) ? "available" : "completed"} ${trendsReportingTimeZoneLabel} day ${String((spendToDateResp as any).endDate)}`);
    }
    return windows.length > 0 ? `${windows.join("; ")}.` : "";
  }, [ga4HasRevenueMetric, ga4ToDateResp, importedRevenueToDateResp, trendsReportingTimeZoneLabel, revenueDisplaySources, spendDisplaySources, spendToDateResp, ga4DailyResp?.reportingMode]);
  const financialConversions = Number(ga4FinancialTotalsSource.conversions || 0);
  const financialSpend = Number(totalSpendForFinancials || 0);
  const hasPipelineProxy = !!pipelineProxyData?.success;
  const pipelineProxyConfigured = configuredPipelineSourceTypes.size > 0;
  const pipelineProxyLoading =
    revenueSourcesLoading ||
    (configuredPipelineSourceTypes.has("hubspot") && hubspotPipelineProxyLoading) ||
    (configuredPipelineSourceTypes.has("salesforce") && salesforcePipelineProxyLoading);
  const pipelineProxyUnavailable = revenueSourcesError || (pipelineProxyConfigured && !pipelineProxyLoading && !hasPipelineProxy);
  const pipelineProxySourceEntries = (Array.isArray(pipelineProxyData?.providerEntries) && pipelineProxyData.providerEntries.length > 0
    ? pipelineProxyData.providerEntries
    : hasPipelineProxy ? [pipelineProxyData] : []
  ).filter((entry: any) => Number(entry?.totalToDate || 0) > 0);
  const pipelineProxySourcesCount = pipelineProxySourceEntries.length;
  const financialROAS = financialSpend > 0 ? financialRevenue / financialSpend : 0;
  const financialROI = computeRoiPercent(financialRevenue, financialSpend);
  const financialCPA = computeCpa(financialSpend, financialConversions);
  const overviewFinancialSnapshot = (financialDailySnapshotResp as any)?.snapshot?.metrics?.financialDaily?.currency === campaignCurrency
    ? (financialDailySnapshotResp as any).snapshot : null;
  const overviewFinancialInputs = overviewFinancialSnapshot?.metrics?.financialDaily?.inputs;
  const overviewFinancialReportingDate = String(overviewFinancialSnapshot?.reportingDate || "");
  const overviewFinancialRevenueAvailable = overviewFinancialInputs?.revenue?.available === true;
  const overviewFinancialSpendAvailable = overviewFinancialInputs?.spend?.available === true;
  const overviewFinancialProfitAvailable = overviewFinancialRevenueAvailable && overviewFinancialSpendAvailable;
  const overviewFinancialConversionsAvailable = overviewFinancialInputs?.conversions?.available === true;
  const overviewFinancialRevenue = Number(overviewFinancialInputs?.revenue?.value || 0);
  const retainedRevenueDisplay = useRef<{ key: string; nativeRevenue: number; sources: any[] } | null>(null);
  const revenueSnapshotDisplay = useMemo(() => {
    const receipt = overviewFinancialSnapshot?.metrics?.revenuePublication;
    const key = JSON.stringify([campaignId, campaignCurrency, overviewFinancialSnapshot?.reportingDate,
      overviewFinancialSnapshot?.recordedAt, overviewFinancialInputs?.revenue, receipt]);
    const saved = receipt?.display;
    const definitions = Array.isArray(revenueSourcesResp?.sources) ? revenueSourcesResp.sources : [];
    const candidate = saved || { nativeRevenue: ga4RevenueForFinancials, sources: revenueDisplaySources };
    const rows = Array.isArray(candidate.sources) ? candidate.sources : [];
    const ids = rows.map((row: any) => row?.sourceId);
    const receiptMatches = !receipt ? !saved && definitions.every((source: any) => !source.publicationStatus)
      : receipt.version === 1 && receipt.reportingDate === overviewFinancialReportingDate
        && Object.keys(receipt.sources || {}).length === ids.length
        && ids.every((id: string) => typeof receipt.sources[id] === "string" && (saved
          || definitions.some((source: any) => source.id === id && source.publicationHash === receipt.sources[id])));
    const valid = overviewFinancialSnapshot?.campaignId === campaignId && overviewFinancialRevenueAvailable && receiptMatches && new Set(ids).size === ids.length
      && typeof candidate.nativeRevenue === "number" && Number.isFinite(candidate.nativeRevenue)
      && rows.every((row: any) => typeof row?.revenue === "number" && Number.isFinite(row.revenue))
      && Math.abs(candidate.nativeRevenue + rows.reduce((sum: number, row: any) => sum + row.revenue, 0) - overviewFinancialRevenue) < 0.005
      && (saved || (!revenueSourcesError && !revenueBreakdownError && !ga4ToDateError && ga4FinancialNativeAvailable && ga4NativeCurrencyVerified));
    if (valid) retainedRevenueDisplay.current = { key, nativeRevenue: candidate.nativeRevenue,
      sources: rows.map((row: any) => ({ ...row, latestRevenue: row.revenue, publicationStatus: undefined, pendingCompletedDay: false })) };
    // Legacy snapshots can retain an already verified display. Never substitute
    // newer saved source amounts when an older total is still on the card.
    if (retainedRevenueDisplay.current?.key === key) return retainedRevenueDisplay.current;
    retainedRevenueDisplay.current = null;
    return null;
  }, [campaignId, campaignCurrency, overviewFinancialSnapshot, revenueSourcesResp, revenueDisplaySources,
    ga4RevenueForFinancials, ga4FinancialNativeAvailable, ga4NativeCurrencyVerified, revenueSourcesError, revenueBreakdownError, ga4ToDateError]);
  const totalRevenueDisplaySources = [...(revenueSnapshotDisplay?.sources || []), ...revenueDisplaySources
    .filter((source: any) => !revenueSnapshotDisplay?.sources.some((published: any) => published.sourceId === source.sourceId)).map((source: any) => ({
    ...source, latestRevenue: null, revenue: null, materializedRevenueStatus: source.materializedRevenueStatus === "unavailable" ? "unavailable" : "updating", publicationStatus: undefined, pendingCompletedDay: false,
  }))];
  const initialNativeRevenue = !overviewFinancialSnapshot && ga4FinancialNativeAvailable && ga4NativeCurrencyVerified && !ga4ToDateError
    ? ga4RevenueForFinancials : null;
  const ga4NativeRevenueContributes = revenueSnapshotDisplay ? revenueSnapshotDisplay.nativeRevenue !== 0
    : initialNativeRevenue != null ? initialNativeRevenue !== 0 : overviewFinancialInputs?.revenue?.sources?.includes("ga4") === true;
  const revenueSourcesCount = totalRevenueDisplaySources.length + (ga4NativeRevenueContributes ? 1 : 0);
  const revenuePublicationFailed = revenueDisplaySources.some((source: any) => source.publicationStatus === "failed");
  const overviewFinancialSpend = Number(overviewFinancialInputs?.spend?.value || 0);
  const overviewFinancialProfit = overviewFinancialRevenue - overviewFinancialSpend;
  const retainedSpendDisplay = useRef<{ key: string; sources: any[] } | null>(null);
  const spendSnapshotDisplay = useMemo(() => {
    const key = JSON.stringify([campaignId, campaignCurrency, overviewFinancialSnapshot?.reportingDate,
      overviewFinancialSnapshot?.recordedAt, overviewFinancialInputs?.spend]);
    const saved = overviewFinancialSnapshot?.metrics?.revenuePublication?.display?.spendSources;
    const rows = saved || spendDisplaySources.map((source: any) => ({ ...source, spend: source.completedDaySpend ?? source.spend }));
    const valid = overviewFinancialSnapshot?.campaignId === campaignId && Array.isArray(rows)
      && new Set(rows.map((source: any) => source.sourceId)).size === rows.length
      && rows.every((source: any) => typeof source.spend === "number" && Number.isFinite(source.spend) && source.spend >= 0)
      && (overviewFinancialSpendAvailable ? Math.abs(rows.reduce((sum: number, source: any) => sum + source.spend, 0) - overviewFinancialSpend) < 0.005 : rows.length === 0)
      && (saved || (!spendSourcesError && !spendBreakdownError && !spendToDateError));
    if (valid) retainedSpendDisplay.current = { key, sources: rows.map((source: any) => ({ ...source, latestSpend: source.spend })) };
    if (retainedSpendDisplay.current?.key === key) return retainedSpendDisplay.current.sources;
    retainedSpendDisplay.current = null;
    return [];
  }, [campaignId, campaignCurrency, overviewFinancialSnapshot, overviewFinancialInputs?.spend, overviewFinancialSpendAvailable,
    overviewFinancialSpend, spendDisplaySources, spendSourcesError, spendBreakdownError, spendToDateError]);
  const totalSpendDisplaySources = [...spendSnapshotDisplay, ...spendDisplaySources
    .filter((source: any) => !spendSnapshotDisplay.some((published: any) => published.sourceId === source.sourceId))
    .map((source: any) => ({ ...source, spend: null, latestSpend: null, publicationPending: true }))];
  const spendSourcesCount = totalSpendDisplaySources.length;
  const overviewFinancialConversions = Number(overviewFinancialInputs?.conversions?.value || 0);
  const overviewFinancialROAS = overviewFinancialSpend > 0 ? overviewFinancialRevenue / overviewFinancialSpend : 0;
  const overviewFinancialROI = computeRoiPercent(overviewFinancialRevenue, overviewFinancialSpend);
  const overviewFinancialCPA = computeCpa(overviewFinancialSpend, overviewFinancialConversions);
  const overviewFinancialRefreshWarning = ga4ConnectionUsable && !ga4DailyPlaceholder
    ? resolveGA4OverviewFinancialRefreshWarning({
        campaignId: String(campaignId || ""), currency: campaignCurrency,
        selectedPropertyId: selectedGA4PropertyId, primaryPropertyId: primaryGA4PropertyId,
        daily: ga4DailyResp, snapshot: overviewFinancialSnapshot,
      }) : null;
  // Initial failures render at the affected card/table. Keep the page-wide warning
  // only for visible Overview values retained from a previous successful request.
  const overviewVisibleDataUsingLastGoodData = Boolean(
    (ga4ConnectionError && ga4Connection !== undefined) ||
    (ga4Error && ga4DailyResp !== undefined) ||
    (breakdownError && ga4Breakdown !== undefined) ||
    (landingPagesError && ga4LandingPages !== undefined) ||
    (conversionEventsError && ga4ConversionEvents !== undefined) ||
    (ga4ToDateError && ga4ToDateResp !== undefined) ||
    (importedRevenueError && importedRevenueToDateResp !== undefined) ||
    (revenueSourcesError && revenueSourcesResp !== undefined) ||
    (revenueBreakdownError && revenueBreakdownResp !== undefined) ||
    (spendToDateError && spendToDateResp !== undefined) ||
    (spendSourcesError && spendSourcesResp !== undefined) ||
    (spendBreakdownError && spendBreakdownResp !== undefined) ||
    (hubspotPipelineProxyError && hubspotPipelineProxyData !== undefined) ||
    (salesforcePipelineProxyError && salesforcePipelineProxyData !== undefined) ||
    (financialDailySnapshotError && financialDailySnapshotResp !== undefined)
  );
  // Campaign Breakdown is an independently scoped provider response. Validate its
  // native rows against its own provider total without changing protected cards.
  const campaignRevenueWindow = (ga4Breakdown as any)?.revenueWindow;
  const campaignBreakdownNativeRows = Array.isArray((ga4Breakdown as any)?.rows) ? (ga4Breakdown as any).rows : [];
  const campaignBreakdownNativeRevenueValid = campaignBreakdownNativeRows.every(
    (row: any) => Number.isFinite(Number(row?.revenue)),
  );
  const campaignBreakdownRatesValid = campaignBreakdownNativeRows.every((row: any) =>
    Number(row?.sessions || 0) <= 0 ||
    (row?.sessionKeyEventRate != null && Number.isFinite(Number(row.sessionKeyEventRate)) &&
      Number(row.sessionKeyEventRate) >= 0 && Number(row.sessionKeyEventRate) <= 1));
  const campaignBreakdownNativeRowRevenue = campaignBreakdownNativeRows.reduce(
    (sum: number, row: any) => sum + Number(row?.revenue || 0), 0,
  );
  const campaignBreakdownRevenueVerified = (ga4Breakdown as any)?.isSimulated === true || (
    campaignRevenueWindow?.source === "ga4" &&
    /^\d{4}-\d{2}-\d{2}$/.test(String(campaignRevenueWindow?.startDate || "")) &&
    String(campaignRevenueWindow?.startDate || "") <= String(campaignRevenueWindow?.endDate || "") &&
    String(campaignRevenueWindow?.endDate || "") === String((ga4Breakdown as any)?.endDate || "") &&
    campaignBreakdownNativeRevenueValid &&
    Math.abs(campaignBreakdownNativeRowRevenue - Number((ga4Breakdown as any)?.totals?.revenue || 0)) < 0.01
  );
  const campaignBreakdownRevenueResolution = resolveExactGA4CampaignBreakdownRevenue(
    selectedGa4CampaignFilterList.map((name) => ({ name })),
    revenueDisplaySources,
    campaignCurrency,
  );
  const campaignBreakdownImportedRevenueUnavailable =
    revenueSourcesResp === undefined ||
    campaignBreakdownRevenueResolution.ambiguous || campaignBreakdownRevenueResolution.currencyMismatch ||
    campaignBreakdownRevenueResolution.materializationMismatch ||
    revenueDisplaySources.some((source: any) =>
      campaignBreakdownRevenueResolution.mappedSourceIds.has(String(source?.sourceId || source?.id || "")) &&
      (source?.materializedRevenueStatus === "unavailable" || source?.revenue == null));
  const campaignBreakdownUnavailable =
    !ga4ConnectionUsable ||
    breakdownPlaceholder ||
    !campaignBreakdownRevenueVerified ||
    !campaignBreakdownRatesValid ||
    campaignBreakdownImportedRevenueUnavailable ||
    (breakdownError && ga4Breakdown === undefined);
  const adComparisonBreakdownUnavailable =
    !ga4ConnectionUsable ||
    adComparisonBreakdownPlaceholder ||
    (adComparisonBreakdownError && adComparisonBreakdown === undefined);
  const landingPagesUnavailable = !ga4ConnectionUsable || (landingPagesError && ga4LandingPages === undefined);
  const overviewLandingPageRows = Array.isArray(ga4LandingPages?.rows) ? ga4LandingPages.rows : [];
  const [landingPagesPage, setLandingPagesPage] = useState(0);
  const landingPagesPageCount = Math.max(1, Math.ceil(overviewLandingPageRows.length / 20));
  const landingPagesCurrentPage = Math.min(landingPagesPage, landingPagesPageCount - 1);
  const landingPagesRowStart = landingPagesCurrentPage * 20;
  useEffect(() => {
    setLandingPagesPage(0);
  }, [campaignId, selectedGA4PropertyId, ga4LandingPages?.startDate, ga4LandingPages?.endDate]);
  useEffect(() => {
    setLandingPagesPage(page => Math.min(page, landingPagesPageCount - 1));
  }, [landingPagesPageCount]);
  const conversionEventsUnavailable = !ga4ConnectionUsable || (conversionEventsError && ga4ConversionEvents === undefined);
  const revenueSourcesUnavailable = revenueSourcesError && revenueSourcesResp === undefined;
  const spendSourcesUnavailable = spendSourcesError && spendSourcesResp === undefined;
  const combineKpiInputStates = (...states: GA4KpiInputState[]): GA4KpiInputState => {
    if (states.includes("unavailable")) return "unavailable";
    if (states.includes("stale")) return "stale";
    if (states.includes("loading")) return "loading";
    if (states.includes("updating")) return "updating";
    return "ready";
  };
  const kpiListState: GA4KpiListState = kpisLoading && platformKPIData === undefined
    ? "loading"
    : kpisError
      ? platformKPIData === undefined ? "failed" : "stale"
      : "ready";
  const benchmarkListState: GA4KpiListState = benchmarksLoading && benchmarkData === undefined
    ? "loading"
    : benchmarksError
      ? benchmarkData === undefined ? "failed" : "stale"
      : "ready";
  const trafficKpiInputState: GA4KpiInputState = (() => {
    if (ga4ConnectionError) return ga4Connection === undefined ? "unavailable" : "stale";
    if (ga4ConnLoading || (ga4Connection?.connected && !selectedGA4PropertyId)) return "loading";
    if (!ga4ConnectionUsable) return "unavailable";
    if (ga4DailyPlaceholder) return "loading";
    if (ga4PublicationInitialCheckPending) return ga4DailyResp === undefined ? "loading" : "updating";
    if (ga4Error) return ga4DailyResp === undefined ? "unavailable" : "stale";
    if (ga4PublicationDisplayFailed) return "stale";
    if (ga4DailyResp !== undefined && (ga4PublicationDisplayPending || ga4PublicationStatus?.refreshStatus === "running")) return "updating";
    if ((ga4DailyResp as any)?.refreshIsStale === true || ga4PublicationRefreshStale) return "stale";
    if (ga4Loading || ga4DailyResp === undefined) return "loading";
    return "ready";
  })();
  const kpiTrafficInputState: GA4KpiInputState = (() => {
    if (ga4ConnectionError) return ga4Connection === undefined ? "unavailable" : "stale";
    if (ga4ConnLoading || (ga4Connection?.connected && !selectedGA4PropertyId)) return "loading";
    if (!ga4ConnectionUsable) return "unavailable";
    if (ga4DailyPlaceholder) return "loading";
    if (ga4PublicationInitialCheckPending) return ga4DailyResp === undefined ? "loading" : "updating";
    if (ga4Error) return ga4DailyResp === undefined ? "unavailable" : "stale";
    if (ga4PublicationDisplayFailed) return "stale";
    if (ga4DailyResp !== undefined && (ga4PublicationDisplayPending || ga4PublicationStatus?.refreshStatus === "running")) return "updating";
    if ((ga4DailyResp as any)?.refreshIsStale === true || ga4PublicationRefreshStale) return "stale";
    if (ga4Loading || ga4DailyResp === undefined) return "loading";
    return "ready";
  })();
  // Financial cards and their consumers use the same saved inputs as Overview.
  const getFinancialSnapshotKpiInputState = (available: boolean): GA4KpiInputState => {
    if (kpiTrafficInputState === "loading" || financialDailySnapshotLoading) return "loading";
    if (kpiTrafficInputState === "unavailable" || !overviewFinancialSnapshot || !available
      || !selectedGA4PropertyId || selectedGA4PropertyId !== primaryGA4PropertyId
      || (ga4DailyResp as any)?.propertyId !== selectedGA4PropertyId
      || overviewFinancialRefreshWarning === "unverified") return "unavailable";
    if (financialDailySnapshotError || kpiTrafficInputState === "stale"
      || overviewFinancialRefreshWarning === "earlier_update") return "stale";
    if (kpiTrafficInputState === "updating") return "updating";
    return "ready";
  };
  const snapshotRevenueKpiInputState = getFinancialSnapshotKpiInputState(overviewFinancialRevenueAvailable);
  const snapshotSpendKpiInputState = getFinancialSnapshotKpiInputState(overviewFinancialSpendAvailable);
  const snapshotConversionsKpiInputState = getFinancialSnapshotKpiInputState(overviewFinancialConversionsAvailable);
  const nativeRevenueKpiInputState: GA4KpiInputState = (() => {
    if (ga4ConnectionError) return ga4Connection === undefined ? "unavailable" : "stale";
    if (ga4ConnLoading || (ga4Connection?.connected && !selectedGA4PropertyId)) return "loading";
    if (!ga4ConnectionUsable) return "unavailable";
    if (ga4ToDateResp !== undefined) return ga4ToDateError ? "stale" : "ready";
    if (ga4ToDateError) return "unavailable";
    return "loading";
  })();
  const breakdownFinancialKpiInputState: GA4KpiInputState = (() => {
    if (ga4ConnectionError) return ga4Connection === undefined ? "unavailable" : "stale";
    if (ga4ConnLoading || (ga4Connection?.connected && !selectedGA4PropertyId)) return "loading";
    if (!ga4ConnectionUsable) return "unavailable";
    if (breakdownPlaceholder) return "loading";
    if (breakdownError) return ga4Breakdown === undefined ? "unavailable" : "stale";
    if (breakdownLoading || ga4Breakdown === undefined) return "loading";
    return "ready";
  })();
  const financialConversionsKpiInputState: GA4KpiInputState = ga4FinancialTotalsSource === (ga4ToDateResp as any)?.totals
    ? nativeRevenueKpiInputState
    : ga4FinancialTotalsSource === dailySummedTotals
      ? kpiTrafficInputState
      : ga4FinancialTotalsSource === ga4BreakdownTotals
        ? breakdownFinancialKpiInputState
        : "unavailable";
  const importedRevenueKpiInputState: GA4KpiInputState = (() => {
    if (revenueSourcesError) return revenueSourcesResp === undefined ? "unavailable" : "stale";
    if (revenueSourceDefinitionsKnownEmpty) return "ready";
    if (importedRevenueToDateResp !== undefined) return importedRevenueError ? "stale" : "ready";
    if (importedRevenueLoading || revenueSourcesLoading) return "loading";
    return importedRevenueError ? "unavailable" : "loading";
  })();
  const revenueKpiInputState = combineKpiInputStates(nativeRevenueKpiInputState, importedRevenueKpiInputState,
    snapshotRevenueKpiInputState, Number(financialRevenue.toFixed(2)) === overviewFinancialRevenue ? "ready" : "stale");
  const adComparisonRevenueState: GA4KpiInputState = (() => {
    if (revenueSourcesError) return revenueSourcesResp === undefined ? "unavailable" : "stale";
    if (revenueSourceDefinitionsKnownEmpty) return "ready";
    if (revenueBreakdownResp !== undefined) return revenueBreakdownError ? "stale" : "ready";
    if (revenueBreakdownLoading || revenueSourcesLoading) return "loading";
    return revenueBreakdownError ? "unavailable" : "loading";
  })();
  const spendKpiInputState: GA4KpiInputState = (() => {
    if (spendSourcesError) return spendSourcesResp === undefined ? "unavailable" : "stale";
    if (financialDailySnapshotResp === undefined) return financialDailySnapshotError || trafficKpiInputState === "unavailable" ? "unavailable" : "loading";
    if (financialDailySnapshotError || overviewFinancialRefreshWarning ||
        overviewFinancialSpendAvailable !== hasSpendSources || (overviewFinancialSpendAvailable && financialSpend !== overviewFinancialSpend)) return "stale";
    if (spendSourceDefinitionsKnownEmpty) return "ready";
    if (spendBreakdownResp !== undefined) return spendBreakdownError ? "stale" : "ready";
    if (spendToDateResp !== undefined) return spendToDateError ? "stale" : "ready";
    if (spendBreakdownLoading || spendToDateLoading || spendSourcesLoading) return "loading";
    return spendBreakdownError || spendToDateError ? "unavailable" : "loading";
  })();
  // GA4 KPIs are evaluated on cumulative values — target is the absolute goal.
  const getKpiEffectiveTarget = (kpi: any) => {
    const rawTarget = parseFloat(String(kpi?.targetValue || "0"));
    const safeTarget = Number.isFinite(rawTarget) ? rawTarget : 0;
    return { effectiveTarget: safeTarget, scaled: false };
  };

  const getLiveKpiValue = (kpi: any): string => {
    // Cards and the browser PDF deliberately share this resolver and source model.
    const { identity, requiresRevenue, requiresSpend } = getGA4KpiMetricDependencies(kpi?.metric, kpi?.name);
    // Editors also use this resolver. Preserve their saved value when no usable
    // snapshot exists; the consumer state keeps that value out of card scoring.
    if ((requiresRevenue && ["loading", "unavailable"].includes(snapshotRevenueKpiInputState))
      || (requiresSpend && ["loading", "unavailable"].includes(snapshotSpendKpiInputState))
      || (identity === "cpa" && ["loading", "unavailable"].includes(snapshotConversionsKpiInputState))) {
      return String(kpi?.currentValue ?? "0.00");
    }
    return resolveGA4KpiLiveValue({
      kpi,
      breakdownTotals,
      overviewEngagementRate,
      financialRevenue: overviewFinancialRevenue,
      financialSpend: overviewFinancialSpend,
      financialROI: overviewFinancialROI,
      financialCPA: overviewFinancialCPA,
    });
  };

  const getKpiDataSufficiency = (kpi: any) => {
    const name = String(kpi?.metric || kpi?.name || "");
    const noWindowReason = resolveGA4InsightsCampaignToDateSufficiencyReason({
      noCompletedWindow: ga4NoCompletedWindow,
      hasImportedRevenueSource: !!activeRevenueSource,
      metric: name,
      name: kpi?.name,
    });
    if (noWindowReason) return { sufficient: false, reason: noWindowReason };
    return resolveKpiDataSufficiency({
      metric: name,
      name: kpi?.name,
      sessions: Number(breakdownTotals.sessions || 0),
      conversions: overviewFinancialConversions,
      spend: overviewFinancialSpend,
    });
  };

  const getKpiConsumerState = (kpi: any) => {
    const deps = getMissingDependenciesForMetric(String(kpi?.metric || kpi?.name || ""));
    const sufficiency = getKpiDataSufficiency(kpi);
    return resolveGA4KpiConsumerState({
      metric: kpi?.metric,
      name: kpi?.name,
      listState: kpiListState,
      trafficState: resolveGA4KpiMetricIdentity(kpi?.metric, kpi?.name) === "users" && breakdownTotals.users === null ? "unavailable" : kpiTrafficInputState,
      revenueState: snapshotRevenueKpiInputState,
      spendState: snapshotSpendKpiInputState,
      financialConversionsState: snapshotConversionsKpiInputState,
      missingDependencies: deps.missing,
      sufficiencyReason: sufficiency.sufficient ? null : sufficiency.reason || "Required denominator data is not available.",
    });
  };

  const getBenchmarkDataSufficiency = (benchmark: any) => {
    const noWindowReason = resolveGA4InsightsCampaignToDateSufficiencyReason({
      noCompletedWindow: ga4NoCompletedWindow,
      hasImportedRevenueSource: !!activeRevenueSource,
      metric: (benchmark as any)?.metric,
      name: (benchmark as any)?.name,
    });
    if (noWindowReason) return { sufficient: false, reason: noWindowReason };
    return resolveBenchmarkDataSufficiency({
      metric: String((benchmark as any)?.metric || ""),
      name: (benchmark as any)?.name,
      sessions: Number(getLiveBenchmarkCurrentValue("sessions") || 0),
      conversions: overviewFinancialConversions,
      spend: overviewFinancialSpend,
    });
  };

  const getBenchmarkConsumerState = (benchmark: any) => {
    const deps = getMissingDependenciesForMetric(String(benchmark?.metric || benchmark?.name || ""));
    const sufficiency = getBenchmarkDataSufficiency(benchmark);
    return resolveGA4KpiConsumerState({
      metric: benchmark?.metric,
      name: benchmark?.name,
      listState: benchmarkListState,
      trafficState: resolveGA4KpiMetricIdentity(benchmark?.metric, benchmark?.name) === "users" && breakdownTotals.users === null ? "unavailable" : trafficKpiInputState,
      revenueState: snapshotRevenueKpiInputState,
      spendState: snapshotSpendKpiInputState,
      financialConversionsState: snapshotConversionsKpiInputState,
      missingDependencies: deps.missing,
      sufficiencyReason: sufficiency.sufficient ? null : sufficiency.reason || "Required denominator data is not available.",
      entityLabel: "Benchmark",
    });
  };

  const getKpiInsightPeriodCompatibility = (kpi: any) =>
    resolveGA4InsightTargetPeriodCompatibility({
      metric: kpi?.metric,
      name: kpi?.name,
      timeframe: kpi?.timeframe,
      trackingPeriod: kpi?.trackingPeriod,
    });

  const getBenchmarkInsightPeriodCompatibility = (benchmark: any) =>
    resolveGA4InsightTargetPeriodCompatibility({
      metric: benchmark?.metric,
      name: benchmark?.name,
      period: benchmark?.period,
    });

  const computeKpiProgress = (kpi: any) => {
    const current = parseFloat(String(getLiveKpiValue(kpi) || "0"));
    const safeCurrent = Number.isFinite(current) ? current : 0;
    const { effectiveTarget } = getKpiEffectiveTarget(kpi);
    const safeTarget = Number.isFinite(effectiveTarget) ? effectiveTarget : 0;

    const name = String(kpi?.metric || kpi?.name || "");
    const lowerIsBetter = isLowerIsBetterKpi({ metric: name, name: kpi?.name });
    const effectiveDeltaPctVal = computeEffectiveDeltaPct({ current: safeCurrent, target: safeTarget, lowerIsBetter });
    const policy = resolveKpiThresholdPolicy({
      metric: name,
      name: kpi?.name,
      unit: kpi?.unit,
      current: safeCurrent,
      target: safeTarget,
      lowerIsBetter,
    });
    const band = classifyKpiBandWithPolicy({ current: safeCurrent, target: safeTarget, lowerIsBetter, policy }) ?? ("below" as const);
    const attainmentPct = computeAttainmentPct({ current: safeCurrent, target: safeTarget, lowerIsBetter });
    const fillPct = attainmentPct !== null ? computeAttainmentFillPct(attainmentPct) : 0;
    const progressColor =
      band === "above"
        ? "bg-green-500"
        : band === "near"
          ? "bg-blue-500"
          : "bg-red-500";

    return { band, effectiveDeltaPct: effectiveDeltaPctVal, attainmentPct: attainmentPct ?? 0, fillPct, progressColor, lowerIsBetter, policy };
  };

  const computeBenchmarkProgress = (benchmark: any) => {
    const metric = String((benchmark as any)?.metric || "");
    const currentRaw = stripNumberFormatting(
      metric && metric !== "__custom__"
        ? String(getLiveBenchmarkCurrentValue(metric, (benchmark as any)?.name, (benchmark as any)?.currentValue))
        : String((benchmark as any)?.currentValue ?? "0")
    );
    const benchRaw = stripNumberFormatting(String((benchmark as any)?.benchmarkValue ?? "0"));
    const current = parseFloat(currentRaw || "0");
    const bench = parseFloat(benchRaw || "0");
    const safeCurrent = Number.isFinite(current) ? current : 0;
    const safeBench = Number.isFinite(bench) ? bench : 0;

    const result = computeBenchmarkThresholdResult({
      metric: String((benchmark as any)?.metric || ""),
      name: String((benchmark as any)?.name || ""),
      unit: String((benchmark as any)?.unit || ""),
      current: safeCurrent,
      benchmarkValue: safeBench,
    });
    const status = result.status || "behind";
    const color =
      status === "on_track" ? "bg-green-500" :
        status === "needs_attention" ? "bg-yellow-500" :
          "bg-red-500";

    return {
      ratio: result.ratio || 0,
      pct: result.pct,
      labelPct: result.labelPct,
      status,
      color,
      deltaPct: result.effectiveDeltaPct || 0,
    };
  };

  const getBenchmarkDisplayCurrentValue = (benchmark: any): string => {
    const metric = String((benchmark as any)?.metric || "");
    if (metric && metric !== "__custom__") {
      return String(getLiveBenchmarkCurrentValue(metric, (benchmark as any)?.name, (benchmark as any)?.currentValue));
    }
    return String((benchmark as any)?.currentValue ?? "0");
  };

  const buildGA4ReportPayload = () => {
    const name = String(ga4ReportForm.name || "").trim();
    const reportType = String(ga4ReportForm.reportType || "overview");
    const description = String(ga4ReportForm.description || "").trim();
    const cfg = ga4ReportForm.configuration || {};
    return {
      campaignId,
      name,
      description: description || null,
      reportType,
      configuration: JSON.stringify({
        ...cfg,
        ...((reportType === "ads" || (reportType === "custom" && cfg?.sections?.ads === true)) ? {
          adComparisonMetric: ["sessions", "users", "conversions", "revenue", "conversionRate"].includes(String(cfg?.adComparisonMetric || ""))
            ? String(cfg.adComparisonMetric)
            : adComparisonMetric,
        } : {}),
        meta: {
          reportingMode: "daily",
          reportDateUtc: ga4ReportDate || null,
          lookbackDays: GA4_DAILY_LOOKBACK_DAYS,
          createdFrom: "ga4-metrics",
        },
      }),
      status: "active",
      scheduleEnabled: ga4ReportForm.scheduleEnabled,
      scheduleFrequency: ga4ReportForm.scheduleEnabled ? ga4ReportForm.scheduleFrequency : undefined,
      scheduleDayOfWeek: ga4ReportForm.scheduleEnabled && ga4ReportForm.scheduleFrequency === "weekly"
        ? dayOfWeekKeyToInt(ga4ReportForm.scheduleDayOfWeek) : undefined,
      scheduleDayOfMonth: ga4ReportForm.scheduleEnabled && (ga4ReportForm.scheduleFrequency === "monthly" || ga4ReportForm.scheduleFrequency === "quarterly")
        ? dayOfMonthToInt(ga4ReportForm.scheduleDayOfMonth) : undefined,
      scheduleTime: ga4ReportForm.scheduleEnabled ? to24HourHHMM(ga4ReportForm.scheduleTime) : undefined,
      scheduleTimeZone: ga4ReportForm.scheduleEnabled ? userTimeZone : undefined,
      quarterTiming: ga4ReportForm.scheduleEnabled && ga4ReportForm.scheduleFrequency === "quarterly"
        ? ga4ReportForm.quarterTiming : undefined,
      scheduleRecipients: ga4ReportForm.scheduleEnabled
        ? ga4ReportForm.emailRecipients.split(",").map((e: string) => e.trim()).filter(Boolean) : undefined,
    };
  };

  const isGA4OverviewReportDetailBlocked = (reportType: string, configuration?: any) => {
    if (reportType !== "overview" && reportType !== "custom") return false;
    let cfg = configuration || ga4ReportForm.configuration || {};
    if (typeof cfg === "string") {
      try { cfg = JSON.parse(cfg); } catch { cfg = { sections: { overview: true } }; }
    }
    const normalized = normalizeCustomReportConfig(cfg || {});
    if (reportType === "custom" && !normalized.sections.overview) return false;
    const detail = normalized.subsections?.overview || {};
    return (reportType === "overview" || detail.landingPages === true) && (!ga4LandingPages || landingPagesFetching || landingPagesError)
      || (reportType === "overview" || detail.conversionEvents === true) && (!ga4ConversionEvents || conversionEventsFetching || conversionEventsError);
  };
  const downloadGA4Report = async (opts: { reportType: string; configuration?: any; reportName?: string }) => {
    if (ga4PublicationDisplayPending || ga4PublicationDisplayFailed) {
      throw new Error("The latest displayed figures are still being checked. Please try the report again once the update finishes.");
    }
    const reportType = String(opts.reportType || "overview").toLowerCase();
    if (!["overview", "kpis", "benchmarks", "ads", "insights", "custom"].includes(reportType)) {
      throw new Error(`Cannot generate this report because "${reportType}" is not a supported GA4 report type.`);
    }
    const cfg = opts.configuration || ga4ReportForm.configuration || {};
    if (isGA4OverviewReportDetailBlocked(reportType, cfg)) {
      throw new Error("The selected Overview details are not ready. Please try again after they refresh.");
    }
    const reportAdComparisonMetric = ["sessions", "users", "conversions", "revenue", "conversionRate"].includes(String(cfg?.adComparisonMetric || ""))
      ? String(cfg.adComparisonMetric)
      : "sessions";
    const normalizedReportConfig = normalizeCustomReportConfig(cfg);
    const sections =
      reportType === "custom"
        ? normalizedReportConfig.sections
        : { overview: reportType === "overview", kpis: reportType === "kpis", benchmarks: reportType === "benchmarks", ads: reportType === "ads", insights: reportType === "insights" };
    const customSubsections = reportType === "custom" ? normalizedReportConfig.subsections || {} : {};
    const financialTargetSelected = (items: any[], ids: string[]) => items.some((item: any) =>
      (reportType !== "custom" || ids.includes(String(item.id))) &&
      ["revenue", "roas", "roi", "cpa"].includes(resolveGA4KpiMetricIdentity(item?.metric, item?.name) || ""));
    const requiresFinancialPublication = sections.insights ||
      (sections.overview && (reportType !== "custom" || customSubsections.overview?.revenue || customSubsections.overview?.spend || customSubsections.overview?.performance)) ||
      (sections.ads && (reportType !== "custom" || customSubsections.ads?.revenueBreakdown)) ||
      (sections.kpis && financialTargetSelected(platformKPIs || [], normalizedReportConfig.selectedKpiIds)) ||
      (sections.benchmarks && financialTargetSelected(benchmarks, normalizedReportConfig.selectedBenchmarkIds));
    const savedFinancialWindow = overviewFinancialSnapshot?.metrics?.financialDaily?.currentValueWindow;
    if (requiresFinancialPublication && selectedGA4PropertyId !== "yesop" &&
        (overviewFinancialSnapshot?.campaignId !== campaignId || !overviewFinancialRevenueAvailable || !overviewFinancialConversionsAvailable ||
          overviewFinancialRefreshWarning || (savedFinancialWindow?.nativeDataThroughDate || overviewFinancialReportingDate) !== (ga4ToDateResp as any)?.endDate ||
          overviewFinancialSnapshot?.metrics?.financialDaily?.currency !== campaignCurrency ||
          savedFinancialWindow?.startDate !== (ga4ToDateResp as any)?.startDate || savedFinancialWindow?.reportingTimeZone !== normalizeClientReportingTimeZone((campaign as any)?.reportingTimeZone) ||
          Number(financialRevenue.toFixed(2)) !== overviewFinancialRevenue || financialConversions !== overviewFinancialConversions ||
          (overviewFinancialSpendAvailable ? financialSpend !== overviewFinancialSpend : financialSpend !== 0))) {
      throw new Error("This report is waiting for a successful aligned data refresh. The displayed financial figures have been retained.");
    }
    const materializedRevenueUnavailable = revenueDisplaySources.some(
      (source: any) => source?.materializedRevenueStatus === "unavailable" || source?.revenue == null,
    );
    if (sections.overview) {
      const overviewSubsections = customSubsections.overview || {};
      const needsSummary = reportType !== "custom" || overviewSubsections.summary === true;
      const needsRevenue = reportType !== "custom" || overviewSubsections.revenue === true || overviewSubsections.performance === true;
      const needsSpend = reportType !== "custom" || overviewSubsections.spend === true || overviewSubsections.performance === true;
      const needsCampaignBreakdown = reportType !== "custom" || overviewSubsections.campaignBreakdown === true;
      const needsLandingPages = reportType !== "custom" || overviewSubsections.landingPages === true;
      const needsConversionEvents = reportType !== "custom" || overviewSubsections.conversionEvents === true;
      const unavailable: string[] = [];
      if (needsSummary && (!overviewSummaryAvailable || overviewSummaryTotals.users === null)) unavailable.push("Summary");
      if (needsCampaignBreakdown && campaignBreakdownAgg.some(row => !Number.isFinite(row.users))) unavailable.push("Campaign Users");
      if (needsRevenue && (!financialRevenueAvailable || importedRevenueError || revenueSourcesError || revenueBreakdownError)) unavailable.push("Revenue");
      if (needsRevenue && materializedRevenueUnavailable) unavailable.push("Revenue");
      const reportHasNoSpendSource = spendSourceDefinitionsKnownEmpty && !hasSpendSources && !overviewFinancialSpendAvailable;
      if (needsSpend && ((!financialSpendAvailable && !reportHasNoSpendSource) || spendSourcesError || (spendToDateError && spendBreakdownError))) unavailable.push("Spend");
      if (needsCampaignBreakdown && campaignBreakdownUnavailable) unavailable.push("Campaign Breakdown");
      if (needsLandingPages && landingPagesUnavailable) unavailable.push("Landing Pages");
      if (needsConversionEvents && conversionEventsUnavailable) unavailable.push("Conversion Events");
      if (unavailable.length > 0) {
        throw new Error(`Cannot generate the Overview report while these sections are unavailable: ${Array.from(new Set(unavailable)).join(", ")}. Refresh the page and try again.`);
      }
    }
    if (sections.ads) {
      if (reportAdComparisonMetric === "users" && adComparisonChartRows.some(row => !Number.isFinite(row.users))) throw new Error("Distinct GA4 Users are unavailable for this report window");
      const adsSubsections = customSubsections.ads || {};
      const needsTopCampaigns = reportType !== 'custom' || adsSubsections.topCampaigns === true || adsSubsections.summary === true || adsSubsections.bestWorst === true;
      if (needsTopCampaigns && reportAdComparisonMetric === "conversionRate" && adComparisonChartRows.some(row => !Number.isFinite(row.conversionRate))) throw new Error("GA4 session conversion rate is unavailable for this report window");
      const needsNativeDetail = reportType !== 'custom' || adsSubsections.allCampaigns === true || adsSubsections.revenueBreakdown === true;
      const needsRevenueBreakdown =
        reportType !== 'custom' || adsSubsections.revenueBreakdown === true;
      const unavailable: string[] = [];
      if (needsTopCampaigns && (campaignBreakdownUnavailable || breakdownError || revenueSourcesError || revenueBreakdownError)) {
        unavailable.push('GA4 Overview Campaign Breakdown');
      }
      if (needsNativeDetail && (adComparisonBreakdownLoading || adComparisonBreakdownUnavailable || adComparisonBreakdownError)) {
        unavailable.push('Campaign breakdown');
      }
      if (needsRevenueBreakdown && adComparisonRevenueState !== 'ready') {
        unavailable.push('Imported revenue provenance');
      }
      if (needsRevenueBreakdown && materializedRevenueUnavailable) unavailable.push('Imported revenue provenance');
      if (unavailable.length > 0) {
        throw new Error(
          `Cannot generate the Ad Comparison report while these inputs are unavailable or stale: ${unavailable.join(', ')}. Refresh the page and try again.`,
        );
      }
    }
    if (sections.insights) {
      if (ga4InsightsContextFetching > 0) {
        throw new Error("Insights context is still loading. Try downloading the report again when it finishes.");
      }
      const historyReady = ga4InsightsDailyResp !== undefined
        && !ga4InsightsDailyError
        && /^\d{4}-\d{2}-\d{2}$/.test(trendsDataThroughDate)
        && Boolean(String((ga4InsightsDailyResp as any)?.reportingTimeZone || "").trim());
      if (!historyReady) {
        throw new Error("Cannot generate the Insights report until its reporting history is available. Wait for Reports data to finish loading, then try again.");
      }
      if ((reportType !== "custom" || customSubsections.insights?.actions) &&
          reportInsightsBreakdownError) {
        throw new Error("Insights channel data could not refresh. Please try the report again after it updates.");
      }
      if ((reportType !== "custom" || customSubsections.insights?.actions) &&
          (kpiAnalyticsQueries.some((query: any) => query.isLoading) || benchmarkAnalyticsQueries.some((query: any) => query.isLoading) || reportInsightsBreakdownLoading)) {
        throw new Error("Insights context is still loading. Try downloading the report again when it finishes.");
      }
    }
    const reportName = String(opts.reportName || ga4ReportForm.name || "GA4 Report").trim() || "GA4 Report";
    const filename = `${reportName.replace(/\s+/g, "_")}_${new Date().toISOString().split("T")[0]}.pdf`;
    const saveFile = await requestReportSaveFile(filename);
    if (saveFile === null) return false;
    const { jsPDF } = await import("jspdf");
    const doc = new jsPDF();
    const reportLogo = await loadMimoSaaSReportLogo();

    // --- MimoSaaS branded report design system ---
    type C3 = [number, number, number];
    const C = {
      accent: [244, 174, 126] as C3,
      accentLight: [248, 194, 154] as C3,
      accentBg: [255, 239, 226] as C3,
      background: [254, 249, 243] as C3,
      // Section accents
      overview: [244, 174, 126] as C3,
      ads: [244, 174, 126] as C3,
      insights: [244, 174, 126] as C3,
      kpis: [244, 174, 126] as C3,
      benchmarks: [244, 174, 126] as C3,
      // Status
      success: [34, 197, 94] as C3,
      warning: [245, 158, 11] as C3,
      danger: [239, 68, 68] as C3,
      info: [99, 102, 241] as C3,
      // Neutrals
      text: [24, 24, 27] as C3,
      textSec: [113, 113, 122] as C3,
      textTert: [161, 161, 170] as C3,
      white: [255, 255, 255] as C3,
      cardBorder: [228, 228, 231] as C3,
      cardBg: [250, 250, 252] as C3,
      divider: [240, 240, 243] as C3,
      barBg: [240, 240, 243] as C3,
    };

    let y = 0;
    const PW = 210; // page width
    const MX = 16;  // margin x
    const CW = PW - MX * 2; // content width

    const paintPage = () => {
      doc.setFillColor(...C.background);
      doc.rect(0, 0, PW, 297, "F");
      doc.setFillColor(...C.accent);
      doc.rect(0, 0, PW, 4, "F");
    };
    const checkPage = (need: number) => { if (y + need > 274) { addPageFooter(); doc.addPage(); paintPage(); y = 18; } };

    const addPageFooter = () => {
      // Thin accent line
      doc.setDrawColor(...C.cardBorder);
      doc.setLineWidth(0.3);
      doc.line(MX, 282, PW - MX, 282);
      doc.setFontSize(7);
      doc.setTextColor(...C.textTert);
      doc.text("MimoSaaS Analytics", MX, 287);
      doc.text(new Date().toLocaleDateString(), PW - MX, 287, { align: "right" });
    };

    const sectionTitle = (title: string, _color: C3, keepWithNext = 0) => {
      checkPage(18 + keepWithNext);
      doc.setFontSize(14);
      doc.setFont("helvetica", "bold");
      doc.setTextColor(...C.text);
      doc.text(title, MX, y + 9);
      y += 18;
    };

    const trunc = (s: string, max: number) => s.length > max ? s.slice(0, max - 1) + "\u2026" : s;

    // --- Formatters ---
    const cur = String((campaign as any)?.currency || "USD");
    const fC = (n: number) => `${cur} ${Number(n || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
    const fP = (n: number) => formatPct(Number(n || 0));
    const fN = (n: number) => `${Math.round(Number(n || 0)).toLocaleString()}`;
    const addSimpleTable = (title: string, headers: string[], rows: string[][], widths: number[], note?: string, emptyText = "Data coming soon") => {
      doc.setFontSize(7); doc.setFont("helvetica", "normal");
      const noteLines = note ? wrapPdfText(note, CW) : [];
      const fullSectionHeight = 18 + noteLines.length * 4 + (note ? 2 : 0) + 10 + rows.length * 8 + 4;
      if (fullSectionHeight <= 250 && y + fullSectionHeight > 274) {
        addPageFooter();
        doc.addPage();
        paintPage();
        y = 18;
      }
      checkPage(36);
      sectionTitle(title, C.overview);
      if (note) {
        doc.setFontSize(7); doc.setFont("helvetica", "normal"); doc.setTextColor(...C.textSec);
        for (const line of noteLines) { doc.text(line, MX, y + 2); y += 4; }
        y += 2;
      }
      if (rows.length === 0) {
        doc.setFontSize(7); doc.setFont("helvetica", "normal"); doc.setTextColor(...C.textSec);
        doc.text(emptyText, MX, y + 3);
        y += 12;
        return;
      }
      doc.setFillColor(...C.cardBg);
      doc.roundedRect(MX, y, CW, 8, 2, 2, "F");
      doc.setFontSize(6.5); doc.setFont("helvetica", "bold"); doc.setTextColor(...C.textTert);
      let x = MX + 4;
      headers.forEach((h, idx) => {
        doc.text(h, x, y + 5.5, idx === 0 ? undefined : { align: "right" });
        x += widths[idx];
      });
      y += 10;
      rows.forEach((row) => {
        checkPage(9);
        doc.setDrawColor(...C.divider); doc.setLineWidth(0.2);
        doc.line(MX, y - 1.5, MX + CW, y - 1.5);
        let colX = MX + 4;
        row.forEach((cell, idx) => {
          doc.setFontSize(7); doc.setFont("helvetica", "normal"); doc.setTextColor(...C.text);
          const value = idx === 0 ? trunc(cell, 28) : cell;
          doc.text(value, colX, y + 3.5, idx === 0 ? undefined : { align: "right" });
          colX += widths[idx];
        });
        y += 8;
      });
      y += 4;
    };
    const wrapPdfText = (text: string, maxWidth: number) => {
      const parts = String(text || "").split(/\s+/).filter(Boolean);
      const lines: string[] = [];
      let current = "";
      const pushChunked = (value: string) => {
        let chunk = "";
        for (const ch of value) {
          const next = `${chunk}${ch}`;
          if (chunk && doc.getTextWidth(next) > maxWidth) {
            lines.push(chunk);
            chunk = ch;
          } else {
            chunk = next;
          }
        }
        current = chunk;
      };
      for (const part of parts) {
        const next = current ? `${current} ${part}` : part;
        if (doc.getTextWidth(next) <= maxWidth) {
          current = next;
        } else if (!current) {
          pushChunked(part);
        } else {
          lines.push(current);
          current = "";
          if (doc.getTextWidth(part) <= maxWidth) current = part;
          else pushChunked(part);
        }
      }
      if (current) lines.push(current);
      return lines;
    };

    const ga4m = ga4Metrics as any;

    // ========== HEADER ==========
    paintPage();
    if (reportLogo) doc.addImage(reportLogo, "JPEG", PW - MX - 42, 7, 42, 26.5);

    // Report title
    doc.setFontSize(24);
    doc.setFont("helvetica", "bold");
    doc.setTextColor(...C.text);
    doc.text(trunc(reportName, 45), MX, 22, { maxWidth: CW - 50 });

    // Subtitle
    doc.setFontSize(10);
    doc.setFont("helvetica", "normal");
    doc.setTextColor(...C.textSec);
    doc.text("GA4 Analytics Report", MX, 30);

    // Metadata in a light card
    y = 38;
    if (sections.overview) {
      doc.setFontSize(9); doc.setTextColor(...C.text);
      const metadata = [
        `Client: ${headerClientName}`,
        `Campaign: ${String((campaign as any)?.name || "—")}`,
        `GA4 Property ID: ${provenancePropertyId || provenanceProperty}`,
        `Imported Campaigns: ${headerPropertyCampaigns}`,
        `Imported Campaign Dates: ${overviewGA4ReportingStartDate && overviewGA4ReportingDate ? `${formatReportingDateLabel(overviewGA4ReportingStartDate)} – ${formatReportingDateLabel(overviewGA4ReportingDate)}` : "Not available yet"}`,
      ].map(line => wrapPdfText(line, CW - 12));
      const height = metadata.reduce((sum, lines) => sum + lines.length * 5 + 2, 0) + 10;
      doc.setFillColor(...C.cardBg); doc.roundedRect(MX, y, CW, height, 3, 3, "F");
      for (const lines of metadata) { doc.text(lines, MX + 6, y + 7, { lineHeightFactor: 1.57 }); y += lines.length * 5 + 2; }
      y += 18;
    } else {
    doc.setFillColor(...C.cardBg);
    doc.roundedRect(MX, y, CW, 22, 3, 3, "F");
    doc.setFontSize(8);
    doc.setTextColor(...C.textSec);
    const metaCol1X = MX + 6;
    const metaCol2X = MX + CW / 2;
    doc.text(`Campaign: ${String((campaign as any)?.name || "\u2014")}`, metaCol1X, y + 7);
    doc.text(`Generated: ${new Date().toLocaleDateString()} at ${new Date().toLocaleTimeString()}`, metaCol2X, y + 7);
    if (ga4m?.propertyId) doc.text(`Property: ${String(ga4m?.displayName || ga4m?.propertyName || "")} (${ga4m.propertyId})`, metaCol1X, y + 15);
    if ((campaign as any)?.ga4CampaignFilter) doc.text(`Filter: ${String((campaign as any).ga4CampaignFilter)}`, metaCol2X, y + 15);
    y += 30;
    }

    const provisionalNotice = ga4ProvisionalNotice(ga4DailyResp?.reportingMode);
    if (provisionalNotice && !sections.overview) {
      const lines = doc.splitTextToSize(provisionalNotice, CW);
      doc.text(lines, MX, y);
      y += lines.length * 4 + 5;
    }

    const selectedCustomKpiIds = reportType === "custom" ? new Set((normalizedReportConfig.selectedKpiIds || []).map(String)) : null;
    const selectedCustomBenchmarkIds = reportType === "custom" ? new Set((normalizedReportConfig.selectedBenchmarkIds || []).map(String)) : null;

    // ========== OVERVIEW ==========
    if (sections.overview) {
      const overviewSubsections = customSubsections.overview || {};
      const includeOverviewSummary = reportType !== "custom" || overviewSubsections.summary !== false;
      const includeOverviewRevenue = reportType !== "custom" || overviewSubsections.revenue !== false;
      const includeOverviewSpend = reportType !== "custom" || overviewSubsections.spend !== false;
      const includeOverviewPerformance = reportType !== "custom" || overviewSubsections.performance !== false;
      const includeOverviewCampaignBreakdown = reportType !== "custom" || overviewSubsections.campaignBreakdown !== false;
      const includeOverviewLandingPages = reportType !== "custom" || overviewSubsections.landingPages !== false;
      const includeOverviewConversionEvents = reportType !== "custom" || overviewSubsections.conversionEvents !== false;
      const reportingNotes = [
        ...(["GA4 refresh in progress", "Last GA4 refresh failed", "GA4 update is overdue"].includes(ga4RefreshStatusText) ? [ga4RefreshStatusText] : []),
        ...(overviewVisibleDataUsingLastGoodData ? ["Some Overview data could not refresh. Last successful values remain visible where available; unavailable values are marked."] : []),
      ];
      doc.setFontSize(7); doc.setFont("helvetica", "normal");
      for (const note of reportingNotes) {
        for (const line of wrapPdfText(note, CW)) {
          checkPage(5);
          doc.setFontSize(7); doc.setFont("helvetica", "normal"); doc.setTextColor(...C.textSec);
          doc.text(line, MX, y + 3); y += 4;
        }
        y += 2;
      }
      const spend = Number(financialSpend || 0);
      const rev = Number(financialRevenue || 0);
      const convTot = Number(financialConversions || 0);
      const sess = Number(overviewSummaryTotals?.sessions || 0);
      const users = Number(overviewSummaryTotals?.users || 0);
      const conv = Number(overviewSummaryTotals?.conversions || 0);
      const engRate = normalizeRateToPercent(overviewSummaryEngagementRate);
      const roas = spend > 0 ? (rev / spend) * 100 : 0;
      const roi = spend > 0 ? ((rev - spend) / spend) * 100 : 0;
      const cpa = convTot > 0 ? spend / convTot : 0;
      const cr = overviewSummaryTotals.conversionRate ?? Number.NaN;
      const subheading = (title: string, keepWithNext = 28) => {
        checkPage(10 + keepWithNext);
        doc.setFontSize(10);
        doc.setFont("helvetica", "bold");
        doc.setTextColor(...C.text);
        doc.text(title, MX, y + 5);
        y += 10;
      };
      const metricCards = (items: [string, string][], cols: number, cellH = 24) => {
        const width = (CW - (cols - 1) * 4) / cols;
        for (let i = 0; i < items.length; i += cols) {
          checkPage(cellH + 4);
          for (let c = 0; c < cols && i + c < items.length; c++) {
            const [lbl, val] = items[i + c];
            const cx = MX + c * (width + 4);
            doc.setFillColor(...C.white);
            doc.setDrawColor(...C.cardBorder);
            doc.roundedRect(cx, y, width, cellH, 3, 3, "FD");
            doc.setFontSize(7); doc.setFont("helvetica", "normal"); doc.setTextColor(...C.textTert);
            doc.text(lbl.toUpperCase(), cx + 6, y + 8);
            doc.setFontSize(12); doc.setFont("helvetica", "bold"); doc.setTextColor(...C.text);
            doc.text(val, cx + 6, y + 18);
          }
          y += cellH + 4;
        }
      };
      const sourceRows = (title: string, rows: [string, string][]) => {
        if (rows.length === 0) return;
        checkPage(12 + rows.length * 6);
        doc.setFontSize(7);
        doc.setFont("helvetica", "normal");
        doc.setTextColor(...C.textTert);
        doc.text(`${title} SOURCES`, MX + 2, y + 4);
        y += 8;
        rows.forEach(([label, val]) => {
          doc.setFontSize(7);
          doc.setTextColor(...C.textSec);
          doc.text(trunc(label, 34), MX + 4, y + 3.5);
          doc.setFont("helvetica", "bold");
          doc.setTextColor(...C.text);
          doc.text(val, MX + CW - 4, y + 3.5, { align: "right" });
          doc.setFont("helvetica", "normal");
          y += 6;
        });
        y += 2;
      };

      if (includeOverviewSummary) {
        subheading("Summary");
        metricCards([
          ["Sessions", fN(sess)],
          ["Users", fN(users)],
          ["Conversions", formatConversionCredit(conv)],
          ["Engagement Rate", sess > 0 ? fP(engRate) : "Unavailable"],
          ["Conv. Rate", Number.isFinite(cr) ? fP(cr) : "Unavailable"],
        ], 3);
        y += 2;
      }

      if (includeOverviewRevenue || includeOverviewSpend || includeOverviewPerformance) subheading("Revenue & Financial", 10);
      if (includeOverviewRevenue) {
        subheading("Revenue");
      const revenueCards: [string, string][] = [
        ["Total Revenue", fC(rev)],
      ];
      metricCards(revenueCards, Math.min(revenueCards.length, 3));
      sourceRows("Revenue", [
        ...(ga4HasRevenueMetric ? [["GA4 Revenue", fC(ga4RevenueForFinancials)] as [string, string]] : []),
        ...revenueDisplaySources.map((s: any) => {
          const cfg = typeof s.mappingConfig === "string" ? (() => { try { return JSON.parse(s.mappingConfig); } catch { return null; } })() : s.mappingConfig;
          const isCrm = s.sourceType === "hubspot" || s.sourceType === "salesforce";
          const dateLabel = isCrm && cfg?.dateField && cfg.dateField !== "closedate" && cfg.dateField !== "CloseDate"
            ? ` · ${cfg.dateField === "hs_lastmodifieddate" || cfg.dateField === "LastModifiedDate" ? "Modified Date" : cfg.dateField === "createdate" || cfg.dateField === "CreatedDate" ? "Created Date" : "Close Date"}`
            : "";
          return [revenueSourceDisplayLabel(s) + dateLabel, fC(Number(s.revenue))] as [string, string];
        }),
      ]);
      }

      if (includeOverviewSpend) {
      subheading("Spend");
      metricCards([
        ["Total Spend", financialSpendAvailable ? fC(spend) : "Unavailable"],
      ], 1);
      sourceRows("Spend", spendDisplaySources.map((s: any) => [
        String(s.displayName || spendSourceTypeLabel(s.sourceType)),
        fC(Number(s.spend != null ? s.spend : spend)),
      ] as [string, string]));
      }

      if (includeOverviewRevenue) {
        subheading("Pipeline Proxy");
        metricCards([["Expected Revenue", pipelineProxyLoading || pipelineProxyUnavailable ? "Unavailable"
          : hasPipelineProxy ? fC(Number(pipelineProxyData.totalToDate || 0)) : "Not configured"]], 1);
        if (pipelineProxyConfigured) {
          checkPage(10);
          doc.setFontSize(7); doc.setFont("helvetica", "normal"); doc.setTextColor(...C.textSec);
          doc.text("Pipeline Proxy shows the latest available CRM stage values; excluded from confirmed financial totals.", MX, y + 3);
          y += 10;
        }
      }

      if (includeOverviewPerformance) {
      subheading("Performance");
      metricCards([
        ["Profit", financialSpendAvailable ? fC(rev - spend) : "Unavailable"],
        ["ROAS", !financialSpendAvailable ? "Unavailable" : spend > 0 ? `${Number(financialROAS || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2, useGrouping: false })}x` : "—"],
        ["ROI", !financialSpendAvailable ? "Unavailable" : spend > 0 ? fP(roi) : "—"],
        ["CPA", !financialSpendAvailable ? "Unavailable" : spend >= 0 && convTot > 0 ? fC(cpa) : "—"],
      ], 4);
      y += 2;
      }

      if (includeOverviewCampaignBreakdown) {
        addSimpleTable(
          "Campaign Breakdown",
          ["CAMPAIGN", "SESSIONS", "USERS", "CONVERSIONS", "CONV. RATE", "REVENUE"],
          (Array.isArray(adComparisonChartRows) ? adComparisonChartRows : []).map((c: any) => [
            String(c?.name || "(not set)"),
            fN(Number(c?.sessions || 0)),
            fN(Number(c?.users || 0)),
            formatConversionCredit(Number(c?.conversions || 0)),
            Number.isFinite(c?.conversionRate) ? fP(c.conversionRate) : "Unavailable",
            fC(Number(c?.revenue || 0)),
          ]),
          [52, 22, 20, 28, 26, 36],
          undefined,
          "No campaign breakdown data available for this date range.",
        );
      }

      if (includeOverviewLandingPages) addSimpleTable(
        "Landing Pages",
        ["LANDING PAGE", "SOURCE/MEDIUM", "SESSIONS", "USERS", "CONVERSIONS", "CONV. RATE"],
        (Array.isArray(ga4LandingPages?.rows) ? ga4LandingPages.rows : []).map((r: any) => [
          String(r?.landingPage || "(not set)"),
          `${String(r?.source || "(not set)")}/${String(r?.medium || "(not set)")}`,
          formatNumber(Number(r?.sessions || 0)),
          formatNumber(Number(r?.users || 0)),
          formatConversionCredit(Number(r?.conversions || 0)),
          r?.sessionKeyEventRate == null ? "Unavailable" : formatPercentage(r.sessionKeyEventRate * 100),
        ]),
        [52, 44, 22, 20, 28, 26],
        ga4LandingPages?.meta?.historyLimited
          ? `Data from ${ga4LandingPages.meta.startDate} through ${ga4LandingPages.meta.endDate}. Earlier landing page data is unavailable in GA4.` : undefined,
        "No landing page data is available for the selected campaigns and dates.",
      );

      if (includeOverviewConversionEvents) addSimpleTable(
        "Conversion Events",
        ["EVENT", "CONVERSIONS", "EVENT COUNT", "USERS"],
        (Array.isArray(ga4ConversionEvents?.rows) ? ga4ConversionEvents.rows : []).slice(0, 25).map((r: any) => [
          String(r?.eventName || "(not set)"),
          formatConversionCredit(Number(r?.conversions || 0)),
          r?.eventCount == null ? "Unavailable" : fN(Number(r.eventCount)),
          r?.users == null ? "Unavailable" : fN(Number(r.users)),
        ]),
        [76, 36, 36, 28],
        undefined,
        "No conversion event breakdown available yet for this property/campaign selection."
      );
    }

    // ========== AD COMPARISON ==========
    const renderAdsSection = () => {
    if (sections.ads) {
      sectionTitle("Ad Comparison", C.ads, 24);
      const adsSubsections = customSubsections.ads || {};
      const includeAdsTopCampaigns = reportType !== "custom" || adsSubsections.topCampaigns === true || adsSubsections.summary === true;
      const includeAdsAllCampaigns = reportType === "custom" && adsSubsections.allCampaigns === true;
      const includeAdsBestWorst = reportType !== "custom" || adsSubsections.bestWorst !== false;
      const includeAdsRevenueBreakdown = reportType !== "custom" || adsSubsections.revenueBreakdown !== false;
      const rows = Array.isArray(adComparisonBreakdownAgg) ? adComparisonBreakdownAgg : [];
      const selectedMetric = reportAdComparisonMetric;
      const metricLabels: Record<string, string> = {
        sessions: "Sessions",
        users: "Users",
        conversions: "Conversions",
        revenue: "Revenue",
        conversionRate: "Conversion Rate",
      };
      const fmtMetricValue = (metric: string, value: number) => {
        if ((metric === "users" || metric === "conversionRate") && !Number.isFinite(value)) return "Unavailable";
        if (metric === "revenue") return fC(value);
        if (metric === "conversionRate") return fP(value);
        if (metric === "conversions") return formatConversionCredit(Number(value || 0));
        return fN(value);
      };
      const fmtCardMetricValue = (metric: string, value: number) => {
        if (metric === "conversionRate") return formatGA4AdComparisonCardPct(value);
        return fmtMetricValue(metric, value);
      };
      const comparisonRows = rows.map((row: any) => {
        const nativeRevenue = Number(Number(row?.revenue || 0).toFixed(2));
        return { ...row, revenue: nativeRevenue, revenuePerSession: Number(row?.sessions || 0) > 0 ? nativeRevenue / Number(row.sessions || 0) : 0 };
      });
      const chartSummaryByCampaign = new Map<string, any>();
      for (const row of adComparisonChartRows) {
        const key = String(row?.name || "").toLocaleLowerCase("en-US");
        const current = chartSummaryByCampaign.get(key) || { ...row, sessions: 0, users: 0, conversions: 0, revenue: 0, rankingRevenue: 0 };
        current.sessions += Number(row?.sessions || 0);
        current.users = row.users;
        current.conversions += Number(row?.conversions || 0);
        current.revenue += Number(row?.revenue || 0);
        current.rankingRevenue += row.rankingRevenue ?? row.revenue;
        chartSummaryByCampaign.set(key, current);
      }
      const chartSummaryRows = Array.from(chartSummaryByCampaign.values()).map((row: any) => ({
        ...row,
        conversionRate: row.conversionRate ?? Number.NaN,
      }));
      const sortedByMetric = [...chartSummaryRows].sort((a: any, b: any) =>
        (Number((b as any)?.[selectedMetric] || 0) - Number((a as any)?.[selectedMetric] || 0))
        || String(a?.name || "").localeCompare(String(b?.name || ""), "en", { sensitivity: "base" })
        || String(a?.name || "").localeCompare(String(b?.name || ""), "en", { sensitivity: "variant" }));
      const { rankings } = selectGA4AdComparisonLeaderCards(chartSummaryRows, adComparisonMetric);
      const totalMetric = selectedMetric === "sessions" ? overviewSummaryTotals.sessions : selectedMetric === "users" ? overviewSummaryTotals.users ?? Number.NaN : selectedMetric === "revenue" ? adComparisonChartRevenue : selectedMetric === "conversionRate"
        ? (() => {
            return overviewSummaryTotals.conversionRate ?? Number.NaN;
          })()
        : sortedByMetric.reduce((sum: number, c: any) => sum + Number((c as any)?.[selectedMetric] || 0), 0);
      if (rows.length === 0 && chartSummaryRows.length === 0) {
        doc.setFontSize(10); doc.setTextColor(...C.textSec);
        doc.text("No campaign breakdown data available.", MX + 8, y); y += 12;
      } else {
        const colXs = [MX + 4, MX + 18, MX + 82, MX + 104, MX + 124, MX + 144, MX + CW - 8];

        // Performance rankings
        if (includeAdsBestWorst && chartSummaryRows.length > 1) {
          y += 4; checkPage(58);
          const colW = (CW - 4) / 2;
          rankings.forEach((ranking, index) => {
            const leader = ranking.leaders[0];
            const name = leader ? leader.name.slice(0, 22) + (ranking.leaders.length > 1 ? " + " + (ranking.leaders.length - 1) + " tied" : "") : ranking.unavailableReason;
            const detail = leader ? ranking.metric === "revenue" ? fC(Number(leader.revenue)) + " revenue"
              : formatGA4AdComparisonCardPct(leader.conversionRate) + (ranking.leaders.length === 1 ? " - " + fN(leader.sessions) + " sessions" : " conversion rate") : "Comparison unavailable";
            const color = index === 0 ? C.success : index === 1 ? C.info : C.warning;
            const x = MX + (index % 2) * (colW + 4), cardY = y + Math.floor(index / 2) * 28;
            doc.setFillColor(...C.white); doc.setDrawColor(...color);
            doc.setLineWidth(0.6); doc.roundedRect(x, cardY, colW, 24, 3, 3, "FD"); doc.setLineWidth(0.3);
            doc.setFillColor(...color); doc.circle(x + 8, cardY + 9, 2, "F");
            doc.setFontSize(7); doc.setFont("helvetica", "bold"); doc.setTextColor(...color); doc.text(ranking.title.toUpperCase(), x + 13, cardY + 7);
            doc.setFontSize(8); doc.setTextColor(...C.text); doc.text(name, x + 13, cardY + 14);
            doc.setFontSize(6.5); doc.setFont("helvetica", "normal"); doc.setTextColor(...C.textSec); doc.text(detail, x + 13, cardY + 20);
          });
          y += 60;
          const unitRankings = selectGA4UnitsSoldCards(ga4Breakdown, { campaignId: campaignId || "", propertyId: selectedGA4PropertyId, startDate: String(ga4Breakdown?.startDate || ""), endDate: String(ga4Breakdown?.endDate || ""), campaignNames: chartSummaryRows.map(row => row.name) });
          if (unitRankings.length === 2) {
            const names = unitRankings.map((ranking: any) => doc.splitTextToSize(ranking.names.join(", "), colW - 10) as string[]);
            const cardH = 22 + Math.max(...names.map((lines: string[]) => lines.length)) * 4;
            checkPage(cardH + 10);
            unitRankings.forEach((ranking: any, index: number) => {
              const x = MX + index * (colW + 4);
              doc.setFillColor(...C.white); doc.setDrawColor(...C.cardBorder);
              doc.roundedRect(x, y, colW, cardH, 3, 3, "FD");
              doc.setFontSize(7); doc.setFont("helvetica", "bold"); doc.setTextColor(...C.text);
              doc.text(ranking.title, x + 5, y + 7);
              doc.setFontSize(8); doc.setFont("helvetica", "normal");
              doc.text(names[index], x + 5, y + 13);
              doc.text(`${ranking.units} ${ranking.units === 1 ? "unit" : "units"} sold`, x + 5, y + cardH - 5);
            });
            y += cardH + 5;
            doc.setFontSize(6.5); doc.setTextColor(...C.textSec);
            doc.text("GA4 items purchased - attributed by session campaign", MX + 4, y); y += 6;
          }
        }

        if (includeAdsTopCampaigns) {
          const chartData = sortedByMetric.slice(0, 10).map((row: any) => ({
            name: String(row?.name || row?.campaign || "(not set)"),
            value: Number((row as any)?.[selectedMetric] || 0),
          }));
          if (chartData.length > 0) {
            checkPage(70);
            doc.setFillColor(...C.white); doc.setDrawColor(...C.cardBorder);
            doc.roundedRect(MX, y, CW, 52, 3, 3, "FD");
            doc.setFontSize(8); doc.setFont("helvetica", "bold"); doc.setTextColor(...C.text);
            doc.text(`Top Campaigns by ${metricLabels[selectedMetric] || selectedMetric}`, MX + 6, y + 7);
            const chartX = MX + 40, chartY = y + 15, chartW = CW - 48, chartH = 19;
            const vals = chartData.map((p) => Number(p.value || 0));
            const maxVal = Math.max(...vals, 1);
            const slotW = chartW / Math.max(chartData.length, 1);
            const barW = Math.max(12, Math.min(28, slotW * 0.56));
            doc.setDrawColor(...C.divider); doc.setLineWidth(0.2);
            doc.line(chartX, chartY + chartH, chartX + chartW, chartY + chartH);
            doc.line(chartX, chartY, chartX, chartY + chartH);
            chartData.forEach((p, idx) => {
              const px = chartX + idx * slotW + (slotW - barW) / 2;
              const barH = Number(p.value || 0) > 0 ? Math.max(1, (Number(p.value || 0) / maxVal) * (chartH - 2)) : 0;
              doc.setFillColor(...C.ads);
              if (barH > 0) doc.rect(px, chartY + chartH - barH, barW, barH, "F");
              const labelText = fmtMetricValue(selectedMetric, Number(p.value || 0));
              const labelInsideBar = barH >= 8;
              doc.setFontSize(5.5); doc.setFont("helvetica", "bold");
              doc.setTextColor(...(labelInsideBar ? C.white : C.text));
              doc.text(labelText, px + barW / 2, labelInsideBar ? chartY + chartH - barH + 4 : chartY + chartH - barH - 1.5, { align: "center" });
              const nameLines = doc.splitTextToSize(p.name, Math.max(slotW - 4, 18)).slice(0, 2) as string[];
              if (nameLines.length > 1 && doc.getTextWidth(nameLines[1]) > slotW - 4) {
                nameLines[1] = trunc(nameLines[1], 18);
              }
              doc.setFontSize(5.5); doc.setFont("helvetica", "normal"); doc.setTextColor(...C.text);
              nameLines.forEach((line, lineIdx) => {
                doc.text(line, px + barW / 2, chartY + chartH + 5 + lineIdx * 4, { align: "center" });
              });
            });
            doc.setFontSize(6.5); doc.setFont("helvetica", "normal"); doc.setTextColor(...C.textTert);
            doc.text(fmtMetricValue(selectedMetric, maxVal), chartX + chartW, chartY + 1, { align: "right" });
            y += 58;
          }

          if (selectedMetric === "users") {
            doc.setFontSize(6.5); doc.setFont("helvetica", "normal"); doc.setTextColor(...C.textTert);
            doc.text("Users are distinct within each campaign and period; campaign counts can overlap.", MX + 5, y - 2);
            y += 4;
          }
        }

        // All Campaigns table
        if (includeAdsAllCampaigns) {
          sectionTitle("All Campaigns", C.ads);
          checkPage(14);
          doc.setFillColor(...C.cardBg);
          doc.roundedRect(MX, y, CW, 8, 2, 2, "F");
          doc.setFontSize(6.5); doc.setFont("helvetica", "bold"); doc.setTextColor(...C.textTert);
          doc.text("#", colXs[0], y + 5.5);
          doc.text("CAMPAIGN", colXs[1], y + 5.5);
          doc.text("SESSIONS", colXs[2], y + 5.5);
          doc.text("USERS", colXs[3], y + 5.5);
          doc.text("CONV", colXs[4], y + 5.5);
          doc.text("REVENUE", colXs[5], y + 5.5);
          doc.text("CR", colXs[6], y + 5.5);
          y += 10;
          for (let i = 0; i < comparisonRows.length; i++) {
            checkPage(9);
            const r = comparisonRows[i] as any;
            const s = Number(r?.sessions || 0), u = Number(r?.users);
            const cv = Number(r?.conversions || 0), rv = Number(r?.revenue || 0);
            const rate = s > 0 ? (cv / s) * 100 : 0;
            doc.setDrawColor(...C.divider); doc.setLineWidth(0.2);
            doc.line(MX + 2, y - 1, MX + CW - 2, y - 1);
            doc.setFontSize(8); doc.setFont("helvetica", "normal");
            doc.setTextColor(...C.textSec);
            doc.text(String(i + 1), colXs[0], y + 4);
            doc.setTextColor(...C.text);
            doc.text(trunc(String(r?.name || r?.campaign || "(not set)"), 28), colXs[1], y + 4);
            doc.setTextColor(...C.textSec);
            doc.text(fN(s), colXs[2], y + 4);
            doc.text(Number.isFinite(u) ? fN(u) : "Unavailable", colXs[3], y + 4);
            doc.text(formatConversionCredit(cv), colXs[4], y + 4);
            doc.text(fC(rv), colXs[5], y + 4);
            doc.text(fP(rate), colXs[6], y + 4);
            y += 8;
          }
        }

        if (includeAdsRevenueBreakdown) {
          y += 4;
          const breakdownRows: { label: string; amount: string; muted?: boolean; bold?: boolean }[] = [
            {
              label: "GA4 Revenue (Imported to Date)",
              amount: fC(adComparisonNativeRevenue),
            },
            ...(adComparisonNativeCampaignRevenueRows || []).map(row => ({ label: `GA4 - ${row.name}`, amount: fC(row.revenue) })),
            ...revenueDisplaySources.filter((source: any) => Number(source.revenue) !== 0).map((source: any) => (
                {
                  label: String(source.displayName || source.sourceType || "Source"),
                  amount: fC(Number(source.revenue)),
                }
              )),
            { label: "TOTAL", amount: fC(adComparisonNativeRevenue + revenueDisplaySources.reduce((sum: number, source: any) => sum + Number(source.revenue), 0)), bold: true },
          ];
          const fullSectionHeight = 18 + 10 + breakdownRows.length * 8 + 4;
          if (fullSectionHeight <= 250 && y + fullSectionHeight > 274) {
            addPageFooter();
            doc.addPage();
            paintPage();
            y = 18;
          }
          sectionTitle("Revenue Breakdown", C.ads);
          checkPage(10);
          doc.setFillColor(...C.cardBg);
          doc.roundedRect(MX, y, CW, 8, 2, 2, "F");
          doc.setFontSize(6.5); doc.setFont("helvetica", "bold"); doc.setTextColor(...C.textTert);
          doc.text("SOURCE", MX + 4, y + 5.5);
          doc.text("AMOUNT", MX + CW - 4, y + 5.5, { align: "right" });
          y += 10;
          for (const row of breakdownRows) {
            doc.setFontSize(8); doc.setFont("helvetica", row.bold ? "bold" : "normal");
            const labelLines = doc.splitTextToSize(row.label, CW - doc.getTextWidth(row.amount) - 16) as string[];
            const rowHeight = Math.max(8, labelLines.length * 4 + 4);
            checkPage(rowHeight);
            doc.setDrawColor(...C.divider); doc.setLineWidth(0.2);
            doc.line(MX + 2, y - 1, MX + CW - 2, y - 1);
            doc.setFontSize(8); doc.setFont("helvetica", row.bold ? "bold" : "normal"); doc.setTextColor(...(row.muted ? C.textSec : C.text));
            labelLines.forEach((line, index) => doc.text(line, MX + 4, y + 4 + index * 4));
            doc.text(row.amount, MX + CW - 4, y + 4, { align: "right" });
            y += rowHeight;
          }
        }
      }
      y += 6;
    }
    };

    // ========== INSIGHTS ==========
    const renderInsightsSection = () => {
    if (sections.insights) {
      const insightsSubsections = customSubsections.insights || {};
      const includeInsightsSummaryCards = reportType !== "custom" || insightsSubsections.summaryCards !== false;
      const includeInsightsTrends = reportType !== "custom" || insightsSubsections.trends !== false;
      const includeInsightsDataSummary = reportType !== "custom" || insightsSubsections.dataSummary !== false;
      const includeInsightsActions = reportType !== "custom" || insightsSubsections.actions !== false;
      const insightsOnlyActions = reportType === "custom" && includeInsightsActions && !includeInsightsSummaryCards && !includeInsightsTrends && !includeInsightsDataSummary;
      sectionTitle(insightsOnlyActions ? "What to investigate next" : "Insights", C.insights, 24);
      const items = Array.isArray(insights) ? insights : [];
      const availableDays = Number(insightsRollups?.availableDays || 0);
      const trendMetric = insightsTrendMetric;
      const trendIsRate = trendMetric === "engagementRate";
      const trendIsMoney = trendMetric === "revenue";
      const trendMetricLabels: Record<string, string> = {
        sessions: "Sessions", users: "Users", conversions: "Conversions",
        revenue: "Revenue", pageviews: "Page Views", engagementRate: "Engagement Rate",
      };
      const trendFmtValue = (v: any) => {
        if (v === null) return "Unavailable";
        const n = Number(v || 0);
        if (trendIsMoney) return formatMoney(n);
        if (trendIsRate) return formatPct(n);
        return formatNumber(n);
      };
      const trendFmtDelta = (curVal: number, prevVal: number) => {
        if (prevVal === 0) return "No % baseline";
        const delta = calculateGA4InsightsDeltaPct(curVal, prevVal);
        return `${delta >= 0 ? "+" : ""}${delta.toFixed(1)}%`;
      };
      const trendSorted = [...(insightsTrendMode === "monthly" ? trendsMonthlyRows : trendsDailyRows)].sort((a: any, b: any) => String(a.date).localeCompare(String(b.date)));
      const renderInsightsFreshness = () => {
        checkPage(14);
        doc.setFontSize(7);
        doc.setFont("helvetica", "normal");
        doc.setTextColor(...C.textSec);
        doc.text(ga4ProvisionalNotice(ga4DailyResp?.reportingMode) ? `Data through: ${trendsDataThroughLabel}` : `Completed-day cutoff: ${trendsDataThroughLabel}`, MX + 2, y + 4);
        doc.text(`Reporting timezone: ${trendsReportingTimeZoneLabel}`, MX + 68, y + 4);
        doc.text(`Last refreshed: ${trendsLastRefreshedLabel}`, MX + 2, y + 10);
        y += 14;
      };
      const insightSummaryCards: [string, string][] = [
        ["Spend", overviewFinancialSpendAvailable ? fC(Number(financialSpend || 0)) : "Unavailable"],
        ["Revenue", fC(Number(financialRevenue || 0))],
        ["Profit", overviewFinancialSpendAvailable ? fC(Number(financialRevenue || 0) - Number(financialSpend || 0)) : "Unavailable"],
        ["ROAS", financialSpend > 0 ? `${formatRoasRatio(Number(financialROAS || 0))}x` : "—"],
        ["ROI", financialSpend > 0 ? fP(Number(financialROI || 0)) : "—"],
      ];
      renderInsightsFreshness();
      if (includeInsightsSummaryCards) {
        sectionTitle("Executive Financials", C.insights);
        const financialNoteLines = wrapPdfText(executiveFinancialsDescription, CW - 8);
        checkPage(financialNoteLines.length * 4.5 + 27);
        doc.setFontSize(7); doc.setFont("helvetica", "normal"); doc.setTextColor(...C.textSec);
        for (const line of financialNoteLines) { doc.text(line, MX + 4, y); y += 4.5; }
        y += 3;
        checkPage(24);
        const sumW = (CW - 8) / 3;
        for (let i = 0; i < insightSummaryCards.length; i += 3) {
          checkPage(22);
          for (let c = 0; c < 3 && i + c < insightSummaryCards.length; c++) {
            const [lbl, val] = insightSummaryCards[i + c];
            const cx = MX + c * (sumW + 4);
            doc.setFillColor(...C.white); doc.setDrawColor(...C.cardBorder);
            doc.roundedRect(cx, y, sumW, 18, 3, 3, "FD");
            doc.setFontSize(6.5); doc.setFont("helvetica", "normal"); doc.setTextColor(...C.textTert);
            doc.text(lbl.toUpperCase(), cx + 5, y + 6);
            doc.setFontSize(10); doc.setFont("helvetica", "bold"); doc.setTextColor(...C.text);
            doc.text(trunc(val, 22), cx + 5, y + 13);
          }
          y += 22;
        }
        y += 2;
        const spendSourcesText = spendSourceLabels.length > 0 ? spendSourceLabels.join(", ") : "Not connected";
        const revenueSourcesText = revenueSourceLabels.length > 0 ? revenueSourceLabels.join(", ") : "Not connected";
        const spendSourceLines = wrapPdfText(`Spend: ${spendSourcesText}`, CW - 8);
        const revenueSourceLines = wrapPdfText(`Revenue: ${revenueSourcesText}`, CW - 8);
        checkPage(12 + (spendSourceLines.length + revenueSourceLines.length) * 4.5);
        doc.setFontSize(7); doc.setFont("helvetica", "bold"); doc.setTextColor(...C.textTert);
        doc.text("SOURCES USED", MX + 2, y + 4);
        y += 8;
        doc.setFontSize(7); doc.setFont("helvetica", "normal"); doc.setTextColor(...C.textSec);
        for (const line of spendSourceLines) { doc.text(line, MX + 4, y + 3.5); y += 4.5; }
        for (const line of revenueSourceLines) { doc.text(line, MX + 4, y + 3.5); y += 4.5; }
        y += 3;
      }

      if (includeInsightsTrends) {
        const trendChartData: { date: string; value: number | null; recordedDate?: string; month?: string; partial?: boolean }[] = [];
        if (insightsTrendMode === "daily") {
          trendSorted.filter((r: any) => trendsVisibleDate(String(r.date))).forEach((r: any) => trendChartData.push({
            date: String(r.date || "").slice(5), recordedDate: String(r.date),
            value: trendIsRate ? Number(r[trendMetric] || 0) * 100 : Number(r[trendMetric] || 0),
          }));
        } else if (insightsTrendMode === "monthly") {
          buildGA4InsightsMonthlySeries(trendSorted, trendsRange.endDate, trendMetric).filter(row => row.month >= trendsRange.startDate.slice(0, 7) && row.month <= trendsRange.endDate.slice(0, 7)).forEach(row => {
            const [yr, mo] = row.month.split("-");
            trendChartData.push({ date: `${new Date(Number(yr), Number(mo) - 1).toLocaleString("en-US", { month: "short" })} '${yr.slice(2)}`, value: trendMetric === "users" ? monthlyUsers(row.month) : row.value, month: row.month, partial: row.partial });
          });
        } else {
          const windowDays = insightsTrendMode === "7d" ? 7 : 30;
          for (const row of trendSorted.filter(row => trendsVisibleDate(row.date))) {
            const rollup = buildGA4InsightsCalendarRollup(trendSorted, String(row.date), windowDays);
            if (!rollup.complete) continue;
            const value = trendMetric === "users" ? periodUsers(rollup) : trendIsRate ? rollup.engagementRate : Number((rollup as any)[trendMetric] || 0);
            if (value === null) continue;
            trendChartData.push({ date: String(row.date).slice(5), recordedDate: String(row.date), value: trendIsRate ? value : Number(value.toFixed(2)) });
          }
        }

          doc.setFontSize(7); doc.setFont("helvetica", "normal");
          const trendNoteLines = wrapPdfText(`Displayed history: ${trendsRange.startDate} to ${trendsRange.endDate}. Daily shows recorded values; missing dates are unavailable. 7d/30d require consecutive recorded days. Monthly comparisons require adjacent complete months.`, CW - 8);
          const trendChartAvailable = trendChartData.some(point => point.value !== null);
          sectionTitle("Trends", C.insights, trendNoteLines.length * 4.5 + (trendChartAvailable ? 77 : 14));
          checkPage(trendNoteLines.length * 4.5 + (trendChartAvailable ? 77 : 14));
          doc.setFontSize(7); doc.setFont("helvetica", "normal"); doc.setTextColor(...C.textSec);
          for (const line of trendNoteLines) { doc.text(line, MX + 4, y); y += 4.5; }
        if (trendChartAvailable) {
          y += 3;
          checkPage(74);
          doc.setFillColor(...C.white); doc.setDrawColor(...C.cardBorder);
          doc.roundedRect(MX, y, CW, 44, 3, 3, "FD");
          doc.setFontSize(8); doc.setFont("helvetica", "bold"); doc.setTextColor(...C.text);
          doc.text(`${trendMetricLabels[trendMetric] || trendMetric} · ${insightsTrendMode === "daily" ? "Daily" : insightsTrendMode === "monthly" ? "Monthly" : insightsTrendMode}`, MX + 6, y + 7);
          const chartX = MX + 14, chartY = y + 12, chartW = CW - 22, chartH = 24;
          const vals = trendChartData.map((p) => Number(p.value || 0));
          const maxVal = Math.max(...vals, 1);
          const roughTick = maxVal / 4;
          const yTickStep = roughTick >= 10 ? Math.ceil(roughTick / 10) * 10 : roughTick >= 1 ? Math.ceil(roughTick) : Math.max(0.1, Math.ceil(roughTick * 10) / 10);
          const yAxisMax = yTickStep * 4;
          const yFor = (value: number) => chartY + chartH - (Number(value || 0) / yAxisMax) * chartH;
          const firstChartTime = Date.parse(String(trendChartData[0].recordedDate || ""));
          const chartTimeSpan = Math.max(Date.parse(String(trendChartData.at(-1)?.recordedDate || "")) - firstChartTime, 86400000);
          const xFor = (idx: number) => chartX + ((Date.parse(String(trendChartData[idx].recordedDate)) - firstChartTime) * chartW) / chartTimeSpan;
          doc.setLineWidth(0.2);
          for (let tick = 0; tick <= 4; tick++) {
            const tickValue = tick * yTickStep;
            const py = yFor(tickValue);
            doc.setDrawColor(241, 245, 249);
            doc.line(chartX, py, chartX + chartW, py);
            doc.setFontSize(5.8); doc.setFont("helvetica", "normal"); doc.setTextColor(...C.textTert);
            doc.text(trendFmtValue(tickValue), chartX - 2, py + 1.4, { align: "right" });
          }
          doc.setDrawColor(100, 116, 139);
          doc.line(chartX, chartY + chartH, chartX + chartW, chartY + chartH);
          doc.line(chartX, chartY, chartX, chartY + chartH);
          if (insightsTrendMode === "monthly") {
            const barW = Math.max(4, chartW / Math.max(trendChartData.length * 1.8, 1));
            trendChartData.forEach((p, idx) => {
              if (p.value === null) return;
              const px = chartX + idx * (chartW / Math.max(trendChartData.length, 1)) + 2;
              const barH = (Number(p.value) / yAxisMax) * chartH;
              doc.setFillColor(...(p.partial ? [147, 197, 253] : [59, 130, 246]) as [number, number, number]);
              doc.rect(px, chartY + chartH - barH, barW, barH, "F");
            });
          } else {
            doc.setDrawColor(59, 130, 246); doc.setLineWidth(0.8);
            doc.setFillColor(59, 130, 246);
            trendChartData.forEach((p, idx) => {
              const px = xFor(idx);
              const py = yFor(Number(p.value || 0));
              if (idx > 0 && addGA4InsightsDateDays(String(trendChartData[idx - 1].recordedDate || ""), 1) === p.recordedDate) {
                const prev = trendChartData[idx - 1];
                doc.line(xFor(idx - 1), yFor(Number(prev.value || 0)), px, py);
              }
              doc.circle(px, py, 0.6, "F");
            });
          }
          doc.setFontSize(6.5); doc.setFont("helvetica", "normal"); doc.setTextColor(...C.textTert);
          doc.text(trendChartData[0]?.date || "", chartX, chartY + chartH + 5);
          if (trendChartData.length > 1) doc.text(trendChartData[trendChartData.length - 1]?.date || "", chartX + chartW, chartY + chartH + 5, { align: "right" });
          y += 50;

          const trendRows: string[][] = insightsTrendMode === "daily"
            ? trendSorted.filter(row => trendsVisibleDate(row.date)).slice(insightsDailyShowMore ? -31 : -14).reverse().map((r: any, idx: number) => {
                const curVal = trendIsRate ? Number(r[trendMetric] || 0) * 100 : Number(r[trendMetric] || 0);
                const sortedIdx = trendSorted.findIndex(row => row.date === r.date);
                const previous = sortedIdx > 0 ? trendSorted[sortedIdx - 1] : null;
                const prevRow = previous && addGA4InsightsDateDays(String(previous.date), 1) === String(r.date) ? previous : null;
                const prevVal = prevRow ? (trendIsRate ? Number(prevRow[trendMetric] || 0) * 100 : Number(prevRow[trendMetric] || 0)) : 0;
                return [String(r.date || ""), trendFmtValue(curVal), prevRow ? trendFmtDelta(curVal, prevVal) : "—"];
              })
            : insightsTrendMode === "monthly"
              ? trendChartData.slice().reverse().slice(0, 12).map((row, idx, arr) => {
                  const prev = buildGA4InsightsMonthlySeries(trendSorted, trendsRange.endDate, trendMetric).find(candidate => areGA4InsightsMonthsAdjacent(String(row.month), candidate.month));
                  const previousValue = prev ? trendMetric === "users" ? monthlyUsers(prev.month) : prev.value : null;
                  const comparable = prev && !row.partial && !prev.partial && row.value !== null && previousValue !== null;
                  return [`${row.date}${row.partial ? " (partial)" : ""}`, trendFmtValue(row.value), comparable ? trendFmtDelta(row.value!, previousValue!) : "Not comparable"];
                })
              : (() => {
                  const cur = insightsTrendMode === "7d" ? trendsRollups.last7 : trendsRollups.last30;
                  const prior = insightsTrendMode === "7d" ? trendsRollups.prior7 : trendsRollups.prior30;
                  const getVal = (rollup: any) => trendMetric === "users" ? periodUsers(rollup) : trendMetric === "engagementRate" ? rollup.engagementRate : Number(rollup?.[trendMetric] || 0);
                  const curVal = getVal(cur), priorVal = getVal(prior);
                  return [
                    [`${cur.startDate} to ${cur.endDate}`, cur.complete && curVal !== null ? trendFmtValue(curVal) : "Unavailable", cur.complete && prior.complete && curVal !== null && priorVal !== null ? trendFmtDelta(curVal, priorVal) : "Not comparable"],
                    [`${prior.startDate} to ${prior.endDate}`, prior.complete && priorVal !== null ? trendFmtValue(priorVal) : "Unavailable", prior.complete && priorVal !== null ? "baseline" : "Not comparable"],
                  ];
                })();
          if (trendRows.length > 0) {
            const fullSectionHeight = 10 + trendRows.length * 8 + 4;
            if (fullSectionHeight <= 250 && y + fullSectionHeight > 274) {
              addPageFooter();
              doc.addPage();
              paintPage();
              y = 18;
            }
            checkPage(10);
            doc.setFillColor(...C.cardBg);
            doc.roundedRect(MX, y, CW, 8, 2, 2, "F");
            doc.setFontSize(6.5); doc.setFont("helvetica", "bold"); doc.setTextColor(...C.textTert);
            doc.text("DATE / WINDOW", MX + 4, y + 5.5);
            doc.text(trendMetricLabels[trendMetric] || trendMetric, MX + 100, y + 5.5, { align: "right" });
            doc.text("VS PRIOR", MX + CW - 4, y + 5.5, { align: "right" });
            y += 10;
            for (const row of trendRows) {
              checkPage(8);
              doc.setDrawColor(...C.divider); doc.setLineWidth(0.2);
              doc.line(MX + 2, y - 1, MX + CW - 2, y - 1);
              doc.setFontSize(8); doc.setFont("helvetica", "normal"); doc.setTextColor(...C.text);
              doc.text(trunc(row[0], 34), MX + 4, y + 4);
              doc.text(row[1], MX + 100, y + 4, { align: "right" });
              doc.text(row[2], MX + CW - 4, y + 4, { align: "right" });
              y += 8;
            }
          }

        } else {
          const windowDays = insightsTrendMode === "7d" ? 7 : insightsTrendMode === "30d" ? 30 : null;
          const firstCompleteDate = windowDays ? trendSorted.find(row => buildGA4InsightsCalendarRollup(trendSorted, row.date, windowDays).complete)?.date : null;
          const message = windowDays && !trendChartData.length
            ? `Not enough data for a ${windowDays}-day chart in this month. Each point needs ${windowDays} consecutive days of data.${firstCompleteDate && firstCompleteDate > trendsRange.endDate ? ` The first complete ${windowDays}-day period ends on ${formatReportingDateLabel(firstCompleteDate)}.` : ""}`
            : trendMetric === "users" ? "GA4 Users totals for the selected periods are unavailable." : "No recorded values are available for this chart in the selected period.";
          for (const line of wrapPdfText(message, CW - 8)) { checkPage(5); doc.text(line, MX + 4, y); y += 4.5; }
          y += 4;
        }
        if (insightsTrendMode === "7d" || insightsTrendMode === "30d") {
          const days = insightsTrendMode === "7d" ? 7 : 30;
          const current = days === 7 ? trendsRollups.last7 : trendsRollups.last30;
          const prior = days === 7 ? trendsRollups.prior7 : trendsRollups.prior30;
          if (!current.complete || !prior.complete || (trendMetric === "users" && (periodUsers(current) === null || periodUsers(prior) === null))) {
            const notes = [`Cannot calculate the ${days}-day change.`, `Comparison end date: ${trendsRange.endDate}. Imported history starts: ${trendsImportStartDate}. Data cutoff: ${trendsDataThroughDate}.`];
            const dates = new Set(trendSorted.map(row => String(row.date)));
            for (const [label, window] of [["Selected", current], ["Previous", prior]] as const) {
              const missing: string[][] = [];
              for (let date = window.startDate || ""; date && date <= (window.endDate || ""); date = addGA4InsightsDateDays(date, 1) || "") {
                if (dates.has(date)) continue;
                const last = missing.at(-1);
                if (last && addGA4InsightsDateDays(last[1], 1) === date) last[1] = date;
                else missing.push([date, date]);
              }
              notes.push(`${label} ${days} days: ${window.startDate} to ${window.endDate}. ${missing.length ? `Missing dates in this app: ${missing.map(([start, end]) => start === end ? start : `${start} to ${end}`).join("; ")}.` : trendMetric === "users" && periodUsers(window) === null ? "The GA4 Users total for this exact period is unavailable." : "Complete daily data."}`);
            }
            if (prior.startDate && prior.startDate < trendsImportStartDate) notes.push(`Dates before ${trendsImportStartDate} fall outside this campaign's imported history.`);
            notes.push("Both periods need complete data before a percentage change can be shown. Recorded zero days count as available data.");
            doc.setFontSize(7); doc.setFont("helvetica", "normal"); doc.setTextColor(...C.textSec);
            for (const note of notes) {
              for (const line of wrapPdfText(note, CW - 8)) { checkPage(5); doc.text(line, MX + 4, y); y += 4.5; }
              y += 2;
            }
          }
        }
      }

      if (includeInsightsDataSummary && (breakdownTotals.sessions > 0 || financialRevenue > 0)) {
        sectionTitle("Data Summary", C.insights);
        const renderInsightDataCards = (items: string[][], cols = 4) => {
          const cardW = (CW - (cols - 1) * 4) / cols;
          for (let i = 0; i < items.length; i += cols) {
            checkPage(22);
            for (let c = 0; c < cols && i + c < items.length; c++) {
              const [lbl, val, detail] = items[i + c];
              const cx = MX + c * (cardW + 4);
              doc.setFillColor(...C.white); doc.setDrawColor(...C.cardBorder);
              doc.roundedRect(cx, y, cardW, 18, 3, 3, "FD");
              doc.setFontSize(6.5); doc.setFont("helvetica", "normal"); doc.setTextColor(...C.textTert);
              doc.text(lbl.toUpperCase(), cx + 5, y + 6);
              doc.setFontSize(10); doc.setFont("helvetica", "bold"); doc.setTextColor(...C.text);
              doc.text(trunc(val, 22), cx + 5, y + 12);
              if (detail) {
                doc.setFontSize(6); doc.setFont("helvetica", "normal"); doc.setTextColor(...C.textSec);
                doc.text(trunc(detail, 30), cx + 5, y + 16);
              }
            }
            y += 22;
          }
        };
        const primaryDataCards: string[][] = [
          ...(breakdownTotals.sessions > 0 ? [["Sessions", formatNumber(breakdownTotals.sessions), "Current GA4 total"] as [string, string, string]] : []),
          ...(breakdownTotals.conversions > 0 ? [["Conversions", formatConversionCredit(breakdownTotals.conversions), breakdownTotals.sessions > 0 ? `${(breakdownTotals.conversionRate === null ? 'Unavailable' : formatPct(breakdownTotals.conversionRate))} conversion rate` : ""] as [string, string, string]] : []),
          ...(financialRevenue > 0 ? [["Revenue", formatMoney(financialRevenue), "Total across revenue sources"] as [string, string, string]] : []),
        ];
        const secondaryDataCards: string[][] = [
          ...(financialSpend > 0 ? [["Total Spend", formatMoney(financialSpend), ""] as [string, string, string]] : []),
          ...(financialRevenue > 0 && financialSpend > 0 ? [["Profit", formatMoney(financialRevenue - financialSpend), ""] as [string, string, string]] : []),
          ...(financialROAS > 0 ? [["ROAS", `${formatRoasRatio(financialROAS)}x`, ""] as [string, string, string]] : []),
          ...(financialConversions > 0 && financialSpend > 0 ? [["CPA", formatMoney(financialCPA), ""] as [string, string, string]] : []),
        ];
        if (primaryDataCards.length > 0) renderInsightDataCards(primaryDataCards, 4);
        if (secondaryDataCards.length > 0) renderInsightDataCards(secondaryDataCards, 4);
      }

      if (!insightsOnlyActions) {
        const insightTrackerCards: [string, string, C3][] = [
          ["Total Insights", String(items.length), C.text],
          ["High Priority", String(items.filter((i: any) => i?.severity === "high").length), C.danger],
          ["Needs Attention", String(items.filter((i: any) => i?.severity === "medium").length), C.warning],
        ];
        const trackerW = (CW - 8) / 3;
        checkPage(24);
        for (let i = 0; i < insightTrackerCards.length; i++) {
          const [lbl, val, color] = insightTrackerCards[i];
          const cx = MX + i * (trackerW + 4);
          doc.setFillColor(...C.white); doc.setDrawColor(...C.cardBorder);
          doc.roundedRect(cx, y, trackerW, 18, 3, 3, "FD");
          doc.setFontSize(6.5); doc.setFont("helvetica", "normal"); doc.setTextColor(...C.textTert);
          doc.text(lbl.toUpperCase(), cx + 5, y + 6);
          doc.setFontSize(10); doc.setFont("helvetica", "bold"); doc.setTextColor(...color);
          doc.text(trunc(val, 22), cx + 5, y + 13);
        }
        y += 24;
      }

      if (!includeInsightsActions) {
        y += 4;
      } else if (items.length === 0) {
        doc.setFontSize(10); doc.setTextColor(...C.textSec);
        doc.text("No insights available at this time.", MX + 8, y); y += 12;
      } else {
        const top = items.slice(0, 12);
        if (!insightsOnlyActions) {
          sectionTitle("What to investigate next", C.insights, 24);
        }
        const actionDescLines = wrapPdfText(String(insightsActionDescription || "").replace(/[^\x20-\x7E]/g, " ").trim(), CW - 8);
        if (actionDescLines.length > 0) {
          checkPage(actionDescLines.length * 4.5 + 6);
          doc.setFontSize(8); doc.setFont("helvetica", "normal"); doc.setTextColor(...C.textSec);
          for (const line of actionDescLines) { doc.text(line, MX + 4, y); y += 4.5; }
          y += 3;
        }
        const insightCardTextWidth = CW - 40;
        const groupedTop = INSIGHT_CATEGORY_GROUPS.map((group) => ({
          ...group,
          items: top.filter((i: any) => i.category === group.key),
        })).filter((group) => group.items.length > 0);
        const renderInsightCard = (item: any) => {
          const sev = String((item as any)?.severity || "info").toLowerCase();
          const title = String((item as any)?.title || "");
          const basis = String((item as any)?.dataBasis || "").trim();
          const confidence = String((item as any)?.confidence || "").trim();
          const meta = [basis ? `Basis: ${basis}` : "", confidence ? `Confidence: ${confidence}` : ""].filter(Boolean).join(" | ");
          const desc = trunc(String((item as any)?.description || "").replace(/[^\x20-\x7E]/g, " ").trim(), 500);
          const rec = trunc(String((item as any)?.recommendation || "").replace(/[^\x20-\x7E]/g, " ").trim(), 500);
          const recText = rec ? `Recommended check: ${rec}` : "";

          doc.setFontSize(9); doc.setFont("helvetica", "bold");
          const titleLines = wrapPdfText(title, CW - 60);
          const titleExtraHeight = Math.max(0, titleLines.length - 1) * 4.5;
          doc.setFontSize(8); doc.setFont("helvetica", "normal");
          const metaLines = meta ? wrapPdfText(meta, insightCardTextWidth) : [];
          const descLines = desc ? wrapPdfText(desc, insightCardTextWidth) : [];
          const recLines = recText ? wrapPdfText(recText, insightCardTextWidth) : [];
          const metaL = metaLines.length;
          const descL = descLines.length;
          const recL = recLines.length;
          const ch = 16 + titleExtraHeight + metaL * 4 + (metaL > 0 ? 2 : 0) + descL * 4.5 + (recL > 0 ? recL * 4.5 + 4 : 0) + 4;
          checkPage(ch + 4);

          // Card
          doc.setFillColor(...C.white); doc.setDrawColor(...C.cardBorder);
          doc.roundedRect(MX, y, CW, ch, 3, 3, "FD");

          // Severity indicator (colored left strip)
          const sevCol: C3 = sev === "high" ? C.danger : sev === "positive" ? C.success : sev === "medium" ? C.warning : C.info;
          doc.setFillColor(...sevCol);
          doc.roundedRect(MX, y, 3, ch, 1, 1, "F");

          // Severity pill
          doc.setFontSize(6); doc.setFont("helvetica", "bold");
          const sevText = sev.toUpperCase();
          doc.setFillColor(...sevCol);
          const pillW = Math.max(doc.getTextWidth(sevText) * 1.8 + 4, 14);
          doc.roundedRect(MX + 8, y + 4, pillW, 5, 2, 2, "F");
          doc.setTextColor(...C.white);
          doc.text(sevText, MX + 8 + pillW / 2, y + 7.5, { align: "center" });

          // Title
          doc.setFontSize(9); doc.setFont("helvetica", "bold"); doc.setTextColor(...C.text);
          titleLines.forEach((line, index) => doc.text(line, MX + 8 + pillW + 4, y + 8 + index * 4.5));
          let iy = y + 14 + titleExtraHeight;

          // Evidence metadata
          if (metaL > 0) {
            doc.setFontSize(7); doc.setFont("helvetica", "normal"); doc.setTextColor(...C.textTert);
            for (const l of metaLines) { doc.text(l, MX + 8, iy); iy += 4; }
            iy += 1;
          }
          // Description
          if (desc) {
            doc.setFontSize(8); doc.setFont("helvetica", "normal"); doc.setTextColor(...C.textSec);
            for (const l of descLines) { doc.text(l, MX + 8, iy); iy += 4.5; }
          }
          // Recommendation
          if (rec) {
            iy += 2;
            doc.setFontSize(8); doc.setFont("helvetica", "normal"); doc.setTextColor(...C.textSec);
            for (const l of recLines) { doc.text(l, MX + 8, iy); iy += 4.5; }
          }
          y += ch + 4;
        };
        for (const group of groupedTop) {
          const firstItem = group.items[0];
          doc.setFontSize(9); doc.setFont("helvetica", "bold");
          const firstTitleLines = wrapPdfText(String(firstItem?.title || ""), CW - 60);
          doc.setFontSize(8); doc.setFont("helvetica", "normal");
          const firstMeta = [firstItem?.dataBasis ? `Basis: ${String(firstItem.dataBasis).trim()}` : "", firstItem?.confidence ? `Confidence: ${String(firstItem.confidence).trim()}` : ""].filter(Boolean).join(" | ");
          const firstMetaLines = firstMeta ? wrapPdfText(firstMeta, insightCardTextWidth) : [];
          const firstDescLines = wrapPdfText(trunc(String(firstItem?.description || "").replace(/[^\x20-\x7E]/g, " ").trim(), 500), insightCardTextWidth);
          const firstRec = trunc(String(firstItem?.recommendation || "").replace(/[^\x20-\x7E]/g, " ").trim(), 500);
          const firstRecLines = firstRec ? wrapPdfText(`Recommended check: ${firstRec}`, insightCardTextWidth) : [];
          const firstCardHeight = 16 + Math.max(0, firstTitleLines.length - 1) * 4.5 + firstMetaLines.length * 4 + (firstMetaLines.length > 0 ? 2 : 0) + firstDescLines.length * 4.5 + (firstRecLines.length > 0 ? firstRecLines.length * 4.5 + 4 : 0) + 4;
          checkPage(10 + firstCardHeight + 4);
          doc.setFontSize(8); doc.setFont("helvetica", "bold"); doc.setTextColor(...C.text);
          doc.text(group.label, MX + 4, y);
          y += 6;
          for (const item of group.items) renderInsightCard(item);
        }
        if (items.length > top.length) {
          doc.setFontSize(7); doc.setTextColor(...C.textTert);
          doc.text(`+ ${items.length - top.length} more insights`, MX + 4, y + 2); y += 8;
        }
      }
      y += 4;
    }
    };

    // ========== KPIs ==========
    if (sections.kpis) {
      sectionTitle("Key Performance Indicators", C.kpis, 60);
      doc.setFontSize(7); doc.setFont("helvetica", "normal"); doc.setTextColor(...C.textSec);
      doc.text(`Traffic/rate: ${getGA4KpiReportingWindowLabel("sessions")}.`, MX + 4, y); y += 4;
      doc.text(`Financial: ${getGA4KpiReportingWindowLabel("revenue")}.`, MX + 4, y); y += 7;
      const kpiSubsections = customSubsections.kpis || {};
      const includeKpiTracker = reportType !== "custom";
      const includeKpiItems = reportType !== "custom" || kpiSubsections.items === true;
      const items = (Array.isArray(platformKPIs) ? platformKPIs : []).filter((k: any) => !selectedCustomKpiIds || selectedCustomKpiIds.has(String(k.id)));
      if (kpiListState === "failed") {
        doc.setFontSize(10); doc.setTextColor(...C.danger);
        doc.text("KPI list failed to load — no KPI value is presented as current.", MX + 8, y); y += 12;
      } else if (kpiListState === "stale" && items.length === 0) {
        doc.setFontSize(10); doc.setTextColor(...C.danger);
        doc.text("KPI list refresh failed — the retained empty list is not verified.", MX + 8, y); y += 12;
      } else if (items.length === 0 && !includeKpiTracker) {
        doc.setFontSize(10); doc.setTextColor(...C.textSec);
        doc.text("No KPIs selected for this report.", MX + 8, y); y += 12;
      } else {
        if (includeKpiTracker) {
          checkPage(30);
          const kpiTrackerCards: [string, string][] = [
            ["Total KPIs", String(kpiTracker.total || 0)],
            ["Above Target", String(kpiTracker.above || 0)],
            ["On Track", String(kpiTracker.near || 0)],
            ["Below Target", String(kpiTracker.below || 0)],
            ["Avg. Progress", kpiTracker.scored > 0 ? `${Number(kpiTracker.avgPct || 0).toFixed(1)}%` : "—"],
          ];
          const trackerW = (CW - 8) / 3;
          for (let i = 0; i < kpiTrackerCards.length; i += 3) {
            for (let c = 0; c < 3 && i + c < kpiTrackerCards.length; c++) {
              const [lbl, val] = kpiTrackerCards[i + c];
              const cx = MX + c * (trackerW + 4);
              doc.setFillColor(...C.white); doc.setDrawColor(...C.cardBorder);
              doc.roundedRect(cx, y, trackerW, 18, 3, 3, "FD");
              doc.setFontSize(6.5); doc.setFont("helvetica", "normal"); doc.setTextColor(...C.textTert);
              doc.text(lbl.toUpperCase(), cx + 5, y + 6);
              doc.setFontSize(11); doc.setFont("helvetica", "bold"); doc.setTextColor(...C.text);
              doc.text(val, cx + 5, y + 13);
            }
            y += 22;
          }
          const excluded = kpiTracker.blocked + kpiTracker.insufficient + kpiTracker.unavailable + kpiTracker.stale + kpiTracker.pending;
          if (excluded > 0) {
            doc.setFontSize(7); doc.setFont("helvetica", "normal"); doc.setTextColor(...C.textSec);
            doc.text(`${excluded} KPI${excluded === 1 ? "" : "s"} excluded: blocked, insufficient, unavailable, loading, or last-good/unverified.`, MX + 4, y); y += 7;
          }
          y += 2;
        }
        if (includeKpiItems && items.length === 0) {
          doc.setFontSize(10); doc.setTextColor(...C.textSec);
          doc.text("No KPIs selected for this report.", MX + 8, y); y += 12;
        }
        for (const k of includeKpiItems ? items : []) {
          const consumerState = getKpiConsumerState(k);
          if (!consumerState.eligible) {
            const stateHeight = consumerState.code === "stale" ? 25 : 20;
            checkPage(stateHeight + 4);
            doc.setFillColor(...C.white); doc.setDrawColor(...C.cardBorder);
            doc.roundedRect(MX, y, CW, stateHeight, 3, 3, "FD");
            doc.setFillColor(...C.danger); doc.roundedRect(MX, y, 3, stateHeight, 1, 1, "F");
            doc.setFontSize(9); doc.setFont("helvetica", "bold"); doc.setTextColor(...C.text);
            doc.text(String(k?.name || ""), MX + 8, y + 6);
            doc.setFontSize(7); doc.setFont("helvetica", "normal"); doc.setTextColor(...C.danger);
            doc.text(`${consumerState.label}: ${consumerState.detail}`, MX + 8, y + 12, { maxWidth: CW - 16 });
            doc.setTextColor(...C.textSec);
            doc.text(`Window: ${getGA4KpiReportingWindowLabel(k?.metric, k?.name)}`, MX + 8, y + 17, { maxWidth: CW - 16 });
            if (consumerState.code === "stale") {
              doc.text(`Last-good value (not verified): ${formatNumberByUnit(String(getLiveKpiValue(k) || "0"), String(k?.unit || "%"), true)}`, MX + 8, y + 22);
            }
            y += stateHeight + 4;
            continue;
          }

          const kH = 50;
          checkPage(kH + 5);
          const p = computeKpiProgress(k);
          const t = getKpiEffectiveTarget(k);
          const liveVal = getLiveKpiValue(k);
          const progress = Math.min(p.attainmentPct, 100);
          const statusLabel = p.band === "above" ? "Above Target" : p.band === "near" ? "On Track" : "Below Target";
          const statusCol: C3 = p.band === "above" ? C.success : p.band === "near" ? C.info : C.danger;

          // Card
          doc.setFillColor(...C.white); doc.setDrawColor(...C.cardBorder);
          doc.roundedRect(MX, y, CW, kH, 4, 4, "FD");
          // Accent strip
          doc.setFillColor(...statusCol);
          doc.roundedRect(MX, y, 3, kH, 1, 1, "F");

          // Name
          doc.setFontSize(11); doc.setFont("helvetica", "bold"); doc.setTextColor(...C.text);
          doc.text(String(k?.name || ""), MX + 8, y + 8);

          // Metric pill
          if ((k as any)?.metric) {
            doc.setFillColor(...C.accentBg);
            const ml = String((k as any).metric).toUpperCase();
            const mw = Math.max(doc.getTextWidth(ml) + 6, 18);
            doc.roundedRect(MX + 8, y + 11, mw, 5, 2, 2, "F");
            doc.setFontSize(6); doc.setFont("helvetica", "bold"); doc.setTextColor(...C.accent);
            doc.text(ml, MX + 8 + mw / 2, y + 14.5, { align: "center" });
          }

          // Current / Target in two mini-boxes
          const boxY = y + 19;
          const bw = (CW - 24) / 2;
          // Current
          doc.setFillColor(...C.cardBg);
          doc.roundedRect(MX + 8, boxY, bw, 12, 2, 2, "F");
          doc.setFontSize(6.5); doc.setFont("helvetica", "normal"); doc.setTextColor(...C.textTert);
          doc.text(`CURRENT (${String(k?.unit || "%")})`, MX + 12, boxY + 4);
          doc.setFontSize(10); doc.setFont("helvetica", "bold"); doc.setTextColor(...C.text);
          doc.text(formatNumberByUnit(String(liveVal || "0"), String(k?.unit || "%"), true), MX + 12, boxY + 10);
          // Target
          doc.setFillColor(...C.cardBg);
          doc.roundedRect(MX + 12 + bw, boxY, bw, 12, 2, 2, "F");
          doc.setFontSize(6.5); doc.setFont("helvetica", "normal"); doc.setTextColor(...C.textTert);
          doc.text(`TARGET (${String(k?.unit || "%")})`, MX + 16 + bw, boxY + 4);
          doc.setFontSize(10); doc.setFont("helvetica", "bold"); doc.setTextColor(...C.text);
          doc.text(formatNumberByUnit(String(t.effectiveTarget || ""), String(k?.unit || "%")), MX + 16 + bw, boxY + 10);

          // Progress bar
          const barY = y + 35;
          const barW = CW - 58;
          doc.setFillColor(...C.barBg);
          doc.roundedRect(MX + 8, barY, barW, 5, 2, 2, "F");
          if (progress > 0) {
            doc.setFillColor(...statusCol);
            doc.roundedRect(MX + 8, barY, (barW * progress) / 100, 5, 2, 2, "F");
          }
          // Percentage text
          doc.setFontSize(8); doc.setFont("helvetica", "bold"); doc.setTextColor(...C.text);
          doc.text(`${p.attainmentPct.toFixed(1)}%`, MX + 12 + barW, barY + 4);
          doc.setFontSize(6.5); doc.setFont("helvetica", "normal"); doc.setTextColor(...C.textSec);
          doc.text(`Progress: ${p.fillPct.toFixed(1)}%`, MX + 8, barY + 10);

          // Status badge
          doc.setFillColor(...statusCol);
          const slW = Math.max(doc.getTextWidth(statusLabel) + 8, 28);
          doc.roundedRect(MX + 18 + barW + 18, barY - 1, slW, 7, 3, 3, "F");
          doc.setFontSize(6.5); doc.setFont("helvetica", "bold"); doc.setTextColor(...C.white);
          doc.text(statusLabel, MX + 18 + barW + 18 + slW / 2, barY + 4, { align: "center" });

          y += kH + 5;
        }
      }
      y += 4;
    }

    // ========== BENCHMARKS ==========
    if (sections.benchmarks) {
      sectionTitle("Performance Benchmarks", C.benchmarks, 60);
      const benchmarkSubsections = customSubsections.benchmarks || {};
      const includeBenchmarkTracker = reportType !== "custom";
      const includeBenchmarkItems = reportType !== "custom" || benchmarkSubsections.items === true;
      const items = (Array.isArray(benchmarks) ? benchmarks : []).filter((b: any) => !selectedCustomBenchmarkIds || selectedCustomBenchmarkIds.has(String(b.id)));
      if (items.length === 0 && !includeBenchmarkTracker) {
        doc.setFontSize(10); doc.setTextColor(...C.textSec);
        doc.text("No benchmarks selected for this report.", MX + 8, y); y += 12;
      } else {
        if (includeBenchmarkTracker) {
          checkPage(30);
          const benchmarkTrackerCards: [string, string][] = [
            ["Total Benchmarks", String(benchmarkTracker.total || 0)],
            ["On Track", String(benchmarkTracker.onTrack || 0)],
            ["Needs Attention", String(benchmarkTracker.needsAttention || 0)],
            ["Behind", String(benchmarkTracker.behind || 0)],
            ["Avg. Progress", `${Number(benchmarkTracker.avgPct || 0).toFixed(1)}%`],
          ];
          const trackerW = (CW - 8) / 3;
          for (let i = 0; i < benchmarkTrackerCards.length; i += 3) {
            for (let c = 0; c < 3 && i + c < benchmarkTrackerCards.length; c++) {
              const [lbl, val] = benchmarkTrackerCards[i + c];
              const cx = MX + c * (trackerW + 4);
              doc.setFillColor(...C.white); doc.setDrawColor(...C.cardBorder);
              doc.roundedRect(cx, y, trackerW, 18, 3, 3, "FD");
              doc.setFontSize(6.5); doc.setFont("helvetica", "normal"); doc.setTextColor(...C.textTert);
              doc.text(lbl.toUpperCase(), cx + 5, y + 6);
              doc.setFontSize(11); doc.setFont("helvetica", "bold"); doc.setTextColor(...C.text);
              doc.text(val, cx + 5, y + 13);
            }
            y += 22;
          }
          const excluded = benchmarkTracker.blocked + benchmarkTracker.insufficient + benchmarkTracker.unavailable + benchmarkTracker.stale + benchmarkTracker.pending;
          if (excluded > 0) {
            doc.setFontSize(7); doc.setFont("helvetica", "normal"); doc.setTextColor(...C.textSec);
            doc.text(`${excluded} Benchmark${excluded === 1 ? "" : "s"} excluded: blocked, insufficient, unavailable, loading, or last-good/unverified.`, MX + 4, y); y += 7;
          }
          y += 2;
        }
        if (includeBenchmarkItems && items.length === 0) {
          doc.setFontSize(10); doc.setTextColor(...C.textSec);
          doc.text("No benchmarks selected for this report.", MX + 8, y); y += 12;
        }
        for (const b of includeBenchmarkItems ? items : []) {
          const consumerState = getBenchmarkConsumerState(b);
          if (!consumerState.eligible) {
            const stateHeight = consumerState.code === "stale" ? 25 : 20;
            checkPage(stateHeight + 4);
            doc.setFillColor(...C.white); doc.setDrawColor(...C.cardBorder);
            doc.roundedRect(MX, y, CW, stateHeight, 3, 3, "FD");
            doc.setFillColor(...C.danger); doc.roundedRect(MX, y, 3, stateHeight, 1, 1, "F");
            doc.setFontSize(9); doc.setFont("helvetica", "bold"); doc.setTextColor(...C.text);
            doc.text(String((b as any)?.name || ""), MX + 8, y + 6);
            doc.setFontSize(7); doc.setFont("helvetica", "normal"); doc.setTextColor(...C.danger);
            doc.text(`${consumerState.label}: ${consumerState.detail}`, MX + 8, y + 12, { maxWidth: CW - 16 });
            doc.setTextColor(...C.textSec);
            doc.text(`Window: ${getGA4KpiReportingWindowLabel((b as any)?.metric, (b as any)?.name)}`, MX + 8, y + 17, { maxWidth: CW - 16 });
            if (consumerState.code === "stale") {
              doc.text(`Last-good value (not verified): ${formatBenchmarkValue(getBenchmarkDisplayCurrentValue(b), (b as any)?.unit)}`, MX + 8, y + 22);
            }
            y += stateHeight + 4;
            continue;
          }
          const deps = getMissingDependenciesForMetric(String((b as any)?.metric || ""));
          if (deps.missing.length > 0) {
            checkPage(20);
            doc.setFillColor(...C.white); doc.setDrawColor(...C.cardBorder);
            doc.roundedRect(MX, y, CW, 16, 3, 3, "FD");
            doc.setFillColor(...C.danger); doc.roundedRect(MX, y, 3, 16, 1, 1, "F");
            doc.setFontSize(9); doc.setFont("helvetica", "bold"); doc.setTextColor(...C.text);
            doc.text(String((b as any)?.name || ""), MX + 8, y + 6);
            doc.setFontSize(7); doc.setFont("helvetica", "normal"); doc.setTextColor(...C.danger);
            doc.text(`Blocked \u2014 missing ${deps.missing.join(" + ")}`, MX + 8, y + 12);
            y += 20;
            continue;
          }
          const sufficiency = getBenchmarkDataSufficiency(b);
          if (!sufficiency.sufficient) {
            checkPage(20);
            doc.setFillColor(...C.white); doc.setDrawColor(...C.cardBorder);
            doc.roundedRect(MX, y, CW, 16, 3, 3, "FD");
            doc.setFillColor(...C.warning); doc.roundedRect(MX, y, 3, 16, 1, 1, "F");
            doc.setFontSize(9); doc.setFont("helvetica", "bold"); doc.setTextColor(...C.text);
            doc.text(String((b as any)?.name || ""), MX + 8, y + 6);
            doc.setFontSize(7); doc.setFont("helvetica", "normal"); doc.setTextColor(...C.warning);
            doc.text(`Insufficient data - ${sufficiency.reason || "Needs more data before this Benchmark can be scored."}`, MX + 8, y + 12);
            y += 20;
            continue;
          }

          const bH = 42;
          checkPage(bH + 5);
          const p = computeBenchmarkProgress(b);
          const currentLive = getBenchmarkDisplayCurrentValue(b);
          const progress = Math.min(p.pct, 100);
          const statusLabel = p.status === "on_track" ? "On Track" : p.status === "needs_attention" ? "Needs Attention" : "Behind";
          const statusCol: C3 = p.status === "on_track" ? C.success : p.status === "needs_attention" ? C.warning : C.danger;

          // Card
          doc.setFillColor(...C.white); doc.setDrawColor(...C.cardBorder);
          doc.roundedRect(MX, y, CW, bH, 4, 4, "FD");
          doc.setFillColor(...statusCol);
          doc.roundedRect(MX, y, 3, bH, 1, 1, "F");

          // Name
          doc.setFontSize(11); doc.setFont("helvetica", "bold"); doc.setTextColor(...C.text);
          doc.text(String((b as any)?.name || ""), MX + 8, y + 8);

          // Current / Benchmark boxes
          const bbY = y + 13;
          const bbw = (CW - 24) / 2;
          doc.setFillColor(...C.cardBg); doc.roundedRect(MX + 8, bbY, bbw, 10, 2, 2, "F");
          doc.setFontSize(6.5); doc.setFont("helvetica", "normal"); doc.setTextColor(...C.textTert);
          doc.text(`CURRENT (${String((b as any)?.unit || "%")})`, MX + 12, bbY + 4);
          doc.setFontSize(9); doc.setFont("helvetica", "bold"); doc.setTextColor(...C.text);
          doc.text(formatBenchmarkValue(currentLive, (b as any)?.unit), MX + 12, bbY + 9);

          doc.setFillColor(...C.cardBg); doc.roundedRect(MX + 12 + bbw, bbY, bbw, 10, 2, 2, "F");
          doc.setFontSize(6.5); doc.setFont("helvetica", "normal"); doc.setTextColor(...C.textTert);
          doc.text(`BENCHMARK (${String((b as any)?.unit || "%")})`, MX + 16 + bbw, bbY + 4);
          doc.setFontSize(9); doc.setFont("helvetica", "bold"); doc.setTextColor(...C.text);
          doc.text(formatBenchmarkValue((b as any)?.benchmarkValue || "0", (b as any)?.unit), MX + 16 + bbw, bbY + 9);

          // Progress bar
          const pbarY = y + 28;
          const pbarW = CW - 58;
          doc.setFillColor(...C.barBg); doc.roundedRect(MX + 8, pbarY, pbarW, 5, 2, 2, "F");
          if (progress > 0) {
            doc.setFillColor(...statusCol);
            doc.roundedRect(MX + 8, pbarY, (pbarW * progress) / 100, 5, 2, 2, "F");
          }
          doc.setFontSize(8); doc.setFont("helvetica", "bold"); doc.setTextColor(...C.text);
          doc.text(`${p.pct.toFixed(1)}%`, MX + 12 + pbarW, pbarY + 4);
          doc.setFontSize(6.5); doc.setFont("helvetica", "normal"); doc.setTextColor(...C.textSec);
          doc.text(`Progress: ${Math.min(p.pct, 100).toFixed(1)}%`, MX + 8, pbarY + 10);

          // Status badge
          doc.setFillColor(...statusCol);
          const bslW = Math.max(doc.getTextWidth(statusLabel) + 8, 28);
          doc.roundedRect(MX + 18 + pbarW + 18, pbarY - 1, bslW, 7, 3, 3, "F");
          doc.setFontSize(6.5); doc.setFont("helvetica", "bold"); doc.setTextColor(...C.white);
          doc.text(statusLabel, MX + 18 + pbarW + 18 + bslW / 2, pbarY + 4, { align: "center" });

          y += bH + 5;
        }
      }
      y += 4;
    }

    renderAdsSection();
    renderInsightsSection();

    // Footer on last page
    addPageFooter();
    if (saveFile) await writeReportSaveFile(saveFile, doc.output("blob"));
    else doc.save(filename);
    return true;
  };

  const connectedPropertyCount =
    Number(ga4Connection?.totalConnections || 0) ||
    (Array.isArray(ga4Connection?.connections) ? ga4Connection.connections.length : 0);

  const rateToPercent = (v: number) => normalizeRateToPercent(v);

  // Geographic data query
  const { data: geographicData, isLoading: geoLoading } = useQuery({
    queryKey: ["/api/campaigns", campaignId, "ga4-geographic", dateRange, selectedGA4PropertyId],
    enabled: !insightsValidationReadOnly && !!campaignId && !!ga4Connection?.connected && !!selectedGA4PropertyId,
    staleTime: 0,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    refetchInterval: false,
    refetchIntervalInBackground: false,
    queryFn: async () => {
      const response = await fetch(
        `/api/campaigns/${campaignId}/ga4-geographic?dateRange=${encodeURIComponent(dateRange)}&propertyId=${encodeURIComponent(
          String(selectedGA4PropertyId)
        )}`
      );
      const data = await response.json();

      // Professional platforms show geographic data even during connectivity issues
      return data;
    },
  });

  const timeSeriesData = ga4TimeSeries || [];

  const formatNumber = useCallback((value: number) => {
    return new Intl.NumberFormat('en-US').format(value);
  }, []);

  const formatDuration = (seconds: number) => {
    const minutes = Math.floor(seconds / 60);
    const remainingSeconds = Math.floor(seconds % 60);
    return `${minutes}m ${remainingSeconds}s`;
  };

  const formatPercentage = (value: number) => {
    return `${value.toFixed(1)}%`;
  };

  const kpiTracker = useMemo(() => {
    const items = Array.isArray(platformKPIs) ? platformKPIs : [];
    let scored = 0;
    let above = 0;
    let near = 0;
    let below = 0;
    let blocked = 0;
    let insufficient = 0;
    let unavailable = 0;
    let stale = 0;
    let pending = 0;
    let sumPct = 0;
    const toleranceLabels = new Set<string>();

    for (const kpi of items) {
      const consumerState = getKpiConsumerState(kpi);
      if (consumerState.code === "blocked") blocked += 1;
      else if (consumerState.code === "insufficient_data") insufficient += 1;
      else if (consumerState.code === "stale") stale += 1;
      else if (consumerState.code === "loading" || consumerState.code === "updating") pending += 1;
      else if (consumerState.code === "unavailable" || consumerState.code === "failed") unavailable += 1;
      if (!consumerState.eligible) continue;
      const target = parseFloat(String((kpi as any)?.targetValue || "0"));
      if (!Number.isFinite(target) || target <= 0) continue; // can't score without a target
      const p = computeKpiProgress(kpi);
      scored += 1;
      // Avg. Progress should reflect bounded progress toward target, not be inflated above 100%
      // by over-performing KPIs.
      sumPct += p.fillPct;
      toleranceLabels.add(formatKpiTolerancePolicyLabel(p.policy));
      if (p.band === "above") above += 1;
      else if (p.band === "near") near += 1;
      else below += 1;
    }

    const avgPct = scored > 0 ? sumPct / scored : 0;
    const toleranceLabelList = Array.from(toleranceLabels);
    const toleranceSummary = summarizeKpiToleranceLabels(toleranceLabelList);
    const toleranceTitle = scored > 0
      ? "Different KPI types can use different tolerances."
      : "No scored KPI tolerance available";
    return { total: items.length, scored, above, near, below, blocked, insufficient, unavailable, stale, pending, avgPct, toleranceSummary, toleranceTitle };
    // computeKpiProgress depends on live values; include the main value inputs so the tracker updates correctly.
  }, [platformKPIs, breakdownTotals, ga4Metrics, dailySummedTotals, financialSpend, financialRevenue, financialROI, financialCPA, financialConversions, spendMetricAvailable, revenueMetricAvailable, ga4NoCompletedWindow, ga4RevenueWindowState.sufficiencyReason, kpiListState, kpiTrafficInputState, revenueKpiInputState, spendKpiInputState,
    overviewFinancialRevenue, overviewFinancialSpend, overviewFinancialROI, overviewFinancialCPA, overviewFinancialConversions,
    snapshotRevenueKpiInputState, snapshotSpendKpiInputState, snapshotConversionsKpiInputState]);

  const benchmarkTracker = useMemo(() => {
    const items = Array.isArray(benchmarks) ? benchmarks : [];
    let scored = 0;
    let onTrack = 0;
    let needsAttention = 0;
    let behind = 0;
    let blocked = 0;
    let insufficient = 0;
    let unavailable = 0;
    let stale = 0;
    let pending = 0;
    let sumPct = 0;

    for (const b of items) {
      const consumerState = getBenchmarkConsumerState(b);
      if (consumerState.code === "blocked") blocked += 1;
      else if (consumerState.code === "insufficient_data") insufficient += 1;
      else if (consumerState.code === "stale") stale += 1;
      else if (consumerState.code === "loading" || consumerState.code === "updating") pending += 1;
      else if (consumerState.code === "unavailable" || consumerState.code === "failed") unavailable += 1;
      if (!consumerState.eligible) continue;
      const bench = parseFloat(stripNumberFormatting(String((b as any)?.benchmarkValue || "0")));
      if (!Number.isFinite(bench) || bench <= 0) continue;
      const p = computeBenchmarkProgress(b);
      scored += 1;
      sumPct += Number(p?.pct || 0);
      if (p.status === "on_track") onTrack += 1;
      else if (p.status === "needs_attention") needsAttention += 1;
      else if (p.status === "behind") behind += 1;
    }

    const avgPct = scored > 0 ? sumPct / scored : 0;
    return { total: items.length, scored, onTrack, needsAttention, behind, blocked, insufficient, unavailable, stale, pending, avgPct };
    // benchmark progress depends on the same live inputs used by the individual benchmark cards.
  }, [
    benchmarks,
    breakdownTotals,
    ga4Metrics,
    dailySummedTotals,
    financialRevenue,
    financialSpend,
    financialConversions,
    financialROAS,
    financialROI,
    financialCPA,
    spendMetricAvailable,
    revenueMetricAvailable,
    ga4NoCompletedWindow,
    ga4RevenueWindowState.sufficiencyReason,
    benchmarkListState,
    trafficKpiInputState,
    revenueKpiInputState,
    spendKpiInputState,
    overviewFinancialRevenue, overviewFinancialSpend, overviewFinancialROI, overviewFinancialCPA, overviewFinancialConversions,
    snapshotRevenueKpiInputState, snapshotSpendKpiInputState, snapshotConversionsKpiInputState,
  ]);

  const insightsRollupRows = activeTab === "insights" || activeTab === "reports" ? ga4InsightsTimeSeries : ga4TimeSeries;
  const insightsRollupCutoff = activeTab === "insights" || activeTab === "reports" ? trendsDataThroughDate : ga4DailyDataThroughDate;
  const insightsRollups = useMemo(
    () => buildGA4InsightsRollups(insightsRollupRows, insightsRollupCutoff),
    [insightsRollupRows, insightsRollupCutoff],
  );
  const insightsDataSummaryTotals = insightsRollups.last30;
  const dataSummaryHistoryTotals = (ga4InsightsDailyResp as any)?.overviewTotals;
  const dataSummaryHistoryStartDate = String((ga4InsightsDailyResp as any)?.overviewStartDate || "");
  const dataSummaryHistoryEndDate = String((ga4InsightsDailyResp as any)?.dataThroughDate || "");
  const dataSummaryHistorySessions = Number(dataSummaryHistoryTotals?.sessions);
  const dataSummaryHistoryConversions = Number(dataSummaryHistoryTotals?.conversions);
  const dataSummaryHistoryConversionRate = typeof dataSummaryHistoryTotals?.conversionRate === "number" &&
    Number.isFinite(dataSummaryHistoryTotals.conversionRate) && dataSummaryHistoryTotals.conversionRate >= 0 && dataSummaryHistoryTotals.conversionRate <= 100
    ? dataSummaryHistoryTotals.conversionRate : null;
  const dataSummaryHistoryAvailable = ga4InsightsDailyResp !== undefined &&
    dataSummaryHistoryTotals?.sessions != null && dataSummaryHistoryTotals?.conversions != null &&
    /^\d{4}-\d{2}-\d{2}$/.test(dataSummaryHistoryStartDate) && /^\d{4}-\d{2}-\d{2}$/.test(dataSummaryHistoryEndDate) &&
    dataSummaryHistoryStartDate <= dataSummaryHistoryEndDate &&
    Number.isFinite(dataSummaryHistorySessions) && dataSummaryHistorySessions >= 0 &&
    Number.isFinite(dataSummaryHistoryConversions) && dataSummaryHistoryConversions >= 0 &&
    (dataSummaryHistorySessions > 0 || dataSummaryHistoryConversions > 0 ||
      ga4InsightsTimeSeries.some((row) => row.date >= dataSummaryHistoryStartDate && row.date <= dataSummaryHistoryEndDate));
  // --- Channel analysis for data-driven recommendations ---
  const insightsChannelBreakdown = activeTab === "reports" ? reportInsightsBreakdown : ga4Breakdown;
  const insightsChannelPlaceholder = activeTab === "reports" ? false : breakdownPlaceholder;
  const channelAnalysis = useMemo(() => {
    const breakdownRows = !insightsChannelPlaceholder && Array.isArray(insightsChannelBreakdown?.rows) ? insightsChannelBreakdown.rows : [];
    const rows = activeTab === "insights" || activeTab === "reports"
      ? filterGA4InsightsBreakdownRowsToImportedDates(
          breakdownRows,
          ga4InsightsTimeSeries,
          insightsDataSummaryTotals.startDate,
          insightsDataSummaryTotals.endDate,
        )
      : breakdownRows;
    if (rows.length === 0) return null;

    const byChannel = new Map<string, { label: string; sessions: number; conversions: number; revenue: number }>();
    let totalSessions = 0;
    let totalConversions = 0;
    let totalRevenue = 0;

    for (const r of rows) {
      const source = String((r as any)?.source || "(direct)").trim();
      const medium = String((r as any)?.medium || "(none)").trim();
      const label = `${source} / ${medium}`;
      const existing = byChannel.get(label) || { label, sessions: 0, conversions: 0, revenue: 0 };
      const s = Number((r as any)?.sessions || 0);
      const c = Number((r as any)?.conversions || 0);
      const rev = Number((r as any)?.revenue || 0);
      existing.sessions += s;
      existing.conversions += c;
      existing.revenue += rev;
      totalSessions += s;
      totalConversions += c;
      totalRevenue += rev;
      byChannel.set(label, existing);
    }

    const channels = Array.from(byChannel.values());

    const bySessionsDesc = [...channels].sort((a, b) => b.sessions - a.sessions);
    const topSessionChannel = bySessionsDesc[0] || null;
    const topSessionShare = totalSessions > 0 && topSessionChannel
      ? (topSessionChannel.sessions / totalSessions * 100)
      : 0;

    const byRevenueDesc = [...channels].sort((a, b) => b.revenue - a.revenue);
    const topRevenueChannel = totalRevenue > 0 ? byRevenueDesc[0] || null : null;
    const topRevenueShare = totalRevenue > 0 && topRevenueChannel
      ? (topRevenueChannel.revenue / totalRevenue * 100)
      : 0;

    // The saved attribution rows have no exact-period native session conversion rates.
    // Keep other channel context, but never rank rates using conversion-event counts.
    const lowestCRChannel = null as { label: string; cr: number } | null;

    return {
      totalSessions,
      totalConversions,
      totalRevenue,
      topSessionChannel,
      topSessionShare,
      topRevenueChannel,
      topRevenueShare,
      lowestCRChannel,
      channelCount: channels.length,
      channels: bySessionsDesc,
    };
  }, [activeTab, insightsChannelBreakdown, insightsChannelPlaceholder, ga4InsightsTimeSeries, insightsDataSummaryTotals.startDate, insightsDataSummaryTotals.endDate]);

  const insightsChannelBreakdownMatchesDaily =
    ga4InsightsDailyResp !== undefined &&
    channelAnalysis !== null &&
    String((insightsChannelBreakdown as any)?.startDate || "") === String(insightsDataSummaryTotals.startDate || "") &&
    String((insightsChannelBreakdown as any)?.endDate || "") === String(insightsDataSummaryTotals.endDate || "") &&
    String((insightsChannelBreakdown as any)?.meta?.propertyId || "").replace(/^properties\//, "") === selectedGA4PropertyId.replace(/^properties\//, "") &&
    String((insightsChannelBreakdown as any)?.meta?.currencyCode || "").toUpperCase() === campaignCurrency &&
    channelAnalysis.totalSessions === insightsDataSummaryTotals.sessions &&
    Math.abs(channelAnalysis.totalRevenue - insightsDataSummaryTotals.revenue) < 0.005 &&
    conversionCreditsMatch(channelAnalysis.totalConversions, insightsDataSummaryTotals.conversions, Math.max(1, ga4InsightsTimeSeries.length + channelAnalysis.channelCount));
  const dataSummaryChannelAnalysis = insightsChannelBreakdownMatchesDaily ? channelAnalysis : null;
  const recommendationChannelAnalysis = (activeTab === "reports" ? reportInsightsBreakdownError : breakdownError) ? null : dataSummaryChannelAnalysis;
  const insightsInitialLoading =
    activeTab === "insights" && (
      campaignLoading ||
      ga4ConnLoading ||
      kpiListState === "loading" ||
      benchmarkListState === "loading" ||
      trafficKpiInputState === "loading" ||
      revenueKpiInputState === "loading" ||
      spendKpiInputState === "loading" ||
      (ga4InsightsDailyLoading && ga4InsightsDailyResp === undefined) ||
      (breakdownLoading && ga4Breakdown === undefined) ||
      kpiAnalyticsQueries.some((query: any) => query?.isLoading && query?.data === undefined) ||
      benchmarkAnalyticsQueries.some((query: any) => query?.isLoading && query?.data === undefined)
    );


  const INSIGHT_CATEGORY_GROUPS = [
    { key: "setup", label: "Data setup issues" },
    { key: "targets", label: "Targets off track" },
    { key: "trends", label: "Trend signals" },
    { key: "finance", label: "Revenue and spend checks" },
    { key: "context", label: "Informational context" },
  ] as const;
  type InsightCategory = typeof INSIGHT_CATEGORY_GROUPS[number]["key"];
  type InsightConfidence = "High" | "Medium" | "Low";

  type InsightItem = {
    id: string;
    category?: InsightCategory;
    dataBasis?: string;
    confidence?: InsightConfidence;
    severity: "high" | "medium" | "low";
    title: string;
    description: string;
    recommendation?: string;
  };

  const getInsightCategory = (item: Pick<InsightItem, "id">): InsightCategory => {
    const id = String(item.id || "");
    if (
      id.startsWith("integrity:") ||
      id === "financial:ga4_to_date_unavailable" ||
      id === "financial:revenue_missing" ||
      id === "financial:spend_missing"
    ) return "setup";
    if (id.startsWith("kpi:") || id.startsWith("bench:")) return "targets";
    if (
      id.startsWith("anomaly:") ||
      id.startsWith("positive:sessions:") ||
      id.startsWith("positive:revenue:") ||
      id.startsWith("positive:conversions:")
    ) return "trends";
    if (
      id.startsWith("financial:")
    ) return "finance";
    return "context";
  };

  const getInsightDataBasis = (item: Pick<InsightItem, "id">): string => {
    const id = String(item.id || "");
    if (id === "integrity:target_period_mismatch") return "Saved target period + current-value reporting window";
    if (id === "integrity:targets_unverified") return "Required source state + saved KPI/Benchmark configuration";
    if (id === "integrity:target_lists_unverified") return "Campaign-scoped KPI/Benchmark list requests";
    if (id.startsWith("integrity:kpi")) return "Saved KPI configuration";
    if (id.startsWith("integrity:bench")) return "Saved Benchmark configuration";
    if (id === "financial:ga4_to_date_unavailable" || id === "financial:ga4_to_date_stale") return "GA4 imported-window totals";
    if (id === "financial:revenue_missing" || id === "financial:spend_missing") return "Source configuration";
    if (id === "financial:negative_revenue") return "GA4 native + imported revenue sources available to this campaign";
    if (id.startsWith("financial:")) return "Connected-source revenue/spend totals";
    if (id.startsWith("kpi:") || id.startsWith("positive:kpi:")) return "Saved KPI target + current values";
    if (id.startsWith("bench:")) return "Saved Benchmark + current values";
    if (id === "info:top_channel") return "GA4 campaign breakdown";
    if (id.startsWith("anomaly:") || id.startsWith("positive:sessions:") || id.startsWith("positive:revenue:") || id.startsWith("positive:conversions:")) {
      return ga4ProvisionalNotice(ga4DailyResp?.reportingMode) ? "GA4 recorded daily history; missing dates are unavailable" : "GA4 recorded completed daily history; missing dates are unavailable";
    }
    if (id === "integrity:analytics_history_primary_property_only") return "KPI/Benchmark snapshot history + selected property";
    return "Current campaign data";
  };

  const getInsightConfidence = (item: Pick<InsightItem, "id">): InsightConfidence => {
    const id = String(item.id || "");
    if (
      id.startsWith("integrity:") ||
      id === "financial:ga4_to_date_unavailable" ||
      id === "financial:ga4_to_date_stale" ||
      id === "financial:revenue_missing" ||
      id === "financial:spend_missing" ||
      id === "anomaly:not-enough-history"
    ) return "High";
    if (id.includes(":3d")) return "Low";
    if (id.startsWith("anomaly:") || id.startsWith("positive:sessions:") || id.startsWith("positive:revenue:") || id.startsWith("positive:conversions:")) return "Medium";
    if (id.startsWith("kpi:") || id.startsWith("bench:") || id.startsWith("positive:kpi:")) return "Medium";
    if (id.startsWith("financial:")) return "High";
    return "Medium";
  };

  const findingsDailyRows = trendsDailyRows;
  const findingsRollups = useMemo(
    () => buildGA4InsightsRollups(findingsDailyRows, trendsDataThroughDate),
    [findingsDailyRows, trendsDataThroughDate],
  );
  const schedulerSynchronizedTrafficState: GA4KpiInputState =
    ga4DailyResp !== undefined && !ga4Error && !ga4ConnectionError && kpiTrafficInputState !== "updating" && (ga4DailyResp as any)?.refreshIsStale === true
      ? "ready"
      : kpiTrafficInputState;
  const schedulerSynchronizedConversionsState: GA4KpiInputState =
    schedulerSynchronizedTrafficState === "ready" &&
    financialConversionsKpiInputState === "stale" &&
    ga4FinancialTotalsSource === dailySummedTotals
      ? "ready"
      : financialConversionsKpiInputState;
  const getFindingKpiConsumerState = (kpi: any) => {
    const deps = getMissingDependenciesForMetric(String(kpi?.metric || kpi?.name || ""));
    const sufficiency = getKpiDataSufficiency(kpi);
    return resolveGA4KpiConsumerState({
      metric: kpi?.metric,
      name: kpi?.name,
      listState: kpiListState,
      trafficState: schedulerSynchronizedTrafficState,
      revenueState: snapshotRevenueKpiInputState,
      spendState: snapshotSpendKpiInputState,
      financialConversionsState: snapshotConversionsKpiInputState,
      missingDependencies: deps.missing,
      sufficiencyReason: sufficiency.sufficient ? null : sufficiency.reason || "Required denominator data is not available.",
    });
  };
  const getFindingBenchmarkConsumerState = (benchmark: any) => {
    const deps = getMissingDependenciesForMetric(String(benchmark?.metric || benchmark?.name || ""));
    const sufficiency = getBenchmarkDataSufficiency(benchmark);
    return resolveGA4KpiConsumerState({
      metric: benchmark?.metric,
      name: benchmark?.name,
      listState: benchmarkListState,
      trafficState: schedulerSynchronizedTrafficState,
      revenueState: snapshotRevenueKpiInputState,
      spendState: snapshotSpendKpiInputState,
      financialConversionsState: snapshotConversionsKpiInputState,
      missingDependencies: deps.missing,
      sufficiencyReason: sufficiency.sufficient ? null : sufficiency.reason || "Required denominator data is not available.",
      entityLabel: "Benchmark",
    });
  };
  const insights = useMemo<InsightItem[]>(() => {
    const out: InsightItem[] = [];
    const findingRollups = findingsRollups;
    const findingChannelAnalysis = recommendationChannelAnalysis &&
      findingRollups.last30.sessions === insightsDataSummaryTotals.sessions &&
      conversionCreditsMatch(findingRollups.last30.conversions, insightsDataSummaryTotals.conversions, Math.max(1, ga4InsightsTimeSeries.length))
      ? recommendationChannelAnalysis : null;
    const hasNativeAndImportedRevenue = revenueKpiInputState === "ready" && ga4HasRevenueMetric && Number(importedRevenueForFinancials || 0) > 0;

    // 0) Executive financial integrity checks (to-date / lifetime)
    // These should update immediately when a user imports Spend/Revenue, even if no KPIs/Benchmarks exist yet.
    const toDateRangeLabel = financialWindowDescription || "source-to-date inputs";

    if (ga4InsightsDailyError && ga4InsightsDailyResp === undefined) {
      out.push({
        id: "integrity:daily_history_unavailable",
        severity: "high",
        title: "GA4 trend history is unavailable",
        description: "The campaign/property-scoped daily-history request failed. Trend comparisons and recommendations are withheld rather than treating the failure as zero or insufficient history.",
        recommendation: "Refresh the tab or reconnect the selected GA4 property before acting on trend signals.",
      });
    }

    const unverifiedTargetLists = [
      ...(kpiListState === "failed" || (kpiListState === "stale" && platformKPIs.length === 0) ? ["KPI"] : []),
      ...(benchmarkListState === "failed" || (benchmarkListState === "stale" && benchmarks.length === 0) ? ["Benchmark"] : []),
    ];
    if (unverifiedTargetLists.length > 0) {
      const targetListLabel = unverifiedTargetLists.join(" and ");
      out.push({
        id: "integrity:target_lists_unverified",
        severity: "high",
        title: `${targetListLabel} list${unverifiedTargetLists.length > 1 ? "s" : ""} could not be verified`,
        description: `The campaign-scoped ${targetListLabel} list request${unverifiedTargetLists.length > 1 ? "s" : ""} failed without verified current rows. Saved targets may exist, so related performance findings are withheld rather than assuming no targets are configured.`,
        recommendation: "Refresh Insights and confirm the affected KPI or Benchmark list loads before acting on target performance.",
      });
    }

    if (!insightsAnalyticsHistoryMatchesSelectedProperty && (platformKPIs.length > 0 || benchmarks.length > 0)) {
      out.push({
        id: "integrity:analytics_history_primary_property_only",
        severity: "medium",
        title: "KPI and Benchmark history is withheld for this property",
        description: "Current KPI and Benchmark evaluations use the selected property, but their stored trend snapshots are recorded for the campaign's primary GA4 property. Streak and historical-trend context is withheld to prevent cross-property comparisons.",
        recommendation: "Use the primary GA4 property to review KPI and Benchmark history, or rely on the selected property's current values and GA4 daily Trends.",
      });
    }

    // 0a) Data integrity alerts for blocked KPIs/Benchmarks (missing spend/revenue inputs)
    const blockedKpis = (Array.isArray(platformKPIs) ? platformKPIs : [])
      .map((k: any) => {
        const metricKey = String((k as any)?.metric || (k as any)?.name || "");
        const deps = getMissingDependenciesForMetric(metricKey);
        return getFindingKpiConsumerState(k).code === "blocked" ? { k, missing: deps.missing } : null;
      })
      .filter(Boolean) as Array<{ k: any; missing: Array<"Spend" | "Revenue"> }>;

    const unverifiedKpis = (Array.isArray(platformKPIs) ? platformKPIs : [])
      .map((k: any) => ({ k, consumerState: getFindingKpiConsumerState(k) }))
      .filter(({ consumerState }) => !consumerState.eligible && consumerState.code !== "blocked");

    const blockedBenchmarks = (Array.isArray(benchmarks) ? benchmarks : [])
      .map((b: any) => {
        const metricKey = String((b as any)?.metric || "");
        const deps = getMissingDependenciesForMetric(metricKey);
        return getFindingBenchmarkConsumerState(b).code === "blocked" ? { b, missing: deps.missing } : null;
      })
      .filter(Boolean) as Array<{ b: any; missing: Array<"Spend" | "Revenue"> }>;

    const unverifiedBenchmarks = (Array.isArray(benchmarks) ? benchmarks : [])
      .map((b: any) => ({ b, consumerState: getFindingBenchmarkConsumerState(b) }))
      .filter(({ consumerState }) => !consumerState.eligible && consumerState.code !== "blocked");

    const invalidKpis = (Array.isArray(platformKPIs) ? platformKPIs : [])
      .map((k: any) => {
        const reason = getInvalidKpiConfigReason(k);
        return reason ? { k, reason } : null;
      })
      .filter(Boolean) as Array<{ k: any; reason: string }>;

    const invalidBenchmarks = (Array.isArray(benchmarks) ? benchmarks : [])
      .map((b: any) => {
        const reason = getInvalidBenchmarkConfigReason(b);
        return reason ? { b, reason } : null;
      })
      .filter(Boolean) as Array<{ b: any; reason: string }>;

    const periodMismatchKpis = (Array.isArray(platformKPIs) ? platformKPIs : []).filter((k: any) =>
      getFindingKpiConsumerState(k).eligible &&
      !getInvalidKpiConfigReason(k) &&
      !getKpiInsightPeriodCompatibility(k).comparable
    );
    const periodMismatchBenchmarks = (Array.isArray(benchmarks) ? benchmarks : []).filter((b: any) =>
      getFindingBenchmarkConsumerState(b).eligible &&
      !getInvalidBenchmarkConfigReason(b) &&
      !getBenchmarkInsightPeriodCompatibility(b).comparable
    );
    const periodMismatchCount = periodMismatchKpis.length + periodMismatchBenchmarks.length;
    const periodMismatchLabels = [
      ...periodMismatchKpis.map((k: any) => `${String(k?.name || k?.metric || "KPI")} (target ${String(k?.targetValue ?? "not set")})`),
      ...periodMismatchBenchmarks.map((b: any) => `${String(b?.name || b?.metric || "Benchmark")} (benchmark ${String(b?.benchmarkValue ?? "not set")})`),
    ];
    if (periodMismatchCount > 0) {
      out.push({
        id: "integrity:target_period_mismatch",
        severity: "medium",
        title: "Target reporting periods need review",
        description: `${periodMismatchCount} verified saved target${periodMismatchCount === 1 ? "" : "s"} are not evaluated because their saved periods do not match the reporting windows of their current values. Affected: ${periodMismatchLabels.join(", ")}.`,
        recommendation: "Review each affected target period and compare it only with a value calculated for the same period.",
      });
    }

    for (const item of blockedKpis) {
      const name = String(item.k?.name || item.k?.metric || "KPI");
      const missingLabel = item.missing.join(" + ");
      out.push({
        id: `integrity:kpi_blocked:${String(item.k?.id || name)}`,
        severity: "high",
        title: `KPI paused: missing ${missingLabel}`,
        description: `"${name}" cannot be evaluated because ${missingLabel} is not connected for this campaign. Showing 0 would be misleading, so this KPI is marked Blocked until inputs are restored.`,
        recommendation:
          item.missing.includes("Revenue") && item.missing.includes("Spend")
            ? "Add both Spend and Revenue sources to resume KPI evaluation."
            : item.missing.includes("Revenue")
              ? "Add a GA4 revenue metric (if available) or import revenue (HubSpot/Sheets/CSV) to resume KPI evaluation."
              : "Add spend-to-date to resume KPI evaluation.",
      });
    }


    const unverifiedTargets = [
      ...unverifiedKpis.map(({ k, consumerState }) => ({ name: String(k?.name || k?.metric || "KPI"), consumerState })),
      ...unverifiedBenchmarks.map(({ b, consumerState }) => ({ name: String(b?.name || b?.metric || "Benchmark"), consumerState })),
    ];
    if (unverifiedTargets.length > 0) {
      const affectedNames = Array.from(new Set(unverifiedTargets.map(({ name }) => name)));
      const reasons = Array.from(new Set(unverifiedTargets.map(({ consumerState }) => consumerState.detail)));
      const hasUnavailableInput = unverifiedTargets.some(({ consumerState }) => consumerState.code === "failed" || consumerState.code === "unavailable");
      out.push({
        id: "integrity:targets_unverified",
        severity: hasUnavailableInput ? "high" : "medium",
        title: `${unverifiedTargets.length} saved target evaluation${unverifiedTargets.length === 1 ? "" : "s"} withheld`,
        description: `${reasons.join(" ")} Affected saved targets: ${affectedNames.join(", ")}. No KPI or Benchmark performance conclusion is generated from these values.`,
        recommendation: "Resolve the stated data condition, then refresh Insights before using these targets for decisions.",
      });
    }
    for (const item of blockedBenchmarks) {
      const name = String(item.b?.name || item.b?.metric || "Benchmark");
      const missingLabel = item.missing.join(" + ");
      out.push({
        id: `integrity:bench_blocked:${String(item.b?.id || name)}`,
        severity: "high",
        title: `Benchmark paused: missing ${missingLabel}`,
        description: `"${name}" cannot be evaluated because ${missingLabel} is not connected for this campaign. Restore inputs to resume accurate benchmark tracking.`,
        recommendation:
          item.missing.includes("Revenue") && item.missing.includes("Spend")
            ? "Add both Spend and Revenue sources to resume benchmark tracking."
            : item.missing.includes("Revenue")
              ? "Add a GA4 revenue metric (if available) or import revenue to resume benchmark tracking."
              : "Add spend-to-date to resume benchmark tracking.",
      });
    }


    for (const item of invalidKpis) {
      const name = String(item.k?.name || item.k?.metric || "KPI");
      out.push({
        id: `integrity:kpi_invalid_config:${String(item.k?.id || name)}`,
        severity: "high",
        title: `KPI configuration needs review: ${name}`,
        description: `"${name}" cannot be evaluated reliably. ${item.reason} This KPI is not used for saved-target guidance until the saved target is corrected.`,
        recommendation: "Edit the KPI target, then recheck Insights before making budget, creative, or landing-page decisions from this KPI.",
      });
    }

    for (const item of invalidBenchmarks) {
      const name = String(item.b?.name || getBenchmarkMetricLabel(String(item.b?.metric || ""), "Benchmark"));
      out.push({
        id: `integrity:bench_invalid_config:${String(item.b?.id || name)}`,
        severity: "high",
        title: `Benchmark configuration needs review: ${name}`,
        description: `"${name}" cannot be evaluated reliably. ${item.reason} This Benchmark is not used for behind-benchmark guidance until the saved benchmark value is corrected.`,
        recommendation: "Edit the Benchmark value, then recheck Insights before making budget, creative, or landing-page decisions from this Benchmark.",
      });
    }

    // 0b) Executive financial integrity checks for connected-source totals.
    // These should update immediately when a user imports Spend/Revenue, even if no KPIs/Benchmarks exist yet.
    // IMPORTANT: distinguish "missing configuration" from true zeros (enterprise-grade reliability).
    if (ga4ToDateError) {
      out.push({
        id: ga4ToDateResp === undefined ? "financial:ga4_to_date_unavailable" : "financial:ga4_to_date_stale",
        severity: ga4ToDateResp === undefined ? "high" : "medium",
        title: ga4ToDateResp === undefined ? "GA4 imported-window totals are unavailable" : "GA4 imported-window totals are stale",
        description: ga4ToDateResp === undefined
          ? "We couldn’t fetch GA4 totals from the saved import date for this campaign/property, so revenue/conversion-based executive metrics are unavailable."
          : "The latest GA4 imported-window refresh failed. Last-good values remain visible, but financial performance conclusions are withheld until refresh succeeds.",
        recommendation: "Reconnect GA4 for this campaign, then refresh. If the issue persists, verify OAuth scopes and property access.",
      });
    }
    if (spendKpiInputState === "ready" && revenueKpiInputState === "ready" && spendMetricAvailable && !revenueMetricAvailable) {
      out.push({
        id: "financial:revenue_missing",
        severity: "high",
        title: "Revenue is not connected",
        description: "Revenue is not configured for this campaign, so ROI/ROAS and revenue-based KPIs/Benchmarks are blocked until a revenue source is added.",
        recommendation: "Connect a GA4 revenue metric if available, or import revenue from HubSpot/Salesforce/Shopify/Sheets/CSV.",
      });
    }
    // Verified source absence is configuration, not a conclusion from stale financial performance.
    if (!spendSourcesError && spendSourceDefinitionsKnownEmpty && !hasSpendSources && !overviewFinancialSpendAvailable &&
        ["ready", "stale"].includes(snapshotRevenueKpiInputState)) {
      out.push({
        id: "financial:spend_missing",
        severity: "high",
        title: "Spend is not connected",
        description: "Spend is not configured for this campaign, so ROI/ROAS/CPA and spend-based KPIs/Benchmarks are blocked until a spend source is added.",
        recommendation: "Import spend to enable spend-based executive metrics.",
      });
    }

    if (spendKpiInputState === "ready" && revenueKpiInputState === "ready" && spendMetricAvailable && revenueMetricAvailable && Number(financialSpend || 0) > 0 && Number(financialRevenue || 0) === 0) {
      out.push({
        id: "financial:spend_no_revenue",
        severity: "high",
        title: `Spend recorded, but connected-source revenue is ${formatMoney(0)}`,
        description: `Connected-source spend is ${formatMoney(Number(financialSpend || 0))}, but connected-source revenue is ${formatMoney(0)} (${toDateRangeLabel}).`,
        recommendation: "Verify revenue events and connected revenue source records for this campaign and reporting window.",
      });
    }

    if (spendKpiInputState === "ready" && revenueKpiInputState === "ready" && spendMetricAvailable && revenueMetricAvailable && Number(financialSpend || 0) === 0 && Number(financialRevenue || 0) > 0) {
      out.push({
        id: "financial:revenue_no_spend",
        severity: "medium",
        title: `Revenue exists, but connected-source spend is ${formatMoney(0)}`,
        description: `Connected-source revenue is ${formatMoney(Number(financialRevenue || 0))} (${toDateRangeLabel}), but connected-source spend is ${formatMoney(0)}.`,
        recommendation: "Verify the connected spend source and reporting window before acting on ROI, ROAS, or CPA.",
      });
    }
    if (ga4NoCompletedWindow) {
      out.push({
        id: "financial:ga4_no_completed_window",
        severity: "medium",
        title: "GA4 connected-source metrics are not available yet",
        description: activeRevenueSource
          ? "The campaign has no completed GA4 reporting day yet. Native revenue and conversion-dependent connected-source values are withheld; independently imported revenue remains available."
          : "The campaign has no completed GA4 reporting day yet. Native revenue and conversion-dependent connected-source values are withheld rather than treated as zero or as a missing connection.",
        recommendation: "Wait until the campaign has a completed reporting day in its configured timezone, then refresh Insights.",
      });
    }

    if (revenueKpiInputState === "ready" && revenueMetricAvailable && Number(financialRevenue || 0) < 0) {
      out.push({
        id: "financial:negative_revenue",
        severity: "high",
        title: "Connected-source revenue is negative",
        description: `Connected-source revenue is ${formatMoney(Number(financialRevenue || 0))} (${toDateRangeLabel}); it is not treated as zero. The total uses GA4 native revenue from the imported data window plus imported revenue sources.`,
        recommendation: "Verify refunds, chargebacks, adjustments, and revenue-event configuration before acting on revenue, ROI, or ROAS.",
      });
    }

    if (spendKpiInputState === "ready" && spendMetricAvailable && Number(financialSpend || 0) < 0) {
      out.push({
        id: "financial:negative_spend",
        severity: "high",
        title: "Connected-source spend is negative",
        description: `Connected-source spend is ${formatMoney(Number(financialSpend || 0))}; ROI, ROAS, and CPA are withheld because negative spend is not a valid denominator.`,
        recommendation: "Verify credits, refunds, and spend-source signs before using spend-based metrics.",
      });
    }

    if (spendKpiInputState === "ready" && revenueKpiInputState === "ready" && Number(financialSpend || 0) > 0 && Number(financialRevenue || 0) > 0) {
      const roi = Number(financialROI || 0);
      const roas = Number(financialROAS || 0);
      if (Number.isFinite(roi) && roi < 0) {
        out.push({
          id: "financial:negative_roi",
          severity: roi <= -20 ? "high" : "medium",
          title: "ROI is negative to date",
          description: `ROI is ${formatPercentage(roi)} (${toDateRangeLabel}).`,
          recommendation: "Confirm revenue attribution for this campaign filter, then review conversion rate, AOV, and spend allocation. If this is a new campaign, allow more time/volume before judging.",
        });
      }
      if (Number.isFinite(roas) && roas > 0 && roas < 1) {
        out.push({
          id: "financial:roas_below_1",
          severity: "medium",
          title: "ROAS is below 1.0x to date",
          description: `ROAS is ${formatRoasRatio(roas)}x (${toDateRangeLabel}).`,
          recommendation: "Check the conversion funnel, traffic mix, revenue source, and campaign filter before treating ROAS as a performance diagnosis.",
        });
      }
    }

    // NOTE: We intentionally do NOT count "revenue source policy/provenance" as an Insight.
    // Execs can audit provenance in the "Sources used" footer; Insights should remain actionable.

    // 1) Actionable insights from KPI performance
    for (const k of Array.isArray(platformKPIs) ? platformKPIs : []) {
      if (!getFindingKpiConsumerState(k).eligible) continue; // non-verified KPIs are handled in integrity checks above
      if (getInvalidKpiConfigReason(k)) continue; // invalid KPIs are handled in integrity checks above
      if (!getKpiInsightPeriodCompatibility(k).comparable) continue;
      const p = computeKpiProgress(k);
      const attPct = p?.attainmentPct ?? 100;
      if (attPct >= 100) continue;
      const targetMissDirection = p?.lowerIsBetter ? "Above" : "Below";

      const configuredPriority = String((k as any)?.priority || "medium").trim().toLowerCase();
      const sev: InsightItem["severity"] =
        configuredPriority === "high" || configuredPriority === "critical"
          ? "high"
          : configuredPriority === "low"
            ? "low"
            : "medium";
      const metric = String((k as any)?.metric || (k as any)?.name || "KPI");
      const effectiveTarget = (getKpiEffectiveTarget(k) as any)?.effectiveTarget ?? (k as any)?.targetValue ?? "";
      const analytics = insightsAnalyticsHistoryMatchesSelectedProperty
        ? kpiAnalyticsById.get(String((k as any)?.id || "")) || null
        : null;

      // Streak: adjacent calendar days only; sparse snapshots are not a day streak.
      const streak = (() => {
        const prog = Array.isArray(analytics?.progress) ? analytics.progress : [];
        if (prog.length === 0) return 0;
        const lowerIsBetter = isLowerIsBetterKpi({ metric, name: String((k as any)?.name || "") });
        const target = parseFloat(String((k as any)?.targetValue || "0"));
        const statusFor = (val: number) => computeProgress({ current: val, target: target, lowerIsBetter }).status;
        const first = statusFor(parseFloat(String(prog[0]?.value || "0")));
        if (first === "on_track") return 0;
        return countGA4InsightsConsecutiveDays(
          prog,
          (pt: any) => pt?.recordedAt,
          (pt: any) => statusFor(parseFloat(String(pt?.value || "0"))) === first,
        );
      })();

      const trendNote = (() => {
        const progress = Array.isArray(analytics?.progress) ? analytics.progress : [];
        if (progress.length < 2 || !analytics?.trendAnalysis) return "";
        const pct = Number(analytics.trendAnalysis.percentage || 0);
        if (Math.abs(pct) < 0.1) return " Stable over recent period.";
        const dir = pct > 0 ? "up" : "down";
        return ` Trending ${dir} ${Math.abs(pct).toFixed(1)}% over ${String(analytics.trendAnalysis.period || "30d")}.`;
      })();
      const streakNote = streak > 1 ? ` Streak: ${streak} days.` : "";

      out.push({
        id: `kpi:${String((k as any)?.id || metric)}`,
        severity: sev,
        title: `${String((k as any)?.name || metric)} ${targetMissDirection} Saved Target`,
        description: (() => {
          const unit = String((k as any)?.unit || "%");
          const suffix = unit === "%" ? "%" : unit === "$" ? "" : "";
          const prefix = unit === "$" ? "$" : "";
          const curFmt = `${prefix}${formatNumberByUnit(String(getLiveKpiValue(k) || "0"), unit, true)}${suffix}`;
          const tgtFmt = `${prefix}${formatNumberByUnit(String(effectiveTarget), unit)}${suffix}`;
          return `${getKpiInsightPeriodCompatibility(k).currentWindow}: Current ${curFmt} vs target ${tgtFmt} (${formatPct(attPct)} progress).${streakNote}${trendNote}`;
        })(),
        recommendation: (() => {
          const m = metric.toLowerCase();
          const identity = resolveGA4KpiMetricIdentity((k as any)?.metric, (k as any)?.name);
          const ch = findingChannelAnalysis;
          const isCustom = !m || m === "__custom__";
          const isConversion = identity === "conversions" || identity === "conversion_rate" || (!identity && !isCustom && m.includes("conversion"));
          const isRevenue = identity === "revenue";
          const isTraffic = identity === "sessions" || identity === "users" || identity === "pageviews";
          const isCpa = identity === "cpa";
          if (isConversion) {
            const base = "Check landing page changes, funnel breaks, and traffic mix shifts.";
            return ch?.lowestCRChannel
              ? `${base} "${ch.lowestCRChannel.label}" has the lowest conversion rate (${formatPct(ch.lowestCRChannel.cr)}) among significant channels; check targeting and landing pages for this source first.`
              : base;
          }
          if (isRevenue) {
            const base = "Check top channels for traffic or conversion drops; validate revenue tracking.";
            return ch?.topRevenueChannel
              ? `${base} "${ch.topRevenueChannel.label}" accounts for ${ch.topRevenueShare.toFixed(0)}% of native GA4 revenue in the imported 30-day window; check that channel first.`
              : base;
          }
          if (isTraffic) {
            const base = "Review traffic sources and campaign spend allocation.";
            return ch?.topSessionChannel
              ? `${base} "${ch.topSessionChannel.label}" accounts for ${ch.topSessionShare.toFixed(0)}% of sessions; check whether its volume or quality changed.`
              : base;
          }
          if (isCpa) {
            return "Audit conversion volume and spend allocation; verify conversion events are firing correctly.";
          }
          const base = "Review the likely inputs for this KPI before changing budgets/creative/landing pages.";
          return ch?.topSessionChannel
            ? `${base} Top traffic source: "${ch.topSessionChannel.label}" (${ch.topSessionShare.toFixed(0)}% of sessions).`
            : base;
        })(),
      });
    }

    // 2) Actionable insights from Benchmark performance
    for (const b of Array.isArray(benchmarks) ? benchmarks : []) {
      if (!getFindingBenchmarkConsumerState(b).eligible) continue; // non-verified Benchmarks are handled in integrity checks above
      if (getInvalidBenchmarkConfigReason(b)) continue; // invalid benchmarks are handled in integrity checks above
      if (!getBenchmarkInsightPeriodCompatibility(b).comparable) continue;
      const p = computeBenchmarkProgress(b);
      const status = String(p?.status || "");
      if (status !== "behind" && status !== "needs_attention") continue;

      const sev: InsightItem["severity"] = status === "behind" ? "high" : "medium";
      const metric = String((b as any)?.metric || (b as any)?.name || "Benchmark");
      const ban = insightsAnalyticsHistoryMatchesSelectedProperty
        ? benchmarkAnalyticsById.get(String((b as any)?.id || "")) || null
        : null;
      const benchmarkHistory = Array.isArray(ban?.history) ? ban.history : [];
      const trendNote = benchmarkHistory.length >= 2 && ban?.performanceTrend ? ` Trend ${String(ban.performanceTrend)}.` : "";
      const avgVar = Number(ban?.averageVariance || 0);
      const volNote = Number.isFinite(avgVar) && avgVar !== 0 ? ` Avg variance ${avgVar.toFixed(1)}%.` : "";
      out.push({
        id: `bench:${String((b as any)?.id || metric)}`,
        severity: sev,
        title: `${String((b as any)?.name || metric)} ${status === "behind" ? "Behind Benchmark" : "Below Benchmark"}`,
        description: `${getBenchmarkInsightPeriodCompatibility(b).currentWindow}: Current ${formatBenchmarkValue(getBenchmarkDisplayCurrentValue(b), String((b as any)?.unit || "%"))} vs benchmark ${formatBenchmarkValue(
          String((b as any)?.benchmarkValue || "0"),
          String((b as any)?.unit || "%")
        )} (${String(p?.labelPct || "0")}% to benchmark).${trendNote}${volNote}`,
        recommendation: (() => {
          const m = metric.toLowerCase();
          const identity = resolveGA4KpiMetricIdentity((b as any)?.metric, (b as any)?.name);
          const ch = findingChannelAnalysis;
          const isCustom = !m || m === "__custom__";
          const isConversion = identity === "conversions" || identity === "conversion_rate" || (!identity && !isCustom && m.includes("conversion"));
          const isEngagement = identity === "engagement_rate" || (!identity && !isCustom && m.includes("engagement"));
          const isRevenue = identity === "revenue";
          if (isConversion) {
            const base = "Focus on landing page UX and traffic quality; validate conversion tagging.";
            return ch?.lowestCRChannel
              ? `${base} "${ch.lowestCRChannel.label}" has the lowest conversion rate (${formatPct(ch.lowestCRChannel.cr)}); check this source first.`
              : base;
          }
          if (isEngagement) {
            return "Review content relevance and landing page engagement; check mobile performance.";
          }
          if (isRevenue) {
            const base = "Review which channels may be underperforming before iterating targeting/creative.";
            return ch?.topRevenueChannel
              ? `${base} "${ch.topRevenueChannel.label}" accounts for ${ch.topRevenueShare.toFixed(0)}% of native GA4 revenue in the imported 30-day window; check changes there first.`
              : base;
          }
          const base = "Review which channels/campaigns may be underperforming before iterating targeting/creative/landing page.";
          return ch?.topSessionChannel
            ? `${base} Top traffic source: "${ch.topSessionChannel.label}" (${ch.topSessionShare.toFixed(0)}% of sessions).`
            : base;
        })(),
      });
    }

    // 2b) Scheduler dependency failures: surface actual request failures, not scheduler timing or missing snapshots.
    if (insightsAnalyticsHistoryMatchesSelectedProperty && (kpiAnalyticsFailed || benchmarkAnalyticsFailed)) {
      const failed: string[] = [];
      if (kpiAnalyticsFailed) failed.push("KPI");
      if (benchmarkAnalyticsFailed) failed.push("Benchmark");
      out.push({
        id: "integrity:analytics_history_unavailable",
        severity: "high",
        title: `${failed.join(" and ")} trend history is unavailable`,
        description: `The live ${failed.join("/")} analytics request failed, so streak and trend recommendations are withheld.`,
        recommendation: "Refresh the tab. If the request still fails, verify campaign access and the analytics snapshot endpoint before acting on trend recommendations.",
      });
    }

    // 3) Anomaly detection uses only recorded completed dates, including explicit zero rows.
    const dates = findingRollups.rows.map((row) => row.date);
    const historyCoverageLabel = "completed";
    const historyRowsLabel = `${dates.length} recorded campaign dates are available`;
    const sevenDayComparisonReady = findingRollups.last7.complete && findingRollups.prior7.complete;
    if (sevenDayComparisonReady) {
      const a = findingRollups.last7;
      const b = findingRollups.prior7;
      const crA = getGA4InsightsSessionConversionRate(ga4InsightsDailyResp?.usersComparisons, a);
      const crB = getGA4InsightsSessionConversionRate(ga4InsightsDailyResp?.usersComparisons, b);
      const crDeltaPct = crA !== null && crB !== null && crB > 0 ? ((crA - crB) / crB) * 100 : 0;

      if (a.sessions > 0 && b.sessions > 0 && crA !== null && crB !== null && crB > 0 && crDeltaPct <= ANOMALY_CR_DROP_PCT) {
        out.push({
          id: "anomaly:cr:wow",
          severity: "high",
          title: `Conversion rate dropped ${Math.abs(crDeltaPct).toFixed(1)}% week-over-week`,
          description: `Last 7d ${formatPct(crA)} vs prior 7d ${formatPct(crB)} (GA4 session conversion rate).`,
          recommendation:
            "Check landing page changes, conversion event configuration, and traffic mix by source/medium. If paid traffic is involved, validate targeting/creative changes.",
        });
      }

      // Engagement depth proxy: pageviews per session (from GA4 daily facts)
      const pvpsA = a.sessions > 0 ? a.pageviews / a.sessions : 0;
      const pvpsB = b.sessions > 0 ? b.pageviews / b.sessions : 0;
      const pvpsDelta = pvpsB > 0 ? ((pvpsA - pvpsB) / pvpsB) * 100 : 0;
      if (a.sessions > 0 && b.sessions > 0 && pvpsB > 0 && pvpsDelta <= ANOMALY_ENGAGEMENT_DROP_PCT) {
        out.push({
          id: "anomaly:pvps:wow",
          severity: "medium",
          title: `Engagement depth decreased ${Math.abs(pvpsDelta).toFixed(1)}% week-over-week`,
          description: `Pageviews/session last 7d ${pvpsA.toFixed(2)} vs prior 7d ${pvpsB.toFixed(2)}.`,
          recommendation: "Review landing page relevance, page speed, and mobile UX; check whether the traffic-source mix changed.",
        });
      }

      // 3b) Volume anomalies using the selected finding-window deltas
      const sessionsDelta7 = findingRollups.deltas.sessions7;
      const revenueDelta7 = findingRollups.deltas.revenue7;
      const convDelta7 = findingRollups.deltas.conversions7;
      const ch = findingChannelAnalysis;

      if (sessionsDelta7 <= ANOMALY_SESSIONS_DROP_PCT && findingRollups.prior7.sessions > 0) {
        const channelNote = ch?.topSessionChannel
          ? ` Source context for ${findingRollups.last30.startDate} to ${findingRollups.last30.endDate}: "${ch.topSessionChannel.label}" (${ch.topSessionShare.toFixed(0)}% of sessions).`
          : "";
        out.push({
          id: "anomaly:sessions:wow",
          severity: "high",
          title: `Sessions dropped ${Math.abs(sessionsDelta7).toFixed(1)}% week-over-week`,
          description: `Last 7d: ${formatNumber(findingRollups.last7.sessions)} sessions vs prior 7d: ${formatNumber(findingRollups.prior7.sessions)}.${channelNote}`,
          recommendation: buildGA4InsightsDeclineRecommendation('sessions', ga4InsightsDailyResp?.trendsData ?? ga4InsightsDailyResp?.data, findingRollups.last7, findingRollups.prior7, ga4InsightsDailyResp?.usersComparisons),
        });
      }

      if (revenueDelta7 <= ANOMALY_REVENUE_DROP_PCT && findingRollups.prior7.revenue > 0) {
        const channelNote = ch?.topRevenueChannel
          ? ` Revenue source context for ${findingRollups.last30.startDate} to ${findingRollups.last30.endDate}: "${ch.topRevenueChannel.label}" (${ch.topRevenueShare.toFixed(0)}% of revenue).`
          : "";
        out.push({
          id: "anomaly:revenue:wow",
          severity: "high",
          title: `Revenue dropped ${Math.abs(revenueDelta7).toFixed(1)}% week-over-week`,
          description: `Last 7d: ${formatMoney(findingRollups.last7.revenue)} vs prior 7d: ${formatMoney(findingRollups.prior7.revenue)}.${channelNote}`,
          recommendation: buildGA4InsightsDeclineRecommendation('revenue', ga4InsightsDailyResp?.trendsData ?? ga4InsightsDailyResp?.data, findingRollups.last7, findingRollups.prior7, ga4InsightsDailyResp?.usersComparisons),
        });
      }

      if (convDelta7 <= ANOMALY_CONVERSIONS_DROP_PCT && findingRollups.prior7.conversions > 0) {
        out.push({
          id: "anomaly:conversions:wow",
          severity: "high",
          title: `Conversions dropped ${Math.abs(convDelta7).toFixed(1)}% week-over-week`,
          description: `Last 7d: ${formatConversionCredit(findingRollups.last7.conversions)} vs prior 7d: ${formatConversionCredit(findingRollups.prior7.conversions)}.`,
          recommendation: buildGA4InsightsDeclineRecommendation('conversions', ga4InsightsDailyResp?.trendsData ?? ga4InsightsDailyResp?.data, findingRollups.last7, findingRollups.prior7, ga4InsightsDailyResp?.usersComparisons),
        });
      }

      // 3c) Positive signals — what's working
      if (sessionsDelta7 >= POSITIVE_SESSIONS_UP_PCT && findingRollups.prior7.sessions > POSITIVE_SESSIONS_MIN_PRIOR) {
        out.push({
          id: "positive:sessions:wow",
          severity: "low",
          title: `Sessions up ${sessionsDelta7.toFixed(1)}% week-over-week`,
          description: `Last 7d: ${formatNumber(findingRollups.last7.sessions)} sessions vs prior 7d: ${formatNumber(findingRollups.prior7.sessions)}.`,
          recommendation: "Check top-performing channels before considering budget increases.",
        });
      }

      if (revenueDelta7 >= POSITIVE_REVENUE_UP_PCT && findingRollups.prior7.revenue > 0) {
        out.push({
          id: "positive:revenue:wow",
          severity: "low",
          title: `Revenue up ${revenueDelta7.toFixed(1)}% week-over-week`,
          description: `Last 7d: ${formatMoney(findingRollups.last7.revenue)} vs prior 7d: ${formatMoney(findingRollups.prior7.revenue)}.`,
          recommendation: "Check which channels contributed to the increase before considering scaling.",
        });
      }

      if (convDelta7 >= POSITIVE_CONVERSIONS_UP_PCT && findingRollups.prior7.conversions > POSITIVE_CONVERSIONS_MIN_PRIOR) {
        out.push({
          id: "positive:conversions:wow",
          severity: "low",
          title: `Conversions up ${convDelta7.toFixed(1)}% week-over-week`,
          description: `Last 7d: ${formatConversionCredit(findingRollups.last7.conversions)} vs prior 7d: ${formatConversionCredit(findingRollups.prior7.conversions)}.`,
          recommendation: "Check which traffic sources and conversion paths contributed before changing campaign delivery.",
        });
      }
    } else if (findingRollups.last3.complete && findingRollups.prior3.complete) {
      // Short-window fallback: 3d vs 3d with higher thresholds to reduce false positives
      const crA3 = getGA4InsightsSessionConversionRate(ga4InsightsDailyResp?.usersComparisons, findingRollups.last3);
      const crB3 = getGA4InsightsSessionConversionRate(ga4InsightsDailyResp?.usersComparisons, findingRollups.prior3);
      const crDelta3 = crA3 !== null && crB3 !== null && crB3 > 0 ? ((crA3 - crB3) / crB3) * 100 : 0;

      if (findingRollups.last3.sessions > 0 && findingRollups.prior3.sessions > 0 && crA3 !== null && crB3 !== null && crB3 > 0 && crDelta3 <= ANOMALY_SHORT_CR_DROP_PCT) {
        out.push({
          id: "anomaly:cr:3d",
          severity: "medium",
          title: `Conversion rate dropped ${Math.abs(crDelta3).toFixed(1)}% (3-day comparison)`,
          description: `Last 3d ${formatPct(crA3)} vs prior 3d ${formatPct(crB3)}. Short window — monitor for confirmation.`,
          recommendation: "Check for recent landing page changes or traffic source shifts. Confirm trend with more data.",
        });
      }

      const pvpsA3 = findingRollups.last3.pvps;
      const pvpsB3 = findingRollups.prior3.pvps;
      const pvpsDelta3 = pvpsB3 > 0 ? ((pvpsA3 - pvpsB3) / pvpsB3) * 100 : 0;
      if (findingRollups.last3.sessions > 0 && findingRollups.prior3.sessions > 0 && pvpsB3 > 0 && pvpsDelta3 <= ANOMALY_SHORT_ENGAGEMENT_DROP_PCT) {
        out.push({
          id: "anomaly:pvps:3d",
          severity: "low",
          title: `Engagement depth decreased ${Math.abs(pvpsDelta3).toFixed(1)}% (3-day comparison)`,
          description: `Pageviews/session last 3d ${pvpsA3.toFixed(2)} vs prior 3d ${pvpsB3.toFixed(2)}. Short window — monitor for confirmation.`,
          recommendation: "Review landing page relevance and mobile UX.",
        });
      }

      const sessionsDelta3 = findingRollups.deltas.sessions3;
      const revenueDelta3 = findingRollups.deltas.revenue3;
      const convDelta3 = findingRollups.deltas.conversions3;
      const correlatedVolumeDrop =
        sessionsDelta3 <= ANOMALY_SHORT_SESSIONS_DROP_PCT && findingRollups.prior3.sessions > 0 &&
        revenueDelta3 <= ANOMALY_SHORT_REVENUE_DROP_PCT && findingRollups.prior3.revenue > 0 &&
        convDelta3 <= ANOMALY_SHORT_CONVERSIONS_DROP_PCT && findingRollups.prior3.conversions > 0 &&
        crA3 !== null && crB3 !== null && crA3 >= crB3;
      if (correlatedVolumeDrop) {
        const latestDay = findingRollups.rows.find((row) => row.date === findingRollups.last3.endDate);
        out.push({
          id: "anomaly:volume:3d",
          severity: "medium",
          title: "Traffic and revenue fell in the latest 3 days",
          description: `Imported GA4 data for ${findingRollups.last3.startDate} to ${findingRollups.last3.endDate}: ${formatNumber(findingRollups.last3.sessions)} sessions, ${formatConversionCredit(findingRollups.last3.conversions)} conversions, ${formatMoney(findingRollups.last3.revenue)} revenue. Prior ${findingRollups.prior3.startDate} to ${findingRollups.prior3.endDate}: ${formatNumber(findingRollups.prior3.sessions)} sessions, ${formatConversionCredit(findingRollups.prior3.conversions)} conversions, ${formatMoney(findingRollups.prior3.revenue)} revenue. Conversion rate was ${formatPct(crA3)} vs ${formatPct(crB3)}; the newest day had ${formatNumber(latestDay?.sessions || 0)} sessions.${hasNativeAndImportedRevenue ? " These daily revenue amounts exclude separate imported revenue included in Total Revenue." : ""}`,
          recommendation: buildGA4InsightsDeclineRecommendation('sessions', ga4InsightsDailyResp?.trendsData ?? ga4InsightsDailyResp?.data, findingRollups.last3, findingRollups.prior3, ga4InsightsDailyResp?.usersComparisons),
        });
      }

      if (!correlatedVolumeDrop && sessionsDelta3 <= ANOMALY_SHORT_SESSIONS_DROP_PCT && findingRollups.prior3.sessions > 0) {
        out.push({
          id: "anomaly:sessions:3d",
          severity: "medium",
          title: `Sessions dropped ${Math.abs(sessionsDelta3).toFixed(1)}% (3-day comparison)`,
          description: `Last 3d: ${formatNumber(findingRollups.last3.sessions)} vs prior 3d: ${formatNumber(findingRollups.prior3.sessions)}. Short window — monitor for confirmation.`,
          recommendation: buildGA4InsightsDeclineRecommendation('sessions', ga4InsightsDailyResp?.trendsData ?? ga4InsightsDailyResp?.data, findingRollups.last3, findingRollups.prior3, ga4InsightsDailyResp?.usersComparisons),
        });
      }

      if (!correlatedVolumeDrop && revenueDelta3 <= ANOMALY_SHORT_REVENUE_DROP_PCT && findingRollups.prior3.revenue > 0) {
        out.push({
          id: "anomaly:revenue:3d",
          severity: "medium",
          title: `Revenue dropped ${Math.abs(revenueDelta3).toFixed(1)}% (3-day comparison)`,
          description: `Last 3d: ${formatMoney(findingRollups.last3.revenue)} vs prior 3d: ${formatMoney(findingRollups.prior3.revenue)}. Short window — monitor for confirmation.`,
          recommendation: buildGA4InsightsDeclineRecommendation('revenue', ga4InsightsDailyResp?.trendsData ?? ga4InsightsDailyResp?.data, findingRollups.last3, findingRollups.prior3, ga4InsightsDailyResp?.usersComparisons),
        });
      }

      if (!correlatedVolumeDrop && convDelta3 <= ANOMALY_SHORT_CONVERSIONS_DROP_PCT && findingRollups.prior3.conversions > 0) {
        out.push({
          id: "anomaly:conversions:3d",
          severity: "medium",
          title: `Conversions dropped ${Math.abs(convDelta3).toFixed(1)}% (3-day comparison)`,
          description: `Last 3d: ${formatConversionCredit(findingRollups.last3.conversions)} vs prior 3d: ${formatConversionCredit(findingRollups.prior3.conversions)}. Short window — monitor for confirmation.`,
          recommendation: buildGA4InsightsDeclineRecommendation('conversions', ga4InsightsDailyResp?.trendsData ?? ga4InsightsDailyResp?.data, findingRollups.last3, findingRollups.prior3, ga4InsightsDailyResp?.usersComparisons),
        });
      }

      // Positive signals (3d) — only sessions, with higher threshold
      if (sessionsDelta3 >= 25 && findingRollups.prior3.sessions > 20) {
        out.push({
          id: "positive:sessions:3d",
          severity: "low",
          title: `Sessions up ${sessionsDelta3.toFixed(1)}% (3-day comparison)`,
          description: `Last 3d: ${formatNumber(findingRollups.last3.sessions)} vs prior 3d: ${formatNumber(findingRollups.prior3.sessions)}. Early signal — monitor for sustained trend.`,
          recommendation: "Check which traffic sources gained volume, then confirm the change persists before shifting budget.",
        });
      }

    } else if (ga4InsightsDailyResp !== undefined) {
      out.push({
        id: "anomaly:not-enough-history",
        severity: "low",
        title: "Trend signals need more history",
        description: `Current 7-day window ${findingRollups.last7.startDate} to ${findingRollups.last7.endDate}: ${findingRollups.last7.days}/${findingRollups.last7.expectedDays} ${historyCoverageLabel} days. Prior 7-day window ${findingRollups.prior7.startDate} to ${findingRollups.prior7.endDate}: ${findingRollups.prior7.days}/${findingRollups.prior7.expectedDays} ${historyCoverageLabel} days. Current 3-day window ${findingRollups.last3.startDate} to ${findingRollups.last3.endDate}: ${findingRollups.last3.days}/${findingRollups.last3.expectedDays} ${historyCoverageLabel} days. Prior window ${findingRollups.prior3.startDate} to ${findingRollups.prior3.endDate}: ${findingRollups.prior3.days}/${findingRollups.prior3.expectedDays} ${historyCoverageLabel} days. Both adjacent calendar windows must be complete before comparisons run; ${historyRowsLabel}.`,
        recommendation: "Check the saved import start and missing dates above. Comparisons require recorded data for every day in both windows; recorded zero days count as available.",
      });
    }

    // 4) Positive saved-target signals
    for (const k of Array.isArray(platformKPIs) ? platformKPIs : []) {
      if (!getFindingKpiConsumerState(k).eligible) continue;
      if (getInvalidKpiConfigReason(k)) continue;
      if (!getKpiInsightPeriodCompatibility(k).comparable) continue;
      const p = computeKpiProgress(k);
      const improvementPct = Number(p?.effectiveDeltaPct || 0);
      if (improvementPct >= POSITIVE_KPI_EXCEEDS_PCT - 100) {
        const metric = String((k as any)?.metric || (k as any)?.name || "KPI");
        out.push({
          id: `positive:kpi:${String((k as any)?.id || metric)}`,
          severity: "low",
          title: `${String((k as any)?.name || metric)} outperforms target by ${improvementPct.toFixed(0)}%`,
          description: (() => {
            const unit = String((k as any)?.unit || "%");
            const suffix = unit === "%" ? "%" : "";
            const prefix = unit === "$" ? "$" : "";
            const curFmt = `${prefix}${formatNumberByUnit(String(getLiveKpiValue(k) || "0"), unit, true)}${suffix}`;
            const tgtFmt = `${prefix}${formatNumberByUnit(String((getKpiEffectiveTarget(k) as any)?.effectiveTarget ?? (k as any)?.targetValue ?? ""), unit)}${suffix}`;
            return `${getKpiInsightPeriodCompatibility(k).currentWindow}: Current ${curFmt} vs target ${tgtFmt}.`;
          })(),
          recommendation: "Review whether the target should be raised before changing budget allocation.",
        });
      }
    }

    // 5) Surface channel concentration only when it warrants a specific check.
    if (findingRollups.last7.complete) {
      if (findingChannelAnalysis && findingChannelAnalysis.topSessionChannel && findingChannelAnalysis.channelCount >= 2 && findingChannelAnalysis.topSessionShare > 70) {
        const ch = findingChannelAnalysis.topSessionChannel;
        const share = findingChannelAnalysis.topSessionShare;
        out.push({
          id: "info:top_channel",
          severity: "low",
          title: `Top channel: ${ch.label} (${share.toFixed(0)}% of sessions)`,
          description: `${ch.label} supplied ${formatNumber(ch.sessions)} sessions across ${findingChannelAnalysis.channelCount} sources from ${findingRollups.last30.startDate} to ${findingRollups.last30.endDate}. Traffic is concentrated in this source.`,
          recommendation: `Check whether changes to ${ch.label} explain the campaign's traffic movement before shifting spend to other sources.`,
        });
      }
    }

    // Stable ordering: high -> medium -> low
    const order = { high: 0, medium: 1, low: 2 } as const;
    out.sort((a, b) => order[a.severity] - order[b.severity]);
    return out.map((item) => ({
      ...item,
      category: getInsightCategory(item),
      dataBasis: getInsightDataBasis(item),
      confidence: getInsightConfidence(item),
    }));
  }, [
    platformKPIs,
    benchmarks,
    findingsRollups,
    ga4InsightsDailyError,
    ga4InsightsDailyResp,
    breakdownTotals,
    ga4Metrics,
    financialSpend,
    financialRevenue,
    financialConversions,
    financialROI,
    financialROAS,
    ga4RevenueForFinancials,
    importedRevenueForFinancials,
    ga4ToDateError,
    ga4HasRevenueMetric,
    spendMetricAvailable,
    revenueMetricAvailable,
    ga4NoCompletedWindow,
    ga4RevenueWindowState.sufficiencyReason,
    String((ga4ToDateResp as any)?.startDate || ""),
    String((ga4ToDateResp as any)?.endDate || ""),
    kpiAnalyticsById,
    benchmarkAnalyticsById,
    kpiAnalyticsFailed,
    benchmarkAnalyticsFailed,
    recommendationChannelAnalysis,
    schedulerSynchronizedTrafficState,
    schedulerSynchronizedConversionsState,
    overviewFinancialRevenue, overviewFinancialSpend, overviewFinancialROI, overviewFinancialCPA, overviewFinancialConversions,
    snapshotRevenueKpiInputState, snapshotSpendKpiInputState, snapshotConversionsKpiInputState,
    kpiListState,
    kpiTrafficInputState,
    trafficKpiInputState,
    revenueKpiInputState,
    spendKpiInputState,
    benchmarkListState,
    insightsAnalyticsHistoryMatchesSelectedProperty,
    financialWindowDescription,
    spendSourcesError, spendSourceDefinitionsKnownEmpty, hasSpendSources, overviewFinancialSpendAvailable,
  ]);

  const insightsActionDescription = useMemo(() => {
    const availableDays = Number(findingsRollups?.availableDays || 0);
    const dayStatus = ga4ProvisionalNotice(ga4DailyResp?.reportingMode) ? "recorded" : "completed";
    const completedDayLabel = dayStatus === "recorded" ? `${availableDays} recorded campaign days` : `${availableDays} completed campaign day${availableDays === 1 ? "" : "s"}`;
    const current3Coverage = `${findingsRollups.last3.startDate} to ${findingsRollups.last3.endDate}: ${findingsRollups.last3.days}/${findingsRollups.last3.expectedDays} ${dayStatus} days`;
    const prior3Coverage = `${findingsRollups.prior3.startDate} to ${findingsRollups.prior3.endDate}: ${findingsRollups.prior3.days}/${findingsRollups.prior3.expectedDays} ${dayStatus} days`;
    const current7Coverage = `${findingsRollups.last7.startDate} to ${findingsRollups.last7.endDate}: ${findingsRollups.last7.days}/${findingsRollups.last7.expectedDays} ${dayStatus} days`;
    const prior7Coverage = `${findingsRollups.prior7.startDate} to ${findingsRollups.prior7.endDate}: ${findingsRollups.prior7.days}/${findingsRollups.prior7.expectedDays} ${dayStatus} days`;
    if (ga4InsightsDailyError && ga4InsightsDailyResp === undefined) {
      return "GA4 trend history is unavailable. Trend recommendations are withheld; setup and verified KPI/Benchmark checks still run.";
    }
    if (!findingsRollups.last3.complete || !findingsRollups.prior3.complete) {
      return `Current 3-day window ${current3Coverage}; prior window ${prior3Coverage}. Both adjacent calendar windows must be complete before trend comparisons run. ${completedDayLabel}; setup and KPI/Benchmark checks still run.`;
    }
    if (!findingsRollups.last7.complete || !findingsRollups.prior7.complete) {
      return `Current 7-day window ${current7Coverage}; prior window ${prior7Coverage}. Short-window checks are active, but both adjacent 7-day calendar windows must be complete before 7-day comparisons run. ${completedDayLabel}.`;
    }
    return `Current 7-day window ${current7Coverage}; prior window ${prior7Coverage}. Both windows are complete, so 7-day comparisons run alongside KPI/Benchmark checks. ${completedDayLabel}.`;
  }, [ga4InsightsDailyError, ga4InsightsDailyResp, findingsRollups, ga4DailyResp?.reportingMode]);

  // Collect GA4 campaign names from the current campaign's saved GA4 scope.
  const normalizeCampaignKey = normalizeGA4CampaignAllocationKey;

  const importedGA4CampaignNames = useMemo(() => {
    const names = new Set<string>();
    for (const f of selectedGa4CampaignFilterList) {
      const key = normalizeCampaignKey(f);
      if (key) names.add(key);
    }
    return names;
  }, [selectedGa4CampaignFilterList]);

  // Aggregate breakdown rows by campaign name for Campaign Performance & Ad Comparison
  const campaignBreakdownAgg = useMemo(() => {
    const rows = Array.isArray(ga4Breakdown?.rows) ? ga4Breakdown.rows : [];
    const byName = new Map<string, { name: string; sessions: number; users: number; conversions: number; revenue: number; sessionKeyEventRateWeighted: number }>();
    for (const r of rows) {
      const name = String((r as any)?.campaign || "(not set)").trim();
      const existing = byName.get(name.toLowerCase()) || { name, sessions: 0, users: 0, conversions: 0, revenue: 0, sessionKeyEventRateWeighted: 0 };
      const s = Number((r as any)?.sessions || 0);
      const u = Number((r as any)?.users || 0);
      const c = Number((r as any)?.conversions || 0);
      const rev = Number((r as any)?.revenue || 0);
      existing.sessions += s;
      existing.users += u;
      existing.conversions += c;
      existing.revenue += rev;
      existing.sessionKeyEventRateWeighted += s * Number((r as any)?.sessionKeyEventRate || 0);
      byName.set(name.toLowerCase(), existing);
    }

    const filteredRows = Array.from(byName.values())
      .filter(c => importedGA4CampaignNames.size === 0 || importedGA4CampaignNames.has(normalizeCampaignKey(c.name)));
    return filteredRows
      .map((c) => {
        const sessions = getGA4PeriodTraffic(ga4Breakdown, ga4Breakdown?.startDate, ga4Breakdown?.endDate, c.name)?.sessions ?? Number(c.sessions || 0);
        const users = getGA4DistinctUsers(ga4Breakdown, ga4Breakdown?.startDate, ga4Breakdown?.endDate, c.name) ?? Number.NaN;
        const conversions = Number(c.conversions || 0);
        const revenue = Number(Number(c.revenue || 0).toFixed(2));
        return {
          ...c,
          sessions,
          conversions,
          revenue,
          unroundedRevenue: c.revenue,
          users,
          conversionRate: getGA4PeriodTraffic(ga4Breakdown, ga4Breakdown?.startDate, ga4Breakdown?.endDate, c.name)?.conversionRate ?? Number.NaN,
          revenuePerSession: sessions > 0 ? revenue / sessions : 0,
        };
      })
      .sort((a, b) => b.sessions - a.sessions);
  }, [breakdownPlaceholder, ga4Breakdown, importedGA4CampaignNames]);

  const adComparisonBreakdownAgg = useMemo(() => {
    const rows = Array.isArray(adComparisonBreakdown?.rows) ? adComparisonBreakdown.rows : [];
    const byName = new Map<string, { name: string; sessions: number; users: number; conversions: number; revenue: number }>();
    for (const r of rows) {
      const name = String((r as any)?.campaign || "(not set)").trim();
      const existing = byName.get(name) || { name, sessions: 0, users: 0, conversions: 0, revenue: 0 };
      existing.sessions += Number((r as any)?.sessions || 0);
      existing.users += Number((r as any)?.users || 0);
      existing.conversions += Number((r as any)?.conversions || 0);
      existing.revenue += Number((r as any)?.revenue || 0);
      byName.set(name, existing);
    }

    return roundGA4CampaignRevenueForDisplay(Array.from(byName.values())
      .filter((row) => importedGA4CampaignNames.size === 0 || importedGA4CampaignNames.has(normalizeCampaignKey(row.name))))
      .map(row => ({ ...row, ...getGA4PeriodTraffic(adComparisonBreakdown, adComparisonBreakdown?.startDate, adComparisonBreakdown?.endDate, row.name) }))
      .map((row) => ({
        ...row,
        users: getGA4DistinctUsers(adComparisonBreakdown, adComparisonBreakdown?.startDate, adComparisonBreakdown?.endDate, row.name) ?? Number.NaN,
        revenue: Number(Number(row.revenue || 0).toFixed(2)),
        conversionRate: row.conversionRate ?? Number.NaN,
        revenuePerSession: row.sessions > 0 ? row.revenue / row.sessions : 0,
      }))
      .sort((a, b) => b.sessions - a.sessions);
  }, [adComparisonBreakdown, adComparisonBreakdownPlaceholder, importedGA4CampaignNames]);

  // Sum scoped source amounts before rounding; retain existing campaign display values.
  const adComparisonNativeRevenue = useMemo(() => Number(
    (Array.isArray(adComparisonBreakdown?.rows) ? adComparisonBreakdown.rows : [])
      .filter((row: any) => importedGA4CampaignNames.size === 0 || importedGA4CampaignNames.has(normalizeCampaignKey(String(row?.campaign || "(not set)").trim())))
      .reduce((sum: number, row: any) => sum + Number(row?.revenue || 0), 0).toFixed(2),
  ), [adComparisonBreakdown, importedGA4CampaignNames]);

  const campaignBreakdownMatchedExternalRevenue = useMemo(() => {
    return resolveExactGA4CampaignBreakdownRevenue(
      campaignBreakdownAgg,
      revenueDisplaySources,
      campaignCurrency,
    ).revenueByCampaign;
  }, [campaignBreakdownAgg, campaignCurrency, revenueDisplaySources]);

  const adComparisonChartRevenue = useMemo(() => Number((
    (Array.isArray(ga4Breakdown?.rows) ? ga4Breakdown.rows : [])
      .filter((row: any) => importedGA4CampaignNames.size === 0 || importedGA4CampaignNames.has(normalizeCampaignKey(String(row?.campaign || "(not set)").trim())))
      .reduce((sum: number, row: any) => sum + Number(row?.revenue || 0), 0)
    + Array.from(campaignBreakdownMatchedExternalRevenue.values()).reduce((sum, amount) => sum + amount, 0)
  ).toFixed(2)), [ga4Breakdown, importedGA4CampaignNames, campaignBreakdownMatchedExternalRevenue]);

  const adComparisonChartRows = useMemo(() => roundGA4CampaignRevenueForDisplay(campaignBreakdownAgg.map((row) => ({
    ...row,
    revenue: row.unroundedRevenue + (campaignBreakdownMatchedExternalRevenue.get(row.name) || 0),
    rankingRevenue: row.unroundedRevenue + (campaignBreakdownMatchedExternalRevenue.get(row.name) || 0),
  }))), [campaignBreakdownAgg, campaignBreakdownMatchedExternalRevenue]);

  const sourceRevenueBreakdowns = useMemo(() => {
    return new Map<string, any[]>(
      revenueDisplaySources.map((source: any) => {
        const rawCfg = source?.mappingConfig;
        const cfg = typeof rawCfg === "string"
          ? (() => { try { return JSON.parse(rawCfg); } catch { return null; } })()
          : rawCfg;
        const totals = source?.boundedRevenueZero === true || source?.pendingCompletedDay === true
          ? []
          : Array.isArray(cfg?.campaignValueRevenueTotals)
          ? cfg.campaignValueRevenueTotals.filter(
              (item: any) => item?.revenue != null && Number.isFinite(Number(item.revenue)),
            )
          : [];
        return [String(source?.sourceId || ""), source?.revenue != null &&
          Number(totals.reduce((sum: number, item: any) => sum + Number(item.revenue), 0).toFixed(2)) === Number(source.revenue) ? totals : []];
      }),
    );
  }, [revenueDisplaySources]);

  const removeHubSpotRevenueItem = async () => {
    const pending = deletingHubSpotRevenueItem;
    if (!pending || !campaignId) return;
    setDeletingHubSpotRevenueItemPending(true);
    try {
      const source = pending.source;
      const sourceId = String(source?.sourceId || source?.id || "").trim();
      const rawMappingConfig = source?.mappingConfig;
      const expectedSourceMappingConfig = typeof rawMappingConfig === "string"
        ? rawMappingConfig
        : JSON.stringify(rawMappingConfig || {});
      const cfg = typeof rawMappingConfig === "string" ? JSON.parse(rawMappingConfig) : rawMappingConfig;
      const selectedValues = Array.isArray(cfg?.selectedValues)
        ? cfg.selectedValues.map((value: any) => String(value).trim()).filter(Boolean)
        : [];
      const campaignValue = pending.campaignValue.trim();
      const remainingSelectedValues = selectedValues.filter((value: string) => value !== campaignValue);
      if (!sourceId || !campaignValue || remainingSelectedValues.length === selectedValues.length) {
        throw new Error("This HubSpot deal is no longer part of the saved source. Refresh and try again.");
      }

      const request = remainingSelectedValues.length === 0
        ? fetch(`/api/campaigns/${campaignId}/revenue-sources/${sourceId}?platformContext=ga4`, { method: "DELETE", credentials: "include" })
        : fetch(`/api/campaigns/${campaignId}/hubspot/save-mappings`, {
            method: "POST",
            credentials: "include",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              sourceId,
              campaignProperty: String(cfg?.campaignProperty || "dealname"),
              selectedValues: remainingSelectedValues,
              revenueProperty: String(cfg?.revenueProperty || "amount"),
              conversionValueProperty: null,
              valueSource: "revenue",
              revenueClassification: String(cfg?.revenueClassification || "offsite_not_in_ga4"),
              days: Number.isFinite(Number(cfg?.days)) ? Number(cfg.days) : 3650,
              dateField: String(cfg?.dateField || "closedate"),
              campaignDisplayName: cfg?.campaignDisplayName ? String(cfg.campaignDisplayName) : null,
              pipelineEnabled: cfg?.pipelineEnabled === true,
              pipelineStageId: cfg?.pipelineEnabled === true ? String(cfg?.pipelineStageId || "") : null,
              pipelineStageLabel: cfg?.pipelineEnabled === true ? String(cfg?.pipelineStageLabel || "") : null,
              platformContext: "ga4",
              expectedSourceMappingConfig,
              ...(Array.isArray(cfg?.campaignMappings)
                ? { campaignMappings: cfg.campaignMappings.filter((mapping: any) => String(mapping?.crmValue || "").trim() !== campaignValue) }
                : {}),
            }),
          });
      const resp = await request;
      const json = await resp.json().catch(() => null);
      if (!resp.ok || json?.success === false) {
        if (resp.status === 409) {
          void queryClient.refetchQueries({ queryKey: [`/api/campaigns/${campaignId}/revenue-sources`], exact: false });
        }
        throw new Error(json?.error || "Failed to remove HubSpot deal");
      }

      void refetchGA4PublicationStatus();
      queryClient.invalidateQueries({ queryKey: [`/api/campaigns/${campaignId}/revenue-totals`], exact: false });
      queryClient.invalidateQueries({ queryKey: [`/api/campaigns/${campaignId}/revenue-to-date`], exact: false });
      queryClient.invalidateQueries({ queryKey: [`/api/campaigns/${campaignId}/revenue-sources`], exact: false });
      queryClient.invalidateQueries({ queryKey: [`/api/campaigns/${campaignId}/revenue-breakdown`], exact: false });
      queryClient.invalidateQueries({ queryKey: [`/api/campaigns/${campaignId}/revenue-daily`], exact: false });
      queryClient.invalidateQueries({ queryKey: ["/api/hubspot", campaignId, "pipeline-proxy"], exact: false });
      queryClient.invalidateQueries({ queryKey: [`/api/platforms/google_analytics/kpis`, campaignId], exact: false });
      queryClient.invalidateQueries({ queryKey: [`/api/platforms/google_analytics/benchmarks`, String(campaignId)], exact: false });
      queryClient.invalidateQueries({ queryKey: ["/api/platforms/google_analytics/reports", campaignId], exact: false });
      void refreshNotificationQueries();
      await Promise.all([
        queryClient.refetchQueries({ queryKey: [`/api/campaigns/${campaignId}/revenue-to-date`], exact: false }),
        queryClient.refetchQueries({ queryKey: [`/api/campaigns/${campaignId}/revenue-sources`], exact: false }),
        queryClient.refetchQueries({ queryKey: [`/api/campaigns/${campaignId}/revenue-breakdown`], exact: false }),
        queryClient.refetchQueries({ queryKey: ["/api/hubspot", campaignId, "pipeline-proxy"], exact: false }),
      ]);
      toast({ title: "HubSpot deal removed", description: `${campaignValue} was removed. Total Revenue will update when processing finishes.` });
    } catch (error: any) {
      toast({ title: "Remove failed", description: error?.message || "Please try again.", variant: "destructive" });
    } finally {
      setDeletingHubSpotRevenueItemPending(false);
      setDeletingHubSpotRevenueItem(null);
    }
  };

  const removeSalesforceRevenueItem = async () => {
    const pending = deletingSalesforceRevenueItem;
    if (!pending || !campaignId) return;
    setDeletingSalesforceRevenueItemPending(true);
    try {
      const source = pending.source;
      const sourceId = String(source?.sourceId || source?.id || "").trim();
      const rawMappingConfig = source?.mappingConfig;
      const expectedSourceMappingConfig = typeof rawMappingConfig === "string"
        ? rawMappingConfig
        : JSON.stringify(rawMappingConfig || {});
      const cfg = typeof rawMappingConfig === "string" ? JSON.parse(rawMappingConfig) : rawMappingConfig;
      const selectedValues = Array.isArray(cfg?.selectedValues)
        ? cfg.selectedValues.map((value: any) => String(value).trim()).filter(Boolean)
        : [];
      const campaignValue = pending.campaignValue.trim();
      const remainingSelectedValues = selectedValues.filter((value: string) => value !== campaignValue);
      if (!sourceId || !campaignValue || remainingSelectedValues.length === selectedValues.length) {
        throw new Error("This Salesforce opportunity is no longer part of the saved source. Refresh and try again.");
      }

      const request = remainingSelectedValues.length === 0
        ? fetch(`/api/campaigns/${campaignId}/revenue-sources/${sourceId}?platformContext=ga4`, { method: "DELETE", credentials: "include" })
        : fetch(`/api/campaigns/${campaignId}/salesforce/save-mappings`, {
            method: "POST",
            credentials: "include",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              sourceId,
              campaignField: String(cfg?.campaignField || "Name"),
              selectedValues: remainingSelectedValues,
              revenueField: String(cfg?.revenueField || "Amount"),
              conversionValueField: cfg?.conversionValueField ? String(cfg.conversionValueField) : null,
              valueSource: cfg?.valueSource === "conversion_value" ? "conversion_value" : "revenue",
              revenueClassification: String(cfg?.revenueClassification || "offsite_not_in_ga4"),
              days: Number.isFinite(Number(cfg?.days)) ? Number(cfg.days) : 3650,
              dateField: String(cfg?.dateField || "CloseDate"),
              campaignDisplayName: cfg?.campaignDisplayName ? String(cfg.campaignDisplayName) : null,
              pipelineEnabled: cfg?.pipelineEnabled === true,
              pipelineStageName: cfg?.pipelineEnabled === true ? String(cfg?.pipelineStageName || "") : null,
              pipelineStageLabel: cfg?.pipelineEnabled === true ? String(cfg?.pipelineStageLabel || "") : null,
              platformContext: "ga4",
              expectedSourceMappingConfig,
              ...(Array.isArray(cfg?.campaignMappings)
                ? { campaignMappings: cfg.campaignMappings.filter((mapping: any) => String(mapping?.crmValue || "").trim() !== campaignValue) }
                : {}),
            }),
          });
      const resp = await request;
      const json = await resp.json().catch(() => null);
      if (!resp.ok || json?.success === false) {
        if (resp.status === 409) {
          void queryClient.refetchQueries({ queryKey: [`/api/campaigns/${campaignId}/revenue-sources`], exact: false });
        }
        throw new Error(json?.error || "Failed to remove Salesforce opportunity");
      }

      void refetchGA4PublicationStatus();
      queryClient.invalidateQueries({ queryKey: [`/api/campaigns/${campaignId}/revenue-totals`], exact: false });
      queryClient.invalidateQueries({ queryKey: [`/api/campaigns/${campaignId}/revenue-to-date`], exact: false });
      queryClient.invalidateQueries({ queryKey: [`/api/campaigns/${campaignId}/revenue-sources`], exact: false });
      queryClient.invalidateQueries({ queryKey: [`/api/campaigns/${campaignId}/revenue-breakdown`], exact: false });
      queryClient.invalidateQueries({ queryKey: [`/api/campaigns/${campaignId}/revenue-daily`], exact: false });
      queryClient.invalidateQueries({ queryKey: ["/api/salesforce", campaignId, "pipeline-proxy"], exact: false });
      queryClient.invalidateQueries({ queryKey: [`/api/platforms/google_analytics/kpis`, campaignId], exact: false });
      queryClient.invalidateQueries({ queryKey: [`/api/platforms/google_analytics/benchmarks`, String(campaignId)], exact: false });
      queryClient.invalidateQueries({ queryKey: ["/api/platforms/google_analytics/reports", campaignId], exact: false });
      void refreshNotificationQueries();
      await Promise.all([
        queryClient.refetchQueries({ queryKey: [`/api/campaigns/${campaignId}/revenue-to-date`], exact: false }),
        queryClient.refetchQueries({ queryKey: [`/api/campaigns/${campaignId}/revenue-sources`], exact: false }),
        queryClient.refetchQueries({ queryKey: [`/api/campaigns/${campaignId}/revenue-breakdown`], exact: false }),
        queryClient.refetchQueries({ queryKey: ["/api/salesforce", campaignId, "pipeline-proxy"], exact: false }),
      ]);
      toast({ title: "Salesforce opportunity removed", description: `${campaignValue} was removed. Total Revenue will update when processing finishes.` });
    } catch (error: any) {
      toast({ title: "Remove failed", description: error?.message || "Please try again.", variant: "destructive" });
    } finally {
      setDeletingSalesforceRevenueItemPending(false);
      setDeletingSalesforceRevenueItem(null);
    }
  };

  const selectedPeriodLabel = ga4ReportDate ? `Daily (UTC: ${ga4ReportDate})` : "Daily";

  const ga4DailyLatestStoredDate = String((ga4DailyResp as any)?.latestStoredDailyDate || ga4ReportDate || "").trim();
  const overviewGA4ReportingDate = ga4ConnectionUsable && !ga4DailyPlaceholder
    && String(ga4DailyResp?.propertyId || "") === selectedGA4PropertyId ? ga4DailyLatestStoredDate : "";
  const overviewGA4MetadataAvailable = ga4ConnectionUsable && !ga4DailyPlaceholder
    && String(ga4DailyResp?.propertyId || "") === selectedGA4PropertyId;
  const overviewGA4ReportingStartDate = overviewGA4MetadataAvailable ? String(ga4DailyResp?.overviewStartDate || "") : "";
  const adComparisonNativeCampaignRevenueRows = useMemo(() => {
    if (!ga4ConnectionUsable || breakdownPlaceholder || adComparisonBreakdownPlaceholder || !campaignBreakdownRevenueVerified
      || !overviewGA4ReportingStartDate || !overviewGA4ReportingDate
      || ![ga4Breakdown, adComparisonBreakdown].every(report => report?.propertyId === selectedGA4PropertyId
        && report?.startDate === overviewGA4ReportingStartDate && report?.endDate === overviewGA4ReportingDate)
      || !ga4Breakdown?.lastUpdated || ga4Breakdown.lastUpdated !== adComparisonBreakdown?.lastUpdated
      || !campaignBreakdownNativeRows.every((row: any) => typeof row.revenue === "number" && Number.isFinite(row.revenue))
      || Number(campaignBreakdownAgg.reduce((sum, row) => sum + row.unroundedRevenue, 0).toFixed(2)) !== adComparisonNativeRevenue) return undefined;
    return campaignBreakdownAgg;
  }, [ga4ConnectionUsable, breakdownPlaceholder, adComparisonBreakdownPlaceholder, campaignBreakdownRevenueVerified,
    overviewGA4ReportingStartDate, overviewGA4ReportingDate, ga4Breakdown, adComparisonBreakdown, selectedGA4PropertyId,
    campaignBreakdownNativeRows, campaignBreakdownAgg, adComparisonNativeRevenue]);
  const overviewGA4ReportingTimeZone = normalizeClientReportingTimeZone(ga4DailyResp?.reportingTimeZone);
  const overviewFinancialWindow = overviewFinancialSnapshot?.metrics?.financialDaily?.currentValueWindow;
  const overviewFinancialReportingTimeZone = normalizeClientReportingTimeZone(overviewFinancialWindow?.reportingTimeZone);
  // Stored timestamps describe the displayed data, never a scheduled start or a failed attempt.
  const overviewGA4UpdatedAt = overviewGA4ReportingDate && ga4DailyResp?.providerRefreshOutcome !== "simulated"
    && Number.isFinite(Date.parse(ga4DailyResp?.lastUpdated || ""))
      ? formatReportingTimestampLabel(ga4DailyResp.lastUpdated, overviewGA4ReportingTimeZone) : "Not available yet";
  const overviewFinancialUpdatedAt = overviewFinancialReportingDate
    && Number.isFinite(Date.parse(overviewFinancialSnapshot?.recordedAt || ""))
      ? formatReportingTimestampLabel(overviewFinancialSnapshot.recordedAt, overviewFinancialReportingTimeZone) : "Not available yet";
  const overviewRefreshScheduleHours = ga4DailyResp?.refreshScheduleHours;
  const overviewRefreshScheduleMinute = ga4DailyResp?.refreshScheduleMinute;
  const overviewRefreshSchedule = overviewGA4MetadataAvailable && Array.isArray(overviewRefreshScheduleHours)
    && overviewRefreshScheduleHours.length > 0 && overviewRefreshScheduleHours.every((hour: any) => Number.isInteger(hour) && hour >= 0 && hour <= 23)
    && Number.isInteger(overviewRefreshScheduleMinute) && overviewRefreshScheduleMinute >= 0 && overviewRefreshScheduleMinute <= 59
    && ga4DailyResp?.refreshScheduleTimeZone
      ? `${overviewRefreshScheduleHours.map((hour: number) => `${String(hour).padStart(2, "0")}:${String(overviewRefreshScheduleMinute).padStart(2, "0")}`).join(", ")} (${ga4DailyResp.refreshScheduleTimeZone})`
      : "Schedule unavailable";
  const ga4DailyExpectedThroughDate = String((ga4DailyResp as any)?.dataThroughDate || "").trim();
  const ga4DailyProviderCoverageThroughDate = String((ga4DailyResp as any)?.providerCoverageThroughDate || "").trim();
  const ga4DailyRefreshIsStale = (ga4DailyResp as any)?.refreshIsStale === true;
  const ga4DailyRefreshStatus = ga4ConnectionUsable && !ga4Error && !ga4DailyPlaceholder
    && String(ga4DailyResp?.propertyId || "") === selectedGA4PropertyId
      ? String(!ga4PublicationStatusError && ga4PublicationStatus?.refreshStatus || ga4DailyResp?.refreshStatus || "") : "";
  const ga4RefreshStatusText = ga4DailyRefreshStatus === "running" ? "GA4 refresh in progress"
    : ga4DailyRefreshStatus === "failed" ? "Last GA4 refresh failed"
    : ga4DailyRefreshStatus === "delayed" ? "GA4 update is overdue"
    : ga4DailyRefreshStatus === "pending" ? "Waiting for scheduled GA4 refresh"
    : ga4ProvisionalNotice(ga4DailyResp?.reportingMode) ? "Available GA4 data, updated at scheduled refreshes" : "Imported GA4 data, updated daily";
  const ga4DailyFreshnessAvailable = ga4ConnectionUsable && Boolean(ga4DailyResp);
  const ga4DailyFreshnessLabel = !ga4DailyFreshnessAvailable
    ? "Unavailable"
    : ga4DailyRefreshStatus === "running" || ga4DailyRefreshStatus === "failed"
      ? ga4RefreshStatusText
    : ga4DailyRefreshIsStale
      ? `Delayed — through ${ga4DailyLatestStoredDate || "no stored day"}`
      : ga4DailyProviderCoverageThroughDate
        ? `Checked through ${ga4DailyProviderCoverageThroughDate}; latest activity ${ga4DailyLatestStoredDate || "none"}`
      : `Through ${ga4DailyLatestStoredDate || ga4DailyExpectedThroughDate || "no stored day"}`;
  const provenanceProperty =
    (ga4Diagnostics as any)?.connection?.displayName ||
    (ga4Diagnostics as any)?.connection?.propertyName ||
    (ga4Metrics as any)?.propertyId ||
    (ga4Connection as any)?.connections?.find((c: any) => c?.isPrimary)?.displayName ||
    (ga4Connection as any)?.connections?.[0]?.displayName ||
    "GA4";
  const provenancePropertyId =
    (ga4Diagnostics as any)?.connection?.propertyId ||
    (ga4Metrics as any)?.propertyId ||
    (ga4Connection as any)?.connections?.find((c: any) => c?.isPrimary)?.propertyId ||
    (ga4Connection as any)?.connections?.[0]?.propertyId ||
    "";
  const selectedGA4Connection =
    availableGA4Properties.find((p) => String(p?.propertyId || "") === String(selectedGA4PropertyId || "")) ||
    availableGA4Properties.find((p) => p?.isPrimary) ||
    availableGA4Properties[0] ||
    null;
  const ga4ContentInitializing =
    (ga4ConnectionUsable &&
      !selectedGA4PropertyId) ||
    (!!campaignId &&
      ga4ConnectionUsable &&
      !!selectedGA4PropertyId &&
      activeTab !== "kpis" && activeTab !== "benchmarks" &&
      !ga4ToDateResp &&
      (ga4ToDateLoading || (!ga4Metrics && (ga4Loading || breakdownLoading))));
  const ga4SummaryTotalsInitializing =
    !!campaignId &&
    !!ga4Connection?.connected &&
    !!selectedGA4PropertyId &&
    !overviewSummaryAvailable &&
    ga4Loading;
  const renderSummaryValue = (value: string) => ga4SummaryTotalsInitializing
    ? <span className="block h-8 w-16 bg-muted rounded animate-pulse" />
    : overviewSummaryAvailable ? value : "Unavailable";
  const renderFinancialValue = (loading: boolean, available: boolean, value: string, unavailableLabel = "Unavailable") => loading
    ? <span className="block h-8 w-20 bg-muted rounded animate-pulse" />
    : available ? value : unavailableLabel;
  const formatConnectionTimestamp = (value: any) => {
    if (!value) return "Not available yet";
    const d = new Date(value);
    return Number.isNaN(d.getTime()) ? String(value) : d.toLocaleString();
  };
  const headerClientName = clients.find((client) => client.id === (campaign as any)?.clientId)?.name || "—";
  const headerPropertyCampaigns = selectedGa4CampaignFilterList.length > 0 ? selectedGa4CampaignFilterList.join(", ") : "All campaigns";
  const diagnosticsWarnings: string[] = Array.isArray((ga4Diagnostics as any)?.warnings) ? (ga4Diagnostics as any).warnings : [];
  // Hide warnings that are noisy/confusing in the MVP UI.
  const visibleDiagnosticsWarnings = diagnosticsWarnings.filter((w) => {
    const s = String(w || "");
    return !s.startsWith("Total Conversions match Total Users.");
  });
  const watchedKpiFormValues = kpiForm.watch();
  const isKpiEditUnchanged = Boolean(editingKPI) && (!kpiEditInitialValues || areKpiFormValuesEqual(watchedKpiFormValues, kpiEditInitialValues));
  const isKpiCreateRequiredFieldsMissing = !editingKPI && (!String(watchedKpiFormValues.name || "").trim() || !String(watchedKpiFormValues.targetValue || "").trim());
  const isAnalyticsSavePending = createKPIMutation.isPending || updateKPIMutation.isPending || createBenchmarkMutation.isPending || updateBenchmarkMutation.isPending;
  const isKpiSubmitDisabled = isAnalyticsSavePending || isKpiEditUnchanged || isKpiCreateRequiredFieldsMissing;
  const isBenchmarkEditUnchanged = Boolean(editingBenchmark) && (!benchmarkEditInitialValues || areBenchmarkFormValuesEqual(newBenchmark, benchmarkEditInitialValues));
  const isBenchmarkCreateRequiredFieldsMissing = !editingBenchmark && (!String(newBenchmark.name || "").trim() || !String(newBenchmark.benchmarkValue || "").trim());
  const isBenchmarkSubmitDisabled = isAnalyticsSavePending || isBenchmarkEditUnchanged || isBenchmarkCreateRequiredFieldsMissing;
  const ga4ReportFormSignature = getGA4ReportFormSignature(ga4ReportForm);
  const isGA4ReportEditUnchanged = Boolean(editingGA4ReportId) && (!ga4ReportEditInitialSignature || ga4ReportFormSignature === ga4ReportEditInitialSignature);
  const isGA4ReportSubmitDisabled = !ga4ReportForm.name
    || !ga4ReportForm.reportType
    || (!ga4ReportForm.scheduleEnabled && !editingGA4ReportId && (ga4PublicationDisplayPending || ga4PublicationDisplayFailed || isGA4OverviewReportDetailBlocked(ga4ReportForm.reportType, ga4ReportForm.configuration)))
    || createGA4ReportMutation.isPending
    || updateGA4ReportMutation.isPending
    || isGA4ReportEditUnchanged;

  if (campaignLoading) {
    return (
      <div className="min-h-screen bg-background">
        <Navigation />
        <div className="flex">
          <Sidebar />
          <main className="flex-1 p-8">
            <div className="space-y-6">
              <div className="h-8 bg-muted rounded animate-pulse"></div>
              <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-4">
                {[...Array(4)].map((_, i) => (
                  <div key={i} className="h-24 bg-muted rounded animate-pulse"></div>
                ))}
              </div>
            </div>
          </main>
        </div>
      </div>
    );
  }

  // Prevent a "flash" of the GA4 connection flow before the connection check finishes.
  if (ga4ConnLoading || (!ga4ConnectionUsable && (revenueSourcesLoading || spendSourcesLoading))) {
    return (
      <div className="min-h-screen bg-background">
        <Navigation />
        <div className="flex">
          <Sidebar />
          <main className="flex-1 p-8">
            <div className="space-y-6">
              <div className="h-8 bg-muted rounded animate-pulse"></div>
              <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-4">
                {[...Array(4)].map((_, i) => (
                  <div key={i} className="h-24 bg-muted rounded animate-pulse"></div>
                ))}
              </div>
            </div>
          </main>
        </div>
      </div>
    );
  }

  if (ga4ConnectionError && !ga4Connection) {
    return (
      <div className="min-h-screen bg-background">
        <Navigation />
        <div className="flex">
          <Sidebar />
          <main className="flex-1 p-8">
            <div className="rounded-xl border border-destructive/30 bg-destructive/10 px-4 py-4 text-sm text-destructive">
              Unable to load the GA4 connection status. Refresh the page to try again.
            </div>
          </main>
        </div>
      </div>
    );
  }

  if (!campaign) {
    return (
      <div className="min-h-screen bg-background">
        <Navigation />
        <div className="flex">
          <Sidebar />
          <main className="flex-1 p-8">
            <div className="text-center py-12">
              <h2 className="text-2xl font-bold text-foreground mb-4">
                {campaignError && (campaignError as any).status !== 404 ? "Unable to load campaign" : "Campaign not found"}
              </h2>
              {campaignError && (campaignError as any).status !== 404 && (
                <div className="mb-4">
                  <p className="text-muted-foreground/70 mb-3">The campaign could not be loaded. Please try again.</p>
                  <Button onClick={() => void refetchCampaign()}>Try again</Button>
                </div>
              )}
              <Link href="/campaigns">
                <Button>
                  <ArrowLeft className="w-4 h-4 mr-2" />
                  Back to Campaigns
                </Button>
              </Link>
            </div>
          </main>
        </div>
      </div>
    );
  }

  // Keep exact persisted financial-source cleanup reachable even when no GA4 property is usable.
  if (!ga4ConnectionUsable && !persistedFinancialSourceCleanupAvailable) {
    return (
      <div className="min-h-screen bg-background">
        <Navigation />
        <div className="flex">
          <Sidebar />
          <main className="flex-1 p-8">
            <div className="mb-8">
              <div className="flex items-center space-x-4 mb-6">
                <div>
                  <h1 className="text-3xl font-bold text-foreground">Google Analytics Metrics</h1>
                  <p className="text-muted-foreground/70 mt-1">for {campaign.name}</p>
                </div>
              </div>
            </div>

            <div className="flex items-center justify-center min-h-[400px]">
              <div className="text-center">
                <div className="mx-auto w-16 h-16 bg-orange-100 rounded-full flex items-center justify-center mb-6">
                  <SiGoogleanalytics className="w-8 h-8 text-orange-500" />
                </div>
                <h2 className="text-2xl font-bold text-foreground mb-4">Connect Google Analytics</h2>
                <p className="text-muted-foreground/70 mb-8 max-w-md">
                  Connect your Google Analytics account to view detailed metrics and insights for this campaign.
                </p>
                <GA4ConnectionFlow
                  campaignId={campaign.id}
                  onConnectionSuccess={() => {
                    window.location.reload();
                  }}
                />
              </div>
            </div>
          </main>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-background">
      <Navigation />

      <div className="flex">
        <Sidebar />

        <main className="flex-1 p-8">
          {/* Header */}
          {isAnalyticsSavePending && (
            <div role="status" aria-live="polite" className="fixed bottom-4 right-4 z-50 max-w-sm rounded-lg border border-blue-200 bg-blue-50 p-3 text-sm text-blue-800 dark:border-blue-800 dark:bg-blue-950 dark:text-blue-200">
              Saving changes… You can keep viewing this page. Confirmation will appear when saving finishes.
            </div>
          )}
          <div className="mb-8">
            <div className="flex items-center justify-between mb-6">
              <div className="flex items-center space-x-4">
                <div>
                  <div className="flex items-center space-x-3 mb-2">
                    <SiGoogleanalytics className="w-8 h-8 text-orange-500" />
                    <h1 className="text-3xl font-bold text-foreground">Google Analytics</h1>
                  </div>
                </div>
              </div>

              <div className="flex items-center space-x-3">
                {selectedGa4CampaignFilterList.length > 0 && (
                  <div className="flex items-center gap-1.5 flex-wrap max-w-md">
                    {selectedGa4CampaignFilterList.slice(0, 3).map((name) => (
                      <span
                        key={name}
                        className="inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium bg-blue-50 text-blue-700 dark:bg-blue-900/30 dark:text-blue-300 border border-blue-200 dark:border-blue-800 max-w-[160px] truncate"
                        title={name}
                      >
                        {name}
                      </span>
                    ))}
                    {selectedGa4CampaignFilterList.length > 3 && (
                      <span
                        className="inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium bg-muted text-muted-foreground/70"
                        title={selectedGa4CampaignFilterList.slice(3).join(", ")}
                      >
                        +{selectedGa4CampaignFilterList.length - 3} more
                      </span>
                    )}
                  </div>
                )}
              </div>
            </div>
            <Card data-testid="insights-scope-context">
              <CardContent className="p-4 text-sm text-muted-foreground/80 space-y-1">
                <div data-testid="insights-scope-client"><span className="font-medium text-foreground">Client:</span> {headerClientName}</div>
                <div data-testid="insights-scope-campaign"><span className="font-medium text-foreground">Campaign:</span> {campaign.name}</div>
                <div data-testid="insights-scope-property"><span className="font-medium text-foreground">GA4 Property ID:</span> {ga4ConnectionUsable ? (provenancePropertyId || provenanceProperty) : "Unavailable"}</div>
                <div data-testid="insights-scope-filter"><span className="font-medium text-foreground">Imported Campaigns:</span> {headerPropertyCampaigns}</div>
                <div data-testid="ga4-imported-dates"><span className="font-medium text-foreground">Imported Campaign Dates:</span> {overviewGA4ReportingStartDate && overviewGA4ReportingDate
                  ? `${formatReportingDateLabel(overviewGA4ReportingStartDate)} – ${formatReportingDateLabel(overviewGA4ReportingDate)}`
                  : "Not available yet"}</div>
              </CardContent>
            </Card>
            {!ga4ConnectionUsable && (
              <div
                className="mt-4 flex items-center gap-2 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900"
                data-testid="ga4-financial-cleanup-state"
              >
                <AlertTriangle className="h-4 w-4 shrink-0" />
                <span>GA4 metrics are unavailable. Saved financial sources remain available below for review or removal.</span>
              </div>
            )}
            {/* Intentionally no inline "Data warnings" banner in the MVP UI (keeps the page clean for execs). */}
          </div>

          {/* Connected Properties Management */}
          {ga4Connection?.connected && ga4Connection?.totalConnections > 1 && (
            <Card className="mb-8">
              <CardHeader>
                <CardTitle className="flex items-center justify-between">
                  <div className="flex items-center space-x-2">
                    <Globe className="w-5 h-5" />
                    <span>Connected GA4 Properties ({ga4Connection?.totalConnections})</span>
                  </div>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      // Open connection flow to add another property
                      window.location.href = `/campaigns/${campaignId}/ga4-metrics?add-property=true`;
                    }}
                    data-testid="button-add-property"
                  >
                    <Plus className="w-4 h-4 mr-2" />
                    Add Property
                  </Button>
                </CardTitle>
              </CardHeader>
              <CardContent>
                <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-3">
                  {ga4Connection?.connections?.map((connection: any, index: number) => (
                    <div
                      key={connection.id}
                      className={`p-4 rounded-lg border ${connection.isPrimary
                        ? 'border-blue-200 bg-blue-50 dark:border-blue-800 dark:bg-blue-950'
                        : 'border-border bg-muted'
                        }`}
                      data-testid={`property-card-${connection.id}`}
                    >
                      <div className="flex items-start justify-between">
                        <div className="flex-1">
                          <div className="flex items-center space-x-2 mb-2">
                            <h4 className="font-medium text-foreground">
                              {connection.displayName || connection.propertyName}
                            </h4>
                            {connection.isPrimary && (
                              <Badge variant="secondary" className="text-xs">
                                Primary
                              </Badge>
                            )}
                          </div>
                          <p className="text-sm text-muted-foreground/70 mb-1">
                            Property ID: {connection.propertyId}
                          </p>
                          {connection.websiteUrl && (
                            <p className="text-sm text-muted-foreground/70 mb-2">
                              {connection.websiteUrl}
                            </p>
                          )}
                          <p className="text-xs text-muted-foreground">
                            Connected {new Date(connection.connectedAt).toLocaleDateString()}
                          </p>
                        </div>

                        <DropdownMenu>
                          <DropdownMenuTrigger asChild>
                            <Button variant="ghost" size="sm" data-testid={`menu-${connection.id}`}>
                              <MoreVertical className="w-4 h-4" />
                            </Button>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="end">
                            {!connection.isPrimary && (
                              <DropdownMenuItem
                                onClick={async () => {
                                  try {
                                    const response = await fetch(
                                      `/api/campaigns/${campaignId}/ga4-connections/${connection.id}/primary`,
                                      { method: 'PUT' }
                                    );
                                    if (response.ok) {
                                      const nextPrimaryPropertyId = String(connection.propertyId || "");
                                      if (nextPrimaryPropertyId) {
                                        setSelectedGA4PropertyId(nextPrimaryPropertyId);
                                      }
                                      queryClient.invalidateQueries({ queryKey: ["/api/ga4/check-connection", campaignId] });
                                      queryClient.invalidateQueries({ queryKey: ["/api/campaigns", campaignId, "ga4-connections"] });
                                      queryClient.invalidateQueries({ queryKey: ["/api/campaigns", campaignId, "ga4-daily"], exact: false });
                                      queryClient.invalidateQueries({ queryKey: ["/api/campaigns", campaignId, "ga4-diagnostics"], exact: false });
                                      queryClient.invalidateQueries({ queryKey: ["/api/campaigns", campaignId, "ga4-breakdown"], exact: false });
                                      queryClient.invalidateQueries({ queryKey: [`/api/campaigns/${campaignId}/ga4-to-date`], exact: false });
                                      toast({ title: "Primary property updated" });
                                    }
                                  } catch (error) {
                                    toast({ title: "Failed to set primary property", variant: "destructive" });
                                  }
                                }}
                                data-testid={`action-set-primary-${connection.id}`}
                              >
                                Set as Primary
                              </DropdownMenuItem>
                            )}
                            {ga4Connection?.totalConnections > 1 && (
                              <DropdownMenuItem
                                className="text-red-600"
                                onClick={async () => {
                                  if (confirm('Are you sure you want to remove this GA4 property?')) {
                                    try {
                                      const response = await fetch(`/api/ga4-connections/${connection.id}`, {
                                        method: 'DELETE',
                                        credentials: 'include',
                                      });
                                      if (response.ok) {
                                        queryClient.invalidateQueries({ queryKey: ["/api/ga4/check-connection", campaignId] });
                                        queryClient.invalidateQueries({ queryKey: ["/api/campaigns", campaignId, "ga4-connections"] });
                                        toast({ title: "GA4 property removed" });
                                      }
                                    } catch (error) {
                                      toast({ title: "Failed to remove property", variant: "destructive" });
                                    }
                                  }
                                }}
                                data-testid={`action-remove-${connection.id}`}
                              >
                                <Trash2 className="w-4 h-4 mr-2" />
                                Remove
                              </DropdownMenuItem>
                            )}
                          </DropdownMenuContent>
                        </DropdownMenu>
                      </div>
                    </div>
                  ))}
                </div>
              </CardContent>
            </Card>
          )}

          {/* Diagnostics dialog removed from main GA4 page UI */}

          {ga4ContentInitializing ? (
            <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-4 mb-8">
              {[...Array(6)].map((_, i) => (
                <div key={i} className="h-32 bg-muted rounded animate-pulse"></div>
              ))}
            </div>
          ) : (
            <>
              {/* Charts and Detailed Analytics */}
              <Tabs value={ga4ConnectionUsable ? activeTab : "overview"} onValueChange={handleActiveTabChange} className="space-y-6">
                <TabsList className={ga4ConnectionUsable ? "flex h-auto w-full justify-start gap-2 overflow-x-auto [&>button]:flex-1 [&>button]:min-w-max [&>button]:whitespace-nowrap" : "grid w-full grid-cols-1"}>
                  <TabsTrigger value="overview">Overview</TabsTrigger>
                  {ga4ConnectionUsable && (
                    <>
                  <TabsTrigger value="campaigns">Campaign Comparison</TabsTrigger>
                  <TabsTrigger value="kpis">KPIs</TabsTrigger>
                  <TabsTrigger value="benchmarks">Benchmarks</TabsTrigger>
                  <TabsTrigger value="insights">Insights</TabsTrigger>
                  <TabsTrigger value="reports">Reports</TabsTrigger>
                    </>
                  )}
                </TabsList>

                {ga4DailyResp !== undefined && ga4PublicationDisplayFailed && (
                  <p className="text-sm text-muted-foreground" role="status" data-testid="ga4-publication-display-status">
                    {`Some figures could not refresh (${ga4FailedPublicationSection}). Previously loaded values remain visible; the page will check again automatically.`}
                  </p>
                )}

                {activeTab === "overview" && overviewVisibleDataUsingLastGoodData && (
                  <div className="mb-4 flex items-center gap-2 rounded-xl border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm text-destructive">
                    <AlertTriangle className="h-4 w-4 shrink-0" />
                    <span>Some Overview data could not refresh. Last successful values remain visible where available; unavailable values are marked.</span>
                  </div>
                )}

                {activeTab === "overview" && overviewFinancialRefreshWarning && (
                  <div className="mb-4 flex items-center gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-sm" role="status" data-testid="ga4-financial-refresh-warning">
                    <AlertTriangle className="h-4 w-4 shrink-0" />
                    <span>{overviewFinancialRefreshWarning === "earlier_update"
                      ? "Revenue, Spend and performance figures shown are from an earlier update than the GA4 figures. CPA uses the conversions saved with that earlier financial update."
                      : "We cannot confirm that the financial figures and GA4 figures shown are from the same update. CPA uses the conversions saved with the financial figures."}</span>
                  </div>
                )}

                {activeTab !== "overview" && activeTab !== "campaigns" && ga4ProvisionalNotice(ga4DailyResp?.reportingMode) && <p className="text-sm text-muted-foreground" data-testid="ga4-provisional-notice">{ga4ProvisionalNotice(ga4DailyResp?.reportingMode)}</p>}
                <TabsContent value="overview" className="fade-in">
                  <div className="space-y-8">
                    <div className="text-sm text-muted-foreground/70" data-testid="ga4-overview-reporting-dates">
                      <p><span className="font-medium">Last successful update:</span> {overviewGA4UpdatedAt}{overviewGA4UpdatedAt !== "Not available yet" ? ` (${overviewGA4ReportingTimeZone})` : ""} | <span className="font-medium">Scheduled refreshes:</span> {overviewRefreshSchedule}</p>
                    </div>
                    {/* Summary Cards */}
                    <div>
                      <div className="mb-3">
                        <h3 className="text-base font-semibold text-foreground">Summary</h3>
                        {ga4DailyRefreshStatus !== "pending" && <p className="text-sm text-muted-foreground/70" data-testid="ga4-refresh-status">{ga4RefreshStatusText}</p>}
                      </div>
                      <div className="grid gap-4 md:grid-cols-3 xl:grid-cols-5">
                        <Card>
                          <CardContent className="p-5">
                            <div className="flex items-center gap-1">
                              <p className="text-sm font-medium text-muted-foreground/70">Sessions</p>
                              <UITooltip>
                                <TooltipTrigger asChild>
                                  <button type="button" className="inline-flex" aria-label="About Sessions"><AlertCircle className="w-3.5 h-3.5 text-muted-foreground/70" /></button>
                                </TooltipTrigger>
                                <TooltipContent className="max-w-xs bg-slate-900 text-white border-slate-700">Sessions recorded by GA4 for the imported campaigns and dates. One user can have multiple sessions.</TooltipContent>
                              </UITooltip>
                            </div>
                            <p className="text-2xl font-bold text-foreground mt-1">
                              {renderSummaryValue(formatNumber(overviewSummaryTotals.sessions || 0))}
                            </p>
                          </CardContent>
                        </Card>
                        <Card>
                          <CardContent className="p-5">
                            <div className="flex items-center gap-1">
                              <p className="text-sm font-medium text-muted-foreground/70">Users</p>
                              <UITooltip>
                                <TooltipTrigger asChild>
                                  <button type="button" className="inline-flex" aria-label="About Users">
                                    <AlertCircle className="w-3.5 h-3.5 text-muted-foreground/70" />
                                  </button>
                                </TooltipTrigger>
                                <TooltipContent className="max-w-xs bg-slate-900 text-white border-slate-700">
                                  Distinct GA4 users for the displayed reporting period, across the selected campaigns. Returning users count once for this period.
                                </TooltipContent>
                              </UITooltip>
                            </div>
                            <p className="text-2xl font-bold text-foreground mt-1">
                              {overviewSummaryTotals.users === null ? "Unavailable" : renderSummaryValue(formatNumber(overviewSummaryTotals.users))}
                            </p>
                          </CardContent>
                        </Card>
                        <Card>
                          <CardContent className="p-5">
                            <div className="flex items-center gap-1">
                              <p className="text-sm font-medium text-muted-foreground/70">Conversions</p>
                              <UITooltip>
                                <TooltipTrigger asChild>
                                  <button type="button" className="inline-flex" aria-label="About Conversions"><AlertCircle className="w-3.5 h-3.5 text-muted-foreground/70" /></button>
                                </TooltipTrigger>
                                <TooltipContent className="max-w-xs bg-slate-900 text-white border-slate-700">GA4 key events attributed to the imported campaigns and dates. A session can contain more than one conversion.</TooltipContent>
                              </UITooltip>
                            </div>
                            <p className="text-2xl font-bold text-foreground mt-1">
                              {renderSummaryValue(formatConversionCredit(overviewSummaryTotals.conversions || 0))}
                            </p>
                          </CardContent>
                        </Card>
                        <Card>
                          <CardContent className="p-5">
                            <div className="flex items-center gap-1">
                              <p className="text-sm font-medium text-muted-foreground/70 whitespace-nowrap">Engagement Rate</p>
                              <UITooltip>
                                <TooltipTrigger asChild>
                                  <button type="button" className="inline-flex shrink-0" aria-label="About Engagement Rate"><AlertCircle className="w-3.5 h-3.5 text-muted-foreground/70" /></button>
                                </TooltipTrigger>
                                <TooltipContent className="max-w-xs bg-slate-900 text-white border-slate-700">Percentage of sessions GA4 classifies as engaged, across the imported campaigns and dates.</TooltipContent>
                              </UITooltip>
                            </div>
                            <p className="text-2xl font-bold text-foreground mt-1">
                              {renderSummaryValue(overviewSummaryTotals.sessions > 0 ? formatPercentage(rateToPercent(overviewSummaryEngagementRate)) : "Unavailable")}
                            </p>
                          </CardContent>
                        </Card>
                        <Card>
                          <CardContent className="p-5">
                            <div className="flex items-center gap-1">
                              <p className="text-sm font-medium text-muted-foreground/70">Conv. Rate</p>
                              <UITooltip>
                                <TooltipTrigger asChild>
                                  <button type="button" className="inline-flex" aria-label="About Conversion Rate"><AlertCircle className="w-3.5 h-3.5 text-muted-foreground/70" /></button>
                                </TooltipTrigger>
                                <TooltipContent className="max-w-xs bg-slate-900 text-white border-slate-700">Percentage of sessions with at least one key event, using GA4’s session conversion rate for the imported campaigns and dates.</TooltipContent>
                              </UITooltip>
                            </div>
                            <p className="text-2xl font-bold text-foreground mt-1">
                              {renderSummaryValue(overviewSummaryTotals.sessions > 0
                                ? (overviewSummaryTotals.conversionRate === null ? 'Unavailable' : formatPct(overviewSummaryTotals.conversionRate))
                                : "Unavailable")}
                            </p>
                          </CardContent>
                        </Card>
                      </div>
                    </div>

                    {/* Revenue & Financial */}
                    <div>
                      <div className="mb-3">
                        <h3 className="text-base font-semibold text-foreground">Revenue & Financial</h3>
                        <p className="text-sm text-muted-foreground/70">Connected-source financial inputs &amp; performance</p>
                      </div>
                      {/* Revenue, Spend, and Pipeline Proxy cards — always show when any financial data exists */}
                      <div className="grid gap-5 lg:grid-cols-3">
                        <div className="flex flex-col">
                          <h4 className="text-sm font-semibold text-foreground mb-2">Revenue</h4>
                        {/* Total Revenue */}
                        <Card className="flex-1">
                          <CardContent className="p-5">
                            <div className="flex items-center justify-between">
                              <p className="text-sm font-medium text-muted-foreground/70">Total Revenue</p>
                              {ga4ConnectionUsable && <button
                                onClick={() => { setEditingRevenueSource(null); setShowRevenueDialog(true); }}
                                className="p-1 rounded hover:bg-muted text-muted-foreground/70 hover:text-muted-foreground dark:hover:text-muted-foreground/60 transition-colors"
                                title="Add revenue source"
                              >
                                <Plus className="h-3.5 w-3.5" />
                              </button>}
                            </div>
                            <p className="text-2xl font-bold text-foreground mt-1">
                              {renderFinancialValue(financialDailySnapshotLoading, overviewFinancialRevenueAvailable, formatMoney(overviewFinancialRevenue))}
                            </p>
                            {revenueSourcesUnavailable ? (
                              <p className="mt-2 text-xs text-destructive">Sources unavailable</p>
                            ) : revenueSourcesCount > 0 && (
                              <button
                                type="button"
                                onClick={() => setShowRevenueSourcesDialog(true)}
                                className="mt-2 text-xs text-muted-foreground/70 hover:text-foreground"
                              >
                                Sources ({revenueSourcesCount})
                              </button>
                            )}
                          </CardContent>
                        </Card>
                        </div>
                        <div className="flex flex-col">
                          <h4 className="text-sm font-semibold text-foreground mb-2">Spend</h4>
                        {/* Total Spend */}
                        <Card className="flex-1">
                          <CardContent className="p-5">
                            <div className="flex items-center justify-between">
                              <p className="text-sm font-medium text-muted-foreground/70">Total Spend</p>
                              {ga4ConnectionUsable && <button
                                onClick={() => { setEditingSpendSource(null); setShowSpendDialog(true); }}
                                data-testid="ga4-add-spend-source"
                                  ref={addSpendSourceRef}
                                className="p-1 rounded hover:bg-muted text-muted-foreground/70 hover:text-muted-foreground dark:hover:text-muted-foreground/60 transition-colors"
                                title="Add spend source"
                              >
                                <Plus className="h-3.5 w-3.5" />
                              </button>}
                            </div>
                            <p className="text-2xl font-bold text-foreground mt-1">
                              {renderFinancialValue(financialDailySnapshotLoading, overviewFinancialSpendAvailable, formatMoney(overviewFinancialSpend))}
                            </p>
                            <div className="mt-2 min-h-4 text-xs">
                              {spendSourcesResp?.recentInstagramSpend?.currency === campaignCurrency && (
                                <p className="mb-1 text-muted-foreground" data-testid="ga4-recent-instagram-spend">
                                  Recent Instagram spend {formatMoney(spendSourcesResp.recentInstagramSpend.amount)} · {spendSourcesResp.recentInstagramSpend.startDate} – {spendSourcesResp.recentInstagramSpend.endDate}. Full history pending.
                                </p>
                              )}
                              {spendSourcesUnavailable ? (
                                <p className="text-destructive">Sources unavailable</p>
                              ) : spendSourcesCount > 0 && (
                                <button
                                  type="button"
                                  onClick={() => setShowSpendSourcesDialog(true)}
                                  className="text-muted-foreground/70 hover:text-foreground"
                                >
                                  Sources ({spendSourcesCount})
                                </button>
                              )}
                            </div>
                          </CardContent>
                        </Card>
                        </div>
                        <div className="flex flex-col">
                          <h4 className="text-sm font-semibold text-foreground mb-2">Pipeline Proxy</h4>
                          <Card className="flex-1">
                            <CardContent className="p-5">
                              <div className="flex items-start justify-between">
                                <p className="text-sm font-medium text-muted-foreground/70">Expected Revenue</p>
                                <Target className="h-4 w-4 text-muted-foreground/70" />
                              </div>
                              <p className="text-2xl font-bold text-foreground mt-1">
                                {renderFinancialValue(
                                  pipelineProxyLoading,
                                  !pipelineProxyUnavailable,
                                  hasPipelineProxy ? formatMoney(Number(pipelineProxyData.totalToDate || 0)) : "Not configured"
                                )}
                              </p>
                              {pipelineProxySourcesCount > 0 && (
                                <button
                                  type="button"
                                  onClick={() => setShowPipelineProxySourcesDialog(true)}
                                  className="mt-2 text-xs text-muted-foreground/70 hover:text-foreground"
                                >
                                  Sources ({pipelineProxySourcesCount})
                                </button>
                              )}
                            </CardContent>
                          </Card>
                        </div>
                      </div>
                      <div className="mt-5">
                        <h4 className="text-sm font-semibold text-foreground mb-2">Performance</h4>
                      <div className="grid gap-4 md:grid-cols-3 lg:grid-cols-4">
                        <Card>
                          <CardContent className="p-5">
                            <p className="text-sm font-medium text-muted-foreground/70">Profit</p>
                            <p className={`text-2xl font-bold mt-1 ${!overviewFinancialProfitAvailable ? "text-foreground" : overviewFinancialProfit >= 0 ? "text-emerald-600 dark:text-emerald-400" : "text-red-600 dark:text-red-400"}`}>
                              {renderFinancialValue(financialDailySnapshotLoading, overviewFinancialProfitAvailable, formatMoney(overviewFinancialProfit))}
                            </p>
                            <p className="text-xs text-muted-foreground/70 mt-1">Revenue − Spend</p>
                          </CardContent>
                        </Card>
                        <Card>
                          <CardContent className="p-5">
                            <p className="text-sm font-medium text-muted-foreground/70">ROAS</p>
                            <p className="text-2xl font-bold text-foreground mt-1">
                              {renderFinancialValue(
                                financialDailySnapshotLoading,
                                overviewFinancialRevenueAvailable && overviewFinancialSpendAvailable,
                                overviewFinancialSpend > 0 ? `${overviewFinancialROAS.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2, useGrouping: false })}x` : "—"
                              )}
                            </p>
                            <p className="text-xs text-muted-foreground/70 mt-1 min-h-8">
                              Revenue ÷ Spend{overviewFinancialSpendAvailable && overviewFinancialSpend <= 0 ? " (needs spend)" : ""}
                            </p>
                          </CardContent>
                        </Card>
                        <Card>
                          <CardContent className="p-5">
                            <p className="text-sm font-medium text-muted-foreground/70">ROI</p>
                            <p className="text-2xl font-bold text-foreground mt-1">
                              {renderFinancialValue(
                                financialDailySnapshotLoading,
                                overviewFinancialRevenueAvailable && overviewFinancialSpendAvailable,
                                overviewFinancialSpend > 0 ? formatPercentage(overviewFinancialROI) : "—"
                              )}
                            </p>
                            <p className="text-xs text-muted-foreground/70 mt-1 min-h-8">
                              (Revenue − Spend) ÷ Spend{overviewFinancialSpendAvailable && overviewFinancialSpend <= 0 ? " (needs spend)" : ""}
                            </p>
                          </CardContent>
                        </Card>
                        <Card>
                          <CardContent className="p-5">
                            <p className="text-sm font-medium text-muted-foreground/70">CPA</p>
                            <p className="text-2xl font-bold text-foreground mt-1">
                              {renderFinancialValue(
                                financialDailySnapshotLoading,
                                overviewFinancialSpendAvailable && overviewFinancialConversionsAvailable,
                                overviewFinancialSpend >= 0 && overviewFinancialConversions > 0 ? formatMoney(overviewFinancialCPA) : "—"
                              )}
                            </p>
                            <p className="text-xs text-muted-foreground/70 mt-1 min-h-8">
                              Spend ÷ Conversions{!overviewFinancialSpendAvailable ? " (needs spend)" : overviewFinancialConversions <= 0 ? " (needs conversions > 0)" : ""}
                            </p>
                          </CardContent>
                        </Card>
                      </div>
                      {financialSpendAvailable && financialSpend <= 0 && !spendMetricAvailable && (
                        <div className="mt-4 rounded-lg border border-border bg-muted/40 p-4">
                          <p className="text-sm font-medium text-foreground">Add spend to unlock ROAS / ROI / CPA</p>
                          <p className="text-sm text-muted-foreground/70 mt-1">
                            To calculate ROAS/ROI/CPA, add spend from any source (ad platform, spreadsheet, or CSV import).
                          </p>
                          <div className="mt-3">
                            <Button variant="outline" size="sm" onClick={() => setShowSpendDialog(true)}>
                              <Plus className="h-4 w-4 mr-1" />
                              Add Spend
                            </Button>
                          </div>
                        </div>
                      )}
                      </div>
                    </div>

                    {/* Campaign Breakdown */}
                    <div>
                      <div className="mb-3">
                        <h3 className="text-base font-semibold text-foreground">Campaign Breakdown</h3>
                      </div>
                      <Card>
                        <CardContent className="p-6">
                          {(breakdownLoading || revenueSourcesLoading || revenueBreakdownLoading) &&
                          (ga4Breakdown === undefined || revenueSourcesResp === undefined || revenueBreakdownResp === undefined) ? (
                            <div className="h-32 bg-muted rounded animate-pulse" />
                          ) : campaignBreakdownUnavailable ? (
                            <div className="text-sm text-destructive">
                              Campaign breakdown is unavailable. Refresh the page to try again.
                            </div>
                          ) : campaignBreakdownAgg.length > 0 ? (
                            <div className="overflow-hidden border rounded-md">
                              <div className="max-h-[420px] overflow-y-auto">
                                <table className="w-full text-sm table-fixed">
                                  <thead className="sticky top-0 z-10 bg-muted border-b">
                                    <tr>
                                      <th className="text-left font-medium px-2 py-2">Campaign</th>
                                      <th className="text-right font-medium px-2 py-2 w-[90px]">Sessions</th>
                                      <th className="text-right font-medium px-2 py-2 w-[80px]">
                                        <div className="flex items-center justify-end gap-1">
                                          Users
                                          <UITooltip>
                                            <TooltipTrigger asChild>
                                              <button type="button" className="inline-flex">
                                                <AlertCircle className="w-3.5 h-3.5 text-muted-foreground/70" />
                                              </button>
                                            </TooltipTrigger>
                                            <TooltipContent className="max-w-xs bg-slate-900 text-white border-slate-700">
                                              Distinct GA4 users for this row and the displayed dates. A user can appear in multiple rows; do not add rows to calculate total users.
                                            </TooltipContent>
                                          </UITooltip>
                                        </div>
                                      </th>
                                      <th className="text-right font-medium px-2 py-2 w-[100px]">Conversions</th>
                                      <th className="text-right font-medium px-2 py-2 w-[100px]">Conv. Rate</th>
                                      <th className="text-right font-medium px-2 py-2 w-[110px] whitespace-nowrap">Revenue</th>
                                    </tr>
                                  </thead>
                                  <tbody>
                                    {adComparisonChartRows.map((c, idx) => {
                                      const revenue = c.revenue;
                                      return (
                                        <tr key={c.name || idx} className="border-b last:border-b-0">
                                          <td className="px-2 py-2 truncate" title={c.name}>{c.name}</td>
                                          <td className="px-2 py-2 text-right tabular-nums">{formatNumber(c.sessions)}</td>
                                          <td className="px-2 py-2 text-right tabular-nums">{Number.isFinite(c.users) ? formatNumber(c.users) : "Unavailable"}</td>
                                          <td className="px-2 py-2 text-right tabular-nums">{formatConversionCredit(c.conversions)}</td>
                                          <td className="px-2 py-2 text-right tabular-nums">{Number.isFinite(c.conversionRate) ? formatPct(c.conversionRate) : "Unavailable"}</td>
                                          <td className="px-2 py-2 text-right tabular-nums">{formatMoney(revenue)}</td>
                                        </tr>
                                      );
                                    })}
                                  </tbody>
                                </table>
                              </div>
                            </div>
                          ) : (
                            <div className="text-sm text-muted-foreground/70">
                              No campaign breakdown data available for this date range.
                            </div>
                          )}
                        </CardContent>
                      </Card>
                    </div>

                    {/* Conversion Events */}
                    <div>
                      <div className="mb-3">
                        <h3 className="text-base font-semibold text-foreground">Conversion Events</h3>
                      </div>
                      <Card>
                        <CardContent className="p-6">
                          {conversionEventsLoading && ga4ConversionEvents === undefined ? (
                            <div className="h-32 bg-muted rounded animate-pulse" />
                          ) : conversionEventsUnavailable ? (
                            <div className="text-sm text-destructive">
                              Conversion event data is unavailable. Refresh the page to try again.
                            </div>
                          ) : Array.isArray(ga4ConversionEvents?.rows) && ga4ConversionEvents.rows.length > 0 ? (
                            <div className="space-y-3">
                              <div className="overflow-hidden border rounded-md">
                                <table className="w-full text-sm table-fixed">
                                <thead className="bg-muted border-b">
                                  <tr>
                                    <th className="text-left p-3 w-[40%]">Event</th>
                                    <th className="text-right p-3">Conversions</th>
                                    <th className="text-right p-3">Event Count</th>
                                    <th className="text-right p-3">
                                      <div className="flex items-center justify-end gap-1">
                                        Users
                                        <UITooltip>
                                          <TooltipTrigger asChild>
                                            <button type="button" className="inline-flex">
                                              <AlertCircle className="w-3.5 h-3.5 text-muted-foreground/70" />
                                            </button>
                                          </TooltipTrigger>
                                          <TooltipContent className="max-w-xs bg-slate-900 text-white border-slate-700">
                                            Distinct GA4 users for this row and the displayed dates. A user can appear in multiple rows; do not add rows to calculate total users.
                                          </TooltipContent>
                                        </UITooltip>
                                      </div>
                                    </th>
                                  </tr>
                                </thead>
                                <tbody>
                                  {ga4ConversionEvents.rows.slice(0, 25).map((r: any, idx: number) => (
                                    <tr key={`${r?.eventName || idx}:${idx}`} className="border-b">
                                      <td className="p-3">
                                        <div className="font-medium text-foreground truncate" title={String(r?.eventName || "(not set)")}>
                                          {String(r?.eventName || "(not set)")}
                                        </div>
                                      </td>
                                      <td className="p-3 text-right">{formatConversionCredit(Number(r?.conversions || 0))}</td>
                                      <td className="p-3 text-right">{r?.eventCount == null ? "Unavailable" : formatNumber(Number(r.eventCount))}</td>
                                      <td className="p-3 text-right">{r?.users == null ? "Unavailable" : formatNumber(Number(r.users))}</td>
                                    </tr>
                                  ))}
                                </tbody>
                                </table>
                              </div>
                            </div>
                          ) : (
                            <div className="text-sm text-muted-foreground/70">
                              No conversion event breakdown available yet for this property/campaign selection.
                            </div>
                          )}
                        </CardContent>
                      </Card>
                    </div>

                    {/* Landing Pages */}
                    <div>
                      <div className="mb-3">
                        <h3 className="text-base font-semibold text-foreground">Landing Pages</h3>
                        {ga4LandingPages?.meta?.historyLimited && <p className="text-sm text-muted-foreground/70">{`Data from ${ga4LandingPages.meta.startDate} through ${ga4LandingPages.meta.endDate}. Earlier landing page data is unavailable in GA4.`}</p>}
                      </div>
                      <Card>
                        <CardContent className="p-6">
                          {landingPagesLoading && ga4LandingPages === undefined ? (
                            <div className="h-32 bg-muted rounded animate-pulse" />
                          ) : landingPagesUnavailable ? (
                            <div className="text-sm text-destructive">
                              Landing page data is unavailable. Refresh the page to try again.
                            </div>
                          ) : overviewLandingPageRows.length > 0 ? (
                            <div className="overflow-hidden border rounded-md">
                              <table className="w-full text-sm table-fixed">
                                <thead className="bg-muted border-b">
                                  <tr>
                                    <th className="text-left p-3 w-[34%]">Landing page</th>
                                    <th className="text-left p-3 w-[22%]">Source/Medium</th>
                                    <th className="text-right p-3 w-[12%]">Sessions</th>
                                    <th className="text-right p-3 w-[10%]">
                                      <div className="flex items-center justify-end gap-1">
                                        Users
                                        <UITooltip>
                                          <TooltipTrigger asChild>
                                            <button type="button" className="inline-flex">
                                              <AlertCircle className="w-3.5 h-3.5 text-muted-foreground/70" />
                                            </button>
                                          </TooltipTrigger>
                                          <TooltipContent className="max-w-xs bg-slate-900 text-white border-slate-700">
                                            Distinct GA4 users for each landing page and Source/Medium during the displayed dates. Users can appear on multiple pages; row counts must not be added together.
                                          </TooltipContent>
                                        </UITooltip>
                                      </div>
                                    </th>
                                    <th className="text-right p-3 w-[12%]">Conversions</th>
                                    <th className="text-right p-3 w-[10%] whitespace-nowrap">Conv. rate</th>
                                  </tr>
                                </thead>
                                <tbody>
                                  {overviewLandingPageRows.slice(landingPagesRowStart, landingPagesRowStart + 20).map((r: any, idx: number) => {
                                    const sessions = Number(r?.sessions || 0);
                                    const conversions = Number(r?.conversions || 0);
                                    const cr = r?.sessionKeyEventRate == null ? Number.NaN : r.sessionKeyEventRate * 100;
                                    return (
                                      <tr key={`${r?.landingPage || idx}:${idx}`} className="border-b">
                                        <td className="p-3">
                                          <div className="font-medium text-foreground truncate" title={String(r?.landingPage || "(not set)")}>
                                            {String(r?.landingPage || "(not set)")}
                                          </div>
                                        </td>
                                        <td className="p-3 text-muted-foreground/70">
                                          <span className="truncate" title={`${String(r?.source || "(not set)")}/${String(r?.medium || "(not set)")}`}>
                                            {String(r?.source || "(not set)")}/{String(r?.medium || "(not set)")}
                                          </span>
                                        </td>
                                        <td className="p-3 text-right">{formatNumber(Number(r?.sessions || 0))}</td>
                                        <td className="p-3 text-right">{formatNumber(Number(r?.users || 0))}</td>
                                        <td className="p-3 text-right">{formatConversionCredit(Number(r?.conversions || 0))}</td>
                                        <td className="p-3 text-right">{Number.isFinite(cr) ? formatPercentage(cr) : "Unavailable"}</td>
                                      </tr>
                                    );
                                  })}
                                </tbody>
                              </table>
                              <nav aria-label="Landing Pages pagination" className="flex flex-wrap items-center justify-between gap-3 border-t p-3">
                                <span role="status" className="text-sm text-muted-foreground/70">
                                  Showing {landingPagesRowStart + 1}–{Math.min(landingPagesRowStart + 20, overviewLandingPageRows.length)} of {overviewLandingPageRows.length} rows
                                </span>
                                <div className="flex gap-2">
                                  <Button type="button" variant="outline" size="sm" disabled={landingPagesCurrentPage === 0} onClick={() => setLandingPagesPage(landingPagesCurrentPage - 1)}>Previous</Button>
                                  <Button type="button" variant="outline" size="sm" disabled={landingPagesCurrentPage >= landingPagesPageCount - 1} onClick={() => setLandingPagesPage(landingPagesCurrentPage + 1)}>Next</Button>
                                </div>
                              </nav>
                            </div>
                          ) : (
                            <div className="text-sm text-muted-foreground/70">
                              No landing page data is available for the selected campaigns and dates.
                            </div>
                          )}
                        </CardContent>
                      </Card>
                    </div>
                  </div>

                  {/* Modals (rendered always) */}
                  <AddSpendWizardModal
                    campaignId={campaignId as string}
                    open={showSpendDialog}
                    onOpenChange={setShowSpendDialog}
                    currency={(campaign as any)?.currency || "USD"}
                    dateRange={dateRange}
                    platformContext="ga4"
                    initialSource={editingSpendSource || undefined}
                    onProcessed={() => {
                      setSpendImportFollowUp({ scope: ga4PublicationScope, until: Date.now() + 900_000 });
                      void refetchGA4PublicationStatus();
                      queryClient.invalidateQueries({ queryKey: [`/api/campaigns/${campaignId}/spend-totals?platformContext=ga4`], exact: false });
                      queryClient.invalidateQueries({ queryKey: [`/api/campaigns/${campaignId}/spend-to-date?platformContext=ga4`], exact: false });
                      queryClient.invalidateQueries({ queryKey: [`/api/campaigns/${campaignId}/spend-sources?platformContext=ga4`], exact: false });
                      queryClient.invalidateQueries({ queryKey: [`/api/campaigns/${campaignId}/spend-breakdown?platformContext=ga4`], exact: false });
                      queryClient.invalidateQueries({ queryKey: [`/api/campaigns/${campaignId}/spend-daily?platformContext=ga4`], exact: false });
                      queryClient.invalidateQueries({ queryKey: [`/api/platforms/google_analytics/kpis`, campaignId], exact: false });
                      queryClient.invalidateQueries({ queryKey: [`/api/platforms/google_analytics/benchmarks`, String(campaignId || "")], exact: false });
                      queryClient.invalidateQueries({ queryKey: ["/api/platforms/google_analytics/reports", campaignId], exact: false });
                      void refreshNotificationQueries();
                      queryClient.refetchQueries({ queryKey: [`/api/campaigns/${campaignId}/spend-to-date?platformContext=ga4`], exact: false });
                      queryClient.refetchQueries({ queryKey: [`/api/campaigns/${campaignId}/spend-breakdown?platformContext=ga4`], exact: false });
                    }}
                  />
                  <AddRevenueWizardModal
                    campaignId={campaignId as string}
                    open={showRevenueDialog}
                    onOpenChange={setShowRevenueDialog}
                    currency={(campaign as any)?.currency || "USD"}
                    dateRange={dateRange}
                    initialSource={editingRevenueSource || undefined}
                    platformContext="ga4"
                    onSuccess={() => {
                      setSpendImportFollowUp({ scope: ga4PublicationScope, until: Date.now() + 900_000 });
                      void refetchGA4PublicationStatus();
                      queryClient.invalidateQueries({ queryKey: ["/api/campaigns", campaignId, "financial-daily-snapshot"] });
                      queryClient.invalidateQueries({ queryKey: [`/api/campaigns/${campaignId}/revenue-totals`], exact: false });
                      queryClient.invalidateQueries({ queryKey: [`/api/campaigns/${campaignId}/revenue-to-date`], exact: false });
                      queryClient.invalidateQueries({ queryKey: [`/api/campaigns/${campaignId}/revenue-sources`], exact: false });
                      queryClient.invalidateQueries({ queryKey: [`/api/campaigns/${campaignId}/revenue-breakdown`], exact: false });
                      queryClient.invalidateQueries({ queryKey: [`/api/campaigns/${campaignId}/revenue-daily`], exact: false });
                      queryClient.invalidateQueries({ queryKey: ["/api/hubspot", campaignId, "pipeline-proxy"], exact: false });
                      queryClient.invalidateQueries({ queryKey: ["/api/salesforce", campaignId, "pipeline-proxy"], exact: false });
                      queryClient.invalidateQueries({ queryKey: [`/api/platforms/google_analytics/kpis`, campaignId], exact: false });
                      queryClient.invalidateQueries({ queryKey: [`/api/platforms/google_analytics/benchmarks`, String(campaignId || "")], exact: false });
                      queryClient.invalidateQueries({ queryKey: ["/api/platforms/google_analytics/reports", campaignId], exact: false });
                      void refreshNotificationQueries();
                      queryClient.refetchQueries({ queryKey: [`/api/campaigns/${campaignId}/revenue-sources`], exact: false });
                      queryClient.refetchQueries({ queryKey: [`/api/campaigns/${campaignId}/revenue-to-date`], exact: false });
                      queryClient.refetchQueries({ queryKey: [`/api/campaigns/${campaignId}/revenue-breakdown`], exact: false });
                      queryClient.refetchQueries({ queryKey: [`/api/campaigns/${campaignId}/revenue-daily`], exact: false });
                      queryClient.refetchQueries({ queryKey: ["/api/hubspot", campaignId, "pipeline-proxy"], exact: false });
                      queryClient.refetchQueries({ queryKey: ["/api/salesforce", campaignId, "pipeline-proxy"], exact: false });
                    }}
                  />
                  <Dialog open={showRevenueSourcesDialog} onOpenChange={setShowRevenueSourcesDialog}>
                    <DialogContent data-revenue-sources-dialog className="bg-card border-border max-w-lg">
                      <DialogHeader>
                        <DialogTitle className="text-foreground">Revenue Sources</DialogTitle>
                        <DialogDescription className="text-muted-foreground/70">
                          {overviewFinancialReportingDate ? <>Revenue included in Total Revenue through {formatReportingDateLabel(overviewFinancialReportingDate)}.</> : "Imported revenue sources. Total Revenue is not available yet."}
                        </DialogDescription>
                      </DialogHeader>
                      <div className="scrollbar-hide max-h-[65vh] space-y-2 overflow-y-auto pr-1">
                        {revenueSourcesUnavailable && (
                          <div className="text-sm text-destructive">Revenue sources are unavailable. Refresh the page to try again.</div>
                        )}
                        {revenuePublicationFailed && <p className="text-sm text-destructive" role="alert">The revenue update could not finish. Your saved changes are intact.</p>}
                        {ga4NativeRevenueContributes && (
                          <div className="flex items-center justify-between rounded-md border border-border p-3 text-sm">
                            <div>
                              <p className="font-medium text-foreground">GA4 Revenue</p>
                              <p className="text-xs text-muted-foreground/70">Native GA4 revenue</p>
                            </div>
                            <p className="font-medium tabular-nums text-foreground">{revenueSnapshotDisplay ? formatMoney(revenueSnapshotDisplay.nativeRevenue) : initialNativeRevenue != null ? formatMoney(initialNativeRevenue) : "—"}</p>
                          </div>
                        )}
                        {[...totalRevenueDisplaySources].sort((a: any, b: any) =>
                          String(a.sourceType || "").trim().toLowerCase().localeCompare(
                            String(b.sourceType || "").trim().toLowerCase(),
                          ),
                        ).map((s: any) => {
                          const currentSource = revenueDisplaySources.find((source: any) => source.sourceId === s.sourceId);
                          const currentDefinition = revenueSourcesResp?.sources?.find((source: any) => source.id === s.sourceId && source.isActive !== false);
                          const sourceActionsAvailable = ga4ConnectionUsable && !!currentSource && !!currentDefinition
                            && (s.materializedRevenueStatus === "updating" || currentSource.publicationStatus === "failed" || !currentDefinition.publicationHash
                              || currentDefinition.publicationHash === overviewFinancialSnapshot?.metrics?.revenuePublication?.sources?.[s.sourceId]);
                          const cfg = typeof s.mappingConfig === "string" ? (() => { try { return JSON.parse(s.mappingConfig); } catch { return null; } })() : s.mappingConfig;
                          const currentConfig = typeof currentSource?.mappingConfig === "string"
                            ? (() => { try { return JSON.parse(currentSource.mappingConfig); } catch { return null; } })() : currentSource?.mappingConfig;
                          const currentSelectedValues = Array.isArray(currentConfig?.selectedValues) ? currentConfig.selectedValues.map((value: any) => String(value).trim()).filter(Boolean) : [];
                          const sourceType = String(s.sourceType || "").trim().toLowerCase();
                          const isGoogleSheets = sourceType === "google_sheets";
                          const isCsv = sourceType === "csv";
                          const hasSingleSourceBreakdown = sourceType === "shopify" || isGoogleSheets || isCsv;
                          const sourceDisplayText = isGoogleSheets ? "Google Sheets" : isCsv ? "CSV" : sourceType === "hubspot" ? "HubSpot" : revenueSourceDisplayLabel(s);
                          const isCrm = sourceType === "hubspot" || sourceType === "salesforce";
                          const materializedRevenueUnavailable = s.materializedRevenueStatus === "unavailable";
                          const latestRevenue = s.latestRevenue != null && Number.isFinite(Number(s.latestRevenue)) ? Number(s.latestRevenue) : Number(s.revenue || 0);
                          const completedDayRevenue = Number(s.revenue || 0);
                          const pendingCompletedDay = s.pendingCompletedDay === true;
                          const isPipelineOnlyRevenueSource = isCrm && cfg?.pipelineEnabled === true && latestRevenue === 0;
                          const hasConfirmedRevenueItems = (sourceType === "salesforce" && Array.isArray(cfg?.campaignValueRevenueTotals))
                            || (sourceType === "hubspot" && Array.isArray(cfg?.campaignValueRevenueTotals));
                          const confirmedRevenueItems = s.revenue != null && hasConfirmedRevenueItems && Math.abs(cfg.campaignValueRevenueTotals.reduce((sum: number, item: any) => sum + Number(item.revenue), 0) - Number(s.revenue)) < 0.005
                            ? cfg.campaignValueRevenueTotals
                              .map((item: any) => ({ name: String(item?.campaignValue || "").trim(), revenue: Number(item?.revenue) }))
                              .filter((item: any) => item.name && Number.isFinite(item.revenue))
                              .sort((a: any, b: any) => a.name.localeCompare(b.name))
                            : [];
                          const mappedCampaignText = revenueSourceMappedCampaignLabel(s, cfg);
                          const sourceTypeText = mappedCampaignText
                            ? isPipelineOnlyRevenueSource ? `${mappedCampaignText} - Pipeline Proxy only` : mappedCampaignText
                            : isPipelineOnlyRevenueSource ? `${revenueSourceTypeLabel(s.sourceType)} - Pipeline Proxy only` : revenueSourceTypeLabel(s.sourceType);
                          const csvFileName = String(s.displayName || cfg?.displayName || "CSV").trim() || "CSV";
                          const sourceDetailText = isGoogleSheets && String(cfg?.sheetName || "").trim() ? String(cfg.sheetName) : isCsv ? csvFileName : sourceTypeText;
                          const dateLabel = isCrm && cfg?.dateField && cfg.dateField !== "closedate" && cfg.dateField !== "CloseDate"
                            ? ` - ${cfg.dateField === "hs_lastmodifieddate" || cfg.dateField === "LastModifiedDate" ? "Modified Date" : cfg.dateField === "createdate" || cfg.dateField === "CreatedDate" ? "Created Date" : "Close Date"}`
                            : "";
                          return (
                            <div key={s.sourceId} className="rounded-md border border-border p-3 text-sm">
                              <div className="grid grid-cols-[minmax(0,1fr)_6rem_3.5rem] items-start gap-x-2">
                                <div className="min-w-0">
                                  <div className="flex min-w-0 items-center gap-1">
                                    <p className="min-w-0 truncate font-medium text-foreground" title={sourceDisplayText + dateLabel}>
                                      {sourceDisplayText}{dateLabel}
                                    </p>
                                    {(confirmedRevenueItems.length > 0 || hasSingleSourceBreakdown || s.sourceType !== "manual") && ga4ConnectionUsable && (
                                      <button disabled={!sourceActionsAvailable}
                                        onClick={() => {
                                          setShowRevenueSourcesDialog(false);
                                          setEditingRevenueSource({ id: s.sourceId, sourceType: s.sourceType, displayName: s.displayName, mappingConfig: currentSource.mappingConfig, revenue: currentSource.revenue, materializedRevenueStatus: currentSource.materializedRevenueStatus });
                                          setShowRevenueDialog(true);
                                        }}
                                        className="shrink-0 rounded p-1 text-muted-foreground/70 hover:bg-muted hover:text-foreground"
                                        title={sourceType === "salesforce" ? "Edit Salesforce revenue source" : "Edit revenue source"}
                                        aria-label={sourceType === "salesforce" ? "Edit Salesforce revenue source" : "Edit revenue source"}
                                      >
                                        <Edit className="h-3.5 w-3.5" />
                                      </button>
                                    )}
                                  </div>
                                  {isCrm && <p className="text-xs text-muted-foreground/70">
                                    Confirmed revenue only.{cfg?.pipelineEnabled === true && " Pipeline Proxy is shown separately."}
                                  </p>}
                                  {!hasSingleSourceBreakdown && sourceType !== "hubspot" && sourceType !== "salesforce" && <p className="min-w-0 truncate text-xs text-muted-foreground/70">{sourceTypeText}</p>}
                                  {pendingCompletedDay && <p className="text-xs text-amber-700 dark:text-amber-300">Pending for totals · included through {formatReportingDateLabel(s.completedDayEndDate)}: {formatMoney(completedDayRevenue)}</p>}
                                </div>
                                <span className={`text-right font-medium tabular-nums text-foreground ${confirmedRevenueItems.length > 0 || hasSingleSourceBreakdown ? "col-span-2" : ""}`}>
                                  {s.materializedRevenueStatus === "updating" ? "—" : materializedRevenueUnavailable ? "Unavailable" : formatMoney(latestRevenue)}
                                </span>
                                {confirmedRevenueItems.length === 0 && !hasSingleSourceBreakdown && (
                                  <div className="flex items-center justify-end gap-1">
                                    <button disabled={!sourceActionsAvailable}
                                      onClick={() => {
                                        setShowRevenueSourcesDialog(false);
                                        setDeletingRevenueSourceId(s.sourceId);
                                      }}
                                      className="p-1 rounded hover:bg-red-50 dark:hover:bg-red-900/20 text-muted-foreground/70 hover:text-red-600"
                                      title="Remove revenue source"
                                    >
                                      <Trash2 className="h-3.5 w-3.5" />
                                    </button>
                                  </div>
                                )}
                              </div>
                              {hasSingleSourceBreakdown && (
                                <div className="mt-2 border-t border-border pt-2">
                                  <div className="grid grid-cols-[minmax(0,1fr)_6rem_3.5rem] items-center gap-x-2 text-xs">
                                    <span className="min-w-0 truncate text-muted-foreground" title={sourceDetailText}>{sourceDetailText}</span>
                                    <span className="text-right tabular-nums text-foreground">
                                      {s.materializedRevenueStatus === "updating" ? "—" : materializedRevenueUnavailable ? "Unavailable" : formatMoney(latestRevenue)}
                                    </span>
                                    <div className="flex items-center justify-end">
                                      <button disabled={!sourceActionsAvailable}
                                        onClick={() => {
                                          setShowRevenueSourcesDialog(false);
                                          setDeletingRevenueSourceId(s.sourceId);
                                        }}
                                        className="rounded p-1 text-muted-foreground/70 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-900/20"
                                        title="Remove revenue source"
                                        aria-label={`Remove ${isGoogleSheets ? "Google Sheets" : isCsv ? "CSV" : "Shopify"} revenue source`}
                                      >
                                        <Trash2 className="h-3.5 w-3.5" />
                                      </button>
                                    </div>
                                  </div>
                                </div>
                              )}
                              {confirmedRevenueItems.length > 0 && (
                                <div className="mt-2 border-t border-border pt-2">
                                  <div className="scrollbar-hide max-h-40 space-y-1 overflow-y-auto">
                                    {confirmedRevenueItems.map((item: any, index: number) => (
                                      <div key={`${item.name}-${index}`} className="grid grid-cols-[minmax(0,1fr)_6rem_3.5rem] items-center gap-x-2 text-xs">
                                        <span className="min-w-0 truncate text-muted-foreground" title={item.name}>{item.name}</span>
                                        <span className="text-right tabular-nums text-foreground">{formatMoney(item.revenue)}</span>
                                        <div className="flex items-center justify-end gap-1">
                                          {sourceType === "hubspot" && <button disabled={!sourceActionsAvailable || !currentSelectedValues.includes(item.name)}
                                            onClick={() => {
                                              const selectedValues = currentSelectedValues;
                                              setShowRevenueSourcesDialog(false);
                                              setDeletingHubSpotRevenueItem({
                                                source: currentSource,
                                                campaignValue: item.name,
                                                isLastSelectedValue: selectedValues.filter((value: string) => value !== item.name).length === 0,
                                              });
                                            }}
                                            className="rounded p-1 text-muted-foreground/70 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-900/20"
                                            title={`Remove ${item.name}`}
                                            aria-label={`Remove ${item.name}`}
                                          >
                                            <Trash2 className="h-3.5 w-3.5" />
                                          </button>}
                                          {sourceType === "salesforce" && <button disabled={!sourceActionsAvailable || !currentSelectedValues.includes(item.name)}
                                            onClick={() => {
                                              const selectedValues = currentSelectedValues;
                                              setShowRevenueSourcesDialog(false);
                                              setDeletingSalesforceRevenueItem({
                                                source: currentSource,
                                                campaignValue: item.name,
                                                isLastSelectedValue: selectedValues.filter((value: string) => value !== item.name).length === 0,
                                              });
                                            }}
                                            className="rounded p-1 text-muted-foreground/70 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-900/20"
                                            title={`Remove ${item.name}`}
                                            aria-label={`Remove ${item.name}`}
                                          >
                                            <Trash2 className="h-3.5 w-3.5" />
                                          </button>}
                                        </div>
                                      </div>
                                    ))}
                                  </div>
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </DialogContent>
                  </Dialog>
                  <Dialog open={showSpendSourcesDialog} onOpenChange={setShowSpendSourcesDialog}>
                    <DialogContent data-spend-sources-dialog className="bg-card border-border max-w-lg">
                      <DialogHeader>
                        <DialogTitle className="text-foreground">Spend Sources</DialogTitle>
                        <DialogDescription className="text-muted-foreground/70">
                          Source amounts included in Total Spend through {formatReportingDateLabel(overviewFinancialReportingDate)}.
                        </DialogDescription>
                      </DialogHeader>
                      <div className="max-h-[65vh] space-y-2 overflow-y-auto pr-1">
                        {spendSourcesUnavailable && (
                          <div className="text-sm text-destructive">Spend sources are unavailable. Refresh the page to try again.</div>
                        )}
                        {totalSpendDisplaySources.map((s: any) => {
                          const currentSource = spendDisplaySources.find((source: any) => source.sourceId === s.sourceId);
                          const sourceType = String(s.sourceType || "").trim().toLowerCase();
                          const sourceTypeLabel = spendSourceTypeLabel(sourceType);
                          const cfg = typeof s.mappingConfig === "string" ? (() => { try { return JSON.parse(s.mappingConfig); } catch { return {}; } })() : (s.mappingConfig || {});
                          const primaryLabel = sourceType === "csv" || sourceType === "google_sheets"
                            ? sourceTypeLabel
                            : String(s.displayName || sourceTypeLabel);
                          const detailLabel = sourceType === "csv"
                            ? String(s.displayName || cfg?.displayName || sourceTypeLabel).trim() || sourceTypeLabel
                            : sourceType === "google_sheets"
                              ? String(cfg?.sheetName || sourceTypeLabel).trim() || sourceTypeLabel
                              : sourceTypeLabel;
                          const latestSpend = s.latestSpend != null && Number.isFinite(Number(s.latestSpend)) ? Number(s.latestSpend) : Number(s.spend || 0);
                          const completedDaySpend = s.completedDaySpend != null && Number.isFinite(Number(s.completedDaySpend)) ? Number(s.completedDaySpend) : Number(s.spend || 0);
                          return <div key={s.sourceId} className="flex items-center justify-between gap-3 rounded-md border border-border p-3 text-sm">
                            <div className="min-w-0">
                              <p className="truncate font-medium text-foreground" title={primaryLabel}>
                                {primaryLabel}
                              </p>
                              <p className="truncate text-xs text-muted-foreground/70" title={detailLabel}>{detailLabel}</p>
                              {s.pendingCompletedDay === true && <p className="text-xs text-amber-700 dark:text-amber-300">Pending for totals · included through {formatReportingDateLabel(s.completedDayEndDate)}: {formatMoney(completedDaySpend)}</p>}
                            </div>
                            <div className="flex items-center gap-2">
                              <span className="font-medium tabular-nums text-foreground">
                                {s.publicationPending ? "Updating" : s.latestSpend != null || s.spend != null ? formatMoney(latestSpend) : "Unavailable"}
                              </span>
                              {ga4ConnectionUsable && currentSource && s.sourceType !== "manual" && cfg?.importMethod !== "instagram_email" && (
                                <button
                                  onClick={() => {
                                    setShowSpendSourcesDialog(false);
                                    setEditingSpendSource({ id: s.sourceId, sourceType: s.sourceType, displayName: currentSource.displayName, mappingConfig: currentSource.mappingConfig });
                                    setShowSpendDialog(true);
                                  }}
                                  className="p-1 rounded hover:bg-muted text-muted-foreground/70 hover:text-foreground"
                                  title="Edit spend source"
                                >
                                  <Edit className="h-3.5 w-3.5" />
                                </button>
                              )}
                              <button
                                onClick={() => {
                                  setShowSpendSourcesDialog(false);
                                  setDeletingSpendSourceId(s.sourceId);
                                }}
                                className="p-1 rounded hover:bg-red-50 dark:hover:bg-red-900/20 text-muted-foreground/70 hover:text-red-600"
                                title="Remove spend source"
                                disabled={!currentSource}
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          </div>;
                        })}
                      </div>
                    </DialogContent>
                  </Dialog>
                  <Dialog open={showPipelineProxySourcesDialog} onOpenChange={setShowPipelineProxySourcesDialog}>
                    <DialogContent data-pipeline-proxy-sources-dialog className="bg-card border-border max-w-lg">
                      <DialogHeader>
                        <DialogTitle className="text-foreground">Pipeline Proxy Sources</DialogTitle>
                        <DialogDescription className="text-muted-foreground/70">
                          Sources contributing to Pipeline Proxy.
                        </DialogDescription>
                      </DialogHeader>
                      <div className="space-y-2">
                        {(pipelineProxySourceEntries.length > 0
                          ? pipelineProxySourceEntries
                          : [{
                              providerLabel: pipelineProxyData?.providerLabel,
                              pipelineStageLabel: pipelineProxyData?.pipelineStageLabel,
                              totalToDate: pipelineProxyData?.totalToDate,
                              campaignValues: Array.isArray(pipelineProxyData?.pipelineValueRevenueTotals) && pipelineProxyData.pipelineValueRevenueTotals.length > 0
                                ? pipelineProxyData.pipelineValueRevenueTotals.map((item: any) => String(item?.campaignValue || "").trim()).filter(Boolean)
                                : Array.isArray(pipelineProxyData?.selectedValues) ? pipelineProxyData.selectedValues : [],
                            }]
                        ).map((entry: any, idx: number) => (
                          <div key={`${entry?.providerLabel || "provider"}-${idx}`} className="rounded-md border border-border p-3 text-sm">
                            <div className="flex items-center justify-between gap-3">
                              <p className="font-medium text-foreground">{entry?.providerLabel || "Provider"}</p>
                              <div className="flex items-center gap-2">
                                <p className="font-medium tabular-nums text-foreground">{hasPipelineProxy ? formatMoney(Number(entry?.totalToDate || 0)) : "Unavailable"}</p>
                                {["hubspot", "salesforce"].includes(String(entry?.sourceType || "").trim().toLowerCase()) && entry?.sourceId && ga4ConnectionUsable && (
                                  <button
                                    onClick={() => {
                                      setShowPipelineProxySourcesDialog(false);
                                      setEditingRevenueSource({ id: entry.sourceId, sourceType: entry.sourceType, displayName: entry.displayName, mappingConfig: entry.mappingConfig, revenue: 0 });
                                      setShowRevenueDialog(true);
                                    }}
                                    className="rounded p-1 text-muted-foreground/70 hover:bg-muted hover:text-foreground"
                                    title={`Edit ${String(entry.sourceType).trim().toLowerCase() === "salesforce" ? "Salesforce" : "HubSpot"} revenue source`}
                                    aria-label={`Edit ${String(entry.sourceType).trim().toLowerCase() === "salesforce" ? "Salesforce" : "HubSpot"} revenue source`}
                                  >
                                    <Edit className="h-3.5 w-3.5" />
                                  </button>
                                )}
                                {["hubspot", "salesforce"].includes(String(entry?.sourceType || "").trim().toLowerCase()) && entry?.sourceId && (
                                  <button
                                    onClick={() => {
                                      const sourceType = String(entry.sourceType).trim().toLowerCase();
                                      if (sourceType !== "salesforce" && sourceType !== "hubspot") return;
                                      setShowPipelineProxySourcesDialog(false);
                                      setDeletingPipelineProxySource({
                                        sourceId: String(entry.sourceId),
                                        sourceType,
                                        providerLabel: sourceType === "salesforce" ? "Salesforce" : "HubSpot",
                                      });
                                    }}
                                    className="rounded p-1 text-muted-foreground/70 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-900/20"
                                    title={`Remove ${String(entry.sourceType).trim().toLowerCase() === "salesforce" ? "Salesforce" : "HubSpot"} Pipeline Proxy`}
                                    aria-label={`Remove ${String(entry.sourceType).trim().toLowerCase() === "salesforce" ? "Salesforce" : "HubSpot"} Pipeline Proxy`}
                                  >
                                    <Trash2 className="h-3.5 w-3.5" />
                                  </button>
                                )}
                              </div>
                            </div>
                            <div className="mt-1 space-y-0.5 text-xs text-muted-foreground/70">
                              {entry?.lastUpdatedAt && <p>Last successful update: {new Date(entry.lastUpdatedAt).toLocaleString()}</p>}
                              {entry?.warning && <p>{entry.warning}</p>}
                              {Array.isArray(entry?.campaignValues) && entry.campaignValues.length > 0
                                ? entry.campaignValues.map((value: any, valueIdx: number) => (
                                  <p key={`${entry?.providerLabel || "provider"}-${idx}-${valueIdx}`}>
                                    {[
                                      entry?.pipelineStageLabel ? `Stage: ${entry.pipelineStageLabel}` : null,
                                      String(value || "").trim(),
                                    ].filter(Boolean).join(" | ")}
                                  </p>
                                ))
                                : <p>{entry?.pipelineStageLabel || "Pipeline Proxy"}</p>}
                            </div>
                          </div>
                        ))}
                      </div>
                    </DialogContent>
                  </Dialog>
                  <AlertDialog
                    open={!!deletingPipelineProxySource}
                    onOpenChange={(open) => {
                      if (!open && !deletingPipelineProxySourcePending) setDeletingPipelineProxySource(null);
                    }}
                  >
                    <AlertDialogContent data-pipeline-proxy-sources-dialog className="bg-card border-border">
                      <AlertDialogHeader>
                        <AlertDialogTitle className="text-foreground">
                          Remove {deletingPipelineProxySource?.providerLabel} Pipeline Proxy?
                        </AlertDialogTitle>
                        <AlertDialogDescription className="text-muted-foreground/70">
                          This removes only this provider's Pipeline Proxy and its proxy-only selections. Confirmed revenue opportunities or deals and their GA4 mappings will remain.
                        </AlertDialogDescription>
                      </AlertDialogHeader>
                      <AlertDialogFooter>
                        <AlertDialogCancel disabled={deletingPipelineProxySourcePending}>Cancel</AlertDialogCancel>
                        <AlertDialogAction
                          className="bg-red-600 hover:bg-red-700 text-white"
                          disabled={deletingPipelineProxySourcePending}
                          onClick={(event) => {
                            event.preventDefault();
                            const target = deletingPipelineProxySource;
                            if (!target) return;
                            setDeletingPipelineProxySourcePending(true);
                            void (async () => {
                              try {
                                const resp = await fetch(`/api/campaigns/${campaignId}/revenue-sources/${encodeURIComponent(target.sourceId)}/pipeline-proxy?platformContext=ga4`, { method: "DELETE", credentials: "include" });
                                const json = await resp.json().catch(() => null);
                                if (!resp.ok || json?.success === false) {
                                  throw new Error(json?.error || "Failed to remove Pipeline Proxy");
                                }
                                void refetchGA4PublicationStatus();
                                await queryClient.refetchQueries({ queryKey: [`/api/campaigns/${campaignId}/revenue-sources`], exact: false });
                                queryClient.invalidateQueries({ queryKey: ["/api/hubspot", campaignId, "pipeline-proxy"], exact: false });
                                queryClient.invalidateQueries({ queryKey: ["/api/salesforce", campaignId, "pipeline-proxy", "ga4"], exact: false });
                                toast({ title: "Pipeline Proxy removed", description: `${target.providerLabel} confirmed revenue was preserved.` });
                              } catch (e: any) {
                                console.error(e);
                                toast({ title: "Remove failed", description: e?.message || "Please try again.", variant: "destructive" });
                              } finally {
                                setDeletingPipelineProxySourcePending(false);
                                setDeletingPipelineProxySource(null);
                              }
                            })();
                          }}
                        >
                          {deletingPipelineProxySourcePending ? "Removing…" : "Remove Pipeline Proxy"}
                        </AlertDialogAction>
                      </AlertDialogFooter>
                    </AlertDialogContent>
                  </AlertDialog>
                  <AlertDialog open={!!deletingSpendSourceId} onOpenChange={(open) => { if (!open && !deletingSpendSourcePending) setDeletingSpendSourceId(null); }}>
                    <AlertDialogContent data-spend-sources-dialog className="bg-card border-border" onCloseAutoFocus={(event) => {
                      event.preventDefault();
                      window.requestAnimationFrame(() => addSpendSourceRef.current?.focus({ preventScroll: true }));
                    }}>
                      <AlertDialogHeader>
                        <AlertDialogTitle className="text-foreground">Remove spend source?</AlertDialogTitle>
                        <AlertDialogDescription className="text-muted-foreground/70">
                          This will remove this spend source. Total Spend will be recalculated.
                        </AlertDialogDescription>
                      </AlertDialogHeader>
                      <AlertDialogFooter>
                        <AlertDialogCancel disabled={deletingSpendSourcePending}>Cancel</AlertDialogCancel>
                        <AlertDialogAction
                          className="bg-red-600 hover:bg-red-700 text-white"
                          disabled={deletingSpendSourcePending}
                          onClick={async (event) => {
                            event.preventDefault();
                            if (!deletingSpendSourceId || deletingSpendSourcePending) return;
                            setDeletingSpendSourcePending(true);
                            try {
                              const resp = await fetch(`/api/campaigns/${campaignId}/spend-sources/${deletingSpendSourceId}?platformContext=ga4`, { method: "DELETE", credentials: "include" });
                              const json = await resp.json().catch(() => null);
                              if (!resp.ok || json?.success === false) {
                                throw new Error(json?.error || "Failed to remove spend source");
                              }
                              setSpendImportFollowUp({ scope: ga4PublicationScope, until: Date.now() + 900_000 });
                              void refetchGA4PublicationStatus();
                              queryClient.invalidateQueries({ queryKey: [`/api/campaigns/${campaignId}/spend-totals?platformContext=ga4`], exact: false });
                              queryClient.invalidateQueries({ queryKey: [`/api/campaigns/${campaignId}/spend-to-date?platformContext=ga4`], exact: false });
                              queryClient.invalidateQueries({ queryKey: [`/api/campaigns/${campaignId}/spend-sources?platformContext=ga4`], exact: false });
                              queryClient.invalidateQueries({ queryKey: [`/api/campaigns/${campaignId}/spend-breakdown?platformContext=ga4`], exact: false });
                              queryClient.invalidateQueries({ queryKey: [`/api/campaigns/${campaignId}/spend-daily?platformContext=ga4`], exact: false });
                              queryClient.invalidateQueries({ queryKey: [`/api/platforms/google_analytics/kpis`, campaignId], exact: false });
                              queryClient.invalidateQueries({ queryKey: [`/api/platforms/google_analytics/benchmarks`, String(campaignId || "")], exact: false });
                              queryClient.invalidateQueries({ queryKey: ["/api/platforms/google_analytics/reports", campaignId], exact: false });
                              void refreshNotificationQueries();
                              queryClient.refetchQueries({ queryKey: [`/api/campaigns/${campaignId}/spend-to-date?platformContext=ga4`], exact: false });
                              queryClient.refetchQueries({ queryKey: [`/api/campaigns/${campaignId}/spend-breakdown?platformContext=ga4`], exact: false });
                              toast({ title: "Spend source removed", description: "Total Spend will update when processing finishes." });
                            } catch (e: any) {
                              console.error(e);
                              toast({ title: "Delete failed", description: e?.message || "Please try again.", variant: "destructive" });
                            } finally {
                              setDeletingSpendSourcePending(false);
                              setDeletingSpendSourceId(null);
                            }
                          }}
                        >
                          {deletingSpendSourcePending ? "Removing…" : "Remove"}
                        </AlertDialogAction>
                      </AlertDialogFooter>
                    </AlertDialogContent>
                  </AlertDialog>
                  <AlertDialog
                    open={!!deletingHubSpotRevenueItem}
                    onOpenChange={(open) => {
                      if (!open && !deletingHubSpotRevenueItemPending) {
                        setDeletingHubSpotRevenueItem(null);
                        setShowRevenueSourcesDialog(true);
                      }
                    }}
                  >
                    <AlertDialogContent className="bg-card border-border">
                      <AlertDialogHeader>
                        <AlertDialogTitle className="text-foreground">Remove HubSpot revenue item?</AlertDialogTitle>
                        <AlertDialogDescription className="text-muted-foreground/70">
                          Remove <strong>{deletingHubSpotRevenueItem?.campaignValue}</strong> from this revenue source? Other selected HubSpot values will remain unchanged and Total Revenue will be recalculated.
                          {deletingHubSpotRevenueItem?.isLastSelectedValue && " This is the last selected value, so the HubSpot revenue source will also be removed."}
                        </AlertDialogDescription>
                      </AlertDialogHeader>
                      <AlertDialogFooter>
                        <AlertDialogCancel disabled={deletingHubSpotRevenueItemPending}>Cancel</AlertDialogCancel>
                        <AlertDialogAction
                          className="bg-red-600 text-white hover:bg-red-700"
                          disabled={deletingHubSpotRevenueItemPending}
                          onClick={(event) => {
                            event.preventDefault();
                            void removeHubSpotRevenueItem().finally(() => setShowRevenueSourcesDialog(true));
                          }}
                        >
                          {deletingHubSpotRevenueItemPending ? "Removing…" : "Remove"}
                        </AlertDialogAction>
                      </AlertDialogFooter>
                    </AlertDialogContent>
                  </AlertDialog>
                  <AlertDialog
                    open={!!deletingSalesforceRevenueItem}
                    onOpenChange={(open) => {
                      if (!open && !deletingSalesforceRevenueItemPending) {
                        setDeletingSalesforceRevenueItem(null);
                        setShowRevenueSourcesDialog(true);
                      }
                    }}
                  >
                    <AlertDialogContent className="bg-card border-border">
                      <AlertDialogHeader>
                        <AlertDialogTitle className="text-foreground">Remove Salesforce revenue item?</AlertDialogTitle>
                        <AlertDialogDescription className="text-muted-foreground/70">
                          Remove <strong>{deletingSalesforceRevenueItem?.campaignValue}</strong> from this revenue source? Other selected Salesforce values will remain unchanged and Total Revenue will be recalculated.
                          {deletingSalesforceRevenueItem?.isLastSelectedValue && " This is the last selected value, so the Salesforce revenue source will also be removed."}
                        </AlertDialogDescription>
                      </AlertDialogHeader>
                      <AlertDialogFooter>
                        <AlertDialogCancel disabled={deletingSalesforceRevenueItemPending}>Cancel</AlertDialogCancel>
                        <AlertDialogAction
                          className="bg-red-600 text-white hover:bg-red-700"
                          disabled={deletingSalesforceRevenueItemPending}
                          onClick={(event) => {
                            event.preventDefault();
                            void removeSalesforceRevenueItem().finally(() => setShowRevenueSourcesDialog(true));
                          }}
                        >
                          {deletingSalesforceRevenueItemPending ? "Removing…" : "Remove"}
                        </AlertDialogAction>
                      </AlertDialogFooter>
                    </AlertDialogContent>
                  </AlertDialog>
                  <AlertDialog open={!!deletingRevenueSourceId} onOpenChange={(open) => { if (!open) setDeletingRevenueSourceId(null); }}>
                    <AlertDialogContent data-revenue-sources-dialog className="bg-card border-border">
                      <AlertDialogHeader>
                        <AlertDialogTitle className="text-foreground">Remove revenue source?</AlertDialogTitle>
                        <AlertDialogDescription className="text-muted-foreground/70">
                          This will remove this revenue source. Total Revenue will be recalculated.
                        </AlertDialogDescription>
                      </AlertDialogHeader>
                      <AlertDialogFooter>
                        <AlertDialogCancel>Cancel</AlertDialogCancel>
                        <AlertDialogAction
                          className="bg-red-600 hover:bg-red-700 text-white"
                          onClick={async () => {
                            try {
                              const resp = await fetch(`/api/campaigns/${campaignId}/revenue-sources/${deletingRevenueSourceId}?platformContext=ga4`, { method: "DELETE", credentials: "include" });
                              const json = await resp.json().catch(() => null);
                              if (!resp.ok || json?.success === false) {
                                throw new Error(json?.error || "Failed to remove revenue source");
                              }
                              void refetchGA4PublicationStatus();
                              queryClient.invalidateQueries({ queryKey: [`/api/campaigns/${campaignId}/revenue-totals`], exact: false });
                              queryClient.invalidateQueries({ queryKey: [`/api/campaigns/${campaignId}/revenue-to-date`], exact: false });
                              queryClient.invalidateQueries({ queryKey: [`/api/campaigns/${campaignId}/revenue-sources`], exact: false });
                              queryClient.invalidateQueries({ queryKey: [`/api/campaigns/${campaignId}/revenue-breakdown`], exact: false });
                              queryClient.invalidateQueries({ queryKey: [`/api/campaigns/${campaignId}/revenue-daily`], exact: false });
                              queryClient.invalidateQueries({ queryKey: ["/api/hubspot", campaignId, "pipeline-proxy"], exact: false });
                              queryClient.invalidateQueries({ queryKey: ["/api/salesforce", campaignId, "pipeline-proxy"], exact: false });
                              queryClient.invalidateQueries({ queryKey: [`/api/platforms/google_analytics/kpis`, campaignId], exact: false });
                              queryClient.invalidateQueries({ queryKey: [`/api/platforms/google_analytics/benchmarks`, String(campaignId || "")], exact: false });
                              queryClient.invalidateQueries({ queryKey: ["/api/platforms/google_analytics/reports", campaignId], exact: false });
                              void refreshNotificationQueries();
                              queryClient.refetchQueries({ queryKey: [`/api/campaigns/${campaignId}/revenue-to-date`], exact: false });
                              queryClient.refetchQueries({ queryKey: [`/api/campaigns/${campaignId}/revenue-breakdown`], exact: false });
                              queryClient.refetchQueries({ queryKey: ["/api/hubspot", campaignId, "pipeline-proxy"], exact: false });
                              queryClient.refetchQueries({ queryKey: ["/api/salesforce", campaignId, "pipeline-proxy"], exact: false });
                              toast({ title: "Revenue source removed", description: "Total Revenue will update when processing finishes." });
                            } catch (e: any) {
                              console.error(e);
                              toast({ title: "Delete failed", description: e?.message || "Please try again.", variant: "destructive" });
                            } finally {
                              setDeletingRevenueSourceId(null);
                            }
                          }}
                        >
                          Remove
                        </AlertDialogAction>
                      </AlertDialogFooter>
                    </AlertDialogContent>
                  </AlertDialog>
                </TabsContent>

                <TabsContent value="kpis" id="ga4-kpis-section" className="fade-in">
                  <div className="space-y-6">
                    <div className="flex items-center justify-between">
                      <div>
                        <h2 className="text-lg font-semibold text-foreground">Key Performance Indicators</h2>
                        <p className="text-sm text-muted-foreground/70 mt-1">
                          KPI current values use the initial import boundary through the displayed reporting date.
                        </p>
                      </div>
                      <Button size="sm" onClick={openCreateKPI} disabled={isAnalyticsSavePending}>
                        <Plus className="w-4 h-4 mr-2" />
                        Create KPI
                      </Button>
                    </div>

                    <Card>
                      <CardContent>
                        {kpiListState === "stale" && <Button variant="outline" onClick={() => void retryGA4Targets("kpis")}>Retry</Button>}
                        {kpiListState === "loading" ? (
                          <div className="space-y-4">
                            {[...Array(3)].map((_, i) => (
                              <div key={i} className="h-24 bg-muted rounded animate-pulse"></div>
                            ))}
                          </div>
                        ) : kpiListState === "failed" ? (
                          <div className="text-center py-8" role="alert">
                            <AlertCircle className="w-12 h-12 text-red-500 mx-auto mb-4" />
                            <h3 className="text-lg font-semibold text-foreground mb-2">KPIs failed to load</h3>
                            <p className="text-muted-foreground/70 mb-4">No KPI rows are being shown as current. Retry after the KPI request succeeds.</p>
                            <Button variant="outline" onClick={() => void retryGA4Targets("kpis")}>
                              Retry
                            </Button>
                          </div>
                        ) : (
                          <div className="space-y-4">
                            {/* KPI performance tracker (exec snapshot) */}
                            <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-5">
                              <Card>
                                <CardContent className="p-4">
                                  <div className="flex items-center justify-between">
                                    <div>
                                      <p className="text-sm text-muted-foreground/70">Total KPIs</p>
                                      <p className="text-2xl font-bold text-foreground">{kpiTracker.total}</p>
                                    </div>
                                    <Target className="w-8 h-8 text-purple-500" />
                                  </div>
                                </CardContent>
                              </Card>
                              <Card>
                                <CardContent className="p-4">
                                  <div className="flex items-center justify-between">
                                    <div className="min-w-0 pr-2">
                                      <p className="text-sm text-muted-foreground/70">Above Target</p>
                                      <p className="text-2xl font-bold text-green-600">{kpiTracker.above}</p>
                                      <p className="text-xs leading-snug text-muted-foreground" title={kpiTracker.toleranceTitle}>better than {kpiTracker.toleranceSummary}</p>
                                    </div>
                                    <TrendingUp className="w-8 h-8 text-green-500" />
                                  </div>
                                </CardContent>
                              </Card>
                              <Card>
                                <CardContent className="p-4">
                                  <div className="flex items-center justify-between">
                                    <div className="min-w-0 pr-2">
                                      <p className="text-sm text-muted-foreground/70">On Track</p>
                                      <p className="text-2xl font-bold text-blue-600">{kpiTracker.near}</p>
                                      <p className="text-xs leading-snug text-muted-foreground" title={kpiTracker.toleranceTitle}>within {kpiTracker.toleranceSummary}</p>
                                    </div>
                                    <CheckCircle2 className="w-8 h-8 text-blue-500" />
                                  </div>
                                </CardContent>
                              </Card>
                              <Card>
                                <CardContent className="p-4">
                                  <div className="flex items-center justify-between">
                                    <div className="min-w-0 pr-2">
                                      <p className="text-sm text-muted-foreground/70">Below Target</p>
                                      <p className="text-2xl font-bold text-red-600">{kpiTracker.below}</p>
                                      <p className="text-xs leading-snug text-muted-foreground" title={kpiTracker.toleranceTitle}>outside {kpiTracker.toleranceSummary}</p>
                                    </div>
                                    <AlertCircle className="w-8 h-8 text-red-500" />
                                  </div>
                                </CardContent>
                              </Card>
                              <Card>
                                <CardContent className="p-4">
                                  <div className="flex items-center justify-between">
                                    <div>
                                      <p className="text-sm text-muted-foreground/70">Avg. Progress</p>
                                      <p className="text-2xl font-bold text-foreground">
                                        {kpiTracker.scored > 0 ? `${kpiTracker.avgPct.toFixed(1)}%` : "—"}
                                      </p>
                                    </div>
                                    <TrendingUp className="w-8 h-8 text-violet-600" />
                                  </div>
                                </CardContent>
                              </Card>
                            </div>

                            {kpiTracker.blocked > 0 ? (
                              <div className="rounded-lg border border-amber-200 dark:border-amber-900 bg-amber-50 dark:bg-amber-900/20 p-4">
                                <div className="min-w-0">
                                  <div className="font-semibold text-foreground">Some KPIs are Blocked</div>
                                  <div className="text-sm text-foreground/80/60 mt-1">
                                    {kpiTracker.blocked} KPI{kpiTracker.blocked === 1 ? "" : "s"} can’t be evaluated because Spend and/or Revenue was removed.
                                    Blocked KPIs are excluded from performance scoring to avoid misleading executives.
                                  </div>
                                </div>
                              </div>
                            ) : null}

                            {kpiTracker.insufficient > 0 ? (
                              <div className="rounded-lg border border-blue-200 dark:border-blue-900 bg-blue-50 dark:bg-blue-900/20 p-4">
                                <div className="min-w-0">
                                  <div className="font-semibold text-foreground">Some KPIs Need More Data</div>
                                  <div className="text-sm text-foreground/80/60 mt-1">
                                    {kpiTracker.insufficient} KPI{kpiTracker.insufficient === 1 ? "" : "s"} can't be scored until the required denominator data is available.
                                    These KPIs are excluded from performance scoring to avoid misleading executives.
                                  </div>
                                </div>
                              </div>
                            ) : null}

                            {kpiTracker.stale > 0 ? (
                              <div className="rounded-lg border border-orange-200 dark:border-orange-900 bg-orange-50 dark:bg-orange-900/20 p-4" role="status">
                                <div className="font-semibold text-foreground">Last-good KPI values are not freshly verified</div>
                                <div className="text-sm text-foreground/80 mt-1">
                                  {kpiTracker.stale} KPI{kpiTracker.stale === 1 ? " is" : "s are"} showing retained data after a failed refresh. They are excluded from target scoring, breach indicators, and KPI performance Insights.
                                </div>
                              </div>
                            ) : null}

                            {kpiTracker.unavailable > 0 ? (
                              <div className="rounded-lg border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-900/20 p-4" role="alert">
                                <div className="font-semibold text-foreground">Some KPI values are unavailable</div>
                                <div className="text-sm text-foreground/80 mt-1">
                                  {kpiTracker.unavailable} KPI{kpiTracker.unavailable === 1 ? " cannot" : "s cannot"} be verified from required source inputs and {kpiTracker.unavailable === 1 ? "is" : "are"} excluded from scoring.
                                </div>
                              </div>
                            ) : null}

                            {kpiTracker.pending > 0 && !platformKPIs.some(kpi => getKpiConsumerState(kpi).code === "updating") ? (
                              <div className="rounded-lg border border-border bg-muted/40 p-4" role="status">
                                <div className="font-semibold text-foreground">KPI source inputs are loading</div>
                                <div className="text-sm text-muted-foreground mt-1">Pending KPI values are not scored until their required inputs finish loading.</div>
                              </div>
                            ) : null}

                            {kpiListState === "stale" && platformKPIs.length === 0 ? (
                              <div className="text-center py-8" role="alert">
                                <AlertCircle className="w-12 h-12 text-orange-500 mx-auto mb-4" />
                                <h3 className="text-lg font-semibold text-foreground mb-2">KPI list is not freshly verified</h3>
                                <p className="text-muted-foreground/70">The last loaded list was empty, but the refresh failed. This is not being presented as a verified empty state.</p>
                              </div>
                            ) : platformKPIs.length === 0 ? (
                              <div className="text-center text-muted-foreground/70 py-8">
                                <Target className="w-12 h-12 text-muted-foreground/70 mx-auto mb-4" />
                                <h3 className="text-lg font-semibold text-foreground mb-2">No KPIs yet</h3>
                                <p className="text-muted-foreground/70 mb-4">
                                  Create your first KPI to track GA4 performance for this campaign.
                                </p>
                              </div>
                            ) : (
                              <div className="grid gap-4 md:grid-cols-2">
                                {platformKPIs.map((kpi: any) => {
                                  const deps = getMissingDependenciesForMetric(String(kpi?.metric || kpi?.name || ""));
                                  const sufficiency = getKpiDataSufficiency(kpi);
                                  const consumerState = getKpiConsumerState(kpi);
                                  const isBlocked = consumerState.code === "blocked";
                                  const isInsufficient = consumerState.code === "insufficient_data";
                                  const showRetainedValue = consumerState.code === "stale" || consumerState.code === "updating";
                                  const showCurrentValue = consumerState.eligible || isInsufficient || showRetainedValue;
                                  const p = consumerState.eligible ? computeKpiProgress(kpi) : null;
                                  const t = getKpiEffectiveTarget(kpi);
                                  const metricKey = String(kpi?.metric || kpi?.name || "");
                                  const { Icon, color } = getKpiIcon(metricKey);
                                  const isHighlightedKpi = String(highlightedItemId || "") === String(kpi.id || "");

                                  return (
                                    <Card
                                      key={kpi.id}
                                      id={`ga4-kpi-${kpi.id}`}
                                      className={`border-border transition-shadow ${isHighlightedKpi ? "ring-2 ring-primary ring-offset-2 ring-offset-background shadow-lg bg-primary/5" : ""}`}
                                    >
                                      <CardContent className="p-5">
                                        <div className="flex items-start justify-between gap-3">
                                          <div className="flex items-start gap-3">
                                            <div className="w-10 h-10 rounded-lg bg-muted flex items-center justify-center">
                                              <Icon className={`w-5 h-5 ${color}`} />
                                            </div>
                                            <div>
                                              <div className="flex items-center gap-2 flex-wrap">
                                                <h4 className="text-base font-semibold text-foreground">
                                                  {kpi.name}
                                                </h4>
                                                {/* Alert indicators (matching LinkedIn KPI cards) */}
                                                {kpi.alertsEnabled && (
                                                  <UITooltip>
                                                    <TooltipTrigger asChild>
                                                      <div className="cursor-help">
                                                        <AlertTriangle className="w-4 h-4 text-yellow-500" />
                                                      </div>
                                                    </TooltipTrigger>
                                                    <TooltipContent className="bg-slate-900 text-white border-slate-700">
                                                      <p className="text-sm">Alerts enabled — threshold: {kpi.alertThreshold !== null && typeof kpi.alertThreshold !== "undefined" && String(kpi.alertThreshold).trim() ? `${kpi.alertCondition || "below"} ${Number(kpi.alertThreshold).toLocaleString()}` : "not set"}</p>
                                                    </TooltipContent>
                                                  </UITooltip>
                                                )}
                                                {kpi.alertsEnabled && consumerState.eligible && (() => {
                                                  const currentVal = parseFloat(String(getLiveKpiValue(kpi) || "0"));
                                                  const hasAlertThreshold = kpi.alertThreshold !== null && typeof kpi.alertThreshold !== "undefined" && String(kpi.alertThreshold).trim() !== "";
                                                  const alertThresh = hasAlertThreshold ? parseFloat(String(kpi.alertThreshold).replace(/,/g, "")) : null;
                                                  const alertCond = kpi.alertCondition || "below";
                                                  if (alertThresh === null || !Number.isFinite(alertThresh)) return null;

                                                  let hasActiveAlert = false;
                                                  switch (alertCond) {
                                                    case "below": hasActiveAlert = currentVal < alertThresh; break;
                                                    case "above": hasActiveAlert = currentVal > alertThresh; break;
                                                    case "equals": hasActiveAlert = Math.abs(currentVal - alertThresh) < 0.01; break;
                                                  }

                                                  return hasActiveAlert ? (
                                                    <UITooltip>
                                                      <TooltipTrigger asChild>
                                                        <div className="relative flex items-center justify-center cursor-help">
                                                          <div className="w-2 h-2 bg-red-500 rounded-full animate-pulse" />
                                                          <div className="absolute w-2 h-2 bg-red-500 rounded-full animate-ping" />
                                                        </div>
                                                      </TooltipTrigger>
                                                      <TooltipContent className="max-w-xs bg-slate-900 text-white border-slate-700">
                                                        <div className="space-y-2">
                                                          <p className="font-semibold text-red-400">Alert Threshold Breached</p>
                                                          <div className="text-xs space-y-1">
                                                            <p><span className="text-slate-400">Current:</span> {formatValue(getLiveKpiValue(kpi) || "0", kpi.unit)}</p>
                                                            <p><span className="text-slate-400">Threshold:</span> {alertCond} {formatValue(String(alertThresh), kpi.unit)}</p>
                                                          </div>
                                                        </div>
                                                      </TooltipContent>
                                                    </UITooltip>
                                                  ) : null;
                                                })()}
                                                <Badge className="text-xs bg-muted text-foreground/80 dark:text-slate-200 border border-border">
                                                  {String(kpi?.metric || kpi?.name || "Custom")}
                                                </Badge>
                                              </div>
                                              {kpi.description ? (
                                                <p className="text-sm text-muted-foreground/70 mt-1">
                                                  {kpi.description}
                                                </p>
                                              ) : null}
                                              {!consumerState.eligible ? (
                                                <Badge variant="outline" className="mt-2 text-xs">{consumerState.label}</Badge>
                                              ) : null}
                                            </div>
                                          </div>

                                          <div className="flex items-center gap-2">
                                            <Button
                                              variant="ghost"
                                              size="icon"
                                              onClick={() => {
                                                const editValues: KPIFormData = {
                                                  ...kpiForm.getValues(),
                                                  name: String(kpi?.name || ""),
                                                  metric: String(kpi?.metric || kpi?.name || ""),
                                                  description: String(kpi?.description || ""),
                                                  unit: String(kpi?.unit || "%"),
                                                  currentValue: formatNumberByUnit(String(getLiveKpiValue(kpi) || "0"), String(kpi?.unit || "%"), true),
                                                  targetValue: formatNumberByUnit(String(kpi?.targetValue || ""), String(kpi?.unit || "%")),
                                                  priority: (kpi?.priority || "medium") as any,
                                                  alertsEnabled: Boolean(kpi?.alertsEnabled ?? false),
                                                  alertThreshold: kpi?.alertThreshold ? formatNumberByUnit(String(kpi.alertThreshold), String(kpi?.unit || "%")) : "",
                                                  alertCondition: (kpi?.alertCondition || "below") as any,
                                                  alertFrequency: (kpi?.alertFrequency || "daily") as any,
                                                  ...getAlertScheduleFormValues(kpi),
                                                  emailNotifications: Boolean(kpi?.emailNotifications ?? false),
                                                  emailRecipients: String(kpi?.emailRecipients || ""),
                                                };
                                                setEditingKPI(kpi);
                                                setSelectedKPITemplate(getKpiTemplateForEdit(kpi));
                                                kpiForm.reset(editValues);
                                                setKpiEditInitialValues(editValues);
                                                setShowKPIDialog(true);
                                              }}
                                              title="Edit KPI"
                                              aria-label="Edit KPI"
                                              disabled={isAnalyticsSavePending}
                                            >
                                              <Edit className="w-4 h-4" />
                                            </Button>
                                            <Button
                                              variant="ghost"
                                              size="icon"
                                              onClick={() => onDeleteKPI(kpi.id)}
                                              className="text-red-600 hover:text-red-700 hover:bg-red-50 dark:hover:bg-red-900/20"
                                              disabled={deleteKPIMutation.isPending || isAnalyticsSavePending}
                                              title="Delete KPI"
                                              aria-label="Delete KPI"
                                            >
                                              <Trash2 className="w-4 h-4" />
                                            </Button>
                                          </div>
                                        </div>

                                        <div className="grid grid-cols-2 gap-4 mt-4">
                                          <div className="bg-muted rounded-lg p-3">
                                            <div className="text-sm font-medium text-muted-foreground/70 mb-1">Current</div>
                                            <div className="text-xl font-bold text-foreground">
                                              {showCurrentValue ? formatKpiCardValue(getLiveKpiValue(kpi) || "0", kpi.unit) : "—"}
                                            </div>
                                          </div>
                                          <div className="bg-muted rounded-lg p-3">
                                            <div className="text-sm font-medium text-muted-foreground/70 mb-1">Target</div>
                                            <div className="text-xl font-bold text-foreground">
                                              {formatKpiCardValue(String(t.effectiveTarget), kpi.unit)}
                                            </div>
                                          </div>
                                        </div>

                                        {/* Progress bar */}
                                        {p && (
                                          <div className="mt-4 space-y-2">
                                            <div className="flex items-center justify-between text-xs text-muted-foreground/70">
                                              <span>Progress</span>
                                              <span>{formatPct(p.attainmentPct)}</span>
                                            </div>
                                            <div className="w-full bg-muted rounded-full h-2">
                                              <div
                                                className={`h-2 rounded-full ${p.progressColor}`}
                                                style={{ width: `${p.fillPct}%` }}
                                              />
                                            </div>
                                          </div>
                                        )}

                                        {/* Delta vs target */}
                                        {p && p.effectiveDeltaPct !== null && (
                                          <div className="mt-2 text-xs text-muted-foreground/70">
                                            {(() => {
                                              if (Math.abs(p.effectiveDeltaPct) < 0.0001) return "At target";
                                              const toleranceLabel = `${formatKpiTolerancePolicyLabel(p.policy)} tolerance`;
                                              if (p.band === "near") return `On track (within ${toleranceLabel})`;
                                              const abs = Math.abs(p.effectiveDeltaPct);
                                              const absStr = formatPct(abs).replace("%", "");

                                              if (p.lowerIsBetter) {
                                                return p.effectiveDeltaPct > 0
                                                  ? `${absStr}% below target`
                                                  : `${absStr}% above target`;
                                              }

                                              return p.effectiveDeltaPct > 0
                                                ? `${absStr}% above target`
                                                : `${absStr}% below target`;
                                            })()}
                                          </div>
                                        )}

                                        {isBlocked ? (
                                          <div className="mt-4 text-sm text-muted-foreground/70">
                                            Missing: <span className="font-medium">{deps.missing.join(" + ")}</span>. This KPI is paused until inputs are restored.
                                          </div>
                                        ) : null}
                                        {!isBlocked && isInsufficient ? (
                                          <div className="mt-4 text-sm text-muted-foreground/70">
                                            Insufficient data: <span className="font-medium">{sufficiency.reason}</span>
                                          </div>
                                        ) : null}
                                        {!consumerState.eligible && consumerState.code !== "updating" && !isBlocked && !isInsufficient ? (
                                          <div className="mt-4 text-sm text-muted-foreground/70">
                                            {consumerState.detail} This KPI is not treated as a current breach or included in performance scoring.
                                          </div>
                                        ) : null}
                                      </CardContent>
                                    </Card>
                                  );
                                })}
                              </div>
                            )}
                          </div>
                        )}
                      </CardContent>
                    </Card>
                  </div>
                </TabsContent>

                <TabsContent value="benchmarks" id="ga4-benchmarks-section" className="fade-in">
                  <div className="space-y-6">
                    <AlertDialog open={showDeleteBenchmarkDialog} onOpenChange={setShowDeleteBenchmarkDialog}>
                      <AlertDialogContent className="bg-card border-border">
                        <AlertDialogHeader>
                          <AlertDialogTitle className="text-foreground">Delete benchmark?</AlertDialogTitle>
                          <AlertDialogDescription className="text-muted-foreground/70">
                            This will permanently remove the benchmark from this GA4 Benchmarks list.
                          </AlertDialogDescription>
                        </AlertDialogHeader>
                        <AlertDialogFooter>
                          <AlertDialogCancel onClick={() => setDeleteBenchmarkId(null)}>Cancel</AlertDialogCancel>
                          <AlertDialogAction
                            className="bg-red-600 hover:bg-red-700 text-white"
                            onClick={confirmDeleteBenchmark}
                            disabled={deleteBenchmarkMutation.isPending}
                          >
                            Delete
                          </AlertDialogAction>
                        </AlertDialogFooter>
                      </AlertDialogContent>
                    </AlertDialog>

                    {/* Header with Create Button */}
                    <div className="flex items-center justify-between">
                      <div>
                        <h3 className="text-lg font-semibold text-foreground">Performance Benchmarks</h3>
                        <p className="text-sm text-muted-foreground/70 mt-1">
                          Track and measure performance against custom targets
                        </p>
                      </div>
                      <Dialog
                        open={showCreateBenchmark}
                        onOpenChange={(open) => {
                          setShowCreateBenchmark(open);
                          if (!open) {
                            setSelectedBenchmarkTemplate(null);
                            setBenchmarkEditInitialValues(null);
                            setEditingBenchmark(null);
                            setNewBenchmark({
                              name: "",
                              category: "",
                              benchmarkType: "custom",
                              unit: SELECT_UNIT as any,
                              benchmarkValue: "",
                              currentValue: "",
                              metric: "",
                              industry: "",
                              geoLocation: "",
                              description: "",
                              source: "",
                              alertsEnabled: false,
                              alertThreshold: "",
                              alertCondition: "below",
                              alertFrequency: "immediate",
                              alertScheduleHour: DEFAULT_KPI_ALERT_SCHEDULE_HOUR,
                              alertScheduleDayOfWeek: DEFAULT_KPI_ALERT_SCHEDULE_DAY,
                              emailNotifications: false,
                              emailRecipients: "",
                            });
                          }
                        }}
                      >
                        <DialogTrigger asChild>
                          <Button
                            className="bg-primary hover:bg-primary/90 text-primary-foreground"
                            disabled={isAnalyticsSavePending}
                            onClick={() => {
                              setEditingBenchmark(null);
                              setBenchmarkEditInitialValues(null);
                            }}
                          >
                            <Plus className="w-4 h-4 mr-2" />
                            Create Benchmark
                          </Button>
                        </DialogTrigger>
                        {/* Avoid forcing extreme z-index here; it can cause Radix Select menus to render behind the modal. */}
                        <DialogContent
                          data-ga4-kpi-benchmark-editor-dialog
                          className="max-w-2xl max-h-[90vh] overflow-y-auto bg-card border-border p-6"
                          onCloseAutoFocus={(event) => {
                            if (!benchmarkEditFocusRestoreRef.current) return;
                            event.preventDefault();
                            benchmarkEditFocusRestoreRef.current = false;
                          }}
                        >
                          <DialogClose className="absolute right-4 top-4 rounded-full p-2 bg-muted hover:bg-muted dark:hover:bg-slate-700 transition-colors z-[60]">
                            <X className="h-4 w-4 text-muted-foreground/70" />
                            <span className="sr-only">Close</span>
                          </DialogClose>
                          <DialogHeader className="pb-4 pr-8">
                            <DialogTitle className="pr-8 text-lg">{editingBenchmark ? "Edit Benchmark" : "Create New Benchmark"}</DialogTitle>
                            <DialogDescription className="text-sm">
                              {editingBenchmark
                                ? "Update this benchmark to reflect your latest target."
                                : "Set up a new performance benchmark to track against custom targets"}
                            </DialogDescription>
                          </DialogHeader>
                          <form onSubmit={handleCreateBenchmark} className="space-y-6">
                            {/* Select Benchmark Template (mirrors KPI modal template grid) */}
                            <div className="space-y-3 p-4 bg-muted rounded-lg">
                              <div className="flex items-start justify-between gap-3">
                                <div>
                                  <h4 className="font-medium text-foreground">Select Benchmark Template</h4>
                                  <p className="text-sm text-muted-foreground/70">
                                    Choose a metric to benchmark, then fill in the benchmark details below.
                                  </p>
                                </div>
                              </div>

                              <div className="grid grid-cols-2 gap-3">
                                {[
                                  { name: "ROAS", metric: "roas", unit: "ratio", description: "Revenue ÷ Spend (e.g., 5.0 = 5x return)" },
                                  { name: "ROI", metric: "roi", unit: "%", description: "(Revenue − Spend) ÷ Spend × 100" },
                                  { name: "CPA", metric: "cpa", unit: "$", description: "Spend ÷ Conversions" },
                                  { name: "Revenue", metric: "revenue", unit: "$", description: "Total revenue in GA4 for the selected period" },
                                  { name: "Total Conversions", metric: "conversions", unit: "count", description: "Total GA4 conversions for the selected period" },
                                  { name: "Conversion Rate", metric: "conversionRate", unit: "%", description: "GA4 session key-event rate" },
                                  { name: "Engagement Rate", metric: "engagementRate", unit: "%", description: "Engaged Sessions ÷ Sessions × 100" },
                                  { name: "Total Users", metric: "users", unit: "count", description: "Distinct GA4 users for the displayed dates and selected campaigns" },
                                  { name: "Total Sessions", metric: "sessions", unit: "count", description: "Total sessions for the selected period" },
                                  { name: "Create Custom Benchmark", metric: "__custom__", unit: SELECT_UNIT as any, _isCustom: true },
                                ].map((template) => {
                                  const isCustom = (template as any)?._isCustom === true;
                                  const requiresSpend = template.metric === "roas" || template.metric === "roi" || template.metric === "cpa";
                                  const requiresRevenue = template.metric === "roas" || template.metric === "roi" || template.metric === "revenue";
                                  const disabled =
                                    (requiresSpend && !spendMetricAvailable) ||
                                    (requiresRevenue && !revenueMetricAvailable);
                                  return (
                                    <div
                                      key={template.metric}
                                      className={`p-3 border-2 rounded-lg transition-all ${disabled ? "opacity-50 cursor-not-allowed" : "cursor-pointer"
                                        } ${selectedBenchmarkTemplate?.metric === template.metric
                                          ? "border-blue-500 bg-blue-50 dark:bg-blue-900/20"
                                          : "border-border hover:border-blue-300"
                                        }`}
                                      onClick={() => {
                                        if (disabled) return;
                                        if (isCustom) {
                                          setSelectedBenchmarkTemplate(template);
                                          setNewBenchmark((prev) => ({
                                            ...prev,
                                            benchmarkType: "custom",
                                            metric: "",
                                            category: "",
                                            name: "",
                                            unit: SELECT_UNIT as any,
                                            currentValue: "",
                                            benchmarkValue: "",
                                            industry: "",
                                            description: prev.description || "Benchmark target for this metric.",
                                          }));
                                          return;
                                        }
                                        setSelectedBenchmarkTemplate(template);
                                        const industry = newBenchmark.industry;
                                        const isIndustryType = (newBenchmark.benchmarkType || "industry") === "industry";
                                        const liveCurrent = getLiveBenchmarkCurrentValue(template.metric);
                                        const derivedCategory = deriveBenchmarkCategoryFromMetric(template.metric);
                                        const defaultDesc = getDefaultBenchmarkDescription(template.metric);
                                        const campaignCurrencyCode = String((campaign as any)?.currency || "USD");
                                        const resolvedUnit = template.unit === "$" ? campaignCurrencyCode : template.unit;
                                        setNewBenchmark((prev) => ({
                                          ...prev,
                                          metric: template.metric,
                                          category: derivedCategory,
                                          // When selecting a template, keep name/unit in sync with the selected metric
                                          // so switching tiles (e.g. ROAS -> ROI) updates both fields predictably.
                                          name: template.name,
                                          unit: resolvedUnit,
                                          description: prev.description ? prev.description : defaultDesc,
                                          // Format using the selected metric's unit (important when switching from % -> count).
                                          currentValue: formatNumberByUnit(String(liveCurrent), String(resolvedUnit || "%"), true),
                                          // If we're benchmarking against Industry, avoid leaving a stale benchmarkValue
                                          // from the previously selected metric; we'll refetch below.
                                          benchmarkValue: isIndustryType && industry ? "" : prev.benchmarkValue,
                                        }));

                                        // If an industry is already selected, switching metrics should refetch the
                                        // industry benchmark for the new metric only when the response is certified for production targets.
                                        if (isIndustryType && industry) {
                                          fetch(
                                            `/api/industry-benchmarks/${encodeURIComponent(industry)}/${encodeURIComponent(template.metric)}`
                                          )
                                            .then((resp) => (resp.ok ? resp.json().catch(() => null) : null))
                                            .then((data) => {
                                              if (data?.targetSourceCertified === true && typeof data.value !== "undefined") {
                                                const formatted = formatNumberByUnit(String(data.value), String(data.unit || resolvedUnit || "%"), true);
                                                setNewBenchmark((prev) => ({
                                                  ...prev,
                                                  benchmarkValue: formatted,
                                                  unit:
                                                    (prev.unit && String(prev.unit) !== SELECT_UNIT ? prev.unit : "") ||
                                                    (data.unit === "$" ? String((campaign as any)?.currency || "USD") : data.unit) ||
                                                    "",
                                                }));
                                              }
                                            })
                                            .catch(() => {
                                              // ignore - industry target helpers are not production-certified
                                            });
                                        }
                                      }}
                                    >
                                      <div className="font-medium text-sm text-foreground">
                                        {template.name}
                                      </div>
                                      {isCustom ? (
                                        <div className="mt-1 text-xs text-muted-foreground/70">
                                          Choose name + unit, then set values
                                        </div>
                                      ) : disabled ? (
                                        <div className="mt-1 text-xs text-muted-foreground/70">
                                          {requiresSpend && !spendMetricAvailable && requiresRevenue && !revenueMetricAvailable
                                            ? "Spend + Revenue required (add both to unlock)"
                                            : requiresSpend && !spendMetricAvailable
                                              ? "Spend required (add spend to unlock)"
                                            : requiresRevenue && !revenueMetricAvailable
                                              ? "Revenue required (add GA4 revenue metric or import revenue)"
                                              : "Unavailable"}
                                        </div>
                                      ) : null}
                                    </div>
                                  );
                                })}
                              </div>
                            </div>

                            {/* Benchmark Name */}
                            <div className="space-y-2">
                              <div className="text-sm font-medium text-foreground/80/60">Benchmark Name *</div>
                              <Input
                                value={newBenchmark.name}
                                onChange={(e) => setNewBenchmark({ ...newBenchmark, name: e.target.value })}
                                placeholder="e.g., Target sessions for this campaign"
                                required
                              />
                            </div>

                            {/* Description */}
                            <div className="space-y-2">
                              <div className="text-sm font-medium text-foreground/80/60">Description</div>
                              <Textarea
                                value={newBenchmark.description}
                                maxLength={BENCHMARK_DESC_MAX}
                                onChange={(e) => setNewBenchmark({ ...newBenchmark, description: e.target.value.slice(0, BENCHMARK_DESC_MAX) })}
                                rows={3}
                                placeholder="What is this benchmark and why does it matter?"
                              />
                              <div className="text-xs text-muted-foreground/70 text-right">
                                {(newBenchmark.description || "").length}/{BENCHMARK_DESC_MAX}
                              </div>
                            </div>

                            {/* Current Value + Benchmark Value + Unit */}
                            <div className="grid grid-cols-3 gap-4">
                              <div className="space-y-2">
                                <div className="text-sm font-medium text-foreground/80/60">Current Value</div>
                                <Input
                                  type="text"
                                  inputMode="decimal"
                                  value={newBenchmark.currentValue}
                                  onChange={(e) => setNewBenchmark({ ...newBenchmark, currentValue: e.target.value })}
                                  onBlur={(e) =>
                                    setNewBenchmark((prev) => ({
                                      ...prev,
                                      currentValue: formatNumberByUnit(e.target.value, String(prev.unit || SELECT_UNIT), true),
                                    }))
                                  }
                                  placeholder="Auto-filled from GA4"
                                />
                              </div>
                              <div className="space-y-2">
                                <div className="text-sm font-medium text-foreground/80/60">Benchmark Value *</div>
                                <Input
                                  type="text"
                                  inputMode="decimal"
                                  value={newBenchmark.benchmarkValue}
                                  onChange={(e) => {
                                    setNewBenchmark({
                                      ...newBenchmark,
                                      benchmarkValue: formatNumberWhileTyping(e.target.value, String(newBenchmark.unit || SELECT_UNIT)),
                                    });
                                  }}
                                  onBlur={(e) =>
                                    setNewBenchmark((prev) => ({
                                      ...prev,
                                      benchmarkValue: formatNumberByUnit(e.target.value, String(prev.unit || SELECT_UNIT)),
                                    }))
                                  }
                                  placeholder="Enter benchmark value"
                                  required
                                />
                              </div>
                              <div className="space-y-2">
                                <div className="text-sm font-medium text-foreground/80/60">Unit</div>
                                <Select value={String(newBenchmark.unit || SELECT_UNIT)} onValueChange={(value) => setNewBenchmark({ ...newBenchmark, unit: value })}>
                                  <SelectTrigger id="benchmark-unit">
                                    <SelectValue placeholder="Select unit" />
                                  </SelectTrigger>
                                  <SelectContent>
                                    <SelectItem value={SELECT_UNIT} disabled>Select unit</SelectItem>
                                    {getKpiUnitOptions(String(newBenchmark.unit || "")).map((option) => (
                                      <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>
                                    ))}
                                  </SelectContent>
                                </Select>
                              </div>
                            </div>

                            {/* Alert Settings */}
                            <div className="space-y-4 pt-4 border-t">
                              <div className="flex items-center space-x-2">
                                <Checkbox
                                  id="ga4-benchmark-alerts-enabled"
                                  checked={newBenchmark.alertsEnabled}
                                  onCheckedChange={(checked) => setNewBenchmark({ ...newBenchmark, alertsEnabled: checked as boolean })}
                                />
                                <Label htmlFor="ga4-benchmark-alerts-enabled" className="text-base cursor-pointer font-semibold">
                                  Enable alerts for this Benchmark
                                </Label>
                              </div>
                              <p className="text-sm text-muted-foreground/70 -mt-2">
                                Receive notifications when this benchmark crosses a threshold you define.
                              </p>

                              {newBenchmark.alertsEnabled && (
                                <div className="space-y-4 pl-6">
                                  <div className="grid grid-cols-2 gap-4">
                                    <div className="space-y-2">
                                      <Label>Alert Threshold *</Label>
                                      <Input
                                        type="text"
                                        placeholder="e.g., 80"
                                        inputMode="decimal"
                                        value={newBenchmark.alertThreshold}
                                        onChange={(e) => {
                                          setNewBenchmark({ ...newBenchmark, alertThreshold: formatNumberWhileTyping(e.target.value, String(newBenchmark.unit || "%")) });
                                        }}
                                        onBlur={(e) =>
                                          setNewBenchmark((prev) => ({
                                            ...prev,
                                            alertThreshold: formatNumberByUnit(e.target.value, String(prev.unit || "%")),
                                          }))
                                        }
                                      />
                                      <p className="text-xs text-muted-foreground/70">Value at which to trigger the alert</p>
                                    </div>
                                    <div className="space-y-2">
                                      <Label>Alert When</Label>
                                      <Select value={newBenchmark.alertCondition} onValueChange={(v) => setNewBenchmark({ ...newBenchmark, alertCondition: v })}>
                                        <SelectTrigger><SelectValue /></SelectTrigger>
                                        <SelectContent className="z-[10000]">
                                          <SelectItem value="below">Value Goes Below</SelectItem>
                                          <SelectItem value="above">Value Goes Above</SelectItem>
                                          <SelectItem value="equals">Value Equals</SelectItem>
                                        </SelectContent>
                                      </Select>
                                    </div>
                                  </div>
                                  <div className="space-y-4">
                                    <div className="flex items-center space-x-2 pt-1">
                                      <Checkbox
                                        id="ga4-benchmark-email-notifications"
                                        checked={!!newBenchmark.emailNotifications}
                                        onCheckedChange={(checked) => setNewBenchmark({ ...newBenchmark, emailNotifications: checked as boolean })}
                                      />
                                      <Label htmlFor="ga4-benchmark-email-notifications" className="cursor-pointer font-medium">
                                        Send email notifications
                                      </Label>
                                    </div>
                                    {newBenchmark.emailNotifications && (
                                      <>
                                        <div className="grid grid-cols-[max-content_1fr] items-center gap-x-3 gap-y-2">
                                          <Label className="whitespace-nowrap">Email addresses *</Label>
                                          <Input
                                            type="text"
                                            placeholder="email1@example.com, email2@example.com"
                                            value={newBenchmark.emailRecipients}
                                            onChange={(e) => setNewBenchmark({ ...newBenchmark, emailRecipients: e.target.value })}
                                          />
                                          <p className="col-start-2 text-xs text-muted-foreground/70">Comma-separated email addresses for alerts.</p>
                                        </div>
                                        <div className="space-y-2">
                                          <Label>Alert Frequency</Label>
                                          <Select
                                            value={newBenchmark.alertFrequency || "immediate"}
                                            onValueChange={(v) => setNewBenchmark({ ...newBenchmark, alertFrequency: v })}
                                            disabled={!newBenchmark.emailNotifications}
                                          >
                                            <SelectTrigger><SelectValue /></SelectTrigger>
                                            <SelectContent className="z-[10000]">
                                              <SelectItem value="immediate">Immediate (once per breach)</SelectItem>
                                              <SelectItem value="daily">Daily</SelectItem>
                                              <SelectItem value="weekly">Weekly</SelectItem>
                                            </SelectContent>
                                          </Select>
                                          <p className="text-xs text-muted-foreground/70">
                                            This setting controls how often reminder emails are sent while the Benchmark is still breaching
                                          </p>
                                        </div>
                                        {newBenchmark.alertFrequency === "daily" && (
                                          <div className="space-y-2">
                                            <Label htmlFor="benchmark-alert-schedule-hour">{kpiAlertScheduleTimeZoneLabel}</Label>
                                            <Select
                                              value={newBenchmark.alertScheduleHour || DEFAULT_KPI_ALERT_SCHEDULE_HOUR}
                                              onValueChange={(value) => setNewBenchmark({ ...newBenchmark, alertScheduleHour: value })}
                                              disabled={!newBenchmark.emailNotifications}
                                            >
                                              <SelectTrigger id="benchmark-alert-schedule-hour"><SelectValue /></SelectTrigger>
                                              <SelectContent className="z-[10000]">
                                                {GA4_SCHEDULE_HOUR_OPTIONS.map((option) => (
                                                  <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>
                                                ))}
                                              </SelectContent>
                                            </Select>
                                            <p className="text-xs text-muted-foreground/70">
                                              Daily reminders are checked during the selected local hour while the Benchmark is still breaching
                                            </p>
                                          </div>
                                        )}
                                        {newBenchmark.alertFrequency === "weekly" && (
                                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                                            <div className="space-y-2">
                                              <Label htmlFor="benchmark-alert-schedule-day">Send Day</Label>
                                              <Select
                                                value={newBenchmark.alertScheduleDayOfWeek || DEFAULT_KPI_ALERT_SCHEDULE_DAY}
                                                onValueChange={(value) => setNewBenchmark({ ...newBenchmark, alertScheduleDayOfWeek: value })}
                                                disabled={!newBenchmark.emailNotifications}
                                              >
                                                <SelectTrigger id="benchmark-alert-schedule-day"><SelectValue /></SelectTrigger>
                                                <SelectContent className="z-[10000]">
                                                  {KPI_ALERT_DAY_OPTIONS.map((option) => (
                                                    <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>
                                                  ))}
                                                </SelectContent>
                                              </Select>
                                            </div>
                                            <div className="space-y-2">
                                              <Label htmlFor="benchmark-alert-schedule-weekly-hour">{kpiAlertScheduleTimeZoneLabel}</Label>
                                              <Select
                                                value={newBenchmark.alertScheduleHour || DEFAULT_KPI_ALERT_SCHEDULE_HOUR}
                                                onValueChange={(value) => setNewBenchmark({ ...newBenchmark, alertScheduleHour: value })}
                                                disabled={!newBenchmark.emailNotifications}
                                              >
                                                <SelectTrigger id="benchmark-alert-schedule-weekly-hour"><SelectValue /></SelectTrigger>
                                                <SelectContent className="z-[10000]">
                                                  {GA4_SCHEDULE_HOUR_OPTIONS.map((option) => (
                                                    <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>
                                                  ))}
                                                </SelectContent>
                                              </Select>
                                            </div>
                                            <p className="sm:col-span-2 text-xs text-muted-foreground/70">
                                              Weekly reminders are checked on the selected local day and hour while the Benchmark is still breaching
                                            </p>
                                          </div>
                                        )}
                                      </>
                                    )}
                                  </div>
                                </div>
                              )}
                            </div>

                            <DialogFooter>
                              <Button type="button" variant="outline" onClick={() => setShowCreateBenchmark(false)}>
                                Cancel
                              </Button>
                              <Button type="submit" className="bg-primary hover:bg-primary/90 text-primary-foreground" disabled={isBenchmarkSubmitDisabled}>
                                {editingBenchmark ? "Update Benchmark" : "Create Benchmark"}
                              </Button>
                            </DialogFooter>
                          </form>
                        </DialogContent>
                      </Dialog>
                    </div>

                    {/* Benchmarks List */}
                    <div className="space-y-4">
                      <Card>
                        <CardContent>
                      {(benchmarkListState === "failed" || benchmarkListState === "stale") && <Button variant="outline" onClick={() => void retryGA4Targets("benchmarks")}>Retry</Button>}
                      {benchmarkListState === "loading" ? (
                        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                          {[1, 2, 3].map((i) => (
                            <Card key={i} className="animate-pulse">
                              <CardContent className="p-6">
                                <div className="h-4 bg-muted rounded w-3/4 mb-2"></div>
                                <div className="h-3 bg-muted rounded w-1/2 mb-4"></div>
                                <div className="h-8 bg-muted rounded"></div>
                              </CardContent>
                            </Card>
                          ))}
                        </div>
                      ) : benchmarkListState === "failed" ? (
                        <div className="text-center text-muted-foreground/70 py-8">
                          <AlertCircle className="w-12 h-12 text-red-500 mx-auto mb-4" />
                          <h3 className="text-lg font-semibold text-foreground mb-2">Benchmark list unavailable</h3>
                          <p>The campaign-scoped Benchmark list could not be loaded. No empty or performance state is inferred.</p>
                        </div>
                      ) : benchmarkListState === "stale" && benchmarks.length === 0 ? (
                        <div className="text-center text-muted-foreground/70 py-8">
                          <AlertCircle className="w-12 h-12 text-amber-500 mx-auto mb-4" />
                          <h3 className="text-lg font-semibold text-foreground mb-2">Benchmark list is not freshly verified</h3>
                          <p>The last loaded list was empty, but the refresh failed. This is not presented as a verified empty state.</p>
                        </div>
                      ) : (
                        <div className="space-y-4">
                          {/* Benchmarks performance tracker (exec snapshot) */}
                          <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-5">
                            <Card>
                              <CardContent className="p-4">
                                <div className="flex items-center justify-between">
                                  <div>
                                    <p className="text-sm text-muted-foreground/70">Total Benchmarks</p>
                                    <p className="text-2xl font-bold text-foreground">{benchmarkTracker.total}</p>
                                  </div>
                                  <Target className="w-8 h-8 text-purple-500" />
                                </div>
                              </CardContent>
                            </Card>

                            <Card>
                              <CardContent className="p-4">
                                <div className="flex items-center justify-between">
                                  <div>
                                    <p className="text-sm text-muted-foreground/70">On Track</p>
                                    <p className="text-2xl font-bold text-green-600">{benchmarkTracker.onTrack}</p>
                                    <p className="text-xs text-muted-foreground">within benchmark tolerance</p>
                                  </div>
                                  <CheckCircle2 className="w-8 h-8 text-green-500" />
                                </div>
                              </CardContent>
                            </Card>

                            <Card>
                              <CardContent className="p-4">
                                <div className="flex items-center justify-between">
                                  <div>
                                    <p className="text-sm text-muted-foreground/70">Needs Attention</p>
                                    <p className="text-2xl font-bold text-amber-600">{benchmarkTracker.needsAttention}</p>
                                    <p className="text-xs text-muted-foreground">moderate benchmark miss</p>
                                  </div>
                                  <AlertCircle className="w-8 h-8 text-amber-500" />
                                </div>
                              </CardContent>
                            </Card>

                            <Card>
                              <CardContent className="p-4">
                                <div className="flex items-center justify-between">
                                  <div>
                                    <p className="text-sm text-muted-foreground/70">Behind</p>
                                    <p className="text-2xl font-bold text-red-600">{benchmarkTracker.behind}</p>
                                    <p className="text-xs text-muted-foreground">material benchmark miss</p>
                                  </div>
                                  <AlertTriangle className="w-8 h-8 text-red-500" />
                                </div>
                              </CardContent>
                            </Card>

                            <Card>
                              <CardContent className="p-4">
                                <div className="flex items-center justify-between">
                                  <div>
                                    <p className="text-sm text-muted-foreground/70">Avg. Progress</p>
                                    <p className="text-2xl font-bold text-foreground">
                                      {benchmarkTracker.scored > 0 ? `${benchmarkTracker.avgPct.toFixed(1)}%` : "—"}
                                    </p>
                                  </div>
                                  <TrendingUp className="w-8 h-8 text-violet-600" />
                                </div>
                              </CardContent>
                            </Card>
                          </div>

                          {benchmarkTracker.blocked > 0 ? (
                            <div className="rounded-lg border border-amber-200 dark:border-amber-900 bg-amber-50 dark:bg-amber-900/20 p-4">
                              <div className="min-w-0">
                                <div className="font-semibold text-foreground">Some Benchmarks are Blocked</div>
                                <div className="text-sm text-foreground/80/60 mt-1">
                                  {benchmarkTracker.blocked} benchmark{benchmarkTracker.blocked === 1 ? "" : "s"} can’t be evaluated because Spend and/or Revenue was removed.
                                  Blocked benchmarks are excluded from performance scoring to avoid misleading executives.
                                </div>
                              </div>
                            </div>
                          ) : null}

                          {benchmarkTracker.insufficient > 0 ? (
                            <div className="rounded-lg border border-amber-200 dark:border-amber-900 bg-amber-50 dark:bg-amber-900/20 p-4">
                              <div className="min-w-0">
                                <div className="font-semibold text-foreground">Some Benchmarks Need More Data</div>
                                <div className="text-sm text-foreground/80/60 mt-1">
                                  {benchmarkTracker.insufficient} benchmark{benchmarkTracker.insufficient === 1 ? "" : "s"} can’t be scored because the required denominator data is not available yet.
                                  These benchmarks are excluded from performance scoring to avoid misleading executives.
                                </div>
                              </div>
                            </div>
                          ) : null}

                          {benchmarkTracker.unavailable + benchmarkTracker.stale > 0 ? (
                            <div className="rounded-lg border border-amber-200 dark:border-amber-900 bg-amber-50 dark:bg-amber-900/20 p-4">
                              <div className="font-semibold text-foreground">Some Benchmarks Are Not Freshly Verified</div>
                              <div className="text-sm text-foreground/80/60 mt-1">
                                {benchmarkTracker.unavailable + benchmarkTracker.stale} benchmark{benchmarkTracker.unavailable + benchmarkTracker.stale === 1 ? " is" : "s are"} unavailable or showing a previously loaded value and excluded from scoring.
                              </div>
                            </div>
                          ) : null}

                          {benchmarks && benchmarks.length > 0 ? (
                            <div className="grid gap-4 md:grid-cols-2">
                              {benchmarks.map((benchmark) => {
                                const deps = getMissingDependenciesForMetric(String((benchmark as any)?.metric || ""));
                                const sufficiency = getBenchmarkDataSufficiency(benchmark);
                                const consumerState = getBenchmarkConsumerState(benchmark);
                                const isBlocked = consumerState.code === "blocked";
                                const isInsufficient = consumerState.code === "insufficient_data";
                                const showCurrentValue = consumerState.eligible || isInsufficient || consumerState.code === "stale" || consumerState.code === "updating";
                                const isHighlightedBenchmark = String(highlightedItemId || "") === String(benchmark.id || "");
                                return (
                                <Card
                                  key={benchmark.id}
                                  id={`ga4-benchmark-${benchmark.id}`}
                                  className={`border-border transition-shadow ${isHighlightedBenchmark ? "ring-2 ring-primary ring-offset-2 ring-offset-background shadow-lg bg-primary/5" : ""}`}
                                >
                                  <CardContent className="p-5">
                                    <div className="flex items-start justify-between mb-4">
                                      <div className="flex-1">
                                        <div className="flex items-center gap-2 flex-wrap">
                                          <h3 className="font-semibold text-foreground text-lg">{benchmark.name}</h3>
                                          {(benchmark as any)?.metric && (
                                            <Badge variant="outline" className="bg-muted text-foreground/80/60 font-mono">
                                              {getBenchmarkMetricLabel((benchmark as any)?.metric, benchmark.name)}
                                            </Badge>
                                          )}
                                          {(benchmark as any).alertsEnabled && (
                                            <UITooltip>
                                              <TooltipTrigger asChild>
                                                <div className="cursor-help">
                                                  <AlertTriangle className="w-4 h-4 text-yellow-500" />
                                                </div>
                                              </TooltipTrigger>
                                              <TooltipContent className="bg-slate-900 text-white border-slate-700">
                                                <p className="text-sm">Alerts enabled — threshold: {(benchmark as any).alertThreshold ? `${(benchmark as any).alertCondition || "below"} ${Number((benchmark as any).alertThreshold).toLocaleString()}` : "not set"}</p>
                                              </TooltipContent>
                                            </UITooltip>
                                          )}
                                          {(benchmark as any).alertsEnabled && consumerState.eligible && (() => {
                                            const currentVal = parseFloat(String(getBenchmarkDisplayCurrentValue(benchmark) || "0").replace(/,/g, ""));
                                            const alertThresh = (benchmark as any).alertThreshold
                                              ? parseFloat(String((benchmark as any).alertThreshold).replace(/,/g, ""))
                                              : null;
                                            const alertCond = (benchmark as any).alertCondition || "below";
                                            if (alertThresh === null || !Number.isFinite(alertThresh)) return null;
                                            let hasActiveAlert = false;
                                            switch (alertCond) {
                                              case "below": hasActiveAlert = currentVal < alertThresh; break;
                                              case "above": hasActiveAlert = currentVal > alertThresh; break;
                                              case "equals": hasActiveAlert = Math.abs(currentVal - alertThresh) < 0.01; break;
                                            }
                                            return hasActiveAlert ? (
                                              <UITooltip>
                                                <TooltipTrigger asChild>
                                                  <div className="relative flex items-center justify-center cursor-help">
                                                    <div className="w-2 h-2 bg-red-500 rounded-full animate-pulse" />
                                                    <div className="absolute w-2 h-2 bg-red-500 rounded-full animate-ping" />
                                                  </div>
                                                </TooltipTrigger>
                                                <TooltipContent className="max-w-xs bg-slate-900 text-white border-slate-700">
                                                  <div className="space-y-2">
                                                    <p className="font-semibold text-red-400">Alert Threshold Breached</p>
                                                    <div className="text-xs space-y-1">
                                                      <p><span className="text-slate-400">Current:</span> {formatBenchmarkValue(getBenchmarkDisplayCurrentValue(benchmark), benchmark.unit)}</p>
                                                      <p><span className="text-slate-400">Threshold:</span> {alertCond} {formatBenchmarkValue(String(alertThresh), benchmark.unit)}</p>
                                                    </div>
                                                  </div>
                                                </TooltipContent>
                                              </UITooltip>
                                            ) : null;
                                          })()}
                                        </div>
                                        {benchmark.description ? (
                                          <div className="text-sm text-muted-foreground/70 mt-1">
                                            {benchmark.description}
                                          </div>
                                        ) : null}
                                        {benchmark.industry && (
                                          <div className="text-xs text-muted-foreground/70 mt-1">
                                            Industry: {benchmark.industry}
                                          </div>
                                        )}
                                        {!consumerState.eligible && consumerState.code !== "loading" && consumerState.code !== "updating" ? (
                                          <Badge variant="outline" className="mt-2 text-xs">{consumerState.label}</Badge>
                                        ) : null}
                                      </div>
                                      <div className="flex items-center gap-1">
                                        <Button
                                          size="sm"
                                          variant="ghost"
                                          onClick={() => handleEditBenchmark(benchmark)}
                                          className="text-blue-600 hover:text-blue-700 hover:bg-blue-50 dark:hover:bg-blue-900/20"
                                          title="Edit Benchmark"
                                          aria-label="Edit Benchmark"
                                          disabled={isAnalyticsSavePending}
                                        >
                                          <Edit className="w-4 h-4" />
                                        </Button>
                                        <AlertDialog>
                                          <AlertDialogTrigger asChild>
                                            <Button
                                              size="sm"
                                              variant="ghost"
                                              className="text-red-600 hover:text-red-700 hover:bg-red-50 dark:hover:bg-red-900/20"
                                              title="Delete Benchmark"
                                              aria-label="Delete Benchmark"
                                              disabled={isAnalyticsSavePending}
                                            >
                                              <Trash2 className="w-4 h-4" />
                                            </Button>
                                          </AlertDialogTrigger>
                                          <AlertDialogContent className="bg-card border-border">
                                            <AlertDialogHeader>
                                              <AlertDialogTitle className="text-foreground">Delete Benchmark</AlertDialogTitle>
                                              <AlertDialogDescription className="text-muted-foreground/70">
                                                Are you sure you want to delete "{benchmark.name}"? This action cannot be undone.
                                              </AlertDialogDescription>
                                            </AlertDialogHeader>
                                            <AlertDialogFooter>
                                              <AlertDialogCancel>Cancel</AlertDialogCancel>
                                              <AlertDialogAction
                                                onClick={() => deleteBenchmarkMutation.mutate(String(benchmark.id))}
                                                className="bg-red-600 hover:bg-red-700 text-white"
                                              >
                                                Delete
                                              </AlertDialogAction>
                                            </AlertDialogFooter>
                                          </AlertDialogContent>
                                        </AlertDialog>
                                      </div>
                                    </div>

                                    {/* 2-column metrics grid */}
                                    <div className="grid gap-4 md:grid-cols-2 mb-4">
                                      <div className="p-3 bg-muted rounded-lg">
                                        <div className="text-sm font-medium text-muted-foreground/70 mb-1">Current Value</div>
                                        <div className="text-lg font-bold text-foreground">
                                          {showCurrentValue ? formatBenchmarkValue(getBenchmarkDisplayCurrentValue(benchmark), benchmark.unit) : "—"}
                                        </div>
                                      </div>
                                      <div className="p-3 bg-muted rounded-lg">
                                        <div className="text-sm font-medium text-muted-foreground/70 mb-1">Benchmark Value</div>
                                        <div className="text-lg font-bold text-foreground">
                                          {formatBenchmarkValue(benchmark.benchmarkValue, benchmark.unit)}
                                        </div>
                                      </div>
                                    </div>

                                    {/* Progress + Performance */}
                                    {(() => {
                                      if (consumerState.code === "loading" || consumerState.code === "updating") return <div className="h-20" aria-hidden="true" />;
                                      if (isBlocked) {
                                        return (
                                          <div className="rounded-lg border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-900/20 p-3">
                                            <div className="text-sm text-muted-foreground/70 mt-1">
                                              Missing: <span className="font-medium">{deps.missing.join(" + ")}</span>. This Benchmark is paused until inputs are restored.
                                            </div>
                                          </div>
                                        );
                                      }
                                      if (isInsufficient) {
                                        return (
                                          <div className="rounded-lg border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-900/20 p-3">
                                            <div className="text-sm text-muted-foreground/70 mt-1">
                                              {sufficiency.reason || "This Benchmark needs more data before it can be scored."}
                                            </div>
                                          </div>
                                        );
                                      }
                                      if (!consumerState.eligible) {
                                        return (
                                          <div className="rounded-lg border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-900/20 p-3">
                                            <div className="text-sm text-muted-foreground/70 mt-1">
                                              {consumerState.detail} This Benchmark is not treated as a current breach or included in performance scoring.
                                            </div>
                                          </div>
                                        );
                                      }
                                      const bench = parseFloat(stripNumberFormatting(String((benchmark as any)?.benchmarkValue || "0")));
                                      if (!Number.isFinite(bench) || bench <= 0) return null;
                                      const p = computeBenchmarkProgress(benchmark);
                                      const statusLabel =
                                        p.status === "on_track" ? "On Track" : p.status === "needs_attention" ? "Needs Attention" : "Behind";
                                      const statusColor =
                                        p.status === "on_track"
                                          ? "text-green-600 dark:text-green-400"
                                          : p.status === "needs_attention"
                                            ? "text-yellow-600 dark:text-yellow-400"
                                            : "text-red-600 dark:text-red-400";

                                      const delta = Number.isFinite(p.deltaPct) ? p.deltaPct : 0;
                                      const deltaLabel = `${delta >= 0 ? "+" : ""}${delta.toFixed(1)}%`;

                                      return (
                                        <>
                                          <div className="space-y-2 pt-1">
                                            <div className="flex items-center justify-between">
                                              <span className="text-xs text-muted-foreground/70">Progress</span>
                                              <span className="text-xs text-muted-foreground/70">{p.labelPct}%</span>
                                            </div>
                                            <div className="w-full bg-muted rounded-full h-2">
                                              <div className={`h-2 rounded-full ${p.color}`} style={{ width: `${p.pct}%` }} />
                                            </div>
                                          </div>

                                          <div className="flex justify-between items-center mt-3">
                                            <span className="text-sm text-muted-foreground/70">Performance</span>
                                            <div className="flex items-center space-x-2">
                                              <span className={`font-medium ${statusColor}`}>{deltaLabel}</span>
                                              {delta >= 0 ? (
                                                <TrendingUp className="w-4 h-4 text-green-600 dark:text-green-400" />
                                              ) : (
                                                <TrendingDown className="w-4 h-4 text-red-600 dark:text-red-400" />
                                              )}
                                              <span className={`text-xs font-medium ${statusColor}`}>{statusLabel}</span>
                                            </div>
                                          </div>
                                        </>
                                      );
                                    })()}
                                  </CardContent>
                                </Card>
                                );
                              })}
                            </div>
                          ) : (
                            <Card>
                              <CardContent className="p-8 text-center">
                                <TrendingUp className="w-12 h-12 text-muted-foreground/70 mx-auto mb-4" />
                                <h3 className="text-lg font-medium text-foreground mb-2">No Benchmarks Yet</h3>
                                <p className="text-muted-foreground/70 mb-4">
                                  Create your first benchmark to start tracking performance against your targets
                                </p>
                              </CardContent>
                            </Card>
                          )}
                        </div>
                      )}
                        </CardContent>
                      </Card>
                    </div>
                  </div>
                </TabsContent>

                <TabsContent value="reports" className="fade-in">
                  <div className="space-y-6">
                    <div className="flex items-center justify-between">
                      <div>
                        <h2 className="text-lg font-semibold text-foreground">Reports</h2>
                        <p className="text-sm text-muted-foreground/70 mt-1">
                          Create and download exec-ready GA4 reports (PDF) from this campaign’s live data.
                        </p>
                      </div>
                      <Button
                        className="gap-2"
                        onClick={() => {
                          setEditingGA4ReportId(null);
                          setGa4ReportEditInitialSignature(null);
                          setGa4ReportModalStep("standard");
                          setGa4ReportForm({
                            name: "",
                            description: "",
                            reportType: "",
                            configuration: {
                              sections: { overview: false, kpis: false, benchmarks: false, ads: false, insights: false },
                            },
                            scheduleEnabled: false,
                            scheduleFrequency: "daily",
                            scheduleDayOfWeek: "monday",
                            scheduleDayOfMonth: "first",
                            quarterTiming: "end",
                            scheduleTime: "9:00 AM",
                            emailRecipients: "",
                            status: "active",
                          });
                          setGa4ReportFormErrors({});
                          setShowGA4ReportModal(true);
                        }}
                      >
                        <Plus className="w-4 h-4" />
                        Create Report
                      </Button>
                    </div>

                    {ga4ReportsLoading ? (
                      <div className="animate-pulse space-y-4">
                        <div className="h-24 bg-muted rounded" />
                        <div className="h-24 bg-muted rounded" />
                      </div>
                    ) : ga4ReportsError ? (
                      <Card className="border-border">
                        <CardContent className="p-10 text-center">
                          <FileText className="w-10 h-10 text-muted-foreground/70 mx-auto mb-3" />
                          <div className="text-foreground font-medium">Reports unavailable</div>
                          <div className="text-sm text-muted-foreground/70 mt-1">
                            We couldn't load saved reports. Refresh the page and try again.
                          </div>
                        </CardContent>
                      </Card>
                    ) : Array.isArray(ga4Reports) && ga4Reports.length > 0 ? (
                      <div className="grid grid-cols-1 gap-4">
                        {ga4Reports.map((r: any) => (
                          <Card key={r.id} className="border-border">
                            <CardContent className="p-6">
                              <div className="flex items-start justify-between">
                                <div className="flex-1">
                                  <h3 className="font-semibold text-foreground mb-1">{r.name}</h3>
                                  {r.description && (
                                    <p className="text-sm text-muted-foreground/70 mb-3">{r.description}</p>
                                  )}
                                  <div className="flex items-center gap-4 text-sm">
                                    <Badge variant="outline">{String(r.reportType || "overview")}</Badge>
                                    {r.scheduleEnabled && r.scheduleFrequency && (
                                      <span className="text-muted-foreground flex items-center gap-1">
                                        <Clock className="w-3 h-3" />
                                        {(() => {
                                          const time = r.scheduleTime ? from24HourTo12Hour(r.scheduleTime) : '';
                                          const tz = String(r.scheduleTimeZone || '').trim();
                                          const timeLabel = time ? ` at ${time}${tz ? ` ${tz}` : ''}` : '';
                                          return `${r.scheduleFrequency}${timeLabel}`;
                                        })()}
                                      </span>
                                    )}
                                    {r.lastSentAt && (
                                      <span className="text-muted-foreground">
                                        Last sent {new Date(r.lastSentAt).toLocaleDateString()}
                                      </span>
                                    )}
                                    <span className="text-muted-foreground/70">
                                      Created {new Date(r.createdAt).toLocaleDateString()}
                                    </span>
                                  </div>
                                </div>
                                <div className="flex items-center gap-2">
                                  <Button
                                    variant="outline"
                                    size="sm"
                                    disabled={ga4PublicationDisplayPending || ga4PublicationDisplayFailed || isGA4OverviewReportDetailBlocked(String(r.reportType || "overview"), r.configuration)}
                                    aria-busy={ga4PublicationDisplayPending}
                                    title={ga4PublicationDisplayPending || ga4PublicationDisplayFailed || isGA4OverviewReportDetailBlocked(String(r.reportType || "overview"), r.configuration) ? "Download becomes available automatically after the data checks succeed." : undefined}
                                    onClick={async () => {
                                      let cfg: any = { sections: { overview: true } };
                                      try {
                                        const parsed = r.configuration ? JSON.parse(String(r.configuration)) : {};
                                        if (parsed?.sections) cfg = String(r.reportType || "overview") === "custom" ? normalizeCustomReportConfig(parsed) : parsed;
                                      } catch {
                                        // keep default
                                      }
                                      try {
                                        await downloadGA4Report({
                                          reportType: String(r.reportType || "overview"),
                                          configuration: {
                                            ...cfg,
                                            ...((String(r.reportType || "overview") === "ads" || (String(r.reportType || "overview") === "custom" && cfg?.sections?.ads === true)) ? {
                                              adComparisonMetric: ["sessions", "users", "conversions", "revenue", "conversionRate"].includes(String(cfg?.adComparisonMetric || ""))
                                                ? String(cfg.adComparisonMetric)
                                                : "sessions",
                                            } : {}),
                                          },
                                          reportName: String(r.name || "GA4 Report"),
                                        });
                                      } catch (error: any) {
                                        toast({
                                          title: "Failed to generate report",
                                          description: error?.message || "An unexpected error occurred",
                                          variant: "destructive",
                                        });
                                      }
                                    }}
                                  >
                                    <Download className="w-4 h-4 mr-2" />
                                    Download
                                  </Button>
                                  <Button
                                    variant="ghost"
                                    size="sm"
                                    onClick={() => {
                                      setEditingGA4ReportId(String(r.id));
                                      setGa4ReportModalStep(String(r.reportType || "overview") === "custom" ? "custom" : "standard");
                                      let cfg: any = { sections: { overview: true } };
                                      try {
                                        const parsed = r.configuration ? JSON.parse(String(r.configuration)) : {};
                                        if (parsed?.sections) cfg = String(r.reportType || "overview") === "custom" ? normalizeCustomReportConfig(parsed) : parsed;
                                      } catch {
                                        // keep default
                                      }
                                      const emailRecipientsString = r.scheduleRecipients && Array.isArray(r.scheduleRecipients)
                                        ? r.scheduleRecipients.join(', ')
                                        : '';
                                      const nextReportForm = {
                                        name: String(r.name || ""),
                                        description: String(r.description || ""),
                                        reportType: String(r.reportType || "overview"),
                                        configuration: cfg?.sections ? cfg : { sections: { overview: true } },
                                        scheduleEnabled: !!r.scheduleEnabled,
                                        scheduleFrequency: r.scheduleFrequency || "daily",
                                        scheduleDayOfWeek: cfg?.scheduleDayOfWeek || dayOfWeekIntToKey(r.scheduleDayOfWeek) || "monday",
                                        scheduleDayOfMonth: cfg?.scheduleDayOfMonth || (r.scheduleDayOfMonth === 0 ? "last" : String(r.scheduleDayOfMonth || "first")),
                                        quarterTiming: cfg?.quarterTiming || r.quarterTiming || "end",
                                        scheduleTime: cfg?.scheduleTime || from24HourTo12Hour(r.scheduleTime) || "9:00 AM",
                                        emailRecipients: emailRecipientsString,
                                        status: r.status || "active",
                                      };
                                      setGa4ReportForm(nextReportForm);
                                      setGa4ReportEditInitialSignature(getGA4ReportFormSignature(nextReportForm));
                                      setGa4ReportFormErrors({});
                                      setShowGA4ReportModal(true);
                                    }}
                                  >
                                    <Pencil className="w-4 h-4" />
                                  </Button>
                                  <AlertDialog>
                                    <AlertDialogTrigger asChild>
                                      <Button
                                        variant="ghost"
                                        size="sm"
                                        className="text-red-600 hover:text-red-700 hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-950/30"
                                      >
                                        <Trash2 className="w-4 h-4" />
                                      </Button>
                                    </AlertDialogTrigger>
                                    <AlertDialogContent data-ga4-report-dialog>
                                      <AlertDialogHeader>
                                        <AlertDialogTitle>Delete Report</AlertDialogTitle>
                                        <AlertDialogDescription>
                                          Are you sure you want to delete "{r.name}"? This action cannot be undone.
                                        </AlertDialogDescription>
                                      </AlertDialogHeader>
                                      <AlertDialogFooter>
                                        <AlertDialogCancel>Cancel</AlertDialogCancel>
                                        <AlertDialogAction
                                          onClick={() => deleteGA4ReportMutation.mutate(String(r.id))}
                                          className="bg-red-600 hover:bg-red-700 text-white"
                                        >
                                          Delete
                                        </AlertDialogAction>
                                      </AlertDialogFooter>
                                    </AlertDialogContent>
                                  </AlertDialog>
                                </div>
                              </div>
                            </CardContent>
                          </Card>
                        ))}
                      </div>
                    ) : (
                      <Card className="border-border">
                        <CardContent className="p-10 text-center">
                          <FileText className="w-10 h-10 text-muted-foreground/70 mx-auto mb-3" />
                          <div className="text-foreground font-medium">No reports created yet</div>
                          <div className="text-sm text-muted-foreground/70 mt-1">
                            Create your first GA4 report to download a PDF snapshot.
                          </div>
                        </CardContent>
                      </Card>
                    )}
                  </div>
                </TabsContent>

                <TabsContent value="campaigns" className="fade-in">
                  <GA4AdComparison
                    campaignBreakdownAgg={adComparisonBreakdownAgg}
                    nativeRevenue={adComparisonNativeRevenue}
                    nativeCampaignRevenueRows={adComparisonNativeCampaignRevenueRows}
                    chartCampaignRows={adComparisonChartRows}
                    unitsSoldRankings={selectGA4UnitsSoldCards(ga4Breakdown, { campaignId: campaignId || "", propertyId: selectedGA4PropertyId,
                      startDate: String(ga4Breakdown?.startDate || ""), endDate: String(ga4Breakdown?.endDate || ""), campaignNames: adComparisonChartRows.map(row => row.name) })}
                    chartRevenue={adComparisonChartRevenue}
                              chartUsers={overviewSummaryTotals.users}
                    chartSessions={overviewSummaryTotals.sessions}
                    chartConversionRate={overviewSummaryTotals.conversionRate}
                    breakdownLoading={adComparisonBreakdownLoading || adComparisonBreakdownPlaceholder}
                    breakdownUnavailable={adComparisonBreakdownUnavailable}
                    breakdownStale={Boolean(adComparisonBreakdownError && adComparisonBreakdown !== undefined)}
                    chartBreakdownLoading={Boolean((breakdownLoading || revenueSourcesLoading || revenueBreakdownLoading) && (ga4Breakdown === undefined || revenueSourcesResp === undefined || revenueBreakdownResp === undefined))}
                    chartBreakdownUnavailable={Boolean(campaignBreakdownUnavailable)}
                    chartBreakdownStale={Boolean((breakdownError && ga4Breakdown !== undefined) || (revenueSourcesError && revenueSourcesResp !== undefined) || (revenueBreakdownError && revenueBreakdownResp !== undefined))}
                    comparisonStartDate={String(ga4Breakdown?.startDate || "")}
                    comparisonEndDate={String(ga4Breakdown?.endDate || "")}
                    revenueState={adComparisonRevenueState}
                    selectedMetric={adComparisonMetric}
                    onMetricChange={setAdComparisonMetric}
                    formatNumber={formatNumber}
                    formatMoney={formatMoney}
                    revenueDisplaySources={revenueDisplaySources}
                  />
                </TabsContent>

                <TabsContent value="insights" className="fade-in">
                  <div className="space-y-6">
                    <div>
                      <h3 className="text-lg font-semibold text-foreground">Insights</h3>
                      <p className="text-sm text-muted-foreground/70 mt-1">
                        Recommended checks from financial integrity rules, KPI + Benchmark performance, plus anomaly detection from daily deltas.
                      </p>
                    </div>

                    {(!!ga4InsightsDailyError || breakdownError || !!ga4Error || financialDailySnapshotError) && (
                      <div role="status" data-testid="insights-read-status" className="rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-100 space-y-1">
                        {!!ga4InsightsDailyError && <p>{ga4InsightsDailyResp === undefined
                          ? "Trend history could not load. History-based checks are unavailable."
                          : "Trend history could not update. Trends, Data Summary and history-based findings show previously loaded data."}</p>}
                        {breakdownError && <p>Channel data could not load. Channel findings are unavailable and excluded from the finding counts.</p>}
                        {!!ga4Error && <p>Daily summary data could not load. Dependent financial checks may be unavailable.</p>}
                        {financialDailySnapshotError && <p>{financialDailySnapshotResp === undefined
                          ? "Financial data could not load. Financial findings are unavailable and excluded from the finding counts."
                          : "Financial data could not update. Previously loaded financial figures remain subject to their saved-data checks."}</p>}
                        <p>Available checks remain visible. Failed saved-data reads retry automatically; returning to this tab also checks again.</p>
                      </div>
                    )}

                    {(() => {
                      const executiveSpendAvailable = ["ready", "stale"].includes(snapshotSpendKpiInputState);
                      const executiveRevenueAvailable = ["ready", "stale"].includes(snapshotRevenueKpiInputState);
                      const savedSpendSources = Array.isArray(overviewFinancialSnapshot?.metrics?.revenuePublication?.display?.spendSources)
                        ? spendSnapshotDisplay : [];
                      const savedRevenueSources: string[] = overviewFinancialInputs?.revenue?.sources || [];
                      const savedRevenueSourceIds = savedRevenueSources.filter((source) => source.startsWith("revenue-source:"))
                        .map((source) => source.slice("revenue-source:".length));
                      const executive = resolveGA4InsightsExecutiveFinancials({
                        overviewSpend: overviewFinancialSpend,
                        overviewSpendAvailable: executiveSpendAvailable,
                        overviewHasSpendSources: overviewFinancialSpendAvailable,
                        // Use only the reconciled contributors saved with this financial publication.
                        spendBreakdown: { totalSpend: overviewFinancialSpend, sources: savedSpendSources },
                        spendDisplaySources: savedSpendSources,
                        spendDetailsError: executiveSpendAvailable,
                        revenueToDate: savedRevenueSourceIds.length > 0 ? { sourceIds: savedRevenueSourceIds } : undefined,
                        revenueDisplaySources,
                        hasNativeRevenueMetric: savedRevenueSources.includes("ga4"),
                      });
                      const spendSourceLabels = executiveSpendAvailable ? executive.spendSourceLabels : [];
                      const revenueSourceLabels = executiveRevenueAvailable ? executive.revenueSourceLabels : [];
                      return <Card className="border-border" data-testid="insights-executive-financials">
                      <CardHeader>
                        <CardTitle className="text-lg">Executive Financials</CardTitle>
                      </CardHeader>
                      <CardContent>
                        {(snapshotSpendKpiInputState === "stale" || snapshotRevenueKpiInputState === "stale") && (
                          <div className="mb-4 flex items-start gap-2 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
                            <AlertTriangle className="mt-0.5 h-4 w-4 flex-shrink-0" />
                            <span>Showing financial figures from the last saved update; a newer update has not been verified.</span>
                          </div>
                        )}
                        <div className="grid gap-4 md:grid-cols-5">
                          <Card data-testid="insights-financial-spend">
                            <CardContent className="p-5">
                              <div className="text-sm font-medium text-muted-foreground/70">Spend</div>
                              <div className="text-2xl font-bold text-foreground">
                                {renderFinancialValue(snapshotSpendKpiInputState === "loading", executiveSpendAvailable, formatMoney(overviewFinancialSpend))}
                              </div>
                            </CardContent>
                          </Card>
                          <Card data-testid="insights-financial-revenue">
                            <CardContent className="p-5">
                              <div className="text-sm font-medium text-muted-foreground/70">Revenue</div>
                              <div className="text-2xl font-bold text-foreground">
                                {renderFinancialValue(snapshotRevenueKpiInputState === "loading", executiveRevenueAvailable, formatMoney(overviewFinancialRevenue), ga4RevenueWindowState.awaitingFirstCompletedDay ? ga4RevenueWindowState.unavailableLabel : "Unavailable")}
                              </div>
                            </CardContent>
                          </Card>
                          <Card data-testid="insights-financial-profit">
                            <CardContent className="p-5">
                              <div className="text-sm font-medium text-muted-foreground/70">Profit</div>
                              <div className={`text-2xl font-bold ${!(executiveRevenueAvailable && executiveSpendAvailable) ? 'text-foreground' : (overviewFinancialRevenue - overviewFinancialSpend) >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-red-600 dark:text-red-400'}`}>
                                {renderFinancialValue(
                                  snapshotRevenueKpiInputState === "loading" || snapshotSpendKpiInputState === "loading",
                                  executiveRevenueAvailable && executiveSpendAvailable,
                                  formatMoney(overviewFinancialRevenue - overviewFinancialSpend),
                                )}
                              </div>
                            </CardContent>
                          </Card>
                          <Card data-testid="insights-financial-roas">
                            <CardContent className="p-5">
                              <div className="text-sm font-medium text-muted-foreground/70">ROAS</div>
                              <div className="text-2xl font-bold text-foreground">
                                {renderFinancialValue(
                                  snapshotRevenueKpiInputState === "loading" || snapshotSpendKpiInputState === "loading",
                                  executiveRevenueAvailable && executiveSpendAvailable && overviewFinancialSpend > 0,
                                  `${formatRoasRatio(overviewFinancialROAS)}x`,
                                  executiveRevenueAvailable && executiveSpendAvailable && overviewFinancialSpend <= 0 ? "—" : "Unavailable",
                                )}
                              </div>
                            </CardContent>
                          </Card>
                          <Card data-testid="insights-financial-roi">
                            <CardContent className="p-5">
                              <div className="text-sm font-medium text-muted-foreground/70">ROI</div>
                              <div className="text-2xl font-bold text-foreground">
                                {renderFinancialValue(
                                  snapshotRevenueKpiInputState === "loading" || snapshotSpendKpiInputState === "loading",
                                  executiveRevenueAvailable && executiveSpendAvailable && overviewFinancialSpend > 0,
                                  formatPercentage(overviewFinancialROI),
                                  executiveRevenueAvailable && executiveSpendAvailable && overviewFinancialSpend <= 0 ? "—" : "Unavailable",
                                )}
                              </div>
                            </CardContent>
                          </Card>
                        </div>

                        {/* Sources used (provenance) */}
                        <div className="mt-4 pt-3 border-t border-border text-xs text-muted-foreground/70" data-testid="insights-financial-sources">
                          <div className="font-medium text-foreground/80/60 mb-1">Sources used</div>
                          <div className="grid gap-1">
                            <div>
                              <span className="font-medium">Spend</span>: {spendSourceLabels.length > 0 ? spendSourceLabels.join(", ") : "Unavailable"}
                            </div>
                            <div>
                              <span className="font-medium">Revenue</span>:{" "}
                              {revenueSourceLabels.length > 0 ? revenueSourceLabels.join(", ") : ga4NoCompletedWindow ? "GA4 native revenue — no completed day yet" : "Unavailable"}
                            </div>
                          </div>
                        </div>
                      </CardContent>
                    </Card>;
                    })()}

                    {/* Trends card — replaces Performance Rollups with chart + metric selector */}
                    <Card className="border-border" data-testid="insights-trends">
                      <CardHeader>
                        <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3">
                          <div>
                            <CardTitle className="text-lg">Trends</CardTitle>

                          </div>
                          <div className="flex flex-col sm:flex-row gap-2 sm:items-center">
                            <div className="flex items-center gap-1">
                              {(["daily", "7d", "30d", "monthly"] as const).map((mode) => (
                                <Button
                                  key={mode}
                                  variant={insightsTrendMode === mode ? "default" : "outline"}
                                  className={`border transition-[color,background-color,border-color,box-shadow] motion-reduce:transition-none ${insightsTrendMode === mode ? "border-primary" : ""}`}
                                  aria-pressed={insightsTrendMode === mode}
                                  size="sm"
                                  onClick={() => {
                                    setInsightsDailyShowMore(false);
                                    setInsightsTrendMode(mode);
                                  }}
                                >
                                  {mode === "daily" ? "Daily" : mode === "monthly" ? "Monthly" : mode}
                                </Button>
                              ))}
                            </div>
                            <div className="min-w-[200px]">
                              <select
                                aria-label="Trend metric"
                                className="h-9 w-full rounded-xl border border-input bg-background px-3 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-2"
                                data-testid="insights-trend-metric"
                                value={insightsTrendMetric}
                                onChange={(event) => setInsightsTrendMetric(event.target.value)}
                              >
                                <option value="sessions">Sessions</option>
                                <option value="users">Users</option>
                                <option value="conversions">Conversions</option>
                                <option value="revenue">Revenue</option>
                                <option value="pageviews">Page Views</option>
                                <option value="engagementRate">Engagement Rate</option>
                              </select>
                            </div>
                          </div>
                        </div>
                      </CardHeader>
                      <CardContent className="space-y-4">
                        <div className="flex flex-wrap gap-x-2 gap-y-1 text-sm text-muted-foreground/80">
                          <span className="whitespace-nowrap">Latest imported day <span className="font-medium text-foreground">{trendsLatestImportedDateLabel}</span></span>
                        </div>
                        {ga4InsightsDailyError && ga4InsightsDailyResp === undefined && (
                          <div className="rounded-md border border-red-200 bg-red-50 px-3 py-3 text-sm text-red-900">
                            GA4 daily history is unavailable. Trend values and trend-based recommendations are withheld.
                          </div>
                        )}
                        {timeSeriesLoading && ga4InsightsDailyResp === undefined && (
                          <div className="h-64 rounded-md bg-muted animate-pulse" aria-label="Loading GA4 Insights daily history" />
                        )}
                        <div className="flex flex-wrap items-center gap-2" data-testid="insights-trends-navigation">
                          <Button variant="outline" size="sm" disabled={!trendsRange.previousDate} onClick={() => setInsightsTrendDate(trendsRange.previousDate)}>Previous month</Button>
                          <Button variant="outline" size="sm" disabled={!trendsRange.nextDate} onClick={() => setInsightsTrendDate(trendsRange.nextDate === trendsDataThroughDate ? "" : trendsRange.nextDate)}>Next month</Button>
                          <p className="w-full text-xs text-muted-foreground">{insightsTrendMode === "monthly" ? "Up to 12 calendar months" : "Selected month"}: {trendsRange.startDate} → {trendsRange.endDate}</p>
                          <p className="w-full min-h-5 text-xs text-muted-foreground" data-testid="insights-trend-mode-description">
                            {insightsTrendMode === "daily" ? "Daily day-by-day values" : insightsTrendMode === "monthly" ? "Monthly compares calendar months" : `${insightsTrendMode} rolling totals`}
                          </p>
                        </div>
                        {/* Trends line chart */}
                        {(!ga4InsightsDailyError || ga4InsightsDailyResp !== undefined) && (!timeSeriesLoading || ga4InsightsDailyResp !== undefined) && (() => {
                          const dailyRows = (insightsTrendMode === "monthly" ? trendsMonthlyRows : trendsDailyRows).filter((r: any) => /^\d{4}-\d{2}-\d{2}$/.test(String(r?.date || "")));
                          const sorted = [...dailyRows].sort((a: any, b: any) => String(a.date).localeCompare(String(b.date)));
                          const complete7DayRows = insightsTrendMode === "7d"
                            ? sorted.filter((row: any) => buildGA4InsightsCalendarRollup(sorted, String(row.date || ""), 7).complete)
                            : [];
                          const complete30DayRows = insightsTrendMode === "30d"
                            ? sorted.filter((row: any) => buildGA4InsightsCalendarRollup(sorted, String(row.date || ""), 30).complete)
                            : [];
                          const availableMonths = new Set(
                            dailyRows
                              .map((r: any) => String(r?.date || "").slice(0, 7))
                              .filter((ym: string) => /^\d{4}-\d{2}$/.test(ym))
                          ).size;
                          const minRequiredDays = insightsTrendMode === "daily" ? 1 : 0;
                          const rollingWindow = insightsTrendMode === "7d"
                            ? { days: 7, current: trendsRollups.last7, prior: trendsRollups.prior7 }
                            : insightsTrendMode === "30d" ? { days: 30, current: trendsRollups.last30, prior: trendsRollups.prior30 } : null;
                          const renderUnavailableComparison = () => {
                            if (!rollingWindow) return null;
                            const recordedDates = new Set(sorted.map(row => String(row.date)));
                            return <div className="space-y-2 text-sm text-muted-foreground" data-testid="insights-trends-comparison-unavailable">
                              <p className="font-medium text-foreground">Cannot calculate the {rollingWindow.days}-day change.</p>
                              <p>Comparison end date: {formatReportingDateLabel(trendsRange.endDate)}.</p>
                              <p>Imported history starts: {formatReportingDateLabel(trendsImportStartDate)}. Data cutoff: {formatReportingDateLabel(trendsDataThroughDate)}.</p>
                              <ul className="list-disc pl-5 space-y-1">
                                {[{ label: "Selected", window: rollingWindow.current }, { label: "Previous", window: rollingWindow.prior }].map(({ label, window }) => {
                                  const missing: string[][] = [];
                                  for (let date = window.startDate || ""; date && date <= (window.endDate || ""); date = addGA4InsightsDateDays(date, 1) || "") {
                                    if (recordedDates.has(date)) continue;
                                    const last = missing[missing.length - 1];
                                    if (last && addGA4InsightsDateDays(last[1], 1) === date) last[1] = date;
                                    else missing.push([date, date]);
                                  }
                                  const missingLabel = missing.map(([start, end]) => start === end ? formatReportingDateLabel(start) : `${formatReportingDateLabel(start)} – ${formatReportingDateLabel(end)}`).join("; ");
                                  return <li key={label}><span className="font-medium">{label} {rollingWindow.days} days: {formatReportingDateLabel(window.startDate)} – {formatReportingDateLabel(window.endDate)}.</span>{" "}
                                    {missing.length ? `Missing dates in this app: ${missingLabel}.` : insightsTrendMetric === "users" && periodUsers(window) === null ? "The GA4 Users total for this exact period is unavailable." : "Complete daily data."}
                                  </li>;
                                })}
                              </ul>
                              {rollingWindow.prior.startDate && rollingWindow.prior.startDate < trendsImportStartDate && <p>Dates before {formatReportingDateLabel(trendsImportStartDate)} fall outside this campaign's imported history.</p>}
                              <p>Both periods need complete data before a percentage change can be shown. Recorded zero days count as available data.</p>
                            </div>;
                          };
                          const hasRequiredHistory = insightsTrendMode === "monthly"
                            ? availableMonths >= 1
                            : insightsTrendMode === "daily"
                              ? dailyRows.length >= minRequiredDays
                              : insightsTrendMode === "7d"
                                ? complete7DayRows.length > 0
                                : complete30DayRows.length > 0;
                          if (!hasRequiredHistory) {
                            const intradayHistoryNote = insightsTrendMode === "monthly" ? "" : ga4ProvisionalNotice(ga4DailyResp?.reportingMode) ? " Today's available GA4 data is provisional." : ` Today's intraday GA4 data is excluded until it becomes a completed ${trendsReportingTimeZoneLabel} GA4 day.`;
                            if (rollingWindow) return renderUnavailableComparison();
                            const requiredHistory = insightsTrendMode === "monthly" ? "1 calendar month" : `${minRequiredDays} imported daily rows`;
                            const availableHistory = insightsTrendMode === "monthly" ? `${availableMonths} calendar month${availableMonths === 1 ? "" : "s"}` : `${dailyRows.length} imported row${dailyRows.length === 1 ? "" : "s"}`;
                            return (
                              <div className="text-sm text-muted-foreground/70 py-4">
                                Need at least {requiredHistory} of GA4 daily history for {insightsTrendMode === "daily" ? "daily trend comparisons" : insightsTrendMode === "7d" ? "7-day rolling trends" : insightsTrendMode === "30d" ? "30-day rolling trends" : "monthly trends"}. Available: {availableHistory}.{intradayHistoryNote}
                              </div>
                            );
                          }

                          const metric = insightsTrendMetric;
                          const isRate = metric === "engagementRate";
                          const isMoney = metric === "revenue";
                          const allMonthlySeries = buildGA4InsightsMonthlySeries(sorted, trendsRange.endDate, metric).map(row => ({ ...row, value: metric === "users" ? monthlyUsers(row.month) : row.value }));
                          const monthlySeries = allMonthlySeries.filter(row => row.month >= trendsRange.startDate.slice(0, 7) && row.month <= trendsRange.endDate.slice(0, 7));

                          // Build chart data depending on mode
                          let chartData: { date: string; value: number | null; idx: number; partial?: boolean }[] = [];
                          let rollingChartStartDate = "";
                          let rollingChartEndDate = "";
                          if (insightsTrendMode === "daily") {
                            // Show the selected month; missing stored dates remain gaps.
                            const dailyRowsByDate = new Map(sorted.map((row: any) => [String(row.date || ""), row]));
                            const finalDate = trendsRange.endDate;
                            const initialDate = trendsRange.startDate;
                            let cursor = initialDate;
                            while (cursor && cursor <= finalDate) {
                              const row: any = dailyRowsByDate.get(cursor);
                              chartData.push({
                                date: cursor.slice(5),
                                value: row ? (isRate ? Number(row[metric] || 0) * 100 : Number(row[metric] || 0)) : null,
                                idx: chartData.length,
                              });
                              cursor = addGA4InsightsDateDays(cursor, 1) || "";
                            }
                          } else if (insightsTrendMode === "monthly") {
                            chartData = monthlySeries.map((row, i) => {
                              const [y, m] = row.month.split("-");
                              const monthLabel = new Date(Number(y), Number(m) - 1).toLocaleString("en-US", { month: "short" }) + " '" + y.slice(2);
                              return { date: monthLabel, value: row.value === null ? null : isRate ? row.value : Number(row.value.toFixed(2)), idx: i, partial: row.partial };
                            });
                          } else {
                            const windowDays = insightsTrendMode === "7d" ? 7 : 30;
                            const completeRows = (insightsTrendMode === "7d" ? complete7DayRows : complete30DayRows).filter(row => trendsVisibleDate(row.date));
                            // Additive metrics sum days; Users uses GA4's distinct window total.
                            // engagementRate is already a weighted average of engaged sessions over sessions.
                            let cursor = String(completeRows[0]?.date || "");
                            const finalDate = String(completeRows[completeRows.length - 1]?.date || "");
                            while (cursor && cursor <= finalDate) {
                              const rollup = buildGA4InsightsCalendarRollup(sorted, cursor, windowDays);
                              let val: number | null = 0;
                              if (metric === "users") {
                                val = periodUsers(rollup);
                              } else if (isRate) {
                                val = rollup.engagementRate;
                              } else {
                                val = Number((rollup as any)[metric] || 0);
                              }
                              if (rollup.complete) {
                                if (!rollingChartStartDate) rollingChartStartDate = String(rollup.startDate || "");
                                rollingChartEndDate = String(rollup.endDate || "");
                              }
                              chartData.push({ date: cursor.slice(5), value: rollup.complete && val !== null ? isRate ? val : Number(val.toFixed(2)) : null, idx: chartData.length });
                              cursor = addGA4InsightsDateDays(cursor, 1) || "";
                            }
                          }

                          const fmtValue = (v: any) => {
                            if (v === null) return "Unavailable";
                            const n = Number(v || 0);
                            if (isMoney) return formatMoney(n);
                            if (isRate) return formatPct(n);
                            return formatNumber(n);
                          };

                          const trendMetricLabels: Record<string, string> = {
                            sessions: "Sessions", users: "Users", conversions: "Conversions",
                            revenue: "Revenue", pageviews: "Page Views", engagementRate: "Engagement Rate",
                          };

                          const deltaColor = (n: number) => n >= 0 ? "text-emerald-700 dark:text-emerald-300" : "text-red-700 dark:text-red-300";
                          const fmtDelta = (n: number) => `${n >= 0 ? "+" : ""}${n.toFixed(1)}%`;
                          const deltaPct = calculateGA4InsightsDeltaPct;
                          const chartWindowDays = insightsTrendMode === "7d" ? 7 : insightsTrendMode === "30d" ? 30 : null;
                          const firstCompleteDate = String((insightsTrendMode === "7d" ? complete7DayRows : complete30DayRows)[0]?.date || "");

                          return (
                            <>
                              <div className="h-64" data-testid="insights-trends-chart" data-chart-series={JSON.stringify(chartData)}>
                                {!chartData.some(point => point.value !== null) ? (
                                  <div className="flex h-full flex-col items-center justify-center gap-2 px-6 text-center text-sm text-muted-foreground" role="status" data-testid="insights-trends-empty">
                                    {chartWindowDays && chartData.length === 0 ? <>
                                      <p className="font-medium text-foreground">Not enough data for a {chartWindowDays}-day chart in this month.</p>
                                      <p>Each point needs {chartWindowDays} consecutive days of data.</p>
                                      {firstCompleteDate > trendsRange.endDate && <p>The first complete {chartWindowDays}-day period ends on {new Date(firstCompleteDate + "T00:00:00Z").toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" })}.</p>}
                                    </> : <p>{metric === "users" ? insightsTrendMode === "7d" ? "GA4 seven-day Users totals are unavailable for this month." : "GA4 Users totals for the selected periods are unavailable." : "No recorded values are available for this chart in the selected period."}</p>}
                                  </div>
                                ) : (
                                <ResponsiveContainer width="100%" height="100%">
                                  {insightsTrendMode === "monthly" ? (
                                    <BarChart data={chartData} margin={{ left: 5, right: 10, top: 5, bottom: 5 }}>
                                      <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" />
                                      <XAxis dataKey="date" stroke="#64748b" fontSize={11} tickMargin={6} />
                                      <YAxis stroke="#64748b" fontSize={11} tickFormatter={(v) => fmtValue(v)} width={45} />
                                      <Tooltip
                                        formatter={(value: any) => [fmtValue(value), `${trendMetricLabels[metric] || metric} (${isRate ? "weighted avg" : "monthly total"})`]}
                                        labelFormatter={(label: any) => String(label)}
                                      />
                                      <Bar dataKey="value" name={trendMetricLabels[metric] || metric} fill="#3b82f6" radius={[4, 4, 0, 0]}
                                        // @ts-ignore — Recharts Cell children for per-bar styling
                                      >
                                        {chartData.map((entry: any, i: number) => (
                                          <Cell key={i} fillOpacity={entry.partial ? 0.5 : 1} />
                                        ))}
                                      </Bar>
                                    </BarChart>
                                  ) : (
                                    <LineChart data={chartData} margin={{ left: 5, right: 10, top: 5, bottom: 5 }}>
                                      <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" />
                                      <XAxis
                                        dataKey="idx"
                                        type="number"
                                        domain={chartData.length === 1 ? [-1, 1] : [0, Math.max(1, chartData.length - 1)]}
                                        ticks={chartData.length === 1 ? [0] : undefined}
                                        tickFormatter={(idx: number) => {
                                          const date = chartData[Math.round(idx)]?.date;
                                          return date ? new Date(`2000-${date}T00:00:00Z`).toLocaleString("en-US", { month: "short", timeZone: "UTC" }) + "-" + date.slice(3) : "";
                                        }}
                                        allowDecimals={false}
                                        stroke="#64748b"
                                        fontSize={11}
                                        tickMargin={6}
                                      />
                                      <YAxis stroke="#64748b" fontSize={11} tickFormatter={(v) => fmtValue(v)} width={45} />
                                      <Tooltip
                                        formatter={(value: any) => [fmtValue(value), trendMetricLabels[metric] || metric]}
                                        labelFormatter={(idx: any) => {
                                          const dateLabel = chartData[Math.round(Number(idx))]?.date || idx;
                                          if (insightsTrendMode === "daily") return `Date: ${dateLabel}`;
                                          const periodLabel = insightsTrendMode === "7d" ? "7-day" : "30-day";
                                          return `${periodLabel} period ending: ${dateLabel}`;
                                        }}
                                      />
                                      {chartData.some((point) => point.value === null) ? (
                                        <Line type="monotone" dataKey="value" stroke="#3b82f6" strokeWidth={2} dot={{ r: 3 }} connectNulls={false} name={trendMetricLabels[metric] || metric} />
                                      ) : (
                                        <Line type="monotone" dataKey="value" stroke="#3b82f6" strokeWidth={2} dot={insightsTrendMode === "daily" ? { r: 3 } : chartData.length === 1 ? { r: 3 } : false} connectNulls={false} name={trendMetricLabels[metric] || metric} />
                                      )}
                                    </LineChart>
                                  )}
                                </ResponsiveContainer>
                                )}
                              </div>
                              {insightsTrendMode === "daily" && (
                                <div className="mt-2 text-xs text-muted-foreground/70" data-testid="insights-daily-chart-coverage">
                                  Missing stored dates are unavailable; recorded zero values remain 0.
                                </div>
                              )}
                              {insightsTrendMode === "7d" && (
                                <div className="mt-2 text-xs text-muted-foreground/70" data-testid="insights-7d-chart-coverage">
                                  {chartData.length > 0 ? <>7-day chart {rollingChartStartDate} {"\u2192"} {rollingChartEndDate}: {chartData.filter((row) => row.value !== null).length} complete rolling window{chartData.filter((row) => row.value !== null).length === 1 ? "" : "s"}.</> : <>7-day chart: no complete rolling windows in the displayed range.</>} Each point requires 7 recorded consecutive calendar days, including recorded zero values.
                                </div>
                              )}
                              {insightsTrendMode === "monthly" && (
                                <div className="mt-2 text-xs text-muted-foreground/70" data-testid="insights-monthly-comparison-note">
                                  Monthly comparison requires two adjacent complete calendar months. Partial months are shown but not compared.
                                </div>
                              )}

                              {/* Comparison table */}
                              {insightsTrendMode === "daily" ? (
                                <div className="overflow-hidden border rounded-md">
                                  <table className="w-full text-sm">
                                    <thead className="bg-muted border-b">
                                      <tr>
                                        <th className="text-left p-3">Date / Window</th>
                                        <th className="text-right p-3">{trendMetricLabels[metric] || metric}</th>
                                        <th className="text-right p-3">vs prior</th>
                                      </tr>
                                    </thead>
                                    <tbody>
                                      {(() => {
                                        const showCount = insightsDailyShowMore ? 31 : 14;
                                        const recentRows = sorted.filter(row => trendsVisibleDate(row.date)).slice(-showCount).reverse();
                                        return recentRows.map((r: any, idx: number) => {
                                          const curVal = isRate ? Number(r[metric] || 0) * 100 : Number(r[metric] || 0);
                                          const previousDate = addGA4InsightsDateDays(String(r.date || ""), -1);
                                          const prevRow = previousDate ? sorted.find((candidate: any) => String(candidate.date || "") === previousDate) : null;
                                          const prevVal = prevRow ? (isRate ? Number(prevRow[metric] || 0) * 100 : Number(prevRow[metric] || 0)) : 0;
                                          const delta = prevRow ? deltaPct(curVal, prevVal) : 0;
                                          return (
                                            <tr key={r.date || idx} className="border-b last:border-b-0">
                                              <td className="p-3 text-foreground">{r.date}</td>
                                              <td className="p-3 text-right font-medium tabular-nums text-foreground">{fmtValue(curVal)}</td>
                                              <td className="p-3 text-right">
                                                {prevRow && prevVal !== 0 ? <span className={`text-xs ${deltaColor(delta)}`}>{fmtDelta(delta)}</span> : <span className="text-xs text-muted-foreground/70">{prevRow ? "No % baseline" : "—"}</span>}
                                              </td>
                                            </tr>
                                          );
                                        });
                                      })()}
                                    </tbody>
                                  </table>
                                  {sorted.filter(row => trendsVisibleDate(row.date)).length > 14 && (
                                    <div className="px-3 py-2 border-t bg-muted">
                                      <Button variant="ghost" size="sm" onClick={() => setInsightsDailyShowMore(!insightsDailyShowMore)}>
                                        {insightsDailyShowMore ? "Show less" : "Show all"}
                                      </Button>
                                    </div>
                                  )}
                                </div>
                              ) : insightsTrendMode === "monthly" ? (
                                <div className="overflow-hidden border rounded-md">
                                  <table className="w-full text-sm">
                                    <thead className="bg-muted border-b">
                                      <tr>
                                        <th className="text-left p-3">Month</th>
                                        <th className="text-right p-3">
                                          {trendMetricLabels[metric] || metric} {isRate && <span className="text-muted-foreground font-normal">(weighted avg)</span>}
                                        </th>
                                        <th className="text-right p-3">vs prior month</th>
                                      </tr>
                                    </thead>
                                    <tbody>
                                      {(() => {
                                        const monthValues = [...monthlySeries].reverse().map((row) => {
                                          const [year, month] = row.month.split("-");
                                          return {
                                            ...row,
                                            ym: row.month,
                                            label: new Date(Number(year), Number(month) - 1).toLocaleString("en-US", { month: "long", year: "numeric" }),
                                            isPartial: row.partial,
                                          };
                                        });

                                        return monthValues.map((row, i) => {
                                          const prev = allMonthlySeries.find(candidate => areGA4InsightsMonthsAdjacent(row.ym, candidate.month));
                                          const comparable = Boolean(prev && !row.isPartial && !prev.partial && row.value !== null && prev.value !== null);
                                          const delta = comparable && prev ? deltaPct(row.value!, prev.value!) : 0;
                                          return (
                                            <tr key={row.ym} className="border-b last:border-b-0">
                                              <td className="p-3">
                                                <div className="font-medium text-foreground">{row.label}</div>
                                                <div className="text-xs text-muted-foreground/70 mt-0.5">
                                                  {row.isPartial ? `partial, ${row.days} days` : `${row.days} days`}
                                                </div>
                                              </td>
                                              <td className="p-3 text-right font-medium tabular-nums text-foreground">{fmtValue(row.value)}</td>
                                              <td className="p-3 text-right">
                                                {comparable && prev && prev.value !== 0
                                                  ? <span className={`text-xs ${deltaColor(delta)}`}>{fmtDelta(delta)}</span>
                                                  : <div className="text-xs text-muted-foreground/70 max-w-sm ml-auto">
                                                      {comparable ? "No % baseline" : "Not comparable"}{!comparable && `: ${monthlyComparisonReasons(row.ym).join(" ")}`}
                                                    </div>}
                                              </td>
                                            </tr>
                                          );
                                        });
                                      })()}
                                    </tbody>
                                  </table>
                                </div>
                              ) : (
                                <div className="overflow-hidden border rounded-md">
                                  <table className="w-full text-sm">
                                    <thead className="bg-muted border-b">
                                      <tr>
                                        <th className="text-left p-3">Date / Window</th>
                                        <th className="text-right p-3">
                                          {trendMetricLabels[metric] || metric}
                                        </th>
                                        <th className="text-right p-3">vs prior</th>
                                      </tr>
                                    </thead>
                                    <tbody>
                                      {(() => {
                                        const windowDays = insightsTrendMode === "7d" ? 7 : 30;
                                        const cur = insightsTrendMode === "7d" ? trendsRollups.last7 : trendsRollups.last30;
                                        const prior = insightsTrendMode === "7d" ? trendsRollups.prior7 : trendsRollups.prior30;
                                        if (!cur.complete || !prior.complete) {
                                          return (
                                            <tr><td colSpan={3} className="p-3 text-sm text-muted-foreground/70">
                                              {renderUnavailableComparison()}
                                            </td></tr>
                                          );
                                        }

                                        const getVal = (rollup: typeof cur) => {
                                          if (metric === "users") return periodUsers(rollup);
                                          if (metric === "engagementRate") return rollup.engagementRate;
                                          return (rollup as any)[metric] || 0;
                                        };

                                        const curVal = getVal(cur);
                                        const priorVal = getVal(prior);
                                        if (curVal === null || priorVal === null) return <tr><td colSpan={3} className="p-3 text-sm text-muted-foreground/70">{renderUnavailableComparison()}</td></tr>;
                                        const delta = deltaPct(curVal, priorVal);

                                        return [
                                          { label: `${insightsTrendDate ? "Selected" : "Last"} ${windowDays} days`, dateRange: `${cur.startDate} → ${cur.endDate}`, value: curVal, delta, hasDelta: priorVal !== 0, zeroBaseline: priorVal === 0 },
                                          { label: `Prior ${windowDays} days`, dateRange: `${prior.startDate} → ${prior.endDate}`, value: priorVal, delta: 0, hasDelta: false },
                                        ].map((row, i) => (
                                          <tr key={i} className="border-b last:border-b-0">
                                            <td className="p-3">
                                              <div className="font-medium text-foreground">{row.label}</div>
                                              <div className="text-xs text-muted-foreground/70 mt-0.5">{row.dateRange}</div>
                                            </td>
                                            <td className="p-3 text-right font-medium tabular-nums text-foreground">
                                              {fmtValue(row.value)}
                                            </td>
                                            <td className="p-3 text-right">
                                              {row.hasDelta
                                                ? <span className={`text-xs ${deltaColor(row.delta)}`}>{fmtDelta(row.delta)}</span>
                                                : <span className="text-xs text-muted-foreground/70">{row.zeroBaseline ? "No % baseline" : "baseline"}</span>}
                                            </td>
                                          </tr>
                                        ));
                                      })()}
                                    </tbody>
                                  </table>
                                </div>
                              )}
                            </>
                          );
                        })()}
                      </CardContent>
                    </Card>

                    {/* Data Summary — always visible when data exists */}
                      <Card className="border-border" data-testid="insights-data-summary">
                        <CardHeader className="pb-3">
                          <CardTitle className="text-lg">Data Summary</CardTitle>
                        </CardHeader>
                        <CardContent>
                          {ga4InsightsDailyError && ga4InsightsDailyResp === undefined && (
                            <div className="mb-4 text-sm text-destructive">GA4 summary values are unavailable; no zero values are inferred.</div>
                          )}
                          {ga4InsightsDailyResp !== undefined && !dataSummaryHistoryAvailable && (
                            <div className="mb-4 text-sm text-muted-foreground">GA4 summary values are unavailable: no usable imported history was returned for this property.</div>
                          )}
                          {timeSeriesLoading && ga4InsightsDailyResp === undefined && (
                            <div className="mb-4 h-8 rounded bg-muted animate-pulse" aria-label="Loading GA4 Insights summary" />
                          )}
                          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                            {dataSummaryHistoryAvailable && (
                              <div className="rounded-lg bg-slate-50 dark:bg-slate-800/50 p-3" data-testid="insights-summary-sessions">
                                <p className="text-xs font-medium text-muted-foreground/70 uppercase tracking-wide">Sessions</p>
                                <p className="text-xl font-bold text-foreground mt-1">{formatNumber(dataSummaryHistorySessions)}</p>
                              </div>
                            )}
                            {dataSummaryHistoryAvailable && (
                              <div className="rounded-lg bg-slate-50 dark:bg-slate-800/50 p-3" data-testid="insights-summary-conversions">
                                <p className="text-xs font-medium text-muted-foreground/70 uppercase tracking-wide">Conversions</p>
                                <p className="text-xl font-bold text-foreground mt-1">{formatConversionCredit(dataSummaryHistoryConversions)}</p>
                                <p className="text-xs text-muted-foreground/70 mt-0.5">
                                  {dataSummaryHistorySessions > 0
                                    ? dataSummaryHistoryConversionRate === null ? "Conversion rate unavailable"
                                      : `${formatPct(dataSummaryHistoryConversionRate)} conversion rate across imported history`
                                    : "Valid zero sessions"}
                                </p>
                              </div>
                            )}
                          </div>
                        </CardContent>
                      </Card>

                    <div
                      className="grid gap-4 md:grid-cols-3"
                      data-testid="insights-trackers"
                      data-total={insightsInitialLoading ? undefined : insights.length}
                      data-high={insightsInitialLoading ? undefined : insights.filter((i) => i.severity === "high").length}
                      data-medium={insightsInitialLoading ? undefined : insights.filter((i) => i.severity === "medium").length}
                      data-findings={insightsInitialLoading ? undefined : JSON.stringify(insights)}
                    >
                      <Card data-testid="insights-tracker-total">
                        <CardContent className="p-5">
                          <div className="flex items-center justify-between">
                            <div>
                              <p className="text-sm font-medium text-muted-foreground/70">Total findings</p>
                              <p className="text-2xl font-bold text-foreground">{insightsInitialLoading ? "?" : insights.length}</p>
                            </div>
                            <BarChart3 className="w-7 h-7 text-muted-foreground" />
                          </div>
                        </CardContent>
                      </Card>
                      <Card data-testid="insights-tracker-high">
                        <CardContent className="p-5">
                          <div className="flex items-center justify-between">
                            <div>
                              <p className="text-sm font-medium text-muted-foreground/70">High-severity findings</p>
                              <p className="text-2xl font-bold text-red-600">
                                {insightsInitialLoading ? "?" : insights.filter((i) => i.severity === "high").length}
                              </p>
                            </div>
                            <AlertTriangle className="w-7 h-7 text-red-600" />
                          </div>
                        </CardContent>
                      </Card>
                      <Card data-testid="insights-tracker-medium">
                        <CardContent className="p-5">
                          <div className="flex items-center justify-between">
                            <div>
                              <p className="text-sm font-medium text-muted-foreground/70">Medium-severity findings</p>
                              <p className="text-2xl font-bold text-amber-600">
                                {insightsInitialLoading ? "?" : insights.filter((i) => i.severity === "medium").length}
                              </p>
                            </div>
                            <TrendingDown className="w-7 h-7 text-amber-600" />
                          </div>
                        </CardContent>
                      </Card>
                    </div>

                    <Card className="border-border" data-testid="insights-findings">
                      <CardHeader>
                        <CardTitle className="text-lg">What to investigate next</CardTitle>
                      </CardHeader>
                      <CardContent className="space-y-3">
                        {insightsInitialLoading ? (
                          <div className="text-sm text-muted-foreground/70" role="status">
                            Preparing verified findings...
                          </div>
                        ) : insights.length === 0 ? (
                          <div className="text-sm text-muted-foreground/70">
                            No finding met the current checks for this campaign.
                          </div>
                        ) : (
                          (() => {
                            const visibleInsights = insights.slice(0, 12);
                            return (
                              <div className="space-y-5">
                                {INSIGHT_CATEGORY_GROUPS.map((group) => {
                                  const groupInsights = visibleInsights.filter((i) => i.category === group.key);
                                  if (groupInsights.length === 0) return null;
                                  return (
                                    <div key={group.key} className="space-y-2">
                                      <div className="flex items-center gap-2">
                                        <h4 className="text-sm font-semibold text-foreground">{group.label}</h4>
                                        <Badge variant="outline" className="text-xs">{groupInsights.length} shown</Badge>
                                      </div>
                                      <div className="space-y-3">
                                        {groupInsights.map((i) => {
                                          const isPositive = i.id.startsWith("positive:");
                                          const isInfo = i.id.startsWith("info:");
                                          const badgeClass =
                                            i.severity === "high"
                                              ? "bg-red-100 text-red-800 border-red-200 dark:bg-red-900/30 dark:text-red-200 dark:border-red-900"
                                              : i.severity === "medium"
                                                ? "bg-amber-100 text-amber-800 border-amber-200 dark:bg-amber-900/30 dark:text-amber-200 dark:border-amber-900"
                                                : isPositive
                                                  ? "bg-green-100 text-green-800 border-green-200 dark:bg-green-900/30 dark:text-green-200 dark:border-green-900"
                                                  : isInfo
                                                    ? "bg-blue-100 text-blue-800 border-blue-200 dark:bg-blue-900/30 dark:text-blue-200 dark:border-blue-900"
                                                    : "bg-muted text-foreground border-border dark:text-slate-200";
                                          const badgeText = i.severity === "high" ? "High" : i.severity === "medium" ? "Medium" : isPositive ? "Positive" : isInfo ? "Info" : "Low";
                                          return (
                                            <div
                                              key={i.id}
                                              className="rounded-lg border border-border p-4"
                                              data-testid="insights-finding"
                                              data-insight-id={i.id}
                                              data-category={i.category}
                                              data-severity={i.severity}
                                              data-title={i.title}
                                              data-description={i.description}
                                              data-recommendation={i.recommendation || ""}
                                              data-basis={i.dataBasis || ""}
                                              data-confidence={i.confidence || ""}
                                            >
                                              <div className="flex items-start justify-between gap-3">
                                                <div className="min-w-0">
                                                  <div className="flex items-center gap-2 flex-wrap">
                                                    <div className="font-semibold text-foreground">{i.title}</div>
                                                    <Badge className={`text-xs border ${badgeClass}`}>{badgeText}</Badge>
                                                  </div>
                                                  <div className="mt-2 flex flex-wrap gap-2">
                                                    {i.dataBasis ? (
                                                      <Badge variant="outline" className="max-w-full whitespace-normal text-left text-xs font-normal text-muted-foreground">
                                                        Basis: {i.dataBasis}
                                                      </Badge>
                                                    ) : null}
                                                    {i.confidence ? (
                                                      <Badge variant="outline" className="max-w-full whitespace-normal text-left text-xs font-normal text-muted-foreground">
                                                        Confidence: {i.confidence}
                                                      </Badge>
                                                    ) : null}
                                                  </div>
                                                  <div className="text-sm text-muted-foreground/70 mt-1">{i.description}</div>
                                                  {i.recommendation ? (
                                                    <div className="text-sm text-foreground/80/60 mt-2">
                                                      <span className="font-medium">Recommended check:</span> {i.recommendation}
                                                    </div>
                                                  ) : null}
                                                </div>
                                              </div>
                                            </div>
                                          );
                                        })}
                                      </div>
                                    </div>
                                  );
                                })}
                                {insights.length > visibleInsights.length ? (
                                  <div className="rounded-md border border-dashed border-border px-3 py-2 text-sm text-muted-foreground/80" data-testid="insights-hidden-count">
                                    + {insights.length - visibleInsights.length} more findings not shown in this summary.
                                  </div>
                                ) : null}
                              </div>
                            );
                          })()
                        )}
                      </CardContent>
                    </Card>
                  </div>
                </TabsContent>

                <TabsContent value="connection-details" className="fade-in">
                  <div className="space-y-6">
                    <div>
                      <h3 className="text-lg font-semibold text-foreground">Connection details</h3>
                      <p className="text-sm text-muted-foreground/70 mt-1">
                        GA4 property, campaign scope, and freshness details for this campaign.
                      </p>
                    </div>

                    <div className="grid gap-4 md:grid-cols-2">
                      <Card className="border-border">
                        <CardHeader>
                          <CardTitle className="flex items-center gap-2 text-lg">
                            <Globe className="w-5 h-5 text-blue-600" />
                            GA4 property
                          </CardTitle>
                          <CardDescription>Selected property used by this GA4 section.</CardDescription>
                        </CardHeader>
                        <CardContent className="space-y-3 text-sm">
                          <div className="flex items-start justify-between gap-4">
                            <span className="text-muted-foreground/70">Status</span>
                            <span className="font-medium text-foreground">{ga4ConnectionUsable ? "Connected" : "Not connected"}</span>
                          </div>
                          <div className="flex items-start justify-between gap-4">
                            <span className="text-muted-foreground/70">Property</span>
                            <span className="font-medium text-right text-foreground">
                              {String(selectedGA4Connection?.displayName || selectedGA4Connection?.propertyName || provenanceProperty || "GA4")}
                            </span>
                          </div>
                          <div className="flex items-start justify-between gap-4">
                            <span className="text-muted-foreground/70">Property ID</span>
                            <span className="font-medium text-right text-foreground">
                              {String(selectedGA4Connection?.propertyId || provenancePropertyId || selectedGA4PropertyId || "Not available")}
                            </span>
                          </div>
                          <div className="flex items-start justify-between gap-4">
                            <span className="text-muted-foreground/70">Connected properties</span>
                            <span className="font-medium text-foreground">{connectedPropertyCount}</span>
                          </div>
                        </CardContent>
                      </Card>

                      <Card className="border-border">
                        <CardHeader>
                          <CardTitle className="flex items-center gap-2 text-lg">
                            <Clock className="w-5 h-5 text-orange-600" />
                            Data freshness
                          </CardTitle>
                          <CardDescription>Latest visible refresh metadata from the GA4 page inputs.</CardDescription>
                        </CardHeader>
                        <CardContent className="space-y-3 text-sm">
                          <div className="flex items-start justify-between gap-4">
                            <span className="text-muted-foreground/70">Status</span>
                            <span className="font-medium text-right text-foreground">{ga4DailyFreshnessLabel}</span>
                          </div>
                          <div className="flex items-start justify-between gap-4">
                            <span className="text-muted-foreground/70">Last completed refresh</span>
                            <span className="font-medium text-right text-foreground">{formatConnectionTimestamp((ga4DailyResp as any)?.lastCompletedRefreshAt)}</span>
                          </div>
                          <div className="flex items-start justify-between gap-4">
                            <span className="text-muted-foreground/70">Latest stored day</span>
                            <span className="font-medium text-foreground">{ga4DailyLatestStoredDate || "Not available yet"}</span>
                          </div>
                          <div className="flex items-start justify-between gap-4">
                            <span className="text-muted-foreground/70">Expected through</span>
                            <span className="font-medium text-foreground">{ga4DailyExpectedThroughDate || "Not available yet"}</span>
                          </div>
                          <div className="flex items-start justify-between gap-4">
                            <span className="text-muted-foreground/70">Daily rows available</span>
                            <span className="font-medium text-foreground">{ga4DailyRows.length}</span>
                          </div>
                        </CardContent>
                      </Card>
                    </div>

                    <Card className="border-border">
                      <CardHeader>
                        <CardTitle className="flex items-center gap-2 text-lg">
                          <BadgeCheck className="w-5 h-5 text-emerald-600" />
                          Campaign scope
                        </CardTitle>
                        <CardDescription>Saved GA4 UTM campaign values used to scope this page.</CardDescription>
                      </CardHeader>
                      <CardContent className="space-y-3 text-sm">
                        <div>
                          <div className="text-muted-foreground/70 mb-1">Imported GA4 campaigns</div>
                          <div className="font-medium text-foreground">
                            {selectedGa4CampaignFilterList.length > 0 ? selectedGa4CampaignFilterList.join(", ") : "All campaigns"}
                          </div>
                        </div>
                        <div className="rounded-lg border border-border bg-muted/30 p-4 text-foreground/80">
                          {ga4ProvisionalNotice(ga4DailyResp?.reportingMode) || <>GA4 metrics refresh in the background. Trends and report-date logic use completed {trendsReportingTimeZoneLabel} GA4 daily rows, so today's intraday GA4 data is excluded until it becomes a completed {trendsReportingTimeZoneLabel} day.</>}
                        </div>
                      </CardContent>
                    </Card>
                  </div>
                </TabsContent>

              </Tabs>
            </>
          )}
        </main>
      </div>

      {/* Create KPI Dialog */}
      <Dialog
        open={showKPIDialog}
        onOpenChange={(open) => {
          setShowKPIDialog(open);
          if (!open) {
            setEditingKPI(null);
            setKpiEditInitialValues(null);
            setSelectedKPITemplate(null);
            kpiForm.reset(getEmptyKpiFormValues());
          }
        }}
      >
        <DialogContent
          data-ga4-kpi-benchmark-editor-dialog
          className="max-w-2xl max-h-[90vh] overflow-y-auto bg-card border-border"
          onOpenAutoFocus={(event) => {
            if (editingKPI) event.preventDefault();
          }}
        >
          <DialogHeader className="pb-4 pr-8">
            <DialogTitle>{editingKPI ? "Edit KPI" : "Create New KPI"}</DialogTitle>
            <DialogDescription>
              Set up a key performance indicator for Google Analytics.
            </DialogDescription>
          </DialogHeader>

          <Form {...kpiForm}>
            <form onSubmit={kpiForm.handleSubmit(onSubmitKPI)} className="space-y-6">
              {/* KPI Template Selection */}
              <div className="space-y-4 p-4 bg-muted rounded-lg">
                <div className="flex items-center justify-between gap-3">
                  <h4 className="font-medium text-foreground">Select KPI Template</h4>
                </div>
                <p className="text-sm text-muted-foreground/70">
                  Choose a predefined KPI that will automatically calculate from your platform data, or create a custom one.
                </p>

                <div className="grid grid-cols-2 gap-3">
                  {[
                    {
                      name: "ROAS",
                      formula: "Revenue ÷ Spend",
                      unit: "ratio",
                      description: "Revenue generated per dollar of spend (e.g., 5.0 = 5x return)",
                    },
                    {
                      name: "ROI",
                      formula: "(Revenue − Spend) ÷ Spend × 100",
                      unit: "%",
                      description: "Return relative to spend (revenue-based ROI)",
                    },
                    {
                      name: "CPA",
                      formula: "Spend ÷ Conversions",
                      unit: "$",
                      description: "Average cost per conversion",
                    },
                    {
                      name: "Revenue",
                      formula: "Total revenue",
                      unit: "$",
                      description: "Total revenue for this campaign",
                    },
                    {
                      name: "Total Conversions",
                      formula: "GA4 conversions total",
                      unit: "count",
                      description: "Total GA4 conversions for the selected period",
                    },
                    {
                      name: "Engagement Rate",
                      formula: "Engaged Sessions ÷ Sessions × 100",
                      unit: "%",
                      description: "Percent of sessions that were engaged (GA4 engagement rate)",
                    },
                    {
                      name: "Conversion Rate",
                      formula: "GA4 session key-event rate × 100",
                      unit: "%",
                      description: "Overall conversion rate for the selected period",
                    },
                    {
                      name: "Total Users",
                      formula: "GA4 totalUsers for the complete reporting period",
                      unit: "count",
                      description: "Distinct GA4 users for the displayed dates and selected campaigns",
                    },
                    {
                      name: "Create Custom KPI",
                      _isCustom: true,
                      formula: "",
                      unit: SELECT_UNIT,
                      description: "Build your own KPI (choose name, unit, and values)",
                    },
                    {
                      name: "Total Sessions",
                      formula: "GA4 sessions total",
                      unit: "count",
                      description: "Total sessions for the selected period",
                    }
                  ].map((template) => {
                    const isCustom = (template as any)?._isCustom === true;
                    const requiresSpend = template.name === "ROAS" || template.name === "ROI" || template.name === "CPA";
                    const requiresRevenue = template.name === "ROAS" || template.name === "ROI" || template.name === "Revenue";
                    const disabled =
                      (requiresSpend && !spendMetricAvailable) ||
                      (requiresRevenue && !revenueMetricAvailable) ||
                      (template.name === "Conversion Rate" && (breakdownTotals.conversionRate == null || !Number.isFinite(breakdownTotals.conversionRate)));
                    return (
                      <div
                        key={template.name}
                        className={`p-3 border-2 rounded-lg transition-all ${disabled ? "opacity-50 cursor-not-allowed" : "cursor-pointer"
                          } ${selectedKPITemplate?.name === template.name
                            ? "border-blue-500 bg-blue-50 dark:bg-blue-900/20"
                            : "border-border hover:border-blue-300"
                          }`}
                        onClick={() => {
                          if (disabled) return;
                          if (isCustom) {
                            setSelectedKPITemplate(template);
                            kpiForm.reset({
                              ...getEmptyKpiFormValues(),
                              unit: SELECT_UNIT as any,
                            });
                            return;
                          }
                          const campaignCurrencyCode = String((campaign as any)?.currency || "USD");
                          const resolvedUnit = template.unit === "$" ? campaignCurrencyCode : template.unit;
                          setSelectedKPITemplate(template);
                          kpiForm.setValue("name", template.name);
                          kpiForm.setValue("metric", template.name);
                          kpiForm.setValue("unit", resolvedUnit);
                          kpiForm.setValue("description", template.description);
                          // Target is intentionally left blank for new KPIs (user must set it explicitly).
                          kpiForm.setValue("targetValue", "");
                          // Prefill current value from the same live sources as the GA4 Overview (no extra fetch).
                          const useLifetimeRevenue = template.name === "Revenue" || template.name === "ROAS" || template.name === "ROI";
                          // Only CPA needs conversions-to-date (because Spend is to-date). "Total Conversions" KPI matches the Overview conversions card (daily).
                          const useLifetimeConversions = template.name === "CPA";
                          const liveCurrent = calculateKPIValueFromSources(template.name, {
                            revenue: useLifetimeRevenue ? Number(financialRevenue || 0) : Number(breakdownTotals.revenue || 0),
                            conversions: useLifetimeConversions
                              ? Number(financialConversions || 0)
                              : Number(breakdownTotals.conversions || 0),
                            sessions: Number(breakdownTotals.sessions || 0),
                            users: Number(breakdownTotals.users || 0),
                            engagementRate: overviewEngagementRate,
                            conversionRate: breakdownTotals.conversionRate,
                            spend: Number(financialSpend || 0),
                          });
                          kpiForm.setValue("currentValue", formatNumberByUnit(liveCurrent, resolvedUnit, true));
                        }}
                      >
                        <div className="font-medium text-sm text-foreground">
                          {template.name}
                        </div>
                        {isCustom && (
                          <div className="mt-1 text-xs text-muted-foreground/70">
                            Choose name + unit, then set values
                          </div>
                        )}
                        {!isCustom && disabled && (
                          <div className="mt-1 text-xs text-muted-foreground/70">
                            {requiresSpend && !spendMetricAvailable && requiresRevenue && !revenueMetricAvailable
                              ? "Spend + Revenue required (add both to unlock)"
                              : requiresSpend && !spendMetricAvailable
                                ? "Spend required (add spend to unlock)"
                                : requiresRevenue && !revenueMetricAvailable
                                  ? "Revenue required (add GA4 revenue metric or import revenue)"
                                  : "Unavailable"}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* KPI Name (full width, like LinkedIn) */}
              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Label htmlFor="kpi-name">KPI Name *</Label>
                  <Input
                    id="kpi-name"
                    placeholder="e.g., GA4 ROAS Target"
                    value={kpiForm.watch("name")}
                    onChange={(e) => kpiForm.setValue("name", e.target.value)}
                  />
                </div>
              </div>

              {/* Description */}
              <div className="space-y-2">
                <Label htmlFor="kpi-description">Description</Label>
                <Textarea
                  id="kpi-description"
                  placeholder="Describe what this KPI measures and why it's important"
                  value={kpiForm.watch("description") || ""}
                  maxLength={KPI_DESC_MAX}
                  onChange={(e) => kpiForm.setValue("description", String(e.target.value || "").slice(0, KPI_DESC_MAX))}
                  rows={3}
                />
                <div className="text-xs text-muted-foreground/70 text-right">
                  {(String(kpiForm.watch("description") || "")).length}/{KPI_DESC_MAX}
                </div>
              </div>

              {/* Current Value | Target Value | Unit (3-col like LinkedIn) */}
              <div className="grid grid-cols-3 gap-4">
                <div className="space-y-2">
                  <Label htmlFor="kpi-current">Current Value</Label>
                  <Input
                    id="kpi-current"
                    type="text"
                    inputMode="decimal"
                    placeholder="0"
                    value={kpiForm.watch("currentValue") || ""}
                    onChange={(e) =>
                      kpiForm.setValue("currentValue", formatNumberAsYouType(e.target.value, String(kpiForm.getValues().unit || "%")))
                    }
                    onBlur={(e) => kpiForm.setValue("currentValue", formatNumberByUnit(e.target.value, String(kpiForm.getValues().unit || "%"), true))}
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="kpi-target">Target Value *</Label>
                  <Input
                    id="kpi-target"
                    type="text"
                    inputMode="decimal"
                    placeholder="0"
                    value={kpiForm.watch("targetValue") || ""}
                    onChange={(e) =>
                      kpiForm.setValue("targetValue", formatNumberAsYouType(e.target.value, String(kpiForm.getValues().unit || "%")))
                    }
                    onBlur={(e) => kpiForm.setValue("targetValue", formatNumberByUnit(e.target.value, String(kpiForm.getValues().unit || "%")))}
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="kpi-unit">Unit</Label>
                  <Select value={String(kpiForm.watch("unit") || SELECT_UNIT)} onValueChange={(value) => kpiForm.setValue("unit", value)}>
                    <SelectTrigger id="kpi-unit">
                      <SelectValue placeholder="Select unit" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value={SELECT_UNIT} disabled>Select unit</SelectItem>
                      {getKpiUnitOptions(String(kpiForm.watch("unit") || "")).map((option) => (
                        <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </div>

              {/* Priority (2-col grid, left only like LinkedIn) */}
              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Label htmlFor="kpi-priority">Priority</Label>
                  <Select value={kpiForm.watch("priority")} onValueChange={(v) => kpiForm.setValue("priority", v as any)}>
                    <SelectTrigger id="kpi-priority">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="low">Low</SelectItem>
                      <SelectItem value="medium">Medium</SelectItem>
                      <SelectItem value="high">High</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>

              {/* Alert Settings (border-t, matching LinkedIn) */}
              <div className="space-y-4 pt-4 border-t border-border">
                <div className="space-y-2">
                  <div className="flex items-center space-x-2">
                    <Checkbox
                      id="kpi-alerts-enabled"
                      checked={kpiForm.watch("alertsEnabled")}
                      onCheckedChange={(checked) => kpiForm.setValue("alertsEnabled", checked as boolean)}
                    />
                    <Label htmlFor="kpi-alerts-enabled" className="text-base cursor-pointer font-semibold">
                      Enable alerts for this KPI
                    </Label>
                  </div>
                  <p className="text-sm text-muted-foreground/70 pl-6">
                    Receive notifications for KPI performance alerts on the bell icon &amp; in your Notifications center
                  </p>
                </div>

                {kpiForm.watch("alertsEnabled") && (
                  <div className="space-y-4 pl-6">
                    <div className="grid grid-cols-2 gap-4">
                      <div className="space-y-2">
                        <Label htmlFor="kpi-alert-threshold">Alert Threshold *</Label>
                        <Input
                          id="kpi-alert-threshold"
                          type="text"
                          inputMode="decimal"
                          placeholder="e.g., 80"
                          value={kpiForm.watch("alertThreshold") || ""}
                          onChange={(e) => kpiForm.setValue("alertThreshold", formatNumberAsYouType(e.target.value, String(kpiForm.getValues().unit || "%")))}
                          onBlur={(e) => kpiForm.setValue("alertThreshold", formatNumberByUnit(e.target.value, String(kpiForm.getValues().unit || "%")))}
                        />
                        <p className="text-xs text-muted-foreground/70">Value at which to trigger the alert</p>
                      </div>
                      <div className="space-y-2">
                        <Label htmlFor="kpi-alert-condition">Alert When</Label>
                        <Select value={kpiForm.watch("alertCondition")} onValueChange={(v) => kpiForm.setValue("alertCondition", v as any)}>
                          <SelectTrigger id="kpi-alert-condition">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="below">Value Goes Below</SelectItem>
                            <SelectItem value="above">Value Goes Above</SelectItem>
                            <SelectItem value="equals">Value Equals</SelectItem>
                          </SelectContent>
                        </Select>
                      </div>
                    </div>

                    <div className="space-y-4">
                      <div className="flex items-center space-x-2 pt-1">
                        <Checkbox
                          id="kpi-email-notifications"
                          checked={kpiForm.watch("emailNotifications")}
                          onCheckedChange={(checked) => kpiForm.setValue("emailNotifications", checked as boolean)}
                        />
                        <Label htmlFor="kpi-email-notifications" className="cursor-pointer font-medium">
                          Send email notifications
                        </Label>
                      </div>
                      {kpiForm.watch("emailNotifications") && (
                        <>
                          <div className="grid grid-cols-[max-content_1fr] items-center gap-x-3 gap-y-2">
                            <Label htmlFor="kpi-email-recipients" className="whitespace-nowrap">Email addresses *</Label>
                            <Input
                              id="kpi-email-recipients"
                              type="text"
                              placeholder="email1@example.com, email2@example.com"
                              value={kpiForm.watch("emailRecipients") || ""}
                              onChange={(e) => kpiForm.setValue("emailRecipients", e.target.value)}
                            />
                            <p className="col-start-2 text-xs text-muted-foreground/70">
                              Comma-separated. Best for execs who want alerts outside the app.
                            </p>
                          </div>
                          <div className="space-y-2">
                            <Label htmlFor="kpi-alert-frequency">Alert Frequency</Label>
                            <Select
                              value={kpiForm.watch("alertFrequency") || "daily"}
                              onValueChange={(v) => kpiForm.setValue("alertFrequency", v as any)}
                              disabled={!kpiForm.watch("emailNotifications")}
                            >
                              <SelectTrigger id="kpi-alert-frequency">
                                <SelectValue />
                              </SelectTrigger>
                              <SelectContent>
                                <SelectItem value="immediate">Immediate (once per breach)</SelectItem>
                                <SelectItem value="daily">Daily</SelectItem>
                                <SelectItem value="weekly">Weekly</SelectItem>
                              </SelectContent>
                            </Select>
                            <p className="text-xs text-muted-foreground/70">
                              This setting controls how often reminder emails are sent while the KPI is still breaching
                            </p>
                          </div>
                          {kpiForm.watch("alertFrequency") === "daily" && (
                            <div className="space-y-2">
                              <Label htmlFor="kpi-alert-schedule-hour">{kpiAlertScheduleTimeZoneLabel}</Label>
                              <Select
                                value={kpiForm.watch("alertScheduleHour") || DEFAULT_KPI_ALERT_SCHEDULE_HOUR}
                                onValueChange={(v) => kpiForm.setValue("alertScheduleHour", v)}
                                disabled={!kpiForm.watch("emailNotifications")}
                              >
                                <SelectTrigger id="kpi-alert-schedule-hour">
                                  <SelectValue />
                                </SelectTrigger>
                                <SelectContent>
                                  {GA4_SCHEDULE_HOUR_OPTIONS.map((option) => (
                                    <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>
                                  ))}
                                </SelectContent>
                              </Select>
                              <p className="text-xs text-muted-foreground/70">
                                Daily reminders are checked during the selected local hour while the KPI is still breaching
                              </p>
                            </div>
                          )}
                          {kpiForm.watch("alertFrequency") === "weekly" && (
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                              <div className="space-y-2">
                                <Label htmlFor="kpi-alert-schedule-day">Send Day</Label>
                                <Select
                                  value={kpiForm.watch("alertScheduleDayOfWeek") || DEFAULT_KPI_ALERT_SCHEDULE_DAY}
                                  onValueChange={(v) => kpiForm.setValue("alertScheduleDayOfWeek", v)}
                                  disabled={!kpiForm.watch("emailNotifications")}
                                >
                                  <SelectTrigger id="kpi-alert-schedule-day">
                                    <SelectValue />
                                  </SelectTrigger>
                                  <SelectContent>
                                    {KPI_ALERT_DAY_OPTIONS.map((option) => (
                                      <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>
                                    ))}
                                  </SelectContent>
                                </Select>
                              </div>
                              <div className="space-y-2">
                                <Label htmlFor="kpi-alert-schedule-weekly-hour">{kpiAlertScheduleTimeZoneLabel}</Label>
                                <Select
                                  value={kpiForm.watch("alertScheduleHour") || DEFAULT_KPI_ALERT_SCHEDULE_HOUR}
                                  onValueChange={(v) => kpiForm.setValue("alertScheduleHour", v)}
                                  disabled={!kpiForm.watch("emailNotifications")}
                                >
                                  <SelectTrigger id="kpi-alert-schedule-weekly-hour">
                                    <SelectValue />
                                  </SelectTrigger>
                                  <SelectContent>
                                    {GA4_SCHEDULE_HOUR_OPTIONS.map((option) => (
                                      <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>
                                    ))}
                                  </SelectContent>
                                </Select>
                              </div>
                              <p className="sm:col-span-2 text-xs text-muted-foreground/70">
                                Weekly reminders are checked on the selected local day and hour while the KPI is still breaching
                              </p>
                            </div>
                          )}
                        </>
                      )}
                    </div>
                  </div>
                )}
              </div>

              <DialogFooter>
                <Button variant="outline" onClick={() => setShowKPIDialog(false)}>
                  Cancel
                </Button>
                <Button type="submit" disabled={isKpiSubmitDisabled}>
                  {editingKPI
                    ? (updateKPIMutation.isPending ? "Updating..." : "Update KPI")
                    : (createKPIMutation.isPending ? "Creating..." : "Create KPI")}
                </Button>
              </DialogFooter>
            </form>
          </Form>
        </DialogContent>
      </Dialog>

      {/* Delete KPI Confirmation Dialog */}
      <AlertDialog open={deleteKPIId !== null} onOpenChange={() => setDeleteKPIId(null)}>
        <AlertDialogContent className="bg-card border-border">
          <AlertDialogHeader>
            <AlertDialogTitle className="text-foreground">Delete KPI</AlertDialogTitle>
            <AlertDialogDescription className="text-muted-foreground/70">
              Are you sure you want to delete this KPI? This action cannot be undone and will remove all associated progress tracking and alerts.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel
              onClick={() => setDeleteKPIId(null)}
              className="bg-muted text-foreground border-border hover:bg-muted dark:hover:bg-slate-700"
            >
              Cancel
            </AlertDialogCancel>
            <AlertDialogAction
              onClick={confirmDeleteKPI}
              disabled={deleteKPIMutation.isPending}
              className="bg-red-600 text-white hover:bg-red-700 dark:bg-red-600 dark:hover:bg-red-700"
            >
              {deleteKPIMutation.isPending ? "Deleting..." : "Delete KPI"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* GA4 Reports Modal */}
      <Dialog
        open={showGA4ReportModal}
        onOpenChange={(open) => {
          setShowGA4ReportModal(open);
          if (!open) {
            setEditingGA4ReportId(null);
            setGa4ReportEditInitialSignature(null);
          }
        }}
      >
        <DialogContent data-ga4-report-dialog className="max-w-5xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="text-xl font-bold">Report Type</DialogTitle>
          </DialogHeader>

          <div className="py-4">
            <div className="grid grid-cols-2 gap-4 mb-6">
              <div
                className={`border-2 rounded-lg p-6 cursor-pointer transition-all ${ga4ReportModalStep === "standard"
                  ? "border-blue-600 bg-blue-50/50 dark:bg-blue-950/30"
                  : "border-border"
                  }`}
                onClick={() => {
                  setGa4ReportModalStep("standard");
                  setGa4ReportForm((p) => ({
                    ...p,
                    reportType: p.reportType === "custom" ? "overview" : p.reportType,
                    configuration: { sections: { overview: true, kpis: false, benchmarks: false, ads: false, insights: false } },
                  }));
                }}
              >
                <div className="flex items-start gap-3">
                  <FileText className="w-6 h-6 text-blue-600 mt-1" />
                  <div>
                    <h3 className="text-lg font-bold text-foreground">Standard Templates</h3>
                    <p className="text-sm text-muted-foreground/70 mt-1">Pre-built professional report templates</p>
                  </div>
                </div>
              </div>

              <div
                className={`border-2 rounded-lg p-6 cursor-pointer transition-all ${ga4ReportModalStep === "custom"
                  ? "border-blue-600 bg-blue-50/50 dark:bg-blue-950/30"
                  : "border-border"
                  }`}
                onClick={() => {
                  setGa4ReportModalStep("custom");
                  setGa4ReportForm((p) => ({
                    ...p,
                    reportType: "custom",
                    name: p.name || "Custom Report",
                    configuration: normalizeCustomReportConfig(p.configuration?.sections ? p.configuration : {}),
                  }));
                  setExpandedCustomReportSections({});
                }}
              >
                <div className="flex items-start gap-3">
                  <Settings className="w-6 h-6 text-blue-600 mt-1" />
                  <div>
                    <h3 className="text-lg font-bold text-foreground">Custom Report</h3>
                    <p className="text-sm text-muted-foreground/70 mt-1">Build your own customized report</p>
                  </div>
                </div>
              </div>
            </div>

            {ga4ReportModalStep === "standard" ? (
              <div className="space-y-6">
                <div>
                  <h3 className="text-lg font-bold text-foreground mb-4">Choose Template</h3>
                  <div className="space-y-4">
                    {[
                      {
                        key: "overview",
                        title: "Overview",
                        desc: "Comprehensive overview of campaign performance metrics",
                        Icon: BarChart3,
                        chips: ["Overview", "Metrics", "Insights"],
                      },
                      {
                        key: "kpis",
                        title: "KPIs",
                        desc: "Key performance indicators and progress tracking",
                        Icon: Target,
                        chips: ["Metrics", "Targets", "Progress"],
                      },
                      {
                        key: "benchmarks",
                        title: "Benchmarks",
                        desc: "Performance benchmarks and comparisons",
                        Icon: Trophy,
                        chips: ["Targets", "Historical", "Goals"],
                      },
                      {
                        key: "ads",
                        title: "Ad Comparison",
                        desc: "Detailed campaign-level performance analysis",
                        Icon: Activity,
                        chips: ["Performance", "Ranking", "Insights"],
                      },
                      {
                        key: "insights",
                        title: "Insights",
                        desc: "Executive financials, trends, and recommended checks",
                        Icon: Info,
                        chips: ["Executive", "Trends", "Actions"],
                      },
                    ].map((t) => {
                      const selected = ga4ReportForm.reportType === t.key;
                      return (
                        <div
                          key={t.key}
                          className={`border rounded-lg p-4 cursor-pointer transition-all hover:border-blue-500 ${selected ? "border-blue-600 bg-blue-50/50 dark:bg-blue-950/30" : "border-border"
                            }`}
                          onClick={() => {
                            const nextType = String(t.key);
                            setGa4ReportForm((p) => ({
                              ...p,
                              reportType: nextType,
                              configuration: {
                                sections: {
                                  overview: nextType === "overview",
                                  kpis: nextType === "kpis",
                                  benchmarks: nextType === "benchmarks",
                                  ads: nextType === "ads",
                                  insights: nextType === "insights",
                                },
                              },
                              name: `GA4 ${t.title} Report`,
                            }));
                          }}
                        >
                          <div className="flex items-start gap-3">
                            <t.Icon className="w-5 h-5 text-foreground mt-0.5" />
                            <div className="flex-1">
                              <h4 className="font-semibold text-foreground">{t.title}</h4>
                              <p className="text-sm text-muted-foreground/70 mt-1">{t.desc}</p>
                              <div className="flex gap-2 mt-3 flex-wrap">
                                {t.chips.map((c) => (
                                  <span key={c} className="text-xs px-2 py-1 bg-muted rounded">
                                    {c}
                                  </span>
                                ))}
                              </div>
                            </div>
                          </div>
                        </div>
                      );
                    })}

                    {/* Schedule Automated Reports */}
                    <div className="pt-4 border-t mt-4">
                      <div className="flex items-center gap-2 mb-4">
                        <Checkbox
                          id="ga4-schedule-reports"
                          checked={ga4ReportForm.scheduleEnabled}
                          onCheckedChange={(checked) => {
                            const enabled = checked as boolean;
                            setGa4ReportForm((p) => ({ ...p, scheduleEnabled: enabled }));
                            if (!enabled) setGa4ReportFormErrors({});
                          }}
                        />
                        <Label htmlFor="ga4-schedule-reports" className="text-base font-semibold cursor-pointer">
                          Schedule Automated Reports
                        </Label>
                      </div>

                      {/* Report Name + Description (always shown) */}
                      <div className="space-y-4">
                        <div className="space-y-2">
                          <Label htmlFor="ga4-report-name">Report Name</Label>
                          <Input
                            id="ga4-report-name"
                            value={ga4ReportForm.name}
                            onChange={(e) => setGa4ReportForm((p) => ({ ...p, name: e.target.value }))}
                            placeholder="Enter report name"
                          />
                        </div>
                        <div className="space-y-2">
                          <Label htmlFor="ga4-report-description">Description (Optional)</Label>
                          <Textarea
                            id="ga4-report-description"
                            value={ga4ReportForm.description}
                            onChange={(e) => setGa4ReportForm((p) => ({ ...p, description: e.target.value }))}
                            placeholder="Add a description for this report"
                            rows={3}
                          />
                        </div>
                      </div>

                      {ga4ReportForm.scheduleEnabled && (
                        <div className="bg-muted/50 rounded-lg p-4 space-y-4 mt-4">
                          <div className="space-y-2">
                            <Label htmlFor="ga4-schedule-frequency">Frequency</Label>
                            <Select value={ga4ReportForm.scheduleFrequency} onValueChange={(value) => setGa4ReportForm((p) => ({ ...p, scheduleFrequency: value }))}>
                              <SelectTrigger id="ga4-schedule-frequency"><SelectValue /></SelectTrigger>
                              <SelectContent>
                                <SelectItem value="daily">Daily</SelectItem>
                                <SelectItem value="weekly">Weekly</SelectItem>
                                <SelectItem value="monthly">Monthly</SelectItem>
                                <SelectItem value="quarterly">Quarterly</SelectItem>
                              </SelectContent>
                            </Select>
                          </div>

                          {ga4ReportForm.scheduleFrequency === "weekly" && (
                            <div className="space-y-2">
                              <Label htmlFor="ga4-schedule-day">Day of Week</Label>
                              <Select value={ga4ReportForm.scheduleDayOfWeek} onValueChange={(value) => setGa4ReportForm((p) => ({ ...p, scheduleDayOfWeek: value }))}>
                                <SelectTrigger id="ga4-schedule-day"><SelectValue /></SelectTrigger>
                                <SelectContent>
                                  <SelectItem value="monday">Monday</SelectItem>
                                  <SelectItem value="tuesday">Tuesday</SelectItem>
                                  <SelectItem value="wednesday">Wednesday</SelectItem>
                                  <SelectItem value="thursday">Thursday</SelectItem>
                                  <SelectItem value="friday">Friday</SelectItem>
                                  <SelectItem value="saturday">Saturday</SelectItem>
                                  <SelectItem value="sunday">Sunday</SelectItem>
                                </SelectContent>
                              </Select>
                            </div>
                          )}

                          {ga4ReportForm.scheduleFrequency === "quarterly" && (
                            <div className="space-y-2">
                              <Label htmlFor="ga4-quarter-timing">Quarter Timing</Label>
                              <Select value={ga4ReportForm.quarterTiming} onValueChange={(value) => setGa4ReportForm((p) => ({ ...p, quarterTiming: value }))}>
                                <SelectTrigger id="ga4-quarter-timing"><SelectValue /></SelectTrigger>
                                <SelectContent>
                                  <SelectItem value="end">End of Quarter (Mar, Jun, Sep, Dec)</SelectItem>
                                  <SelectItem value="start">Start of Quarter (Jan, Apr, Jul, Oct)</SelectItem>
                                </SelectContent>
                              </Select>
                              <p className="text-xs text-muted-foreground/70">Choose whether to run reports at the start or end of each quarter</p>
                            </div>
                          )}

                          {(ga4ReportForm.scheduleFrequency === "monthly" || ga4ReportForm.scheduleFrequency === "quarterly") && (
                            <div className="space-y-2">
                              <Label htmlFor="ga4-schedule-day-month">Day of Month</Label>
                              <Select value={ga4ReportForm.scheduleDayOfMonth} onValueChange={(value) => setGa4ReportForm((p) => ({ ...p, scheduleDayOfMonth: value }))}>
                                <SelectTrigger id="ga4-schedule-day-month"><SelectValue /></SelectTrigger>
                                <SelectContent className="max-h-[300px]">
                                  {ga4ReportForm.scheduleFrequency === "quarterly" ? (
                                    <>
                                      <SelectItem value="first">First day of month</SelectItem>
                                      <SelectItem value="last">Last day of month</SelectItem>
                                      <SelectItem value="15">Mid-month (15th)</SelectItem>
                                    </>
                                  ) : (
                                    <>
                                      <SelectItem value="first">1st (First day of month)</SelectItem>
                                      <SelectItem value="last">Last day of month</SelectItem>
                                      <SelectItem value="15">15th (Mid-month)</SelectItem>
                                      <div className="border-t my-1"></div>
                                      <div className="px-2 py-1.5 text-xs font-semibold text-muted-foreground/70">Specific Days</div>
                                      {Array.from({ length: 31 }, (_, i) => i + 1).map((day) => {
                                        const suffix = getOrdinalSuffix(day);
                                        const isCommon = [1, 5, 10, 15, 20, 25].includes(day);
                                        return (
                                          <SelectItem key={day} value={day.toString()} className={isCommon ? "font-medium" : ""}>
                                            {day}{suffix} {isCommon && "⭐"}
                                          </SelectItem>
                                        );
                                      })}
                                    </>
                                  )}
                                </SelectContent>
                              </Select>
                              <p className="text-xs text-muted-foreground/70">
                                {ga4ReportForm.scheduleFrequency === "quarterly"
                                  ? "Quarterly reports typically run at the start, end, or middle of the quarter month"
                                  : "For months with fewer days, the report will run on the last available day"}
                              </p>
                            </div>
                          )}

                          <div className="space-y-2">
                            <Label htmlFor="ga4-schedule-time">Time</Label>
                            <Select value={ga4ReportForm.scheduleTime} onValueChange={(value) => setGa4ReportForm((p) => ({ ...p, scheduleTime: value }))}>
                              <SelectTrigger id="ga4-schedule-time"><SelectValue /></SelectTrigger>
                              <SelectContent>
                                {GA4_SCHEDULE_HOUR_OPTIONS.map((option) => {
                                  const value = from24HourTo12Hour(option.label);
                                  return <SelectItem key={option.value} value={value}>{value}</SelectItem>;
                                })}
                              </SelectContent>
                            </Select>
                            {userTimeZone && (
                              <p className="text-sm text-muted-foreground/70">All times are in your time zone: {getTimeZoneDisplay()}</p>
                            )}
                          </div>

                          <div className="space-y-2">
                            <Label htmlFor="ga4-email-recipients">Email Recipients</Label>
                            <Input
                              id="ga4-email-recipients"
                              value={ga4ReportForm.emailRecipients}
                              onChange={(e) => {
                                const v = e.target.value;
                                setGa4ReportForm((p) => ({ ...p, emailRecipients: v }));
                                if (ga4ReportFormErrors.emailRecipients && String(v || "").trim()) {
                                  setGa4ReportFormErrors((prev) => ({ ...prev, emailRecipients: undefined }));
                                }
                              }}
                              placeholder="Enter email addresses (comma-separated)"
                              className={ga4ReportFormErrors.emailRecipients ? "border-red-500 focus-visible:ring-red-500" : undefined}
                            />
                            {ga4ReportFormErrors.emailRecipients ? (
                              <p className="text-sm text-red-600 dark:text-red-400">{ga4ReportFormErrors.emailRecipients}</p>
                            ) : (
                              <p className="text-sm text-muted-foreground/70">Reports will be automatically generated and sent to these email addresses</p>
                            )}
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            ) : (
              <div className="space-y-6">
                <div>
                  <h3 className="text-lg font-bold text-foreground mb-2">Custom Report</h3>
                  <p className="text-sm text-muted-foreground/70">
                    Choose which GA4 sections to include in your PDF.
                  </p>
                </div>

                <div className="border rounded-lg p-4 border-border">
                  <div className="text-sm font-medium text-foreground/80/60 mb-3">Sections</div>
                  <div className="space-y-4 text-sm">
                    {[
                      { key: "overview", label: "Overview", subsections: [
                        ["summary", "Summary"],
                        ["financial", "Revenue & Financial"],
                        ["campaignBreakdown", "Campaign Breakdown"],
                        ["landingPages", "Landing Pages"],
                        ["conversionEvents", "Conversion Events"],
                      ] as Array<[string, string]> },
                      { key: "kpis", label: "KPIs", subsections: [] as Array<[string, string]> },
                      { key: "benchmarks", label: "Benchmarks", subsections: [] as Array<[string, string]> },
                      { key: "ads", label: "Ad Comparison", subsections: [
                        ["bestWorst", "Highest/Lowest Revenue and Conversion Rate"],
                        ["topCampaigns", "Top Campaigns"],
                        ["revenueBreakdown", "Revenue Breakdown"],
                      ] as Array<[string, string]> },
                      { key: "insights", label: "Insights", subsections: [
                        ["summaryCards", "Executive Financials"],
                        ["trends", "Trends"],
                        ["dataSummary", "Data Summary"],
                        ["actions", "What to investigate next"],
                      ] as Array<[string, string]> },
                    ].map((s) => {
                      const cfg = normalizeCustomReportConfig(ga4ReportForm.configuration);
                      const checked = !!cfg.sections?.[s.key];
                      const subsectionCfg = cfg.subsections?.[s.key] || {};
                      const isExpanded = !!expandedCustomReportSections[s.key];
                      return (
                        <div key={s.key} className="rounded-md border border-border p-3 space-y-2">
                          <button
                            type="button"
                            className={`w-full text-left font-medium ${checked ? "text-foreground" : "text-muted-foreground/80"}`}
                            onClick={() => setExpandedCustomReportSections((p) => ({ ...p, [s.key]: !p[s.key] }))}
                          >
                            {s.label}
                          </button>
                          {isExpanded && (
                            <div className="pl-6 space-y-2">
                              <div className={s.key === "overview" ? "grid grid-cols-2 gap-x-6 gap-y-2 text-sm" : "grid grid-cols-2 gap-2 text-sm"}>
                                {((s.key === "overview")
                                  ? [
                                      [["summary", "Summary"], ["financial", "Revenue & Financial"], ["campaignBreakdown", "Campaign Breakdown"]],
                                      [["landingPages", "Landing Pages"], ["conversionEvents", "Conversion Events"]],
                                    ]
                                  : (s.key === "ads")
                                    ? [
                                        [["bestWorst", "Highest/Lowest Revenue and Conversion Rate"], ["topCampaigns", "Top Campaigns"]],
                                        [["revenueBreakdown", "Revenue Breakdown"]],
                                      ]
                                    : (s.key === "insights")
                                      ? [
                                          [["summaryCards", "Executive Financials"], ["trends", "Trends"]],
                                          [["dataSummary", "Data Summary"], ["actions", "What to investigate next"]],
                                        ]
                                  : [s.subsections]
                                ).map((column, columnIdx) => (
                                  <div key={`${s.key}-col-${columnIdx}`} className="space-y-2">
                                    {column.map(([subKey, subLabel]) => (
                                      <label key={subKey} className="flex items-center gap-2">
                                        <input
                                          type="checkbox"
                                          checked={s.key === "overview" && subKey === "financial"
                                            ? subsectionCfg.revenue === true && subsectionCfg.spend === true && subsectionCfg.performance === true
                                            : subsectionCfg[subKey] === true}
                                          onChange={(e) => {
                                            const nextCfg = normalizeCustomReportConfig(ga4ReportForm.configuration);
                                            nextCfg.subsections[s.key] = s.key === "overview" && subKey === "financial"
                                              ? {
                                                  ...(nextCfg.subsections?.[s.key] || {}),
                                                  revenue: e.target.checked,
                                                  spend: e.target.checked,
                                                  performance: e.target.checked,
                                                }
                                              : { ...(nextCfg.subsections?.[s.key] || {}), [subKey]: e.target.checked };
                                            nextCfg.sections[s.key] = Object.values(nextCfg.subsections[s.key] || {}).some(Boolean);
                                            setGa4ReportForm((p) => ({ ...p, configuration: nextCfg }));
                                          }}
                                        />
                                        {subLabel}
                                      </label>
                                    ))}
                                  </div>
                                ))}
                              </div>
                              {s.key === "kpis" && (
                                <div className="space-y-1">
                                  {(Array.isArray(platformKPIs) ? platformKPIs : []).length === 0 ? (
                                    <p className="text-sm text-muted-foreground pt-2">No KPIs created yet</p>
                                  ) : (
                                    <div className="grid grid-cols-2 gap-2 text-sm">
                                      {(Array.isArray(platformKPIs) ? platformKPIs : []).map((k: any) => {
                                      const cfgKpis = normalizeCustomReportConfig(ga4ReportForm.configuration).selectedKpiIds || [];
                                      const isChecked = cfgKpis.includes(String(k.id));
                                      return (
                                        <label key={String(k.id)} className="flex items-center gap-2">
                                          <input
                                            type="checkbox"
                                            checked={isChecked}
                                            onChange={(e) => {
                                              const nextCfg = normalizeCustomReportConfig(ga4ReportForm.configuration);
                                              const nextIds = new Set((nextCfg.selectedKpiIds || allCustomKpiIds).map(String));
                                              if (e.target.checked) nextIds.add(String(k.id)); else nextIds.delete(String(k.id));
                                              nextCfg.selectedKpiIds = Array.from(nextIds);
                                              nextCfg.subsections.kpis = { ...(nextCfg.subsections?.kpis || {}), items: nextCfg.selectedKpiIds.length > 0 };
                                              nextCfg.sections.kpis = Object.values(nextCfg.subsections.kpis || {}).some(Boolean);
                                              setGa4ReportForm((p) => ({ ...p, configuration: nextCfg }));
                                            }}
                                          />
                                          {String(k.name || k.metric || "KPI")}
                                        </label>
                                      );
                                      })}
                                    </div>
                                  )}
                                </div>
                              )}
                              {s.key === "benchmarks" && (
                                <div className="space-y-1">
                                  {(Array.isArray(benchmarks) ? benchmarks : []).length === 0 ? (
                                    <p className="text-sm text-muted-foreground pt-2">No Benchmarks created yet</p>
                                  ) : (
                                    <div className="grid grid-cols-2 gap-2 text-sm">
                                      {(Array.isArray(benchmarks) ? benchmarks : []).map((b: any) => {
                                      const cfgBenchmarks = normalizeCustomReportConfig(ga4ReportForm.configuration).selectedBenchmarkIds || [];
                                      const isChecked = cfgBenchmarks.includes(String(b.id));
                                      return (
                                        <label key={String(b.id)} className="flex items-center gap-2">
                                          <input
                                            type="checkbox"
                                            checked={isChecked}
                                            onChange={(e) => {
                                              const nextCfg = normalizeCustomReportConfig(ga4ReportForm.configuration);
                                              const nextIds = new Set((nextCfg.selectedBenchmarkIds || allCustomBenchmarkIds).map(String));
                                              if (e.target.checked) nextIds.add(String(b.id)); else nextIds.delete(String(b.id));
                                              nextCfg.selectedBenchmarkIds = Array.from(nextIds);
                                              nextCfg.subsections.benchmarks = { ...(nextCfg.subsections?.benchmarks || {}), items: nextCfg.selectedBenchmarkIds.length > 0 };
                                              nextCfg.sections.benchmarks = Object.values(nextCfg.subsections.benchmarks || {}).some(Boolean);
                                              setGa4ReportForm((p) => ({ ...p, configuration: nextCfg }));
                                            }}
                                          />
                                          {String(b.name || b.metric || "Benchmark")}
                                        </label>
                                      );
                                      })}
                                    </div>
                                  )}
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* Schedule Automated Reports for Custom */}
                <div className="pt-4 border-t">
                  <div className="flex items-center gap-2 mb-4">
                    <Checkbox
                      id="ga4-custom-schedule-reports"
                      checked={ga4ReportForm.scheduleEnabled}
                      onCheckedChange={(checked) => {
                        const enabled = checked as boolean;
                        setGa4ReportForm((p) => ({ ...p, scheduleEnabled: enabled }));
                        if (!enabled) setGa4ReportFormErrors({});
                      }}
                    />
                    <Label htmlFor="ga4-custom-schedule-reports" className="text-base font-semibold cursor-pointer">
                      Schedule Automated Reports
                    </Label>
                  </div>

                  <div className="space-y-4 pl-6">
                    <div className="space-y-2">
                      <Label htmlFor="ga4-custom-report-name">Report Name</Label>
                      <Input
                        id="ga4-custom-report-name"
                        value={ga4ReportForm.name}
                        onChange={(e) => setGa4ReportForm((p) => ({ ...p, name: e.target.value }))}
                        placeholder="Enter report name"
                      />
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="ga4-custom-report-description">Description (Optional)</Label>
                      <Textarea
                        id="ga4-custom-report-description"
                        value={ga4ReportForm.description}
                        onChange={(e) => setGa4ReportForm((p) => ({ ...p, description: e.target.value }))}
                        placeholder="Add a description for this report"
                        rows={2}
                      />
                    </div>

                    {ga4ReportForm.scheduleEnabled && (
                      <div className="space-y-4">
                        <div className="space-y-2">
                          <Label>Frequency</Label>
                          <Select value={ga4ReportForm.scheduleFrequency} onValueChange={(value) => setGa4ReportForm((p) => ({ ...p, scheduleFrequency: value }))}>
                            <SelectTrigger><SelectValue /></SelectTrigger>
                            <SelectContent>
                              <SelectItem value="daily">Daily</SelectItem>
                              <SelectItem value="weekly">Weekly</SelectItem>
                              <SelectItem value="monthly">Monthly</SelectItem>
                              <SelectItem value="quarterly">Quarterly</SelectItem>
                            </SelectContent>
                          </Select>
                        </div>

                        {ga4ReportForm.scheduleFrequency === "weekly" && (
                          <div className="space-y-2">
                            <Label>Day of Week</Label>
                            <Select value={ga4ReportForm.scheduleDayOfWeek} onValueChange={(value) => setGa4ReportForm((p) => ({ ...p, scheduleDayOfWeek: value }))}>
                              <SelectTrigger><SelectValue /></SelectTrigger>
                              <SelectContent>
                                <SelectItem value="monday">Monday</SelectItem>
                                <SelectItem value="tuesday">Tuesday</SelectItem>
                                <SelectItem value="wednesday">Wednesday</SelectItem>
                                <SelectItem value="thursday">Thursday</SelectItem>
                                <SelectItem value="friday">Friday</SelectItem>
                                <SelectItem value="saturday">Saturday</SelectItem>
                                <SelectItem value="sunday">Sunday</SelectItem>
                              </SelectContent>
                            </Select>
                          </div>
                        )}

                        {ga4ReportForm.scheduleFrequency === "quarterly" && (
                          <div className="space-y-2">
                            <Label>Quarter Timing</Label>
                            <Select value={ga4ReportForm.quarterTiming} onValueChange={(value) => setGa4ReportForm((p) => ({ ...p, quarterTiming: value }))}>
                              <SelectTrigger><SelectValue /></SelectTrigger>
                              <SelectContent>
                                <SelectItem value="end">End of Quarter (Mar, Jun, Sep, Dec)</SelectItem>
                                <SelectItem value="start">Start of Quarter (Jan, Apr, Jul, Oct)</SelectItem>
                              </SelectContent>
                            </Select>
                            <p className="text-xs text-muted-foreground/70">Choose whether to run reports at the start or end of each quarter</p>
                          </div>
                        )}

                        {(ga4ReportForm.scheduleFrequency === "monthly" || ga4ReportForm.scheduleFrequency === "quarterly") && (
                          <div className="space-y-2">
                            <Label>Day of Month</Label>
                            <Select value={ga4ReportForm.scheduleDayOfMonth} onValueChange={(value) => setGa4ReportForm((p) => ({ ...p, scheduleDayOfMonth: value }))}>
                              <SelectTrigger><SelectValue /></SelectTrigger>
                              <SelectContent className="max-h-[300px]">
                                {ga4ReportForm.scheduleFrequency === "quarterly" ? (
                                  <>
                                    <SelectItem value="first">First day of month</SelectItem>
                                    <SelectItem value="last">Last day of month</SelectItem>
                                    <SelectItem value="15">Mid-month (15th)</SelectItem>
                                  </>
                                ) : (
                                  <>
                                    <SelectItem value="first">1st (First day of month)</SelectItem>
                                    <SelectItem value="last">Last day of month</SelectItem>
                                    <SelectItem value="15">15th (Mid-month)</SelectItem>
                                    <div className="border-t my-1"></div>
                                    <div className="px-2 py-1.5 text-xs font-semibold text-muted-foreground/70">Specific Days</div>
                                    {Array.from({ length: 31 }, (_, i) => i + 1).map((day) => {
                                      const suffix = getOrdinalSuffix(day);
                                      const isCommon = [1, 5, 10, 15, 20, 25].includes(day);
                                      return (
                                        <SelectItem key={day} value={day.toString()} className={isCommon ? "font-medium" : ""}>
                                          {day}{suffix} {isCommon && "⭐"}
                                        </SelectItem>
                                      );
                                    })}
                                  </>
                                )}
                              </SelectContent>
                            </Select>
                            <p className="text-xs text-muted-foreground/70">
                              {ga4ReportForm.scheduleFrequency === "quarterly"
                                ? "Quarterly reports typically run at the start, end, or middle of the quarter month"
                                : "For months with fewer days, the report will run on the last available day"}
                            </p>
                          </div>
                        )}

                        <div className="space-y-2">
                          <Label>Time</Label>
                          <Select value={ga4ReportForm.scheduleTime} onValueChange={(value) => setGa4ReportForm((p) => ({ ...p, scheduleTime: value }))}>
                            <SelectTrigger><SelectValue /></SelectTrigger>
                            <SelectContent>
                              {GA4_SCHEDULE_HOUR_OPTIONS.map((option) => {
                                const value = from24HourTo12Hour(option.label);
                                return <SelectItem key={option.value} value={value}>{value}</SelectItem>;
                              })}
                            </SelectContent>
                          </Select>
                          {userTimeZone && (
                            <p className="text-sm text-muted-foreground/70">All times are in your time zone: {getTimeZoneDisplay()}</p>
                          )}
                        </div>

                        <div className="space-y-2">
                          <Label>Email Recipients{ga4ReportForm.scheduleEnabled ? " *" : ""}</Label>
                          <Input
                            value={ga4ReportForm.emailRecipients}
                            onChange={(e) => {
                              const v = e.target.value;
                              setGa4ReportForm((p) => ({ ...p, emailRecipients: v }));
                              if (ga4ReportFormErrors.emailRecipients && String(v || "").trim()) {
                                setGa4ReportFormErrors((prev) => ({ ...prev, emailRecipients: undefined }));
                              }
                            }}
                            placeholder="Enter email addresses (comma-separated)"
                            className={ga4ReportFormErrors.emailRecipients ? "border-red-500 focus-visible:ring-red-500" : undefined}
                          />
                          {ga4ReportFormErrors.emailRecipients ? (
                            <p className="text-sm text-red-600 dark:text-red-400">{ga4ReportFormErrors.emailRecipients}</p>
                          ) : (
                            <p className="text-sm text-muted-foreground/70">Reports will be automatically generated and sent to these email addresses</p>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            )}

            {/* Action Buttons */}
            <div className="flex items-center justify-between pt-6 border-t mt-6">
              <Button
                variant="outline"
                onClick={() => {
                  setShowGA4ReportModal(false);
                  setGa4ReportModalStep("standard");
                  setEditingGA4ReportId(null);
                  setGa4ReportEditInitialSignature(null);
                  setGa4ReportForm({
                    name: "",
                    description: "",
                    reportType: "",
                    configuration: { sections: { overview: false, kpis: false, benchmarks: false, ads: false, insights: false } },
                    scheduleEnabled: false,
                    scheduleFrequency: "daily",
                    scheduleDayOfWeek: "monday",
                    scheduleDayOfMonth: "first",
                    quarterTiming: "end",
                    scheduleTime: "9:00 AM",
                    emailRecipients: "",
                    status: "active",
                  });
                  setExpandedCustomReportSections({});
                  setGa4ReportFormErrors({});
                }}
              >
                Cancel
              </Button>

              <div className="flex items-center gap-2">
                <Button
                  disabled={isGA4ReportSubmitDisabled}
                  aria-busy={!ga4ReportForm.scheduleEnabled && !editingGA4ReportId && ga4PublicationDisplayPending}
                  title={!ga4ReportForm.scheduleEnabled && !editingGA4ReportId && (ga4PublicationDisplayPending || ga4PublicationDisplayFailed || isGA4OverviewReportDetailBlocked(ga4ReportForm.reportType, ga4ReportForm.configuration)) ? "Download becomes available automatically after the data checks succeed." : undefined}
                  onClick={async () => {
                    if (ga4ReportForm.scheduleEnabled) {
                      // Scheduled report: validate, save to library
                      if (!validateGA4ScheduledReportFields()) return;
                      const payload = buildGA4ReportPayload();
                      if (!String(payload.name || "").trim()) {
                        toast({ title: "Report name is required", variant: "destructive" });
                        return;
                      }
                      if (editingGA4ReportId) {
                        updateGA4ReportMutation.mutate({ reportId: editingGA4ReportId, payload });
                      } else {
                        createGA4ReportMutation.mutate(payload);
                      }
                    } else if (editingGA4ReportId) {
                      // Editing an existing scheduled report
                      const payload = buildGA4ReportPayload();
                      if (!String(payload.name || "").trim()) {
                        toast({ title: "Report name is required", variant: "destructive" });
                        return;
                      }
                      updateGA4ReportMutation.mutate({ reportId: editingGA4ReportId, payload });
                    } else {
                      // Generate and download immediately (don't save to library)
                      if (ga4ReportForm.reportType === "custom" && !Object.values(normalizeCustomReportConfig(ga4ReportForm.configuration).sections || {}).some(Boolean)) {
                        toast({ title: "Select at least one custom report section", variant: "destructive" });
                        return;
                      }
                      try {
                        const downloaded = await downloadGA4Report({
                          reportType: ga4ReportForm.reportType || "overview",
                          configuration: {
                            ...ga4ReportForm.configuration,
                            ...((ga4ReportForm.reportType === "ads" || (ga4ReportForm.reportType === "custom" && ga4ReportForm.configuration?.sections?.ads === true))
                              ? { adComparisonMetric }
                              : {}),
                          },
                          reportName: ga4ReportForm.name || undefined,
                        });
                        if (downloaded !== false) setShowGA4ReportModal(false);
                      } catch (error: any) {
                        toast({
                          title: "Failed to generate report",
                          description: error?.message || "An unexpected error occurred",
                          variant: "destructive",
                        });
                      }
                    }
                  }}
                  className="gap-2"
                >
                  {createGA4ReportMutation.isPending || updateGA4ReportMutation.isPending ? (
                    editingGA4ReportId ? "Updating..." : "Creating..."
                  ) : editingGA4ReportId ? (
                    "Update Report"
                  ) : ga4ReportForm.scheduleEnabled ? (
                    "Schedule Report"
                  ) : (
                    <>
                      <Download className="w-4 h-4" />
                      Generate & Download Report
                    </>
                  )}
                </Button>
              </div>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* Delete Report Confirmation */}
      <AlertDialog open={deleteGA4ReportId !== null} onOpenChange={() => setDeleteGA4ReportId(null)}>
        <AlertDialogContent className="bg-card border-border">
          <AlertDialogHeader>
            <AlertDialogTitle className="text-foreground">Delete Report</AlertDialogTitle>
            <AlertDialogDescription className="text-muted-foreground/70">
              Are you sure you want to delete this report? This action cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel onClick={() => setDeleteGA4ReportId(null)}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                if (!deleteGA4ReportId) return;
                deleteGA4ReportMutation.mutate(deleteGA4ReportId);
                setDeleteGA4ReportId(null);
              }}
              disabled={deleteGA4ReportMutation.isPending}
              className="bg-red-600 text-white hover:bg-red-700 dark:bg-red-600 dark:hover:bg-red-700"
            >
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
