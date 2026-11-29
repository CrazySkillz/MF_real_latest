import React from 'react';
import { readFileSync } from 'node:fs';
import ts from 'typescript';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, it, expect, vi } from 'vitest';
import GA4AdComparison from '../client/src/pages/ga4-ad-comparison';
import { getGA4PeriodTraffic, getGA4DistinctUsers } from '../shared/ga4-traffic-window';
import { roundGA4CampaignRevenueForDisplay } from '../shared/ga4-campaign-breakdown';
import { selectGA4AdComparisonLeaderCards } from '../shared/ga4-ad-comparison-cards';

vi.mock('@/components/ui/card', async () => { const R = await import('react'), wrap = ({ children }: any) => R.createElement('div', null, children); return { Card: wrap, CardContent: wrap, CardDescription: wrap, CardHeader: wrap, CardTitle: wrap }; });
vi.mock('@/components/ui/select', async () => { const R = await import('react'), wrap = ({ children }: any) => R.createElement('div', null, children); return { Select: wrap, SelectContent: wrap, SelectItem: wrap, SelectTrigger: wrap, SelectValue: wrap }; });
vi.mock('@/components/ui/tooltip', async () => { const R = await import('react'), wrap = ({ children }: any) => R.createElement('div', null, children); return { TooltipProvider: wrap, Tooltip: wrap, TooltipContent: wrap, TooltipTrigger: wrap }; });
vi.mock('recharts', async () => { const R = await import('react'), wrap = ({ children }: any) => R.createElement('div', null, children), empty = () => null; return { ResponsiveContainer: wrap, BarChart: ({ data }: any) => R.createElement('pre', null, JSON.stringify(data)), CartesianGrid: empty, XAxis: empty, YAxis: empty, Tooltip: empty, Bar: empty }; });

