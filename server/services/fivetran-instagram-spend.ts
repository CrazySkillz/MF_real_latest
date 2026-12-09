import { createHash } from 'node:crypto';
import { Pool } from 'pg';
import { z } from 'zod';
import { normalizeReportingTimeZone } from '../utils/reporting-timezone';

const reportName = 'instagram_daily_spend';
const accountName = 'account_history';
const spendFields = {
  [accountName]: ['name', 'currency', 'timezone_name'],
  [reportName]: ['account_id', 'account_currency', 'campaign_name', 'spend'],
};
const identifier = (value: string) => encodeURIComponent(value);
const accountIdFormat = /^\d{1,32}$/;
const providerIdFormat = /^[\w-]{1,128}$/;

export const fivetranInstagramContract = 'ga4_instagram_fivetran_v1';
export const fivetranInstagramCallbackPath = '/api/auth/fivetran/instagram/callback';

export type FivetranInstagramScope = { id: string; adAccountId: string; fivetranConnectionId?: string | null };
export class FivetranInstagramError extends Error {
  constructor(message: string, public readonly status = 409, public readonly waitingForSync = false, public readonly code?: 'FIVETRAN_CONNECTION_MISSING') { super(message); }
}

export function fivetranInstagramEnabled() {
  return process.env.INSTAGRAM_FIVETRAN_ENABLED === 'true'
    && Boolean(process.env.FIVETRAN_API_KEY && process.env.FIVETRAN_API_SECRET && process.env.FIVETRAN_SPEND_DATABASE_URL
      && process.env.FIVETRAN_DESTINATION_GROUP_ID && process.env.APP_BASE_URL);
}

export function fivetranInstagramSchema(id: string) {
  return 'mimo_ig_' + createHash('sha256').update(id).digest('hex').slice(0, 40);
}

const remoteSchema = z.object({
  id: z.string().regex(providerIdFormat),
  schema: z.string(),
  service: z.literal('facebook_ads'),
  group_id: z.string(),
  paused: z.boolean(),
  succeeded_at: z.string().nullish(),
  failed_at: z.string().nullish(),
  status: z.object({ setup_state: z.string(), sync_state: z.string(), is_historical_sync: z.boolean(),
    warnings: z.array(z.object({ code: z.string(), message: z.string() })).default([]) }),
  config: z.object({ sync_mode: z.literal('SpecificAccounts'), accounts: z.array(z.string()) }),
});

