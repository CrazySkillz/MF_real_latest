import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { getFinancialImportRequestId, completeFinancialImportRequest } from '@/lib/utils';
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from '@/components/ui/alert-dialog';

type Preview = { campaigns: Array<{ id: string; name: string; spend: number }>; currency: string; timeZone: string; startDate: string; endDate: string };
type AccountChange = { accountId: string; authorization: unknown };
export function InstagramSpendSetup({ campaignId, sourceId, onSaved }: { campaignId: string; sourceId?: string; onSaved: () => void }) {
  const [status, setStatus] = useState<any>(null);
  const [loadedPreview, setPreview] = useState<(Preview & { accountChange?: AccountChange }) | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [pending, setPending] = useState<any>(null);
  const [accountId, setAccountId] = useState('');
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  const generation = useRef(0);
  const popupCleanup = useRef<() => void>(() => {});
  const base = `/api/campaigns/${campaignId}/ga4/instagram-spend`;
  const isEditing = Boolean(sourceId || status?.source);
  const authorizedAccounts = pending?.accounts || [];
  const preview = !pending || (loadedPreview?.accountChange?.accountId === accountId && loadedPreview.accountChange.authorization === pending.authorization)
    ? loadedPreview : null;
  const existingId = sourceId || status?.source?.id;
  const sourceVersion = existingId ? { sourceId: existingId, expectedSourceMappingConfig: status?.source?.mappingConfig } : {};
  async function request(url: string, body?: any, headers?: Record<string, string>, method?: string) {
    const id = generation.current;
    const response = await fetch(url, { credentials: 'include', method: method || (body === undefined ? 'GET' : 'POST'),
      headers: body === undefined ? undefined : { 'Content-Type': 'application/json', ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
    const data = await response.json();
    if (id !== generation.current) throw new Error('Instagram setup was closed');
    if (!response.ok || !data || data.error) throw new Error(data?.error || data?.message || 'Instagram spend is unavailable. Try again.');
    return data;
  }
  async function loadStatus() {
    const data = await request(base);
    if (typeof data.connected !== 'boolean') throw new Error('Instagram connection status is unavailable');
    const mapping = data.source ? JSON.parse(data.source.mappingConfig) : null;
    setStatus({ ...data, savedAccountId: mapping?.adAccountId });
    setSelected(mapping?.selectedCampaignIds || []);
  }
  async function loadPreview(accountChange?: AccountChange) {
    const data: Preview = await request(`${base}/preview`, accountChange ? { ...sourceVersion, accountChange } : {});
    if (!Array.isArray(data.campaigns) || !/^[A-Z]{3}$/.test(data.currency) || typeof data.timeZone !== 'string'
      || !/^\d{4}-\d{2}-\d{2}$/.test(data.startDate) || !/^\d{4}-\d{2}-\d{2}$/.test(data.endDate)
      || new Set(data.campaigns.map(c => c?.id)).size !== data.campaigns.length
      || data.campaigns.some(c => !c || typeof c.id !== 'string' || typeof c.name !== 'string' || !Number.isFinite(c.spend) || c.spend < 0)) throw new Error('Instagram campaign preview is invalid');
    setSelected(ids => accountChange ? [] : ids.filter(id => data.campaigns.some(c => c.id === id)));
    setPreview({ ...data, accountChange });
  }
  useEffect(() => {
    generation.current++; void run(loadStatus);
    return () => { generation.current++; popupCleanup.current(); };
  }, [campaignId]);
  async function run(action: () => Promise<void>) {
    const id = generation.current;
    setBusy(true); setError('');
    try { await action(); } catch (e: any) { if (id === generation.current) setError(e.message || 'Instagram spend is unavailable. Try again.'); } finally { if (id === generation.current) setBusy(false); }
  }
  function connect() {
    popupCleanup.current();
    const popup = window.open('about:blank', 'instagram-spend-oauth', 'width=600,height=720');
    if (!popup) { setError('Allow popups to connect Instagram through Meta.'); return; }
    popupCleanup.current = () => { if (!popup.closed) popup.close(); };
    void run(async () => {
      try {
        const data = await request('/api/auth/meta/connect', { campaignId, spendOnly: true, instagramSpend: true });
        if (typeof data.authUrl !== 'string' || new URL(data.authUrl).origin !== 'https://www.facebook.com') throw new Error('Instagram authorization is unavailable');
        const receive = (event: MessageEvent) => {
          if (event.origin !== window.location.origin || event.source !== popup) return;
          if (event.data?.type === 'instagram_spend_auth_success' && event.data.campaignId === campaignId && Array.isArray(event.data.accounts)) {
            setPending(event.data);
            setAccountId(event.data.accounts.some((account: any) => account.id === status?.savedAccountId) ? status.savedAccountId : '');
            setPreview(null);
            popupCleanup.current();
          } else if (event.data?.type === 'meta_auth_error') { setError(event.data.error || 'Instagram authorization failed'); popupCleanup.current(); }
        };
        window.addEventListener('message', receive);
        const timer = window.setInterval(() => { if (popup.closed) popupCleanup.current(); }, 500);
        popupCleanup.current = () => { window.removeEventListener('message', receive); window.clearInterval(timer); if (!popup.closed) popup.close(); };
        popup.location.href = data.authUrl;
      } catch (e) { popup.close(); throw e; }
    });
  }
  const money = (amount: number) => new Intl.NumberFormat(undefined, { style: 'currency', currency: preview?.currency || 'EUR' }).format(amount);
  return <div className="space-y-5">
    <p>Connect through Meta to import spend from Instagram ads only. Choose the ad account and campaigns to include.</p>
    <p className="text-sm text-muted-foreground">Facebook spend is excluded. The ad-account currency and time zone must match this campaign.</p>
    {error && <div role="alert" className="rounded-lg border border-red-300 p-3 text-red-700">{error}</div>}
    {status?.conflict ? <p>This campaign already has a separate Instagram Connected Platform. Its connection has been preserved.</p> : pending ? authorizedAccounts.length ? <div className="space-y-3">
      <Label htmlFor="instagram-spend-account">Meta ad account</Label>
      <Select value={accountId} onValueChange={value => { setAccountId(value); setPreview(null); }} disabled={busy}><SelectTrigger id="instagram-spend-account"><SelectValue placeholder="Choose ad account" /></SelectTrigger>
        <SelectContent>{authorizedAccounts.map((account: any) => <SelectItem key={account.id} value={account.id}>{account.name} · {account.id}</SelectItem>)}</SelectContent></Select>
      <Button disabled={!accountId || busy} onClick={() => void run(async () => {
        setPreview(null);
        if (isEditing && accountId !== status.savedAccountId) {
          await loadPreview({ accountId, authorization: pending.authorization });
          return;
        }
        await request(`${base}/account`, { accountId, authorization: pending.authorization });
        setPending(null);
        await loadStatus();
        if (isEditing) await loadPreview();
      })}>Use this account</Button>
    </div> : <div className="space-y-3">
      <p>No eligible Meta ad accounts were authorized.</p>
      <Button variant="outline" disabled={busy} onClick={connect}>{isEditing ? 'Reconnect/Change account' : 'Reconnect'}</Button>
    </div> : <div className="flex items-center gap-3 flex-wrap">
      {status?.connected && <span>Connected: {status.accountName}</span>}
      {status?.connected && <AlertDialog><AlertDialogTrigger asChild><Button variant="outline" disabled={busy}>Disconnect</Button></AlertDialogTrigger>
        <AlertDialogContent><AlertDialogHeader><AlertDialogTitle>Disconnect Instagram spend?</AlertDialogTitle><AlertDialogDescription>This removes this campaign’s Instagram spend source, imported spend rows and spend connection. Other sources are preserved.</AlertDialogDescription></AlertDialogHeader>
          <AlertDialogFooter><AlertDialogCancel>Cancel</AlertDialogCancel><AlertDialogAction onClick={() => void run(async () => { await request(base, undefined, undefined, 'DELETE'); onSaved(); })}>Disconnect</AlertDialogAction></AlertDialogFooter>
        </AlertDialogContent></AlertDialog>}
      <Button variant={status?.connected ? 'outline' : 'default'} disabled={busy || !status} onClick={connect}>{isEditing ? 'Reconnect/Change account' : status?.connected ? 'Reconnect / Change account' : 'Connect Instagram'}</Button>
      {status?.connected && <Button disabled={busy} onClick={() => void run(loadPreview)}>{preview ? 'Reload campaigns' : 'Load campaigns'}</Button>}
    </div>}
    {!status && <Button variant="outline" disabled={busy} onClick={() => void run(loadStatus)}>Retry connection status</Button>}
    {preview && <div className="space-y-3">
      <p className="text-sm text-muted-foreground">Instagram spend: {preview.startDate} – {preview.endDate} ({preview.timeZone})</p>
      <p className="text-sm">Select the campaigns that belong to this campaign. Do not import the same spend again from another source.</p>
      <div className="max-h-80 overflow-y-auto rounded-lg border divide-y">
        {preview.campaigns.map(c => <label key={c.id} className="flex items-center gap-3 p-3 cursor-pointer">
          <Checkbox checked={selected.includes(c.id)} disabled={busy} onCheckedChange={checked => setSelected(ids => checked ? [...ids, c.id] : ids.filter(id => id !== c.id))} />
          <span className="flex-1">{c.name}</span><span>{money(c.spend)}</span>
        </label>)}
        {!preview.campaigns.length && <p className="p-3">No campaigns found in this ad account.</p>}
      </div>
      <p>Selected Instagram spend: <strong>{money(preview.campaigns.filter(c => selected.includes(c.id)).reduce((sum, c) => sum + c.spend, 0))}</strong></p>
      <p className="text-sm text-muted-foreground">Saved selections update automatically at the campaign’s existing scheduled refreshes.</p>
      <Button disabled={busy || !selected.length || selected.some(id => !preview.campaigns.some(c => c.id === id))} onClick={() => void run(async () => {
        const importId = !existingId ? getFinancialImportRequestId(campaignId, 'spend:instagram') : undefined;
        const accountChange = preview.accountChange;
        const result = await request(`${base}/process`, { selectedCampaignIds: selected, ...sourceVersion, ...(accountChange ? { accountChange } : {}) }, importId ? { 'x-import-request-id': importId } : undefined);
        if (result.success !== true) throw new Error('Instagram spend save was not confirmed');
        if (importId) completeFinancialImportRequest(campaignId, 'spend:instagram', importId);
        if (result.derivedValuesUpdated === false) { setPending(null); if (accountChange) setPreview(null); await loadStatus(); setError('Spend was saved. Reload the page to retry updating financial totals.'); return; }
        onSaved();
      })}>{isEditing ? 'Update campaign' : 'Import spend'}</Button>
    </div>}
  </div>;
}
