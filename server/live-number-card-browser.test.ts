import { describe, expect, it } from "vitest";
import { chromium } from "playwright";
import { cardValue, checkComparisonRankingCards, expectedComparisonRankingCards } from "../scripts/live-number-browser-checks";

const scope = { campaignId: "annual", propertyId: "123", startDate: "2025-11-20", endDate: "2026-11-30", currency: "EUR" };
const row = (name: string, revenue: number, rate: number, sessions = 100) => ({ name, revenue, exact: revenue * 100, cents: Math.round(revenue * 100),
  conversionRate: rate, sessions, users: 3, conversions: 9, weighted: 2 });
const rows = () => [row("coffee_bags", 40.5, 0.9174311926605505, 109), row("served_here", 0, 0, 24)];
const quantity = () => ({ version: 1, metric: "itemsPurchased", attribution: "sessionCampaignName", ...scope,
  campaigns: [{ name: "coffee_bags", units: 1 }, { name: "served_here", units: 0 }] });

describe("saved-input Campaign Comparison ranking expectations", () => {
  it("checks the six current cards without treating key-event counts as conversion rates", () => {
    const input = rows(), q = quantity(), before = JSON.stringify({ input, q });
    expect(expectedComparisonRankingCards(input, q, scope)).toEqual([
      { title: "Highest Revenue", label: "coffee_bags", detail: "€40.50 revenue", units: false },
      { title: "Highest Conversion Rate", label: "coffee_bags", detail: "0.92% · 109 sessions", units: false },
      { title: "Lowest Revenue", label: "served_here", detail: "€0.00 revenue", units: false },
      { title: "Lowest Conversion Rate", label: "served_here", detail: "0.00% · 24 sessions", units: false },
      { title: "Highest Units Sold", label: "coffee_bags", detail: "1 unit sold", units: true },
      { title: "Fewest Units Sold", label: "served_here", detail: "0 units sold", units: true },
    ]);
    expect(JSON.stringify({ input, q })).toBe(before);
  });
  it("handles complete ties alphabetically and never sums tied displayed values", () => {
    const result = expectedComparisonRankingCards([row("Zulu", 0, 0), row("Alpha", 0, 0)], { ...quantity(), campaigns: [{ name: "Zulu", units: 0 }, { name: "Alpha", units: 0 }] }, scope);
    expect(result.every(c => c.label === "Alpha, Zulu (tie)")).toBe(true);
    expect(result[1].detail).toBe("0.00% conversion rate");
    expect(result[4].detail).toBe("0 units sold");
  });
  it("ranks before currency rounding, including signed and nearly equal values", () => {
    const input = [row("a", -1, 0.101), row("b", -1, 0.102)]; input[0].exact = -100.4; input[1].exact = -100.3;
    const result = expectedComparisonRankingCards(input, undefined, scope);
    expect(result[0]).toMatchObject({ label: "b", detail: "-€1.00 revenue" });
    expect(result[2].label).toBe("a"); expect(result[1].label).toBe("b");
  });
  it("uses the app's two-decimal currency format even for zero-decimal currencies", () => {
    expect(expectedComparisonRankingCards(rows(), undefined, { ...scope, currency: "JPY" })[0].detail).toBe("¥40.50 revenue");
  });
  it("requires two eligible campaigns and does not rank a zero-session rate", () => {
    expect(expectedComparisonRankingCards([], quantity(), scope)).toEqual([]);
    expect(expectedComparisonRankingCards(rows().slice(0, 1), quantity(), scope)).toEqual([]);
    const input = rows(); input[1].sessions = 0;
    expect(expectedComparisonRankingCards(input, undefined, scope)[1]).toMatchObject({ label: "Not enough comparable data", detail: "Comparison unavailable" });
    input.push(row("third", 8, 1, 40));
    expect(expectedComparisonRankingCards(input, undefined, scope)[3].label).toBe("coffee_bags");
  });
  it("requires every eligible rate/revenue value and preserves unavailable states", () => {
    const input = rows(); input[1].conversionRate = NaN;
    expect(expectedComparisonRankingCards(input, undefined, scope)[1].label).toBe("Data unavailable");
    input[1].sessions = NaN; input[1].revenue = NaN;
    expect(expectedComparisonRankingCards(input, undefined, scope).every(c => c.label === "Data unavailable")).toBe(true);
  });
  it.each([
    undefined, {}, { version: 2 }, { metric: "purchases" }, { attribution: "firstUserCampaignName" },
    { campaignId: "foreign" }, { propertyId: "foreign" }, { startDate: "2026-10-01" }, { endDate: "2026-11-29" },
    { campaigns: [] }, { campaigns: [{ name: "coffee_bags", units: 1 }, { name: "coffee_bags", units: 0 }] },
    { campaigns: [{ name: "coffee_bags", units: 1 }, { name: "foreign", units: 0 }] },
    ...[null, "0", -1, 0.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1].map(units => ({ campaigns: [{ name: "coffee_bags", units: 1 }, { name: "served_here", units }] })),
  ])("hides unverified or wrong-scope units %#", change => {
    const q = change === undefined ? undefined : Object.keys(change).length === 0 ? {} : { ...quantity(), ...change };
    expect(expectedComparisonRankingCards(rows(), q, scope)).toHaveLength(4);
  });
});

