import { build } from 'esbuild';
import { chromium, expect as browserExpect, type Browser } from '@playwright/test';
import { beforeAll, afterAll, describe, it, expect } from 'vitest';
import { encryptString } from './utils/tokenVault';

describe('Instagram spend desktop setup', () => {
  let bundle: string, browser: Browser;
  beforeAll(async () => {
    const result = await build({ stdin: { contents: `import React from 'react';import{createRoot}from'react-dom/client';import{QueryClientProvider}from'@tanstack/react-query';import{createAppQueryClient}from'./client/src/lib/queryClient';import{AddSpendWizardModal}from'./client/src/components/AddSpendWizardModal';const root=createRoot(document.getElementById('root'));window.closeSetup=()=>root.unmount();createRoot;root.render(<QueryClientProvider client={createAppQueryClient()}><AddSpendWizardModal open={true} onOpenChange={()=>{}} onProcessed={()=>window.saved=true} campaignId="fixture" currency="EUR" platformContext="ga4" initialSource={window.initialSource}/></QueryClientProvider>);`, loader: 'tsx', resolveDir: process.cwd() }, bundle: true, write: false, jsx: 'automatic', define: { 'process.env.NODE_ENV': '"test"', 'import.meta.env': '{}' } });
    bundle = result.outputFiles[0].text;
    browser = await chromium.launch({ headless: true, channel: process.env.PLAYWRIGHT_CHROMIUM_CHANNEL });
  }, 60000);
  afterAll(async () => { await browser?.close(); });
  const mapping = JSON.stringify({
    platform: 'instagram', adAccountId: '123', adAccountName: 'Coffee ads', selectedCampaignIds: ['11'],
    selectedCampaigns: [{ id: '11', name: 'Coffee', spend: 12.3 }],
    currency: 'EUR', startDate: '2025-12-01', endDate: '2026-12-01', timeZone: 'Europe/London',
  });
  const authorization = encryptString('fixture-authorization');
  async function fixture(edit = false, connected = false, authorizeSavedAccount = true, options: {
    holdStatus?: boolean;
    holdPreview?: boolean;
    holdDisconnect?: boolean;
    windsor?: boolean;
    fivetranPending?: boolean;
    fivetranMissing?: boolean;
    savedPending?: boolean;
    previewFailure?: 'failed' | 'malformed';
  } = {}) {
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, serviceWorkers: 'block' }), page = await context.newPage();
    const writes: any[] = [], previews: any[] = [], errors: string[] = []; let reconnected = false;
    let releaseStatus = () => {}, releasePreview = () => {}, releaseDisconnect = () => {};
    const statusGate = options.holdStatus && new Promise<void>(resolve => { releaseStatus = resolve; });
    const previewGate = options.holdPreview && new Promise<void>(resolve => { releasePreview = resolve; });
    const disconnectGate = options.holdDisconnect && new Promise<void>(resolve => { releaseDisconnect = resolve; });
    page.setDefaultTimeout(5000); page.on('pageerror', e => errors.push(e.message));
    await context.route('**/*', async route => {
      const request = route.request(), url = new URL(request.url());
      if (url.href === 'https://www.facebook.com/instagram-spend-fixture') {
        return route.fulfill({ contentType: 'text/html', body: '<script>location.replace("https://instagram-spend.fixture/oauth-result")</script>' });
      }
      if (url.href === 'https://fivetran.com/connect-card/setup?auth=test') {
        return route.fulfill({ contentType: 'text/html', body: '<script>location.replace("https://instagram-spend.fixture/fivetran-result")</script>' });
      }
      if (url.origin !== 'https://instagram-spend.fixture') { errors.push('Unexpected host'); return route.abort(); }
      const reply = (value: any, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(value) });
      if (url.pathname === '/') return route.fulfill({ contentType: 'text/html', body: `<div id="root"></div><script>window.initialSource=${JSON.stringify(edit ? { id: 'source', sourceType: 'ad_platforms', mappingConfig: mapping } : null)}</script><script src="/bundle.js"></script>` });
      if (url.pathname === '/bundle.js') return route.fulfill({ contentType: 'application/javascript', body: bundle });
      if (url.pathname === '/api/auth/meta/connect') return reply({ authUrl: 'https://www.facebook.com/instagram-spend-fixture' });
      if (url.pathname === '/fivetran-result') {
        return route.fulfill({ contentType: 'text/html', body: '<script>window.opener.postMessage({type:"mimo_fivetran_complete"}, location.origin)</script>' });
      }
      if (url.pathname === '/oauth-result') {
        const accounts = [{ id: '456', name: 'Different ads' }];
        if (authorizeSavedAccount) accounts.push({ id: '123', name: 'Coffee ads' });
        const message = { type: 'instagram_spend_auth_success', campaignId: 'fixture', authorization, accounts };
        return route.fulfill({ contentType: 'text/html', body: `<script>window.opener.postMessage(${JSON.stringify(message)}, location.origin)</script>` });
      }
      if (url.pathname.endsWith('/instagram-spend') && request.method() === 'GET') {
        await statusGate;
        return reply({ connected, accountName: 'Coffee ads', source: edit ? { id: 'source', mappingConfig: mapping } : null,
          ...(options.fivetranPending ? { provider: 'fivetran', accountId: '123', fivetranAvailable: true } : {}),
          ...(options.windsor ? connected ? { provider: 'windsor' } : { windsorAvailable: true, fivetranAvailable: true } : {}),
          ...(options.savedPending ? { pendingSource: { id: 'recent-source', mappingConfig: JSON.stringify({
            ...JSON.parse(mapping), historyLoading: true, recentStartDate: '2026-12-03', recentEndDate: '2026-12-04',
            selectedCampaigns: [{ id: '11', name: 'Coffee', spend: 1.92 }],
          }) } } : {}) });
      }
      if (options.windsor && url.pathname.endsWith('/instagram-spend/windsor/connect')) {
        writes.push({ path: url.pathname, method: request.method(), body: request.postDataJSON() });
        connected = true;
        return reply({ success: true });
      }
      if (url.pathname.endsWith('/instagram-spend/account')) {
        writes.push({ path: url.pathname, method: request.method(), body: request.postDataJSON() });
        reconnected = connected = true;
        return reply({ success: true });
      }
      if (options.fivetranMissing && url.pathname.endsWith('/instagram-spend/fivetran/connect')) {
        writes.push({ path: url.pathname, method: request.method(), body: request.postDataJSON() });
        reconnected = true;
        return reply({ authUrl: 'https://fivetran.com/connect-card/setup?auth=test' });
      }
      if (options.fivetranPending && url.pathname.endsWith('/instagram-spend/fivetran/activate')) {
        if (options.fivetranMissing && !reconnected) return reply({ code: 'FIVETRAN_CONNECTION_MISSING',
          error: 'This Meta connection was removed. Select Reconnect Meta to authorize it again.' }, 404);
        return reply({ success: true });
      }
      if (url.pathname.endsWith('/instagram-spend/preview')) {
        const body = request.postDataJSON();
        previews.push(body);
        await previewGate;
        if (options.previewFailure === 'failed') return reply({ error: 'Provider unavailable; saved spend retained' }, 503);
        const campaigns = body.accountChange?.accountId === '456' ? [{ id: '44', name: 'Different account campaign', spend: 4 }]
          : reconnected ? [{ id: '33', name: 'New campaign', spend: 3 }]
          : [{ id: '11', name: 'Coffee', spend: 12.3 }, { id: '22', name: 'Other', spend: 2 }];
        if (options.fivetranPending) return reply({ campaigns: [{ id: '11', name: 'Coffee', spend: 1.92 }],
          currency: 'EUR', startDate: '2026-12-03', endDate: '2026-12-04', timeZone: 'Europe/London', historyLoading: true });
        return reply({ campaigns: options.previewFailure === 'malformed' ? [null] : campaigns, currency: 'EUR', startDate: '2025-12-01', endDate: '2026-12-01', timeZone: 'Europe/London' });
      }
      if (url.pathname.endsWith('/instagram-spend/process') || request.method() === 'DELETE') {
        writes.push({ path: url.pathname, method: request.method(), body: request.postDataJSON() });
        if (request.method() === 'DELETE') await disconnectGate;
        return reply({ success: true, ...(options.fivetranPending ? { historyLoading: true } : {}) });
      }
      if (request.method() !== 'GET') { errors.push('Unexpected mutation: ' + url.pathname); return route.abort(); }
      if (url.pathname.endsWith('/spend-sources')) return reply({ success: true, sources: [] });
      if (url.pathname.endsWith('/status')) return reply({ connected: false });
      if (url.pathname === '/api/google-ads/fixture/connection') return reply({ connected: false });
      if (url.pathname.endsWith('/google-sheets-connections')) return reply({ connections: [] });
      errors.push('Unexpected request: ' + url.pathname); return route.abort();
    });
    await page.goto('https://instagram-spend.fixture/');
    return { page, writes, previews, releaseStatus, releasePreview, releaseDisconnect, close: async () => {
      releaseDisconnect();
      releaseStatus();
      releasePreview();
      await context.close();
      expect(errors, errors.join('\n')).toEqual([]);
    } };
  }
  it('places Instagram first, opens its connection screen, and Back returns to the source list without writes', async () => {
    const f = await fixture();
    try {
      const text = await f.page.locator('[data-add-spend-dialog]').innerText(); expect(text.indexOf('Instagram')).toBeLessThan(text.indexOf('Google Ads'));
      await f.page.getByText('Instagram', { exact: true }).click(); await browserExpect(f.page.getByRole('button', { name: 'Connect Instagram', exact: true })).toBeEnabled();
      await f.page.getByRole('button', { name: 'Back', exact: true }).click(); await browserExpect(f.page.getByText('Google Ads', { exact: true })).toBeVisible(); expect(f.writes).toEqual([]);
    } finally { await f.close(); }
  });
  it('opens the configured Windsor pilot, loads campaigns automatically, and saves through the Instagram source', async () => {
    const f = await fixture(false, false, true, { windsor: true });
    try {
      await f.page.getByText('Instagram', { exact: true }).click();
      await browserExpect(f.page.getByRole('button', { name: 'Connect Meta', exact: true })).toHaveCount(0);
      await f.page.getByRole('button', { name: 'Connect Windsor' }).click();
      await browserExpect(f.page.getByText('Connected: Coffee ads')).toBeVisible();
      await f.page.getByText('Coffee', { exact: true }).click();
      await f.page.getByRole('button', { name: 'Import spend', exact: true }).click();
      await browserExpect.poll(() => f.page.evaluate(() => (window as any).saved)).toBe(true);
      expect(f.previews).toEqual([{}]);
      expect(f.writes).toMatchObject([
        { method: 'POST', path: '/api/campaigns/fixture/ga4/instagram-spend/windsor/connect' },
        { method: 'POST', path: '/api/campaigns/fixture/ga4/instagram-spend/process', body: { selectedCampaignIds: ['11'] } },
      ]);
    } finally { await f.close(); }
  });

  it('offers Reconnect Meta for a removed connector and resumes setup after authorization', async () => {
    const f = await fixture(false, false, true, { fivetranPending: true, fivetranMissing: true });
    try {
      await f.page.getByText('Instagram', { exact: true }).click();
      await browserExpect(f.page.getByRole('alert')).toContainText('Select Reconnect Meta');
      await browserExpect(f.page.getByRole('button', { name: 'Load campaigns' })).toBeHidden();
      await f.page.getByRole('button', { name: 'Reconnect Meta' }).click();
      await browserExpect(f.page.getByText('Coffee', { exact: true })).toBeVisible();
      await browserExpect(f.page.getByRole('alert')).toBeHidden();
      expect(f.writes).toEqual([{ method: 'POST', path: '/api/campaigns/fixture/ga4/instagram-spend/fivetran/connect', body: { accountId: '123' } }]);
    } finally { await f.close(); }
  });

  it('imports verified recent spend while full history is still loading', async () => {
    const f = await fixture(false, true, true, { fivetranPending: true });
    try {
      await f.page.getByText('Instagram', { exact: true }).click();
      await browserExpect(f.page.getByText('Coffee', { exact: true })).toBeVisible();
      const button = f.page.getByRole('button', { name: 'Import recent spend' });
      await browserExpect(button).toBeDisabled();
      await f.page.getByRole('checkbox').click();
      await browserExpect(f.page.getByText('Selected recent spend received:')).toContainText('€1.92');
      await button.click();
      await browserExpect.poll(() => f.writes).toMatchObject([
        { body: { selectedCampaignIds: ['11'], importRecent: true } },
      ]);
      await browserExpect.poll(() => f.page.evaluate(() => (window as any).saved)).toBe(true);
    } finally { await f.close(); }
  });

  it('shows the saved recent dates while the Instagram preview refreshes', async () => {
    const f = await fixture(false, true, true, { fivetranPending: true, savedPending: true, holdPreview: true });
    try {
      await f.page.getByText('Instagram', { exact: true }).click();
      await browserExpect(f.page.getByText(/Recent Instagram spend received/)).toContainText('2026-12-03 – 2026-12-04');
      await browserExpect(f.page.getByText('Selected recent spend received:')).toContainText('€1.92');
      expect(f.writes).toEqual([]);
    } finally { await f.close(); }
  });

  it('opens with saved details and reveals the connection controls together while campaigns load automatically', async () => {
    const f = await fixture(true, true, true, { holdStatus: true, holdPreview: true });
    try {
      const reconnect = f.page.getByText('Reconnect/Change account', { exact: true });
      await browserExpect(reconnect).toBeHidden();
      await browserExpect(f.page.getByText('Coffee', { exact: true })).toBeVisible();
      await browserExpect(f.page.getByText('Selected Instagram spend:')).toContainText('€12.30');
      await browserExpect(f.page.getByRole('button', { name: 'Update campaign' })).toBeDisabled();
      f.releaseStatus();
      await browserExpect(f.page.getByText('Connected: Coffee ads')).toBeVisible();
      await browserExpect(reconnect).toBeVisible();
      await browserExpect(f.page.getByRole('button', { name: 'Disconnect', exact: true })).toBeVisible();
      await browserExpect(f.page.getByRole('button', { name: /Load campaigns/i })).toHaveCount(0);
      await browserExpect.poll(() => f.previews).toEqual([{}]);
      await browserExpect(f.page.getByText('Coffee', { exact: true })).toBeVisible();
      f.releasePreview();
      await browserExpect(f.page.getByText('Other', { exact: true })).toBeVisible();
      expect(f.writes).toEqual([]);
    } finally { await f.close(); }
  });
  it('enables Update campaign only for a changed selection and submits the selected IDs and source version', async () => {
    const f = await fixture(true, true);
    try {
      const first = f.page.getByRole('checkbox', { name: /Coffee/ });
      const other = f.page.getByRole('checkbox', { name: /Other/ });
      const update = f.page.getByRole('button', { name: 'Update campaign' });
      await browserExpect(other).toBeEnabled();
      await browserExpect(first).toBeChecked();
      await browserExpect(update).toBeDisabled();
      await other.check();
      await browserExpect(update).toBeEnabled();
      await other.uncheck();
      await browserExpect(update).toBeDisabled();
      expect(f.writes).toEqual([]);
      await other.check();
      await update.click();
      await browserExpect.poll(() => f.writes.length).toBe(1); expect(f.writes[0].body).toEqual({ selectedCampaignIds: ['11', '22'], sourceId: 'source', expectedSourceMappingConfig: mapping });
      await browserExpect.poll(() => f.page.evaluate(() => (window as any).saved)).toBe(true);
    } finally { await f.close(); }
  });
  it('reconnects the saved account and loads its current campaigns before updating the existing source', async () => {
    const f = await fixture(true, true);
    try {
      await browserExpect(f.page.getByText('Other', { exact: true })).toBeVisible();
      await f.page.getByRole('button', { name: 'Reconnect/Change account', exact: true }).click();
      await browserExpect(f.page.getByRole('combobox', { name: 'Meta ad account' })).toContainText('Coffee ads');
      await browserExpect(f.page.getByText('Coffee', { exact: true })).toHaveCount(0);
      await f.page.getByRole('button', { name: 'Use this account' }).click();
      await browserExpect(f.page.getByText('New campaign', { exact: true })).toBeVisible();
      const update = f.page.getByRole('button', { name: 'Update campaign' });
      await browserExpect(update).toBeDisabled();
      await f.page.getByRole('checkbox').check();
      await update.click();
      await browserExpect.poll(() => f.writes.map(write => write.body)).toEqual([
        { accountId: '123', authorization },
        { selectedCampaignIds: ['33'], sourceId: 'source', expectedSourceMappingConfig: mapping },
      ]);
    } finally { await f.close(); }
  }, 15000);
  it('updates the preview and saves an empty selection after the last campaign is unticked', async () => {
    const f = await fixture(true, true);
    try {
      const campaign = f.page.getByRole('checkbox', { name: /Coffee/ });
      const update = f.page.getByRole('button', { name: 'Update campaign' });
      await browserExpect(campaign).toBeEnabled();
      await campaign.uncheck();
      await browserExpect(f.page.getByText('Selected Instagram spend:')).toContainText('€0.00');
      await browserExpect(update).toBeEnabled();
      expect(f.writes).toEqual([]);
      await update.click();
      await browserExpect.poll(() => f.writes.map(write => write.body)).toEqual([
        { selectedCampaignIds: [], sourceId: 'source', expectedSourceMappingConfig: mapping },
      ]);
      await browserExpect.poll(() => f.page.evaluate(() => (window as any).saved)).toBe(true);
    } finally { await f.close(); }
  });
  it.each([true, false])('lists the authorized accounts and previews a different one before updating (saved account authorized: %s)', async authorizeSavedAccount => {
    const f = await fixture(true, authorizeSavedAccount, authorizeSavedAccount);
    try {
      await f.page.getByRole('button', { name: 'Reconnect/Change account', exact: true }).click();
      const accounts = f.page.getByRole('combobox', { name: 'Meta ad account' });
      await accounts.click();
      await browserExpect(f.page.getByRole('option', { name: 'Coffee ads · 123' })).toHaveCount(authorizeSavedAccount ? 1 : 0);
      await f.page.getByRole('option', { name: 'Different ads · 456' }).click();
      await f.page.getByRole('button', { name: 'Use this account' }).click();
      await browserExpect(f.page.getByText('Different account campaign', { exact: true })).toBeVisible();
      await browserExpect(f.page.getByText('Coffee', { exact: true })).toHaveCount(0);
      const accountChange = { accountId: '456', authorization };
      const sourceVersion = { sourceId: 'source', expectedSourceMappingConfig: mapping };
      expect(f.previews).toEqual([...(authorizeSavedAccount ? [{}] : []), { ...sourceVersion, accountChange }]);
      expect(f.writes).toEqual([]);
      const update = f.page.getByRole('button', { name: 'Update campaign' });
      await browserExpect(update).toBeDisabled();
      await f.page.getByRole('checkbox').check();
      await update.click();
      await browserExpect.poll(() => f.writes.map(write => write.body)).toEqual([
        { ...sourceVersion, accountChange, selectedCampaignIds: ['44'] },
      ]);
    } finally { await f.close(); }
  }, 15000);
  it.each(['failed', 'malformed'] as const)('retains the saved spend and disables updates when the automatic preview is %s', async previewFailure => {
    const f = await fixture(true, true, true, { previewFailure });
    try {
      await browserExpect(f.page.getByRole('alert')).toBeVisible();
      await browserExpect(f.page.getByText('Selected Instagram spend:')).toContainText('€12.30');
      await browserExpect(f.page.getByRole('button', { name: 'Update campaign' })).toBeDisabled();
      expect(f.writes).toEqual([]);
    }
    finally { await f.close(); }
  });
  it('cancels disconnect without writes and keeps the dialog steady until the scoped disconnect completes', async () => {
    const f = await fixture(true, true, true, { holdDisconnect: true });
    try {
      await f.page.getByRole('button', { name: 'Disconnect', exact: true }).click(); await f.page.getByRole('button', { name: 'Cancel', exact: true }).click(); expect(f.writes).toEqual([]);
      await f.page.getByRole('button', { name: 'Disconnect', exact: true }).click(); await f.page.getByRole('alertdialog').getByRole('button', { name: 'Disconnect', exact: true }).click();
      const confirmation = f.page.getByRole('alertdialog');
      await browserExpect(confirmation.getByRole('button', { name: 'Disconnecting…' })).toBeDisabled();
      await browserExpect(confirmation.getByRole('button', { name: 'Cancel' })).toBeDisabled();
      expect(await f.page.evaluate(() => (window as any).saved)).toBeUndefined();
      await browserExpect.poll(() => f.writes.length).toBe(1); expect(f.writes[0]).toMatchObject({ method: 'DELETE', path: '/api/campaigns/fixture/ga4/instagram-spend' });
      f.releaseDisconnect();
      await browserExpect(confirmation).toBeHidden();
      await browserExpect.poll(() => f.page.evaluate(() => (window as any).saved)).toBe(true);
    } finally { await f.close(); }
  });
});
