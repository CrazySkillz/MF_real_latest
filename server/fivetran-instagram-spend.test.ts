import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { activateFivetranInstagram, deleteFivetranInstagram, fivetranInstagramSchema, getFivetranInstagramPreview, getFivetranInstagramReport,
  normalizeFivetranInstagramReport, provisionFivetranInstagram } from './services/fivetran-instagram-spend';

const query = vi.hoisted(() => vi.fn());
vi.mock('pg', () => ({ Pool: class { async connect() { return { query, release: vi.fn() }; } } }));

const scope = { id: 'mimo-connection', adAccountId: '1703002947864985', fivetranConnectionId: 'test_connection' };
const schema = fivetranInstagramSchema(scope.id);
const redirectUrl = 'https://app.mimosaas.app/api/auth/fivetran/instagram/callback';
const region = { startDate: '2026-12-01', endDate: '2026-12-06', currency: 'EUR', timeZone: 'Europe/London' };
const syncedAt = '2026-12-08T14:27:11.000Z';
const fact = (day: string, spend: string, changes: Record<string, unknown> = {}) => ({
  day, spend, account_id: scope.adAccountId, campaign_id: '52574850598035', campaign_name: 'CC_test – Instagram spend',
  account_currency: 'EUR', publisher_platform: 'instagram', ...changes,
});
const facts = [fact('2026-12-03', '1.5'), fact('2026-12-04', '0.42')];
const remote = (changes: Record<string, unknown> = {}) => ({
  id: scope.fivetranConnectionId, group_id: 'test_group', schema, service: 'facebook_ads', paused: false, succeeded_at: syncedAt,
  status: { setup_state: 'connected', sync_state: 'scheduled', is_historical_sync: false },
  config: { sync_mode: 'SpecificAccounts', accounts: [scope.adAccountId] }, ...changes,
});
const response = (data: unknown) => Response.json({ data });

