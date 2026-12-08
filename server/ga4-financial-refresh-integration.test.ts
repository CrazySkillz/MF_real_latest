import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { storage } from "./storage";
import { runDailyAutoRefreshOnce } from "./auto-refresh-scheduler";
import { getInternalGA4RefreshWriteInput } from "./internal-request-auth";

const scope = { campaignId: "campaign-a", ownerId: "owner-a", reportingDate: "2026-10-17", work: { id: "work-a", leaseToken: "test-lease" } };
const campaign = { id: "campaign-a", ownerId: "owner-a", status: "active", reportingTimeZone: "Europe/Amsterdam", currency: "EUR" };
let live: boolean;
const revenue = (sourceType: string) => ({ id: `${sourceType}-source`, campaignId: campaign.id, platformContext: "ga4", sourceType, isActive: true,
  mappingConfig: JSON.stringify({ platformContext: "ga4", selectedValues: ["sale"], campaignField: "Campaign", campaignProperty: "Campaign", revenueField: "Amount", revenueProperty: "amount" }) });
const sheet = (type: "revenue" | "spend") => ({ id: `sheets-${type}`, campaignId: campaign.id, platformContext: "ga4", sourceType: "google_sheets", isActive: true,
  mappingConfig: JSON.stringify({ platformContext: "ga4", connectionId: "sheet-a", [`${type}Column`]: "Amount", dateColumn: "Date", campaignColumn: "Campaign", campaignValues: ["sale"], currency: "EUR" }) });

