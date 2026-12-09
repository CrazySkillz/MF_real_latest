import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { getFinancialImportRequestId, completeFinancialImportRequest } from '@/lib/utils';
import { useToast } from '@/hooks/use-toast';
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from '@/components/ui/alert-dialog';

type Preview = { campaigns: Array<{ id: string; name: string; spend: number }>; currency: string; timeZone: string; startDate: string; endDate: string; historyLoading?: true };
type AccountChange = { accountId: string; authorization: unknown };
type SavedMapping = Omit<Preview, 'campaigns'> & {
  adAccountId?: string;
  adAccountName?: string;
  selectedCampaignIds: string[];
  selectedCampaigns?: Preview['campaigns'];
  recentStartDate?: string;
  recentEndDate?: string;
};

function readSavedMapping(config?: string | null): SavedMapping | null {
  try {
    const mapping = JSON.parse(config || 'null');
    if (mapping?.platform !== 'instagram') return null;
    return {
      ...mapping,
      selectedCampaignIds: Array.isArray(mapping.selectedCampaignIds)
        ? mapping.selectedCampaignIds.filter((id: unknown) => typeof id === 'string') : [],
    };
  } catch {
    return null;
  }
}

function isValidPreview(data: Preview | null): data is Preview {
  return !!data && Array.isArray(data.campaigns) && /^[A-Z]{3}$/.test(data.currency) && typeof data.timeZone === 'string'
    && /^\d{4}-\d{2}-\d{2}$/.test(data.startDate) && /^\d{4}-\d{2}-\d{2}$/.test(data.endDate)
    && new Set(data.campaigns.map(c => c?.id)).size === data.campaigns.length
    && data.campaigns.every(c => c && typeof c.id === 'string' && typeof c.name === 'string' && Number.isFinite(c.spend) && c.spend >= 0);
}

