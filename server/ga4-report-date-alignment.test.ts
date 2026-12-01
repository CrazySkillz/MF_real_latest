import { readFileSync } from "node:fs";
import ts from "typescript";
import { afterEach, describe, expect, it, vi } from "vitest";

const page = readFileSync("client/src/pages/ga4-metrics.tsx", "utf8");
const queryStart = page.indexOf("  const { data: ga4ToDateResp,");
const dateStart = page.lastIndexOf("  const ga4FinancialEndDate =", queryStart);
const queryBody = page.slice(dateStart < 0 ? queryStart : dateStart, page.indexOf("  // Sum all daily rows", queryStart));
function financialQuery(overrides: Record<string, unknown> = {}) {
  let captured: any;
  const bindings = { campaignId: "campaign-a", selectedGA4PropertyId: "425831989", campaignCurrency: "EUR",
    ga4Connection: { connected: true }, insightsValidationReadOnly: false, ga4OverviewExpectedEndDate: "2026-11-30",
    useQuery: (options: any) => { captured = options; return {}; }, fetch: vi.fn(), ...overrides };
  new Function(...Object.keys(bindings), ts.transpileModule(queryBody, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText)(...Object.values(bindings));
  return { ...captured, fetch: bindings.fetch };
}
afterEach(() => vi.useRealTimers());

describe("GA4 report financial read follows the saved publication", () => {
  it.each(["2026-11-30T23:59:59Z", "2026-12-01T00:00:01Z", "2026-12-02T05:00:00Z"])("keeps the saved end date at %s without requesting newer provider data", async time => {
    vi.useFakeTimers(); vi.setSystemTime(new Date(time));
    const fetch = vi.fn(async (url: string) => {
      const request = new URL(url, "https://example.test");
      const aligned = request.searchParams.get("endDate") === "2026-11-30" && request.searchParams.get("readOnly") === "1";
      return { ok: aligned, json: async () => aligned ? { success: true, endDate: "2026-11-30", totals: { revenue: 40.5, conversions: 1 } }
        : { success: false, error: "Saved GA4 financial inputs are not available for this reporting window." } };
    });
    const query = financialQuery({ fetch });
    expect(query.enabled).toBe(true);
    await expect(query.queryFn()).resolves.toMatchObject({ endDate: "2026-11-30", totals: { revenue: 40.5, conversions: 1 } });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("waits for a saved date and isolates cached data by publication, campaign, property and currency", () => {
    expect(financialQuery({ ga4OverviewExpectedEndDate: "" }).enabled).toBe(false);
    expect(financialQuery({ ga4Connection: { connected: false } }).enabled).toBe(false);
    const original = financialQuery().queryKey;
    for (const change of [{ ga4OverviewExpectedEndDate: "2026-12-01" }, { campaignId: "campaign-b" },
      { selectedGA4PropertyId: "999" }, { campaignCurrency: "USD" }]) expect(financialQuery(change).queryKey).not.toEqual(original);
  });

  it("advances only when the saved publication advances", async () => {
    const fetch = vi.fn(async (_url: string) => ({ ok: true, json: async () => ({ success: true }) }));
    await financialQuery({ fetch, ga4OverviewExpectedEndDate: "2026-12-01" }).queryFn();
    const url = new URL(fetch.mock.calls[0][0], "https://example.test");
    expect(url.searchParams.get("endDate")).toBe("2026-12-01");
    expect(url.searchParams.get("readOnly")).toBe("1");
  });

  it.each([false, true])("preserves explicit demo behaviour (read-only audit %s)", async insightsValidationReadOnly => {
    const fetch = vi.fn(async (_url: string) => ({ ok: true, json: async () => ({ success: true }) }));
    const query = financialQuery({ selectedGA4PropertyId: "yesop", ga4OverviewExpectedEndDate: "", insightsValidationReadOnly, fetch });
    expect(query.enabled).toBe(true); await query.queryFn();
    const url = new URL(fetch.mock.calls[0][0], "https://example.test");
    expect(url.searchParams.has("endDate")).toBe(false);
    expect(url.searchParams.get("readOnly")).toBe(insightsValidationReadOnly ? "1" : null);
  });

  it("retains failed-read and reconnect errors instead of fabricating financial totals", async () => {
    for (const body of [null, { success: false, error: "Publication changed" }, { requiresReauthorization: true, message: "Reconnect GA4" }]) {
      const fetch = vi.fn(async () => ({ ok: false, json: async () => body }));
      await expect(financialQuery({ fetch }).queryFn()).rejects.toThrow();
    }
  });
});
