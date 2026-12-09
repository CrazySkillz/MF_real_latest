import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getWindsorInstagramReport, readWindsorInstagramPilot } from './services/windsor-instagram-spend';

const campaignId = '20cbfefa-f9e2-40bc-bd0e-38751eac5a5a';
const otherCampaign = '992c06fe-adeb-43f0-a6cd-27d08e9e9ea4';
const pilot = { campaignId, adAccountId: '123', adAccountName: 'Test ads', metaCampaignId: '11' };
const window = { accountId: '123', currency: 'EUR', timeZone: 'Europe/London',
  startDate: '2026-12-03', endDate: '2026-12-04', selectedCampaignIds: ['11'] };
const base = { account_id: 'act_123', campaign_id: '11', campaign: 'Instagram test',
  publisher_platform: 'instagram', account_currency: 'EUR', account_timezone: 'Europe/London' };
const rows = [{ ...base, date: '2026-12-03', spend: 1.5 }, { ...base, date: '2026-12-04', spend: '0.42' }];

describe('Windsor Instagram spend pilot', () => {
  const fetchReport = vi.fn<typeof fetch>();
  beforeEach(() => {
    fetchReport.mockReset();
    vi.stubGlobal('fetch', fetchReport);
    vi.stubEnv('WINDSOR_API_KEY', 'fixture-key');
    vi.stubEnv('WINDSOR_INSTAGRAM_PILOT', JSON.stringify(pilot));
  });
  afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });
  const replyWith = (data: unknown) => fetchReport.mockResolvedValue(new Response(JSON.stringify({ data })));

  it('only enables the exact campaign and checks the account and selected campaign before requesting data', async () => {
    expect(readWindsorInstagramPilot(campaignId)).toEqual(pilot);
    expect(readWindsorInstagramPilot(otherCampaign)).toBeNull();
    await expect(getWindsorInstagramReport(otherCampaign, window)).rejects.toThrow('does not match');
    await expect(getWindsorInstagramReport(campaignId, { ...window, accountId: '456' })).rejects.toThrow('does not match');
    await expect(getWindsorInstagramReport(campaignId, { ...window, selectedCampaignIds: ['22'] })).rejects.toThrow('does not match');
    expect(fetchReport).not.toHaveBeenCalled();
  });

  it('reads one account and Instagram campaign and returns exact dated spend', async () => {
    replyWith(rows);
    await expect(getWindsorInstagramReport(campaignId, window)).resolves.toMatchObject({ amount: 1.92, currency: 'EUR',
      records: [{ date: '2026-12-03', spend: '1.50' }, { date: '2026-12-04', spend: '0.42' }],
      campaigns: [{ id: '11', name: 'Instagram test', spend: 1.92 }],
    });
    const request = new URL(String(fetchReport.mock.calls[0][0]));
    expect(request.origin + request.pathname).toBe('https://connectors.windsor.ai/facebook');
    expect(request.searchParams.get('select_accounts')).toBe('123');
    expect(request.searchParams.get('date_from')).toBe('2026-12-03');
    expect(request.searchParams.get('date_to')).toBe('2026-12-04');
    expect(JSON.parse(request.searchParams.get('filter')!)).toEqual([
      ['publisher_platform', 'eq', 'instagram'], 'and', ['campaign_id', 'eq', '11'],
    ]);
    expect(request.searchParams.has('force_refresh')).toBe(false);
  });

  it.each([
    ['missing data', []],
    ['plan notice', [{ campaign: 'Uh-oh! Plan limit', spend: 0 }]],
    ['duplicate date', [...rows, rows[0]]],
    ['wrong placement', [{ ...rows[0], publisher_platform: 'facebook' }]],
    ['wrong account', [{ ...rows[0], account_id: 'act_456' }]],
    ['wrong campaign', [{ ...rows[0], campaign_id: '12' }]],
    ['wrong currency', [{ ...rows[0], account_currency: 'USD' }]],
    ['wrong time zone', [{ ...rows[0], account_timezone: 'UTC' }]],
    ['out-of-window date', [{ ...rows[0], date: '2026-12-02' }]],
  ])('rejects %s and retains saved spend', async (_label, data) => {
    replyWith(data);
    await expect(getWindsorInstagramReport(campaignId, window)).rejects.toThrow('Saved spend has been retained');
  });

  it('redacts provider errors that might contain the request credentials', async () => {
    fetchReport.mockRejectedValue(new Error('example error with fixture-key'));
    await expect(getWindsorInstagramReport(campaignId, window)).rejects.toThrow(
      'Windsor could not verify the Instagram spend report. Saved spend has been retained.',
    );
  });
});
