import { build } from 'esbuild';
import { chromium, expect as browserExpect, type Browser } from '@playwright/test';
import { beforeAll, afterAll, describe, it, expect } from 'vitest';

describe('Instagram spend desktop setup', () => {
  let bundle: string, browser: Browser;
  beforeAll(async () => {
    const result = await build({ stdin: { contents: `import React from 'react';import{createRoot}from'react-dom/client';import{QueryClientProvider}from'@tanstack/react-query';import{createAppQueryClient}from'./client/src/lib/queryClient';import{AddSpendWizardModal}from'./client/src/components/AddSpendWizardModal';const root=createRoot(document.getElementById('root'));window.closeSetup=()=>root.unmount();createRoot;root.render(<QueryClientProvider client={createAppQueryClient()}><AddSpendWizardModal open={true} onOpenChange={()=>{}} onProcessed={()=>window.saved=true} campaignId="fixture" currency="EUR" platformContext="ga4" initialSource={window.initialSource}/></QueryClientProvider>);`, loader: 'tsx', resolveDir: process.cwd() }, bundle: true, write: false, jsx: 'automatic', define: { 'process.env.NODE_ENV': '"test"', 'import.meta.env': '{}' } });
    bundle = result.outputFiles[0].text; browser = await chromium.launch({ headless: true });
  }, 60000);
  afterAll(async () => { await browser?.close(); });
  const mapping = JSON.stringify({ platform: 'instagram', selectedCampaignIds: ['11'] });
  async function fixture(edit = false, connected = false) {
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, serviceWorkers: 'block' }), page = await context.newPage();
    const writes: any[] = [], errors: string[] = []; let failPreview = false, invalidPreview = false;
    page.setDefaultTimeout(5000); page.on('pageerror', e => errors.push(e.message));
    await context.route('**/*', async route => {
      const request = route.request(), url = new URL(request.url());
      if (url.origin !== 'https://instagram-spend.fixture') { errors.push('Unexpected host'); return route.abort(); }
      const reply = (value: any, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(value) });
      if (url.pathname === '/') return route.fulfill({ contentType: 'text/html', body: `<div id="root"></div><script>window.initialSource=${JSON.stringify(edit ? { id: 'source', sourceType: 'ad_platforms', mappingConfig: mapping } : null)}</script><script src="/bundle.js"></script>` });
      if (url.pathname === '/bundle.js') return route.fulfill({ contentType: 'application/javascript', body: bundle });
      if (url.pathname.endsWith('/instagram-spend') && request.method() === 'GET') return reply({ connected, accountName: 'Coffee ads', source: edit ? { id: 'source', mappingConfig: mapping } : null });
      if (url.pathname.endsWith('/instagram-spend/preview')) return failPreview ? reply({ error: 'Provider unavailable; saved spend retained' }, 503) : reply({ campaigns: invalidPreview ? [null] : [{ id: '11', name: 'Coffee', spend: 12.3 }, { id: '22', name: 'Other', spend: 2 }], currency: 'EUR', startDate: '2025-12-01', endDate: '2026-12-01', timeZone: 'Europe/London' });
      if (url.pathname.endsWith('/instagram-spend/process') || request.method() === 'DELETE') { writes.push({ path: url.pathname, method: request.method(), body: request.postDataJSON() }); return reply({ success: true }); }
      if (request.method() !== 'GET') { errors.push('Unexpected mutation: ' + url.pathname); return route.abort(); }
      if (url.pathname.endsWith('/spend-sources')) return reply({ success: true, sources: [] });
      if (url.pathname.endsWith('/status')) return reply({ connected: false });
      if (url.pathname === '/api/google-ads/fixture/connection') return reply({ connected: false });
      if (url.pathname.endsWith('/google-sheets-connections')) return reply({ connections: [] });
      errors.push('Unexpected request: ' + url.pathname); return route.abort();
    });
    await page.goto('https://instagram-spend.fixture/');
    return { page, writes, fail: () => { failPreview = true; }, invalid: () => { invalidPreview = true; }, close: async () => { await context.close(); expect(errors, errors.join('\n')).toEqual([]); } };
  }
  it('places Instagram first, opens its connection screen, and Back returns to the source list without writes', async () => {
    const f = await fixture();
    try {
      const text = await f.page.locator('[data-add-spend-dialog]').innerText(); expect(text.indexOf('Instagram')).toBeLessThan(text.indexOf('Google Ads'));
      await f.page.getByText('Instagram', { exact: true }).click(); await browserExpect(f.page.getByRole('button', { name: 'Connect Instagram', exact: true })).toBeEnabled();
      await f.page.getByRole('button', { name: 'Back', exact: true }).click(); await browserExpect(f.page.getByText('Google Ads', { exact: true })).toBeVisible(); expect(f.writes).toEqual([]);
    } finally { await f.close(); }
  });
  it('restores saved campaign selection and submits only the selected IDs and source version', async () => {
    const f = await fixture(true, true);
    try {
      await f.page.getByRole('button', { name: 'Load campaigns' }).click(); await browserExpect(f.page.getByRole('checkbox').nth(0)).toBeChecked();
      await f.page.getByRole('checkbox').nth(1).check(); await f.page.getByRole('button', { name: 'Save selected campaigns' }).click();
      await browserExpect.poll(() => f.writes.length).toBe(1); expect(f.writes[0].body).toEqual({ selectedCampaignIds: ['11', '22'], sourceId: 'source', expectedSourceMappingConfig: mapping });
      await browserExpect.poll(() => f.page.evaluate(() => (window as any).saved)).toBe(true);
    } finally { await f.close(); }
  });
  it.each(['failed', 'malformed'])('shows %s preview as an error without a save or false zero', async kind => {
    const f = await fixture(true, true); if (kind === 'failed') f.fail(); else f.invalid();
    try { await f.page.getByRole('button', { name: 'Load campaigns' }).click(); await browserExpect(f.page.getByRole('alert')).toBeVisible(); await browserExpect(f.page.getByRole('button', { name: 'Save selected campaigns' })).toHaveCount(0); expect(f.writes).toEqual([]); }
    finally { await f.close(); }
  });
  it('cancels disconnect without writes and confirms only the scoped disconnect', async () => {
    const f = await fixture(true, true);
    try {
      await f.page.getByRole('button', { name: 'Disconnect', exact: true }).click(); await f.page.getByRole('button', { name: 'Cancel', exact: true }).click(); expect(f.writes).toEqual([]);
      await f.page.getByRole('button', { name: 'Disconnect', exact: true }).click(); await f.page.getByRole('alertdialog').getByRole('button', { name: 'Disconnect', exact: true }).click();
      await browserExpect.poll(() => f.writes.length).toBe(1); expect(f.writes[0]).toMatchObject({ method: 'DELETE', path: '/api/campaigns/fixture/ga4/instagram-spend' });
    } finally { await f.close(); }
  });
});