async function api(path: string, method = 'GET', body?: unknown, timeoutMs = 10_000) {
  if (!process.env.FIVETRAN_API_KEY || !process.env.FIVETRAN_API_SECRET || !process.env.FIVETRAN_DESTINATION_GROUP_ID) {
    throw new FivetranInstagramError('Connect Meta is temporarily unavailable.', 503);
  }
  const credentials = Buffer.from(`${process.env.FIVETRAN_API_KEY}:${process.env.FIVETRAN_API_SECRET}`).toString('base64');
  const response = await fetch(`https://api.fivetran.com/v1${path}`, {
    method, redirect: 'error',
    headers: { Authorization: `Basic ${credentials}`, Accept: 'application/json;version=2', 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(timeoutMs),
  });
  if (!response.ok) throw new FivetranInstagramError('The Meta connection could not be verified through Fivetran.', response.status === 404 ? 404 : 503);
  if (response.status === 204 || method === 'DELETE') return null;
  return (await response.json()).data;
}

function assertScope(scope: FivetranInstagramScope, data: unknown) {
  const parsed = remoteSchema.safeParse(data);
  if (!parsed.success || parsed.data.group_id !== process.env.FIVETRAN_DESTINATION_GROUP_ID ||
      parsed.data.schema !== fivetranInstagramSchema(scope.id) ||
      (scope.fivetranConnectionId && parsed.data.id !== scope.fivetranConnectionId) ||
      parsed.data.config.accounts.length !== 1 || parsed.data.config.accounts[0].replace(/^act_/, '') !== scope.adAccountId) {
    throw new FivetranInstagramError('The Fivetran connection does not match the selected Meta ad account.');
  }
  return parsed.data;
}

async function getRemote(scope: FivetranInstagramScope) {
  if (!scope.fivetranConnectionId || !providerIdFormat.test(scope.fivetranConnectionId)) {
    throw new FivetranInstagramError('Connect Meta to continue.');
  }
  const remote = await api('/connections/' + identifier(scope.fivetranConnectionId)).catch(error => {
    if (error instanceof FivetranInstagramError && error.status === 404) {
      throw new FivetranInstagramError('This Meta connection was removed. Select Reconnect Meta to authorize it again.', 404, true, 'FIVETRAN_CONNECTION_MISSING');
    }
    throw error;
  });
  return assertScope(scope, remote);
}

function getCardUrl(data: any) {
  const url = new URL(data?.connect_card?.uri);
  if (url.origin !== 'https://fivetran.com' || url.pathname !== '/connect-card/setup' || !url.searchParams.get('auth')) {
    throw new FivetranInstagramError('The Meta authorization link is unavailable.', 503);
  }
  return url.href;
}

export async function provisionFivetranInstagram(scope: FivetranInstagramScope, redirectUrl: string) {
  const connect_card_config = { redirect_uri: redirectUrl, hide_setup_guide: true };
  if (scope.fivetranConnectionId) {
    const remote = await getRemote(scope);
    const card = await api(`/connections/${identifier(remote.id)}/connect-card`, 'POST', { connect_card_config });
    return { connectionId: remote.id, authUrl: getCardUrl(card) };
  }
  const schema = fivetranInstagramSchema(scope.id);
  const group = process.env.FIVETRAN_DESTINATION_GROUP_ID!;
  // The destination schema is unique for this local connection. A retry can
  // recover a connector created before the local transaction committed.
  const query = new URLSearchParams({ group_id: group, schema, limit: '2' });
  const existing = await api(`/connections?${query}`);
  const matches = existing?.items?.filter((item: any) => item.schema === schema);
  if (!Array.isArray(matches) || matches.length > 1 || existing?.next_cursor) {
    throw new FivetranInstagramError('Could not verify the Fivetran destination.', 503);
  }
  if (matches[0]) return provisionFivetranInstagram({ ...scope, fivetranConnectionId: matches[0].id }, redirectUrl);
  const created = await api('/connections', 'POST', {
    group_id: group, service: 'facebook_ads', paused: true, run_setup_tests: false,
    destination_schema_names: 'FIVETRAN_NAMING', connect_card_config,
    config: {
      schema, sync_mode: 'SpecificAccounts', accounts: [scope.adAccountId], sync_metadata: true, timeframe_months: 'ALL_TIME',
      custom_tables: [{ table_name: reportName, config_type: 'Custom', aggregation: 'Day', level: 'campaign',
        breakdowns: ['publisher_platform'], fields: ['account_currency', 'account_id', 'campaign_id', 'campaign_name', 'spend'] }],
    },
  });
  const remote = assertScope(scope, created);
  return { connectionId: remote.id, authUrl: getCardUrl(created) };
}

async function enableDiscoveredSpendFields(path: string, schemaName: string) {
  const settings = await api(path + '/schemas');
  const schemas = Object.entries(settings?.schemas ?? {}) as Array<[string, {
    name_in_destination: string; enabled: boolean;
    tables: Record<string, { name_in_destination: string; enabled: boolean; supports_columns_config: boolean }>;
  }]>;
  const schema = schemas.find(([, value]) => value.name_in_destination === schemaName && value.enabled);
  if (!schema || settings.schema_change_handling !== 'BLOCK_ALL') return;

  // Facebook Ads exposes column configuration after its first schema discovery.
  const enabled = Object.entries(schema[1].tables).filter(([, table]) => table.enabled);
  if (enabled.length !== 2 || Object.keys(spendFields).some(name => !enabled.some(([, table]) =>
    table.name_in_destination === name && table.supports_columns_config))) return;

  const tableChanges = await Promise.all(enabled.map(async ([key, table]) => {
    const data = await api(`${path}/schemas/${identifier(schema[0])}/tables/${identifier(key)}/columns`);
    const required = spendFields[table.name_in_destination as keyof typeof spendFields];
    const missing = required.filter(name => data?.columns?.[name]?.enabled !== true);
    if (missing.some(name => data?.columns?.[name]?.enabled_patch_settings?.allowed !== true)) return null;
    return [key, { columns: Object.fromEntries(missing.map(name => [name, { enabled: true }])) }] as const;
  }));
  if (tableChanges.some(change => !change)) return;
  const tables = Object.fromEntries(tableChanges.filter(change => change !== null)
    .filter(([, table]) => Object.keys(table.columns).length > 0));
  if (!Object.keys(tables).length) return;
  await api(path + '/schemas', 'PATCH', { schemas: { [schema[0]]: { tables } } }, 45_000);
  // Discovery can load row keys before these fields are enabled. Re-fetch those rows once.
  await api(path + '/resync', 'POST', {}, 45_000);
}

export async function activateFivetranInstagram(scope: FivetranInstagramScope, discoverSpendFields = false) {
  const connection = await getRemote(scope);
  if (connection.status.setup_state !== 'connected') {
    throw new FivetranInstagramError('Finish authorizing the ad account in the Meta window.');
  }
  const path = '/connections/' + identifier(connection.id);
  if (!connection.paused) {
    if (discoverSpendFields) await enableDiscoveredSpendFields(path, connection.schema);
    return;
  }
  if (connection.succeeded_at) throw new FivetranInstagramError('This Fivetran connection is paused.');
  {
    const schema = await api(path + '/schemas/reload', 'POST', { exclude_mode: 'EXCLUDE' });
    const entry = Object.entries(schema?.schemas ?? {}).find(([, value]: [string, any]) => value?.name_in_destination === connection.schema);
    const tables = (entry?.[1] as any)?.tables;
    const accounts = Object.keys(tables ?? {}).find(key => tables[key].name_in_destination === accountName);
    const report = Object.keys(tables ?? {}).find(key => tables[key].name_in_destination === reportName);
    if (!entry || !accounts || !report) throw new FivetranInstagramError('Fivetran has not made the required report tables available yet.');
    // Facebook Ads supports table selection. Its reporting fields are configured on the custom report.
    const updated = await api(path + '/schemas', 'PATCH', { schema_change_handling: 'BLOCK_ALL', schemas: { [entry[0]]: {
      enabled: true, tables: { [accounts]: { enabled: true }, [report]: { enabled: true } },
    } } });
    const enabled = Object.values(updated?.schemas?.[entry[0]]?.tables ?? {}).filter((table: any) => table.enabled)
      .map((table: any) => table.name_in_destination);
    if (enabled.length !== 2 || !enabled.includes(accountName) || !enabled.includes(reportName)) {
      throw new FivetranInstagramError('Fivetran did not verify the Instagram reporting tables.');
    }
  }
  await api(path, 'PATCH', { paused: false, run_setup_tests: false });
}

export async function deleteFivetranInstagram(scope: FivetranInstagramScope) {
  if (!scope.fivetranConnectionId) return;
  try {
    const remote = await getRemote(scope);
    try {
      // Removing an active connection can outlast the normal read deadline.
      await api('/connections/' + identifier(remote.id), 'DELETE', undefined, 65_000);
    } catch (error) {
      if (error instanceof FivetranInstagramError && error.status === 404) return;
      // The provider may have removed it even if the DELETE response was lost.
      await getRemote(scope);
      throw new FivetranInstagramError('Fivetran has not confirmed the disconnect yet. Please try Disconnect again.', 503);
    }
  } catch (error) {
    if (error instanceof FivetranInstagramError && error.status === 404) return;
    if (error instanceof TypeError || (error instanceof DOMException && ['TimeoutError', 'AbortError'].includes(error.name))) {
      throw new FivetranInstagramError('Fivetran has not confirmed the disconnect yet. Please try Disconnect again.', 503);
    }
    throw error;
  }
}

const factSchema = z.object({
  day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  account_id: z.string().regex(accountIdFormat),
  campaign_id: z.string().regex(accountIdFormat),
  campaign_name: z.string().trim().min(1).max(500),
  account_currency: z.string().regex(/^[A-Z]{3}$/),
  publisher_platform: z.literal('instagram'),
  spend: z.string().regex(/^\d{1,9}(?:\.\d{1,2})?$/),
});

export function normalizeFivetranInstagramReport(rows: unknown[], scope: {
  accountId: string; currency: string; startDate: string; endDate: string; selectedCampaignIds?: string[];
}) {
  const campaigns = new Map<string, { id: string; name: string; cents: number }>();
  const seen = new Set<string>();
  const selected = scope.selectedCampaignIds && new Set(scope.selectedCampaignIds);
  const records = [];
  let total = 0;
  for (const row of rows) {
    const fact = factSchema.parse(row);
    const key = fact.campaign_id + '/' + fact.day;
    if (fact.account_id !== scope.accountId || fact.account_currency !== scope.currency ||
        fact.day < scope.startDate || fact.day > scope.endDate || seen.has(key)) {
      throw new FivetranInstagramError('The Instagram spend report contains conflicting account, currency or daily rows.');
    }
    seen.add(key);
    const [whole, fraction = ''] = fact.spend.split('.');
    const cents = Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
    const previous = campaigns.get(fact.campaign_id);
    campaigns.set(fact.campaign_id, { id: fact.campaign_id, name: fact.campaign_name, cents: (previous?.cents ?? 0) + cents });
    if (selected && !selected.has(fact.campaign_id)) continue;
    total += cents;
    records.push({ date: fact.day, spend: (cents / 100).toFixed(2), currency: scope.currency, subCampaignUrn: fact.campaign_id });
  }
  if (selected && Array.from(selected).some(id => !campaigns.has(id))) {
    throw new FivetranInstagramError('A selected Meta campaign is missing from the current sync. Saved spend has been retained.');
  }
  return { amount: total / 100, records, campaigns: Array.from(campaigns.values(), ({ cents, ...campaign }) => ({ ...campaign, spend: cents / 100 })) };
}

let warehouse: Pool | undefined;
async function readWarehouse(scope: FivetranInstagramScope, startDate: string, endDate: string, duringDiscovery = false) {
  if (!warehouse) {
    const url = new URL(process.env.FIVETRAN_SPEND_DATABASE_URL!);
    // The warehouse uses a separate reader role and Render's private network.
    // Only local, trusted configuration selects the database and credentials.
    warehouse = new Pool({ host: url.hostname, port: Number(url.port || 5432), database: decodeURIComponent(url.pathname.slice(1)),
      user: decodeURIComponent(url.username), password: decodeURIComponent(url.password), max: 3,
      application_name: 'mimosaas-fivetran-spend', connectionTimeoutMillis: 4000, statement_timeout: 6000 });
  }
  const schema = fivetranInstagramSchema(scope.id);
  const client = await warehouse.connect();
  try {
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const account = await client.query(`SELECT name, currency, timezone_name FROM "${schema}".account_history
      WHERE id::text = $1 ORDER BY _fivetran_synced DESC LIMIT 1`, [scope.adAccountId]);
    const facts = await client.query(`SELECT date::text AS day, account_id::text, campaign_id::text, campaign_name,
      account_currency, publisher_platform, spend::text FROM "${schema}".instagram_daily_spend
      WHERE account_id::text = $1 AND publisher_platform = 'instagram' AND date BETWEEN $2::date AND $3::date
      ORDER BY date, campaign_id LIMIT 20001`, [scope.adAccountId, startDate, endDate]);
    await client.query('COMMIT');
    if (facts.rows.length > 20000) throw new FivetranInstagramError('This ad account has too many daily spend rows to import.');
    return { account: account.rows[0], rows: facts.rows };
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    const code = (error as any)?.code;
    if (code === '42P01' || (duringDiscovery && code === '42703')) return null;
    throw error;
  } finally { client.release(); }
}

type SpendWindow = { currency: string; timeZone: string; startDate: string; endDate: string };

const pendingSpendMapping = z.object({
  platform: z.literal('instagram'), provider: z.literal('fivetran'), platformContext: z.literal('ga4'),
  historyLoading: z.literal(true), connectionId: z.string().min(1), adAccountId: z.string().regex(accountIdFormat),
  amount: z.number().finite().nonnegative(), currency: z.string().regex(/^[A-Z]{3}$/),
  selectedCampaignIds: z.array(z.string().regex(accountIdFormat)).min(1).max(200),
  recentStartDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), recentEndDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
});

