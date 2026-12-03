import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ga4Service } from "./analytics";

const root = process.cwd();
const read = (file: string) => fs.readFileSync(path.join(root, file), "utf8");
const between = (source: string, start: string, end: string) => {
  const startIndex = source.indexOf(start);
  const endIndex = source.indexOf(end, startIndex + start.length);
  expect(startIndex).toBeGreaterThan(-1);
  expect(endIndex).toBeGreaterThan(startIndex);
  return source.slice(startIndex, endIndex);
};

describe("complete Landing Pages import and saved response", () => {
  const connection = { getGA4Connection: async () => ({ propertyId: "123", accessToken: "fixture" }) };
  const rawRows = () => Array.from({ length: 181 }, (_, i) => ({
    dimensionValues: [i === 1 || i === 4 ? "(not set)" : `/page-${i + 1}`, "qr", "packaging"].map(value => ({ value })),
    metricValues: [1, 1, [64, 68, 149, 171, 180].includes(i) ? 1 : 0, [64, 68, 149, 171, 180].includes(i) ? 40 : 0,
      [64, 68, 149, 171, 180].includes(i) ? 1 : 0].map(value => ({ value: String(value) })),
  }));
  const run = () => ga4Service.getLandingPagesReport("campaign", connection, "2026-12-03", "123", 50, ["saved-a"], "2026-12-03", true, { "2026-12-03": 5 });

  it.each([false, true])("imports converting rows beyond 50, including the final page; UTM fallback=%s", async fallback => {
    const calls: any[] = [], rows = rawRows();
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init: any) => {
      const body = JSON.parse(init.body); calls.push(body);
      expect(body.dimensions.map((d: any) => d.name)).toEqual(["landingPagePlusQueryString", "sessionSource", "sessionMedium"]);
      const sessionScope = JSON.stringify(body.dimensionFilter).includes("sessionCampaignName");
      return new Response(JSON.stringify(fallback && sessionScope ? { rowCount: 0, rows: [] }
        : { rowCount: rows.length, rows: rows.slice(body.offset, body.offset + body.limit) }));
    }));
    const result = await run();
    expect(result.rows).toHaveLength(179);
    expect(result.totals).toEqual({ sessions: 179, users: 179, conversions: 5, revenue: 200 });
    expect(result.rows.filter(r => r.conversions)).toHaveLength(5);
    expect(result.rows.at(-1)).toMatchObject({ landingPage: "/page-181", conversions: 1, sessionKeyEventRate: 1 });
    const pages = fallback ? calls.slice(1) : calls;
    expect(pages.map(c => c.offset)).toEqual([0, 50, 100, 150]);
    for (const body of pages) {
      expect(body.dateRanges).toEqual([{ startDate: "2026-12-03", endDate: "2026-12-03" }]);
      expect(body.dimensionFilter).toEqual(pages[0].dimensionFilter);
      expect(body.orderBys).toEqual(pages[0].orderBys);
      expect(JSON.stringify(body.dimensionFilter)).toContain("saved-a");
    }
  });

  it.each(["empty", "changed count", "duplicate", "unsafe count", "negative count", "fractional count", "missing count", "restricted continuation"])("rejects incomplete or unreliable provider pagination: %s", async kind => {
    const rows = rawRows();
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init: any) => {
      const body = JSON.parse(init.body);
      let rowCount: any = rows.length, page = rows.slice(body.offset, body.offset + body.limit);
      if (kind === "unsafe count") rowCount = 100001;
      if (kind === "negative count") { rowCount = -1; page = []; }
      if (kind === "fractional count") { rowCount = 0.5; page = []; }
      if (kind === "missing count") rowCount = undefined;
      if (body.offset && kind === "empty") page = [];
      if (body.offset && kind === "changed count") rowCount++;
      if (body.offset && kind === "duplicate") page = rows.slice(0, page.length);
      return new Response(JSON.stringify({ rowCount, rows: page,
        ...(body.offset && kind === "restricted continuation" ? { metadata: { subjectToThresholding: true } } : {}) }));
    }));
    await expect(run()).rejects.toThrow(/GA4_LANDING_PAGE_(PAGINATION_INCOMPLETE|DUPLICATE_ROWS)|GA4_DATA_QUALITY_UNAVAILABLE/);
  });

  it("returns every saved row without changing its values, totals, dates or publication timestamp", () => {
    const route = between(read("server/routes-oauth.ts"), 'app.get("/api/campaigns/:id/ga4-landing-pages"', 'app.get("/api/campaigns/:id/ga4-conversion-events"');
    const response = between(route, "const result: any = snapshot.landingPages;", "\n      }\n\n      const result = await ga4Service").replace("const result: any", "const result");
    const rows = rawRows().map((_, i) => ({ landingPage: `/saved-${i}`, sessions: i + 1, conversions: i === 180 ? 1 : 0, sessionKeyEventRate: i === 180 ? 1 : 0 }));
    const snapshot = { landingPages: { rows, totals: { conversions: 1 } }, windowStart: "2025-12-02", windowEnd: "2026-12-03", updatedAt: "2026-12-03T08:03:00Z" };
    const result = new Function("snapshot", "res", "dateRange", "importToDateWindow", "validationReadOnly", "limit", response)(snapshot, { json: (body: any) => body }, "365days", {}, true, 50);
    expect(result.rows).toEqual(rows);
    expect(result.totals).toEqual(snapshot.landingPages.totals);
    expect(result).toMatchObject({ startDate: snapshot.windowStart, endDate: snapshot.windowEnd, lastUpdated: snapshot.updatedAt });
  });
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("full-period landing conversions verified by daily history", () => {
  const from = "2025-11-20", to = "2026-11-28";
  const history = () => Object.fromEntries(Array.from({ length: 374 }, (_, i) => [
    new Date(Date.parse(from) + i * 86400000).toISOString().slice(0, 10), i === 373 ? 1 : 0,
  ]));
  const connection = { getGA4Connection: async () => ({ id: "saved", propertyId: "123", accessToken: "fixture" }) };
  function provider() {
    const calls: any[] = [];
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init: any) => {
      const body = JSON.parse(init.body); calls.push(body);
      if (body.dimensions[0].name === "pageLocation") throw new Error("SUPPLEMENT_REQUIRED");
      return new Response(JSON.stringify({ rowCount: 2, rows: [
        { dimensionValues: [{ value: "/older" }, { value: "qr" }, { value: "packaging" }], metricValues: ["100", "8", "0", "0", "0"].map(value => ({ value })) },
        { dimensionValues: [{ value: "/purchase" }, { value: "qr" }, { value: "packaging" }], metricValues: ["33", "4", "1", "40.50", "0.03"].map(value => ({ value })) },
      ] }));
    }));
    return calls;
  }
  it("preserves the entire annual window when all independently verified conversion credits are already present", async () => {
    const calls = provider();
    const result = await ga4Service.getLandingPagesReport("campaign", connection, from, "123", 50, ["saved-a"], to, true, history());
    expect(calls).toHaveLength(1);
    expect(calls[0].dateRanges).toEqual([{ startDate: from, endDate: to }]);
    expect(result.totals).toMatchObject({ sessions: 133, conversions: 1, revenue: 40.5 });
    expect(result.rows[0].landingPage).toBe("/older");
    expect(result.meta.historyLimited).toBeUndefined();
  });
  it.each(["missing day", "extra day", "negative", "nonfinite", "malformed date", "different credits", "absent"])("does not skip supplementation using %s evidence", async kind => {
    const calls = provider(), expected = history();
    if (kind === "missing day") delete expected[from];
    if (kind === "extra day") expected["2025-11-19"] = 0;
    if (kind === "negative") expected[from] = -1;
    if (kind === "nonfinite") expected[from] = NaN;
    if (kind === "malformed date") { delete expected[from]; expected["2025-99-20"] = 0; }
    if (kind === "different credits") expected[to] = 2;
    await expect(ga4Service.getLandingPagesReport("campaign", connection, from, "123", 50, ["saved-a"], to, true, kind === "absent" ? undefined : expected)).rejects.toThrow("SUPPLEMENT_REQUIRED");
    expect(calls.some(body => body.dimensions[0].name === "pageLocation")).toBe(true);
  });
});

