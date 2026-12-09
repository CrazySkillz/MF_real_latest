import { z } from 'zod';
import { normalizeFivetranInstagramReport } from './fivetran-instagram-spend';

export const windsorInstagramContract = 'ga4_instagram_windsor_pilot_v1';
export class WindsorInstagramReadError extends Error {}

const id = z.string().regex(/^\d{1,32}$/);
const pilotSchema = z.object({
  campaignId: z.string().uuid(),
  adAccountId: id,
  adAccountName: z.string().trim().min(1).max(200),
  metaCampaignId: id,
}).strict();

export function readWindsorInstagramPilot(campaignId: string) {
  if (!process.env.WINDSOR_API_KEY?.trim()) return null;
  try {
    const pilot = pilotSchema.safeParse(JSON.parse(process.env.WINDSOR_INSTAGRAM_PILOT || 'null'));
    return pilot.success && pilot.data.campaignId === campaignId ? pilot.data : null;
  } catch {
    return null;
  }
}

const date = z.string().date();
const maxRows = 1200;
const reportSchema = z.object({
  data: z.array(z.object({
    date,
    account_id: z.union([z.string().regex(/^(act_)?\d{1,32}$/), z.number().int().safe().nonnegative()]),
    campaign_id: z.union([id, z.number().int().safe().nonnegative()]),
    campaign: z.string().trim().min(1).max(500),
    publisher_platform: z.literal('instagram'),
    account_currency: z.string().regex(/^[A-Z]{3}$/),
    account_timezone: z.string().min(1),
    spend: z.union([z.string(), z.number()]),
  })).min(1).max(maxRows - 1),
  error: z.never().optional(),
});

export async function getWindsorInstagramReport(campaignId: string, scope: {
  accountId: string; currency: string; timeZone: string; startDate: string; endDate: string; selectedCampaignIds?: string[];
}) {
  const pilot = readWindsorInstagramPilot(campaignId);
  if (!pilot || scope.accountId !== pilot.adAccountId ||
      scope.selectedCampaignIds && (scope.selectedCampaignIds.length > 1 || scope.selectedCampaignIds.some(id => id !== pilot.metaCampaignId))) {
    throw new Error('The Windsor pilot does not match the saved Instagram spend source.');
  }
  if (!date.safeParse(scope.startDate).success || !date.safeParse(scope.endDate).success || scope.startDate > scope.endDate ||
      Date.parse(scope.endDate) - Date.parse(scope.startDate) > 1095 * 86400000) {
    throw new Error('Select a valid Windsor Instagram spend date range of at most three years.');
  }

  const query = new URLSearchParams({
    api_key: process.env.WINDSOR_API_KEY!.trim(),
    select_accounts: pilot.adAccountId,
    date_from: scope.startDate,
    date_to: scope.endDate,
    fields: 'date,account_id,campaign_id,campaign,publisher_platform,account_currency,account_timezone,spend',
    filter: JSON.stringify([['publisher_platform', 'eq', 'instagram'], 'and', ['campaign_id', 'eq', pilot.metaCampaignId]]),
    _max_rows: String(maxRows),
    _renderer: 'json',
  });
  const retained = 'Windsor could not verify the Instagram spend report. Saved spend has been retained.';
  let payload: unknown;
  try {
    const response = await fetch('https://connectors.windsor.ai/facebook?' + query, {
      redirect: 'error', signal: AbortSignal.timeout(90_000), headers: { Accept: 'application/json' },
    });
    if (!response.ok) throw new WindsorInstagramReadError(retained);
    payload = await response.json();
  } catch {
    // Network and parsing errors can contain the query URL, which carries the key.
    throw new WindsorInstagramReadError(retained);
  }
  const parsed = reportSchema.safeParse(payload);
  if (!parsed.success) throw new WindsorInstagramReadError(retained);
  const zone = (value: string) => new Intl.DateTimeFormat('en', { timeZone: value }).resolvedOptions().timeZone;
  try {
    const targetZone = zone(scope.timeZone);
    const facts = parsed.data.data.map(row => {
      if (String(row.campaign_id) !== pilot.metaCampaignId || zone(row.account_timezone) !== targetZone) {
        throw new WindsorInstagramReadError(retained);
      }
      return {
        day: row.date, account_id: String(row.account_id).replace(/^act_/, ''), campaign_id: String(row.campaign_id),
        campaign_name: row.campaign, publisher_platform: row.publisher_platform, account_currency: row.account_currency, spend: String(row.spend),
      };
    });
    return { ...normalizeFivetranInstagramReport(facts, scope), currency: scope.currency, timeZone: scope.timeZone,
      startDate: scope.startDate, endDate: scope.endDate };
  } catch {
    throw new WindsorInstagramReadError(retained);
  }
}