describe("monitor card values", () => {
  it("detects missing, hidden, duplicate, swapped or wrong-value ranking cards in the active panel", async () => {
    const browser = await chromium.launch({ headless: true });
    const card = (title: string, label: string, detail: string, units = false) => `<div data-testid="comparison-${units ? "units" : "ranking"}-card"><div><span>${title}</span></div><div title="${label}">${label}</div><div>${detail}</div>${units ? '<div>GA4 items purchased · attributed by session campaign</div>' : ''}</div>`;
    const html = card("Highest Revenue", "coffee_bags", "€40.50 revenue") + card("Highest Conversion Rate", "coffee_bags", "0.92% · 109 sessions")
      + card("Lowest Revenue", "served_here", "€0.00 revenue") + card("Lowest Conversion Rate", "served_here", "0.00% · 24 sessions")
      + card("Highest Units Sold", "coffee_bags", "1 unit sold", true) + card("Fewest Units Sold", "served_here", "0 units sold", true);
    try {
      const page = await browser.newPage(), expected = expectedComparisonRankingCards(rows(), quantity(), scope);
      const check = async (body: string, wanted = expected) => {
        await page.setContent(`<div role="tabpanel" data-state="active">${body}</div><div role="tabpanel" data-state="inactive" style="display:none">${html}</div>`);
        return checkComparisonRankingCards(page, wanted);
      };
      expect((await check(html)).every(c => c.status === "passed")).toBe(true);
      for (const bad of [html.replace("€40.50", "€40.49"), html.replace("€40.50", "$40.50"), html.replace("0.92%", "0.91%"),
        html.replace("109 sessions", "110 sessions"), html.replace("1 unit sold", "2 units sold"), html.replace('>coffee_bags</div>', '>served_here</div>'),
        html.replace('>coffee_bags</div>', '>coffee_bags (tie)</div>'), html + card("Highest Revenue", "coffee_bags", "€40.50 revenue"),
        html.replace('data-testid="comparison-ranking-card"', 'style="display:none" data-testid="comparison-ranking-card"'), ""]) {
        expect((await check(bad)).some(c => c.status === "difference")).toBe(true);
      }
      expect((await check(html, expectedComparisonRankingCards(rows(), undefined, scope))).find(c => c.code === "UNITS_CARD_VISIBILITY")?.status).toBe("difference");
      expect((await check("", [])).every(c => c.status === "passed")).toBe(true);
    } finally { await browser.close(); }
  });
  it("reads labels containing an information icon and rejects ambiguous values", async () => {
    const browser = await chromium.launch({ headless: true });
    try {
      const page = await browser.newPage();
      await page.setContent('<div><div>Total Users<svg width="12" height="12"><path d="M0 0"/></svg></div><div class="text-2xl">1,149</div></div>');
      expect(await cardValue(page, "Total Users")).toBe("1,149");
      await page.setContent('<div><div>Total Users<svg width="12" height="12"/></div><div class="text-2xl">1,149</div><div class="text-2xl">900</div></div>');
      expect(await cardValue(page, "Total Users")).toBeNull();
    } finally { await browser.close(); }
  });
});
