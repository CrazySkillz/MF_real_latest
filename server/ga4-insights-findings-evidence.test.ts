import { readFileSync } from 'node:fs';
import ts from 'typescript';
import { describe, expect, it, vi } from 'vitest';
import { getGA4InsightsSessionConversionRate } from '../shared/ga4-insights';
import { conversionCreditsMatch } from '../shared/metric-math';

const page = readFileSync('client/src/pages/ga4-metrics.tsx', 'utf8');
function section(start: string, end: string) {
  const a = page.indexOf(start), b = page.indexOf(end, a + start.length);
  if (a < 0 || b < 0) throw new Error('Production section not found');
  return page.slice(a, b);
}
function run(code: string, bindings: Record<string, any>) {
  return new Function(...Object.keys(bindings), ts.transpile(code, { target: ts.ScriptTarget.ES2022 }))(...Object.values(bindings));
}
function ratioFindings(days: 3 | 7, currentSessions: number, priorSessions: number, native = true) {
  const a = { startDate: days === 7 ? '2026-11-23' : '2026-11-27', endDate: '2026-11-29', complete: true, sessions: currentSessions, pageviews: 0, pvps: 0 };
  const b = { startDate: days === 7 ? '2026-11-16' : '2026-11-24', endDate: days === 7 ? '2026-11-22' : '2026-11-26', complete: true, sessions: priorSessions, pageviews: priorSessions * 4, pvps: priorSessions > 0 ? 4 : 0 };
  const out: any[] = [];
  const bindings = { a, b, out, findingRollups: { last3: a, prior3: b }, getGA4InsightsSessionConversionRate,
    ga4InsightsDailyResp: { usersComparisons: native ? [{ ...a, sessionKeyEventRate: 0 }, { ...b, sessionKeyEventRate: .1 }] : [] },
    formatPct: (n: number) => n.toFixed(1) + '%', ANOMALY_CR_DROP_PCT: -20, ANOMALY_ENGAGEMENT_DROP_PCT: -20,
    ANOMALY_SHORT_CR_DROP_PCT: -30, ANOMALY_SHORT_ENGAGEMENT_DROP_PCT: -30 };
  const code = days === 7
    ? section('const crA = getGA4InsightsSessionConversionRate(ga4InsightsDailyResp?.usersComparisons, a);', '// 3b)')
    : section('const crA3 = getGA4InsightsSessionConversionRate(ga4InsightsDailyResp?.usersComparisons, findingRollups.last3);', 'const sessionsDelta3 = findingRollups.deltas.sessions3;');
  run(code, bindings); return out;
}

describe('Insights ratio findings require meaningful denominators', () => {
  it.each([3, 7] as const)('withholds both rate conclusions for an empty current %i-day window', days => {
    expect(ratioFindings(days, 0, 22)).toEqual([]);
  });
  it.each([3, 7] as const)('withholds both rate conclusions for an empty prior %i-day window', days => {
    expect(ratioFindings(days, 10, 0)).toEqual([]);
  });
  it.each([3, 7] as const)('retains legitimate zero-rate declines with sessions in both %i-day windows', days => {
    const findings = ratioFindings(days, 10, 22);
    expect(findings.map(f => f.id)).toEqual(days === 7 ? ['anomaly:cr:wow', 'anomaly:pvps:wow'] : ['anomaly:cr:3d', 'anomaly:pvps:3d']);
    expect(findings.every(f => f.title.includes('100.0%'))).toBe(true);
  });
  it.each([3, 7] as const)('does not infer a native rate from events when the %i-day rate is missing', days => {
    expect(ratioFindings(days, 10, 22, false).map(f => f.id)).toEqual([days === 7 ? 'anomaly:pvps:wow' : 'anomaly:pvps:3d']);
  });
});