// Execute production transforms instead of duplicating their aggregation logic.
const page = ts.createSourceFile('page.tsx', readFileSync('client/src/pages/ga4-metrics.tsx', 'utf8'), ts.ScriptTarget.Latest, true);
function expression(name: string, bindings: any, callback = false) {
  let text = '';
  function visit(node: ts.Node) {
    if (ts.isVariableDeclaration(node) && node.name.getText(page) === name) text = (callback ? (node.initializer as ts.CallExpression).arguments[0] : node.initializer!).getText(page);
    ts.forEachChild(node, visit);
  }
  visit(page); expect(text, name).not.toBe('');
  return new Function(...Object.keys(bindings), ts.transpileModule(`return (${text})${callback ? '()' : ''};`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText)(...Object.values(bindings));
}
const row = (name: string, revenue = 0) => ({ name, sessions: 10, users: 2, conversions: 1, revenue, unroundedRevenue: revenue, conversionRate: 10, revenuePerSession: revenue / 10 });
function render(rows: any[], options: any = {}) {
  return renderToStaticMarkup(React.createElement(GA4AdComparison, { campaignBreakdownAgg: rows, chartCampaignRows: rows, breakdownLoading: false, chartBreakdownLoading: false, chartBreakdownUnavailable: false, chartBreakdownStale: false, revenueState: 'ready', revenueDisplaySources: [], selectedMetric: 'sessions', onMetricChange: () => {}, formatNumber: String, formatMoney: (v: number) => 'EUR ' + v.toFixed(2), ...options }));
}

describe('Campaign Comparison unavailable values and source cache boundaries', () => {
  it('does not turn absent exact period rates into a zero conversion-rate chart', () => {
    const ga4Breakdown = { startDate: '2025-11-20', endDate: '2026-11-29', rows: [{ campaign: 'A', sessions: 10, revenue: 10, sessionKeyEventRate: 0.1 }, { campaign: 'B', sessions: 10, revenue: 0, sessionKeyEventRate: 0 }], meta: {} };
    const rows = expression('campaignBreakdownAgg', { ga4Breakdown, getGA4PeriodTraffic, getGA4DistinctUsers, importedGA4CampaignNames: new Set(['a', 'b']), normalizeCampaignKey: (s: string) => s.toLowerCase() }, true);
    expect(rows.every((r: any) => Number.isNaN(r.conversionRate))).toBe(true);
    const html = render(rows, { selectedMetric: 'conversionRate' });
    expect(html).toContain('Campaign Breakdown is unavailable');
    expect(html).not.toContain('Top Campaigns by Conversion Rate');
    expect(html).not.toContain('&quot;value&quot;:0');
    expect(render(rows, { selectedMetric: 'sessions' })).toContain('Top Campaigns by Sessions');
  });
  it.each([NaN, Infinity, undefined, null])('withholds a chart with an invalid rate (%s)', conversionRate => {
    expect(render([{ ...row('A'), conversionRate }, row('B')], { selectedMetric: 'conversionRate' })).not.toContain('Top Campaigns by Conversion Rate');
  });
  it('keeps a verified zero rate visible as zero', () => {
    const html = render([{ ...row('A'), conversionRate: 0 }, { ...row('B'), conversionRate: 0 }], { selectedMetric: 'conversionRate' });
    expect(html).toContain('Top Campaigns by Conversion Rate');
    expect(html.match(/&quot;value&quot;:0/g)).toHaveLength(2);
  });
  it.each(['removed', 'inactive', 'active', 'unknown'])('reconciles cached revenue against %s definitions without changing saved data', state => {
    const definition = { id: 'old', sourceType: 'csv', isActive: state !== 'inactive' };
    const revenueSourcesResp = state === 'unknown' ? undefined : { sources: state === 'removed' ? [] : [definition] };
    const revenueBreakdownResp = { sources: [{ sourceId: 'old', sourceType: 'csv', displayName: 'Existing source', revenue: 100 }], endDate: '2026-11-28' };
    const before = JSON.stringify({ revenueSourcesResp, revenueBreakdownResp });
    const sources = expression('revenueDisplaySources', { revenueSourcesResp, revenueBreakdownResp, financialDailySnapshotResp: undefined }, true);
    const expected = ['active', 'unknown'].includes(state) ? 1 : 0;
    expect(sources).toHaveLength(expected);
    expect(JSON.stringify({ revenueSourcesResp, revenueBreakdownResp })).toBe(before);
    if (state !== 'unknown') {
      const html = render([row('A', 40.5)], { nativeRevenue: 40.5, revenueDisplaySources: sources });
      expect(html).toMatch(new RegExp(`TOTAL</td>\\s*<td[^>]*>EUR ${expected ? '140' : '40'}\\.50`));
    }
  });
  it('retains the original spend-source transform', () => {
    const rows = expression('spendDisplaySources', { spendSourcesResp: undefined, spendBreakdownResp: { sources: [{ sourceId: 'spend', spend: 15 }] } }, true);
    expect(rows).toHaveLength(1); expect(rows[0].completedDaySpend).toBe(15);
  });
});

describe('Exact revenue ranking with unchanged display cents', () => {
  it('preserves exact ranking through the browser PDF campaign merge', () => {
    let merge = '';
    function visit(node: ts.Node) {
      if (ts.isForOfStatement(node) && node.expression.getText(page) === 'adComparisonChartRows') merge = node.getText(page);
      ts.forEachChild(node, visit);
    }
    visit(page); expect(merge).not.toBe('');
    const mergeRows = new Function('adComparisonChartRows', ts.transpileModule(`const chartSummaryByCampaign = new Map(); ${merge}; return [...chartSummaryByCampaign.values()];`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText);
    const rows = mergeRows([{ ...row('A', 1), rankingRevenue: 1.002 }, { ...row('B', 1), rankingRevenue: 1.001 }]);
    expect(rows.map((r: any) => r.revenue)).toEqual([1, 1]);
    expect(selectGA4AdComparisonLeaderCards(rows, 'revenue').rankings[0].leaders.map(r => r.name)).toEqual(['A']);
  });
  it('blocks only browser PDF charts that require an unavailable conversion rate', () => {
    let guard = '';
    function visit(node: ts.Node) {
      if (ts.isIfStatement(node) && node.expression.getText(page).startsWith('needsTopCampaigns && reportAdComparisonMetric === "conversionRate"')) guard = node.getText(page);
      ts.forEachChild(node, visit);
    }
    visit(page); expect(guard).not.toBe('');
    const preflight = new Function('needsTopCampaigns', 'reportAdComparisonMetric', 'adComparisonChartRows', ts.transpileModule(guard, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText);
    const missing = [{ ...row('A'), conversionRate: NaN }];
    expect(() => preflight(true, 'conversionRate', missing)).toThrow('GA4 session conversion rate is unavailable');
    expect(() => preflight(false, 'conversionRate', missing)).not.toThrow();
    expect(() => preflight(true, 'sessions', missing)).not.toThrow();
    expect(() => preflight(true, 'conversionRate', [{ ...row('A'), conversionRate: 0 }])).not.toThrow();
  });
  it.each([1, -1])('ranks exact native revenue including refunds (sign %s)', sign => {
    const originals = [row('A', sign * 1.002), { ...row('B', sign * 1.001), conversionRate: 20 }];
    const displayed = expression('adComparisonChartRows', { campaignBreakdownAgg: originals, campaignBreakdownMatchedExternalRevenue: new Map(), roundGA4CampaignRevenueForDisplay }, true);
    expect(displayed.map((r: any) => r.revenue)).toEqual([sign, sign]);
    const rankings = selectGA4AdComparisonLeaderCards(displayed, 'revenue').rankings;
    expect(rankings[0].leaders.map(r => r.name)).toEqual([sign > 0 ? 'A' : 'B']);
    expect(rankings[2].leaders.map(r => r.name)).toEqual([sign > 0 ? 'B' : 'A']);
    const html = render(displayed, { selectedMetric: 'revenue' });
    expect(html).not.toContain('(tie)');
  });
  it('includes exact mapped revenue in ranking without changing displayed amounts', () => {
    const displayed = expression('adComparisonChartRows', { campaignBreakdownAgg: [row('A', 1.002), row('B', 1.001)], campaignBreakdownMatchedExternalRevenue: new Map([['B', 0.002]]), roundGA4CampaignRevenueForDisplay }, true);
    expect(displayed.map((r: any) => r.revenue)).toEqual([1, 1]);
    expect(selectGA4AdComparisonLeaderCards(displayed, 'revenue').rankings[0].leaders.map(r => r.name)).toEqual(['B']);
  });
  it.each([0, 1.002])('preserves genuine equal-revenue ties (%s)', value => {
    const displayed = expression('adComparisonChartRows', { campaignBreakdownAgg: [row('A', value), row('B', value)], campaignBreakdownMatchedExternalRevenue: new Map(), roundGA4CampaignRevenueForDisplay }, true);
    expect(selectGA4AdComparisonLeaderCards(displayed, 'revenue').rankings[0].leaders.map(r => r.name)).toEqual(['A', 'B']);
  });
  it('does not rank nonfinite exact revenue as a winner', () => {
    expect(selectGA4AdComparisonLeaderCards([{ ...row('A', 1), rankingRevenue: NaN }, row('B', 1)], 'revenue').rankings[0].leaders).toEqual([]);
  });
});
