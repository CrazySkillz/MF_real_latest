import { beforeEach, afterEach, describe, it, expect, vi } from 'vitest';
import { MetaGraphAPIClient } from './services/meta-graph-api';
import { readFileSync } from 'node:fs';
import ts from 'typescript';
import { z } from 'zod';
import { assertGA4InsightsFinancialCurrencyScope } from '../shared/ga4-insights';
import { decryptString, encryptString } from './utils/tokenVault';
import { downloadMetaSpendReport } from './services/meta-spend-report';
import { fivetranInstagramCallbackPath, fivetranInstagramContract, FivetranInstagramError, readPendingFivetranSpend } from './services/fivetran-instagram-spend';
import { windsorInstagramContract, WindsorInstagramReadError } from './services/windsor-instagram-spend';
import { INSTAGRAM_SPEND_EMAIL_SOURCE_PREFIX, InstagramSpendEmailError, instagramSpendReportBinding, readInstagramSpendEmailReport } from './utils/instagram-spend-email';

const input = { adAccountId: '123', startDate: '2026-11-01', endDate: '2026-11-02', currency: 'EUR', timeZone: 'Europe/London', selectedCampaignIds: ['11'] };
const fact = (extra: any = {}) => ({ campaign_id: '11', campaign_name: 'Coffee', account_currency: 'EUR', publisher_platform: 'instagram', date_start: '2026-11-01', date_stop: '2026-11-01', spend: '12.30', ...extra });
function clientFixture() {
  const client = new MetaGraphAPIClient('private-token', 'v27.0');
  (client as any).rateLimitDelay = 0;
  const get = vi.fn(async (path: string) => path === '/act_123' ? { data: { id: 'act_123', currency: 'EUR', timezone_name: 'Europe/London' } }
    : { data: { data: path.endsWith('/campaigns') ? [{ id: '11', name: 'Coffee' }, { id: '22', name: 'Other' }] : [fact()] } });
  (client as any).axiosInstance.get = get;
  return { client, get };
}
describe('Instagram spend provider scope', () => {
  afterEach(() => vi.restoreAllMocks());
  it('reads spend with ads_read when Meta denies the business field, preserving the legacy account request', async () => {
    const { client, get } = clientFixture(); const fallback = get.getMockImplementation()!;
    get.mockImplementation(async (path: string, ...args: any[]) => {
      if (String(args[0]?.params?.fields).split(',').includes('business')) throw new Error('(#100) Requires business_management permission to access the field.');
      return fallback(path);
    });
    await expect(client.getAdAccount('123')).rejects.toThrow('business_management');
    await expect(client.getInstagramSpendReport(input)).resolves.toMatchObject({ amount: 12.3 });
    expect((get.mock.calls[1] as any)[1].params.fields.split(',')).toEqual(['id', 'name', 'account_status', 'currency', 'timezone_name']);
  });
  it('uses Instagram-only daily account Insights, exact currency and selected campaigns, including verified zero days', async () => {
    const { client, get } = clientFixture();
    const result = await client.getInstagramSpendReport(input);
    expect(result.amount).toBe(12.3); expect(result.records.map(r => r.spend)).toEqual(['12.30', '0.00']);
    const params = (get.mock.calls.at(-1) as any)[1].params;
    expect(params.breakdowns).toBe('publisher_platform'); expect(params.time_increment).toBe(1);
    expect(JSON.parse(params.filtering)).toEqual([{ field: 'publisher_platform', operator: 'IN', value: ['instagram'] }, { field: 'campaign.id', operator: 'IN', value: ['11'] }]);
  });
  it('reads every page using cursors without following untrusted next URLs', async () => {
    const { client, get } = clientFixture();
    get.mockResolvedValueOnce({ data: { data: [{ id: 'first' }], paging: { next: 'https://untrusted.invalid', cursors: { after: 'page-2' } } } } as any);
    get.mockResolvedValueOnce({ data: { data: [{ id: 'second' }] } } as any);
    expect(await client.getInstagramSpendRows('/me/adaccounts')).toHaveLength(2);
    expect(get.mock.calls.map(c => c[0])).toEqual(['/me/adaccounts', '/me/adaccounts']);
    expect((get.mock.calls[1] as any)[1].params.after).toBe('page-2');
  });
  it.each([{ publisher_platform: 'facebook' }, { campaign_id: '22' }, { account_currency: 'USD' }, { date_start: '2026-10-31' }, { date_stop: '2026-11-02' }, { spend: '' }, { spend: '-1' }, { spend: 'NaN' }, { spend: null }])('rejects invalid facts %j', async bad => {
    const { client, get } = clientFixture(); const fallback = get.getMockImplementation()!;
    get.mockImplementation(async (path: string, ...args: any[]) => path.endsWith('/insights') ? { data: { data: [fact(bad)] } } as any : fallback(path));
    await expect(client.getInstagramSpendReport(input)).rejects.toThrow();
  });
  it.each(['currency', 'timezone_name'])('rejects account %s mismatch', async key => {
    const { client, get } = clientFixture(); get.mockResolvedValueOnce({ data: { id: 'act_123', currency: 'EUR', timezone_name: 'Europe/London', [key]: key === 'currency' ? 'USD' : 'America/New_York' } } as any);
    await expect(client.getInstagramSpendReport(input)).rejects.toThrow(); expect(get).toHaveBeenCalledTimes(1);
  });
  it('does not publish a partial report on duplicate rows or failed later pages', async () => {
    const { client, get } = clientFixture();
    vi.spyOn(client, 'getInstagramSpendRows').mockResolvedValueOnce([{ id: '11', name: 'Coffee' }]).mockResolvedValueOnce([fact(), fact()]);
    await expect(client.getInstagramSpendReport(input)).rejects.toThrow();
    vi.restoreAllMocks(); get.mockResolvedValueOnce({ data: { data: [], paging: { next: 'next', cursors: { after: 'two' } } } } as any).mockRejectedValueOnce(new Error('provider failed'));
    await expect(client.getInstagramSpendRows('/me/adaccounts')).rejects.toThrow('provider failed');
  });
  it('covers an entire annual range with adjacent bounded requests', async () => {
    const { client } = clientFixture(); const ranges: any[] = [];
    vi.spyOn(client, 'getInstagramSpendRows').mockImplementation(async (path, params) => {
      if (path.endsWith('/campaigns')) return [{ id: '11', name: 'Coffee' }];
      ranges.push(JSON.parse(params!.time_range)); return [];
    });
    const result = await client.getInstagramSpendReport({ ...input, startDate: '2025-11-03' });
    expect(result.records).toHaveLength(365); expect(result.amount).toBe(0); expect(ranges).toHaveLength(12);
    expect(ranges[0].since).toBe('2025-11-03'); expect(ranges.at(-1).until).toBe('2026-11-02');
    ranges.slice(1).forEach((range, i) => expect(Date.parse(range.since) - Date.parse(ranges[i].until)).toBe(86400000));
  });
  it('only enables Instagram spend in GA4 financial validation, preserving other source exclusions', () => {
    const source = (platform: string) => ({ sourceType: 'ad_platforms', currency: 'EUR', mappingConfig: JSON.stringify({ platform }) });
    expect(() => assertGA4InsightsFinancialCurrencyScope({ currency: 'EUR' }, [source('instagram')], 'EUR', 'Spend')).not.toThrow();
    expect(() => assertGA4InsightsFinancialCurrencyScope({ currency: 'EUR' }, [source('meta')], 'EUR', 'Spend')).toThrow();
  });
});