describe("GA4 Overview Landing Pages certification boundary", () => {
  it("keeps the exact six-column contract without a Revenue column in UI or PDFs", () => {
    const client = read("client/src/pages/ga4-metrics.tsx");
    const scheduled = read("server/ga4-scheduled-report-pdf.ts");
    const ui = between(client, "{/* Landing Pages */}", "{/* Modals (rendered always) */}");
    const browserPdf = between(client, "if (includeOverviewLandingPages)", "if (includeOverviewConversionEvents)");
    const scheduledPdf = between(scheduled, "if (includeLandingPages)", "if (includeConversionEvents)");

    for (const section of [ui, browserPdf, scheduledPdf]) {
      expect(section).toMatch(/Landing Page|LANDING PAGE/);
      expect(section).toMatch(/Source\/Medium|SOURCE\/MEDIUM/);
      expect(section).toMatch(/Sessions|SESSIONS/);
      expect(section).toMatch(/Users|USERS/);
      expect(section).toMatch(/Conversions|CONVERSIONS/);
      expect(section).toMatch(/Conv\. rate|CONV\. RATE/);
      expect(section).not.toMatch(/Revenue|REVENUE/);
    }
    expect(ui).toContain("const cr = r?.sessionKeyEventRate == null ? Number.NaN : r.sessionKeyEventRate * 100;");
    expect(browserPdf).toContain("formatPercentage(r.sessionKeyEventRate * 100)");
    expect(scheduledPdf).toContain("formatPct(row.sessionKeyEventRate * 100)");
    expect(ui).toContain("Distinct GA4 users for each landing page and Source/Medium during the displayed dates. Users can appear on multiple pages");
  });

  it("keeps Landing Pages on the saved property, fixed import window, and read-only route", () => {
    const routes = read("server/routes-oauth.ts");
    const section = between(
      routes,
      'app.get("/api/campaigns/:id/ga4-landing-pages"',
      'app.get("/api/campaigns/:id/ga4-conversion-events"',
    );

    expect(section).toContain("ensureCampaignAccess(req as any, res as any, campaignId)");
    expect(section).toContain("storage.getGA4Connection(campaignId, propertyId)");
    expect(section).toContain("resolveGA4ImportToDateWindow((connection as any)?.importStartDate, (campaign as any)?.reportingTimeZone)");
    expect(section).toContain("importToDateWindow?.endDate");
    expect(section).toContain("validationReadOnly");
    expect(section).toContain('res.setHeader("X-GA4-Validation-Read-Only", "1")');
    expect(section).toContain("campaignFilter");
  });

  it("uses publication updates without independent polling or cross-scope placeholder data", () => {
    const client = read("client/src/pages/ga4-metrics.tsx");
    const section = between(
      client,
      'queryKey: ["/api/campaigns", campaignId, "ga4-landing-pages"',
      'queryKey: ["/api/campaigns", campaignId, "ga4-conversion-events"',
    );

    expect(section).toContain("staleTime: 0");
    expect(section).toContain("refetchOnWindowFocus: !ga4PublicationStatus || ga4PublicationStatusError");
    expect(section).toContain("refetchOnReconnect: !ga4PublicationStatus || ga4PublicationStatusError");
    expect(section).toContain("refetchInterval: false");
    expect(section).toContain("refetchIntervalInBackground: false");
    expect(section).toContain("previousKey?.[1] === campaignId");
    expect(section).toContain("previousKey?.[4] === selectedGA4PropertyId");
    expect(section).toContain("params.set('readOnly', '1')");
  });

  it("distinguishes loading, empty, unavailable, and cached last-good states", () => {
    const client = read("client/src/pages/ga4-metrics.tsx");
    const ui = between(client, "{/* Landing Pages */}", "{/* Modals (rendered always) */}");
    expect(ui).toContain("landingPagesLoading && ga4LandingPages === undefined");
    expect(ui).toContain("landingPagesUnavailable");
    expect(ui).toContain("Landing page data is unavailable. Refresh the page to try again.");
    expect(ui).toContain("overviewLandingPageRows.length > 0");
    expect(client).toContain("const overviewLandingPageRows = Array.isArray(ga4LandingPages?.rows) ? ga4LandingPages.rows : [];");
    expect(ui).toContain("No landing page data is available for the selected campaigns and dates.");
    expect(client).not.toContain("sessionShare");
    expect(client).not.toContain('campaignId !== "b74f98af-ede9-47af-9b19-0720ebb4d2c0"');
    expect(client).toContain("landingPagesError && ga4LandingPages !== undefined");
    expect(client).toContain("Last successful values remain visible where available; unavailable values are marked.");
    expect(client).toContain("if (needsLandingPages && landingPagesUnavailable) unavailable.push(\"Landing Pages\")");
  });

  it("exports every saved row in both PDF builders independently of the provider page size", () => {
    const client = read("client/src/pages/ga4-metrics.tsx");
    const scheduled = read("server/ga4-scheduled-report-pdf.ts");
    const query = between(
      client,
      'queryKey: ["/api/campaigns", campaignId, "ga4-landing-pages"',
      'queryKey: ["/api/campaigns", campaignId, "ga4-conversion-events"',
    );
    const browserPdf = between(client, "if (includeOverviewLandingPages)", "if (includeOverviewConversionEvents)");
    const scheduledPdf = between(scheduled, "if (includeLandingPages)", "if (includeConversionEvents)");
    expect(query).toContain("limit: '50'");
    expect(browserPdf).toContain("ga4LandingPages.rows : []).map");
    expect(scheduledPdf).toContain("payload.landingPages?.rows || []).map");
    expect(browserPdf).not.toContain("slice(0, 20)");
    expect(scheduledPdf).not.toContain("slice(0, 20)");
    expect(scheduled).toContain("getLandingPagesReport(campaignId, storage, overviewStartDate, propertyId, 50, campaignFilter, dailyEnd)");
  });

  it("uses only the requested campaign connection and its saved property", async () => {
    const fetchMock = vi.fn(async () => ({
      ok: true,
      json: async () => ({
        rowCount: 1,
        rows: [{
          dimensionValues: [{ value: "/saved" }, { value: "google" }, { value: "cpc" }],
          metricValues: [{ value: "7" }, { value: "5" }, { value: "2.5" }, { value: "19" }, { value: "0.1" }],
        }],
      }),
    }) as any);
    vi.stubGlobal("fetch", fetchMock);
    const getGA4Connection = vi.fn(async () => ({
      id: "connection-1", propertyId: "properties/987654", accessToken: "token",
    }));

    const result = await ga4Service.getLandingPagesReport(
      "campaign-exact", { getGA4Connection }, "2026-08-01", "987654", 50, ["saved-a", "saved-b"], "2026-09-14",
    );

    expect(getGA4Connection).toHaveBeenCalledWith("campaign-exact", "987654");
    expect(String(fetchMock.mock.calls[0]?.[0])).toContain("/properties/987654:runReport");
    const body = JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body || "{}"));
    expect(body.dateRanges).toEqual([{ startDate: "2026-08-01", endDate: "2026-09-14" }]);
    expect(body.dimensionFilter.orGroup.expressions.map((item: any) => item.filter.stringFilter.value)).toEqual(["saved-a", "saved-b"]);
    expect(result.rows[0]).toMatchObject({ sessions: 7, users: 5, conversions: 2.5, revenue: 19 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("recovers native landing rows using exact saved UTM names when session campaign attribution is missing", async () => {
    const fetchMock = vi.fn(async (_url: string, init: any) => {
      const body = JSON.parse(init.body);
      const taggedScope = JSON.stringify(body.dimensionFilter).includes('pageLocation');
      return { ok: true, json: async () => ({ rowCount: taggedScope ? 1 : 0, rows: taggedScope ? [{
        dimensionValues: [{ value: '/landing' }, { value: '(not set)' }, { value: '(not set)' }],
        metricValues: [{ value: '1152' }, { value: '1149' }, { value: '112' }, { value: '33877.249999' }, { value: "0.1" }],
      }] : [] }) } as any;
    });
    vi.stubGlobal('fetch', fetchMock);
    const storage = { getGA4Connection: vi.fn(async () => ({ propertyId: '123', accessToken: 'token' })) };
    const result = await ga4Service.getLandingPagesReport('campaign', storage, '2026-10-10', '123', 50,
      ['brand search', 'paid.social'], '2026-11-09', true);
    expect(result.rows).toEqual([{ landingPage: '/landing', source: '(not set)', medium: '(not set)', sessions: 1152, users: 1149, conversions: 112, revenue: 33877.25, sessionKeyEventRate: 0.1 }]);
    expect(result.meta.sessionScopedAttributionAvailable).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const bodies = fetchMock.mock.calls.map(([, init]) => JSON.parse(init.body));
    for (const body of bodies) {
      expect(body.dimensions.map((d: any) => d.name)).toEqual(['landingPagePlusQueryString', 'sessionSource', 'sessionMedium']);
      expect(body.dateRanges).toEqual([{ startDate: '2026-10-10', endDate: '2026-11-09' }]);
      expect(body.limit).toBe(50);
    }
    const filters = bodies[1].dimensionFilter.orGroup.expressions.map((e: any) => e.filter);
    expect(filters.every((f: any) => f.fieldName === 'pageLocation' && f.stringFilter.matchType === 'FULL_REGEXP')).toBe(true);
    const matches = (url: string) => filters.some((f: any) => new RegExp(f.stringFilter.value, 'i').test(url));
    expect(matches('https://example.test/?utm_campaign=brand%20search')).toBe(true);
    expect(matches('https://example.test/?utm_campaign=paid.social&x=1')).toBe(true);
    expect(matches('https://example.test/?utm_campaign=paid.social-extra')).toBe(false);
    expect(matches('https://example.test/?utm_campaign=paidXsocial')).toBe(false);
    expect(matches('https://example.test/?campaign=brand%20search')).toBe(false);
  });

  it("does not retry an empty unfiltered report with a broader or invented campaign scope", async () => {
    const fetchMock = vi.fn(async () => ({ ok: true, json: async () => ({ rowCount: 0, rows: [] }) }) as any);
    vi.stubGlobal('fetch', fetchMock);
    const storage = { getGA4Connection: vi.fn(async () => ({ propertyId: '123', accessToken: 'token' })) };
    expect((await ga4Service.getLandingPagesReport('campaign', storage, '2026-10-10', '123', 50, undefined, '2026-11-09')).rows).toEqual([]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it.each([
    { subjectToThresholding: true },
    { samplingMetadatas: [{ samplesReadCount: '10', samplingSpaceSize: '100' }] },
    { dataTruncationReasons: [{ dataTruncationType: 'DATA_TRUNCATION_TYPE_PROPERTY', dataTruncationDate: '2026-11-10' }] },
    { dataTruncationReasons: [{ dataTruncationType: 'DATA_TRUNCATION_TYPE_PROPERTY', dataTruncationDate: '2026-09-31' }] },
    { dataTruncationReasons: [{ dataTruncationType: 'DATA_TRUNCATION_TYPE_PROPERTY', dataTruncationDate: '2026-09-04' }] },
    { dataTruncationReasons: [{ dataTruncationType: 'UNKNOWN', dataTruncationDate: '2026-09-09' }] },
    { subjectToThresholding: true, dataTruncationReasons: [{ dataTruncationType: 'DATA_TRUNCATION_TYPE_PROPERTY', dataTruncationDate: '2026-09-09' }] },
    { subjectToThresholding: true, samplingMetadatas: [{ samplesReadCount: '10', samplingSpaceSize: '100' }], dataTruncationReasons: [{ dataTruncationType: 'DATA_TRUNCATION_TYPE_PROPERTY', dataTruncationDate: '2026-09-09' }] },
    { samplingMetadatas: [{ samplesReadCount: '10', samplingSpaceSize: '100' }], dataTruncationReasons: [{ dataTruncationType: 'UNKNOWN', dataTruncationDate: '2026-09-09' }] },
  ])("rejects incomplete native landing rows from the tagged campaign fallback: %j", async metadata => {
    const fetchMock = vi.fn(async (_url: string, init: any) => {
      const fallback = JSON.stringify(JSON.parse(init.body).dimensionFilter).includes('pageLocation');
      return { ok: true, json: async () => fallback ? { metadata, rowCount: 1, rows: [{
        dimensionValues: [{ value: '/partial' }, { value: 'google' }, { value: 'cpc' }],
        metricValues: [{ value: '10' }, { value: '8' }, { value: '2' }, { value: '100' }, { value: "0.1" }],
      }] } : { rowCount: 0, rows: [] } } as any;
    });
    vi.stubGlobal('fetch', fetchMock);
    const storage = { getGA4Connection: vi.fn(async () => ({ propertyId: '123', accessToken: 'token' })) };
    await expect(ga4Service.getLandingPagesReport('campaign', storage, '2026-09-04', '123', 50,
      ['saved-campaign'], '2026-11-09', true)).rejects.toMatchObject({ code: 'GA4_DATA_QUALITY_UNAVAILABLE' });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it.each([[false, false], [true, false], [false, true], [true, true]])("re-queries only the declared complete history window and rejects a still-partial retry (%s, sampled=%s)", async (stillPartial, sampled) => {
    const fetchMock = vi.fn(async (_url: string, init: any) => {
      const body = JSON.parse(init.body);
      const fallback = JSON.stringify(body.dimensionFilter).includes('pageLocation');
      const originalWindow = body.dateRanges[0].startDate === '2026-09-04';
      return { ok: true, json: async () => !fallback ? { rowCount: 0, rows: [] } : {
        ...(originalWindow || stillPartial ? { metadata: { ...(sampled ? { samplingMetadatas: [{ samplesReadCount: '10', samplingSpaceSize: '100' }] } : {}), dataTruncationReasons: [{ dataTruncationType: 'DATA_TRUNCATION_TYPE_PROPERTY', dataTruncationDate: '2026-09-09' }] } } : {}),
        rowCount: 1, rows: [{ dimensionValues: [{ value: '/landing' }, { value: '(not set)' }, { value: '(not set)' }],
          metricValues: [{ value: originalWindow ? '99999' : '3884' }, { value: '3916' }, { value: '394' }, { value: '0' }, { value: "0.1" }] }],
      } } as any;
    });
    vi.stubGlobal('fetch', fetchMock);
    const storage = { getGA4Connection: vi.fn(async () => ({ propertyId: '123', accessToken: 'token' })) };
    const promise = ga4Service.getLandingPagesReport('campaign', storage, '2026-09-04', '123', 50, ['saved-campaign'], '2026-11-09', true);
    if (stillPartial) await expect(promise).rejects.toMatchObject({ code: 'GA4_DATA_QUALITY_UNAVAILABLE' });
    else {
      const result = await promise;
      expect(result.rows[0]).toMatchObject({ sessions: 3884, users: 3916, conversions: 394 });
      expect(result.meta).toMatchObject({ historyLimited: true, requestedStartDate: '2026-09-04', startDate: '2026-09-09', endDate: '2026-11-09' });
    }
    expect(fetchMock).toHaveBeenCalledTimes(4);
    const requests = fetchMock.mock.calls.map(([, init]) => JSON.parse(init.body));
    for (let i = 2; i < 4; i++) {
      expect(requests[i]).toEqual({ ...requests[i - 2], dateRanges: [{ startDate: '2026-09-09', endDate: '2026-11-09' }] });
    }
  });

  it("paginates conversion supplementation and keeps deterministic provider ordering", async () => {
    const fetchMock = vi.fn(async (_url: string, init: any) => {
      const body = JSON.parse(String(init?.body || "{}"));
      const dimensions = (body.dimensions || []).map((item: any) => item.name);
      const supplemental = dimensions[0] === "pageLocation";
      if (!supplemental) {
        return {
          ok: true,
          json: async () => ({
            rowCount: 1,
            rows: [{
              dimensionValues: [
                { value: "/target?utm_campaign=spring&utm_source=google&utm_medium=cpc" },
                { value: "google" },
                { value: "cpc" },
              ],
              metricValues: [{ value: "10" }, { value: "9" }, { value: "0" }, { value: "0" }, { value: "0.1" }],
            }],
          }),
        } as any;
      }
      const offset = Number(body.offset || 0);
      return {
        ok: true,
        json: async () => ({
          rowCount: 2,
          rows: offset === 0 ? [{
            dimensionValues: [
              { value: "https://example.test/other?utm_campaign=spring&utm_source=google&utm_medium=cpc" },
              { value: "google" },
              { value: "cpc" },
            ],
            metricValues: [{ value: "1" }, { value: "1" }, { value: "8" }, { value: "800" }, { value: "0.1" }],
          }] : [{
            dimensionValues: [
              { value: "https://example.test/target?utm_campaign=spring&utm_source=google&utm_medium=cpc" },
              { value: "google" },
              { value: "cpc" },
            ],
            metricValues: [{ value: "1" }, { value: "1" }, { value: "3" }, { value: "300" }, { value: "0.1" }],
          }],
        }),
      } as any;
    });
    vi.stubGlobal("fetch", fetchMock);
    const storage = { getGA4Connection: vi.fn(async () => ({
      id: "connection-1", propertyId: "123", accessToken: "token", refreshToken: "refresh",
    })) };

    const result = await ga4Service.getLandingPagesReport(
      "campaign-1", storage, "2026-08-01", "123", 50, "spring", "2026-09-14",
    );

    expect(result.rows).toEqual([expect.objectContaining({ conversions: 3, revenue: 0 })]);
    const bodies = fetchMock.mock.calls.map(([, init]) => JSON.parse(String((init as any)?.body || "{}")));
    expect(bodies.filter((body) => body.dimensions?.[0]?.name === "pageLocation").map((body) => body.offset)).toEqual([0, 1]);
    expect(bodies[0].orderBys).toEqual([
      { metric: { metricName: "sessions" }, desc: true },
      { dimension: { dimensionName: "landingPagePlusQueryString" } },
      { dimension: { dimensionName: "sessionSource" } },
      { dimension: { dimensionName: "sessionMedium" } },
    ]);
  });

  it("fails read-only requests closed before OAuth refresh can mutate credentials", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ({
      ok: false,
      status: 401,
      text: async () => '{"error":{"code":401,"message":"Unauthenticated"}}',
    })));
    const updateGA4ConnectionTokens = vi.fn();
    const storage = {
      getGA4Connection: vi.fn(async () => ({
        id: "connection-1", propertyId: "123", accessToken: "expired", refreshToken: "refresh",
      })),
      updateGA4ConnectionTokens,
    };
    const refresh = vi.spyOn(ga4Service, "refreshAccessToken").mockResolvedValue({
      access_token: "replacement", expires_in: 3600,
    } as any);

    await expect(ga4Service.getLandingPagesReport(
      "campaign-1", storage, "2026-08-01", "123", 50, "spring", "2026-09-14", true,
    )).rejects.toThrow("TOKEN_EXPIRED");
    expect(refresh).not.toHaveBeenCalled();
    expect(updateGA4ConnectionTokens).not.toHaveBeenCalled();
  });

  it("fails closed on duplicate session-scoped provider keys", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ({
      ok: true,
      json: async () => ({
        rowCount: 2,
        rows: [1, 2].map(() => ({
          dimensionValues: [{ value: "/same" }, { value: "google" }, { value: "cpc" }],
          metricValues: [{ value: "2" }, { value: "2" }, { value: "0" }, { value: "0" }, { value: "0.1" }],
        })),
      }),
    })));
    const storage = { getGA4Connection: vi.fn(async () => ({
      id: "connection-1", propertyId: "123", accessToken: "token",
    })) };

    await expect(ga4Service.getLandingPagesReport(
      "campaign-1", storage, "2026-08-01", "123", 50, "spring", "2026-09-14",
    )).rejects.toThrow("GA4_LANDING_PAGE_DUPLICATE_ROWS");
  });

  it("fails closed when the provider omits a continuation page", async () => {
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init: any) => ({
      ok: true,
      json: async () => ({
        rowCount: 2,
        rows: JSON.parse(init.body).offset ? [] : [{
          dimensionValues: [{ value: "/only-one" }, { value: "google" }, { value: "cpc" }],
          metricValues: [{ value: "2" }, { value: "2" }, { value: "1" }, { value: "0" }, { value: "0.1" }],
        }],
      }),
    })));
    const storage = { getGA4Connection: vi.fn(async () => ({
      id: "connection-1", propertyId: "123", accessToken: "token",
    })) };

    await expect(ga4Service.getLandingPagesReport(
      "campaign-1", storage, "2026-08-01", "123", 50, "spring", "2026-09-14",
    )).rejects.toThrow("GA4_LANDING_PAGE_PAGINATION_INCOMPLETE");
  });

  it("keeps deployed reconciliation authenticated, revision-locked, and application-data read-only", () => {
    const audit = read("scripts/ga4-overview-landing-pages-live-readonly.ts");
    expect(audit).toContain("GA4_LANDING_PAGES_EXPECTED_SHA must be a full Git SHA");
    expect(audit).toContain('client.query("BEGIN TRANSACTION READ ONLY")');
    expect(audit).toContain("application persistence fingerprint");
    expect(audit).toContain("x-ga4-validation-read-only");
    expect(audit).toContain("x-ga4-credential-refresh-allowed");
    expect(audit).toContain("unauthenticated denial");
    expect(audit).toContain("cross-owner denial");
    expect(audit).toContain("different-property denial");
    expect(audit).toContain('window.dispatchEvent(new Event("visibilitychange"))');
    expect(audit).not.toContain('document.dispatchEvent(new Event("visibilitychange"))');
    expect(audit).toContain("focus did not refetch Landing Pages");
    expect(audit).toContain("reload row parity");
    expect(audit).toContain('getByText("Custom Report", { exact: true })');
    expect(audit).toContain('getByLabel("Landing Pages", { exact: true }).check()');
    expect(audit).toContain('scheduledPdfBuilder: "not executed against production; actual builder output and shared provider arguments are covered by the local focused fixture"');
  });
});