describe("owned financial scheduler integration", () => {
  beforeEach(() => {
    live = true;
    vi.spyOn(storage, "writeWithGA4RefreshOwnership").mockImplementation(async (input, write) => {
      if (!live || JSON.stringify(input) !== JSON.stringify(scope)) throw new Error("GA4_REFRESH_WORK_OWNERSHIP_LOST");
      return write({});
    });
    vi.spyOn(storage, "getCampaign").mockResolvedValue(campaign as any);
    vi.spyOn(storage, "getCampaigns").mockImplementation(async () => { throw new Error("must not scan other campaigns"); });
    vi.spyOn(storage, "getRevenueSources").mockResolvedValue([]);
    vi.spyOn(storage, "getSpendSources").mockResolvedValue([]);
    vi.spyOn(storage, "getPendingFivetranSpendSource").mockResolvedValue(undefined);
    vi.spyOn(storage, "getGA4Connections").mockResolvedValue([{ propertyId: "123", isActive: true }] as any);
  });
  afterEach(() => {
    vi.restoreAllMocks(); vi.unstubAllGlobals();
    delete (global as any).__autoRefreshInProgress;
    delete (global as any).__googleSheetsSpendRefreshInProgress;
    delete (global as any).__salesforcePipelineRefreshInProgress;
  });
  const run = (extra: any = {}) => runDailyAutoRefreshOnce("manual", { campaignId: campaign.id, financialSourcesOnly: true, deferDownstream: true, refreshScope: scope, ...extra });

  it.each([{ selectedCampaignIds: ['11'] }, { selectedCampaignIds: [] }])('refreshes only the saved Instagram selection $selectedCampaignIds on the existing owned financial pipeline', async ({ selectedCampaignIds }) => {
    const mappingConfig = JSON.stringify({ platform: 'instagram', selectedCampaignIds, publisherPlatform: 'instagram' });
    vi.mocked(storage.getSpendSources).mockResolvedValue([{ id: 'ig-source', campaignId: campaign.id, sourceType: 'ad_platforms', platformContext: 'ga4', mappingConfig, isActive: true }] as any);
    const fetch = vi.fn(async (_url, options) => {
      expect(JSON.parse(options.body)).toEqual({ sourceId: 'ig-source', selectedCampaignIds, expectedSourceMappingConfig: mappingConfig });
      expect(JSON.parse(options.headers['x-internal-ga4-refresh-scope'])).toEqual(scope);
      return new Response(JSON.stringify({ success: true, totalSpend: selectedCampaignIds.length ? 12.3 : 0 }), { status: 200 });
    }); vi.stubGlobal('fetch', fetch);
    const result = await run(); expect(result).toMatchObject({ providerJobsAttempted: 1, providerJobsSucceeded: 1, campaignErrors: 0 });
    expect(fetch).toHaveBeenCalledTimes(1); expect(fetch.mock.calls[0][0]).toContain('/ga4/instagram-spend/process');
    expect(storage.getCampaigns).not.toHaveBeenCalled();
  });

  it("refreshes the saved pending Instagram source under the same schedule and lease", async () => {
    const mappingConfig = JSON.stringify({ platform: 'instagram', provider: 'fivetran', selectedCampaignIds: ['11'], historyLoading: true });
    vi.mocked(storage.getPendingFivetranSpendSource).mockResolvedValue({ id: 'recent-ig', campaignId: campaign.id,
      sourceType: 'ad_platforms', platformContext: 'ga4', mappingConfig, isActive: false } as any);
    const fetch = vi.fn(async (_url, options) => {
      expect(JSON.parse(options.body)).toEqual({ sourceId: 'recent-ig', selectedCampaignIds: ['11'], expectedSourceMappingConfig: mappingConfig });
      expect(JSON.parse(options.headers['x-internal-ga4-refresh-scope'])).toEqual(scope);
      return Response.json({ success: true, totalSpend: 1.92, historyLoading: true });
    });
    vi.stubGlobal('fetch', fetch);
    expect(await run()).toMatchObject({ providerJobsAttempted: 1, providerJobsSucceeded: 0, campaignErrors: 0 });
    expect(storage.getPendingFivetranSpendSource).toHaveBeenCalledWith(campaign.id);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fetch.mock.calls[0][0]).toContain('/ga4/instagram-spend/process');
  });

  it("transports ownership and exact source state for all internal financial routes", async () => {
    const sources = [revenue("hubspot"), revenue("salesforce"), revenue("shopify")];
    vi.mocked(storage.getRevenueSources).mockResolvedValue(sources as any);
    vi.mocked(storage.getSpendSources).mockResolvedValue([sheet("spend")] as any);
    const requests: any[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url, options) => {
      const req = { socket: { remoteAddress: "127.0.0.1" }, headers: options.headers };
      const metadata = getInternalGA4RefreshWriteInput(req);
      expect(metadata).toEqual({ refreshScope: scope });
      const body = JSON.parse(options.body); expect(JSON.stringify(body)).not.toContain(scope.work.leaseToken);
      requests.push({ url, body });
      return { ok: true, status: 200, text: async () => JSON.stringify({ success: true, materializedRecordCount: 1, totalRevenue: 20, materializedDates: [scope.reportingDate] }) };
    }));
    const result = await run(); expect(result).toMatchObject({ campaignsScanned: 1, providerJobsAttempted: 4, providerJobsSucceeded: 4, campaignErrors: 0 });
    expect(requests).toHaveLength(4);
    for (const source of [...sources, sheet("spend")]) {
      expect(requests.some(request => (request.body.sourceId || request.body.mapping?.sourceId) === source.id && request.body.expectedSourceMappingConfig === source.mappingConfig)).toBe(true);
    }
    expect(storage.getCampaigns).not.toHaveBeenCalled();
    expect(vi.mocked(storage.getRevenueSources).mock.calls.every(args => args[0] === campaign.id && args[1] === "ga4")).toBe(true);
    expect(vi.mocked(storage.getSpendSources).mock.calls.every(args => args[0] === campaign.id && args[1] === "ga4")).toBe(true);
  });
  it.each(["expired", "request failed"])("stops after an %s route reply and releases the local busy flag", async mode => {
    vi.mocked(storage.getRevenueSources).mockResolvedValue([revenue("hubspot"), revenue("salesforce")] as any);
    const fetch = vi.fn(async () => {
      if (mode === "expired") live = false;
      return { ok: mode !== "request failed", status: 500, text: async () => "{}" };
    }); vi.stubGlobal("fetch", fetch);
    await expect(run()).rejects.toThrow(mode === "expired" ? "GA4_REFRESH_WORK_OWNERSHIP_LOST" : "financial refresh request failed");
    expect(fetch).toHaveBeenCalledTimes(1); expect((global as any).__autoRefreshInProgress).toBe(false);
  });
  it.each([
    ["shopify", 409, "SHOPIFY_READ_ORDERS_CAMPAIGN_WINDOW_EXCEEDED", "SHOPIFY_READ_ORDERS_CAMPAIGN_WINDOW_EXCEEDED"],
    ["hubspot", 409, "SHOPIFY_READ_ORDERS_CAMPAIGN_WINDOW_EXCEEDED", "GA4_FINANCIAL_REFRESH_REJECTED"],
    ["shopify", 409, "UNKNOWN_PROVIDER_ERROR", "GA4_FINANCIAL_REFRESH_REJECTED"],
    ["shopify", 429, "SHOPIFY_READ_ORDERS_CAMPAIGN_WINDOW_EXCEEDED", "GA4_TRANSIENT_ERROR"],
    ["shopify", 500, "SHOPIFY_READ_ORDERS_CAMPAIGN_WINDOW_EXCEEDED", "GA4_TRANSIENT_ERROR"],
  ])("classifies %s %s (%s) without exposing response details", async (provider, status, code, expected) => {
    vi.mocked(storage.getRevenueSources).mockResolvedValue([revenue(provider)] as any);
    const fetch = vi.fn(async () => new Response(JSON.stringify({ code, error: "private-provider-detail" }), { status }));
    vi.stubGlobal("fetch", fetch);
    const error = await run().catch(error => error);
    expect(error).toMatchObject({ code: expected });
    expect(error.message).not.toContain("private-provider-detail");
    if (expected === code) expect(error.message).toContain("Shopify historical-order access is required");
    expect(fetch).toHaveBeenCalledTimes(1);
    expect((global as any).__autoRefreshInProgress).toBe(false);
  });
  it.each([{ campaignId: "other" }, { refreshScope: undefined }, { deferDownstream: false }, { financialSourcesOnly: false }, { onCampaignRefreshed: async () => {} }])("rejects unsafe options before touching providers (%j)", async extra => {
    const fetch = vi.fn(); vi.stubGlobal("fetch", fetch);
    await expect(run(extra)).rejects.toThrow(); expect(fetch).not.toHaveBeenCalled(); expect(storage.getRevenueSources).not.toHaveBeenCalled();
  });
  it("rejects unsupported Spend providers before any financial writes", async () => {
    vi.mocked(storage.getSpendSources).mockResolvedValue([{ id: "meta", sourceType: "ad_platforms", isActive: true, mappingConfig: '{"platform":"meta"}' }] as any);
    const fetch = vi.fn(); vi.stubGlobal("fetch", fetch);
    await expect(run()).rejects.toThrow("GA4_REFRESH_UNSUPPORTED_FINANCIAL_SOURCE"); expect(fetch).not.toHaveBeenCalled();
  });
  it("does not fall back to a different Google Ads connection after a discovery error", async () => {
    vi.mocked(storage.getSpendSources).mockResolvedValue([{ id: "ads", sourceType: "ad_platforms", isActive: true, mappingConfig: '{"platform":"google_ads"}' }] as any);
    vi.spyOn(storage, "getGA4GoogleAdsSpendConnection").mockRejectedValue(new Error("database unavailable"));
    const legacy = vi.spyOn(storage, "getGoogleAdsConnection"); const fetch = vi.fn(); vi.stubGlobal("fetch", fetch);
    await expect(run()).rejects.toThrow("database unavailable");
    expect(legacy).not.toHaveBeenCalled(); expect(fetch).not.toHaveBeenCalled();
  });
  it.each(['', '<html>interrupted</html>', '{}', '{"success":false}'])("rejects an unconfirmed owned financial reply (%s)", async body => {
    vi.mocked(storage.getRevenueSources).mockResolvedValue([revenue("hubspot"), revenue("shopify")] as any);
    const fetch = vi.fn(async () => new Response(body, { status: 200 }));
    vi.stubGlobal("fetch", fetch);
    await expect(run()).rejects.toMatchObject({ code: "GA4_FINANCIAL_REFRESH_INCOMPLETE" });
    expect(fetch).toHaveBeenCalledTimes(1);
    expect((global as any).__autoRefreshInProgress).toBe(false);
  });
  it.each([false, true])("carries ownership through direct Sheets Revenue materialization (expires=%s)", async expired => {
    vi.mocked(storage.getRevenueSources).mockResolvedValue([sheet("revenue")] as any);
    vi.spyOn(storage, "getGoogleSheetsConnections").mockResolvedValue([{ id: "sheet-a", campaignId: campaign.id, spreadsheetId: "sheet", accessToken: "fake", sheetName: "Revenue" }] as any);
    const save = vi.spyOn(storage, "replaceRevenueSourceWithRecords").mockImplementation(async (...args) => {
      expect(args[6]).toBe(sheet("revenue").mappingConfig); expect(args[7]).toEqual({ refreshScope: scope });
      await storage.writeWithGA4RefreshOwnership(args[7]?.refreshScope, async () => {});
      expect(args[5]).toEqual([{ campaignId: campaign.id, date: scope.reportingDate, revenue: "20.00", currency: "EUR" }]);
      return { id: "sheets-revenue" } as any;
    });
    vi.stubGlobal("fetch", vi.fn(async url => {
      if (String(url).includes("?fields=")) return { ok: true, json: async () => ({ sheets: [{ properties: { title: "Revenue", index: 0, gridProperties: { rowCount: 2 } } }] }) };
      if (expired) live = false;
      return { ok: true, json: async () => ({ values: [["Date", "Amount", "Campaign"], [scope.reportingDate, "20", "sale"]] }) };
    }));
    if (expired) await expect(run()).rejects.toThrow("GA4_REFRESH_WORK_OWNERSHIP_LOST");
    else expect(await run()).toMatchObject({ providerJobsAttempted: 1, providerJobsSucceeded: 1 });
    expect(save).toHaveBeenCalledTimes(1);
  });
});