describe('Instagram spend through Fivetran', () => {
  beforeEach(() => {
    vi.stubEnv('FIVETRAN_API_KEY', 'client-id');
    vi.stubEnv('FIVETRAN_API_SECRET', 'client-secret');
    vi.stubEnv('FIVETRAN_DESTINATION_GROUP_ID', 'test_group');
    vi.stubEnv('FIVETRAN_SPEND_DATABASE_URL', 'postgres://reader:password@pilot/mimosaas_fivetran_pilot');
    query.mockReset();
  });
  afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

  it('creates a paused connector for one account and requests the verified daily breakdown', async () => {
    const fetch = vi.fn()
      .mockResolvedValueOnce(response({ items: [] }))
      .mockResolvedValueOnce(response(remote({ paused: true, connect_card: { uri: 'https://fivetran.com/connect-card/setup?auth=test' } })));
    vi.stubGlobal('fetch', fetch);
    await expect(provisionFivetranInstagram({ ...scope, fivetranConnectionId: null }, redirectUrl)).resolves.toMatchObject({
      connectionId: 'test_connection', authUrl: 'https://fivetran.com/connect-card/setup?auth=test',
    });
    expect(fetch.mock.calls[0][0]).toContain(`group_id=test_group&schema=${schema}`);
    const request = JSON.parse(fetch.mock.calls[1][1].body);
    expect(request).toMatchObject({ paused: true, run_setup_tests: false, group_id: 'test_group',
      destination_schema_names: 'FIVETRAN_NAMING', connect_card_config: { redirect_uri: redirectUrl },
      config: { accounts: [scope.adAccountId], sync_mode: 'SpecificAccounts', custom_tables: [{ table_name: 'instagram_daily_spend', aggregation: 'Day', level: 'campaign', breakdowns: ['publisher_platform'] }] } });
    expect(request).not.toHaveProperty('sync_frequency');
  });

  it('reuses the connector on retry and validates its scope before handing out a new card', async () => {
    const fetch = vi.fn().mockResolvedValueOnce(response({ items: [remote()] }))
      .mockResolvedValueOnce(response(remote({ group_id: 'wrong_group' })));
    vi.stubGlobal('fetch', fetch);
    await expect(provisionFivetranInstagram({ ...scope, fivetranConnectionId: null }, redirectUrl)).rejects.toThrow('does not match');
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(fetch.mock.calls.every(([, options]) => options.method === 'GET')).toBe(true);
  });

  it('enables only the account and spend report tables after authorization', async () => {
    const schemas = { schemas: { [schema]: { name_in_destination: schema, tables: {
      ig: { name_in_destination: 'instagram_daily_spend', enabled: true },
      ads: { name_in_destination: 'account_history', enabled: true },
      prebuilt: { name_in_destination: 'delivery_platform', enabled: false },
    } } } };
    const fetch = vi.fn().mockResolvedValueOnce(response(remote({ paused: true, succeeded_at: null })))
      .mockResolvedValueOnce(response(schemas)).mockResolvedValueOnce(response(schemas)).mockResolvedValueOnce(response(remote()));
    vi.stubGlobal('fetch', fetch);
    await activateFivetranInstagram(scope);
    expect(JSON.parse(fetch.mock.calls[1][1].body)).toEqual({ exclude_mode: 'EXCLUDE' });
    const selection = JSON.parse(fetch.mock.calls[2][1].body);
    expect(selection.schema_change_handling).toBe('BLOCK_ALL');
    expect(selection.schemas[schema].tables).toEqual({ ads: { enabled: true }, ig: { enabled: true } });
    expect(JSON.parse(fetch.mock.calls[3][1].body)).toEqual({ paused: false, run_setup_tests: false });
  });

  it('enables only discovered spend fields and requests one re-sync of the two tables', async () => {
    const settings = { schema_change_handling: 'BLOCK_ALL', schemas: { [schema]: { name_in_destination: schema, enabled: true, tables: {
      ads: { name_in_destination: 'account_history', enabled: true, supports_columns_config: true },
      ig: { name_in_destination: 'instagram_daily_spend', enabled: true, supports_columns_config: true },
      other: { name_in_destination: 'unrelated_report', enabled: false, supports_columns_config: true },
    } } } };
    const enabled = { enabled: true };
    const disabled = { enabled: false, enabled_patch_settings: { allowed: true } };
    const fetch = vi.fn().mockResolvedValueOnce(response(remote({ succeeded_at: null }))).mockResolvedValueOnce(response(settings))
      .mockResolvedValueOnce(response({ columns: { name: enabled, currency: disabled, timezone_name: disabled, balance: disabled } }))
      .mockResolvedValueOnce(response({ columns: { account_id: enabled, account_currency: enabled, campaign_name: disabled, spend: disabled } }))
      .mockResolvedValueOnce(response(settings)).mockResolvedValueOnce(response({}));
    vi.stubGlobal('fetch', fetch);
    await activateFivetranInstagram(scope, true);
    expect(JSON.parse(fetch.mock.calls[4][1].body)).toEqual({ schemas: { [schema]: { tables: {
      ads: { columns: { currency: enabled, timezone_name: enabled } },
      ig: { columns: { campaign_name: enabled, spend: enabled } },
    } } } });
    expect(fetch.mock.calls[5][0]).toMatch(/\/resync$/);
    expect(JSON.parse(fetch.mock.calls[5][1].body)).toEqual({});
    expect(fetch.mock.calls).toHaveLength(6);
  });

  it('leaves configured spend fields alone when the campaign already has a saved source', async () => {
    const fetch = vi.fn().mockResolvedValue(response(remote()));
    vi.stubGlobal('fetch', fetch);
    await activateFivetranInstagram(scope);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('fails closed if the provider reports historical sync or the account scope changes', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response(remote({ status: { setup_state: 'connected',
      sync_state: 'rescheduled', is_historical_sync: true } }))));
    await expect(getFivetranInstagramReport(scope, region)).rejects.toThrow('sync is pending');
    expect(query).not.toHaveBeenCalled();
    const fetch = vi.fn().mockResolvedValue(response(remote({ config: { sync_mode: 'SpecificAccounts', accounts: ['9876'] } })));
    vi.stubGlobal('fetch', fetch);
    await expect(deleteFivetranInstagram(scope)).rejects.toThrow('does not match');
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it.each([204, 404])('finishes disconnect when Fivetran DELETE returns %s', async status => {
    const fetch = vi.fn().mockResolvedValueOnce(response(remote())).mockResolvedValueOnce(new Response(null, { status }));
    vi.stubGlobal('fetch', fetch);
    const timeout = vi.spyOn(AbortSignal, 'timeout');
    try {
      await expect(deleteFivetranInstagram(scope)).resolves.toBeUndefined();
      expect(timeout.mock.calls.map(([milliseconds]) => milliseconds)).toEqual([10_000, 65_000]);
    } finally { timeout.mockRestore(); }
    expect(fetch.mock.calls.map(([, options]) => options.method)).toEqual(['GET', 'DELETE']);
  });

  it.each([true, false])('checks the exact connector after a DELETE timeout (provider removed it: %s)', async removed => {
    const fetch = vi.fn().mockResolvedValueOnce(response(remote()))
      .mockRejectedValueOnce(new DOMException('The operation was aborted due to timeout', 'TimeoutError'))
      .mockResolvedValueOnce(removed ? new Response(null, { status: 404 }) : response(remote()));
    vi.stubGlobal('fetch', fetch);
    const disconnect = expect(deleteFivetranInstagram(scope));
    if (removed) await disconnect.resolves.toBeUndefined();
    else await disconnect.rejects.toThrow('Fivetran has not confirmed the disconnect yet.');
    expect(fetch.mock.calls.map(([, options]) => options.method)).toEqual(['GET', 'DELETE', 'GET']);
    expect(new Set(fetch.mock.calls.map(([url]) => url)).size).toBe(1);
  });

  it('finishes local cleanup on retry when Fivetran already removed the connector', async () => {
    const fetch = vi.fn().mockResolvedValueOnce(new Response(null, { status: 404 }));
    vi.stubGlobal('fetch', fetch);
    await expect(deleteFivetranInstagram(scope)).resolves.toBeUndefined();
    expect(fetch.mock.calls.map(([, options]) => options.method)).toEqual(['GET']);
  });

  it('identifies only a provider lookup that confirms the connection is missing', async () => {
    const fetch = vi.fn().mockResolvedValueOnce(new Response(null, { status: 404 }))
      .mockResolvedValueOnce(response(remote())).mockResolvedValueOnce(new Response(null, { status: 404 }));
    vi.stubGlobal('fetch', fetch);
    await expect(provisionFivetranInstagram(scope, redirectUrl)).rejects.toMatchObject({ code: 'FIVETRAN_CONNECTION_MISSING' });
    expect(fetch).toHaveBeenCalledTimes(1);
    await expect(provisionFivetranInstagram(scope, redirectUrl)).rejects.toMatchObject({ status: 404, code: undefined });
  });

  it('previews committed recent spend during backfill without allowing a full import', async () => {
    const syncing = remote({ succeeded_at: null, status: { setup_state: 'connected', sync_state: 'syncing', is_historical_sync: true,
      warnings: [{ code: 'facebook_entities_skipped', message: 'Skipped Entities' }] } });
    vi.stubGlobal('fetch', vi.fn().mockImplementation(() => Promise.resolve(response(syncing))));
    query.mockResolvedValueOnce({}).mockResolvedValueOnce({ rows: [{ name: 'campaign two', currency: 'EUR', timezone_name: 'Europe/London' }] })
      .mockResolvedValueOnce({ rows: facts }).mockResolvedValueOnce({});
    const window = { ...region, startDate: '2025-12-02' };
    const recent = await getFivetranInstagramPreview(scope, window);
    expect(recent).toMatchObject({ historyLoading: true, startDate: '2026-12-03', endDate: '2026-12-04',
      campaigns: [{ name: 'CC_test – Instagram spend', spend: 1.92 }] });
    expect(recent).not.toHaveProperty('records');
    expect(recent).not.toHaveProperty('amount');
    expect(query.mock.calls[2][1]).toEqual([scope.adAccountId, '2026-11-07', '2026-12-06']);
    await expect(getFivetranInstagramReport(scope, window)).rejects.toThrow('sync is pending');
    expect(query).toHaveBeenCalledTimes(4);
  });

  it('shows a pending state while tables are missing and refuses an unverified currency', async () => {
    const syncing = remote({ succeeded_at: null, status: { setup_state: 'connected', sync_state: 'syncing', is_historical_sync: true } });
    vi.stubGlobal('fetch', vi.fn().mockImplementation(() => Promise.resolve(response(syncing))));
    query.mockResolvedValueOnce({}).mockRejectedValueOnce({ code: '42P01' }).mockResolvedValueOnce({});
    await expect(getFivetranInstagramPreview(scope, region)).resolves.toMatchObject({ historyLoading: true, campaigns: [] });
    expect(query.mock.calls[2][0]).toBe('ROLLBACK');
    query.mockResolvedValueOnce({}).mockRejectedValueOnce({ code: '42703' }).mockResolvedValueOnce({});
    await expect(getFivetranInstagramPreview(scope, region)).resolves.toMatchObject({ historyLoading: true, campaigns: [] });

    query.mockResolvedValueOnce({}).mockResolvedValueOnce({ rows: [{ currency: 'USD', timezone_name: 'Europe/London' }] })
      .mockResolvedValueOnce({ rows: facts }).mockResolvedValueOnce({});
    await expect(getFivetranInstagramPreview(scope, region)).rejects.toThrow('currency and reporting time zone');
  });

  it('returns the complete report after the backfill finishes', async () => {
    vi.stubGlobal('fetch', vi.fn().mockImplementation(() => Promise.resolve(response(remote()))));
    query.mockResolvedValueOnce({}).mockResolvedValueOnce({ rows: [{ currency: 'EUR', timezone_name: 'Europe/London' }] })
      .mockResolvedValueOnce({ rows: facts }).mockResolvedValueOnce({});
    const report = await getFivetranInstagramPreview(scope, region);
    expect(report).toMatchObject({ startDate: region.startDate, endDate: region.endDate, amount: 1.92, syncedAt });
    expect(report).not.toHaveProperty('historyLoading');
  });

  it('reads the scoped report in a read-only transaction and returns exact pilot cents', async () => {
    vi.stubGlobal('fetch', vi.fn().mockImplementation(() => Promise.resolve(response(remote()))));
    query.mockResolvedValueOnce({}).mockResolvedValueOnce({ rows: [{ name: 'campaign two', currency: 'EUR', timezone_name: 'Europe/London' }] })
      .mockResolvedValueOnce({ rows: facts }).mockResolvedValueOnce({});
    const result = await getFivetranInstagramReport(scope, { ...region, selectedCampaignIds: [facts[0].campaign_id] });
    expect(result).toMatchObject({ amount: 1.92, accountName: 'campaign two', syncedAt, records: [{ date: '2026-12-03', spend: '1.50' }, { date: '2026-12-04', spend: '0.42' }] });
    expect(query.mock.calls[0][0]).toContain('READ ONLY');
    expect(query.mock.calls[2][0]).toContain(`"${schema}".instagram_daily_spend`);
    expect(query.mock.calls[2][0]).toContain("publisher_platform = 'instagram'");
    expect(query.mock.calls[2][1]).toEqual([scope.adAccountId, region.startDate, region.endDate]);
  });

  it('excludes unselected campaigns and refuses duplicate, foreign or missing facts', () => {
    const options = { ...region, accountId: scope.adAccountId, selectedCampaignIds: [facts[0].campaign_id] };
    expect(normalizeFivetranInstagramReport([...facts, fact('2026-12-04', '6', { campaign_id: '12' })], options).amount).toBe(1.92);
    expect(() => normalizeFivetranInstagramReport([...facts, facts[0]], options)).toThrow('conflicting');
    expect(() => normalizeFivetranInstagramReport([fact('2026-12-04', '6', { account_id: '12' })], options)).toThrow('conflicting');
    expect(() => normalizeFivetranInstagramReport([fact('2026-12-04', '6', { publisher_platform: 'facebook' })], options)).toThrow();
    expect(() => normalizeFivetranInstagramReport([], options)).toThrow('missing');
    expect(normalizeFivetranInstagramReport(facts, { ...options, selectedCampaignIds: [] })).toMatchObject({ amount: 0, records: [] });
  });
});