export function readPendingFivetranSpend(source: {
  isActive: boolean; sourceType: string; platformContext?: string | null; mappingConfig?: string | null;
} | null | undefined) {
  if (!source || source.isActive !== false || source.sourceType !== 'ad_platforms' || source.platformContext !== 'ga4') return;
  try {
    const mapping = pendingSpendMapping.safeParse(JSON.parse(source.mappingConfig || '{}'));
    if (mapping.success && mapping.data.recentStartDate <= mapping.data.recentEndDate) return mapping.data;
  } catch { /* An unrelated legacy source may have invalid configuration. */ }
}

function verifyAccount(account: { currency: string; timezone_name: string } | undefined, { currency, timeZone }: SpendWindow) {
  let matchesTimeZone = false;
  try {
    const canonical = (zone: string) => new Intl.DateTimeFormat('en', { timeZone: zone }).resolvedOptions().timeZone;
    matchesTimeZone = !!account?.timezone_name && canonical(account.timezone_name) === canonical(normalizeReportingTimeZone(timeZone));
  } catch { /* An unknown provider time zone cannot be matched. */ }
  if (!matchesTimeZone || account?.currency !== currency) {
    throw new FivetranInstagramError('The Meta ad account currency and reporting time zone must match this campaign.');
  }
}

export async function getFivetranInstagramPreview(scope: FivetranInstagramScope, window: SpendWindow & { selectedCampaignIds?: string[] }) {
  const remote = await getRemote(scope);
  if (remote.status.setup_state !== 'connected' || remote.paused) throw new FivetranInstagramError('Reconnect Instagram spend to continue.');
  if (!remote.status.is_historical_sync) {
    try { return await getFivetranInstagramReport(scope, window); }
    catch (error) {
      if (!(error instanceof FivetranInstagramError && error.waitingForSync && !error.code)) throw error;
    }
  }

  const recentStart = new Date(`${window.endDate}T00:00:00Z`);
  recentStart.setUTCDate(recentStart.getUTCDate() - 29);
  const recentDate = recentStart.toISOString().slice(0, 10);
  const startDate = window.startDate > recentDate ? window.startDate : recentDate;
  const preview = { currency: window.currency, timeZone: window.timeZone, startDate, endDate: window.endDate, historyLoading: true as const,
    campaigns: [] as Array<{ id: string; name: string; spend: number }>, recentAmount: undefined as number | undefined };
  const batch = await readWarehouse(scope, startDate, window.endDate, true);
  if (!batch?.account) return preview;
  verifyAccount(batch.account, window);
  const bounds = { ...window, startDate, accountId: scope.adAccountId };
  const observed = normalizeFivetranInstagramReport(batch.rows, { ...bounds, selectedCampaignIds: undefined });
  if (!observed.records.length || window.selectedCampaignIds?.some(id => !observed.campaigns.some(campaign => campaign.id === id))) return preview;

  const selected = window.selectedCampaignIds ? normalizeFivetranInstagramReport(batch.rows, bounds) : observed;
  if (!selected.records.length) return preview;
  // A date without a committed row is not evidence of zero spend.
  return { ...preview, campaigns: observed.campaigns, recentAmount: selected.amount,
    startDate: selected.records[0].date, endDate: selected.records[selected.records.length - 1].date };
}