const routes = readFileSync('server/routes-oauth.ts', 'utf8');
const section = routes.slice(routes.indexOf("  app.get('/api/campaigns/:id/ga4/instagram-spend'"), routes.indexOf('  app.get("/api/instagram/:campaignId/connection"'));
function routeFixture(fivetranEnabled = false) {
  const handlers: Record<string, any> = {}, campaign = { id: 'campaign-a', ownerId: 'owner-a', currency: 'EUR', reportingTimeZone: 'Europe/London', status: 'active' };
  const connection = { id: 'connection-a', campaignId: campaign.id, spendOnly: true, method: 'oauth', accessToken: 'secret', sourceContractVersion: 'ga4_instagram_spend_v1', publisherPlatformFilter: 'instagram', adAccountId: '123', expiresAt: new Date('2030-01-01') };
  const storage: any = { getInstagramConnection: vi.fn(async () => connection), getGA4Connections: vi.fn(async () => [{ isActive: true, propertyId: '123', importStartDate: '2025-11-03' }]),
    getSpendSources: vi.fn(async () => []), getSpendSource: vi.fn(async () => null), getPendingFivetranSpendSource: vi.fn(async () => undefined), replaceSpendSourceWithRecords: vi.fn(async () => ({ id: 'source-a' })), writeWithGA4RefreshOwnership: vi.fn(), disconnectInstagramSpend: vi.fn(), saveInstagramSpendConnection: vi.fn(),
    reserveFivetranInstagram: vi.fn(), configureFivetranInstagram: vi.fn(), reserveWindsorInstagram: vi.fn(),
    importInstagramSpendEmail: vi.fn(async () => ({ sourceId: 'source-a', totalSpend: 1.92, updatedDays: 2 })) };
  const report = { amount: 12.3, currency: 'EUR', timeZone: 'Europe/London', startDate: '2025-11-03', endDate: '2026-11-02', campaigns: [{ id: '11', name: 'Coffee', spend: 12.3 }], records: [{ date: '2026-11-01', spend: '12.30', currency: 'EUR' }] };
  const provider = vi.fn(async (_input: Parameters<MetaGraphAPIClient['getInstagramSpendReport']>[0]) => report), recalc = vi.fn(), recompute = vi.fn();
  const pending = { purpose: 'ga4_instagram_spend', campaignId: campaign.id, actorId: 'owner-a', validUntil: Date.now() + 600000, expiresAt: Date.now() + 600000, accessToken: 'secret', accounts: [{ id: '123' }] };
  const account = vi.fn(async () => ({ id: 'act_123', name: 'Coffee ads', account_status: 1, currency: 'EUR' }));
  const access = vi.fn(async () => campaign), metadata = vi.fn(() => ({}));
  const app = Object.fromEntries(['get', 'post', 'delete'].map(method => [method, (url: string, ...callbacks: any[]) => { handlers[`${method} ${url}`] = callbacks.at(-1); }]));
  const getActorId = vi.fn(() => 'owner-a');
  const fivetranReport = vi.fn(async () => ({ ...report, accountName: 'Meta account', syncedAt: '2026-11-02T10:00:00Z' }));
  const fivetranPreview = vi.fn(async (): Promise<any> => fivetranReport());
  const windsorReport = vi.fn(async () => report), windsorPilot = vi.fn(() => false);
  const deps: any = { app, storage, z, ensureCampaignAccess: access, importRateLimiter: null, oauthRateLimiter: null, requireCampaignAccessParamId: null,
    getInternalGA4RefreshWriteInput: metadata, isInternalAutoRefreshRequest: () => 'refreshScope' in metadata(),
    readPendingFivetranSpend, getFivetranInstagramPreview: fivetranPreview, getReportingDateWindow: () => ({ endDate: '2026-11-02' }), getActorId,
    fivetranInstagramCallbackPath, fivetranInstagramContract, FivetranInstagramError, fivetranInstagramEnabled: () => fivetranEnabled, process: { env: { APP_BASE_URL: 'https://app.mimosaas.app' } },
    getFivetranInstagramReport: fivetranReport,
    getWindsorInstagramReport: windsorReport, readWindsorInstagramPilot: windsorPilot, windsorInstagramContract, WindsorInstagramReadError,
    downloadMetaSpendReport, INSTAGRAM_SPEND_EMAIL_SOURCE_PREFIX, InstagramSpendEmailError, instagramSpendReportBinding, readInstagramSpendEmailReport,
    prepareGa4FinancialImport: vi.fn(async () => false), replayGa4FinancialImport: vi.fn(async () => false), recalcCampaignSpend: recalc, recomputeGA4SpendBeforeResponse: recompute,
    decryptString, require: () => ({ MetaGraphAPIClient: class { getInstagramSpendReport = provider; getInstagramSpendAccount = account; } }) };
  new Function(...Object.keys(deps), ts.transpileModule(section, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText)(...Object.values(deps));
  async function invoke(path = '/process', body: any = { selectedCampaignIds: ['11'] }, method = 'post') {
    const res: any = { code: 200, status: vi.fn(function(this: any, code) { this.code = code; return this; }), json: vi.fn(function(this: any, data) { this.data = data; return this; }), set: vi.fn(function(this: any) { return this; }) };
    await handlers[`${method} /api/campaigns/:id/ga4/instagram-spend${path}`]({ params: { id: campaign.id }, body, headers: {} }, res); return res;
  }
  const authorize = () => encryptString(JSON.stringify(pending));
  return { handlers, storage, provider, recalc, recompute, access, metadata, campaign, connection, report, invoke, pending, account, authorize, getActorId, fivetranReport, fivetranPreview, windsorReport, windsorPilot };
}

describe('Meta report link import', () => {
  const link = 'https://www.facebook.com/ads/ads_insights/export_report/?report_run_id=123&format=csv';
  const scheduledLink = 'https://www.facebook.com/ads/report_builder/past_report/download_report/?report_run_id=123&export_format=csv&source=email';
  const gmx = 'https://deref-gmx.com/r/?to=';
  const path = process.env.INSTAGRAM_SPEND_EMAIL_TEST_CSV;
  const csv = path ? readFileSync(path, 'utf8') : [
    'Campaign name,Platform,Day,Amount spent (EUR)',
    'CC_test – Instagram spend,Instagram,2026-12-03,1.50',
    'CC_test – Instagram spend,Instagram,2026-12-04,0.42',
  ].join('\n');

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it.each([
    { type: 'Insights export', input: link, expected: link },
    { type: 'scheduled email', input: scheduledLink, expected: scheduledLink },
    { type: 'GMX email', input: gmx + scheduledLink, expected: scheduledLink },
    { type: 'GMX email with an encoded link', input: gmx + encodeURIComponent(scheduledLink), expected: scheduledLink },
    { type: 'GMX email with an encoded query', input: gmx + scheduledLink.replace(/\?.+$/, query => encodeURIComponent(query)), expected: scheduledLink },
  ])('imports daily Instagram spend from a $type link without refreshing GA4', async ({ input, expected }) => {
    vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-12-08T11:00:00Z'));
    const fetch = vi.fn(async () => new Response(csv, { headers: { 'content-type': 'text/csv' } }));
    vi.stubGlobal('fetch', fetch);
    const f = routeFixture();
    const response = await f.invoke('/import-report', { link: input });
    expect(response.code).toBe(200);
    expect(response.data).toMatchObject({ success: true, totalSpend: 1.92, currency: 'EUR' });
    expect(fetch).toHaveBeenCalledExactlyOnceWith(expected, expect.objectContaining({ credentials: 'omit', redirect: 'error', headers: undefined }));
    expect(f.storage.importInstagramSpendEmail).toHaveBeenCalledExactlyOnceWith({
      campaignId: f.campaign.id, ownerId: f.campaign.ownerId, currency: 'EUR', timeZone: 'Europe/London',
      metaCampaignName: 'CC_test – Instagram spend', metaCampaignId: undefined,
    }, expect.arrayContaining([
      expect.objectContaining({ date: '2026-12-03', cents: 150 }), expect.objectContaining({ date: '2026-12-04', cents: 42 }),
    ]), 'link');
    expect(f.recalc).not.toHaveBeenCalled();
    expect(f.recompute).not.toHaveBeenCalled();
  });

  it('requires the campaign owner before accepting the report link', async () => {
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    const f = routeFixture();
    f.getActorId.mockReturnValueOnce('');
    expect((await f.invoke('/import-report', { link })).code).toBe(401);
    f.getActorId.mockReturnValueOnce('other-owner');
    expect((await f.invoke('/import-report', { link })).code).toBe(409);
    expect(fetch).not.toHaveBeenCalled();
    expect(f.storage.importInstagramSpendEmail).not.toHaveBeenCalled();
  });

  it.each([
    'https://example.test/export', 'https://www.facebook.com/ads/reporting/', gmx + 'https://example.test/export',
    gmx + encodeURIComponent('https://www.facebook.com/ads/reporting/'), scheduledLink.replace('=csv', '=xlsx'),
  ])('rejects a link outside the supported CSV downloads', async address => {
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    const f = routeFixture();
    expect((await f.invoke('/import-report', { link: address })).code).toBe(422);
    expect(fetch).not.toHaveBeenCalled();
    expect(f.storage.importInstagramSpendEmail).not.toHaveBeenCalled();
  });
});
describe('Instagram spend lifecycle routes', () => {
  it.each([true, false])('replaces only a confirmed missing connector on user reconnect (%s)', async missing => {
    const f = routeFixture(true);
    const previous = { id: 'old', fivetranConnectionId: 'stale-link' };
    const error = missing ? new FivetranInstagramError('Connector removed', 404, true, 'FIVETRAN_CONNECTION_MISSING')
      : new FivetranInstagramError('Provider not available', 503);
    f.storage.reserveFivetranInstagram.mockResolvedValueOnce(previous).mockResolvedValueOnce({ id: 'fresh' });
    f.storage.configureFivetranInstagram.mockRejectedValueOnce(error).mockResolvedValueOnce({ authUrl: 'https://fivetran.com/connect-card/setup?auth=test' });
    const res = await f.invoke('/fivetran/connect', { accountId: '123' });
    expect(res.code).toBe(missing ? 200 : 503);
    expect(f.storage.reserveFivetranInstagram.mock.calls).toEqual(missing
      ? [['campaign-a', 'owner-a', '123'], ['campaign-a', 'owner-a', '123', previous]]
      : [['campaign-a', 'owner-a', '123']]);
    expect(f.storage.configureFivetranInstagram.mock.calls.map((call: any[]) => call[2])).toEqual(missing ? ['old', 'fresh'] : ['old']);
    expect(f.storage.disconnectInstagramSpend).not.toHaveBeenCalled();
    expect(f.recalc).not.toHaveBeenCalled();
  });

  it('reports the removed connector when loading campaigns and waits for an explicit reconnect', async () => {
    const f = routeFixture(true);
    f.connection.method = 'fivetran';
    f.storage.configureFivetranInstagram.mockRejectedValueOnce(new FivetranInstagramError('Connector removed', 404, true, 'FIVETRAN_CONNECTION_MISSING'));
    const res = await f.invoke('/fivetran/activate', {});
    expect(res.code).toBe(404);
    expect(res.data).toMatchObject({ code: 'FIVETRAN_CONNECTION_MISSING' });
    expect(f.storage.reserveFivetranInstagram).not.toHaveBeenCalled();
  });
  it('saves verified recent spend, retains it when rows are unavailable, then promotes the same source on scheduled refresh', async () => {
    const f = routeFixture();
    Object.assign(f.connection, { method: 'fivetran', sourceContractVersion: fivetranInstagramContract, accessToken: null });
    const recent = { historyLoading: true, recentAmount: 1.92, currency: 'EUR', timeZone: 'Europe/London',
      startDate: '2026-10-29', endDate: '2026-10-30', campaigns: [{ id: '11', name: 'Coffee', spend: 1.92 }] };
    f.fivetranPreview.mockResolvedValue(recent);
    const response = await f.invoke('/process', { selectedCampaignIds: ['11'], importRecent: true });
    expect(response.data).toMatchObject({ success: true, sourceId: 'source-a', totalSpend: 1.92, historyLoading: true });
    const staged = f.storage.replaceSpendSourceWithRecords.mock.calls[0];
    const mappingConfig = staged[4].mappingConfig;
    expect(staged[4].isActive).toBe(false);
    expect(staged[5]).toEqual([]);
    expect(JSON.parse(mappingConfig)).toMatchObject({ startDate: '2025-11-03', recentStartDate: '2026-10-29', recentEndDate: '2026-10-30' });
    expect(f.recalc).not.toHaveBeenCalled();
    expect(f.recompute).not.toHaveBeenCalled();

    f.storage.getPendingFivetranSpendSource.mockResolvedValue({ ...staged[4], id: 'source-a' });
    const scope = { campaignId: 'campaign-a', work: { id: 'work', leaseToken: 'private' } };
    f.metadata.mockReturnValue({ refreshScope: scope });
    const input = { sourceId: 'source-a', expectedSourceMappingConfig: mappingConfig, selectedCampaignIds: ['11'] };
    f.fivetranPreview.mockResolvedValueOnce({ ...recent, recentAmount: undefined });
    expect((await f.invoke('/process', input)).data).toMatchObject({ retained: true, historyLoading: true });
    expect(f.storage.replaceSpendSourceWithRecords).toHaveBeenCalledTimes(1);

    f.fivetranPreview.mockResolvedValue(await f.fivetranReport());
    expect((await f.invoke('/process', input)).data).toMatchObject({ sourceId: 'source-a', totalSpend: 12.3 });
    const promoted = f.storage.replaceSpendSourceWithRecords.mock.calls[1];
    expect(promoted[1]).toBe('source-a');
    expect(promoted[4].isActive).toBe(true);
    expect(promoted[5]).toMatchObject([{ spend: '12.30' }]);
    expect(promoted[6]).toBe(mappingConfig);
    expect(promoted[7]).toMatchObject({ refreshScope: scope, instagramSpend: { expectedPending: true } });
    expect(f.recompute).not.toHaveBeenCalled();
  });

  it('allows only the campaign owner to start a configured Windsor pilot without refreshing data', async () => {
    const f = routeFixture();
    expect((await f.invoke('/windsor/connect', {})).code).toBe(404);
    f.windsorPilot.mockReturnValue(true);
    f.getActorId.mockReturnValueOnce('other-owner');
    expect((await f.invoke('/windsor/connect', {})).code).toBe(404);
    expect(f.storage.reserveWindsorInstagram).not.toHaveBeenCalled();
    expect((await f.invoke('/windsor/connect', {})).data).toEqual({ success: true });
    expect(f.storage.reserveWindsorInstagram).toHaveBeenCalledExactlyOnceWith('campaign-a', 'owner-a');
    expect(f.windsorReport).not.toHaveBeenCalled();
    expect(f.recalc).not.toHaveBeenCalled();
  });

  it('saves the initial Windsor import for the existing schedule without requesting financial publication', async () => {
    const f = routeFixture();
    Object.assign(f.connection, { method: 'windsor', sourceContractVersion: windsorInstagramContract, accessToken: null });
    expect((await f.invoke('/process', { selectedCampaignIds: ['11'] })).data).toMatchObject({
      success: true, sourceId: 'source-a', totalSpend: 12.3, scheduledPublication: true,
    });
    expect(f.storage.replaceSpendSourceWithRecords).toHaveBeenCalledOnce();
    expect(f.recalc).not.toHaveBeenCalled();
    expect(f.recompute).not.toHaveBeenCalled();
  });

  it('reuses the Windsor source during the owned scheduled refresh and preserves money on a failed read', async () => {
    const f = routeFixture();
    Object.assign(f.connection, { method: 'windsor', sourceContractVersion: windsorInstagramContract, accessToken: null });
    const mappingConfig = JSON.stringify({ platform: 'instagram', provider: 'windsor', version: 1, connectionId: 'connection-a',
      adAccountId: '123', publisherPlatform: 'instagram', selectedCampaignIds: ['11'], startDate: '2025-11-03' });
    f.storage.getSpendSource.mockResolvedValue({ id: 'source-a', sourceType: 'ad_platforms', mappingConfig });
    const scope = { campaignId: 'campaign-a', work: { id: 'work', leaseToken: 'private' } };
    f.metadata.mockReturnValue({ refreshScope: scope });
    const body = { sourceId: 'source-a', selectedCampaignIds: ['11'], expectedSourceMappingConfig: mappingConfig };
    f.windsorReport.mockRejectedValueOnce(new WindsorInstagramReadError('Windsor temporarily unavailable'));
    expect((await f.invoke('/process', body)).data).toMatchObject({ success: true, sourceId: 'source-a', retained: true });
    expect(f.storage.replaceSpendSourceWithRecords).not.toHaveBeenCalled();
    expect((await f.invoke('/process', body)).data).toMatchObject({ sourceId: 'source-a', totalSpend: 12.3 });
    const args = f.storage.replaceSpendSourceWithRecords.mock.calls[0];
    expect(args[1]).toBe('source-a');
    expect(JSON.parse(args[4].mappingConfig)).toMatchObject({ provider: 'windsor', selectedCampaignIds: ['11'] });
    expect(args[6]).toBe(mappingConfig);
    expect(args[7].refreshScope).toBe(scope);
    expect(f.provider).not.toHaveBeenCalled();
    expect(f.recompute).not.toHaveBeenCalled();
  });

  it('updates the authorized Fivetran source through the existing owned financial refresh', async () => {
    const f = routeFixture();
    Object.assign(f.connection, { method: 'fivetran', sourceContractVersion: fivetranInstagramContract,
      fivetranConnectionId: 'private-provider-id', accessToken: null });
    const mappingConfig = JSON.stringify({ platform: 'instagram', provider: 'fivetran', version: 1, connectionId: 'connection-a',
      adAccountId: '123', publisherPlatform: 'instagram', selectedCampaignIds: ['11'], startDate: '2025-11-03' });
    f.storage.getSpendSource.mockResolvedValue({ id: 'source-a', sourceType: 'ad_platforms', mappingConfig });
    const scope = { campaignId: 'campaign-a', work: { id: 'work', leaseToken: 'private' } };
    f.metadata.mockReturnValue({ refreshScope: scope });
    expect((await f.invoke('/process', { sourceId: 'source-a', selectedCampaignIds: ['11'], expectedSourceMappingConfig: mappingConfig })).data.totalSpend).toBe(12.3);
    const args = f.storage.replaceSpendSourceWithRecords.mock.calls[0];
    expect(JSON.parse(args[4].mappingConfig)).toMatchObject({ provider: 'fivetran', selectedCampaignIds: ['11'], fetchedAt: '2026-11-02T10:00:00Z' });
    expect(args[7].refreshScope).toBe(scope);
    expect(f.provider).not.toHaveBeenCalled();
    expect(f.recompute).not.toHaveBeenCalled();
  });
  it('saves only the authorized account after checking provider account status and currency', async () => {
    const f = routeFixture(); expect((await f.invoke('/account', { accountId: '123', authorization: f.authorize() })).code).toBe(200);
    expect(f.storage.saveInstagramSpendConnection).toHaveBeenCalledWith('campaign-a', expect.objectContaining({ method: 'oauth', spendOnly: true, adAccountId: '123', accessToken: 'secret' }), 'connection-a');
    expect(f.provider).not.toHaveBeenCalled(); expect(f.recalc).not.toHaveBeenCalled();
  });
  it.each(['actorId', 'campaignId', 'purpose', 'validUntil', 'expiresAt', 'accounts'])('rejects invalid authorization %s without provider access or writes', async key => {
    const f = routeFixture(); (f.pending as any)[key] = key === 'accounts' ? [] : ['validUntil', 'expiresAt'].includes(key) ? 0 : 'different';
    expect((await f.invoke('/account', { accountId: '123', authorization: f.authorize() })).code).toBe(400);
    expect(f.account).not.toHaveBeenCalled(); expect(f.storage.saveInstagramSpendConnection).not.toHaveBeenCalled();
  });
  it('rejects mismatched provider account currency before persisting a connection', async () => {
    const f = routeFixture(); f.account.mockResolvedValue({ id: 'act_123', name: 'Ads', account_status: 1, currency: 'USD' });
    expect((await f.invoke('/account', { accountId: '123', authorization: f.authorize() })).code).toBe(400); expect(f.storage.saveInstagramSpendConnection).not.toHaveBeenCalled();
  });
  it('materializes provider-derived dated money and ignores client supplied amount', async () => {
    const f = routeFixture(); const response = await f.invoke('/process', { selectedCampaignIds: ['11'], amount: 9999 });
    expect(response.code).toBe(200); expect(response.data.totalSpend).toBe(12.3);
    const args = f.storage.replaceSpendSourceWithRecords.mock.calls[0];
    expect(args.slice(0, 4)).toEqual(['campaign-a', null, 'ad_platforms', 'ga4']); expect(args[5][0].spend).toBe('12.30');
    expect(JSON.parse(args[4].mappingConfig)).toMatchObject({ platform: 'instagram', selectedCampaignIds: ['11'], publisherPlatform: 'instagram' });
    expect(args[7].instagramSpend.connection.id).toBe('connection-a'); expect(f.recompute).toHaveBeenCalledTimes(1);
  });
  it('checks access before any connection read, provider call or mutation', async () => {
    const f = routeFixture(); f.access.mockResolvedValue(null as any);
    await f.invoke(); expect(f.storage.getInstagramConnection).not.toHaveBeenCalled(); expect(f.provider).not.toHaveBeenCalled(); expect(f.storage.replaceSpendSourceWithRecords).not.toHaveBeenCalled();
  });
  it.each(['foreign source', 'test connection', 'expired connection', 'provider failure', 'missing history'])('preserves values on %s', async issue => {
    const f = routeFixture(); let body: any = { selectedCampaignIds: ['11'] };
    if (issue === 'foreign source') body.sourceId = 'foreign';
    if (issue === 'test connection') f.connection.method = 'test_mode';
    if (issue === 'expired connection') f.connection.expiresAt = new Date(0);
    if (issue === 'provider failure') f.provider.mockRejectedValue(new Error('rate limit'));
    if (issue === 'missing history') f.storage.getGA4Connections.mockResolvedValue([]);
    const res = await f.invoke('/process', body); expect(res.code).toBeGreaterThanOrEqual(400); expect(f.storage.replaceSpendSourceWithRecords).not.toHaveBeenCalled(); expect(f.recompute).not.toHaveBeenCalled();
  });
  it('passes saved selection, exact mapping and scheduler ownership to atomic replacement without re-running downstream jobs', async () => {
    const f = routeFixture(); const mappingConfig = JSON.stringify({ platform: 'instagram', version: 1, connectionId: 'connection-a', adAccountId: '123', publisherPlatform: 'instagram', selectedCampaignIds: ['11'], startDate: '2025-11-03' });
    f.storage.getSpendSource.mockResolvedValue({ id: 'source-a', sourceType: 'ad_platforms', mappingConfig });
    const scope = { campaignId: 'campaign-a', work: { id: 'work', leaseToken: 'private' } }; f.metadata.mockReturnValue({ refreshScope: scope });
    const res = await f.invoke('/process', { sourceId: 'source-a', selectedCampaignIds: ['11'], expectedSourceMappingConfig: mappingConfig });
    expect(res.code).toBe(200); expect(f.storage.replaceSpendSourceWithRecords.mock.calls[0][6]).toBe(mappingConfig);
    expect(f.storage.replaceSpendSourceWithRecords.mock.calls[0][7].refreshScope).toBe(scope); expect(f.recompute).not.toHaveBeenCalled();
    const stale = await f.invoke('/process', { sourceId: 'source-a', selectedCampaignIds: ['22'], expectedSourceMappingConfig: mappingConfig });
    expect(stale.code).toBe(409); expect(f.storage.replaceSpendSourceWithRecords).toHaveBeenCalledTimes(1);
  });
  it('preview and status do not write data, expose tokens, or call GA4', async () => {
    const f = routeFixture(); const status = await f.invoke('', {}, 'get'); expect(JSON.stringify(status.data)).not.toContain('secret');
    await f.invoke('/preview', {}); expect(f.storage.replaceSpendSourceWithRecords).not.toHaveBeenCalled(); expect(f.recalc).not.toHaveBeenCalled();
  });
  function accountChangeFixture() {
    const f = routeFixture();
    const mappingConfig = JSON.stringify({ platform: 'instagram', version: 1, connectionId: 'connection-a', adAccountId: '123', publisherPlatform: 'instagram', selectedCampaignIds: ['11'], startDate: '2025-11-03' });
    const source = { id: 'source-a', sourceType: 'ad_platforms', mappingConfig };
    f.storage.getSpendSources.mockResolvedValue([source]);
    f.storage.getSpendSource.mockResolvedValue(source);
    f.connection.expiresAt = new Date(0);
    f.pending.accounts = [{ id: '456' }];
    f.pending.accessToken = 'new-token';
    f.account.mockResolvedValue({ id: 'act_456', name: 'New ads', account_status: 1, currency: 'EUR' });
    return { ...f, input: { sourceId: source.id, expectedSourceMappingConfig: mappingConfig, accountChange: { accountId: '456', authorization: f.authorize() } } };
  }
  it('clears only the saved source and keeps it at zero on owned financial refreshes without reading Meta', async () => {
    const f = accountChangeFixture();
    const { client, get } = clientFixture();
    const edit = { sourceId: f.input.sourceId, expectedSourceMappingConfig: f.input.expectedSourceMappingConfig };
    const clear = { ...edit, selectedCampaignIds: [] };
    for (const body of [{ selectedCampaignIds: [] }, { sourceId: edit.sourceId, selectedCampaignIds: [] },
      { ...f.input, selectedCampaignIds: [] }, { ...clear, expectedSourceMappingConfig: '{}' }]) {
      expect((await f.invoke('/process', body)).code).toBe(409);
    }
    expect(f.storage.replaceSpendSourceWithRecords).not.toHaveBeenCalled();
    expect(f.provider).not.toHaveBeenCalled();
    f.provider.mockImplementation(client.getInstagramSpendReport.bind(client));
    const response = await f.invoke('/process', clear);
    expect(response.data).toMatchObject({ success: true, sourceId: edit.sourceId, totalSpend: 0 });
    const args = f.storage.replaceSpendSourceWithRecords.mock.calls[0];
    expect(args.slice(0, 4)).toEqual(['campaign-a', edit.sourceId, 'ad_platforms', 'ga4']);
    const clearedMapping = args[4].mappingConfig;
    expect(JSON.parse(clearedMapping)).toMatchObject({ selectedCampaignIds: [], selectedCampaigns: [], amount: 0, connectionId: 'connection-a', adAccountId: '123' });
    expect(args[5]).toHaveLength(365);
    expect(args[5].every((row: any) => row.spend === '0.00' && row.currency === 'EUR')).toBe(true);
    expect(args[6]).toBe(edit.expectedSourceMappingConfig);
    expect(args[7].instagramSpend.replacementConnection).toBeUndefined();
    expect(f.recalc).toHaveBeenCalledWith('campaign-a');
    expect(f.recompute).toHaveBeenCalledWith('campaign-a');

    const refreshScope = { campaignId: 'campaign-a', work: { id: 'work', leaseToken: 'private' } };
    f.metadata.mockReturnValue({ refreshScope });
    expect((await f.invoke('/process', clear)).code).toBe(409);
    f.storage.getSpendSource.mockResolvedValue({ id: edit.sourceId, sourceType: 'ad_platforms', mappingConfig: clearedMapping });
    expect((await f.invoke('/process', { ...clear, expectedSourceMappingConfig: clearedMapping })).data).toMatchObject({ success: true, totalSpend: 0 });
    expect(f.storage.replaceSpendSourceWithRecords.mock.calls[1][7].refreshScope).toBe(refreshScope);
    expect(f.recompute).toHaveBeenCalledTimes(1);
    expect(get).not.toHaveBeenCalled();
  });
  it('previews the replacement account without writing and saves it with the original source ID and new spend', async () => {
    const f = accountChangeFixture();
    expect((await f.invoke('/preview', f.input)).code).toBe(200);
    expect(f.provider).toHaveBeenLastCalledWith(expect.objectContaining({ adAccountId: '456', startDate: '2025-11-03' }));
    expect(f.storage.saveInstagramSpendConnection).not.toHaveBeenCalled();
    expect(f.storage.replaceSpendSourceWithRecords).not.toHaveBeenCalled();
    const result = await f.invoke('/process', { ...f.input, selectedCampaignIds: ['11'] });
    expect(result.code).toBe(200);
    expect(f.provider).toHaveBeenLastCalledWith(expect.objectContaining({ adAccountId: '456', selectedCampaignIds: ['11'] }));
    const args = f.storage.replaceSpendSourceWithRecords.mock.calls[0];
    expect(args.slice(0, 4)).toEqual(['campaign-a', 'source-a', 'ad_platforms', 'ga4']);
    expect(JSON.parse(args[4].mappingConfig)).toMatchObject({ connectionId: 'connection-a', adAccountId: '456', selectedCampaignIds: ['11'] });
    expect(args[6]).toBe(f.input.expectedSourceMappingConfig);
    expect(args[7].instagramSpend).toMatchObject({ connection: { adAccountId: '123' }, replacementConnection: { adAccountId: '456', accessToken: 'new-token' } });
    expect(f.storage.saveInstagramSpendConnection).not.toHaveBeenCalled();
  });
  it.each(['unauthorized account', 'invalid authorization', 'stale version', 'different currency', 'scheduled refresh'])('rejects a replacement on %s without writing', async issue => {
    const f = accountChangeFixture();
    if (issue === 'unauthorized account') {
      f.pending.accounts = [{ id: '123' }];
      f.input.accountChange.authorization = f.authorize();
    }
    if (issue === 'invalid authorization') f.input.accountChange.authorization.data = 'invalid';
    if (issue === 'stale version') f.input.expectedSourceMappingConfig = '{}';
    if (issue === 'different currency') f.account.mockResolvedValue({ id: 'act_456', name: 'New ads', account_status: 1, currency: 'USD' });
    if (issue === 'scheduled refresh') f.metadata.mockReturnValue({ refreshScope: { campaignId: 'campaign-a' } });
    const result = await f.invoke('/process', { ...f.input, selectedCampaignIds: ['11'] });
    expect(result.code).toBe(409);
    expect(f.storage.replaceSpendSourceWithRecords).not.toHaveBeenCalled();
    expect(f.provider).not.toHaveBeenCalled();
    expect(f.recompute).not.toHaveBeenCalled();
  });
  it('disconnect is owner-checked and scoped to the Instagram spend storage operation', async () => {
    const f = routeFixture(); await f.invoke('', {}, 'delete'); expect(f.storage.disconnectInstagramSpend).toHaveBeenCalledWith('campaign-a'); expect(f.recompute).toHaveBeenCalledTimes(1);
  });
});
