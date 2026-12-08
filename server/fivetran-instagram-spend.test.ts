import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { activateFivetranInstagram, deleteFivetranInstagram, fivetranInstagramSchema, getFivetranInstagramReport,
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