const routes = ts.createSourceFile('routes.ts', readFileSync('server/routes-oauth.ts', 'utf8'), ts.ScriptTarget.Latest, true);
let routeSource = '';
function visit(n: ts.Node) {
  if (ts.isCallExpression(n) && n.expression.getText(routes) === 'app.get' && n.arguments[0]?.getText(routes) === '"/api/campaigns/:id/ga4-breakdown"') routeSource = n.arguments.at(-1)!.getText(routes);
  ts.forEachChild(n, visit);
}
visit(routes);
async function channelResponse(query: Record<string, string> = {}, allowed = true, failure = false) {
  const result = { rows: [{ date: '2026-11-20', sessions: 40, conversions: 1, revenue: 40.5 }], totals: { sessions: 40, conversions: 1, revenue: 40.5 }, meta: { propertyId: '425831989', currencyCode: 'EUR', dimensions: ['date'], revenueMetric: 'totalRevenue' } };
  const provider = vi.fn(async () => { if (failure) throw new Error('provider unavailable'); return result; });
  const handler = run('return (' + routeSource + ');', { ensureCampaignAccess: async () => allowed ? { id: 'a', currency: 'EUR', reportingTimeZone: 'Europe/London', ga4CampaignFilter: ['coffee_bags', 'served_here'] } : null,
    parseGA4CampaignFilter: (v: any) => v, isYesopMockProperty: () => false, dateRangeToDays: () => 30,
    getReportingDateWindow: () => ({ startDate: '2026-10-31', endDate: '2026-11-29' }),
    ga4Service: { getAcquisitionBreakdown: provider }, storage: {}, console: { error: vi.fn() } });
  const res: any = { code: 200, body: null, status(code: number) { this.code = code; return this; }, json(body: any) { this.body = body; return this; } };
  await handler({ params: { id: 'a' }, query: { propertyId: '425831989', insightsChannelAttribution: '1', readOnly: '1', ...query } }, res);
  return { res, result, provider };
}
function channelGate(response: any) {
  return run(section('const insightsChannelBreakdownMatchesDaily =', 'const dataSummaryChannelAnalysis') + 'return insightsChannelBreakdownMatchesDaily;', {
    ga4InsightsDailyResp: {}, channelAnalysis: { totalSessions: 40, totalConversions: 1, totalRevenue: 40.5, channelCount: 2 },
    insightsChannelBreakdown: response, insightsDataSummaryTotals: { startDate: '2026-10-31', endDate: '2026-11-29', sessions: 40, conversions: 1, revenue: 40.5 },
    selectedGA4PropertyId: '425831989', campaignCurrency: 'EUR', conversionCreditsMatch, ga4InsightsTimeSeries: Array(30),
  });
}

describe('Insights channel API contract reaches the real consumer guard', () => {
  it('preserves verified scope metadata without debug, rows or totals changes', async () => {
    const { res, result, provider } = await channelResponse();
    expect(res.code).toBe(200); expect(res.body.rows).toEqual(result.rows); expect(res.body.totals).toEqual(result.totals);
    expect(res.body.meta).toEqual({ propertyId: '425831989', currencyCode: 'EUR' });
    expect(channelGate(res.body)).toBe(true);
    expect(provider).toHaveBeenCalledWith('a', {}, '2026-10-31', '425831989', 2000, ['coffee_bags', 'served_here'], '2026-11-29', true, true);
  });
  it.each(['property', 'currency', 'dates', 'missing'])('keeps the %s mismatch guard fail-closed', async reason => {
    const { res } = await channelResponse();
    const body = { ...res.body, meta: { ...res.body.meta } };
    if (reason === 'property') body.meta.propertyId = 'other';
    if (reason === 'currency') body.meta.currencyCode = 'USD';
    if (reason === 'dates') body.endDate = '2026-11-28';
    if (reason === 'missing') delete body.meta;
    expect(channelGate(body)).toBe(false);
  });
  it('preserves existing debug and non-Insights response behavior', async () => {
    const debug = await channelResponse({ debug: '1' }); expect(debug.res.body.meta).toEqual(debug.result.meta);
    const normal = await channelResponse({ insightsChannelAttribution: '0' }); expect(normal.res.body.meta).toBeUndefined();
  });
  it('does not call the provider when campaign access is denied', async () => {
    const { res, provider } = await channelResponse({}, false); expect(res.body).toBeNull(); expect(provider).not.toHaveBeenCalled();
  });
  it('does not replace failed provider evidence with fabricated empty rows', async () => {
    const { res } = await channelResponse({}, true, true); expect(res.code).toBe(500); expect(res.body.success).toBe(false);
    expect(res.body.rows).toBeUndefined(); expect(res.body.meta).toBeUndefined();
  });
});