export async function getFivetranInstagramReport(scope: FivetranInstagramScope, {
  currency, timeZone, startDate, endDate, selectedCampaignIds,
}: SpendWindow & { selectedCampaignIds?: string[] }) {
  const readySync = async () => {
    const remote = await getRemote(scope);
    if (remote.status.setup_state !== 'connected' || remote.paused) throw new FivetranInstagramError('Reconnect Instagram spend to continue.');
    if (remote.status.is_historical_sync || remote.status.sync_state === 'syncing' || !remote.succeeded_at ||
        !Number.isFinite(Date.parse(remote.succeeded_at)) ||
        (remote.failed_at && Date.parse(remote.failed_at) >= Date.parse(remote.succeeded_at)) ||
        remote.status.warnings.some(warning => /skip|no data|breakdown|permission/i.test(warning.code + ' ' + warning.message))) {
      throw new FivetranInstagramError('The Instagram spend sync is pending or incomplete. Try again after a successful Fivetran sync.', 409, true);
    }
    return remote.succeeded_at;
  };
  const syncedAt = await readySync();
  const batch = await readWarehouse(scope, startDate, endDate);
  if (!batch) throw new FivetranInstagramError('Fivetran is still preparing the first Instagram spend report.', 409, true);
  const { account, rows } = batch;
  verifyAccount(account, { currency, timeZone, startDate, endDate });
  if (await readySync() !== syncedAt) throw new FivetranInstagramError('The Instagram spend sync changed during import. Try again.', 409, true);
  return { ...normalizeFivetranInstagramReport(rows, { accountId: scope.adAccountId, currency, startDate, endDate, selectedCampaignIds }),
    currency, timeZone, startDate, endDate, accountName: String(account.name || scope.adAccountId), syncedAt };
}