export function InstagramSpendSetup({ campaignId, sourceId, initialMappingConfig, onSaved }: {
  campaignId: string;
  sourceId?: string;
  initialMappingConfig?: string | null;
  onSaved: () => void;
}) {
  const { toast } = useToast();
  const [status, setStatus] = useState<any>(null);
  const [loadedPreview, setPreview] = useState<(Preview & { accountChange?: AccountChange }) | null>(null);
  const [savedMapping, setSavedMapping] = useState(() => readSavedMapping(initialMappingConfig));
  const [selected, setSelected] = useState<string[]>(savedMapping?.selectedCampaignIds ?? []);
  const [pending, setPending] = useState<any>(null);
  const [accountId, setAccountId] = useState('');
  const [busy, setBusy] = useState(true);
  const [disconnectOpen, setDisconnectOpen] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);
  const [fivetranMissing, setFivetranMissing] = useState(false);
  const [error, setError] = useState('');
  const [reportLink, setReportLink] = useState('');
  const [choosingMetaAccount, setChoosingMetaAccount] = useState(false);
  const [metaAccountId, setMetaAccountId] = useState('');
  const generation = useRef(0);
  const popupCleanup = useRef<() => void>(() => {});
  const base = `/api/campaigns/${campaignId}/ga4/instagram-spend`;
  const isEditing = Boolean(sourceId || status?.source);
  const authorizedAccounts = pending?.accounts || [];
  const preview = !pending || (loadedPreview?.accountChange?.accountId === accountId && loadedPreview.accountChange.authorization === pending.authorization)
    ? loadedPreview : null;
  const savedPreview = savedMapping?.selectedCampaigns ? {
    ...savedMapping, campaigns: savedMapping.selectedCampaigns,
    startDate: savedMapping.historyLoading ? savedMapping.recentStartDate ?? '' : savedMapping.startDate,
    endDate: savedMapping.historyLoading ? savedMapping.recentEndDate ?? '' : savedMapping.endDate,
  } : null;
  const details = preview ?? (!pending && isValidPreview(savedPreview) ? savedPreview : null);
  const savedVisibleIds = (savedMapping?.selectedCampaignIds ?? []).filter(id => preview?.campaigns.some(c => c.id === id));
  const selectionChanged = selected.length !== savedVisibleIds.length || selected.some(id => !savedVisibleIds.includes(id));
  const canSave = !!preview && (!preview.historyLoading || !isEditing) && !busy && (selected.length > 0 || (isEditing && !preview.accountChange))
    && selected.every(id => preview.campaigns.some(c => c.id === id))
    && (!isEditing || !!preview.accountChange || selectionChanged);
  const hideConnectionControls = isEditing && !status;
  const connected = !fivetranMissing && (status?.connected ?? Boolean(isEditing && savedMapping?.adAccountName));
  const savedSource = status?.source ?? status?.pendingSource;
  const existingId = sourceId || savedSource?.id;
  const usesFivetran = status?.provider === 'fivetran';
  const usesWindsor = status?.provider === 'windsor';
  const canStartWindsor = status?.windsorAvailable && !isEditing;
  const canStartFivetran = !canStartWindsor && !usesWindsor && status?.fivetranAvailable && !status?.conflict
    && (usesFivetran || (!isEditing && !connected));
  const sourceVersion = existingId ? { sourceId: existingId, expectedSourceMappingConfig: savedSource?.mappingConfig } : {};
  async function request(url: string, body?: any, headers?: Record<string, string>, method?: string) {
    const id = generation.current;
    const response = await fetch(url, { credentials: 'include', method: method || (body === undefined ? 'GET' : 'POST'),
      headers: body === undefined ? undefined : { 'Content-Type': 'application/json', ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
    const data = await response.json();
    if (id !== generation.current) throw new Error('Instagram setup was closed');
    if (data?.code === 'FIVETRAN_CONNECTION_MISSING') {
      setFivetranMissing(true);
      setPreview(null);
    }
    if (!response.ok || !data || data.error) throw new Error(data?.error || data?.message || 'Instagram spend is unavailable. Try again.');
    return data;
  }
  async function loadStatus() {
    const data = await request(base);
    if (typeof data.connected !== 'boolean') throw new Error('Instagram connection status is unavailable');
    const mapping = readSavedMapping((data.source ?? data.pendingSource)?.mappingConfig);
    setStatus(data);
    setSavedMapping(mapping);
    setSelected(mapping?.selectedCampaignIds ?? []);
    return data;
  }
  async function loadPreview(accountChange?: AccountChange) {
    const data: Preview = await request(`${base}/preview`, accountChange ? { ...sourceVersion, accountChange } : {});
    if (!isValidPreview(data)) throw new Error('Instagram campaign preview is invalid');
    setSelected(ids => accountChange ? [] : ids.filter(id => data.campaigns.some(c => c.id === id)));
    setPreview({ ...data, accountChange });
  }
  async function loadSetup() {
    const data = await loadStatus();
    if (data.conflict) return;
    if (((sourceId || data.source || data.provider === 'windsor') && data.connected) || data.pendingSource) await loadPreview();
    else if (!sourceId && !data.source && data.provider === 'fivetran' && data.accountId) await checkFivetranCampaigns();
  }
  useEffect(() => {
    generation.current++; void run(loadSetup);
    return () => { generation.current++; popupCleanup.current(); };
  }, [campaignId, sourceId]);
  useEffect(() => {
    if (!preview?.historyLoading || busy) return;
    const check = preview.campaigns.length ? loadPreview : checkFivetranCampaigns;
    const timeout = window.setTimeout(() => { void run(check); }, 30_000);
    return () => window.clearTimeout(timeout);
  }, [campaignId, sourceId, preview?.historyLoading, preview?.campaigns.length, busy]);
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
            const savedAccountId = savedMapping?.adAccountId;
            setAccountId(savedAccountId && event.data.accounts.some((account: any) => account.id === savedAccountId) ? savedAccountId : '');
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
  async function checkFivetranCampaigns() {
    await request(`${base}/fivetran/activate`, {});
    await loadPreview();
  }
  function connectFivetran() {
    popupCleanup.current();
    const popup = window.open('about:blank', 'instagram-spend-oauth', 'width=680,height=760');
    if (!popup) { setError('Allow popups to connect Instagram through Meta.'); return; }
    popupCleanup.current = () => { if (!popup.closed) popup.close(); };
    void run(async () => {
      try {
        const accountId = usesFivetran ? status.accountId : metaAccountId.trim();
        const data = await request(`${base}/fivetran/connect`, { accountId });
        const url = new URL(data.authUrl);
        if (url.origin !== 'https://fivetran.com' || url.pathname !== '/connect-card/setup') throw new Error('Meta authorization is unavailable.');
        await loadStatus();
        setPreview(null);
        setFivetranMissing(false);
        setChoosingMetaAccount(false);
        const receive = (event: MessageEvent) => {
          if (event.origin !== window.location.origin || event.source !== popup || event.data?.type !== 'mimo_fivetran_complete') return;
          popupCleanup.current();
          void run(checkFivetranCampaigns);
        };
        window.addEventListener('message', receive);
        const timer = window.setInterval(() => { if (popup.closed) popupCleanup.current(); }, 500);
        popupCleanup.current = () => {
          window.removeEventListener('message', receive);
          window.clearInterval(timer);
          if (!popup.closed) popup.close();
        };
        popup.location.href = url.href;
      } catch (error) {
        popupCleanup.current();
        throw error;
      }
    });
  }
  const money = (amount: number) => new Intl.NumberFormat(undefined, { style: 'currency', currency: details?.currency || 'EUR' }).format(amount);
  return <div className="space-y-5">
    <p>Connect through Meta to import spend from Instagram ads only. Choose the ad account and campaigns to include.</p>
    <p className="text-sm text-muted-foreground">Facebook spend is excluded. The ad-account currency and time zone must match this campaign.</p>
    {status?.conflict ? <p>This campaign already has a separate Instagram Connected Platform. Its connection has been preserved.</p> : pending ? authorizedAccounts.length ? <div className="space-y-3">
      <Label htmlFor="instagram-spend-account">Meta ad account</Label>
      <Select value={accountId} onValueChange={value => { setAccountId(value); setPreview(null); }} disabled={busy}><SelectTrigger id="instagram-spend-account"><SelectValue placeholder="Choose ad account" /></SelectTrigger>
        <SelectContent>{authorizedAccounts.map((account: any) => <SelectItem key={account.id} value={account.id}>{account.name} · {account.id}</SelectItem>)}</SelectContent></Select>
      <Button disabled={!accountId || busy} onClick={() => void run(async () => {
        setPreview(null);
        if (isEditing && accountId !== savedMapping?.adAccountId) {
          await loadPreview({ accountId, authorization: pending.authorization });
          return;
        }
        await request(`${base}/account`, { accountId, authorization: pending.authorization });
        setPending(null);
        await loadSetup();
      })}>Use this account</Button>
    </div> : <div className="space-y-3">
      <p>No eligible Meta ad accounts were authorized.</p>
      <Button variant="outline" disabled={busy} onClick={connect}>{isEditing ? 'Reconnect/Change account' : 'Reconnect'}</Button>
    </div> : <div className="flex min-h-10 items-center gap-3 flex-wrap" style={hideConnectionControls ? { visibility: 'hidden' } : undefined}>
      {connected && <span>Connected: {status?.accountName || savedMapping?.adAccountName || status?.accountId}</span>}
      {(connected || usesFivetran) && <AlertDialog open={disconnectOpen} onOpenChange={open => { if (!disconnecting) setDisconnectOpen(open); }}>
        <AlertDialogTrigger asChild><Button variant="outline" disabled={busy}>Disconnect</Button></AlertDialogTrigger>
        <AlertDialogContent><AlertDialogHeader><AlertDialogTitle>Disconnect Instagram spend?</AlertDialogTitle><AlertDialogDescription>This removes this campaign’s Instagram spend source, imported spend rows and spend connection. Other sources are preserved.</AlertDialogDescription></AlertDialogHeader>
          <AlertDialogFooter><AlertDialogCancel disabled={disconnecting}>Cancel</AlertDialogCancel>
            <AlertDialogAction disabled={disconnecting} onClick={event => {
              event.preventDefault();
              setDisconnecting(true);
              void run(async () => {
                const result = await request(base, undefined, undefined, 'DELETE');
                if (result.success !== true) throw new Error('Instagram spend disconnect was not confirmed. Please try again.');
                onSaved();
              }).finally(() => { setDisconnecting(false); setDisconnectOpen(false); });
            }}>{disconnecting ? 'Disconnecting…' : 'Disconnect'}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent></AlertDialog>}
      {canStartFivetran && <Button variant={usesFivetran ? 'outline' : 'default'} disabled={busy}
        onClick={usesFivetran ? connectFivetran : () => setChoosingMetaAccount(true)}>{usesFivetran ? 'Reconnect Meta' : 'Connect Meta'}</Button>}
      {canStartWindsor && <Button disabled={busy} onClick={() => void run(async () => {
        await request(base + '/windsor/connect', {});
        await loadSetup();
      })}>Connect Windsor</Button>}
      {!usesFivetran && !usesWindsor && !canStartWindsor && <Button variant={connected || canStartFivetran ? 'outline' : 'default'} disabled={busy || !status} onClick={connect}>{isEditing ? 'Reconnect/Change account' : connected ? 'Reconnect / Change account' : 'Connect Instagram'}</Button>}
      {!fivetranMissing && (status?.connected || usesFivetran) && !isEditing && <Button disabled={busy} onClick={() => void run(usesFivetran ? checkFivetranCampaigns : loadPreview)}>{preview ? 'Reload campaigns' : 'Load campaigns'}</Button>}
    </div>}
    {choosingMetaAccount && canStartFivetran && !usesFivetran && <form className="space-y-3" onSubmit={event => { event.preventDefault(); connectFivetran(); }}>
      <Label htmlFor="fivetran-meta-ad-account">Meta ad account ID</Label>
      <p className="text-sm text-muted-foreground" id="fivetran-meta-ad-account-help">Copy the number beside your ad account name in Meta Ads Manager.</p>
      <Input id="fivetran-meta-ad-account" inputMode="numeric" aria-describedby="fivetran-meta-ad-account-help" required maxLength={32}
        value={metaAccountId} onChange={event => setMetaAccountId(event.target.value)} disabled={busy} />
      <Button type="submit" disabled={busy || !/^\d{1,32}$/.test(metaAccountId.trim())}>Continue to Meta</Button>
    </form>}
    {usesFivetran && !fivetranMissing && !isEditing && !details && <p className="text-sm text-muted-foreground">After authorizing in Meta, the first sync can take a while. Use Load campaigns to check when your campaigns are ready.</p>}
    {status && !status.conflict && !pending && !isEditing && !usesFivetran && !usesWindsor && !canStartWindsor && !choosingMetaAccount && <form className="space-y-3 border-t pt-4" onSubmit={event => {
      event.preventDefault();
      if (busy || !reportLink.trim()) return;
      void run(async () => {
        const result = await request(`${base}/import-report`, { link: reportLink.trim() });
        if (result.success !== true) throw new Error('Instagram spend could not be saved.');
        const total = new Intl.NumberFormat(undefined, { style: 'currency', currency: result.currency }).format(result.totalSpend);
        toast({ title: 'Instagram spend saved', description: `${total} will appear in Total Spend after the next scheduled refresh.` });
        setReportLink('');
        onSaved();
      });
    }}>
      <Label htmlFor="instagram-report-link">Meta report link</Label>
      <p className="text-sm text-muted-foreground" id="instagram-report-link-help">Copy the Download CSV link from your scheduled Meta email.</p>
      <Input id="instagram-report-link" type="url" aria-describedby="instagram-report-link-help" autoComplete="off"
        spellCheck={false} required maxLength={8192} value={reportLink} onChange={event => setReportLink(event.target.value)} disabled={busy} />
      <Button type="submit" variant="outline" disabled={busy || !reportLink.trim()}>Import Meta report</Button>
    </form>}
    {details?.historyLoading && <p role="status" className="text-sm text-muted-foreground">
      {details.campaigns.length ? 'You can import recent spend now. Older dates will be added when the full report is verified.'
        : 'Fivetran is syncing Instagram spend. Recent spend will appear here as it arrives.'}
    </p>}
    {details && (!details.historyLoading || details.campaigns.length > 0) && <div className="space-y-3">
      <p className="text-sm text-muted-foreground">{details.historyLoading ? 'Recent Instagram spend received' : 'Instagram spend'}: {details.startDate} – {details.endDate} ({details.timeZone})</p>
      <p className="text-sm">Select the campaigns that belong to this campaign. Do not import the same spend again from another source.</p>
      <div className={`${isEditing ? 'h-40' : 'max-h-80'} overflow-y-auto rounded-lg border divide-y`}>
        {details.campaigns.map(c => <label key={c.id} className="flex items-center gap-3 p-3 cursor-pointer">
          <Checkbox checked={selected.includes(c.id)} disabled={busy || !preview} onCheckedChange={checked => setSelected(ids => checked ? [...ids, c.id] : ids.filter(id => id !== c.id))} />
          <span className="flex-1">{c.name}</span><span>{money(c.spend)}</span>
        </label>)}
        {!details.campaigns.length && <p className="p-3">No campaigns found in this ad account.</p>}
      </div>
      <p>{details.historyLoading ? 'Selected recent spend received' : 'Selected Instagram spend'}: <strong>{money(details.campaigns.filter(c => selected.includes(c.id)).reduce((sum, c) => sum + c.spend, 0))}</strong></p>
      <p className="text-sm text-muted-foreground">{usesWindsor ? 'Scheduled refreshes read the latest spend Windsor has available.' : 'Saved selections update automatically at the campaign’s existing scheduled refreshes.'}</p>
      <Button disabled={!canSave} onClick={() => void run(async () => {
        if (!preview || !canSave) return;
        const importId = !existingId ? getFinancialImportRequestId(campaignId, 'spend:instagram') : undefined;
        const accountChange = preview.accountChange;
        const result = await request(`${base}/process`, {
          selectedCampaignIds: selected, ...sourceVersion, ...(accountChange ? { accountChange } : {}),
          ...(preview.historyLoading ? { importRecent: true } : {}),
        }, importId ? { 'x-import-request-id': importId } : undefined);
        if (result.success !== true) throw new Error('Instagram spend save was not confirmed');
        if (importId) completeFinancialImportRequest(campaignId, 'spend:instagram', importId);
        if (result.historyLoading) toast({ title: 'Recent Instagram spend imported' });
        if (result.scheduledPublication) toast({ title: 'Instagram spend saved', description: 'It will appear after the next scheduled refresh.' });
        if (result.derivedValuesUpdated === false) { setPending(null); if (accountChange) setPreview(null); await loadStatus(); setError('Spend was saved. Reload the page to retry updating financial totals.'); return; }
        onSaved();
      })}>{isEditing ? 'Update campaign' : preview?.historyLoading ? 'Import recent spend' : 'Import spend'}</Button>
    </div>}
    {error && <div role="alert" className="rounded-lg border border-red-300 p-3 text-red-700">{error}</div>}
    {error && !status && <Button variant="outline" disabled={busy} onClick={() => void run(loadSetup)}>Retry connection status</Button>}
    {error && status?.connected && isEditing && !pending && !preview && (
      <Button variant="outline" disabled={busy} onClick={() => void run(loadPreview)}>Retry campaign preview</Button>
    )}
  </div>;
}
