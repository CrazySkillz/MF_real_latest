import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";

import { isValidGA4TargetList } from "../shared/ga4-kpi-consumer-state";

const page = readFileSync("client/src/pages/ga4-metrics.tsx", "utf8");
const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;

describe.each([
  ["KPIs", "platformKPIData", "platformKPIs", "kpis"],
  ["Benchmarks", "benchmarkData", "benchmarks", "benchmarks"],
])("GA4 %s list response validation", (_label, responseName, listName, resource) => {
  const block = page.slice(page.indexOf(`const { data: ${responseName},`), page.indexOf(`const ${listName} = Array.isArray`));
  const body = block.match(/queryFn: async \(\) => \{([\s\S]*?)\n    \},/)?.[1];
  if (!body) throw new Error(`Missing ${resource} query function`);
  const run = new AsyncFunction("fetch", "campaignId", "isValidGA4TargetList", body);
  const query = (fetch: any, id: string) => run(fetch, id, isValidGA4TargetList);

  it.each([null, {}, { message: "Unavailable" }, { data: [] }, "", 0, false])("rejects a non-list success response: %j", async payload => {
    const fetch = vi.fn().mockResolvedValue({ ok: true, json: async () => payload });
    await expect(query(fetch, "campaign-a")).rejects.toThrow(/list response/);
  });

  it.each([{ payload: [] }, { payload: [{ id: "existing", campaignId: "campaign/a", platformType: "google_analytics", name: "Saved target", unit: "count", category: "performance", status: "active", targetValue: "10", benchmarkValue: "10" }] }])("preserves valid list contents without transformation: %j", async ({ payload }) => {
    const fetch = vi.fn().mockResolvedValue({ ok: true, json: async () => payload });
    expect(await query(fetch, "campaign/a")).toBe(payload);
    expect(fetch).toHaveBeenCalledExactlyOnceWith(`/api/platforms/google_analytics/${resource}?campaignId=campaign%2Fa`);
  });

  it.each([null, {}, false, [], { id: "wrong" }])("rejects malformed rows: %j", async row => {
    await expect(query(vi.fn().mockResolvedValue({ ok: true, json: async () => [row] }), "campaign-a")).rejects.toThrow(/list response/);
  });
  it.each([{ targetValue: "NaN", benchmarkValue: "NaN" }, { currentValue: "Infinity" }, { currentValue: false }, { name: {} },
    { campaignId: "other" }, { platformType: "linkedin" }, { unit: null }, { metric: [] }, { alertsEnabled: "false" }])("rejects invalid populated fields: %j", async patch => {
    const row = { id: "a", campaignId: "campaign-a", platformType: "google_analytics", name: "Saved", unit: "count", category: "performance", status: "active", targetValue: "0", benchmarkValue: "0", ...patch };
    await expect(query(vi.fn().mockResolvedValue({ ok: true, json: async () => [row] }), "campaign-a")).rejects.toThrow(/list response/);
  });
  it("preserves real zero and missing optional current values, but rejects duplicate identities", async () => {
    const row = { id: "a", campaignId: "campaign-a", platformType: "google_analytics", name: "Saved", unit: "count", category: "performance", status: "active", targetValue: 0, benchmarkValue: "0", currentValue: null };
    const payload = [row];
    expect(await query(vi.fn().mockResolvedValue({ ok: true, json: async () => payload }), "campaign-a")).toBe(payload);
    await expect(query(vi.fn().mockResolvedValue({ ok: true, json: async () => [row, row] }), "campaign-a")).rejects.toThrow(/list response/);
  });
  it("preserves HTTP and JSON failures", async () => {
    const json = vi.fn();
    await expect(query(vi.fn().mockResolvedValue({ ok: false, json }), "campaign-a")).rejects.toThrow(/Failed to fetch/);
    expect(json).not.toHaveBeenCalled();
    await expect(query(vi.fn().mockResolvedValue({ ok: true, json: async () => { throw new SyntaxError("Malformed JSON"); } }), "campaign-a")).rejects.toThrow("Malformed JSON");
  });
});
