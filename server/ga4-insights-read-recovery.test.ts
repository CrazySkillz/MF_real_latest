import { readFileSync } from "node:fs";
import ts from "typescript";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.hoisted(() => { (globalThis as any).window = {}; });
import { QueryClient, QueryObserver } from "@tanstack/react-query";

const source = readFileSync("client/src/pages/ga4-metrics.tsx", "utf8");
const tree = ts.createSourceFile("page.tsx", source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const evaluate = (text: string, bindings: Record<string, any>) => new Function(...Object.keys(bindings), ts.transpileModule(`return (${text});`, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React },
}).outputText)(...Object.values(bindings));
function query(marker: string) {
  let text = "";
  const visit = (node: ts.Node) => {
    if (ts.isCallExpression(node) && node.expression.getText(tree) === "useQuery" && node.arguments[0]?.getText(tree).includes(marker)) text = node.arguments[0].getText(tree);
    ts.forEachChild(node, visit);
  };
  visit(tree); expect(text).not.toBe("");
  return evaluate(text, {
    campaignId: "a", selectedGA4PropertyId: "123", campaignCurrency: "EUR", activeTab: "insights",
    ga4OverviewExpectedEndDate: "2026-11-29", financialSnapshotThroughDate: "2026-11-29",
    GA4_INSIGHTS_DAILY_LOOKBACK_DAYS: 60, ga4Connection: { connected: true }, ga4PublicationStatus: {}, ga4PublicationStatusError: false,
  });
}
function initializer(name: string) {
  let text = "";
  const visit = (node: ts.Node) => {
    if (ts.isVariableDeclaration(node) && node.name.getText(tree) === name) text = node.initializer!.getText(tree);
    ts.forEachChild(node, visit);
  };
  visit(tree); expect(text).not.toBe(""); return text;
}
function banner(overrides: Record<string, any> = {}) {
  let expression = "";
  const visit = (node: ts.Node) => {
    if (ts.isJsxExpression(node) && node.expression && node.expression.getText(tree).includes('data-testid="insights-read-status"')) expression = node.expression.getText(tree);
    ts.forEachChild(node, visit);
  };
  visit(tree);
  return renderToStaticMarkup(evaluate(expression, { React, ga4InsightsDailyError: null, ga4InsightsDailyResp: undefined,
    breakdownError: false, ga4Error: null, financialDailySnapshotError: false, financialDailySnapshotResp: undefined, ...overrides }));
}
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("Insights saved-read recovery", () => {
  it.each(["financial-daily-snapshot", "ga4-insights-daily"])("retries failed %s reads, preserves cached data, then stops polling", async marker => {
    vi.useFakeTimers();
    const options = query(`"${marker}"`), saved = { success: true, propertyId: "123", value: 40.50 };
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
    client.setQueryData(options.queryKey, saved);
    const fetchData = vi.fn().mockRejectedValueOnce(new Error("temporary read failure")).mockResolvedValue({ ok: true, json: async () => saved });
    vi.stubGlobal("fetch", fetchData);
    const observer = new QueryObserver(client, options), stop = observer.subscribe(() => {});
    try {
      await vi.waitFor(() => expect(observer.getCurrentResult().isError).toBe(true));
      expect(observer.getCurrentResult().data).toEqual(saved);
      await vi.advanceTimersByTimeAsync(60_000);
      await vi.waitFor(() => expect(observer.getCurrentResult().isSuccess).toBe(true));
      expect(fetchData).toHaveBeenCalledTimes(2);
      expect(observer.getCurrentResult().data).toEqual(saved);
      await vi.advanceTimersByTimeAsync(180_000);
      expect(fetchData).toHaveBeenCalledTimes(2);
      expect(fetchData.mock.calls.every(([url]) => String(url).startsWith("/api/campaigns/a/"))).toBe(true);
      expect(options.refetchIntervalInBackground).toBe(false);
    } finally { stop(); client.clear(); }
  });
  it("recovers a financial query enabled after publication verification, without another publication", async () => {
    vi.useFakeTimers(); const options = query('"financial-daily-snapshot"');
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
    const fetchData = vi.fn().mockRejectedValueOnce(new Error("late failure")).mockResolvedValue({ ok: true, json: async () => ({ success: true, revenue: 40.50 }) });
    vi.stubGlobal("fetch", fetchData);
    const observer = new QueryObserver(client, { ...options, enabled: false }), stop = observer.subscribe(() => {});
    try {
      await client.invalidateQueries(); // No enabled snapshot yet in this publication batch.
      expect(fetchData).not.toHaveBeenCalled(); observer.setOptions(options);
      await vi.waitFor(() => expect(observer.getCurrentResult().isError).toBe(true));
      await vi.advanceTimersByTimeAsync(60_000);
      expect(observer.getCurrentResult().data).toEqual({ success: true, revenue: 40.50 });
      expect(fetchData).toHaveBeenCalledTimes(2);
      for (const status of ["success", "pending"]) expect(options.refetchOnWindowFocus({ state: { status } })).toBe(false);
      expect(options.refetchOnWindowFocus({ state: { status: "error" } })).toBe(true);
      expect(options.refetchOnReconnect({ state: { status: "error" } })).toBe(true);
    } finally { stop(); client.clear(); }
  });
  it("shows cached-history and excluded-channel warnings without changing findings or counts", () => {
    expect(banner()).toBe("");
    expect(banner({ ga4InsightsDailyError: new Error(), ga4InsightsDailyResp: { data: [] } })).toContain("previously loaded data");
    expect(banner({ ga4InsightsDailyError: new Error() })).toContain("History-based checks are unavailable");
    expect(banner({ breakdownError: true })).toContain("excluded from the finding counts");
    expect(banner({ ga4Error: new Error() })).toContain("Daily summary data could not load");
    expect(banner({ financialDailySnapshotError: true })).toContain("Financial data could not load");
    expect(banner({ financialDailySnapshotError: true, financialDailySnapshotResp: {} })).toContain("Previously loaded financial figures");
  });
  it("treats a disabled financial dependency after a failed daily read as unavailable, not loading", () => {
    const state = initializer("spendKpiInputState");
    const bindings = { spendSourcesError: false, spendSourcesResp: [], financialDailySnapshotResp: undefined, financialDailySnapshotError: false, trafficKpiInputState: "unavailable" };
    expect(evaluate(state, bindings)).toBe("unavailable");
    expect(evaluate(state, { ...bindings, trafficKpiInputState: "loading" })).toBe("loading");
    expect(evaluate(state, { ...bindings, trafficKpiInputState: "ready", financialDailySnapshotError: true })).toBe("unavailable");
  });
  it("does not turn a transient campaign error into not-found and offers an explicit retry", () => {
    const start = source.indexOf("  if (!campaign) {"), end = source.indexOf("  // Keep exact persisted", start);
    const block = source.slice(start, end); let retry = vi.fn();
    const render = (status?: number) => renderToStaticMarkup(new Function("React", "campaign", "campaignError", "refetchCampaign", "Navigation", "Sidebar", "Link", "Button", "ArrowLeft", ts.transpileModule(block, { compilerOptions: { jsx: ts.JsxEmit.React } }).outputText)(React, undefined, status ? { status } : null, retry, () => null, () => null, "a", "button", () => null));
    expect(render(503)).toContain("Unable to load campaign"); expect(render(503)).toContain("Try again"); expect(render(503)).not.toContain("Campaign not found");
    expect(render(401)).toContain("Unable to load campaign");
    expect(render(404)).toContain("Campaign not found"); expect(render(404)).not.toContain("Try again");
    const options = query('queryKey: ["/api/campaigns", campaignId]');
    expect(options.refetchOnWindowFocus({ state: { status: "success" } })).toBe(false);
    expect(options.refetchOnWindowFocus({ state: { status: "error", error: { status: 404 } } })).toBe(false);
    expect(options.refetchOnReconnect({ state: { status: "error", error: { status: 503 } } })).toBe("always");
  });
});
