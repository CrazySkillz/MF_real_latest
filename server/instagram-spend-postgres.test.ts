import { beforeAll, beforeEach, afterAll, describe, it, expect, vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { getTableColumns, getTableName, SQL } from 'drizzle-orm';
import { PgDialect } from 'drizzle-orm/pg-core';
import * as schema from '../shared/schema';
const database = vi.hoisted(() => ({ current: null as any }));
vi.mock('./db', () => ({ get db() { return database.current; }, pool: null }));
import { DatabaseStorage } from './storage';
import { fivetranInstagramSchema } from './services/fivetran-instagram-spend';
const url = process.env.GA4_TEST_DATABASE_URL || '';
if (url) { const u = new URL(url); if (u.hostname !== '127.0.0.1' || u.pathname !== '/ga4_alignment_test' || u.search || process.env.DATABASE_URL) throw new Error('Isolated local test database required'); }
const schemaName = `instagram_spend_${randomUUID().replaceAll('-', '')}`;
const tables = [schema.campaigns, schema.instagramConnections, schema.ga4Connections, schema.spendSources, schema.spendRecords, schema.ga4RefreshWork];
const storage = new DatabaseStorage(); let admin: Pool, pool: Pool, created = false;
const mapping = JSON.stringify({ platform: 'instagram', version: 1, selectedCampaignIds: ['11'] });
const source = { campaignId: 'a', sourceType: 'ad_platforms', platformContext: 'ga4', displayName: 'Instagram', currency: 'EUR', mappingConfig: mapping, isActive: true };
async function guard() { return { instagramSpend: { campaign: await storage.getCampaign('a'), connection: await storage.getInstagramConnection('a'), ga4Connection: (await storage.getGA4Connections('a'))[0] } }; }
async function save(id: string | null, options?: any) {
  return storage.replaceSpendSourceWithRecords('a', id, 'ad_platforms', 'ga4', source, [{ campaignId: 'a', date: '2026-12-01', spend: '12.30', currency: 'EUR', sourceType: 'ad_platforms' }], id ? mapping : undefined,
    options || await guard());
}
async function inventory() {
  const out: any = {}; for (const table of tables) out[getTableName(table)] = (await pool.query(`SELECT * FROM "${getTableName(table)}" ORDER BY id`)).rows; return out;
}
describe.skipIf(!url)('Instagram spend atomic persistence', () => {
  beforeAll(async () => {
    vi.stubEnv('TOKEN_ENCRYPTION_KEY', 'isolated-test-key');
    admin = new Pool({ connectionString: url }); await admin.query(`CREATE SCHEMA "${schemaName}"`); created = true;
    pool = new Pool({ connectionString: url, options: `-c search_path=${schemaName}`, max: 4 }); database.current = drizzle(pool, { schema });
    const dialect = new PgDialect();
    for (const table of tables) {
      const columns = Object.values(getTableColumns(table)).map((c: any) => {
        const d = c.default; const value = d instanceof SQL ? dialect.sqlToQuery(d).sql : typeof d === 'string' ? `'${d.replaceAll("'", "''")}'` : String(d);
        return `"${c.name}" ${c.getSQLType()}${c.notNull ? ' NOT NULL' : ''}${d !== undefined ? ` DEFAULT ${value}` : ''}${c.primary ? ' PRIMARY KEY' : ''}`;
      }); await pool.query(`CREATE TABLE "${getTableName(table)}" (${columns.join(',')})`);
    }
  });
  afterAll(async () => { await pool?.end(); if (created) await admin.query(`DROP SCHEMA "${schemaName}" CASCADE`); await admin?.end(); vi.unstubAllEnvs(); });
  beforeEach(async () => {
    for (const table of [...tables].reverse()) await pool.query(`DELETE FROM "${getTableName(table)}"`);
    for (const id of ['a', 'b']) {
      await database.current.insert(schema.campaigns).values({ id, name: id, ownerId: `owner-${id}`, currency: 'EUR', status: 'active', reportingTimeZone: 'Europe/London' });
      await database.current.insert(schema.ga4Connections).values({ id: `ga4-${id}`, campaignId: id, propertyId: '123', method: 'oauth', isActive: true, importStartDate: '2025-12-01' });
      await storage.saveInstagramSpendConnection(id, { campaignId: id, method: 'oauth', adAccountId: '123', accessToken: 'test-secret', spendOnly: true }, null);
      await database.current.insert(schema.spendSources).values({ ...source, id: `source-${id}`, campaignId: id });
      await database.current.insert(schema.spendRecords).values({ id: `record-${id}`, campaignId: id, spendSourceId: `source-${id}`, sourceType: 'ad_platforms', date: '2026-12-01', spend: '10', currency: 'EUR' });
    }
    await database.current.insert(schema.spendSources).values({ ...source, id: 'google-ads', displayName: 'Google Ads', mappingConfig: '{"platform":"google_ads"}' });
    await database.current.insert(schema.spendRecords).values({ id: 'google-record', campaignId: 'a', spendSourceId: 'google-ads', sourceType: 'ad_platforms', date: '2026-12-01', spend: '25', currency: 'EUR' });
  });
  it('encrypts credentials and atomically replaces one source while preserving another campaign and Google Ads', async () => {
    const before = await inventory(); await save('source-a'); const after = await inventory();
    expect(after.instagram_connections).toEqual(before.instagram_connections); expect(JSON.stringify(after.instagram_connections)).not.toContain('test-secret');
    expect(after.spend_records.filter((r: any) => r.spend_source_id !== 'source-a')).toEqual(before.spend_records.filter((r: any) => r.spend_source_id !== 'source-a'));
    expect(after.spend_records.filter((r: any) => r.spend_source_id === 'source-a').map((r: any) => r.spend)).toEqual(['12.30']);
    expect(after.campaigns).toEqual(before.campaigns);
  });
  it('clears Instagram spend from Total Spend and keeps the source available for editing', async () => {
    const before = await inventory();
    const cleared = JSON.stringify({ ...JSON.parse(mapping), selectedCampaignIds: [], amount: 0 });
    const date = '2026-12-01';
    await storage.replaceSpendSourceWithRecords('a', 'source-a', 'ad_platforms', 'ga4', { ...source, mappingConfig: cleared },
      [{ campaignId: 'a', date, spend: '0.00', currency: 'EUR', sourceType: 'ad_platforms' }], mapping, await guard());
    const after = await inventory();
    expect(after.instagram_connections).toEqual(before.instagram_connections);
    expect(after.spend_records.filter((row: any) => row.spend_source_id !== 'source-a')).toEqual(before.spend_records.filter((row: any) => row.spend_source_id !== 'source-a'));
    expect(await storage.getSpendSource('a', 'source-a', 'ga4')).toMatchObject({ isActive: true, mappingConfig: cleared });
    expect(await storage.getSpendBreakdownBySource('a', date, date, 'ga4')).toEqual(expect.arrayContaining([
      expect.objectContaining({ sourceId: 'source-a', spend: 0 }),
      expect.objectContaining({ sourceId: 'google-ads', spend: 25 }),
    ]));
    expect(await storage.getSpendTotalForRange('a', date, date, 'ga4')).toMatchObject({ totalSpend: 25, currency: 'EUR' });
  });
  it.each([false, true])('updates the connection and only its spend rows together (write fails: %s)', async failWrite => {
    const options = await guard();
    const connection = options.instagramSpend.connection!;
    const previousMapping = { platform: 'instagram', connectionId: connection.id, adAccountId: '123', selectedCampaignIds: ['11'] };
    const expectedMapping = JSON.stringify(previousMapping);
    await pool.query("UPDATE spend_sources SET mapping_config=$1 WHERE id='source-a'", [expectedMapping]);
    const replacementConnection = { adAccountId: '456', adAccountName: 'New ads', accessToken: 'replacement-token', expiresAt: new Date('2030-01-01') };
    const newMapping = JSON.stringify({ ...previousMapping, adAccountId: '456', selectedCampaignIds: ['22'] });
    const before = await inventory();
    const updating = storage.replaceSpendSourceWithRecords('a', 'source-a', 'ad_platforms', 'ga4', { ...source, mappingConfig: newMapping },
      [{ campaignId: 'a', date: failWrite ? null : '2026-12-01', spend: '12.30', currency: 'EUR', sourceType: 'ad_platforms' }] as any,
      expectedMapping, { instagramSpend: { ...options.instagramSpend, replacementConnection } } as any);
    if (failWrite) {
      await expect(updating).rejects.toThrow();
      expect(await inventory()).toEqual(before);
      return;
    }
    expect(await updating).toMatchObject({ id: 'source-a', mappingConfig: newMapping });
    const after = await inventory();
    expect(await storage.getInstagramConnection('a')).toMatchObject({ id: connection.id, adAccountId: '456', accessToken: 'replacement-token', spendOnly: true });
    expect(JSON.stringify(after.instagram_connections)).not.toContain('replacement-token');
    expect(after.instagram_connections.filter((row: any) => row.campaign_id === 'b')).toEqual(before.instagram_connections.filter((row: any) => row.campaign_id === 'b'));
    expect(after.spend_records.filter((row: any) => row.spend_source_id !== 'source-a')).toEqual(before.spend_records.filter((row: any) => row.spend_source_id !== 'source-a'));
    expect(after.spend_records.filter((row: any) => row.spend_source_id === 'source-a').map((row: any) => row.spend)).toEqual(['12.30']);
  });
  it.each(['owner', 'currency', 'timezone', 'disconnect', 'reconnect', 'mapping', 'deleted', 'main-platform', 'ga4-window'])('rejects stale %s before touching saved money', async issue => {
    const options = await guard();
    if (issue === 'ga4-window') await pool.query("UPDATE ga4_connections SET import_start_date='2026-01-01' WHERE campaign_id='a'");
    if (issue === 'owner') await pool.query("UPDATE campaigns SET owner_id='other' WHERE id='a'");
    if (issue === 'currency') await pool.query("UPDATE campaigns SET currency='USD' WHERE id='a'");
    if (issue === 'timezone') await pool.query("UPDATE campaigns SET reporting_time_zone='UTC' WHERE id='a'");
    if (issue === 'disconnect') await pool.query("DELETE FROM instagram_connections WHERE campaign_id='a'");
    if (issue === 'reconnect') await storage.updateInstagramConnection('a', { accessToken: 'different' });
    if (issue === 'mapping') await pool.query("UPDATE spend_sources SET mapping_config='{}' WHERE id='source-a'");
    if (issue === 'deleted') await pool.query("UPDATE spend_sources SET is_active=false WHERE id='source-a'");
    if (issue === 'main-platform') await pool.query("UPDATE instagram_connections SET spend_only=false WHERE campaign_id='a'");
    const before = await inventory(); await expect(save('source-a', options)).rejects.toThrow(); expect(await inventory()).toEqual(before);
  });
  it('rejects duplicate add and stale connection replacement without data changes', async () => {
    const before = await inventory(); await expect(save(null)).rejects.toThrow('already exists');
    await expect(storage.saveInstagramSpendConnection('a', { campaignId: 'a', adAccountId: '456', accessToken: 'new', method: 'oauth' }, null)).rejects.toThrow();
    expect(await inventory()).toEqual(before);
  });
  it('disconnect removes only this campaign Instagram spend and prevents in-flight replacement', async () => {
    const options = await guard();
    const before = await inventory(); await storage.disconnectInstagramSpend('a'); const after = await inventory();
    expect(after.instagram_connections).toEqual(before.instagram_connections.filter((r: any) => r.campaign_id === 'b'));
    expect(after.spend_records).toEqual(before.spend_records.filter((r: any) => r.spend_source_id !== 'source-a'));
    expect(after.spend_sources.find((r: any) => r.id === 'source-a').is_active).toBe(false);
    expect(after.campaigns).toEqual(before.campaigns); await expect(save('source-a', options)).rejects.toThrow(); expect(await inventory()).toEqual(after);
  });
  it('binds Windsor to one owned campaign and updates and disconnects only its Instagram source', async () => {
    const campaignId = randomUUID();
    await database.current.insert(schema.campaigns).values({ id: campaignId, name: 'Pilot', ownerId: 'owner-a',
      currency: 'EUR', status: 'active', reportingTimeZone: 'Europe/London' });
    await database.current.insert(schema.ga4Connections).values({ id: 'ga4-pilot', campaignId,
      propertyId: '123', method: 'oauth', isActive: true, importStartDate: '2025-12-01' });
    vi.stubEnv('WINDSOR_API_KEY', 'fixture-key');
    vi.stubEnv('WINDSOR_INSTAGRAM_PILOT', JSON.stringify({ campaignId,
      adAccountId: '123', adAccountName: 'Pilot ads', metaCampaignId: '11' }));
    try {
      await expect(storage.reserveWindsorInstagram('b', 'owner-b')).rejects.toThrow('unavailable');
      await expect(storage.reserveWindsorInstagram(campaignId, 'owner-b')).rejects.toThrow('you own');
      await storage.reserveWindsorInstagram(campaignId, 'owner-a');
      const connection = (await storage.getInstagramConnection(campaignId))!;
      await storage.reserveWindsorInstagram(campaignId, 'owner-a');
      expect(await storage.getInstagramConnection(campaignId)).toMatchObject({ id: connection.id, method: 'windsor', spendOnly: true, accessToken: null });
      const campaign = await storage.getCampaign(campaignId);
      const ga4Connection = (await storage.getGA4Connections(campaignId))[0];
      const input = { ...source, campaignId, mappingConfig: JSON.stringify({ platform: 'instagram', provider: 'windsor',
        version: 1, connectionId: connection.id, adAccountId: '123', selectedCampaignIds: ['11'] }) };
      const options = { instagramSpend: { campaign, connection, ga4Connection } };
      const records = [{ campaignId, date: '2026-12-03', spend: '1.50', currency: 'EUR', sourceType: 'ad_platforms' }];
      const saved = await storage.replaceSpendSourceWithRecords(campaignId, null, 'ad_platforms', 'ga4', input, records, undefined, options);
      const updated = await storage.replaceSpendSourceWithRecords(campaignId, saved.id, 'ad_platforms', 'ga4', input,
        [{ ...records[0], spend: '1.92' }], input.mappingConfig, options);
      expect(updated.id).toBe(saved.id);
      expect((await inventory()).ga4_refresh_work.filter((row: any) => row.campaign_id === campaignId)).toEqual([]);
      expect(await storage.getSpendTotalForRange(campaignId, '2026-12-03', '2026-12-03', 'ga4')).toMatchObject({ totalSpend: 1.92 });
      const otherBefore = (await inventory()).spend_records.filter((row: any) => row.campaign_id !== campaignId);
      await storage.disconnectInstagramSpend(campaignId);
      expect(await storage.getInstagramConnection(campaignId)).toBeUndefined();
      expect((await inventory()).spend_records).toEqual(otherBefore);
      await expect(storage.replaceSpendSourceWithRecords(campaignId, saved.id, 'ad_platforms', 'ga4', input, records,
        input.mappingConfig, options)).rejects.toThrow('inputs changed');
    } finally {
      vi.stubEnv('WINDSOR_API_KEY', undefined);
      vi.stubEnv('WINDSOR_INSTAGRAM_PILOT', undefined);
    }
  });

  it('keeps verified recent spend outside totals until the same source is promoted', async () => {
    await storage.disconnectInstagramSpend('a');
    const connection = await storage.reserveFivetranInstagram('a', 'owner-a', '555');
    await storage.configureFivetranInstagram('a', 'owner-a', connection.id, async () => ({ connectionId: 'remote-a' }));
    const options = await guard();
    const config = { platform: 'instagram', platformContext: 'ga4', provider: 'fivetran', connectionId: connection.id,
      version: 1, adAccountId: '555', selectedCampaignIds: ['11'], publisherPlatform: 'instagram', currency: 'EUR', startDate: '2025-12-01' };
    const recent = { ...source, isActive: false, mappingConfig: JSON.stringify({ ...config, historyLoading: true,
      amount: 1.92, recentStartDate: '2026-12-03', recentEndDate: '2026-12-04' }) };
    const staged = await storage.replaceSpendSourceWithRecords('a', null, 'ad_platforms', 'ga4', recent, [], undefined,
      { instagramSpend: { ...options.instagramSpend, historyLoading: true } } as any);
    expect(await storage.getPendingFivetranSpendSource('a')).toMatchObject({ id: staged.id, isActive: false });
    expect(await storage.getPendingFivetranSpendSource('b')).toBeUndefined();
    expect(await storage.getSpendSource('a', staged.id, 'ga4')).toBeUndefined();
    expect(await storage.getSpendTotalForRange('a', '2026-12-03', '2026-12-04', 'ga4')).toMatchObject({ totalSpend: 0 });
    const before = await inventory();
    expect(before.spend_records.some((row: any) => row.spend_source_id === staged.id)).toBe(false);
    await expect(storage.replaceSpendSourceWithRecords('a', null, 'ad_platforms', 'ga4', recent, [], undefined,
      { instagramSpend: { ...options.instagramSpend, historyLoading: true } } as any)).rejects.toThrow('already exists');
    const promoted = await storage.replaceSpendSourceWithRecords('a', staged.id, 'ad_platforms', 'ga4',
      { ...source, mappingConfig: JSON.stringify(config) }, [
        { campaignId: 'a', date: '2026-12-03', spend: '1.50', currency: 'EUR', sourceType: 'ad_platforms' },
        { campaignId: 'a', date: '2026-12-04', spend: '0.42', currency: 'EUR', sourceType: 'ad_platforms' },
      ], recent.mappingConfig, { instagramSpend: { ...options.instagramSpend, expectedPending: true } } as any);
    expect(promoted).toMatchObject({ id: staged.id, isActive: true });
    expect(await storage.getPendingFivetranSpendSource('a')).toBeUndefined();
    expect(await storage.getSpendTotalForRange('a', '2026-12-03', '2026-12-04', 'ga4')).toMatchObject({ totalSpend: 1.92 });
    const after = await inventory();
    expect(after.spend_records.filter((row: any) => row.spend_source_id !== staged.id)).toEqual(before.spend_records);
  });

  it('keeps recent spend after an unconfirmed disconnect and removes only that connection on retry', async () => {
    await storage.disconnectInstagramSpend('a');
    const connection = await storage.reserveFivetranInstagram('a', 'owner-a', '555');
    await storage.configureFivetranInstagram('a', 'owner-a', connection.id, async () => ({ connectionId: 'remote-a' }));
    const options = await guard();
    const recent = { ...source, isActive: false, mappingConfig: JSON.stringify({
      platform: 'instagram', platformContext: 'ga4', provider: 'fivetran', connectionId: connection.id, adAccountId: '555',
      selectedCampaignIds: ['11'], historyLoading: true, amount: 1.92, currency: 'EUR',
      recentStartDate: '2026-12-03', recentEndDate: '2026-12-04',
    }) };
    const pending = await storage.replaceSpendSourceWithRecords('a', null, 'ad_platforms', 'ga4', recent, [], undefined,
      { instagramSpend: { ...options.instagramSpend, historyLoading: true } } as any);
    const before = await inventory();
    vi.stubEnv('FIVETRAN_API_KEY', 'test-key');
    vi.stubEnv('FIVETRAN_API_SECRET', 'test-secret');
    vi.stubEnv('FIVETRAN_DESTINATION_GROUP_ID', 'group-a');
    const status = () => Response.json({ data: {
      id: 'remote-a', group_id: 'group-a', service: 'facebook_ads', schema: fivetranInstagramSchema(connection.id), paused: false,
      status: { setup_state: 'connected', sync_state: 'syncing', is_historical_sync: true },
      config: { sync_mode: 'SpecificAccounts', accounts: ['555'] },
    } });
    const fetch = vi.fn().mockResolvedValueOnce(status()).mockRejectedValueOnce(new DOMException('Timed out', 'TimeoutError'))
      .mockResolvedValueOnce(status()).mockResolvedValueOnce(new Response(null, { status: 404 }));
    vi.stubGlobal('fetch', fetch);
    try {
      await expect(storage.disconnectInstagramSpend('a')).rejects.toThrow('has not confirmed');
      expect(await inventory()).toEqual(before);
      await storage.disconnectInstagramSpend('a');
    } finally { vi.unstubAllGlobals(); }
    expect(fetch.mock.calls.map(([, options]) => options.method)).toEqual(['GET', 'DELETE', 'GET', 'GET']);
    expect(await storage.getPendingFivetranSpendSource('a')).toBeUndefined();
    const after = await inventory();
    expect(after.spend_sources.filter((row: any) => row.id !== pending.id)).toEqual(before.spend_sources.filter((row: any) => row.id !== pending.id));
    expect(after.spend_records).toEqual(before.spend_records);
    expect(after.instagram_connections).toEqual(before.instagram_connections.filter((row: any) => row.id !== connection.id));
    expect(after.campaigns).toEqual(before.campaigns);
  });

  it('replaces a stale reservation with an isolated warehouse and preserves all campaign spend', async () => {
    await storage.disconnectInstagramSpend('a');
    const reservation = await storage.reserveFivetranInstagram('a', 'owner-a', '555');
    await storage.configureFivetranInstagram('a', 'owner-a', reservation.id, async () => ({ connectionId: 'removed' }));
    const previous = { id: reservation.id, fivetranConnectionId: 'removed' };
    const before = await inventory();
    await expect(storage.reserveFivetranInstagram('a', 'owner-b', '555', previous)).rejects.toThrow('campaign you own');
    await expect(storage.reserveFivetranInstagram('a', 'owner-a', '555', { ...previous, fivetranConnectionId: 'foreign' })).rejects.toThrow('connection changed');
    expect(await inventory()).toEqual(before);
    const replacement = await storage.reserveFivetranInstagram('a', 'owner-a', '555', previous);
    expect(replacement).toMatchObject({ adAccountId: '555', fivetranConnectionId: null });
    expect(fivetranInstagramSchema(replacement.id)).not.toBe(fivetranInstagramSchema(reservation.id));
    expect(await storage.reserveFivetranInstagram('a', 'owner-a', '555')).toMatchObject({ id: replacement.id });
    await expect(storage.reserveFivetranInstagram('a', 'owner-a', '555', previous)).rejects.toThrow('connection changed');
    const after = await inventory();
    expect(after.spend_sources).toEqual(before.spend_sources);
    expect(after.spend_records).toEqual(before.spend_records);
    expect(after.campaigns).toEqual(before.campaigns);
    expect(after.instagram_connections.filter((row: any) => row.campaign_id === 'b')).toEqual(before.instagram_connections.filter((row: any) => row.campaign_id === 'b'));
  });

  it('reserves one Fivetran account, saves only its spend and removes its connector with the source', async () => {
    await storage.disconnectInstagramSpend('a');
    await expect(storage.reserveFivetranInstagram('a', 'owner-b', '555')).rejects.toThrow('campaign you own');
    const connection = await storage.reserveFivetranInstagram('a', 'owner-a', '555');
    expect(await storage.reserveFivetranInstagram('a', 'owner-a', '555')).toMatchObject({ id: connection.id, method: 'fivetran' });
    await expect(storage.reserveFivetranInstagram('a', 'owner-a', '666')).rejects.toThrow('existing Instagram account');
    await storage.configureFivetranInstagram('a', 'owner-a', connection.id, async () => ({ connectionId: 'remote-a' }));
    const options = await guard();
    const config = JSON.stringify({ platform: 'instagram', provider: 'fivetran', connectionId: connection.id,
      version: 1, adAccountId: '555', selectedCampaignIds: ['11'], publisherPlatform: 'instagram' });
    const before = await inventory();
    const saved = await storage.replaceSpendSourceWithRecords('a', null, 'ad_platforms', 'ga4', { ...source, mappingConfig: config },
      [{ campaignId: 'a', date: '2026-12-03', spend: '1.50', currency: 'EUR', sourceType: 'ad_platforms' },
        { campaignId: 'a', date: '2026-12-04', spend: '0.42', currency: 'EUR', sourceType: 'ad_platforms' }], undefined, options as any);
    expect(await storage.getSpendTotalForRange('a', '2026-12-03', '2026-12-04', 'ga4')).toMatchObject({ totalSpend: 1.92 });
    await expect(storage.saveInstagramSpendConnection('a', { campaignId: 'a', method: 'oauth', adAccountId: '555' }, connection.id)).rejects.toThrow();
    await expect(storage.reserveFivetranInstagram('a', 'owner-a', '555', { id: connection.id, fivetranConnectionId: 'remote-a' })).rejects.toThrow('saved Instagram spend');
    vi.stubEnv('FIVETRAN_API_KEY', 'test-key');
    vi.stubEnv('FIVETRAN_API_SECRET', 'test-secret');
    vi.stubEnv('FIVETRAN_DESTINATION_GROUP_ID', 'group-a');
    const fetch = vi.fn().mockResolvedValueOnce(Response.json({ data: {
      id: 'remote-a', group_id: 'group-a', service: 'facebook_ads', schema: fivetranInstagramSchema(connection.id), paused: false,
      status: { setup_state: 'connected', sync_state: 'scheduled', is_historical_sync: false },
      config: { sync_mode: 'SpecificAccounts', accounts: ['555'] },
    } })).mockResolvedValueOnce(new Response(null, { status: 204 }));
    vi.stubGlobal('fetch', fetch);
    try { await expect(storage.deleteSpendSourceWithRecords('a', saved.id, 'ga4')).resolves.toBe(true); }
    finally { vi.unstubAllGlobals(); }
    expect(fetch.mock.calls.map(([, options]) => options.method)).toEqual(['GET', 'DELETE']);
    const after = await inventory();
    expect(after.spend_records).toEqual(before.spend_records);
    expect(after.instagram_connections).toEqual(before.instagram_connections.filter((row: any) => row.campaign_id !== 'a'));
    expect(after.campaigns).toEqual(before.campaigns);
    expect(await storage.getSpendTotalForRange('a', '2026-12-03', '2026-12-04', 'ga4')).toMatchObject({ totalSpend: 0 });
  });
  it('rolls back replacement when a record fails validation', async () => {
    const before = await inventory(); await expect(storage.replaceSpendSourceWithRecords('a', 'source-a', 'ad_platforms', 'ga4', source,
      [{ campaignId: 'a', date: null, spend: '12.30', currency: 'EUR' } as any], mapping,
      await guard() as any)).rejects.toThrow();
    expect(await inventory()).toEqual(before);
  });
});
