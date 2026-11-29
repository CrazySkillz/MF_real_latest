import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve, sep } from 'node:path';
import ts from 'typescript';
import { conversionCreditsMatch } from '../shared/metric-math';
import { prepareMonitorApplication } from '../scripts/monitor-application-source';

const shift = (date: string, days: number) => new Date(Date.parse(date) + days * 86400000).toISOString().slice(0, 10);
const key = (row: any) => `${row.startDate}:${row.endDate}`;
function declarations(directory: string, path: string, names: string[]) {
  const source = ts.createSourceFile(path, readFileSync(join(directory, path), 'utf8'), ts.ScriptTarget.Latest, true);
  const nodes = source.statements.filter(node => names.includes((node as any).name?.text) || (ts.isVariableStatement(node) && node.declarationList.declarations.some(d => names.includes((d.name as any).text))));
  expect(nodes).toHaveLength(names.length);
  return nodes.map(node => node.getText(source).replace(/^export\s+/, '')).join('\n');
}
for (const variant of ['-ga4-empty-tail', '-insights-spend-details']) describe(`historical Users through ${variant} replay`, () => {
  let root: string, compiled: string;
  const fullHistory = variant === '-ga4-empty-tail';
  beforeAll(() => {
    root = mkdtempSync(join(tmpdir(), 'monitor-users-test-'));
    const manifestPath = `scripts/monitor-current-day${variant}.json`, manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
    for (const name of ['server', 'shared', 'client', 'scripts']) mkdirSync(join(root, name));
    for (const path of new Set([...manifest.files.map((file: any) => file.path), 'server/live-number-provider-checks.ts', 'server/ga4-source-verification.ts', manifestPath, manifestPath.replace(/\.json$/, '.patch')])) {
      mkdirSync(dirname(join(root, path)), { recursive: true }); copyFileSync(path, join(root, path));
    }
    const prepared = prepareMonitorApplication(root, true, true, variant);
    const code = declarations(prepared, 'server/ga4-source-verification.ts', ['numberOrNull', 'dateIsValid', 'compareNumber', 'compareProviderRows', 'checkGA4SourceNumbers'])
      + '\n' + declarations(prepared, 'server/live-number-provider-checks.ts', ['checkRollingUsersWindows', 'checkGA4ProviderNumbers']);
    compiled = ts.transpileModule(code, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
  }, 30_000);
  afterAll(() => {
    if (root) {
      if (!resolve(root).startsWith(resolve(tmpdir()) + sep + 'monitor-users-test-')) throw Error('UNSAFE_TEST_CLEANUP');
      rmSync(root, { recursive: true, force: true });
    }
  });
  function fixture() {
    const startDate = '2025-11-20', endDate = '2026-11-29', propertyId = '123';
    const rates = { sessions: 1, engagedSessions: 1, engagementRate: 1, sessionKeyEventRate: 0 };
    const legacy: any[] = [];
    for (const days of [7, 14, 30, 90]) for (const [from, to] of [[startDate, shift(endDate, -days)], [shift(endDate, 1 - days), endDate]]) legacy.push({ startDate: from, endDate: to, users: 1, ...rates });
    const windows = [...legacy], identities = new Set(windows.map(key));
    const add = (from: string, to: string) => { const row = { startDate: from, endDate: to, users: 1 }; if (!identities.has(key(row))) { identities.add(key(row)); windows.push(row); } };
    for (const days of fullHistory ? [7, 30] : [7]) for (let date = shift(startDate, days - 1); date <= endDate; date = shift(date, 1)) add(shift(date, 1 - days), date);
    if (fullHistory) for (let from = startDate; from <= endDate;) {
      const [year, month] = from.split('-').map(Number), next = new Date(Date.UTC(year, month, 1)).toISOString().slice(0, 10);
      add(from, [shift(next, -1), endDate].sort()[0]); from = next;
    }
    const daily = Array.from({ length: 375 }, (_, index) => ({ date: shift(startDate, index), users: 1, sessions: 1, pageviews: 1, conversions: 0, revenue: 0, engagedSessions: 1, engagementRate: 1 }));
    const distinctUsers = { version: 1, metric: 'totalUsers', propertyId, startDate, endDate, rollingUsersStartDate: startDate, total: 1,
      daily: daily.map(({ date, users }) => ({ date, users })), campaigns: [{ name: 'selected', users: 1, ...rates }], windows, ...rates };
    const breakdown = { meta: { propertyId, currencyCode: 'EUR', revenueMetric: 'totalRevenue', dimensions: [], distinctUsers },
      rows: [], totals: { sessions: 375, sessionsRaw: 375, users: 1, conversions: 0, revenue: 0, engagedSessions: 375, engagementRate: 1 } };
    const publication = { windowStart: startDate, windowEnd: endDate, campaignBreakdown: structuredClone(breakdown),
      landingPages: { propertyId, revenueMetric: 'totalRevenue', rows: [] }, conversionEvents: { propertyId, revenueMetric: 'totalRevenue', rows: [] } };
    const scope = { startDate, endDate, currency: 'EUR', filter: ['selected'], connection: { method: 'service_account', propertyId, accessToken: 'fixture-only' }, publication };
    const requests: any[] = [];
    class Provider {
      async getDistinctUsersWithToken(property: string, _token: string, from: string, to: string, filter: string[], _primary: unknown, _sessions: boolean, rollingStart: string) {
        expect([property, from, to, filter, rollingStart]).toEqual([propertyId, startDate, endDate, ['selected'], startDate]); return structuredClone(distinctUsers);
      }
      async getTimeSeriesWithToken() { return structuredClone(daily); }
      async getAcquisitionBreakdown(...args: any[]) {
        const capture = args.at(-1); requests.push(capture); expect(capture.rollingUsersStartDate === startDate).toBe(fullHistory);
        const result = structuredClone(breakdown); if (!capture.rollingUsersStartDate) result.meta.distinctUsers.windows = structuredClone(legacy); return result;
      }
      async getLandingPagesReport() { return structuredClone(publication.landingPages); }
      async getConversionEventsReport() { return structuredClone(publication.conversionEvents); }
    }
    const bindings = { GoogleAnalytics4Service: Provider, conversionCreditsMatch, resolveMonitorScope: () => scope,
      hydrateGA4ServiceAccountConnection: async (connection: any) => connection };
    const run = new Function(...Object.keys(bindings), compiled + '\nreturn checkGA4ProviderNumbers;')(...Object.values(bindings));
    return { scope, windows: publication.campaignBreakdown.meta.distinctUsers.windows, requests,
      run: () => run({ campaign: { id: 'fixture-campaign' }, rows: { ga4DailyMetrics: daily.map(row => ({ ...row, propertyId })) } }) };
  }
  it('compares real replay paths without false missing windows or changing saved inputs', async () => {
    const f = fixture(), before = JSON.stringify(f.scope), checks = await f.run();
    expect(checks.every((check: any) => check.status === 'passed')).toBe(true);
    expect(checks.filter((check: any) => check.section === 'Historical Users comparisons')).toHaveLength(fullHistory ? 731 : 8);
    expect(checks.filter((check: any) => check.section === 'Historical Users comparisons / 7d')).toHaveLength(368);
    expect(JSON.stringify(f.scope)).toBe(before); expect(f.requests).toHaveLength(1);
  });
  it.each(['changed', 'missing', 'duplicate', 'invalid', 'unknown'])('still rejects %s saved historical data', async change => {
    const f = fixture();
    if (change === 'changed') f.windows[10].users++;
    if (change === 'missing') f.windows.splice(10, 1);
    if (change === 'duplicate') f.windows.push({ ...f.windows[10] });
    if (change === 'invalid') f.windows[10].users = -1;
    if (change === 'unknown') f.windows.push({ startDate: '2025-11-20', endDate: '2025-11-21', users: 1 });
    expect((await f.run()).some((check: any) => check.status !== 'passed')).toBe(true);
  });
  if (fullHistory) it.each(['30d', 'monthly'])('still detects incorrect %s totals', async mode => {
    const f = fixture(), row = f.windows.find((row: any) => mode === '30d' ? row.startDate === '2026-01-02' && row.endDate === '2026-01-31' : row.startDate === '2026-01-01' && row.endDate === '2026-01-31');
    expect(row).toBeDefined(); row!.users++;
    expect((await f.run()).some((check: any) => check.section === 'Historical Users comparisons' && check.code === 'SOURCE_users' && check.status === 'difference')).toBe(true);
  });
  it('rejects incorrect property scope', async () => {
    const f = fixture(); f.scope.publication.campaignBreakdown.meta.distinctUsers.propertyId = 'other';
    await expect(f.run()).rejects.toThrow('ROLLING_USERS_SCOPE_UNVERIFIED');
  });
});
