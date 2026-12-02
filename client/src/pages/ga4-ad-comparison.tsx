import { formatConversionCredit } from "@shared/metric-math";
/**
 * GA4 Ad Comparison Tab
 * Extracted component for comparing campaign performance metrics.
 * Follows the same pattern as other platform comparison views.
 */
import { memo, useMemo } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Trophy, Zap, ArrowDown, Info } from "lucide-react";
import { Tooltip as UITooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { formatPct } from "@shared/metric-math";
import { formatGA4AdComparisonCardPct, selectGA4AdComparisonLeaderCards } from "@shared/ga4-ad-comparison-cards";
import {
  BarChart, Bar, XAxis, YAxis, CartesianGrid, ResponsiveContainer, Tooltip, Legend,
} from "recharts";

interface CampaignAgg {
  name: string;
  sessions: number;
  users: number;
  conversions: number;
  revenue: number;
  rankingRevenue?: number;
  conversionRate: number;
  revenuePerSession: number;
}

interface GA4AdComparisonProps {
  campaignBreakdownAgg: CampaignAgg[];
  nativeRevenue?: number;
  nativeCampaignRevenueRows?: Array<Pick<CampaignAgg, "name" | "revenue">>;
  chartCampaignRows: CampaignAgg[];
  unitsSoldRankings?: Array<{ title: string; units: number; names: string[] }>;
  chartRevenue?: number;
  chartUsers?: number | null;
  chartSessions?: number | null;
  chartConversionRate?: number | null;
  breakdownLoading: boolean;
  breakdownUnavailable?: boolean;
  breakdownStale?: boolean;
  chartBreakdownLoading: boolean;
  chartBreakdownUnavailable: boolean;
  chartBreakdownStale: boolean;
  comparisonStartDate?: string;
  comparisonEndDate?: string;
  revenueState?: 'loading' | 'ready' | 'stale' | 'unavailable';
  selectedMetric: string;
  onMetricChange: (metric: string) => void;
  formatNumber: (n: number) => string;
  formatMoney: (n: number) => string;
  revenueDisplaySources?: Array<{ sourceId: string; displayName: string; sourceType: string; revenue: number | null; mappingConfig?: any; materializedRevenueStatus?: 'available' | 'unavailable' }>;
}

const METRIC_OPTIONS = [
  { value: "sessions", label: "Sessions" },
  { value: "users", label: "Users" },
  { value: "conversions", label: "Conversions" },
  { value: "revenue", label: "Revenue" },
  { value: "conversionRate", label: "Conversion Rate" },
] as const;

const METRIC_LABELS: Record<string, string> = {
  sessions: "Sessions",
  users: "Users",
  conversions: "Conversions",
  revenue: "Revenue",
  conversionRate: "Conversion Rate",
};

function GA4AdComparison({
  campaignBreakdownAgg,
  nativeRevenue,
  nativeCampaignRevenueRows,
  chartCampaignRows,
  unitsSoldRankings = [],
  chartRevenue,
  chartUsers,
  chartSessions,
  chartConversionRate,
  breakdownLoading,
  breakdownUnavailable = false,
  breakdownStale = false,
  chartBreakdownLoading,
  chartBreakdownUnavailable,
  chartBreakdownStale,
  comparisonStartDate = "",
  comparisonEndDate = "",
  revenueState = 'ready',
  selectedMetric,
  onMetricChange,
  formatNumber,
  formatMoney,
  revenueDisplaySources = [],
}: GA4AdComparisonProps) {
  const ga4Revenue = useMemo(() => nativeRevenue ?? campaignBreakdownAgg.reduce((s, c) => s + c.revenue, 0), [nativeRevenue, campaignBreakdownAgg]);
  const ga4RevenueForBreakdown = Number(ga4Revenue.toFixed(2));
  const visibleRevenueDisplaySources = useMemo(
    () => revenueDisplaySources.filter((source) => (
      source.materializedRevenueStatus === 'unavailable'
      || source.revenue == null
      || Number(source.revenue) !== 0
    )),
    [revenueDisplaySources],
  );
  const revenueBreakdownTotalAvailable = (
    revenueState === 'ready' || revenueState === 'stale'
  ) && revenueDisplaySources.every((source) => (
    source.materializedRevenueStatus !== 'unavailable'
    && source.revenue != null
    && Number.isFinite(Number(source.revenue))
  ));
  const revenueBreakdownTotal = Number((ga4RevenueForBreakdown + revenueDisplaySources.reduce(
    (sum, source) => sum + (Number.isFinite(Number(source.revenue)) ? Number(source.revenue) : 0),
    0,
  )).toFixed(2));
  const chartSummaryRows = useMemo(() => {
    const byName = new Map<string, CampaignAgg>();
    for (const row of chartCampaignRows) {
      const key = row.name.toLocaleLowerCase("en-US");
      const current = byName.get(key) || { ...row, sessions: 0, users: 0, conversions: 0, revenue: 0, rankingRevenue: 0, revenuePerSession: 0 };
      current.sessions += row.sessions;
      current.users = row.users;
      current.conversions += row.conversions;
      current.revenue += row.revenue;
      current.rankingRevenue! += row.rankingRevenue ?? row.revenue;
      byName.set(key, current);
    }
    return Array.from(byName.values()).map((row) => ({
      ...row,
      conversionRate: row.conversionRate ?? Number.NaN,
      revenuePerSession: row.sessions > 0 ? row.revenue / row.sessions : 0,
    }));
  }, [chartCampaignRows]);

  const sortedByMetric = useMemo(() => {
    return [...chartSummaryRows].sort((a, b) => {
      const av = Number((a as any)[selectedMetric] || 0);
      const bv = Number((b as any)[selectedMetric] || 0);
      return (bv - av)
        || a.name.localeCompare(b.name, "en", { sensitivity: "base" })
        || a.name.localeCompare(b.name, "en", { sensitivity: "variant" });
    });
  }, [chartSummaryRows, selectedMetric]);

  const chartRows = useMemo(() => {
    return sortedByMetric;
  }, [sortedByMetric]);

  const chartData = useMemo(() => {
    return chartRows.slice(0, 10).map(c => ({
      name: c.name.length > 30 ? c.name.slice(0, 28) + "..." : c.name,
      fullName: c.name,
      value: Number((c as any)[selectedMetric]),
    }));
  }, [chartRows, selectedMetric]);

  const { rankings } = useMemo(() => {
    return selectGA4AdComparisonLeaderCards(chartSummaryRows, selectedMetric);
  }, [chartSummaryRows, selectedMetric]);

  const fmtMetricValue = (metric: string, value: number) => {
    if ((metric === "users" || metric === "conversionRate") && !Number.isFinite(value)) return "Unavailable";
    if (metric === "revenue") return formatMoney(value);
    if (metric === "conversionRate") return `${formatPct(value)}`;
    if (metric === "conversions") return formatConversionCredit(value);
    return formatNumber(value);
  };

  const fmtCardMetricValue = (metric: string, value: number) => {
    if (metric === "conversionRate") return formatGA4AdComparisonCardPct(value);
    return fmtMetricValue(metric, value);
  };

  const totalMetric = useMemo(() => {
    if (selectedMetric === "users") return chartUsers ?? Number.NaN;
    if (selectedMetric === "sessions" && chartSessions != null) return chartSessions;
    if (selectedMetric === "revenue" && chartRevenue !== undefined) return chartRevenue;
    if (selectedMetric === "conversionRate") {
      return chartConversionRate ?? Number.NaN;
    }
    return sortedByMetric.reduce((sum, c) => sum + Number((c as any)[selectedMetric] || 0), 0);
  }, [sortedByMetric, selectedMetric, chartRevenue, chartUsers, chartSessions, chartConversionRate]);

  const summaryMetricLabel = selectedMetric === "revenue"
    ? "Campaign Breakdown Revenue"
    : selectedMetric === "conversionRate"
      ? "Overall Conversion Rate"
      : `Total ${METRIC_LABELS[selectedMetric] || selectedMetric}`;

  if (breakdownLoading && campaignBreakdownAgg.length === 0 && chartBreakdownLoading && chartCampaignRows.length === 0) {
    return (
      <div className="space-y-6">
        {[...Array(3)].map((_, i) => (
          <div key={i} className="h-32 bg-muted rounded animate-pulse" />
        ))}
      </div>
    );
  }

  if (breakdownUnavailable && chartBreakdownUnavailable && !chartBreakdownLoading) {
    return (
      <Card>
        <CardContent className="p-8 text-center">
          <p className="text-destructive">
            Campaign Comparison is unavailable because the campaign breakdown could not be verified. Refresh the page to try again.
          </p>
        </CardContent>
      </Card>
    );
  }

  if (campaignBreakdownAgg.length === 0 && chartCampaignRows.length === 0 && !chartBreakdownLoading) {
    return (
      <Card>
        <CardContent className="p-8 text-center">
          <p className="text-muted-foreground/70">
            No campaign data available. Ensure your GA4 property has UTM campaign tracking configured.
          </p>
        </CardContent>
      </Card>
    );
  }

  return (
    <TooltipProvider>
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col gap-4 md:grid md:grid-cols-3 md:items-end">
        <div className="md:col-span-2">
          <h3 className="text-lg font-semibold text-foreground">Campaign Comparison</h3>
          <p className="text-sm text-muted-foreground/70">
            {selectedMetric === "revenue"
              ? "Revenue matches GA4 Overview Campaign Breakdown"
              : comparisonStartDate && comparisonEndDate
              ? "Compare GA4 campaigns"
              : "Compare performance across your GA4 campaigns"}
          </p>
        </div>
      </div>

      {breakdownStale && (
        <Card className="border-amber-300 dark:border-amber-700">
          <CardContent className="p-4 text-sm text-amber-800 dark:text-amber-200">
            Showing the last verified campaign breakdown. The latest refresh failed.
          </CardContent>
        </Card>
      )}

      {/* Performance Rankings */}
      {!chartBreakdownUnavailable && chartSummaryRows.length >= 2 && (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4" data-testid="campaign-comparison-rankings">
          {rankings.map((ranking, index) => {
            const names = ranking.leaders.map(row => row.name).join(", ");
            const label = names ? names + (ranking.leaders.length > 1 ? " (tie)" : "") : ranking.unavailableReason;
            const leader = ranking.leaders[0];
            const Icon = index === 0 ? Trophy : index === 1 ? Zap : ArrowDown;
            const color = index === 0 ? "text-emerald-700 dark:text-emerald-300" : index === 1 ? "text-blue-700 dark:text-blue-300" : "text-amber-700 dark:text-amber-300";
            return (
              <Card key={ranking.title} data-testid="comparison-ranking-card">
                <CardContent className="p-5">
                  <div className={"flex items-center gap-2 mb-2 " + color}>
                    <Icon className="w-5 h-5 shrink-0" />
                    <span className="text-sm font-medium">{ranking.title}</span>
                  </div>
                  <div className="font-semibold text-foreground truncate" title={label}>{label}</div>
                  <div className="text-sm text-muted-foreground/70 mt-1">
                    {leader ? <>{fmtCardMetricValue(ranking.metric, Number(leader[ranking.metric]))}{ranking.metric === "revenue" ? " revenue" : ranking.leaders.length === 1 ? " · " + formatNumber(leader.sessions) + " sessions" : " conversion rate"}</> : "Comparison unavailable"}
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}

      {!chartBreakdownUnavailable && chartSummaryRows.length >= 2 && unitsSoldRankings.length === 2 && (
        <div className="grid gap-4 md:grid-cols-2" data-testid="campaign-comparison-units">
          {unitsSoldRankings.map((ranking, index) => {
            const Icon = index === 0 ? Trophy : ArrowDown;
            const label = ranking.names.join(", ") + (ranking.names.length > 1 ? " (tie)" : "");
            return <Card key={ranking.title} data-testid="comparison-units-card">
              <CardContent className="p-5">
                <div className={"flex items-center gap-2 mb-2 " + (index === 0 ? "text-emerald-700 dark:text-emerald-300" : "text-amber-700 dark:text-amber-300")}>
                  <Icon className="w-5 h-5 shrink-0" />
                  <span className="text-sm font-medium">{ranking.title}</span>
                </div>
                <div className="font-semibold text-foreground truncate" title={label}>{label}</div>
                <div className="text-sm text-muted-foreground/70 mt-1">{formatNumber(ranking.units)} {ranking.units === 1 ? "unit sold" : "units sold"}</div>
                <div className="text-xs text-muted-foreground/70 mt-1">GA4 items purchased · attributed by session campaign</div>
              </CardContent>
            </Card>;
          })}
        </div>
      )}

      <div className="w-full sm:max-w-[280px]">
        <Select value={selectedMetric} onValueChange={onMetricChange}>
          <SelectTrigger className="h-9"><SelectValue placeholder="Sort by metric" /></SelectTrigger>
          <SelectContent data-ga4-ad-comparison-metric-select>
            {METRIC_OPTIONS.map(opt => (
              <SelectItem key={opt.value} value={opt.value}>{opt.label} (High to Low)</SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      {chartBreakdownStale && !chartBreakdownUnavailable && (
        <p className="text-sm text-amber-700">Showing the last verified GA4 Overview Campaign Breakdown values.</p>
      )}
      {chartBreakdownLoading && chartSummaryRows.length === 0 ? (
        <div className="h-80 bg-muted rounded animate-pulse" />
      ) : chartBreakdownUnavailable || (["users", "conversionRate"].includes(selectedMetric) && chartSummaryRows.some(row => !Number.isFinite(row[selectedMetric as "users" | "conversionRate"]))) ? (
        <Card><CardContent className="p-8 text-center text-destructive">GA4 Overview Campaign Breakdown is unavailable.</CardContent></Card>
      ) : chartSummaryRows.length === 0 ? (
        <Card><CardContent className="p-8 text-center text-muted-foreground">No GA4 Overview Campaign Breakdown rows available.</CardContent></Card>
      ) : <>
      {/* Bar chart */}
      <Card>
        <CardHeader>
          <CardTitle className="text-lg">Top Campaigns by {METRIC_LABELS[selectedMetric] || selectedMetric}</CardTitle>
          <CardDescription>
            Up to 10 campaigns sorted by {METRIC_LABELS[selectedMetric] || selectedMetric}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="h-80">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={chartData} layout="vertical" margin={{ left: 10, right: 20 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" />
                <XAxis type="number" stroke="#64748b" fontSize={11} tickFormatter={(v) => fmtMetricValue(selectedMetric, v)} />
                <YAxis type="category" dataKey="name" stroke="#64748b" fontSize={11} width={180} tick={{ fontSize: 11 }} />
                <Tooltip
                  formatter={(value: any) => [fmtMetricValue(selectedMetric, Number(value || 0)), METRIC_LABELS[selectedMetric] || selectedMetric]}
                  labelFormatter={(_label, payload) => String((payload?.[0]?.payload as any)?.fullName || "")}
                />
                <Bar dataKey="value" fill="#3b82f6" radius={[0, 4, 4, 0]} name={METRIC_LABELS[selectedMetric] || selectedMetric} isAnimationActive={false} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </CardContent>
      </Card>

      </>}

      {breakdownUnavailable ? (
        <Card><CardContent className="p-8 text-center text-destructive">Native Campaign Comparison detail is unavailable.</CardContent></Card>
      ) : breakdownLoading && campaignBreakdownAgg.length === 0 ? (
        <Card aria-busy="true">
          <CardHeader className="pb-2">
            <CardTitle className="text-lg">Revenue Breakdown</CardTitle>
            <CardDescription>
              GA4 revenue uses the property imported dates. Imported sources show confirmed values through the saved financial reporting date.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <div className="h-24 border rounded-md bg-muted/40 animate-pulse" />
          </CardContent>
        </Card>
      ) : campaignBreakdownAgg.length === 0 ? (
        <Card><CardContent className="p-8 text-center text-muted-foreground">No native Campaign Comparison detail available.</CardContent></Card>
      ) : <>
      {/* Revenue Breakdown sub-table */}
      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-lg">Revenue Breakdown</CardTitle>
          <CardDescription>
            {nativeCampaignRevenueRows ? `GA4 revenue by campaign: ${comparisonStartDate} → ${comparisonEndDate}.` : "GA4 revenue uses the property imported dates."} Imported sources show confirmed values through the saved financial reporting date.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="overflow-hidden border rounded-md">
            <table className="w-full text-sm">
              <thead className="bg-muted border-b">
                <tr>
                  <th className="text-left font-medium px-3 py-2">Source / Campaign</th>
                  <th className="text-right font-medium px-3 py-2">Amount</th>
                </tr>
              </thead>
              <tbody>
                <tr className="border-b">
                  <td className="px-3 py-2 text-foreground">GA4 Revenue</td>
                  <td className="px-3 py-2 text-right tabular-nums">{formatMoney(ga4RevenueForBreakdown)}</td>
                </tr>
                {nativeCampaignRevenueRows ? nativeCampaignRevenueRows.map((campaign) => (
                  <tr key={campaign.name} className="border-b" data-testid="ga4-campaign-revenue-row">
                    <td className="pl-7 pr-3 py-2 text-muted-foreground">{campaign.name}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{formatMoney(campaign.revenue)}</td>
                  </tr>
                )) : <tr><td colSpan={2} className="px-3 py-2 text-muted-foreground text-xs">Per-campaign GA4 revenue is unavailable for these imported dates.</td></tr>}
                {(revenueState === 'ready' || revenueState === 'stale') && visibleRevenueDisplaySources.map((s) => (
                    <tr key={s.sourceId} className="border-b">
                      <td className="px-3 py-2 text-foreground">{s.displayName || s.sourceType}</td>
                      <td className="px-3 py-2 text-right tabular-nums">
                        {s.materializedRevenueStatus === 'unavailable' || s.revenue == null
                          ? <span className="text-destructive text-xs">Unavailable</span>
                          : formatMoney(Number(s.revenue))}
                      </td>
                    </tr>
                ))}
                {revenueState === 'unavailable' && (
                  <tr>
                    <td colSpan={2} className="px-3 py-2 text-center text-destructive text-xs">Imported revenue provenance is unavailable.</td>
                  </tr>
                )}
                {revenueState === 'loading' && (
                  <tr>
                    <td colSpan={2} className="px-3 py-2 text-center text-muted-foreground text-xs">Imported revenue provenance is loading.</td>
                  </tr>
                )}
                {revenueState === 'ready' && visibleRevenueDisplaySources.length === 0 && (
                  <tr>
                    <td colSpan={2} className="px-3 py-2 text-center text-muted-foreground text-xs italic">No additional revenue sources</td>
                  </tr>
                )}
                {revenueState === 'stale' && (
                  <tr>
                    <td colSpan={2} className="px-3 py-2 text-center text-amber-700 dark:text-amber-300 text-xs">Imported source amounts are last-good values; the latest refresh failed.</td>
                  </tr>
                )}
                <tr className="border-t-2 bg-muted/40 font-semibold">
                  <td className="px-3 py-2 text-foreground">TOTAL</td>
                  <td className="px-3 py-2 text-right tabular-nums">
                    {revenueBreakdownTotalAvailable
                      ? formatMoney(revenueBreakdownTotal)
                      : <span className="text-destructive text-xs">Unavailable</span>}
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>
      </>}
    </div>
    </TooltipProvider>
  );
}

export default memo(GA4AdComparison);
