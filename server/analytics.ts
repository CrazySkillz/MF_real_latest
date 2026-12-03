import { conversionCreditsMatch } from "../shared/metric-math";
interface GA4Credentials {
  propertyId: string;
  measurementId: string;
  accessToken?: string;
}

type CampaignFilter = string | string[] | undefined;

// Owned by one scheduler connection attempt; never persisted or shared across requests.
export type GA4DailyTrafficCapture = {
  campaignId: string;
  rollingUsersStartDate?: string;
  primaryScope?: { propertyId: string; startDate: string; endDate: string; campaigns: string[]; throughDate: string };
  captured?: {
    propertyId: string; startDate: string; endDate: string; currencyCode: string;
    campaigns: Array<{ name: string; rows: any[] }>;
  };
};

interface GA4Metrics {
  impressions: number;
  clicks: number;
  sessions: number;
  pageviews: number;
  bounceRate: number;
  averageSessionDuration: number;
  conversions: number;
  revenue?: number;
  activeUsers?: number;
  newUsers: number;
  userEngagementDuration: number;
  engagedSessions: number;
  engagementRate: number;
  eventCount: number;
  eventsPerSession: number;
  screenPageViewsPerSession: number;
  // Some GA4 setups (test/import/MP) can yield 0 sessions even when users exist.
  // In those cases we derive a session-like count from users so the UI isn't empty.
  sessionsDerivedFromUsers?: boolean;
}

import { JWT } from "google-auth-library";
import { isSupportedGA4ConnectionMethod } from "./utils/ga4-service-account";
import { retryWithBackoff } from "./utils/retry";

export const GA4_CONVERSION_EVENTS_SNAPSHOT_VERSION = "ga4_conversion_events_validation_v3";
const GA4_REQUEST_TIMEOUT_MS = 120_000;

export class GoogleAnalytics4Service {
  private static readonly propertyRequests = new Map<string, { active: number; waiting: Array<() => void> }>();
  constructor(private readonly requestSignal?: AbortSignal) {}

  withAbortSignal(signal: AbortSignal): GoogleAnalytics4Service {
    return new GoogleAnalytics4Service(signal);
  }

  private requestAbortSignal(): AbortSignal {
    const timeout = AbortSignal.timeout(GA4_REQUEST_TIMEOUT_MS);
    return this.requestSignal ? AbortSignal.any([this.requestSignal, timeout]) : timeout;
  }

  private async requestReport(url: string, options: RequestInit): Promise<Response> {
    if (!options.signal) options = { ...options, signal: this.requestAbortSignal() };
    if (this.requestSignal) options = { ...options, signal: options.signal
      ? AbortSignal.any([this.requestSignal, options.signal]) : this.requestAbortSignal() };
    const property = new URL(url).pathname.match(/\/properties\/([^/]+):/)?.[1];
    if (!property) throw new Error('GA4_PROPERTY_UNVERIFIED');
    const body = typeof options.body === 'string' ? JSON.parse(options.body) : {};
    options = { ...options, body: JSON.stringify({ ...body, returnPropertyQuota: true }) };
    return retryWithBackoff(async () => {
      const signal = options.signal!;
      signal.throwIfAborted();
      const state = GoogleAnalytics4Service.propertyRequests.get(property) || { active: 0, waiting: [] };
      GoogleAnalytics4Service.propertyRequests.set(property, state);
      await new Promise<void>((resolve, reject) => {
        const start = () => { signal.removeEventListener('abort', abort); state.active++; resolve(); };
        const abort = () => { const index = state.waiting.indexOf(start); if (index >= 0) state.waiting.splice(index, 1); reject(signal.reason); };
        if (state.active < 5) start();
        else { state.waiting.push(start); signal.addEventListener('abort', abort, { once: true }); }
      });
      try {
        const operation = async (requestSignal: AbortSignal) => {
          requestSignal.throwIfAborted();
          const response = await fetch(url, { ...options, signal: requestSignal });
          if (!response.ok) {
            // Consume error bodies too, so a slot is never released at headers.
            const text = await response.text();
            return new Response(text, { status: response.status, statusText: response.statusText, headers: response.headers });
          }
          const data = await response.json();
          requestSignal.throwIfAborted();
          const metadata = data?.metadata;
          const reasons = [
            metadata?.samplingMetadatas?.length && 'sampling', metadata?.dataLossFromOtherRow && 'other_row',
            metadata?.subjectToThresholding && 'thresholding', metadata?.schemaRestrictionResponse?.activeMetricRestrictions?.length && 'restricted',
            metadata?.dataTruncationReasons?.length && 'truncated', metadata?.emptyReason && 'empty_reason',
          ].filter(Boolean);
          if (reasons.length) throw Object.assign(new Error(`GA4_DATA_QUALITY_UNAVAILABLE: ${reasons.join(', ')}`), {
            code: 'GA4_DATA_QUALITY_UNAVAILABLE', reasons, dataTruncationReasons: metadata?.dataTruncationReasons,
          });
          return new Response(JSON.stringify(data), { status: response.status, headers: response.headers });
        };
        const response = process.env.DATABASE_URL
          ? await (await import('./storage')).storage.withGA4PropertyRequest(property, signal, operation)
          : await operation(signal);
        if (![429, 500, 502, 503, 504].includes(response.status)) return response;
        const header = response.headers.get("retry-after");
        const parsed = header === null ? undefined : /^\d+(\.\d+)?$/.test(header.trim())
          ? Number(header) * 1000 : Date.parse(header) - Date.now();
        const retryAfterMs = parsed === undefined ? undefined : Number.isFinite(parsed) ? Math.max(0, parsed) : Infinity;
        await response.body?.cancel();
        throw Object.assign(new Error(`GA4_TEMPORARY_UNAVAILABLE: HTTP ${response.status}`), {
          code: "GA4_TRANSIENT_ERROR", status: response.status, retryAfterMs,
        });
      } catch (error: any) {
        if (["ECONNRESET", "ETIMEDOUT", "EAI_AGAIN", "UND_ERR_SOCKET"].includes(error?.cause?.code || error?.code)) {
          throw Object.assign(new Error("GA4_TEMPORARY_UNAVAILABLE: connection interrupted"), { code: "GA4_TRANSIENT_ERROR" });
        }
        throw error;
      } finally {
        state.active--;
        state.waiting.shift()?.();
        if (!state.active && !state.waiting.length) GoogleAnalytics4Service.propertyRequests.delete(property);
      }
    }, {
      maxAttempts: 3, initialDelayMs: 1000, maxDelayMs: 2000,
      signal: options.signal || undefined,
      shouldRetry: (error) => !options.signal?.aborted && error?.code === "GA4_TRANSIENT_ERROR"
        && (error.retryAfterMs === undefined || error.retryAfterMs <= 10_000),
      retryDelayMs: (error) => error?.retryAfterMs,
    });
  }

  private mergeDailyConversionRevenueTotals(
    primaryReport: any,
    supplementalReport: any,
    primaryConversionIndex: number,
    primaryRevenueIndex: number,
    supplementalConversionIndex: number,
    supplementalRevenueIndex: number,
  ): { conversions: number; revenue: number } | null {
    const primaryRows = Array.isArray(primaryReport?.rows) ? primaryReport.rows : [];
    if (primaryRows.length === 0 || primaryRows.some((row: any) => !String(row?.dimensionValues?.[0]?.value || ""))) return null;
    const supplementalByDate = new Map(
      (Array.isArray(supplementalReport?.rows) ? supplementalReport.rows : [])
        .map((row: any) => [String(row?.dimensionValues?.[0]?.value || ""), row] as const),
    );
    const totals = primaryRows.reduce((result: { conversions: number; revenue: number }, row: any) => {
      const supplement: any = supplementalByDate.get(String(row?.dimensionValues?.[0]?.value || ""));
      const primaryConversions = Number.parseFloat(String(row?.metricValues?.[primaryConversionIndex]?.value || "0")) || 0;
      const primaryRevenue = Number.parseFloat(String(row?.metricValues?.[primaryRevenueIndex]?.value || "0")) || 0;
      const supplementalConversions = Number.parseFloat(String(supplement?.metricValues?.[supplementalConversionIndex]?.value || "0")) || 0;
      const supplementalRevenue = Number.parseFloat(String(supplement?.metricValues?.[supplementalRevenueIndex]?.value || "0")) || 0;
      result.conversions += primaryConversions !== 0 ? primaryConversions : supplementalConversions;
      result.revenue += primaryRevenue !== 0 ? primaryRevenue : supplementalRevenue;
      return result;
    }, { conversions: 0, revenue: 0 });
    return { conversions: totals.conversions, revenue: Number(totals.revenue.toFixed(2)) };
  }

  /**
   * GA4 Data API expects a numeric property id in URLs:
   *   https://analyticsdata.googleapis.com/v1beta/properties/{propertyId}:runReport
   *
   * But some flows may provide ids like:
   * - "properties/123456789"
   * - "/properties/123456789"
   * - "accounts/111/properties/123456789"
   *
   * Normalize to the numeric id so we always query the intended GA4 property.
   */
  private normalizeGA4PropertyId(propertyId: string): string {
    const raw = String(propertyId || "").trim();
    if (!raw) return raw;

    const match = raw.match(/properties\/(\d+)/i);
    if (match && match[1]) return match[1];

    return raw.replace(/^\/+/, "");
  }

  private normalizeCampaignFilter(filter: CampaignFilter): string[] {
    if (!filter) return [];
    if (Array.isArray(filter)) {
      return filter.map((v) => String(v || "").trim()).filter((v) => !!v);
    }
    const v = String(filter || "").trim();
    return v ? [v] : [];
  }

  private buildCampaignDimensionFilter(filter: CampaignFilter, fieldName: string = 'sessionCampaignName') {
    const values = this.normalizeCampaignFilter(filter);
    if (values.length === 0) return null;
    if (values.length === 1) {
      return {
        dimensionFilter: {
          filter: {
            fieldName,
            stringFilter: {
              matchType: 'EXACT',
              value: String(values[0]),
              caseSensitive: false,
            }
          }
        }
      };
    }
    return {
      dimensionFilter: {
        orGroup: {
          expressions: values.map((v) => ({
            filter: {
              fieldName,
              stringFilter: {
                matchType: 'EXACT',
                value: String(v),
                caseSensitive: false,
              }
            }
          }))
        }
      }
    };
  }

  private buildUtmCampaignPageLocationFilter(filter: CampaignFilter, fieldName = 'pageLocation') {
    return this.buildExactUtmCampaignPageLocationFilter(filter, fieldName);
  }

  private buildExactUtmCampaignPageLocationFilter(filter: CampaignFilter, fieldName = 'pageLocation') {
    const values = this.normalizeCampaignFilter(filter);
    if (values.length === 0) return null;
    const escapeRegex = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const expressions = values.flatMap((value) => {
      const encoded = encodeURIComponent(value);
      const plusEncoded = encoded.replace(/%20/g, '+');
      return Array.from(new Set([value, encoded, plusEncoded])).map((candidate) => ({
        filter: {
          fieldName,
          stringFilter: {
            matchType: 'FULL_REGEXP',
            value: `.*[?&]utm_campaign=${escapeRegex(candidate)}(?:[&#].*)?$`,
            caseSensitive: false,
          },
        },
      }));
    });
    return expressions.length === 1
      ? { dimensionFilter: expressions[0] }
      : { dimensionFilter: { orGroup: { expressions } } };
  }

  private extractUrlSearchParam(value: string, param: string) {
    const raw = String(value || '').trim();
    if (!raw) return '';
    try {
      const url = raw.startsWith('/') ? new URL(raw, 'https://example.invalid') : new URL(raw);
      return String(url.searchParams.get(param) || '').trim();
    } catch {
      return '';
    }
  }

  private extractUrlPathAndQuery(value: string) {
    const raw = String(value || '').trim();
    if (!raw) return '';
    try {
      const url = raw.startsWith('/') ? new URL(raw, 'https://example.invalid') : new URL(raw);
      return `${url.pathname || '/'}${url.search || ''}`;
    } catch {
      return '';
    }
  }

  async getLandingPagesReport(
    campaignId: string,
    storage: any,
    dateRange = '30daysAgo',
    propertyId?: string,
    limit: number = 50,
    campaignFilter?: CampaignFilter,
    endDate = 'yesterday',
    validationReadOnly = false,
    expectedDailyConversions?: Record<string, number>,
  ): Promise<{
    propertyId: string;
    revenueMetric: 'totalRevenue' | 'purchaseRevenue';
    rows: Array<{ landingPage: string; source: string; medium: string; sessions: number; users: number; conversions: number; revenue: number; sessionKeyEventRate: number }>;
    totals: { sessions: number; users: number; conversions: number; revenue: number };
    meta: { usersAreNonAdditive: boolean; sessionScopedAttributionAvailable: boolean; historyLimited?: boolean; requestedStartDate?: string; startDate?: string; endDate?: string };
  }> {
    const connection = await storage.getGA4Connection(campaignId, propertyId);
    if (!connection) throw new Error('NO_GA4_CONNECTION');
    if (!connection.accessToken) {
      const tokenExpiredError = new Error('TOKEN_EXPIRED');
      (tokenExpiredError as any).isTokenExpired = true;
      throw tokenExpiredError;
    }

    const normalizedPropertyId = this.normalizeGA4PropertyId(connection.propertyId);
    const campaignDimensionFilter = this.buildCampaignDimensionFilter(campaignFilter, 'sessionCampaignName');
    const pageLocationCampaignFilter = this.buildUtmCampaignPageLocationFilter(campaignFilter);
    const dims = [{ name: 'landingPagePlusQueryString' }, { name: 'sessionSource' }, { name: 'sessionMedium' }];
    const pageLocationDims = [{ name: 'pageLocation' }, { name: 'sessionSource' }, { name: 'sessionMedium' }];
    let reportStartDate = dateRange;

    const run = async (
      accessToken: string,
      revenueMetric: 'totalRevenue' | 'purchaseRevenue',
      scopeFilter: any = campaignDimensionFilter,
      dimensions: Array<{ name: string }> = dims,
      reportLimit: number = limit,
      orderMetric: 'sessions' | 'conversions' = 'sessions',
      offset = 0,
      conversionTotalOnly = false
    ) => {
      const boundedLimit = Math.min(Math.max(reportLimit, 1), 10000);
      const requestBody = {
        dateRanges: [{ startDate: reportStartDate, endDate }],
        dimensions,
        ...(scopeFilter ? scopeFilter : {}),
        metrics: conversionTotalOnly ? [{ name: 'conversions' }] : [{ name: 'sessions' }, { name: 'totalUsers' }, { name: 'conversions' }, { name: revenueMetric }, { name: 'sessionKeyEventRate' }],
        orderBys: [
          { metric: { metricName: orderMetric }, desc: true },
          ...dimensions.map((dimension) => ({ dimension: { dimensionName: dimension.name } })),
        ],
        limit: boundedLimit,
        offset,
      };
      const resp = await this.requestReport(`https://analyticsdata.googleapis.com/v1beta/properties/${normalizedPropertyId}:runReport`, {
        method: 'POST',
        signal: this.requestAbortSignal(),
        headers: { 'Authorization': `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(requestBody),
      });
      if (!resp.ok) {
        const txt = await resp.text();
        throw new Error(txt);
      }
      const json = await resp.json().catch((error) => {
        if (error?.name === 'TimeoutError' || error?.name === 'AbortError') throw error;
        return {} as any;
      });
      return json;
    };

    const parseRows = (json: any, revenueMetric: 'totalRevenue' | 'purchaseRevenue', parseUtmFromPageLocation = false) => {
      const rows: any[] = Array.isArray(json?.rows) ? json.rows : [];
      const out: Array<{ landingPage: string; source: string; medium: string; sessions: number; users: number; conversions: number; revenue: number; sessionKeyEventRate: number }> = [];
      let totalSessions = 0;
      let totalUsers = 0;
      let totalConversions = 0;
      let totalRevenue = 0;

      for (const r of rows) {
        const firstDim = String(r?.dimensionValues?.[0]?.value || '').trim();
        const landingPage = parseUtmFromPageLocation ? this.extractUrlPathAndQuery(firstDim) : firstDim;
        if (!landingPage || landingPage.toLowerCase() === '(not set)') continue;
        const source = String(r?.dimensionValues?.[1]?.value || '').trim() || '(not set)';
        const medium = String(r?.dimensionValues?.[2]?.value || '').trim() || '(not set)';
        const sessions = parseInt(String(r?.metricValues?.[0]?.value || '0'), 10) || 0;
        const users = parseInt(String(r?.metricValues?.[1]?.value || '0'), 10) || 0;
        const conversions = Number.parseFloat(String(r?.metricValues?.[2]?.value || '0')) || 0;
        const revenue = Number.parseFloat(String(r?.metricValues?.[3]?.value || '0')) || 0;
        totalSessions += sessions;
        totalUsers += users;
        totalConversions += conversions;
        totalRevenue += revenue;
        const rawRate = r?.metricValues?.[4]?.value;
        const sessionKeyEventRate = Number(rawRate);
        if (rawRate == null || rawRate === '' || !Number.isFinite(sessionKeyEventRate) || sessionKeyEventRate < 0 || sessionKeyEventRate > 1) {
          throw new Error('GA4_SESSION_KEY_EVENT_RATE_UNVERIFIED');
        }
        out.push({ landingPage, source, medium, sessions, users, conversions, revenue: Number(revenue.toFixed(2)), sessionKeyEventRate });
      }

      return {
        revenueMetric,
        rows: out,
        totals: {
          sessions: totalSessions,
          users: totalUsers,
          conversions: totalConversions,
          revenue: Number(totalRevenue.toFixed(2)),
        },
      };
    };

    const isAuthErrorText = (txt: string) => {
      const t = String(txt || '').toLowerCase();
      return t.includes('"code": 401') || t.includes('unauthenticated') || t.includes('invalid authentication credentials') || t.includes('invalid_grant');
    };

    const incompletePaginationError = (message: string) =>
      new Error(`GA4_LANDING_PAGE_PAGINATION_INCOMPLETE: ${message}`);
    const fetchRows = async (
      accessToken: string,
      scopeFilter: any,
      parseUtmFromPageLocation = false,
      reportLimit: number = limit,
      orderMetric: 'sessions' | 'conversions' = 'sessions',
      paginate = false
    ) => {
      const dimensions = parseUtmFromPageLocation ? pageLocationDims : dims;
      const fetchMetric = async (revenueMetric: 'totalRevenue' | 'purchaseRevenue') => {
        const firstPage = await run(accessToken, revenueMetric, scopeFilter, dimensions, reportLimit, orderMetric, 0);
        const pageSize = Math.min(Math.max(reportLimit, 1), 10000);
        const firstRows = Array.isArray(firstPage?.rows) ? firstPage.rows : [];
        if (!paginate) {
          const hasRowCount = firstPage?.rowCount !== undefined && firstPage?.rowCount !== null;
          if (hasRowCount && firstRows.length !== Math.min(Number(firstPage.rowCount), pageSize)) {
            throw incompletePaginationError('provider returned an incomplete bounded page');
          }
          if (!hasRowCount && firstRows.length >= pageSize) {
            throw incompletePaginationError('provider rowCount is unavailable at the requested limit');
          }
          return parseRows(firstPage, revenueMetric, parseUtmFromPageLocation);
        }

        const expectedRows = Number(firstPage?.rowCount);
        const rows = [...firstRows];
        if (!Number.isFinite(expectedRows)) {
          if (rows.length >= pageSize) throw incompletePaginationError('provider rowCount is unavailable');
          return parseRows(firstPage, revenueMetric, parseUtmFromPageLocation);
        }
        if (!Number.isSafeInteger(expectedRows) || expectedRows < 0) throw incompletePaginationError('provider rowCount is not a nonnegative integer');
        if (expectedRows > 100000) {
          throw incompletePaginationError(`rowCount ${expectedRows} exceeds safe maximum 100000`);
        }
        if (rows.length > expectedRows) throw incompletePaginationError('provider returned more rows than rowCount');
        while (rows.length < expectedRows) {
          const page = await run(accessToken, revenueMetric, scopeFilter, dimensions, reportLimit, orderMetric, rows.length);
          if (Number(page?.rowCount) !== expectedRows) {
            throw incompletePaginationError('rowCount changed during pagination');
          }
          const pageRows = Array.isArray(page?.rows) ? page.rows : [];
          if (pageRows.length === 0) {
            throw incompletePaginationError(`provider returned an empty page at offset ${rows.length}`);
          }
          rows.push(...pageRows);
          if (rows.length > expectedRows) throw incompletePaginationError('provider returned more rows than rowCount');
        }
        return parseRows({ ...firstPage, rows }, revenueMetric, parseUtmFromPageLocation);
      };

      try {
        return await fetchMetric('totalRevenue');
      } catch (e: any) {
        const msg = String(e?.message || e || '');
        if (isAuthErrorText(msg)) throw e;
        // Some properties don't allow totalRevenue; try purchaseRevenue.
        if (msg.toLowerCase().includes('totalrevenue') || msg.toLowerCase().includes('metric') || msg.toLowerCase().includes('invalid')) {
          return fetchMetric('purchaseRevenue');
        }
        throw e;
      }
    };
    const isEmptyResult = (res: any) =>
      !Array.isArray(res?.rows) || res.rows.length === 0 ||
      ((Number(res?.totals?.sessions || 0) + Number(res?.totals?.users || 0) + Number(res?.totals?.conversions || 0) + Number(res?.totals?.revenue || 0)) <= 0);
    const hasTrafficRows = (res: any) =>
      Array.isArray(res?.rows) && res.rows.some((r: any) => Number(r?.sessions || 0) > 0 || Number(r?.users || 0) > 0);
    const hasConversionRows = (res: any) =>
      Array.isArray(res?.rows) && res.rows.some((row: any) => Number(row?.conversions || 0) > 0);
    const hasMissingConversionTrafficRows = (res: any) =>
      Array.isArray(res?.rows) && res.rows.some((r: any) =>
        (Number(r?.sessions || 0) > 0 || Number(r?.users || 0) > 0) && Number(r?.conversions || 0) === 0
      );
    const rowKey = (row: any) =>
      JSON.stringify([
        String(row?.landingPage || '').trim(),
        String(row?.source || '').trim(),
        String(row?.medium || '').trim(),
      ]);
    const assertUniqueBaseRows = (base: any) => {
      const keys = new Set<string>();
      for (const row of base?.rows || []) {
        const key = rowKey(row);
        if (keys.has(key)) throw new Error('GA4_LANDING_PAGE_DUPLICATE_ROWS');
        keys.add(key);
      }
    };
    const supplementMissingConversionRows = (base: any, supplement: any) => {
      if (!hasTrafficRows(base) || !hasConversionRows(supplement)) return base;
      const supplementByKey = new Map<string, number>();
      for (const row of supplement.rows || []) {
        const key = rowKey(row);
        if (!key) continue;
        supplementByKey.set(key, (supplementByKey.get(key) || 0) + (Number(row?.conversions || 0) || 0));
      }
      let changed = false;
      const rows = (base.rows || []).map((row: any) => {
        if (Number(row?.conversions || 0) !== 0) return row;
        const match = supplementByKey.get(rowKey(row));
        if (!match || match <= 0) return row;
        changed = true;
        return { ...row, conversions: match };
      });
      if (!changed) return base;
      return {
        ...base,
        rows,
        totals: {
          ...base.totals,
          conversions: rows.reduce((sum: number, row: any) => sum + (Number(row?.conversions || 0) || 0), 0),
        },
      };
    };

    const supplementFromConversionFallback = async (accessToken: string, base: any) => {
      if (!hasMissingConversionTrafficRows(base)) return base;
      // Complete, independently verified daily credits can prove no supplement is needed.
      // Keep the native full-period rows instead of shortening them for a redundant event query.
      const expected = Object.entries(expectedDailyConversions || {});
      const dayCount = (Date.parse(endDate) - Date.parse(dateRange)) / 86400000 + 1;
      if (expected.length === dayCount && expected.every(([date, value]) =>
        /^\d{4}-\d{2}-\d{2}$/.test(date) && Number.isFinite(Date.parse(date)) && new Date(date).toISOString().slice(0, 10) === date &&
        date >= dateRange && date <= endDate && typeof value === 'number' && Number.isFinite(value) && value >= 0
      ) && conversionCreditsMatch(base.totals.conversions, expected.reduce((sum, [, value]) => sum + value, 0), Math.max(1, expected.length + base.rows.length))) return base;
      let conversionRes;
      try { conversionRes = await fetchRows(accessToken, pageLocationCampaignFilter, true, 10000, 'conversions', true); }
      catch (error: any) {
        if (!pageLocationCampaignFilter || error?.code !== 'GA4_DATA_QUALITY_UNAVAILABLE' || JSON.stringify(error.reasons) !== '["sampling"]') throw error;
        // Only an independently verified zero can make this supplemental detail unnecessary.
        // The shared quality gate still rejects sampling and every other restriction.
        const total = await run(accessToken, 'totalRevenue', pageLocationCampaignFilter, [], 1, 'conversions', 0, true);
        const rows = total?.rows === undefined ? [] : total.rows;
        const conversionHeader = total?.metricHeaders?.length === 1 && total.metricHeaders[0]?.name === 'conversions';
        const zeroTotal = Array.isArray(rows) && rows.length <= 1 && Number(total?.rowCount ?? rows.length) === rows.length
          && (rows.length === 0 ? (conversionHeader || (total?.kind === 'analyticsData#runReport' && total.metricHeaders === undefined))
            : (conversionHeader && rows[0]?.metricValues?.length === 1
            && /^0(?:\.0+)?$/.test(String(rows[0].metricValues[0]?.value))));
        if (zeroTotal) return base;
        throw error;
      }
      if (!conversionRes || isEmptyResult(conversionRes)) return base;
      return supplementMissingConversionRows(base, conversionRes);
    };

    const fetchWindow = async (accessToken: string) => {
      let base = await fetchRows(accessToken, campaignDimensionFilter, false, limit, 'sessions', true);
      if (base.rows.length === 0 && pageLocationCampaignFilter) {
        // Keep GA4's landing-page dimension; use the exact saved UTM scope when session campaign attribution is absent.
        base = await fetchRows(accessToken, pageLocationCampaignFilter, false, limit, 'sessions', true);
      }
      assertUniqueBaseRows(base);
      return supplementFromConversionFallback(accessToken, base);
    };

    const tryFetch = async (accessToken: string) => {
      reportStartDate = dateRange;
      try { return await fetchWindow(accessToken); }
      catch (error: any) {
        const dates = error?.dataTruncationReasons;
        const validDate = (value: unknown): value is string => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)
          && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;
        if (error?.code !== 'GA4_DATA_QUALITY_UNAVAILABLE' || !Array.isArray(error.reasons) || !error.reasons.includes('truncated')
          || error.reasons.some((reason: string) => reason !== 'truncated' && reason !== 'sampling')
          || !validDate(dateRange) || !validDate(endDate) || !Array.isArray(dates) || !dates.length
          || dates.some(d => d?.dataTruncationType !== 'DATA_TRUNCATION_TYPE_PROPERTY' || !validDate(d.dataTruncationDate)
            || d.dataTruncationDate <= dateRange || d.dataTruncationDate > endDate)) throw error;
        // Re-query the complete available window; never accept the truncated response itself.
        reportStartDate = dates.map(d => d.dataTruncationDate).sort().at(-1)!;
        return await fetchWindow(accessToken);
      }
    };
    const historyMeta = () => reportStartDate === dateRange ? {} : {
      historyLimited: true, requestedStartDate: dateRange, startDate: reportStartDate, endDate,
    };

    try {
      const res = await tryFetch(String(connection.accessToken));
      return { propertyId: normalizedPropertyId, ...res, meta: { usersAreNonAdditive: true, sessionScopedAttributionAvailable: !isEmptyResult(res), ...historyMeta() } };
    } catch (e: any) {
      const msg = String(e?.message || '');
      if (isAuthErrorText(msg) && validationReadOnly) {
        const tokenExpiredError = new Error('TOKEN_EXPIRED');
        (tokenExpiredError as any).isTokenExpired = true;
        throw tokenExpiredError;
      }
      if (isAuthErrorText(msg) && connection.refreshToken) {
        const refresh = await this.refreshAccessToken(
          String(connection.refreshToken),
          connection.clientId || undefined,
          connection.clientSecret || undefined
        );
        await storage.updateGA4ConnectionTokens(connection.id, {
          accessToken: refresh.access_token,
          refreshToken: String(connection.refreshToken),
          expiresAt: new Date(Date.now() + (refresh.expires_in * 1000)),
        });
        const res = await tryFetch(refresh.access_token);
        return { propertyId: normalizedPropertyId, ...res, meta: { usersAreNonAdditive: true, sessionScopedAttributionAvailable: !isEmptyResult(res), ...historyMeta() } };
      }
      throw e;
    }
  }

  async getConversionEventsReport(
    campaignId: string,
    storage: any,
    dateRange = '30daysAgo',
    propertyId?: string,
    limit: number = 50,
    campaignFilter?: CampaignFilter,
    endDate = 'yesterday',
    validationReadOnly = false,
    expectedDailyConversions?: Record<string, number>,
  ): Promise<{
    version: string;
    propertyId: string;
    revenueMetric: 'totalRevenue' | 'purchaseRevenue';
    rows: Array<{ eventName: string; conversions: number; eventCount: number | null; users: number | null; revenue: number }>;
    totals: { conversions: number; eventCount: number | null; users: number | null; revenue: number };
    validation: Record<string, any>;
  }> {
    const requestedPropertyId = this.normalizeGA4PropertyId(propertyId || '');
    if (!requestedPropertyId) throw new Error('GA4_PROPERTY_SCOPE_REQUIRED');
    const connection = await storage.getGA4Connection(campaignId, propertyId);
    if (!connection) throw new Error('NO_GA4_CONNECTION');
    if (this.normalizeGA4PropertyId(connection.propertyId) !== requestedPropertyId) throw new Error('NO_GA4_CONNECTION');
    if (!connection.accessToken) {
      const tokenExpiredError = new Error('TOKEN_EXPIRED');
      (tokenExpiredError as any).isTokenExpired = true;
      throw tokenExpiredError;
    }
    if (this.normalizeCampaignFilter(campaignFilter).length === 0) {
      throw new Error('GA4_CAMPAIGN_SCOPE_REQUIRED');
    }

    const normalizedPropertyId = this.normalizeGA4PropertyId(connection.propertyId);
    const campaignDimensionFilter = this.buildCampaignDimensionFilter(campaignFilter, 'sessionCampaignName');

    const run = async (
      accessToken: string,
      revenueMetric: 'totalRevenue' | 'purchaseRevenue',
      scopeFilter: any = campaignDimensionFilter,
      reportLimit: number = limit,
      offset = 0,
      conversionMetric: 'conversions' | 'keyEvents' = 'conversions',
      includeEventCount = true,
    ) => {
      const resp = await this.requestReport(`https://analyticsdata.googleapis.com/v1beta/properties/${normalizedPropertyId}:runReport`, {
        method: 'POST',
        signal: this.requestAbortSignal(),
        headers: { 'Authorization': `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          dateRanges: [{ startDate: dateRange, endDate }],
          dimensions: [{ name: 'eventName' }],
          ...(scopeFilter ? scopeFilter : {}),
          metrics: [
            { name: conversionMetric },
            ...(includeEventCount ? [{ name: 'eventCount' }] : []),
            { name: 'totalUsers' },
            { name: revenueMetric },
          ],
          orderBys: [
            { metric: { metricName: conversionMetric }, desc: true },
            { dimension: { dimensionName: 'eventName' } },
          ],
          limit: Math.min(Math.max(reportLimit, 1), 10000),
          offset,
        }),
      });
      if (!resp.ok) {
        const txt = await resp.text();
        throw new Error(txt);
      }
      const json = await resp.json();
      return json;
    };

    const parseRows = (json: any, revenueMetric: 'totalRevenue' | 'purchaseRevenue', includeEventCount = true) => {
      const rows: any[] = Array.isArray(json?.rows) ? json.rows : [];
      const out: Array<{ eventName: string; conversions: number; eventCount: number | null; users: number; revenue: number }> = [];
      let totalConversions = 0;
      let totalEventCount = 0;
      let totalUsers = 0;
      let totalRevenue = 0;

      const metricValue = (raw: unknown, metric: string, integer = false, allowNegative = false) => {
        const text = String(raw ?? '').trim();
        const value = Number(text);
        if (!text || !Number.isFinite(value) || (!allowNegative && value < 0) || (integer && !Number.isInteger(value))) {
          throw new Error(`GA4_CONVERSION_EVENT_PROVIDER_VALUE_UNSAFE: ${metric}`);
        }
        return value;
      };

      for (const r of rows) {
        const eventName = String(r?.dimensionValues?.[0]?.value ?? '').trim();
        if (!eventName) throw new Error('GA4_CONVERSION_EVENT_PROVIDER_VALUE_UNSAFE: eventName');
        const conversions = metricValue(r?.metricValues?.[0]?.value, 'conversions');
        const eventCount = includeEventCount ? metricValue(r?.metricValues?.[1]?.value, 'eventCount', true) : null;
        const users = metricValue(r?.metricValues?.[includeEventCount ? 2 : 1]?.value, 'users', true);
        const revenue = metricValue(r?.metricValues?.[includeEventCount ? 3 : 2]?.value, revenueMetric, false, true);
        totalConversions += conversions;
        totalEventCount += eventCount || 0;
        totalUsers += users;
        totalRevenue += revenue;
        out.push({ eventName, conversions, eventCount, users, revenue: Number(revenue.toFixed(2)) });
      }
      out.sort((a, b) => b.conversions - a.conversions || (a.eventName < b.eventName ? -1 : a.eventName > b.eventName ? 1 : 0));
      return {
        revenueMetric,
        rows: out,
        totals: { conversions: totalConversions, eventCount: includeEventCount ? totalEventCount : null, users: totalUsers, revenue: Number(totalRevenue.toFixed(2)) },
      };
    };

    const isAuthErrorText = (txt: string) => {
      const t = String(txt || '').toLowerCase();
      return t.includes('"code": 401') || t.includes('unauthenticated') || t.includes('invalid authentication credentials') || t.includes('invalid_grant');
    };
    const isInvalidArgumentText = (txt: string) =>
      /"status"\s*:\s*"invalid_argument"/i.test(String(txt || ''));

    const incompletePaginationError = (message: string) =>
      new Error(`GA4_CONVERSION_EVENT_PAGINATION_INCOMPLETE: ${message}`);
    const fetchRows = async (
      accessToken: string,
      scopeFilter: any,
      reportLimit: number = limit,
      conversionMetric: 'conversions' | 'keyEvents' = 'conversions',
      includeEventCount = true,
    ) => {
      const fetchMetric = async (revenueMetric: 'totalRevenue' | 'purchaseRevenue') => {
        const firstPage = await run(accessToken, revenueMetric, scopeFilter, reportLimit, 0, conversionMetric, includeEventCount);
        const hasRowCount = firstPage?.rowCount !== undefined && firstPage?.rowCount !== null;
        const rows = Array.isArray(firstPage?.rows) ? [...firstPage.rows] : [];
        const dimensionHeaderNames = Array.isArray(firstPage?.dimensionHeaders)
          ? firstPage.dimensionHeaders.map((header: any) => String(header?.name || ''))
          : [];
        const metricHeaderNames = Array.isArray(firstPage?.metricHeaders)
          ? firstPage.metricHeaders.map((header: any) => String(header?.name || ''))
          : [];
        const canonicalEmptyResponse = rows.length === 0
          && JSON.stringify(dimensionHeaderNames) === JSON.stringify(['eventName'])
          && JSON.stringify(metricHeaderNames) === JSON.stringify([
            conversionMetric, ...(includeEventCount ? ['eventCount'] : []), 'totalUsers', revenueMetric,
          ]);
        const expectedRows = hasRowCount ? Number(firstPage.rowCount) : canonicalEmptyResponse ? 0 : Number.NaN;
        if (!Number.isInteger(expectedRows) || expectedRows < 0) {
          throw incompletePaginationError('provider rowCount is unavailable');
        }
        if (expectedRows > 100000) throw incompletePaginationError(`rowCount ${expectedRows} exceeds safe maximum 100000`);
        if (rows.length > expectedRows) throw incompletePaginationError('provider returned more rows than rowCount');
        while (rows.length < expectedRows) {
          const page = await run(accessToken, revenueMetric, scopeFilter, reportLimit, rows.length, conversionMetric, includeEventCount);
          if (Number(page?.rowCount) !== expectedRows) throw incompletePaginationError('rowCount changed during pagination');
          const pageRows = Array.isArray(page?.rows) ? page.rows : [];
          if (pageRows.length === 0) throw incompletePaginationError(`provider returned an empty page at offset ${rows.length}`);
          rows.push(...pageRows);
          if (rows.length > expectedRows) throw incompletePaginationError('provider returned more rows than rowCount');
        }
        return parseRows({ ...firstPage, rows }, revenueMetric, includeEventCount);
      };
      try {
        return await fetchMetric('totalRevenue');
      } catch (e: any) {
        const msg = String(e?.message || e || '');
        if (isAuthErrorText(msg)) throw e;
        if (msg.toLowerCase().includes('totalrevenue')) {
          return fetchMetric('purchaseRevenue');
        }
        throw e;
      }
    };
    const fetchDailyRows = async (accessToken: string, scopeFilter: any) => {
      const fetchMetric = async (revenueMetric: 'totalRevenue' | 'purchaseRevenue') => {
        const runPage = async (offset: number) => {
          const response = await this.requestReport(`https://analyticsdata.googleapis.com/v1beta/properties/${normalizedPropertyId}:runReport`, {
            method: 'POST',
            signal: this.requestAbortSignal(),
            headers: { 'Authorization': `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({
              dateRanges: [{ startDate: dateRange, endDate }],
              dimensions: [{ name: 'date' }, { name: 'eventName' }],
              ...(scopeFilter || {}),
              metrics: [{ name: 'conversions' }, { name: revenueMetric }],
              orderBys: [
                { dimension: { dimensionName: 'date' } },
                { metric: { metricName: 'conversions' }, desc: true },
                { dimension: { dimensionName: 'eventName' } },
              ],
              limit: 10000,
              offset,
            }),
          });
          if (!response.ok) throw new Error(await response.text());
          return response.json();
        };
        const firstPage = await runPage(0);
        const rows = Array.isArray(firstPage?.rows) ? [...firstPage.rows] : [];
        const canonicalEmptyResponse = rows.length === 0
          && JSON.stringify((firstPage?.dimensionHeaders || []).map((header: any) => String(header?.name || '')))
            === JSON.stringify(['date', 'eventName'])
          && JSON.stringify((firstPage?.metricHeaders || []).map((header: any) => String(header?.name || '')))
            === JSON.stringify(['conversions', revenueMetric]);
        const expectedRows = firstPage?.rowCount != null
          ? Number(firstPage.rowCount)
          : canonicalEmptyResponse ? 0 : Number.NaN;
        if (!Number.isInteger(expectedRows) || expectedRows < 0 || expectedRows > 100000) {
          throw incompletePaginationError('daily provider rowCount is unavailable or unsafe');
        }
        while (rows.length < expectedRows) {
          const page = await runPage(rows.length);
          if (Number(page?.rowCount) !== expectedRows) throw incompletePaginationError('daily rowCount changed during pagination');
          const pageRows = Array.isArray(page?.rows) ? page.rows : [];
          if (pageRows.length === 0) throw incompletePaginationError(`daily provider returned an empty page at offset ${rows.length}`);
          rows.push(...pageRows);
          if (rows.length > expectedRows) throw incompletePaginationError('daily provider returned more rows than rowCount');
        }
        const strictMetric = (raw: unknown, metric: string, integer = false, allowNegative = false) => {
          const text = String(raw ?? '').trim();
          const value = Number(text);
          if (!text || !Number.isFinite(value) || (!allowNegative && value < 0) || (integer && !Number.isInteger(value))) {
            throw new Error(`GA4_CONVERSION_EVENT_PROVIDER_VALUE_UNSAFE: ${metric}`);
          }
          return value;
        };
        const parsed = rows.map((row: any) => {
          const rawDate = String(row?.dimensionValues?.[0]?.value || '').trim();
          const date = /^\d{8}$/.test(rawDate)
            ? `${rawDate.slice(0, 4)}-${rawDate.slice(4, 6)}-${rawDate.slice(6, 8)}`
            : rawDate;
          const eventName = String(row?.dimensionValues?.[1]?.value || '').trim();
          if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !eventName) {
            throw new Error('GA4_CONVERSION_EVENT_PROVIDER_VALUE_UNSAFE: daily dimensions');
          }
          return {
            date,
            eventName,
            conversions: strictMetric(row?.metricValues?.[0]?.value, 'conversions'),
            revenue: strictMetric(row?.metricValues?.[1]?.value, revenueMetric, false, true),
          };
        });
        if (new Set(parsed.map((row) => `${row.date}\u0000${row.eventName}`)).size !== parsed.length) {
          throw new Error('GA4_CONVERSION_EVENT_DUPLICATE_ROWS');
        }
        return { revenueMetric, rows: parsed };
      };
      try {
        return await fetchMetric('totalRevenue');
      } catch (error: any) {
        const message = String(error?.message || error || '');
        if (isAuthErrorText(message)) throw error;
        if (message.toLowerCase().includes('totalrevenue')) return fetchMetric('purchaseRevenue');
        throw error;
      }
    };
    const schedulerAlignedRows = async (accessToken: string) => {
      const expectedEntries = Object.entries(expectedDailyConversions || {}).map(([date, conversions]) => ({
        date,
        conversions: Number(conversions),
      }));
      if (expectedEntries.some(({ date, conversions }) =>
        !/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(conversions) || conversions < 0
      )) throw new Error('GA4_CONVERSION_EVENT_EXPECTED_DAILY_VALUES_UNSAFE');
      const emptyDaily = { revenueMetric: 'totalRevenue' as const, rows: [] as any[] };
      const sessionDaily = await fetchDailyRows(accessToken, campaignDimensionFilter).catch((error: any) => {
        if (isInvalidArgumentText(error?.message || error)) return emptyDaily;
        throw error;
      });
      const pageLocationFilter = this.buildUtmCampaignPageLocationFilter(campaignFilter);
      const pageLocationDaily = pageLocationFilter
        ? await fetchDailyRows(accessToken, pageLocationFilter).catch((error: any) => {
            if (isInvalidArgumentText(error?.message || error)) return emptyDaily;
            throw error;
          })
        : emptyDaily;
      const campaignFallbackFilter = this.buildCampaignDimensionFilter(campaignFilter, 'campaignName');
      const campaignDaily = await fetchDailyRows(accessToken, campaignFallbackFilter);
      const byDate = (rows: any[]) => {
        const grouped = new Map<string, any[]>();
        for (const row of rows) grouped.set(row.date, [...(grouped.get(row.date) || []), row]);
        return grouped;
      };
      const sessionByDate = byDate(sessionDaily.rows);
      const pageLocationByDate = byDate(pageLocationDaily.rows);
      const campaignByDate = byDate(campaignDaily.rows);
      const selectedRows: any[] = [];
      const selectedRevenueMetrics = new Set<string>();
      const selectedDates = { session: [] as string[], pageLocation: [] as string[], campaign: [] as string[] };
      for (const expected of expectedEntries) {
        if (expected.conversions === 0) continue;
        const sessionRows = sessionByDate.get(expected.date) || [];
        const pageLocationRows = pageLocationByDate.get(expected.date) || [];
        const campaignRows = campaignByDate.get(expected.date) || [];
        const sessionTotal = sessionRows.reduce((sum, row) => sum + row.conversions, 0);
        const pageLocationTotal = pageLocationRows.reduce((sum, row) => sum + row.conversions, 0);
        const campaignTotal = campaignRows.reduce((sum, row) => sum + row.conversions, 0);
        if (conversionCreditsMatch(sessionTotal, expected.conversions, Math.max(1, sessionRows.length))) {
          selectedRows.push(...sessionRows);
          selectedRevenueMetrics.add(sessionDaily.revenueMetric);
          selectedDates.session.push(expected.date);
        } else if (conversionCreditsMatch(pageLocationTotal, expected.conversions, Math.max(1, pageLocationRows.length))) {
          selectedRows.push(...pageLocationRows);
          selectedRevenueMetrics.add(pageLocationDaily.revenueMetric);
          selectedDates.pageLocation.push(expected.date);
        } else if (conversionCreditsMatch(campaignTotal, expected.conversions, Math.max(1, campaignRows.length))) {
          selectedRows.push(...campaignRows);
          selectedRevenueMetrics.add(campaignDaily.revenueMetric);
          selectedDates.campaign.push(expected.date);
        } else {
          throw new Error('GA4_CONVERSION_EVENT_DAILY_RECONCILIATION_FAILED');
        }
      }
      if (selectedRevenueMetrics.size > 1) throw new Error('GA4_CONVERSION_EVENT_REVENUE_METRIC_MISMATCH');
      const selectedScopeExpressions = [
        { dates: selectedDates.session, scope: campaignDimensionFilter?.dimensionFilter },
        { dates: selectedDates.pageLocation, scope: pageLocationFilter?.dimensionFilter },
        { dates: selectedDates.campaign, scope: campaignFallbackFilter?.dimensionFilter },
      ].filter(({ dates, scope }) => dates.length > 0 && scope).map(({ dates, scope }) => ({
        andGroup: {
          expressions: [
            scope,
            { filter: { fieldName: 'date', inListFilter: { values: dates.map((date) => date.replace(/-/g, '')), caseSensitive: false } } },
          ],
        },
      }));
      if (selectedScopeExpressions.length > 0) {
        const selectedScopeFilter = {
          dimensionFilter: selectedScopeExpressions.length === 1
            ? selectedScopeExpressions[0]
            : { orGroup: { expressions: selectedScopeExpressions } },
        };
        try {
          const exactResult = conversionRowsOnly(await fetchRows(accessToken, selectedScopeFilter));
          assertUniqueEventRows(exactResult);
          const expectedTotal = expectedEntries.reduce((sum, row) => sum + row.conversions, 0);
          if (conversionCreditsMatch(Number(exactResult?.totals?.conversions || 0), expectedTotal, Math.max(1, expectedEntries.length + (exactResult?.rows?.length || 0)))) {
            reconciliationSource = 'scheduler_daily_scope_conversions_with_event_count';
            reconciliationFilter = selectedScopeFilter;
            return exactResult;
          }
        } catch (error: any) {
          if (!isInvalidArgumentText(error?.message || error)) throw error;
        }
      }
      reconciliationFilter = null;
      const byEvent = new Map<string, { eventName: string; conversions: number; eventCount: null; users: null; revenue: number }>();
      for (const row of selectedRows) {
        const current = byEvent.get(row.eventName) || {
          eventName: row.eventName, conversions: 0, eventCount: null, users: null, revenue: 0,
        };
        current.conversions += row.conversions;
        current.revenue += row.revenue;
        byEvent.set(row.eventName, current);
      }
      const rows = Array.from(byEvent.values())
        .map((row) => ({ ...row, revenue: Number(row.revenue.toFixed(2)) }))
        .sort((a, b) => b.conversions - a.conversions || a.eventName.localeCompare(b.eventName));
      if (rows.length > limit) throw new Error('GA4_CONVERSION_EVENT_LIMIT_EXCEEDED');
      return {
        revenueMetric: (selectedRevenueMetrics.values().next().value || campaignDaily.revenueMetric) as 'totalRevenue' | 'purchaseRevenue',
        rows,
        totals: {
          conversions: rows.reduce((sum, row) => sum + row.conversions, 0),
          eventCount: null,
          users: null,
          revenue: Number(rows.reduce((sum, row) => sum + row.revenue, 0).toFixed(2)),
        },
      };
    };
    const hasConversionRows = (res: any) =>
      Array.isArray(res?.rows) && res.rows.some((row: any) => Number(row?.conversions || 0) > 0);
    const conversionRowsOnly = (res: any) => {
      const rows = (Array.isArray(res?.rows) ? res.rows : [])
        .filter((row: any) => Number(row?.conversions || 0) > 0)
        .slice(0, limit);
      return {
        ...res,
        rows,
        totals: {
          conversions: rows.reduce((sum: number, row: any) => sum + (Number(row?.conversions) || 0), 0),
          eventCount: res?.totals?.eventCount != null && rows.every((row: any) => row?.eventCount != null)
            ? rows.reduce((sum: number, row: any) => sum + (Number(row?.eventCount) || 0), 0)
            : null,
          users: rows.reduce((sum: number, row: any) => sum + (Number(row?.users) || 0), 0),
          revenue: Number(rows.reduce((sum: number, row: any) => sum + (Number(row?.revenue) || 0), 0).toFixed(2)),
        },
      };
    };
    const assertUniqueEventRows = (res: any) => {
      const names = new Set<string>();
      for (const row of res?.rows || []) {
        const name = String(row?.eventName || '').trim();
        if (names.has(name)) throw new Error('GA4_CONVERSION_EVENT_DUPLICATE_ROWS');
        names.add(name);
      }
    };
    let reconciliationSource = 'none';
    let reconciliationFilter: any = campaignDimensionFilter;
    const selectConversionRows = (res: any, source: string, scopeFilter: any) => {
      reconciliationSource = source;
      reconciliationFilter = scopeFilter;
      return conversionRowsOnly(res);
    };
    const withReconciliationSource = (res: any) => {
      const expectedConversions = expectedDailyConversions
        ? Object.values(expectedDailyConversions).reduce((sum, value) => sum + Number(value || 0), 0)
        : null;
      const returnedTotals = {
        conversions: Number(res?.totals?.conversions || 0),
        eventCount: res?.totals?.eventCount == null ? null : Number(res.totals.eventCount),
        users: res?.totals?.users == null ? null : Number(res.totals.users),
      };
      const detailsComplete = returnedTotals.eventCount != null && returnedTotals.users != null;
      const reconciled = expectedConversions == null || conversionCreditsMatch(returnedTotals.conversions, expectedConversions, Math.max(1, Object.keys(expectedDailyConversions || {}).length + (res?.rows?.length || 0)));
      const validation = {
        status: reconciled && detailsComplete ? 'passed' : 'incomplete',
        provider: 'Google Analytics Data API',
        propertyId: normalizedPropertyId,
        startDate: dateRange,
        endDate,
        campaignScope: this.normalizeCampaignFilter(campaignFilter),
        reconciliationSource,
        expectedConversions,
        returnedTotals,
        request: {
          dateRanges: [{ startDate: dateRange, endDate }],
          dimensions: [{ name: 'eventName' }],
          metrics: ['conversions', ...(detailsComplete ? ['eventCount'] : []), 'totalUsers', res?.revenueMetric || 'totalRevenue'].map((name) => ({ name })),
          dimensionFilter: reconciliationFilter?.dimensionFilter || null,
        },
      };
      const output = { version: GA4_CONVERSION_EVENTS_SNAPSHOT_VERSION, propertyId: normalizedPropertyId, ...res, validation };
      Object.defineProperty(output, '_reconciliationSource', { value: reconciliationSource, enumerable: false });
      return output;
    };

    const tryFetch = async (accessToken: string) => {
      let res: any = null;
      try {
        res = await fetchRows(accessToken, campaignDimensionFilter);
        assertUniqueEventRows(res);
        if (hasConversionRows(res)) return selectConversionRows(res, 'session_conversions_with_event_count', campaignDimensionFilter);
      } catch (error: any) {
        if (!isInvalidArgumentText(error?.message || error)) throw error;
        try {
          res = await fetchRows(accessToken, campaignDimensionFilter, limit, 'conversions', false);
          assertUniqueEventRows(res);
          if (hasConversionRows(res)) return selectConversionRows(res, 'session_conversions', campaignDimensionFilter);
        } catch (conversionError: any) {
          if (!isInvalidArgumentText(conversionError?.message || conversionError)) throw conversionError;
          try {
            res = await fetchRows(accessToken, campaignDimensionFilter, limit, 'keyEvents');
            assertUniqueEventRows(res);
            if (hasConversionRows(res)) return selectConversionRows(res, 'session_key_events_with_event_count', campaignDimensionFilter);
          } catch (keyEventError: any) {
            if (!isInvalidArgumentText(keyEventError?.message || keyEventError)) throw keyEventError;
            res = await fetchRows(accessToken, campaignDimensionFilter, limit, 'keyEvents', false);
            assertUniqueEventRows(res);
            if (hasConversionRows(res)) return selectConversionRows(res, 'session_key_events', campaignDimensionFilter);
          }
        }
      }
      // Match the daily scheduler's conversion fallback. First-user attribution
      // is intentionally excluded because it can assign conversions outside the
      // session/UTM campaign scope used by the Overview totals.
      for (const dimension of ['campaignName']) {
        const fallbackFilter = this.buildCampaignDimensionFilter(campaignFilter, dimension);
        let fallback: any;
        let fallbackMetric = 'conversions';
        try {
          fallback = await fetchRows(accessToken, fallbackFilter);
        } catch (error: any) {
          if (!isInvalidArgumentText(error?.message || error)) throw error;
          try {
            fallback = await fetchRows(accessToken, fallbackFilter, limit, 'conversions', false);
          } catch (conversionError: any) {
            if (!isInvalidArgumentText(conversionError?.message || conversionError)) throw conversionError;
            fallbackMetric = 'key_events';
            try {
              fallback = await fetchRows(accessToken, fallbackFilter, limit, 'keyEvents');
            } catch (keyEventError: any) {
              if (!isInvalidArgumentText(keyEventError?.message || keyEventError)) throw keyEventError;
              fallback = await fetchRows(accessToken, fallbackFilter, limit, 'keyEvents', false);
            }
          }
        }
        assertUniqueEventRows(fallback);
        if (hasConversionRows(fallback)) {
          const eventCount = fallback?.totals?.eventCount == null ? 'without_event_count' : 'with_event_count';
          return selectConversionRows(fallback, `campaign_${fallbackMetric}_${eventCount}`, fallbackFilter);
        }
      }
      return selectConversionRows(res || { revenueMetric: 'totalRevenue', rows: [], totals: {} }, 'none', campaignDimensionFilter);
    };
    const resolveRows = async (accessToken: string) => {
      const result = await tryFetch(accessToken);
      if (expectedDailyConversions) {
        const expectedTotal = Object.values(expectedDailyConversions)
          .reduce((sum, value) => sum + Number(value || 0), 0);
        if (!conversionCreditsMatch(Number(result?.totals?.conversions || 0), expectedTotal, Math.max(1, Object.keys(expectedDailyConversions).length + (result?.rows?.length || 0)))) {
          const pageLocationFilter = this.buildUtmCampaignPageLocationFilter(campaignFilter);
          if (pageLocationFilter) {
            try {
              const pageLocationResult = await fetchRows(accessToken, pageLocationFilter);
              assertUniqueEventRows(pageLocationResult);
              const exactRows = conversionRowsOnly(pageLocationResult);
              if (conversionCreditsMatch(Number(exactRows?.totals?.conversions || 0), expectedTotal, Math.max(1, Object.keys(expectedDailyConversions).length + (exactRows?.rows?.length || 0)))) {
                reconciliationSource = 'scheduler_page_location_conversions_with_event_count';
                reconciliationFilter = pageLocationFilter;
                return exactRows;
              }
            } catch (error: any) {
              if (!isInvalidArgumentText(error?.message || error)) throw error;
            }
          }
          reconciliationSource = 'scheduler_daily_aligned';
          return schedulerAlignedRows(accessToken);
        }
      }
      return result;
    };

    try {
      const res = await resolveRows(String(connection.accessToken));
      return withReconciliationSource(res);
    } catch (e: any) {
      const msg = String(e?.message || '');
      if (isAuthErrorText(msg) && validationReadOnly) {
        const tokenExpiredError = new Error('TOKEN_EXPIRED');
        (tokenExpiredError as any).isTokenExpired = true;
        throw tokenExpiredError;
      }
      if (isAuthErrorText(msg) && connection.refreshToken) {
        const refresh = await this.refreshAccessToken(
          String(connection.refreshToken),
          connection.clientId || undefined,
          connection.clientSecret || undefined
        );
        await storage.updateGA4ConnectionTokens(connection.id, {
          accessToken: refresh.access_token,
          refreshToken: String(connection.refreshToken),
          expiresAt: new Date(Date.now() + (refresh.expires_in * 1000)),
        });
        const res = await resolveRows(refresh.access_token);
        return withReconciliationSource(res);
      }
      throw e;
    }
  }

  async getLandingPagesWoWReport(
    campaignId: string,
    storage: any,
    propertyId?: string,
    limit: number = 50,
    campaignFilter?: CampaignFilter
  ): Promise<{
    propertyId: string;
    revenueMetric: 'totalRevenue' | 'purchaseRevenue';
    rows: Array<{
      landingPage: string;
      source: string;
      medium: string;
      last7: { sessions: number; users: number; conversions: number; revenue: number };
      prev7: { sessions: number; users: number; conversions: number; revenue: number };
    }>;
    totals: {
      last7: { sessions: number; users: number; conversions: number; revenue: number };
      prev7: { sessions: number; users: number; conversions: number; revenue: number };
    };
    meta: { usersAreNonAdditive: boolean };
  }> {
    const connection = await storage.getGA4Connection(campaignId, propertyId);
    if (!connection) throw new Error('NO_GA4_CONNECTION');
    if (!connection.accessToken) {
      const tokenExpiredError = new Error('TOKEN_EXPIRED');
      (tokenExpiredError as any).isTokenExpired = true;
      throw tokenExpiredError;
    }

    const normalizedPropertyId = this.normalizeGA4PropertyId(connection.propertyId);
    const campaignDimensionFilter = this.buildCampaignDimensionFilter(campaignFilter, 'sessionCampaignName');
    const dims = [{ name: 'landingPagePlusQueryString' }, { name: 'sessionSource' }, { name: 'sessionMedium' }];

    const run = async (accessToken: string, revenueMetric: 'totalRevenue' | 'purchaseRevenue') => {
      const resp = await this.requestReport(`https://analyticsdata.googleapis.com/v1beta/properties/${normalizedPropertyId}:runReport`, {
        method: 'POST',
        headers: { 'Authorization': `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          dateRanges: [
            { name: 'last7', startDate: '7daysAgo', endDate: 'today' },
            { name: 'prev7', startDate: '14daysAgo', endDate: '8daysAgo' },
          ],
          dimensions: dims,
          ...(campaignDimensionFilter ? campaignDimensionFilter : {}),
          metrics: [{ name: 'sessions' }, { name: 'totalUsers' }, { name: 'conversions' }, { name: revenueMetric }],
          orderBys: [{ metric: { metricName: 'sessions' }, desc: true }],
          limit: Math.min(Math.max(limit, 1), 10000),
        }),
      });
      if (!resp.ok) {
        const txt = await resp.text();
        throw new Error(txt);
      }
      return await resp.json().catch(() => ({} as any));
    };

    const parse = (json: any, revenueMetric: 'totalRevenue' | 'purchaseRevenue') => {
      const rows: any[] = Array.isArray(json?.rows) ? json.rows : [];
      const out: Array<{
        landingPage: string;
        source: string;
        medium: string;
        last7: { sessions: number; users: number; conversions: number; revenue: number };
        prev7: { sessions: number; users: number; conversions: number; revenue: number };
      }> = [];

      let last7Sessions = 0;
      let last7Users = 0;
      let last7Conversions = 0;
      let last7Revenue = 0;
      let prev7Sessions = 0;
      let prev7Users = 0;
      let prev7Conversions = 0;
      let prev7Revenue = 0;

      for (const r of rows) {
        const landingPage = String(r?.dimensionValues?.[0]?.value || '').trim() || '(not set)';
        const source = String(r?.dimensionValues?.[1]?.value || '').trim() || '(not set)';
        const medium = String(r?.dimensionValues?.[2]?.value || '').trim() || '(not set)';
        const mv: any[] = Array.isArray(r?.metricValues) ? r.metricValues : [];
        // Metric values are ordered as metrics × dateRanges (so 4 metrics × 2 ranges = 8 values).
        const readRange = (rangeIdx: 0 | 1) => {
          const base = rangeIdx; // 0=last7, 1=prev7
          const sessions = parseInt(String(mv[0 * 2 + base]?.value || '0'), 10) || 0;
          const users = parseInt(String(mv[1 * 2 + base]?.value || '0'), 10) || 0;
          const conversions = Number.parseFloat(String(mv[2 * 2 + base]?.value || '0')) || 0;
          const revenue = Number.parseFloat(String(mv[3 * 2 + base]?.value || '0')) || 0;
          return { sessions, users, conversions, revenue: Number(revenue.toFixed(2)) };
        };

        const last7 = readRange(0);
        const prev7 = readRange(1);

        last7Sessions += last7.sessions;
        last7Users += last7.users;
        last7Conversions += last7.conversions;
        last7Revenue += last7.revenue;

        prev7Sessions += prev7.sessions;
        prev7Users += prev7.users;
        prev7Conversions += prev7.conversions;
        prev7Revenue += prev7.revenue;

        out.push({ landingPage, source, medium, last7, prev7 });
      }

      return {
        revenueMetric,
        rows: out,
        totals: {
          last7: {
            sessions: last7Sessions,
            users: last7Users,
            conversions: last7Conversions,
            revenue: Number(last7Revenue.toFixed(2)),
          },
          prev7: {
            sessions: prev7Sessions,
            users: prev7Users,
            conversions: prev7Conversions,
            revenue: Number(prev7Revenue.toFixed(2)),
          },
        },
        meta: { usersAreNonAdditive: true },
      };
    };

    const isAuthErrorText = (txt: string) => {
      const t = String(txt || '').toLowerCase();
      return t.includes('"code": 401') || t.includes('unauthenticated') || t.includes('invalid authentication credentials') || t.includes('invalid_grant');
    };

    const tryFetch = async (accessToken: string) => {
      try {
        const json = await run(accessToken, 'totalRevenue');
        return parse(json, 'totalRevenue');
      } catch (e: any) {
        const msg = String(e?.message || e || '');
        if (msg.toLowerCase().includes('totalrevenue') || msg.toLowerCase().includes('metric') || msg.toLowerCase().includes('invalid')) {
          const json2 = await run(accessToken, 'purchaseRevenue');
          return parse(json2, 'purchaseRevenue');
        }
        throw e;
      }
    };

    try {
      const res = await tryFetch(String(connection.accessToken));
      return { propertyId: normalizedPropertyId, ...res };
    } catch (e: any) {
      const msg = String(e?.message || '');
      if (isAuthErrorText(msg) && connection.refreshToken) {
        const refresh = await this.refreshAccessToken(
          String(connection.refreshToken),
          connection.clientId || undefined,
          connection.clientSecret || undefined
        );
        await storage.updateGA4ConnectionTokens(connection.id, {
          accessToken: refresh.access_token,
          refreshToken: String(connection.refreshToken),
          expiresAt: new Date(Date.now() + (refresh.expires_in * 1000)),
        });
        const res = await tryFetch(refresh.access_token);
        return { propertyId: normalizedPropertyId, ...res };
      }
      throw e;
    }
  }

  async getConversionEventsWoWReport(
    campaignId: string,
    storage: any,
    propertyId?: string,
    limit: number = 50,
    campaignFilter?: CampaignFilter
  ): Promise<{
    propertyId: string;
    revenueMetric: 'totalRevenue' | 'purchaseRevenue';
    rows: Array<{
      eventName: string;
      last7: { conversions: number; eventCount: number; users: number; revenue: number };
      prev7: { conversions: number; eventCount: number; users: number; revenue: number };
    }>;
    totals: {
      last7: { conversions: number; eventCount: number; users: number; revenue: number };
      prev7: { conversions: number; eventCount: number; users: number; revenue: number };
    };
  }> {
    const connection = await storage.getGA4Connection(campaignId, propertyId);
    if (!connection) throw new Error('NO_GA4_CONNECTION');
    if (!connection.accessToken) {
      const tokenExpiredError = new Error('TOKEN_EXPIRED');
      (tokenExpiredError as any).isTokenExpired = true;
      throw tokenExpiredError;
    }

    const normalizedPropertyId = this.normalizeGA4PropertyId(connection.propertyId);
    const campaignDimensionFilter = this.buildCampaignDimensionFilter(campaignFilter, 'sessionCampaignName');

    const run = async (accessToken: string, revenueMetric: 'totalRevenue' | 'purchaseRevenue') => {
      const resp = await this.requestReport(`https://analyticsdata.googleapis.com/v1beta/properties/${normalizedPropertyId}:runReport`, {
        method: 'POST',
        headers: { 'Authorization': `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          dateRanges: [
            { name: 'last7', startDate: '7daysAgo', endDate: 'today' },
            { name: 'prev7', startDate: '14daysAgo', endDate: '8daysAgo' },
          ],
          dimensions: [{ name: 'eventName' }],
          ...(campaignDimensionFilter ? campaignDimensionFilter : {}),
          metrics: [{ name: 'conversions' }, { name: 'eventCount' }, { name: 'totalUsers' }, { name: revenueMetric }],
          orderBys: [{ metric: { metricName: 'conversions' }, desc: true }],
          limit: Math.min(Math.max(limit, 1), 10000),
        }),
      });
      if (!resp.ok) {
        const txt = await resp.text();
        throw new Error(txt);
      }
      return await resp.json().catch(() => ({} as any));
    };

    const parse = (json: any, revenueMetric: 'totalRevenue' | 'purchaseRevenue') => {
      const rows: any[] = Array.isArray(json?.rows) ? json.rows : [];
      const out: Array<{
        eventName: string;
        last7: { conversions: number; eventCount: number; users: number; revenue: number };
        prev7: { conversions: number; eventCount: number; users: number; revenue: number };
      }> = [];

      let last7Conversions = 0;
      let last7EventCount = 0;
      let last7Users = 0;
      let last7Revenue = 0;
      let prev7Conversions = 0;
      let prev7EventCount = 0;
      let prev7Users = 0;
      let prev7Revenue = 0;

      for (const r of rows) {
        const eventName = String(r?.dimensionValues?.[0]?.value || '').trim() || '(not set)';
        const mv: any[] = Array.isArray(r?.metricValues) ? r.metricValues : [];
        const readRange = (rangeIdx: 0 | 1) => {
          const base = rangeIdx;
          const conversions = Number.parseFloat(String(mv[0 * 2 + base]?.value || '0')) || 0;
          const eventCount = parseInt(String(mv[1 * 2 + base]?.value || '0'), 10) || 0;
          const users = parseInt(String(mv[2 * 2 + base]?.value || '0'), 10) || 0;
          const revenue = Number.parseFloat(String(mv[3 * 2 + base]?.value || '0')) || 0;
          return { conversions, eventCount, users, revenue: Number(revenue.toFixed(2)) };
        };
        const last7 = readRange(0);
        const prev7 = readRange(1);

        last7Conversions += last7.conversions;
        last7EventCount += last7.eventCount;
        last7Users += last7.users;
        last7Revenue += last7.revenue;
        prev7Conversions += prev7.conversions;
        prev7EventCount += prev7.eventCount;
        prev7Users += prev7.users;
        prev7Revenue += prev7.revenue;

        out.push({ eventName, last7, prev7 });
      }

      return {
        revenueMetric,
        rows: out,
        totals: {
          last7: {
            conversions: last7Conversions,
            eventCount: last7EventCount,
            users: last7Users,
            revenue: Number(last7Revenue.toFixed(2)),
          },
          prev7: {
            conversions: prev7Conversions,
            eventCount: prev7EventCount,
            users: prev7Users,
            revenue: Number(prev7Revenue.toFixed(2)),
          },
        },
      };
    };

    const isAuthErrorText = (txt: string) => {
      const t = String(txt || '').toLowerCase();
      return t.includes('"code": 401') || t.includes('unauthenticated') || t.includes('invalid authentication credentials') || t.includes('invalid_grant');
    };

    const tryFetch = async (accessToken: string) => {
      try {
        const json = await run(accessToken, 'totalRevenue');
        return parse(json, 'totalRevenue');
      } catch (e: any) {
        const msg = String(e?.message || e || '');
        if (msg.toLowerCase().includes('totalrevenue') || msg.toLowerCase().includes('metric') || msg.toLowerCase().includes('invalid')) {
          const json2 = await run(accessToken, 'purchaseRevenue');
          return parse(json2, 'purchaseRevenue');
        }
        throw e;
      }
    };

    try {
      const res = await tryFetch(String(connection.accessToken));
      return { propertyId: normalizedPropertyId, ...res };
    } catch (e: any) {
      const msg = String(e?.message || '');
      if (isAuthErrorText(msg) && connection.refreshToken) {
        const refresh = await this.refreshAccessToken(
          String(connection.refreshToken),
          connection.clientId || undefined,
          connection.clientSecret || undefined
        );
        await storage.updateGA4ConnectionTokens(connection.id, {
          accessToken: refresh.access_token,
          refreshToken: String(connection.refreshToken),
          expiresAt: new Date(Date.now() + (refresh.expires_in * 1000)),
        });
        const res = await tryFetch(refresh.access_token);
        return { propertyId: normalizedPropertyId, ...res };
      }
      throw e;
    }
  }

  // Optional ecommerce enrichment, used only by normal saved-history imports.
  // Missing rows are unavailable, never inferred zero quantities or conversion counts.
  async getCampaignUnitsSoldWithToken(campaignId: string, propertyId: string, accessToken: string, startDate: string, endDate: string, campaignFilter: CampaignFilter) {
    const names = this.normalizeCampaignFilter(campaignFilter);
    if (names.length < 2 || !/^\d+$/.test(propertyId) || !/^\d{4}-\d{2}-\d{2}$/.test(startDate) || !/^\d{4}-\d{2}-\d{2}$/.test(endDate) || startDate > endDate) return;
    try {
      const response = await this.requestReport(`https://analyticsdata.googleapis.com/v1beta/properties/${propertyId}:runReport`, {
        method: 'POST', signal: AbortSignal.timeout(5000),
        headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ dateRanges: [{ startDate, endDate }],
          dimensions: [{ name: 'sessionCampaignName' }], metrics: [{ name: 'itemsPurchased' }],
          ...this.buildCampaignDimensionFilter(names, 'sessionCampaignName'), keepEmptyRows: true, limit: 10000 }),
      });
      if (!response.ok) return;
      const data = await response.json(), rows = data?.rows;
      if (data?.metricHeaders?.length !== 1 || data.metricHeaders[0]?.name !== 'itemsPurchased' ||
          data?.dimensionHeaders?.length !== 1 || data.dimensionHeaders[0]?.name !== 'sessionCampaignName' ||
          !Array.isArray(rows) || Number(data.rowCount) !== rows.length || rows.length !== names.length) return;
      const quantities = new Map<string, number>();
      for (const row of rows) {
        const name = String(row.dimensionValues?.[0]?.value || '').toLowerCase();
        const raw = row.metricValues?.[0]?.value;
        if (row.dimensionValues?.length !== 1 || row.metricValues?.length !== 1 ||
            typeof raw !== 'string' || !/^\d+$/.test(raw) || !Number.isSafeInteger(Number(raw)) || quantities.has(name)) return;
        quantities.set(name, Number(raw));
      }
      if (names.some(name => !quantities.has(name.toLowerCase()))) return;
      return { version: 1, metric: 'itemsPurchased', attribution: 'sessionCampaignName', campaignId, propertyId, startDate, endDate,
        campaigns: names.map(name => ({ name, units: quantities.get(name.toLowerCase())! })) };
    } catch {
      this.requestSignal?.throwIfAborted();
      // An unavailable optional metric must not fail the existing GA4 publication.
      return;
    }
  }

  // No date/campaign/device dimensions on aggregate requests: GA4 performs
  // deduplication across the entire selected scope, including fallback dates.
  async getDistinctUsersWithToken(
    propertyId: string, accessToken: string, startDate: string, endDate: string,
    campaignFilter: CampaignFilter, primaryScope?: GA4DailyTrafficCapture['primaryScope'],
    includeSessions = false,
    rollingUsersStartDate?: string,
  ) {
    const normalizedPropertyId = this.normalizeGA4PropertyId(propertyId);
    const names = this.normalizeCampaignFilter(campaignFilter);
    if (!names.length || !/^\d{4}-\d{2}-\d{2}$/.test(startDate) || !/^\d{4}-\d{2}-\d{2}$/.test(endDate) || startDate > endDate) {
      throw new Error('GA4_DISTINCT_USERS_SCOPE_UNVERIFIED');
    }
    let verifiedEmptyTailAfter = '';
    const run = async (filter: any, from: string, to: string, daily = false): Promise<Array<{ date: string; users: number; sessions?: number; engagedSessions?: number; engagementRate?: number; sessionKeyEventRate?: number }>> => {
      if (verifiedEmptyTailAfter) {
        if (from > verifiedEmptyTailAfter) return [];
        if (to > verifiedEmptyTailAfter) to = verifiedEmptyTailAfter;
      }
      const response = await this.requestReport(`https://analyticsdata.googleapis.com/v1beta/properties/${normalizedPropertyId}:runReport`, {
        method: 'POST', headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ dateRanges: [{ startDate: from, endDate: to }],
          ...(daily ? { dimensions: [{ name: 'date' }], orderBys: [{ dimension: { dimensionName: 'date' } }] } : {}),
          ...filter, metrics: [{ name: 'totalUsers' }, ...(includeSessions && !daily ? ['sessions', 'engagedSessions', 'engagementRate', 'sessionKeyEventRate'].map(name => ({ name })) : [])], limit: 100000 }),
      });
      if (!response.ok) throw new Error(`GA4 distinct users API error: ${await response.text()}`);
      const data = await response.json();
      const rows = Array.isArray(data?.rows) ? data.rows : [];
      if (Number(data?.rowCount ?? rows.length) !== rows.length || (!daily && rows.length > 1) ||
          rows.some((row: any) => row.metricValues?.[0]?.value == null || row.metricValues[0].value === '' ||
            !Number.isSafeInteger(Number(row.metricValues[0].value)) || Number(row.metricValues[0].value) < 0)) {
        throw new Error('GA4_DISTINCT_USERS_INCOMPLETE');
      }
      if (includeSessions && !daily && rows.some((row: any) => [1, 2, 3, 4].some(index => {
        const raw = row.metricValues?.[index]?.value, value = Number(raw);
        return raw == null || raw === '' || !Number.isFinite(value) || value < 0 || (index < 3 ? !Number.isSafeInteger(value) : value > 1);
      }))) throw new Error('GA4_PERIOD_SESSIONS_UNVERIFIED');
      const values = rows.map((row: any) => ({ date: daily ? String(row.dimensionValues?.[0]?.value || '').replace(/^(\d{4})(\d{2})(\d{2})$/, '$1-$2-$3') : '', users: Number(row.metricValues[0].value),
        ...(includeSessions && !daily ? { sessions: Number(row.metricValues[1].value), engagedSessions: Number(row.metricValues[2].value), engagementRate: Number(row.metricValues[3].value), sessionKeyEventRate: Number(row.metricValues[4].value) } : {}) }));
      if (daily && (new Set(values.map((row: any) => row.date)).size !== values.length ||
          values.some((row: any) => !/^\d{4}-\d{2}-\d{2}$/.test(row.date) || row.date < from || row.date > to))) throw new Error('GA4_DISTINCT_USERS_INCOMPLETE');
      return values;
    };
    if (primaryScope && (primaryScope.propertyId !== normalizedPropertyId || primaryScope.startDate !== startDate ||
        primaryScope.endDate !== endDate || JSON.stringify(primaryScope.campaigns) !== JSON.stringify(names))) {
      throw new Error('GA4_DISTINCT_USERS_SCOPE_UNVERIFIED');
    }
    const primaryDates = primaryScope ? [] : await run(this.buildCampaignDimensionFilter(names, 'sessionCampaignName'), startDate, endDate, true);
    const throughDate = primaryScope?.throughDate ?? primaryDates.map(row => row.date).sort().at(-1) ?? '';
    const scopeFor = (selected: string | string[]) => {
      const primary = this.buildCampaignDimensionFilter(selected, 'sessionCampaignName')!.dimensionFilter;
      const fallback = this.buildExactUtmCampaignPageLocationFilter(selected)!.dimensionFilter;
      if (!throughDate) return { dimensionFilter: fallback };
      if (throughDate >= endDate || verifiedEmptyTailAfter) return { dimensionFilter: primary };
      const dateFilter = { filter: { fieldName: 'date', numericFilter: { operation: 'LESS_THAN_OR_EQUAL', value: { int64Value: throughDate.replace(/-/g, '') } } } };
      return { dimensionFilter: { orGroup: { expressions: [
        { andGroup: { expressions: [primary, dateFilter] } },
        { andGroup: { expressions: [fallback, { notExpression: dateFilter }] } },
      ] } } };
    };
    let fullScope = scopeFor(names);
    let emptyTailProof: Promise<void> | undefined;
    const verifyEmptyTail = (error: any) => {
      if (error?.code !== 'GA4_DATA_QUALITY_UNAVAILABLE'
        || !/^\d{4}-\d{2}-\d{2}$/.test(throughDate) || throughDate < startDate || throughDate >= endDate) throw error;
      const tailStart = new Date(Date.parse(throughDate) + 86400000).toISOString().slice(0, 10);
      const propertyHistoryLimited = Array.isArray(error.reasons) && error.reasons.includes('truncated')
        && error.reasons.every((reason: string) => reason === 'sampling' || reason === 'truncated')
        && Array.isArray(error.dataTruncationReasons) && error.dataTruncationReasons.length > 0
        && error.dataTruncationReasons.every((reason: any) => {
          const date = reason?.dataTruncationDate;
          return reason?.dataTruncationType === 'DATA_TRUNCATION_TYPE_PROPERTY' && /^\d{4}-\d{2}-\d{2}$/.test(date)
            && Number.isFinite(Date.parse(date)) && new Date(Date.parse(date)).toISOString().slice(0, 10) === date
            && date > startDate && date <= tailStart;
        });
      if (JSON.stringify(error.reasons) !== '["sampling"]' && !propertyHistoryLimited) throw error;
      return emptyTailProof ??= (async () => {
      // Remove a branch only after GA4 proves its exact scope has no events.
      // The aggregate still comes from one unsampled provider query, never daily sums.
      // Property retention must not exclude any date in that proof; native history stays intact.
      const response = await this.requestReport('https://analyticsdata.googleapis.com/v1beta/properties/' + normalizedPropertyId + ':runReport', {
        method: 'POST', headers: { Authorization: 'Bearer ' + accessToken, 'Content-Type': 'application/json' },
        body: JSON.stringify({ dateRanges: [{ startDate: tailStart, endDate }],
          ...this.buildExactUtmCampaignPageLocationFilter(names), metrics: [{ name: 'eventCount' }], limit: 1 }),
      });
      if (!response.ok) throw error;
      const proof = await response.json(), rows = proof?.rows === undefined ? [] : proof.rows;
      const header = proof?.metricHeaders?.length === 1 && proof.metricHeaders[0]?.name === 'eventCount';
      const empty = Array.isArray(rows) && rows.length <= 1 && Number(proof?.rowCount ?? rows.length) === rows.length
        && (rows.length === 0 ? (header || (proof?.kind === 'analyticsData#runReport' && proof.metricHeaders === undefined))
          : (header && rows[0]?.metricValues?.length === 1 && /^0(?:\.0+)?$/.test(String(rows[0].metricValues[0]?.value))));
      if (!empty) throw error;
      })();
    };
    const readScope = () => Promise.all([run(fullScope, startDate, endDate), run(fullScope, startDate, endDate, true)]);
    let aggregate: Awaited<ReturnType<typeof run>>, dailyRows: Awaited<ReturnType<typeof run>>;
    try { [aggregate, dailyRows] = await readScope(); }
    catch (error: any) {
      await verifyEmptyTail(error);
      verifiedEmptyTailAfter = throughDate;
      fullScope = scopeFor(names);
      [aggregate, dailyRows] = await readScope();
    }
    const recoverComparison = async (error: any, from: string, to: string) => {
      // Preserve successful totals and windows; recover only the failed query.
      if (verifiedEmptyTailAfter) throw error;
      await verifyEmptyTail(error);
      return from > throughDate ? [] : run(this.buildCampaignDimensionFilter(names, 'sessionCampaignName'), from, to > throughDate ? throughDate : to);
    };
    const runComparison = async (from: string, to: string) => {
      try { return await run(fullScope, from, to); }
      catch (error: any) { return recoverComparison(error, from, to); }
    };
    const byDate = new Map(dailyRows.map(row => [row.date, row.users]));
    if (byDate.size !== dailyRows.length || dailyRows.some(row => !/^\d{4}-\d{2}-\d{2}$/.test(row.date) || row.date < startDate || row.date > endDate)) {
      throw new Error('GA4_DISTINCT_USERS_INCOMPLETE');
    }
    const daily: Array<{ date: string; users: number }> = [];
    for (let date = startDate; date <= endDate; date = new Date(Date.parse(date) + 86400000).toISOString().slice(0, 10)) {
      daily.push({ date, users: byDate.get(date) ?? 0 });
    }
    const total = aggregate[0]?.users ?? 0;
    const zero = { users: 0, ...(includeSessions ? { sessions: 0, engagedSessions: 0, engagementRate: 0, sessionKeyEventRate: 0 } : {}) };
    const period = (values: Awaited<ReturnType<typeof run>>) => { const { date, ...value } = values[0] || { date: '', ...zero }; return value; };
    const campaigns: Array<{ name: string; users: number; sessions?: number; engagedSessions?: number; engagementRate?: number; sessionKeyEventRate?: number }> = [];
    for (let i = 0; i < names.length; i += 4) campaigns.push(...await Promise.all(names.slice(i, i + 4).map(async name => ({ name, ...period(names.length === 1 ? aggregate : await run(scopeFor(name), startDate, endDate)) }))));
    const windows: Array<{ startDate: string; endDate: string; users: number; sessions?: number; engagedSessions?: number; engagementRate?: number; sessionKeyEventRate?: number }> = [];
    for (const days of [7, 14, 30, 90]) {
      const previousEnd = new Date(Date.parse(endDate) - days * 86400000).toISOString().slice(0, 10);
      const recentStart = new Date(Date.parse(endDate) - (days - 1) * 86400000).toISOString().slice(0, 10);
      for (const [from, to] of [[startDate, previousEnd], [recentStart, endDate]]) {
        if (from < startDate || to < startDate || (from === startDate && to === endDate)) continue;
        windows.push({ startDate: from, endDate: to, users: 0 });
      }
    }
    for (let i = 0; i < windows.length; i += 4) await Promise.all(windows.slice(i, i + 4).map(async window => { Object.assign(window, period(await runComparison(window.startDate, window.endDate))); }));
    if (rollingUsersStartDate) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(rollingUsersStartDate) || rollingUsersStartDate > endDate) throw new Error('GA4_DISTINCT_USERS_SCOPE_UNVERIFIED');
      const earliest = [startDate, rollingUsersStartDate].sort().at(-1)!;
      const rolling: Array<{ startDate: string; endDate: string; users: number }> = [];
      const seen = new Set(windows.map(window => `${window.startDate}/${window.endDate}`));
      const addWindow = (from: string, to: string) => {
        const key = `${from}/${to}`;
        if (!seen.has(key)) { seen.add(key); rolling.push({ startDate: from, endDate: to, users: 0 }); }
      };
      for (const days of [7, 30]) {
        for (let to = new Date(Date.parse(earliest) + (days - 1) * 86400000).toISOString().slice(0, 10); to <= endDate; to = new Date(Date.parse(to) + 86400000).toISOString().slice(0, 10)) {
          addWindow(new Date(Date.parse(to) - (days - 1) * 86400000).toISOString().slice(0, 10), to);
        }
      }
      // Calendar months include the imported portion of the first/current month.
      for (let from = earliest; from <= endDate;) {
        const [year, month] = from.split('-').map(Number);
        const next = new Date(Date.UTC(year, month, 1)).toISOString().slice(0, 10);
        addWindow(from, [new Date(Date.parse(next) - 86400000).toISOString().slice(0, 10), endDate].sort()[0]);
        from = next;
      }
      // Named date ranges let GA4 deduplicate each window independently (four per request).
      // Bound independent batches to four requests and preserve the saved window order.
      // An unrestricted, complete native daily-users report proves empty windows are zero.
      // Nonzero daily users are never summed to derive a period's distinct users.
      const pending = rolling.filter(window => daily.some(row => row.date >= window.startDate && row.date <= window.endDate && row.users > 0));
      for (let i = 0; i < pending.length; i += 16) {
        await Promise.all(Array.from({ length: Math.ceil(Math.min(16, pending.length - i) / 4) }, async (_, group) => {
        const batch = pending.slice(i + group * 4, i + group * 4 + 4);
        let response: Response;
        try { response = await this.requestReport(`https://analyticsdata.googleapis.com/v1beta/properties/${normalizedPropertyId}:runReport`, {
          method: 'POST', headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ dateRanges: batch.map((window, index) => ({ startDate: window.startDate, endDate: window.endDate, name: `window_${index}` })),
            ...fullScope, metrics: [{ name: 'totalUsers' }], metricAggregations: ['TOTAL'], keepEmptyRows: true, limit: 100 }),
        }); } catch (error: any) {
          const values = await Promise.all(batch.map(window => recoverComparison(error, window.startDate, window.endDate)));
          batch.forEach((window, index) => { window.users = values[index][0]?.users ?? 0; });
          return batch;
        }
        if (!response.ok) throw new Error(`GA4 rolling users API error: ${await response.text()}`);
        const data = await response.json(), rangeIndex = data.dimensionHeaders?.findIndex((header: any) => header.name === 'dateRange') ?? -1;
        const totals = Array.isArray(data.totals) ? data.totals : [];
        const namesSeen = new Set<string>();
        if (data.metricHeaders?.[0]?.name !== 'totalUsers' || totals.length !== batch.length || Number(data.rowCount ?? 0) !== (data.rows || []).length) throw new Error('GA4_ROLLING_USERS_INCOMPLETE');
        for (const row of totals) {
          const name = rangeIndex >= 0 ? row.dimensionValues?.[rangeIndex]?.value : batch.length === 1 ? 'window_0' : '';
          const index = batch.findIndex((_, index) => name === `window_${index}`), raw = row.metricValues?.[0]?.value;
          if (index < 0 || namesSeen.has(name) || raw == null || raw === '' || !Number.isSafeInteger(Number(raw)) || Number(raw) < 0) throw new Error('GA4_ROLLING_USERS_INCOMPLETE');
          namesSeen.add(name); batch[index].users = Number(raw);
        }
        return batch;
        }));
      }
      windows.push(...rolling);
    }
    return { version: 1, metric: 'totalUsers', propertyId: normalizedPropertyId, startDate, endDate, total, campaigns, daily, windows,
      ...(rollingUsersStartDate ? { rollingUsersStartDate: [startDate, rollingUsersStartDate].sort().at(-1)! } : {}),
      ...(includeSessions ? { sessionTotalsVersion: 1, ...period(aggregate) } : {}) };
  }

  async getMetricsWithToken(
    propertyId: string,
    accessToken: string,
    dateRange = 'today',
    campaignFilter?: CampaignFilter
  ): Promise<GA4Metrics> {
    const normalizedPropertyId = this.normalizeGA4PropertyId(propertyId);
    const credentials = { propertyId: normalizedPropertyId, measurementId: '', accessToken };
    return this.getMetrics(credentials, accessToken, dateRange, campaignFilter);
  }

  /**
   * Fetch a single "to-date" totals row for a campaign filter:
   * sessions, users, conversions, revenue (totalRevenue | purchaseRevenue).
   *
   * startDate: YYYY-MM-DD (inclusive)
   * endDate: YYYY-MM-DD (inclusive) OR 'yesterday'/'today'
   */
  async getTotalsWithRevenue(
    propertyId: string,
    accessToken: string,
    startDate: string,
    endDate: string,
    campaignFilter: CampaignFilter,
    currencyCode: string,
  ): Promise<{ revenueMetric: 'totalRevenue' | 'purchaseRevenue'; currencyCode: string; reportingTimeZone: string | null; totals: { sessions: number; users: number; conversions: number; pageviews: number; revenue: number; engagedSessions: number; engagementRate: number } }> {
    const normalizedPropertyId = this.normalizeGA4PropertyId(propertyId);
    const requestedCurrencyCode = String(currencyCode || '').trim().toUpperCase();
    if (!/^[A-Z]{3}$/.test(requestedCurrencyCode)) throw new Error('GA4 report currency is required and must be a three-letter code');
    const verifyResponseCurrency = (json: any) => {
      const observed = String(json?.metadata?.currencyCode || '').trim().toUpperCase();
      if (observed !== requestedCurrencyCode) {
        throw Object.assign(new Error(`GA4 report currency ${observed || 'unavailable'} does not match requested currency ${requestedCurrencyCode}`), { code: 'GA4_CURRENCY_UNVERIFIED' });
      }
      return observed;
    };
    const ignoreNonCurrencyFailure = (error: any) => {
      if (error?.code === 'GA4_DATA_QUALITY_UNAVAILABLE') throw error;
      if (this.requestSignal?.aborted) throw error;
      if (error?.code === 'GA4_CURRENCY_UNVERIFIED' || error?.code === 'GA4_TRANSIENT_ERROR' ||
          error?.name === 'TimeoutError' || error?.name === 'AbortError') throw error;
      return null;
    };
    const campaignDimensionFilter = this.buildCampaignDimensionFilter(campaignFilter, 'sessionCampaignName');
    const pageLocationCampaignFilter = this.buildUtmCampaignPageLocationFilter(campaignFilter);

    const run = async (revenueMetric: 'totalRevenue' | 'purchaseRevenue', scopeFilter: any = campaignDimensionFilter, endDateOverride: string = endDate) => {
      const resp = await this.requestReport(`https://analyticsdata.googleapis.com/v1beta/properties/${normalizedPropertyId}:runReport`, {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          dateRanges: [{ startDate, endDate: endDateOverride }],
          currencyCode: requestedCurrencyCode,
          ...(scopeFilter ? scopeFilter : {}),
          metrics: [
            { name: 'sessions' },
            { name: 'totalUsers' },
            { name: 'conversions' },
            { name: 'screenPageViews' },
            { name: revenueMetric },
            { name: 'engagedSessions' },
            { name: 'engagementRate' },
          ],
        }),
      });
      if (!resp.ok) {
        const txt = await resp.text();
        throw new Error(`GA4 API Error: ${txt}`);
      }
      const json = await resp.json();
      const row = (Array.isArray(json?.rows) && json.rows[0]) ? json.rows[0] : null;
      const mv = Array.isArray(row?.metricValues) ? row.metricValues : [];
      const sessions = parseInt(String(mv?.[0]?.value || '0'), 10) || 0;
      const users = parseInt(String(mv?.[1]?.value || '0'), 10) || 0;
      const conversions = Number.parseFloat(String(mv?.[2]?.value || '0')) || 0;
      const pageviews = parseInt(String(mv?.[3]?.value || '0'), 10) || 0;
      const revenue = Number.parseFloat(String(mv?.[4]?.value || '0')) || 0;
      const engagedSessions = parseInt(String(mv?.[5]?.value || '0'), 10) || 0;
      const rawEngagementRate = Number.parseFloat(String(mv?.[6]?.value || '0')) || 0;
      const engagementRate = rawEngagementRate || (sessions > 0 ? engagedSessions / sessions : 0);
      const responseCurrencyCode = verifyResponseCurrency(json);
      const responseReportingTimeZone = String(json?.metadata?.timeZone || "").trim() || null;
      return {
        revenueMetric,
        currencyCode: responseCurrencyCode,
        reportingTimeZone: responseReportingTimeZone,
        totals: { sessions, users, conversions, pageviews, revenue: Number(revenue.toFixed(2)), engagedSessions, engagementRate },
      };
    };

    const runWithRevenueFallback = async (scopeFilter: any, endDateOverride: string = endDate) => {
      try {
        return await run('totalRevenue', scopeFilter, endDateOverride);
      } catch (e: any) {
        const msg = String(e?.message || '').toLowerCase();
        // Some properties don't allow totalRevenue; try purchaseRevenue.
        if (msg.includes('totalrevenue') || msg.includes('metric') || msg.includes('invalid')) {
          return await run('purchaseRevenue', scopeFilter, endDateOverride);
        }
        throw e;
      }
    };

    const runConversionRevenueTotals = async (revenueMetric: 'totalRevenue' | 'purchaseRevenue', scopeFilter: any) => {
      const resp = await this.requestReport(`https://analyticsdata.googleapis.com/v1beta/properties/${normalizedPropertyId}:runReport`, {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          dateRanges: [{ startDate, endDate }],
          currencyCode: requestedCurrencyCode,
          ...(scopeFilter ? scopeFilter : {}),
          metrics: [
            { name: 'conversions' },
            { name: revenueMetric },
          ],
        }),
      });
      if (!resp.ok) {
        const txt = await resp.text();
        throw new Error(`GA4 Conversion/Revenue API Error: ${txt}`);
      }
      const json = await resp.json();
      verifyResponseCurrency(json);
      const row = (Array.isArray(json?.rows) && json.rows[0]) ? json.rows[0] : null;
      const mv = Array.isArray(row?.metricValues) ? row.metricValues : [];
      const conversions = Number.parseFloat(String(mv?.[0]?.value || '0')) || 0;
      const revenue = Number.parseFloat(String(mv?.[1]?.value || '0')) || 0;
      return { revenueMetric, totals: { conversions, revenue: Number(revenue.toFixed(2)) } };
    };

    const runDailyConversionRevenue = async (revenueMetric: 'totalRevenue' | 'purchaseRevenue', scopeFilter: any) => {
      const resp = await this.requestReport(`https://analyticsdata.googleapis.com/v1beta/properties/${normalizedPropertyId}:runReport`, {
        method: 'POST',
        headers: { 'Authorization': `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          dateRanges: [{ startDate, endDate }],
          currencyCode: requestedCurrencyCode,
          dimensions: [{ name: 'date' }],
          ...(scopeFilter ? scopeFilter : {}),
          metrics: [{ name: 'conversions' }, { name: revenueMetric }],
          orderBys: [{ dimension: { dimensionName: 'date' } }],
        }),
      });
      if (!resp.ok) throw new Error(`GA4 Daily Conversion/Revenue API Error: ${await resp.text()}`);
      const json = await resp.json();
      verifyResponseCurrency(json);
      return { revenueMetric, data: json };
    };

    const runConversionRevenueTotalsWithFallback = async (scopeFilter: any) => {
      try {
        return await runConversionRevenueTotals('totalRevenue', scopeFilter);
      } catch (e: any) {
        const msg = String(e?.message || '').toLowerCase();
        if (msg.includes('totalrevenue') || msg.includes('metric') || msg.includes('invalid')) {
          return await runConversionRevenueTotals('purchaseRevenue', scopeFilter);
        }
        throw e;
      }
    };

    const isEmptyTotals = (result: Awaited<ReturnType<typeof run>>) => {
      const totals = result?.totals || {};
      return [totals.sessions, totals.users, totals.conversions, totals.pageviews, totals.revenue].every(value => Number(value || 0) === 0);
    };

    const hasTrafficTotals = (result: Awaited<ReturnType<typeof run>>) => {
      const totals = result?.totals || {};
      return (
        Number(totals.sessions || 0) > 0 ||
        Number(totals.users || 0) > 0 ||
        Number(totals.pageviews || 0) > 0
      );
    };

    const hasConversionRevenueTotals = (result: Awaited<ReturnType<typeof run>>) => {
      const totals = result?.totals || {};
      return Number(totals.conversions || 0) > 0 || Number(totals.revenue || 0) !== 0;
    };

    const supplementConversionRevenueTotals = async (result: Awaited<ReturnType<typeof run>>, scopeFilter: any) => {
      const campaignNameFilter = this.buildCampaignDimensionFilter(campaignFilter, 'campaignName');
      if (!campaignNameFilter || !hasTrafficTotals(result)) return result;

      if (hasConversionRevenueTotals(result)) {
        const [primaryDaily, supplementalDaily] = await Promise.all([
          runDailyConversionRevenue(result.revenueMetric, scopeFilter).catch(ignoreNonCurrencyFailure),
          runDailyConversionRevenue(result.revenueMetric, campaignNameFilter).catch(ignoreNonCurrencyFailure),
        ]);
        const reconciledDaily = primaryDaily && supplementalDaily
          ? this.mergeDailyConversionRevenueTotals(primaryDaily.data, supplementalDaily.data, 0, 1, 0, 1)
          : null;
        return reconciledDaily ? {
          ...result,
          totals: { ...result.totals, ...reconciledDaily },
        } : result;
      }

      const supplement = await runConversionRevenueTotalsWithFallback(campaignNameFilter).catch(ignoreNonCurrencyFailure);
      if (!supplement || (Number(supplement.totals.conversions || 0) <= 0 && Number(supplement.totals.revenue || 0) === 0)) return result;

      return {
        ...result,
        revenueMetric: supplement.revenueMetric || result.revenueMetric,
        totals: {
          ...result.totals,
          conversions: supplement.totals.conversions,
          revenue: supplement.totals.revenue,
        },
      };
    };

    try {
      const result = await runWithRevenueFallback(campaignDimensionFilter);
      if (!isEmptyTotals(result) || !pageLocationCampaignFilter) return await supplementConversionRevenueTotals(result, campaignDimensionFilter);
      const utmResult = await runWithRevenueFallback(pageLocationCampaignFilter, endDate).catch(ignoreNonCurrencyFailure);
      const selectedResult = utmResult && !isEmptyTotals(utmResult) ? utmResult : result;
      return await supplementConversionRevenueTotals(selectedResult, selectedResult === utmResult ? pageLocationCampaignFilter : campaignDimensionFilter);
    } catch (e: any) {
      throw e;
    }
  }

  /**
   * Read-only diagnostics for proving which fixed GA4 campaign dimensions carry
   * the selected campaign's traffic and conversion events. No token refresh or
   * persistence is performed from this path.
   */
  async getOverviewDimensionDiagnostics(
    campaignId: string,
    storage: any,
    dateRange: string,
    propertyId: string | undefined,
    campaignFilter: CampaignFilter,
    endDate: string,
    currencyCode?: string,
  ) {
    const signal = this.requestAbortSignal();
    const connection = await storage.getGA4Connection(campaignId, propertyId);
    if (!connection) throw new Error('NO_GA4_CONNECTION');
    if (!connection.accessToken) {
      const tokenExpiredError = new Error('TOKEN_EXPIRED');
      (tokenExpiredError as any).isTokenExpired = true;
      throw tokenExpiredError;
    }
    if (this.normalizeCampaignFilter(campaignFilter).length === 0) {
      throw new Error('GA4_CAMPAIGN_SCOPE_REQUIRED');
    }

    const normalizedPropertyId = this.normalizeGA4PropertyId(connection.propertyId);
    const requestedCurrencyCode = String(currencyCode || '').trim().toUpperCase();
    const campaignDimensions = [
      'sessionCampaignName',
      'sessionManualCampaignName',
      'campaignName',
      'manualCampaignName',
      'firstUserCampaignName',
      'firstUserManualCampaignName',
    ];
    const trafficMetrics = ['sessions', 'totalUsers', 'conversions', 'totalRevenue', 'engagedSessions'];
    const eventMetrics = ['conversions', 'eventCount', 'totalUsers', 'totalRevenue'];

    const run = async (dimensions: string[], metrics: string[], scopeFilter: any) => {
      try {
        const response = await this.requestReport(`https://analyticsdata.googleapis.com/v1beta/properties/${normalizedPropertyId}:runReport`, {
          method: 'POST',
          signal,
          headers: { Authorization: `Bearer ${connection.accessToken}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            dateRanges: [{ startDate: dateRange, endDate }],
            ...(requestedCurrencyCode ? { currencyCode: requestedCurrencyCode } : {}),
            dimensions: dimensions.map((name) => ({ name })),
            ...(scopeFilter || {}),
            metrics: metrics.map((name) => ({ name })),
            metricAggregations: ['TOTAL'],
            limit: 1000,
          }),
        });
        if (!response.ok) {
          await response.body?.cancel();
          return { ok: false, status: response.status };
        }
        const json: any = await response.json();
        const observedCurrency = String(json?.metadata?.currencyCode || '').trim().toUpperCase();
        if (requestedCurrencyCode && observedCurrency !== requestedCurrencyCode) {
          return { ok: false, status: 'currency-mismatch' };
        }
        const rows = (Array.isArray(json?.rows) ? json.rows : []).map((row: any) => ({
          dimensions: dimensions.reduce((out: Record<string, string>, name, index) => {
            out[name] = String(row?.dimensionValues?.[index]?.value || '');
            return out;
          }, {}),
          metrics: metrics.reduce((out: Record<string, number>, name, index) => {
            out[name] = Number(row?.metricValues?.[index]?.value) || 0;
            return out;
          }, {}),
        }));
        const aggregate = Array.isArray(json?.totals?.[0]?.metricValues)
          ? json.totals[0].metricValues
          : [];
        return {
          ok: true,
          rowCount: Number(json?.rowCount) || rows.length,
          totals: metrics.reduce((out: Record<string, number>, name, index) => {
            const aggregateValue = Number(aggregate[index]?.value);
            out[name] = Number.isFinite(aggregateValue)
              ? aggregateValue
              : rows.reduce((sum: number, row: any) => sum + row.metrics[name], 0);
            return out;
          }, {}),
          rows,
        };
      } catch (error: any) {
        if (error?.code === 'GA4_DATA_QUALITY_UNAVAILABLE') throw error;
        if (signal.aborted || error?.name === 'TimeoutError' || error?.name === 'AbortError' || error?.code === 'GA4_TRANSIENT_ERROR') throw error;
        return { ok: false, status: 'request-failed' };
      }
    };

    const traffic: Record<string, any> = {};
    const conversionEvents: Record<string, any> = {};
    for (const dimension of campaignDimensions) {
      const filter = this.buildCampaignDimensionFilter(campaignFilter, dimension);
      traffic[dimension] = await run([dimension], trafficMetrics, filter);
      conversionEvents[dimension] = await run(['eventName'], eventMetrics, filter);
    }
    const pageLocationFilter = this.buildUtmCampaignPageLocationFilter(campaignFilter);
    const totalsOnly = (report: any) => report?.ok
      ? {
          ok: true,
          rowCount: report.rowCount,
          totals: report.totals,
          rowSums: Object.keys(report.totals || {}).reduce((out: Record<string, number>, metric) => {
            out[metric] = (report.rows || []).reduce((sum: number, row: any) => sum + (Number(row?.metrics?.[metric]) || 0), 0);
            return out;
          }, {}),
        }
      : report;
    const pageLocationTrafficByCampaign: Record<string, any> = {};
    for (const campaign of this.normalizeCampaignFilter(campaignFilter)) {
      pageLocationTrafficByCampaign[campaign] = totalsOnly(await run(
        ['date'],
        trafficMetrics,
        this.buildUtmCampaignPageLocationFilter(campaign),
      ));
    }
    return {
      traffic,
      conversionEvents,
      pageLocationTraffic: await run([], trafficMetrics, pageLocationFilter),
      pageLocationTrafficByDate: totalsOnly(await run(['date'], trafficMetrics, pageLocationFilter)),
      pageLocationTrafficByCampaign,
      landingPages: await run(['landingPagePlusQueryString'], trafficMetrics, pageLocationFilter),
    };
  }

  /**
   * Fetches an acquisition-style breakdown matching common marketing tables:
   * Date, Channel, Source, Medium, Campaign, Device, Country, Sessions, Conversions, Revenue.
   *
   * Uses GA4 Data API runReport with session-scoped dimensions.
   */
  async getAcquisitionBreakdown(
    campaignId: string,
    storage: any,
    dateRange = '30daysAgo',
    propertyId?: string,
    limit: number = 2000,
    campaignFilter?: CampaignFilter,
    endDate?: string,
    disableTokenRefresh = false,
    preferLandingUtmCoverage = false,
    currencyCode?: string,
    preferOverviewCampaignTotals = false,
    overviewDailyTraffic?: GA4DailyTrafficCapture,
  ): Promise<{
    rows: Array<Record<string, any>>;
    totals: { sessions: number; sessionsRaw: number; users: number; conversions: number; revenue: number; engagedSessions: number; engagementRate: number };
    meta: {
      propertyId: string;
      revenueMetric: string;
      dimensions: string[];
      rowCount: number;
      sessionsDerivedFromUsers: boolean;
      currencyCode?: string;
      overviewCampaignAttribution?: Record<string, string | number | boolean>;
      insightsLandingCoverage?: Record<string, string | number | boolean>;
      distinctUsers?: Awaited<ReturnType<GoogleAnalytics4Service['getDistinctUsersWithToken']>>;
      dailySessions?: number;
      unitsSold?: Awaited<ReturnType<GoogleAnalytics4Service['getCampaignUnitsSoldWithToken']>>;
    };
  }> {
    const connection = await storage.getGA4Connection(campaignId, propertyId);
    if (!connection) {
      throw new Error('NO_GA4_CONNECTION');
    }

    // Prefer stored OAuth access token; fall back to service-account if configured.
    let accessToken: string | null = connection.accessToken ? String(connection.accessToken) : null;
    if (!accessToken && connection.serviceAccountKey) {
      try {
        const keyObj = typeof connection.serviceAccountKey === 'string'
          ? JSON.parse(connection.serviceAccountKey)
          : connection.serviceAccountKey;
        const email = String(keyObj?.client_email || '');
        const key = String(keyObj?.private_key || '');
        if (email && key) {
          const jwt = new JWT({
            email,
            key,
            scopes: ['https://www.googleapis.com/auth/analytics.readonly'],
            transporterOptions: { timeout: GA4_REQUEST_TIMEOUT_MS, signal: this.requestAbortSignal() },
          });
          const tokenResp = await jwt.getAccessToken();
          accessToken = tokenResp?.token ? String(tokenResp.token) : null;
        }
      } catch (e: any) {
        if (e?.name === 'TimeoutError' || e?.name === 'AbortError' || e?.code === 'ETIMEDOUT' || e?.code === 'ERR_CANCELED') throw e;
        if ([429, 500, 502, 503, 504].includes(e?.response?.status)) {
          throw Object.assign(new Error('GA4_TEMPORARY_UNAVAILABLE: service-account token request failed'), { code: 'GA4_TRANSIENT_ERROR' });
        }
        console.error('[GA4 Breakdown] Failed to get service-account token:', e);
      }
    }

    if (!accessToken) {
      const tokenExpiredError = new Error('TOKEN_EXPIRED');
      (tokenExpiredError as any).isTokenExpired = true;
      throw tokenExpiredError;
    }

    const normalizedPropertyId = this.normalizeGA4PropertyId(connection.propertyId);
    const campaign = !currencyCode && typeof storage?.getCampaign === 'function'
      ? await storage.getCampaign(campaignId)
      : null;
    const requestedCurrencyCode = String(currencyCode || campaign?.currency || '').trim().toUpperCase();
    if (typeof storage?.getCampaign === 'function' && !/^[A-Z]{3}$/.test(requestedCurrencyCode)) {
      throw new Error('GA4 report currency is required and must be a three-letter code');
    }
    const verifyResponseCurrency = (json: any) => {
      if (!requestedCurrencyCode) return;
      const observed = String(json?.metadata?.currencyCode || '').trim().toUpperCase();
      if (observed !== requestedCurrencyCode) {
        throw Object.assign(new Error(`GA4 report currency ${observed || 'unavailable'} does not match requested currency ${requestedCurrencyCode}`), { code: 'GA4_CURRENCY_UNVERIFIED' });
      }
    };

    const capturedTraffic = overviewDailyTraffic?.captured;
    if (capturedTraffic && (overviewDailyTraffic?.campaignId !== campaignId ||
        capturedTraffic.propertyId !== normalizedPropertyId || capturedTraffic.startDate !== dateRange ||
        capturedTraffic.endDate !== endDate || capturedTraffic.currencyCode !== requestedCurrencyCode ||
        JSON.stringify(capturedTraffic.campaigns.map((item) => item.name)) !== JSON.stringify(this.normalizeCampaignFilter(campaignFilter)))) {
      throw new Error('GA4_DAILY_TRAFFIC_SCOPE_MISMATCH');
    }

    const isAuthErrorText = (txt: string) => {
      const t = String(txt || '').toLowerCase();
      return (
        t.includes('"code": 401') ||
        t.includes('unauthenticated') ||
        t.includes('invalid authentication credentials') ||
        t.includes('request had invalid authentication credentials') ||
        t.includes('invalid_grant')
      );
    };

    const pageSize = Math.min(Math.max(limit, 1), 10000);
    const maxCompleteRows = 100000;
    const incompletePaginationError = (message: string) =>
      Object.assign(new Error('GA4_API_PAGINATION_INCOMPLETE: ' + message), {
        isPaginationIncomplete: true,
      });
    const completeReportRows = async (firstPage: any, requestBody: any) => {
      verifyResponseCurrency(firstPage);
      const rows = Array.isArray(firstPage?.rows) ? [...firstPage.rows] : [];
      // Protobuf may omit a zero count, but a nonempty page must carry its total.
      const count = firstPage?.rowCount;
      const expectedRows = count === undefined && rows.length === 0 ? 0
        : typeof count === 'number' || (typeof count === 'string' && count.trim() !== '') ? Number(count) : NaN;
      if (!Number.isSafeInteger(expectedRows) || expectedRows < rows.length || expectedRows < 0 ||
          (firstPage?.rows !== undefined && !Array.isArray(firstPage.rows))) {
        throw incompletePaginationError('invalid rowCount or rows');
      }
      if (expectedRows > maxCompleteRows) {
        throw incompletePaginationError(
          'rowCount ' + expectedRows + ' exceeds safe maximum ' + maxCompleteRows,
        );
      }
      const rowKey = (row: any) => {
        if (row?.dimensionValues !== undefined && !Array.isArray(row.dimensionValues)) throw incompletePaginationError('invalid dimension values');
        return JSON.stringify((row?.dimensionValues || []).map((value: any) => value?.value ?? ''));
      };
      const rowKeys = new Set(rows.map(rowKey));
      if (rowKeys.size !== rows.length) throw incompletePaginationError('duplicate dimension rows');
      while (rows.length < expectedRows) {
        const response = await this.requestReport(
          `https://analyticsdata.googleapis.com/v1beta/properties/${normalizedPropertyId}:runReport`,
          {
            method: 'POST',
            signal: this.requestAbortSignal(),
            headers: {
              Authorization: `Bearer ${accessToken}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({ ...requestBody, offset: rows.length }),
          },
        );
        if (!response.ok) {
          throw incompletePaginationError(await response.text());
        }
        const page: any = await response.json();
        verifyResponseCurrency(page);
        const pageRows = Array.isArray(page?.rows) ? page.rows : [];
        if (pageRows.length === 0) {
          throw incompletePaginationError(
            'provider returned an empty page at offset ' + rows.length,
          );
        }
        if (Number(page?.rowCount) !== expectedRows) {
          throw incompletePaginationError('rowCount changed during pagination');
        }
        for (const row of pageRows) {
          const key = rowKey(row);
          if (rowKeys.has(key)) throw incompletePaginationError('duplicate dimension rows');
          rowKeys.add(key);
        }
        rows.push(...pageRows);
        if (rows.length > expectedRows) {
          throw incompletePaginationError('provider returned more rows than rowCount');
        }
      }
      return { ...firstPage, rows };
    };

    const fetchReport = async (
      metricName: 'totalRevenue' | 'purchaseRevenue',
      dimensions: Array<{ name: string }>,
      preferredCampaignDim?: 'sessionCampaignName' | 'campaignName' | 'firstUserCampaignName',
      scopeFilter?: any,
      endDateOverride: string = endDate || 'yesterday',
      metricsOverride?: Array<{ name: string }>,
    ) => {
      const requestBody = {
        dateRanges: [{ startDate: dateRange, endDate: endDateOverride }],
        ...(requestedCurrencyCode ? { currencyCode: requestedCurrencyCode } : {}),
        dimensions,
        ...(scopeFilter || this.buildCampaignDimensionFilter(
          campaignFilter,
          preferredCampaignDim || 'sessionCampaignName',
        ) || {}),
        metrics: metricsOverride || [
          { name: 'sessions' },
          { name: 'totalUsers' },
          { name: 'conversions' },
          { name: metricName },
          { name: 'engagedSessions' },
          ...(preferOverviewCampaignTotals ? [{ name: 'sessionKeyEventRate' }] : []),
        ],
        metricAggregations: ['TOTAL'],
        orderBys: [{ metric: { metricName: 'sessions' }, desc: true },
          ...dimensions.map(({ name }) => ({ dimension: { dimensionName: name, orderType: 'ALPHANUMERIC' }, desc: false }))],
        limit: pageSize,
      };
      const response = await this.requestReport(`https://analyticsdata.googleapis.com/v1beta/properties/${normalizedPropertyId}:runReport`, {
        method: 'POST',
        signal: this.requestAbortSignal(),
        headers: {
          'Authorization': `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(requestBody),
      });

      if (!response.ok) {
        const errorText = await response.text();
        // If this is an auth error and we have a refresh token, attempt one automatic refresh + retry.
        if (isAuthErrorText(errorText)) {
          if (disableTokenRefresh) {
            const tokenExpiredError = new Error('TOKEN_EXPIRED');
            (tokenExpiredError as any).isTokenExpired = true;
            throw tokenExpiredError;
          }
          if (connection.refreshToken) {
            try {
              const refreshResult = await this.refreshAccessToken(
                String(connection.refreshToken),
                (connection.clientId as any) || undefined,
                (connection.clientSecret as any) || undefined
              );
              await storage.updateGA4ConnectionTokens(connection.id, {
                accessToken: refreshResult.access_token,
                refreshToken: String(connection.refreshToken),
                expiresAt: new Date(Date.now() + (refreshResult.expires_in * 1000)),
              });
              accessToken = refreshResult.access_token;

              const retry = await this.requestReport(`https://analyticsdata.googleapis.com/v1beta/properties/${normalizedPropertyId}:runReport`, {
                method: 'POST',
                signal: this.requestAbortSignal(),
                headers: {
                  'Authorization': `Bearer ${accessToken}`,
                  'Content-Type': 'application/json',
                },
                body: JSON.stringify(requestBody),
              });
              if (!retry.ok) {
                const retryText = await retry.text();
                throw new Error(`GA4 API Error: ${retryText}`);
              }
              return completeReportRows(await retry.json(), requestBody);
            } catch (refreshError: any) {
              if (refreshError?.code === 'GA4_DATA_QUALITY_UNAVAILABLE') throw refreshError;
              if (refreshError?.isPaginationIncomplete || refreshError?.code === 'GA4_TRANSIENT_ERROR' || refreshError?.code === 'GA4_CURRENCY_UNVERIFIED' || refreshError?.name === 'TimeoutError' || refreshError?.name === 'AbortError') {
                throw refreshError;
              }
              const authFailure = String(refreshError?.oauthError || refreshError?.message || '').toLowerCase();
              if (!['invalid_grant', 'invalid_client', 'unauthorized_client', '401', 'unauthenticated', 'invalid authentication credentials']
                .some(value => authFailure.includes(value))) throw refreshError;
              const autoRefreshError = new Error('AUTO_REFRESH_NEEDED');
              (autoRefreshError as any).isAutoRefreshNeeded = true;
              throw autoRefreshError;
            }
          }

          const tokenExpiredError = new Error('TOKEN_EXPIRED');
          (tokenExpiredError as any).isTokenExpired = true;
          throw tokenExpiredError;
        }

        throw new Error(`GA4 API Error: ${errorText}`);
      }
      return completeReportRows(await response.json(), requestBody);
    };

    const sessionScopedFull = [
      { name: 'date' },
      { name: 'sessionDefaultChannelGroup' },
      { name: 'sessionSource' },
      { name: 'sessionMedium' },
      { name: 'sessionCampaignName' },
      { name: 'deviceCategory' },
      { name: 'country' },
    ];
    const sessionScopedNoCampaign = [
      { name: 'date' },
      { name: 'sessionDefaultChannelGroup' },
      { name: 'sessionSource' },
      { name: 'sessionMedium' },
      { name: 'deviceCategory' },
      { name: 'country' },
    ];
    const sessionScopedCore = [
      { name: 'date' },
      { name: 'sessionDefaultChannelGroup' },
      { name: 'sessionSource' },
      { name: 'sessionMedium' },
    ];

    // Fallback dimension names (some properties expose these without the `session*` prefix).
    const legacyFull = [
      { name: 'date' },
      { name: 'defaultChannelGroup' },
      { name: 'source' },
      { name: 'medium' },
      { name: 'campaignName' },
      { name: 'deviceCategory' },
      { name: 'country' },
    ];
    const legacyNoCampaign = [
      { name: 'date' },
      { name: 'defaultChannelGroup' },
      { name: 'source' },
      { name: 'medium' },
      { name: 'deviceCategory' },
      { name: 'country' },
    ];
    const legacyCore = [
      { name: 'date' },
      { name: 'defaultChannelGroup' },
      { name: 'source' },
      { name: 'medium' },
    ];

    // First-user acquisition dimensions (often populated even when session-scoped dims appear as (not set)).
    // Not all properties expose all of these, so we attempt them opportunistically.
    const firstUserFull = [
      { name: 'date' },
      { name: 'firstUserDefaultChannelGroup' },
      { name: 'firstUserSource' },
      { name: 'firstUserMedium' },
      { name: 'firstUserCampaignName' },
      { name: 'deviceCategory' },
      { name: 'country' },
    ];
    const firstUserNoCampaign = [
      { name: 'date' },
      { name: 'firstUserDefaultChannelGroup' },
      { name: 'firstUserSource' },
      { name: 'firstUserMedium' },
      { name: 'deviceCategory' },
      { name: 'country' },
    ];
    const firstUserCore = [
      { name: 'date' },
      { name: 'firstUserDefaultChannelGroup' },
      { name: 'firstUserSource' },
      { name: 'firstUserMedium' },
    ];
    const pageLocationCore = [
      { name: 'date' },
      { name: 'pageLocation' },
    ];
    const pageLocationCampaignFilter = this.buildUtmCampaignPageLocationFilter(campaignFilter);

    const chooseCampaignFilterDim = (dims: Array<{ name: string }>) => {
      const names = dims.map((d) => String(d?.name || ''));
      if (names.some((n) => n.startsWith('session'))) return 'sessionCampaignName' as const;
      if (names.some((n) => n.startsWith('firstUser'))) return 'firstUserCampaignName' as const;
      return 'campaignName' as const;
    };

    const fetchWithRevenueFallback = async (dimensions: Array<{ name: string }>, scopeFilter?: any, endDateOverride: string = endDate || 'yesterday') => {
      const preferredCampaignDim = chooseCampaignFilterDim(dimensions);
      try {
        return { data: await fetchReport('totalRevenue', dimensions, preferredCampaignDim, scopeFilter, endDateOverride), revenueMetric: 'totalRevenue' as const };
      } catch (e: any) {
        const msg = String(e?.message || '');
        // Some properties may not support totalRevenue; retry with purchaseRevenue.
        if (msg.toLowerCase().includes('totalrevenue')) {
          return { data: await fetchReport('purchaseRevenue', dimensions, preferredCampaignDim, scopeFilter, endDateOverride), revenueMetric: 'purchaseRevenue' as const };
        }
        throw e;
      }
    };

    const dimensionCandidates: Array<{ name: string; dims: Array<{ name: string }> }> = [
      { name: 'sessionScopedFull', dims: sessionScopedFull },
      { name: 'sessionScopedNoCampaign', dims: sessionScopedNoCampaign },
      { name: 'sessionScopedCore', dims: sessionScopedCore },
      { name: 'legacyFull', dims: legacyFull },
      { name: 'legacyNoCampaign', dims: legacyNoCampaign },
      { name: 'legacyCore', dims: legacyCore },
      { name: 'firstUserFull', dims: firstUserFull },
      { name: 'firstUserNoCampaign', dims: firstUserNoCampaign },
      { name: 'firstUserCore', dims: firstUserCore },
    ];

    let chosenDims: Array<{ name: string }> = sessionScopedFull;
    let chosenRevenueMetric: string = 'totalRevenue';
    let data: any = null;

    const indexOfAny = (dimsNames: string[], candidates: string[]) => {
      const set = new Set(candidates);
      return dimsNames.findIndex((n) => set.has(String(n || '')));
    };

    const getDim = (dimValues: any[], idx: number) => (idx >= 0 ? String(dimValues?.[idx]?.value ?? '') : '');
    const reportMetricTotal = (report: any, metricIndex: number) => {
      const aggregate = Number(report?.totals?.[0]?.metricValues?.[metricIndex]?.value);
      if (Number.isFinite(aggregate)) return aggregate;
      return (Array.isArray(report?.rows) ? report.rows : []).reduce(
        (sum: number, row: any) => sum + (Number(row?.metricValues?.[metricIndex]?.value) || 0),
        0,
      );
    };
    const reportMetricRowSum = (report: any, metricIndex: number) =>
      (Array.isArray(report?.rows) ? report.rows : []).reduce(
        (sum: number, row: any) => sum + (Number(row?.metricValues?.[metricIndex]?.value) || 0),
        0,
      );
    const reportMetricWeightedRate = (report: any, rateIndex: number, weightIndex = 0) => {
      let totalWeight = 0;
      let weightedRate = 0;
      for (const row of Array.isArray(report?.rows) ? report.rows : []) {
        const weight = Number(row?.metricValues?.[weightIndex]?.value) || 0;
        const rate = Number(row?.metricValues?.[rateIndex]?.value);
        if (weight > 0 && (!Number.isFinite(rate) || rate < 0 || rate > 1)) return Number.NaN;
        totalWeight += weight;
        weightedRate += weight * (Number.isFinite(rate) ? rate : 0);
      }
      return totalWeight > 0 ? weightedRate / totalWeight : 0;
    };

    const isUninformativeRow = (dimValues: any[], dimsNames: string[]) => {
      // Heuristic: if acquisition fields are all "(not set)" / "Unassigned", treat as uninformative.
      // IMPORTANT: Use dimension-name lookup (not fixed indexes) because candidate dimension sets differ.
      const idxChannel = indexOfAny(dimsNames, ['sessionDefaultChannelGroup', 'defaultChannelGroup', 'firstUserDefaultChannelGroup']);
      const idxSource = indexOfAny(dimsNames, ['sessionSource', 'source', 'firstUserSource']);
      const idxMedium = indexOfAny(dimsNames, ['sessionMedium', 'medium', 'firstUserMedium']);
      const idxCampaign = indexOfAny(dimsNames, ['sessionCampaignName', 'campaignName', 'firstUserCampaignName']);

      const channel = getDim(dimValues, idxChannel);
      const source = getDim(dimValues, idxSource);
      const medium = getDim(dimValues, idxMedium);
      const campaign = getDim(dimValues, idxCampaign);

      const isNotSet = (v: string) => {
        const s = v.trim().toLowerCase();
        return s === '(not set)' || s === '(not provided)' || s === '' || s === 'null';
      };
      const isUnassigned = (v: string) => v.trim().toLowerCase() === 'unassigned';

      const hasSource = !isNotSet(source);
      const hasMedium = !isNotSet(medium);
      const hasCampaign = !isNotSet(campaign);
      const hasChannel = !isUnassigned(channel) && !isNotSet(channel);

      // If none are present, it's uninformative.
      return !(hasSource || hasMedium || hasCampaign || hasChannel);
    };

    let lastError: any = null;
    for (const candidate of dimensionCandidates) {
      try {
        const result = await fetchWithRevenueFallback(candidate.dims);
        const d = result.data;
        const rowsArr = Array.isArray(d?.rows) ? d.rows : [];
        const rowCount = rowsArr.length;

        // If we got rows but they're all "Unassigned/(not set)", keep trying other dimension sets.
        const dimsNames = candidate.dims.map((x) => x.name);
        const hasAnyInformative = rowsArr.some((r: any) => !isUninformativeRow(r?.dimensionValues || [], dimsNames));

        if (rowCount > 0 && hasAnyInformative) {
          data = d;
          chosenDims = candidate.dims;
          chosenRevenueMetric = result.revenueMetric;
          break;
        }

        // Keep last attempt for debugging if all are empty/uninformative
        data = d;
        chosenDims = candidate.dims;
        chosenRevenueMetric = result.revenueMetric;
      } catch (e: any) {
        if (e?.code === 'GA4_DATA_QUALITY_UNAVAILABLE') throw e;
        if (e?.isPaginationIncomplete || e?.isTokenExpired || e?.isAutoRefreshNeeded || e?.code === 'GA4_TRANSIENT_ERROR' || e?.code === 'GA4_CURRENCY_UNVERIFIED' || e?.name === 'TimeoutError' || e?.name === 'AbortError' ||
            (preferOverviewCampaignTotals && /sessionKeyEventRate|RESOURCE_EXHAUSTED|"code": 429/i.test(String(e?.message || '')))) {
          throw e;
        }
        // Dimension/metric incompatibility, unknown dimensions, or other GA4 API errors.
        // Try the next candidate instead of failing the whole endpoint.
        lastError = e;
        continue;
      }
    }

    if (!data && lastError) {
      throw lastError;
    }

    let overviewCampaignAttribution: Record<string, string | number | boolean> | undefined;
    if (preferOverviewCampaignTotals && pageLocationCampaignFilter) {
      const standardSessions = reportMetricTotal(data, 0);
      const standardConversions = reportMetricTotal(data, 2);
      const standardRevenue = reportMetricTotal(data, 3);
      const exactPageLocationScope = await fetchWithRevenueFallback([{ name: 'date' }], pageLocationCampaignFilter);
      const exactPageLocationConversions = reportMetricTotal(exactPageLocationScope.data, 2);
      const exactPageLocationRevenue = reportMetricTotal(exactPageLocationScope.data, 3);
      const useExactPageLocationFinancials = exactPageLocationConversions !== 0 || exactPageLocationRevenue !== 0;
      const combinedCampaignFinancial = useExactPageLocationFinancials
        ? await fetchWithRevenueFallback([{ name: 'date' }], this.buildCampaignDimensionFilter(campaignFilter, 'campaignName'))
        : null;
      if (combinedCampaignFinancial && combinedCampaignFinancial.revenueMetric !== exactPageLocationScope.revenueMetric) {
        throw new Error('GA4_OVERVIEW_REVENUE_METRIC_MISMATCH');
      }
      const selectedCampaignNames = this.normalizeCampaignFilter(campaignFilter);
      const expectedSupplementedFinancials = combinedCampaignFinancial
        ? this.mergeDailyConversionRevenueTotals(exactPageLocationScope.data, combinedCampaignFinancial.data, 2, 3, 2, 3)
        : null;
      const combinedPageLocationByDate = new Map(
        (Array.isArray(exactPageLocationScope.data?.rows) ? exactPageLocationScope.data.rows : [])
          .map((row: any) => [String(row?.dimensionValues?.[0]?.value || ''), row] as const),
      );
      const rebuiltRows: any[] = [];
      let rebuiltRevenueMetric = chosenRevenueMetric;
      for (const campaignName of selectedCampaignNames) {
        const exactPageLocationFilter = this.buildExactUtmCampaignPageLocationFilter(campaignName);
        const exactPageLocation = useExactPageLocationFinancials
          ? await fetchWithRevenueFallback([{ name: 'date' }], exactPageLocationFilter)
          : null;
        const capturedCampaign = capturedTraffic?.campaigns.find((item) => item.name === campaignName);
        const traffic = capturedCampaign || exactPageLocation?.data || await fetchReport(
          'totalRevenue', [{ name: 'date' }], undefined, exactPageLocationFilter, endDate || 'yesterday',
          [{ name: 'sessions' }, { name: 'totalUsers' }, { name: 'engagedSessions' }, { name: 'sessionKeyEventRate' }],
        );
        const financial = await fetchWithRevenueFallback(
          exactPageLocation ? [{ name: 'date' }] : [{ name: 'campaignName' }],
          this.buildCampaignDimensionFilter(campaignName, 'campaignName'),
        );
        if (exactPageLocation && financial.revenueMetric !== exactPageLocation.revenueMetric) {
          throw new Error('GA4_OVERVIEW_REVENUE_METRIC_MISMATCH');
        }
        const supplementedFinancials = exactPageLocation
          ? (Array.isArray(financial.data?.rows) ? financial.data.rows : []).reduce((totals: { conversions: number; revenue: number }, row: any) => {
              const combinedRow: any = combinedPageLocationByDate.get(String(row?.dimensionValues?.[0]?.value || ''));
              if (!combinedRow) return totals;
              if (!(Number.parseFloat(String(combinedRow?.metricValues?.[2]?.value || '0')) || 0)) {
                totals.conversions += Number.parseFloat(String(row?.metricValues?.[2]?.value || '0')) || 0;
              }
              if (!(Number.parseFloat(String(combinedRow?.metricValues?.[3]?.value || '0')) || 0)) {
                totals.revenue += Number.parseFloat(String(row?.metricValues?.[3]?.value || '0')) || 0;
              }
              return totals;
            }, {
              conversions: reportMetricRowSum(exactPageLocation.data, 2),
              revenue: reportMetricRowSum(exactPageLocation.data, 3),
            })
          : null;
        rebuiltRevenueMetric = financial.revenueMetric;
        rebuiltRows.push({
          dimensionValues: [{ value: campaignName }],
          metricValues: [
            { value: String(reportMetricRowSum(traffic, 0)) },
            { value: String(reportMetricRowSum(traffic, 1)) },
            { value: String(supplementedFinancials?.conversions ?? reportMetricTotal(financial.data, 2)) },
            { value: String(supplementedFinancials?.revenue ?? reportMetricTotal(financial.data, 3)) },
            { value: String(reportMetricRowSum(traffic, !capturedCampaign && exactPageLocation ? 4 : 2)) },
            { value: String(reportMetricWeightedRate(traffic, !capturedCampaign && exactPageLocation ? 5 : 3)) },
          ],
        });
      }
      const rebuiltTotals = [0, 0, 0, 0, 0];
      for (const row of rebuiltRows) {
        row.metricValues.slice(0, 5).forEach((metric: any, index: number) => {
          rebuiltTotals[index] += Number(metric?.value) || 0;
        });
      }
      const expectedConversions = expectedSupplementedFinancials?.conversions ?? standardConversions;
      const expectedRevenue = expectedSupplementedFinancials?.revenue ?? standardRevenue;
      const revenueRoundingAdjustment = Number((expectedRevenue - rebuiltTotals[3]).toFixed(2));
      if (conversionCreditsMatch(rebuiltTotals[2], expectedConversions, Math.max(1, rebuiltRows.length)) && rebuiltRows.length > 0 && Math.abs(revenueRoundingAdjustment) <= 0.05) {
        rebuiltRows[0].metricValues[3].value = String(Number(rebuiltRows[0].metricValues[3].value || 0) + revenueRoundingAdjustment);
        rebuiltTotals[3] += revenueRoundingAdjustment;
      }
      overviewCampaignAttribution = {
        attempted: true,
        selected: false,
        standardSessions,
        rebuiltSessions: rebuiltTotals[0],
        standardConversions,
        rebuiltConversions: rebuiltTotals[2],
        standardRevenue: Number(standardRevenue.toFixed(2)),
        rebuiltRevenue: Number(rebuiltTotals[3].toFixed(2)),
      };
      // A verified full-window daily capture remains authoritative if a later report advances.
      if (rebuiltTotals[0] > standardSessions || (capturedTraffic && rebuiltTotals[0] > 0)) {
        if (!conversionCreditsMatch(rebuiltTotals[2], expectedConversions, Math.max(1, rebuiltRows.length)) || Math.abs(rebuiltTotals[3] - expectedRevenue) >= 0.01) {
          throw new Error('GA4_OVERVIEW_CAMPAIGN_ATTRIBUTION_UNVERIFIED');
        }
        data = {
          rows: rebuiltRows,
          rowCount: rebuiltRows.length,
          totals: [{ metricValues: rebuiltTotals.map((value) => ({ value: String(value) })) }],
        };
        chosenDims = [{ name: 'campaignName' }];
        chosenRevenueMetric = rebuiltRevenueMetric;
        overviewCampaignAttribution.selected = true;
      }
    }

    let insightsLandingCoverage: Record<string, string | number | boolean> | undefined;
    if (preferLandingUtmCoverage && pageLocationCampaignFilter) {
      insightsLandingCoverage = { attempted: true, selected: false, reason: 'not-evaluated' };
      try {
        const landingData = await fetchReport(
          'totalRevenue',
          pageLocationCore,
          undefined,
          pageLocationCampaignFilter,
          endDate || 'yesterday',
          [{ name: 'sessions' }, { name: 'totalUsers' }, { name: 'engagedSessions' }],
        );
        const standardDimNames = chosenDims.map((item) => item.name);
        const standardDateIndex = indexOfAny(standardDimNames, ['date']);
        const standardSourceIndex = indexOfAny(standardDimNames, ['sessionSource', 'source', 'firstUserSource']);
        const standardMediumIndex = indexOfAny(standardDimNames, ['sessionMedium', 'medium', 'firstUserMedium']);
        const conversionByKey = new Map<string, { conversions: number; revenue: number }>();
        const keyFor = (date: string, source: string, medium: string) =>
          [date, source, medium].map((value) => String(value || '').trim().toLowerCase()).join('|');
        for (const row of Array.isArray(data?.rows) ? data.rows : []) {
          const dims = Array.isArray(row?.dimensionValues) ? row.dimensionValues : [];
          const metrics = Array.isArray(row?.metricValues) ? row.metricValues : [];
          const key = keyFor(getDim(dims, standardDateIndex), getDim(dims, standardSourceIndex), getDim(dims, standardMediumIndex));
          const current = conversionByKey.get(key) || { conversions: 0, revenue: 0 };
          conversionByKey.set(key, {
            conversions: current.conversions + (Number(metrics[2]?.value) || 0),
            revenue: current.revenue + (Number(metrics[3]?.value) || 0),
          });
        }
        const channelsByKey = new Map<string, { source: string; medium: string; campaign: string }>();
        for (const row of Array.isArray(landingData?.rows) ? landingData.rows : []) {
          const landingPage = String(row?.dimensionValues?.[1]?.value || '');
          const source = this.extractUrlSearchParam(landingPage, 'utm_source');
          const medium = this.extractUrlSearchParam(landingPage, 'utm_medium');
          const campaign = this.extractUrlSearchParam(landingPage, 'utm_campaign');
          if (source && medium) channelsByKey.set(keyFor('', source, medium), { source, medium, campaign });
        }
        const utmValueExpression = (param: string, value: string) => {
          const encoded = encodeURIComponent(value);
          const plusEncoded = encoded.replace(/%20/g, '+');
          const escapeRegex = (candidate: string) => candidate.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
          const expressions = Array.from(new Set([value, encoded, plusEncoded])).map((candidate) => ({
            filter: {
              fieldName: 'pageLocation',
              stringFilter: { matchType: 'FULL_REGEXP', value: `.*[?&]utm_${param}=${escapeRegex(candidate)}(?:[&#].*)?$`, caseSensitive: false },
            },
          }));
          return expressions.length === 1 ? expressions[0] : { orGroup: { expressions } };
        };
        const channelReports = await Promise.all(Array.from(channelsByKey.values()).map(async (channel) => ({
          channel,
          report: await fetchReport(
            'totalRevenue',
            [{ name: 'date' }],
            undefined,
            { dimensionFilter: { andGroup: { expressions: [
              pageLocationCampaignFilter.dimensionFilter,
              utmValueExpression('source', channel.source),
              utmValueExpression('medium', channel.medium),
            ] } } },
            endDate || 'yesterday',
            [{ name: 'sessions' }, { name: 'totalUsers' }, { name: 'engagedSessions' }],
          ),
        })));
        const trafficByKey = new Map<string, { date: string; source: string; medium: string; campaign: string; sessions: number; users: number; engagedSessions: number }>();
        for (const { channel, report } of channelReports) {
          for (const row of Array.isArray(report?.rows) ? report.rows : []) {
            const date = String(row?.dimensionValues?.[0]?.value || '');
            const key = keyFor(date, channel.source, channel.medium);
            trafficByKey.set(key, {
              date,
              ...channel,
              sessions: Number(row?.metricValues?.[0]?.value) || 0,
              users: Number(row?.metricValues?.[1]?.value) || 0,
              engagedSessions: Number(row?.metricValues?.[2]?.value) || 0,
            });
          }
        }
        const mergedRows = Array.from(trafficByKey.entries()).map(([key, row]) => {
          const conversion = conversionByKey.get(key) || { conversions: 0, revenue: 0 };
          const syntheticLandingPage = `/?utm_source=${encodeURIComponent(row.source)}&utm_medium=${encodeURIComponent(row.medium)}&utm_campaign=${encodeURIComponent(row.campaign)}`;
          return {
            dimensionValues: [{ value: row.date }, { value: syntheticLandingPage }],
            metricValues: [
              { value: String(row.sessions) },
              { value: String(row.users) },
              { value: String(conversion.conversions) },
              { value: String(conversion.revenue) },
              { value: String(row.engagedSessions) },
            ],
          };
        });
        const landingSessions = reportMetricTotal(landingData, 0);
        const landingUsers = reportMetricTotal(landingData, 1);
        const landingEngagedSessions = reportMetricTotal(landingData, 2);
        const standardConversions = reportMetricTotal(data, 2);
        const standardRevenue = reportMetricTotal(data, 3);
        const rowSessions = mergedRows.reduce((sum, row) => sum + (Number(row.metricValues[0].value) || 0), 0);
        const rowConversions = mergedRows.reduce((sum, row) => sum + (Number(row.metricValues[2].value) || 0), 0);
        const rowRevenue = mergedRows.reduce((sum, row) => sum + (Number(row.metricValues[3].value) || 0), 0);
        const standardSessions = reportMetricTotal(data, 0);
        insightsLandingCoverage = {
          attempted: true,
          selected: false,
          reason: mergedRows.length === 0 ? 'no-traffic-rows'
            : landingSessions <= standardSessions ? 'no-coverage-gain'
            : rowSessions <= standardSessions ? 'no-channel-coverage-gain'
            : rowConversions !== standardConversions ? 'conversion-total-mismatch'
            : Math.abs(rowRevenue - standardRevenue) >= 0.01 ? 'revenue-total-mismatch'
            : 'eligible',
          standardSessions,
          landingSessions,
          rowSessions,
          standardConversions,
          rowConversions,
          standardRevenue: Number(standardRevenue.toFixed(2)),
          rowRevenue: Number(rowRevenue.toFixed(2)),
        };
        if (mergedRows.length > 0 && landingSessions > standardSessions &&
            rowSessions > standardSessions && rowConversions === standardConversions &&
            Math.abs(rowRevenue - standardRevenue) < 0.01) {
          data = {
            ...landingData,
            rows: mergedRows,
            rowCount: mergedRows.length,
            totals: [{ metricValues: [
              { value: String(rowSessions) },
              { value: String(landingUsers) },
              { value: String(standardConversions) },
              { value: String(standardRevenue) },
              { value: String(landingEngagedSessions) },
            ] }],
          };
          chosenDims = pageLocationCore;
          insightsLandingCoverage.selected = true;
          insightsLandingCoverage.reason = 'selected';
        }
      } catch (error: any) {
        if (error?.code === 'GA4_DATA_QUALITY_UNAVAILABLE') throw error;
        if (error?.isPaginationIncomplete || error?.isTokenExpired || error?.isAutoRefreshNeeded || error?.code === 'GA4_TRANSIENT_ERROR' || error?.name === 'TimeoutError' || error?.name === 'AbortError') throw error;
        insightsLandingCoverage = {
          attempted: true,
          selected: false,
          reason: 'provider-error',
          error: String(error?.message || error || 'unknown').slice(0, 300),
        };
      }
    }

    if (pageLocationCampaignFilter) {
      const currentRows = Array.isArray(data?.rows) ? data.rows : [];
      if (currentRows.length === 0) {
        try {
          const result = await fetchWithRevenueFallback(pageLocationCore, pageLocationCampaignFilter);
          const rowsArr = Array.isArray(result.data?.rows) ? result.data.rows : [];
          if (rowsArr.length > 0) {
            data = result.data;
            chosenDims = pageLocationCore;
            chosenRevenueMetric = result.revenueMetric;
          }
        } catch (error: any) {
          if (error?.code === 'GA4_DATA_QUALITY_UNAVAILABLE') throw error;
          if (error?.isPaginationIncomplete || error?.isTokenExpired || error?.isAutoRefreshNeeded || error?.code === 'GA4_TRANSIENT_ERROR' || error?.name === 'TimeoutError' || error?.name === 'AbortError') {
            throw error;
          }
          // Keep the original empty result if the URL fallback is not compatible for this property.
        }
      }
    }

    const rows: any[] = [];
    let totalSessionsRaw = 0;
    let totalUsers = 0;
    let totalConversions = 0;
    let totalRevenue = 0;
    let totalEngagedSessions = 0;

    const fmtDate = (yyyymmdd: string) => {
      const s = String(yyyymmdd || '');
      if (s.length === 8) return `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}`;
      return s;
    };

    const chosenDimNames = chosenDims.map((d: any) => String(d?.name || ''));
    const idxDate = indexOfAny(chosenDimNames, ['date']);
    const idxChannel = indexOfAny(chosenDimNames, ['sessionDefaultChannelGroup', 'defaultChannelGroup', 'firstUserDefaultChannelGroup']);
    const idxSource = indexOfAny(chosenDimNames, ['sessionSource', 'source', 'firstUserSource']);
    const idxMedium = indexOfAny(chosenDimNames, ['sessionMedium', 'medium', 'firstUserMedium']);
    const idxCampaign = indexOfAny(chosenDimNames, ['sessionCampaignName', 'campaignName', 'firstUserCampaignName']);
    const idxDevice = indexOfAny(chosenDimNames, ['deviceCategory']);
    const idxCountry = indexOfAny(chosenDimNames, ['country']);
    const idxPageLocation = indexOfAny(chosenDimNames, ['pageLocation', 'landingPagePlusQueryString']);

    for (const row of Array.isArray(data?.rows) ? data.rows : []) {
      const dims = Array.isArray(row?.dimensionValues) ? row.dimensionValues : [];
      const mets = Array.isArray(row?.metricValues) ? row.metricValues : [];
      const sessionsRaw = Number.parseInt(mets[0]?.value || '0', 10) || 0;
      const sessionKeyEventRate = Number(mets[5]?.value);
      if (preferOverviewCampaignTotals && sessionsRaw > 0 && (!Number.isFinite(sessionKeyEventRate) || sessionKeyEventRate < 0 || sessionKeyEventRate > 1 || mets[5]?.value == null || mets[5]?.value === '')) {
        throw new Error('GA4_SESSION_KEY_EVENT_RATE_UNVERIFIED');
      }
      const pageLocation = getDim(dims, idxPageLocation);

      const d = {
        date: fmtDate(getDim(dims, idxDate)),
        channel: getDim(dims, idxChannel),
        source: getDim(dims, idxSource) || this.extractUrlSearchParam(pageLocation, 'utm_source'),
        medium: getDim(dims, idxMedium) || this.extractUrlSearchParam(pageLocation, 'utm_medium'),
        campaign: getDim(dims, idxCampaign) || this.extractUrlSearchParam(pageLocation, 'utm_campaign'),
        device: getDim(dims, idxDevice),
        country: getDim(dims, idxCountry),
        sessions: sessionsRaw,
        sessionsRaw,
        users: Number.parseInt(mets[1]?.value || '0', 10) || 0,
        conversions: Number.parseFloat(mets[2]?.value || '0') || 0,
        revenue: Number.parseFloat(mets[3]?.value || '0') || 0,
        engagedSessions: Number.parseInt(mets[4]?.value || '0', 10) || 0,
        ...(preferOverviewCampaignTotals ? { sessionKeyEventRate: sessionsRaw > 0 ? sessionKeyEventRate : 0 } : {}),
      };

      // IMPORTANT: sessions must reflect GA4 sessions exactly.
      // Do NOT derive sessions from users; that produces misleading KPIs (e.g., Users == Sessions).

      totalSessionsRaw += d.sessionsRaw;
      totalUsers += d.users;
      totalConversions += d.conversions;
      totalRevenue += d.revenue;
      totalEngagedSessions += d.engagedSessions;
      rows.push(d);
    }

    const aggregateMetricValues = Array.isArray(data?.totals) && Array.isArray(data.totals[0]?.metricValues)
      ? data.totals[0].metricValues
      : [];
    const hasAggregateTotals = aggregateMetricValues.length >= 5;
    const totalSessions = hasAggregateTotals ? Number.parseInt(aggregateMetricValues[0]?.value || '0', 10) || 0 : totalSessionsRaw;
    const resolvedUsers = hasAggregateTotals ? Number.parseInt(aggregateMetricValues[1]?.value || '0', 10) || 0 : totalUsers;
    const resolvedConversions = hasAggregateTotals ? Number.parseFloat(aggregateMetricValues[2]?.value || '0') || 0 : totalConversions;
    const resolvedRevenue = hasAggregateTotals ? Number.parseFloat(aggregateMetricValues[3]?.value || '0') || 0 : totalRevenue;
    const resolvedEngagedSessions = hasAggregateTotals ? Number.parseInt(aggregateMetricValues[4]?.value || '0', 10) || 0 : totalEngagedSessions;

    const distinctUsers = preferOverviewCampaignTotals && this.normalizeCampaignFilter(campaignFilter).length > 0 && /^\d{4}-\d{2}-\d{2}$/.test(dateRange) && endDate
      ? await this.getDistinctUsersWithToken(normalizedPropertyId, accessToken, dateRange, endDate, campaignFilter, overviewDailyTraffic?.primaryScope, true, overviewDailyTraffic?.rollingUsersStartDate)
      : undefined;
    const unitsSold = preferOverviewCampaignTotals && overviewDailyTraffic?.campaignId === campaignId && endDate
      ? await this.getCampaignUnitsSoldWithToken(campaignId, normalizedPropertyId, accessToken, dateRange, endDate, campaignFilter)
      : undefined;
    return {
      rows,
      totals: {
        sessions: distinctUsers?.sessions ?? totalSessions,
        sessionsRaw: distinctUsers?.sessions ?? totalSessions,
        users: distinctUsers?.total ?? resolvedUsers,
        conversions: resolvedConversions,
        revenue: Number(resolvedRevenue.toFixed(2)),
        engagedSessions: distinctUsers?.engagedSessions ?? resolvedEngagedSessions,
        engagementRate: distinctUsers?.engagementRate ?? (totalSessions > 0 ? resolvedEngagedSessions / totalSessions : 0),
      },
      meta: {
        propertyId: normalizedPropertyId,
        revenueMetric: chosenRevenueMetric,
        dimensions: chosenDims.map((d: any) => d.name),
        rowCount: rows.length,
        sessionsDerivedFromUsers: false,
        ...(requestedCurrencyCode ? { currencyCode: requestedCurrencyCode } : {}),
        ...(overviewCampaignAttribution ? { overviewCampaignAttribution } : {}),
        ...(insightsLandingCoverage ? { insightsLandingCoverage } : {}),
        ...(distinctUsers ? { distinctUsers, dailySessions: totalSessions } : {}),
        ...(unitsSold ? { unitsSold } : {}),
      },
    };
  }

  /**
   * Fetch unique GA4 campaign values (campaignName) for a property so the UI can let the user
   * choose which GA4 campaign a MetricMind campaign should track.
   */
  async getCampaignValues(
    campaignId: string,
    storage: any,
    dateRange = '30daysAgo',
    propertyId?: string,
    limit: number = 50,
    allowPartialDiscovery = false
  ): Promise<{ propertyId: string; campaigns: Array<{ name: string; users: number }>; discoveryComplete?: false }> {
    const connection = await storage.getGA4Connection(campaignId, propertyId);
    if (!connection) throw new Error('NO_GA4_CONNECTION');

    const normalizedPropertyId = this.normalizeGA4PropertyId(connection.propertyId);
    if (!connection.accessToken) {
      const tokenExpiredError = new Error('TOKEN_EXPIRED');
      (tokenExpiredError as any).isTokenExpired = true;
      throw tokenExpiredError;
    }

    const isCampaignPlaceholder = (value: string) => {
      const normalized = String(value || '').trim().toLowerCase();
      return !normalized || ['(not set)', '(direct)', '(none)', '(not provided)', 'not set', 'direct', 'none', 'unassigned'].includes(normalized);
    };

    type CampaignDimensionName =
      | 'campaignName'
      | 'sessionCampaignName'
      | 'firstUserCampaignName'
      | 'sessionManualCampaignName'
      | 'firstUserManualCampaignName'
      | 'manualCampaignName';

    const campaignDimensions: CampaignDimensionName[] = [
      'sessionCampaignName',
      'sessionManualCampaignName',
      'campaignName',
      'firstUserCampaignName',
      'firstUserManualCampaignName',
      'manualCampaignName',
    ];

    const signal = this.requestAbortSignal();
    let requestCount = 0;
    let successfulReports = 0;
    let discoveryComplete = true;
    const runRows = async (accessToken: string, dimensionName: string, reportSignal = signal) => {
      const rows: any[] = [];
      const pageSize = Number.isFinite(limit) ? Math.min(Math.max(Math.floor(limit), 1), 200) : 200;
      let expectedCount: number | undefined;
      const seenValues = new Set<string>();
      do {
        if (++requestCount > 200) throw new Error('GA4_CAMPAIGN_DISCOVERY_LIMIT_REACHED');
        const retryPrimary = allowPartialDiscovery && dimensionName !== 'pageLocation';
        let attempt = 0;
        const readPage = async () => {
          attempt++;
          const startedAt = Date.now();
          const pageSignal = retryPrimary && attempt === 1 ? AbortSignal.any([reportSignal, AbortSignal.timeout(30_000)]) : reportSignal;
          try {
            const resp = await this.requestReport(`https://analyticsdata.googleapis.com/v1beta/properties/${normalizedPropertyId}:runReport`, {
              method: 'POST', headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
              signal: pageSignal,
              body: JSON.stringify({ dateRanges: [{ startDate: dateRange, endDate: 'today' }],
                dimensions: [{ name: dimensionName }], metrics: [{ name: 'totalUsers' }],
                orderBys: [{ dimension: { dimensionName, orderType: 'ALPHANUMERIC' } }],
                limit: pageSize, offset: rows.length }),
            });
            console.info('[GA4 Campaign Discovery]', JSON.stringify({ campaignId, propertyId: normalizedPropertyId, dimension: dimensionName, offset: rows.length, attempt, status: resp.status, elapsedMs: Date.now() - startedAt }));
            return resp;
          } catch (error: any) {
            console.warn('[GA4 Campaign Discovery]', JSON.stringify({ campaignId, propertyId: normalizedPropertyId, dimension: dimensionName, offset: rows.length, attempt, outcome: error?.name === 'TimeoutError' ? 'timeout' : 'failed', elapsedMs: Date.now() - startedAt }));
            throw error;
          }
        };
        const resp = retryPrimary ? await retryWithBackoff(readPage, {
          maxAttempts: 2, initialDelayMs: 500, maxDelayMs: 500, signal: reportSignal,
          shouldRetry: error => !reportSignal.aborted && error?.name === 'TimeoutError',
        }) : await readPage();
        if (!resp.ok) throw Object.assign(new Error(`GA4 API Error: ${await resp.text()}`), { status: resp.status });
        const json = await resp.json();
        const page = Array.isArray(json?.rows) ? json.rows : [];
        const count = Number(json?.rowCount ?? (page.length === 0 ? 0 : NaN));
        if (!Number.isInteger(count) || count < 0 || (expectedCount !== undefined && count !== expectedCount)) throw new Error('GA4_CAMPAIGN_DISCOVERY_INCOMPLETE');
        expectedCount = count;
        if (count > 40_000) throw new Error('GA4_CAMPAIGN_DISCOVERY_LIMIT_REACHED');
        if ((!page.length && rows.length < count) || page.length > pageSize || rows.length + page.length > count) throw new Error('GA4_CAMPAIGN_DISCOVERY_INCOMPLETE');
        for (const row of page) {
          const value = row?.dimensionValues?.[0]?.value;
          const users = Number(row?.metricValues?.[0]?.value);
          if (typeof value !== 'string' || seenValues.has(value) || !Number.isFinite(users) || users < 0) throw new Error('GA4_CAMPAIGN_DISCOVERY_INCOMPLETE');
          seenValues.add(value);
          rows.push(row);
        }
      } while (rows.length < expectedCount!);
      successfulReports++;
      return rows;
    };

    const run = async (accessToken: string, dimensionName: CampaignDimensionName) => {
      const rows = await runRows(accessToken, dimensionName);
      const campaigns: Array<{ name: string; users: number }> = [];
      for (const r of rows) {
        const name = String(r?.dimensionValues?.[0]?.value || '').trim();
        const users = parseInt(String(r?.metricValues?.[0]?.value || '0'), 10) || 0;
        if (isCampaignPlaceholder(name)) continue;
        campaigns.push({ name, users });
      }
      return campaigns;
    };

    const extractUtmCampaign = (value: string) => {
      const raw = String(value || '').trim();
      if (!raw) return '';
      try {
        const url = raw.startsWith('/') ? new URL(raw, 'https://example.invalid') : new URL(raw);
        return String(url.searchParams.get('utm_campaign') || '').trim();
      } catch {
        return '';
      }
    };

    const runPageLocationCampaigns = async (accessToken: string, reportSignal = signal) => {
      const rows = await runRows(accessToken, 'pageLocation', reportSignal);
      const map = new Map<string, number>();
      for (const r of rows) {
        const name = extractUtmCampaign(String(r?.dimensionValues?.[0]?.value || ''));
        const users = parseInt(String(r?.metricValues?.[0]?.value || '0'), 10) || 0;
        if (isCampaignPlaceholder(name)) continue;
        map.set(name, (map.get(name) || 0) + users);
      }
      return Array.from(map.entries()).map(([name, users]) => ({ name, users }));
    };

    const merge = (lists: Array<Array<{ name: string; users: number }>>) => {
      const map = new Map<string, number>();
      for (const list of lists) {
        for (const c of list) {
          const key = String(c.name || '').trim();
          if (!key) continue;
          const existing = map.get(key) || 0;
          map.set(key, Math.max(existing, Number(c.users || 0)));
        }
      }
      return Array.from(map.entries())
        .map(([name, users]) => ({ name, users }))
        .sort((a, b) => (b.users || 0) - (a.users || 0));
    };

    const isMostlyEmpty = (list: Array<{ name: string; users: number }>) =>
      !list?.length || list.every((c) => isCampaignPlaceholder(c?.name) || (c.users || 0) <= 0);

    const collectCampaignValues = async (
      accessToken: string,
      errorHandler: (err: any) => Array<{ name: string; users: number }>
    ) => {
      discoveryComplete = true;
      const reportsBefore = successfulReports;
      const lists: Array<Array<{ name: string; users: number }>> = [];
      for (const dimension of campaignDimensions) {
        const campaigns = await run(accessToken, dimension).catch(errorHandler);
        lists.push(campaigns);
        if (!isMostlyEmpty(campaigns)) break;
      }
      const canRetainCampaigns = allowPartialDiscovery && lists.some(list => list.length > 0);
      const urlSignal = canRetainCampaigns ? AbortSignal.any([signal, AbortSignal.timeout(10_000)]) : signal;
      const pageLocationCampaigns = await runPageLocationCampaigns(accessToken, urlSignal).catch((error: any) => {
        if (canRetainCampaigns && !this.requestSignal?.aborted
          && (error?.name === 'TimeoutError' || error?.code === 'GA4_TRANSIENT_ERROR')) {
          discoveryComplete = false;
          console.warn('[GA4 Campaign Discovery] Supplemental scan unavailable', {
            campaignId, propertyId: normalizedPropertyId, dimension: 'pageLocation', code: error.code || error.name,
          });
          return [];
        }
        return errorHandler(error);
      });
      if (successfulReports === reportsBefore) throw new Error('GA4_CAMPAIGN_DISCOVERY_UNAVAILABLE');
      return merge([...lists, pageLocationCampaigns]);
    };

    // Only an explicitly unsupported dimension permits the existing alternate-dimension fallback.
    const catchUnsupportedDimension = (err: any) => {
      const message = String(err?.message || '').toLowerCase();
      if (err?.status === 400 && /dimension/.test(message) && /not a valid|unknown|unsupported|incompatible/.test(message)) return [];
      throw err;
    };

    try {
      // Try multiple campaign dimensions:
      // - sessionCampaignName: most common expectation for "campaign" in acquisition reports
      // - sessionManualCampaignName/manual variants: UTM campaign values from tagged traffic
      // - campaignName: legacy/general
      // - firstUserCampaignName: sometimes available earlier for new users
      // - pageLocation fallback: parse utm_campaign from landing URLs if attribution dims are not populated yet
      const campaigns = await collectCampaignValues(connection.accessToken, catchUnsupportedDimension);
      return { propertyId: normalizedPropertyId, campaigns, ...(!discoveryComplete ? { discoveryComplete: false as const } : {}) };
    } catch (e: any) {
      const msg = String(e?.message || '');
      const isAuth = e?.status === 401 ||
        msg.includes('"code": 401') ||
        msg.toLowerCase().includes('unauthenticated') ||
        msg.toLowerCase().includes('invalid authentication credentials') ||
        msg.toLowerCase().includes('request had invalid authentication credentials') ||
        msg.toLowerCase().includes('invalid_grant');
      if (isAuth && connection.refreshToken) {
        const refresh = await this.refreshAccessToken(
          connection.refreshToken,
          connection.clientId || undefined,
          connection.clientSecret || undefined
        );
        await storage.updateGA4ConnectionTokens(connection.id, {
          accessToken: refresh.access_token,
          refreshToken: connection.refreshToken,
          expiresAt: new Date(Date.now() + (refresh.expires_in * 1000)),
        });
        const campaigns = await collectCampaignValues(refresh.access_token, catchUnsupportedDimension);
        return { propertyId: normalizedPropertyId, campaigns, ...(!discoveryComplete ? { discoveryComplete: false as const } : {}) };
      }
      throw e;
    }
  }

  // Get geographic breakdown of users
  async getGeographicMetrics(propertyId: string, accessToken: string, dateRange = 'today', campaignFilter?: CampaignFilter): Promise<any> {
    try {
      const normalizedPropertyId = this.normalizeGA4PropertyId(propertyId);
      const campaignDimensionFilter = this.buildCampaignDimensionFilter(campaignFilter, 'sessionCampaignName');
      const response = await this.requestReport(`https://analyticsdata.googleapis.com/v1beta/properties/${normalizedPropertyId}:runReport`, {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${accessToken}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          dateRanges: [
            {
              startDate: dateRange === 'today' ? 'today' : dateRange === '7days' ? '7daysAgo' : dateRange === '30days' ? '30daysAgo' : dateRange,
              endDate: 'today'
            }
          ],
          ...(campaignDimensionFilter ? campaignDimensionFilter : {}),
          dimensions: [
            { name: 'country' },
            { name: 'region' },
            { name: 'city' }
          ],
          metrics: [
            { name: 'totalUsers' },
            { name: 'sessions' },
            { name: 'screenPageViews' },
            { name: 'averageSessionDuration' }
          ],
          orderBys: [
            {
              metric: { metricName: 'totalUsers' },
              desc: true
            }
          ],
          limit: 50
        })
      });

      if (!response.ok) {
        const errorData = await response.text();
        throw new Error(`GA4 API Error: ${errorData}`);
      }

      const data = await response.json();
      
      console.log('GA4 Geographic API Response:', {
        propertyId: normalizedPropertyId,
        totalRows: data.rows?.length || 0,
        hasData: !!data.rows && data.rows.length > 0
      });

      // Process geographic data
      const geographicData = [];
      if (data.rows) {
        for (const row of data.rows) {
          if (row.dimensionValues && row.metricValues) {
            const country = row.dimensionValues[0]?.value || 'Unknown';
            const region = row.dimensionValues[1]?.value || 'Unknown';
            const city = row.dimensionValues[2]?.value || 'Unknown';
            const users = parseInt(row.metricValues[0]?.value || '0');
            const sessions = parseInt(row.metricValues[1]?.value || '0');
            const pageviews = parseInt(row.metricValues[2]?.value || '0');
            const avgSessionDuration = parseFloat(row.metricValues[3]?.value || '0');
            
            geographicData.push({
              country,
              region,
              city,
              users,
              sessions,
              pageviews,
              avgSessionDuration
            });
          }
        }
      }

      return {
        success: true,
        data: geographicData,
        totalLocations: geographicData.length,
        topCountries: geographicData.slice(0, 10)
      };

    } catch (error) {
      if ((error as any)?.code === 'GA4_DATA_QUALITY_UNAVAILABLE') throw error;
      console.error('Error fetching GA4 geographic metrics:', error);
      throw new Error(`Failed to fetch GA4 geographic metrics: ${error instanceof Error ? error.message : 'Unknown error'}`);
    }
  }

  // Automatic token refresh for SaaS production use

  async simulateGA4Connection(propertyId: string): Promise<{ success: boolean; user?: any; properties?: any[] }> {
    // Return success with simulated data for demo purposes
    if (!process.env.GOOGLE_CLIENT_ID || !process.env.GOOGLE_CLIENT_SECRET) {
      return {
        success: true,
        user: { email: 'demo@example.com', name: 'Demo User' },
        properties: [
          { id: propertyId, name: 'Demo GA4 Property', account: 'Demo Account' }
        ]
      };
    }
    return { success: false };
  }

  async refreshAccessToken(refreshToken: string, clientId?: string, clientSecret?: string): Promise<{ access_token: string; expires_in: number }> {
    // Use provided client credentials (from database) or fall back to environment variables
    const authClientId = clientId || process.env.GOOGLE_CLIENT_ID;
    const authClientSecret = clientSecret || process.env.GOOGLE_CLIENT_SECRET;
    
    if (authClientId && authClientSecret) {
      // Production-grade automatic refresh with stored or environment credentials
      console.log('Using OAuth credentials for automatic refresh (source:', clientId ? 'database' : 'environment', ')');
      const response = await fetch('https://oauth2.googleapis.com/token', {
        method: 'POST',
        signal: this.requestAbortSignal(),
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded'
        },
        body: new URLSearchParams({
          client_id: authClientId,
          client_secret: authClientSecret,
          refresh_token: refreshToken,
          grant_type: 'refresh_token'
        })
      });

      if (!response.ok) {
        const errorData = await response.json();
        const refreshError = new Error(`Failed to refresh token: ${errorData.error_description || errorData.error}`) as Error & {
          oauthError?: string;
          oauthStatus?: number;
          code?: string;
        };
        refreshError.oauthError = String(errorData.error || '');
        refreshError.oauthStatus = response.status;
        if ([429, 500, 502, 503, 504].includes(response.status) || ['server_error', 'temporarily_unavailable'].includes(refreshError.oauthError)) {
          refreshError.code = 'GA4_TRANSIENT_ERROR';
        }
        throw refreshError;
      }

      const tokenData = await response.json();
      return {
        access_token: tokenData.access_token,
        expires_in: tokenData.expires_in || 3600
      };
    } else {
      // Fallback: Try refresh without credentials (will likely fail, but attempt it)
      console.log('WARNING: No OAuth credentials - attempting refresh without client auth (may fail)');
      const response = await fetch('https://oauth2.googleapis.com/token', {
        method: 'POST',
        signal: this.requestAbortSignal(),
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded'
        },
        body: new URLSearchParams({
          refresh_token: refreshToken,
          grant_type: 'refresh_token'
        })
      });

      if (!response.ok) {
        const errorData = await response.json();
        console.error('Token refresh failed without client credentials:', errorData);
        const refreshError = new Error('Automatic refresh requires Google OAuth credentials for guaranteed operation') as Error & {
          oauthError?: string;
          oauthStatus?: number;
          code?: string;
        };
        refreshError.oauthError = String(errorData.error || '');
        refreshError.oauthStatus = response.status;
        if ([429, 500, 502, 503, 504].includes(response.status) || ['server_error', 'temporarily_unavailable'].includes(refreshError.oauthError)) {
          refreshError.code = 'GA4_TRANSIENT_ERROR';
        }
        throw refreshError;
      }

      const tokenData = await response.json();
      return {
        access_token: tokenData.access_token,
        expires_in: tokenData.expires_in || 3600
      };
    }
  }

  async getTimeSeriesData(
    campaignId: string,
    storage: any,
    dateRange = '30daysAgo',
    propertyId?: string,
    campaignFilter?: CampaignFilter,
    endDate = 'today',
    currencyCode?: string,
    overviewDailyTraffic?: GA4DailyTrafficCapture,
  ): Promise<any[]> {
    const connection = await storage.getGA4Connection(campaignId, propertyId);
    if (!connection || !isSupportedGA4ConnectionMethod(connection.method)) {
      throw new Error('No valid access token connection found');
    }

    if (!connection.accessToken) {
      console.log('No access token found in database for campaign:', campaignId);
      const tokenExpiredError = new Error('TOKEN_EXPIRED');
      (tokenExpiredError as any).isTokenExpired = true;
      throw tokenExpiredError;
    }

    const campaign = !currencyCode && typeof storage?.getCampaign === 'function'
      ? await storage.getCampaign(campaignId)
      : null;
    const requestedCurrencyCode = String(currencyCode || campaign?.currency || '').trim().toUpperCase();
    if (typeof storage?.getCampaign === 'function' && !/^[A-Z]{3}$/.test(requestedCurrencyCode)) {
      throw new Error('GA4 report currency is required and must be a three-letter code');
    }

    try {
      return await this.getTimeSeriesWithToken(connection.propertyId, connection.accessToken, dateRange, campaignFilter, endDate, requestedCurrencyCode, overviewDailyTraffic);
    } catch (error: any) {
      console.log('GA4 time series API call failed:', error.message);
      
      // Refresh only for confirmed authentication failures. A generic 403 is a
      // provider permission failure, not proof that the refresh credential expired.
      const accessErrorMessage = String(error?.message || '').toLowerCase();
      if (accessErrorMessage.includes('invalid_grant') ||
          accessErrorMessage.includes('401') ||
          accessErrorMessage.includes('unauthenticated') ||
          accessErrorMessage.includes('invalid authentication credentials')) {
        
        console.log('Access token invalid/expired for time series - attempting automatic refresh');
        
        if (connection.refreshToken) {
          let refreshResult;
          try {
            refreshResult = await this.refreshAccessToken(
              connection.refreshToken, 
              connection.clientId || undefined,
              connection.clientSecret || undefined
            );
            
            await storage.updateGA4ConnectionTokens(connection.id, {
              accessToken: refreshResult.access_token,
              refreshToken: connection.refreshToken,
              expiresAt: new Date(Date.now() + (refreshResult.expires_in * 1000))
            });
          } catch (refreshError: any) {
            console.error('Failed to refresh access token for time series:', refreshError.message);
            const oauthError = String(refreshError?.oauthError || '').toLowerCase();
            if (oauthError === 'invalid_grant' || String(refreshError?.message || '').toLowerCase().includes('invalid_grant')) {
              const autoRefreshError = new Error('AUTO_REFRESH_NEEDED');
              (autoRefreshError as any).isAutoRefreshNeeded = true;
              (autoRefreshError as any).hasRefreshToken = true;
              throw autoRefreshError;
            }
            throw refreshError;
          }

          console.log('Access token refreshed successfully - retrying time series call');
          return await this.getTimeSeriesWithToken(connection.propertyId, refreshResult.access_token, dateRange, campaignFilter, endDate, requestedCurrencyCode, overviewDailyTraffic);
        } else {
          const tokenExpiredError = new Error('TOKEN_EXPIRED');
          (tokenExpiredError as any).isTokenExpired = true;
          throw tokenExpiredError;
        }
      }
      throw error;
    }
  }

  async getTimeSeriesWithToken(
    propertyId: string,
    accessToken: string,
    dateRange = '30daysAgo',
    campaignFilter?: CampaignFilter,
    endDate = 'today',
    currencyCode?: string,
    overviewDailyTraffic?: GA4DailyTrafficCapture,
  ): Promise<any[]> {
    if (overviewDailyTraffic) { delete overviewDailyTraffic.captured; delete overviewDailyTraffic.primaryScope; }
    try {
      const normalizedPropertyId = this.normalizeGA4PropertyId(propertyId);
      const requestedCurrencyCode = String(currencyCode || '').trim().toUpperCase();
      if (requestedCurrencyCode && !/^[A-Z]{3}$/.test(requestedCurrencyCode)) {
        throw new Error('GA4 report currency must be a three-letter code');
      }
      const verifyResponseCurrency = (json: any) => {
        if (!requestedCurrencyCode) return;
        const observed = String(json?.metadata?.currencyCode || '').trim().toUpperCase();
        if (observed !== requestedCurrencyCode) {
          throw Object.assign(new Error(`GA4 report currency ${observed || 'unavailable'} does not match requested currency ${requestedCurrencyCode}`), { code: 'GA4_CURRENCY_UNVERIFIED' });
        }
      };
      const campaignDimensionFilter = this.buildCampaignDimensionFilter(campaignFilter, 'sessionCampaignName');
      const pageLocationCampaignFilter = this.buildUtmCampaignPageLocationFilter(campaignFilter);
      let captureFallbackTraffic = false;

      // Some properties don't allow totalRevenue; fall back to purchaseRevenue.
      const run = async (
        revenueMetric: 'totalRevenue' | 'purchaseRevenue',
        scopeFilter: any = campaignDimensionFilter,
        startDate: string = dateRange,
        queryEndDate: string = endDate,
      ) => {
        const response = await this.requestReport(`https://analyticsdata.googleapis.com/v1beta/properties/${normalizedPropertyId}:runReport`, {
          method: 'POST',
          signal: this.requestAbortSignal(),
          headers: {
            'Authorization': `Bearer ${accessToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            dateRanges: [
              {
                startDate,
                endDate: queryEndDate,
              },
            ],
            dimensions: [{ name: 'date' }],
            ...(requestedCurrencyCode ? { currencyCode: requestedCurrencyCode } : {}),
            ...(scopeFilter ? scopeFilter : {}),
            metrics: [
              { name: 'sessions' },
              { name: 'screenPageViews' },
              { name: 'conversions' },
              { name: 'totalUsers' },
              { name: revenueMetric },
              { name: 'engagedSessions' },
              // Available on most properties; if missing it will error (caught and surfaced).
              { name: 'engagementRate' },
              ...(captureFallbackTraffic ? [{ name: 'sessionKeyEventRate' }] : []),
            ],
            orderBys: [
              {
                dimension: {
                  dimensionName: 'date'
                }
              }
            ]
          }),
        });

        if (!response.ok) {
          const errorText = await response.text();
          throw new Error(`GA4 Time Series API Error: ${errorText}`);
        }

        const data = await response.json();
        verifyResponseCurrency(data);
        if (Number(data?.rowCount) > (data?.rows?.length || 0)) throw Object.assign(new Error('GA4_DATA_QUALITY_UNAVAILABLE: incomplete_daily_rows'), { code: 'GA4_DATA_QUALITY_UNAVAILABLE' });
        if (captureFallbackTraffic) {
          const rows = Array.isArray(data?.rows) ? data.rows : [];
          const dates = rows.map((row: any) => String(row?.dimensionValues?.[0]?.value || ''));
          if (Number(data?.rowCount) > rows.length || new Set(dates).size !== dates.length ||
              rows.some((row: any, index: number) => !/^\d{8}$/.test(dates[index]) ||
                dates[index] < startDate.replace(/-/g, '') || dates[index] > queryEndDate.replace(/-/g, '') ||
                [0, 3, 5].some((i) => row?.metricValues?.[i]?.value == null || row.metricValues[i].value === '' ||
                  !Number.isSafeInteger(Number(row.metricValues[i].value)) || Number(row.metricValues[i].value) < 0) ||
                Number(row.metricValues[5].value) > Number(row.metricValues[0].value) ||
                (Number(row.metricValues[0].value) > 0 && (row?.metricValues?.[7]?.value == null || row.metricValues[7].value === '' ||
                  !Number.isFinite(Number(row.metricValues[7].value)) || Number(row.metricValues[7].value) < 0 || Number(row.metricValues[7].value) > 1)))) {
            throw new Error('GA4_DAILY_TRAFFIC_CAPTURE_INCOMPLETE');
          }
        }
        return { data, revenueMetric };
      };

      let data: any;
      let revenueMetric: 'totalRevenue' | 'purchaseRevenue' = 'totalRevenue';
      const runWithRevenueFallback = async (
        scopeFilter: any = campaignDimensionFilter,
        startDate: string = dateRange,
        queryEndDate: string = endDate,
      ) => {
        try {
          return await run('totalRevenue', scopeFilter, startDate, queryEndDate);
        } catch (e: any) {
          const msg = String(e?.message || e || '').toLowerCase();
          if (msg.includes('totalrevenue') || msg.includes('metric') || msg.includes('invalid')) {
            return await run('purchaseRevenue', scopeFilter, startDate, queryEndDate);
          }
          throw e;
        }
      };

      const runConversionRevenue = async (revenueMetric: 'totalRevenue' | 'purchaseRevenue', scopeFilter: any) => {
        const response = await this.requestReport(`https://analyticsdata.googleapis.com/v1beta/properties/${normalizedPropertyId}:runReport`, {
          method: 'POST',
          signal: this.requestAbortSignal(),
          headers: {
            'Authorization': `Bearer ${accessToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            dateRanges: [
              {
                startDate: dateRange,
                endDate,
              },
            ],
            dimensions: [{ name: 'date' }],
            ...(requestedCurrencyCode ? { currencyCode: requestedCurrencyCode } : {}),
            ...(scopeFilter ? scopeFilter : {}),
            metrics: [
              { name: 'conversions' },
              { name: revenueMetric },
            ],
            orderBys: [
              {
                dimension: {
                  dimensionName: 'date'
                }
              }
            ]
          }),
        });

        if (!response.ok) {
          const errorText = await response.text();
          throw new Error(`GA4 Time Series Conversion/Revenue API Error: ${errorText}`);
        }

        const data = await response.json();
        verifyResponseCurrency(data);
        if (Number(data?.rowCount) > (data?.rows?.length || 0)) throw Object.assign(new Error('GA4_DATA_QUALITY_UNAVAILABLE: incomplete_daily_rows'), { code: 'GA4_DATA_QUALITY_UNAVAILABLE' });
        return { data, revenueMetric };
      };

      const runConversionRevenueWithFallback = async (scopeFilter: any) => {
        try {
          return await runConversionRevenue('totalRevenue', scopeFilter);
        } catch (e: any) {
          const msg = String(e?.message || e || '').toLowerCase();
          if (msg.includes('totalrevenue') || msg.includes('metric') || msg.includes('invalid')) {
            return await runConversionRevenue('purchaseRevenue', scopeFilter);
          }
          throw e;
        }
      };

      const res = await runWithRevenueFallback(campaignDimensionFilter);
      data = res.data;
      revenueMetric = res.revenueMetric;
      const primaryRows = Array.isArray(data?.rows) ? data.rows : [];
      const providerDateKey = (row: any) => String(row?.dimensionValues?.[0]?.value || "").replace(/-/g, "");
      const completedEndDateKey = /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(endDate) ? endDate.replace(/-/g, "") : "";
      const latestPrimaryDateKey = primaryRows.reduce(
        (latest: string, row: any) => providerDateKey(row) > latest ? providerDateKey(row) : latest,
        "",
      );
      if (overviewDailyTraffic) overviewDailyTraffic.primaryScope = {
        propertyId: normalizedPropertyId, startDate: dateRange, endDate, campaigns: this.normalizeCampaignFilter(campaignFilter),
        throughDate: latestPrimaryDateKey.replace(/^(\d{4})(\d{2})(\d{2})$/, '$1-$2-$3'),
      };
      if (pageLocationCampaignFilter && (primaryRows.length === 0 || (completedEndDateKey && latestPrimaryDateKey < completedEndDateKey))) {
        const fallbackStartDate = primaryRows.length > 0 && /^[0-9]{8}$/.test(latestPrimaryDateKey)
          ? new Date(Date.UTC(
              Number(latestPrimaryDateKey.slice(0, 4)),
              Number(latestPrimaryDateKey.slice(4, 6)) - 1,
              Number(latestPrimaryDateKey.slice(6, 8)) + 1,
            )).toISOString().slice(0, 10)
          : dateRange;
        const selectedCampaignNames = this.normalizeCampaignFilter(campaignFilter);
        const exactCampaignFilters = selectedCampaignNames
          .map((name) => this.buildExactUtmCampaignPageLocationFilter(name))
          .filter(Boolean);
        const fallbackFilters = exactCampaignFilters.length > 1
          ? exactCampaignFilters
          : [pageLocationCampaignFilter];
        const utmResults: any[] = [];
        // A tail-only fallback cannot describe the full Overview window.
        captureFallbackTraffic = Boolean(overviewDailyTraffic && primaryRows.length === 0 &&
          /^\d{4}-\d{2}-\d{2}$/.test(dateRange) && completedEndDateKey && /^[A-Z]{3}$/.test(requestedCurrencyCode));
        if (/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(fallbackStartDate) && completedEndDateKey) {
          const chunks: Array<{ startDate: string; endDate: string }> = [];
          let chunkEnd = endDate;
          while (chunkEnd >= fallbackStartDate) {
            const chunkStartCandidate = new Date(`${chunkEnd}T00:00:00.000Z`);
            chunkStartCandidate.setUTCDate(chunkStartCandidate.getUTCDate() - 29);
            const chunkStart = chunkStartCandidate.toISOString().slice(0, 10) > fallbackStartDate
              ? chunkStartCandidate.toISOString().slice(0, 10)
              : fallbackStartDate;
            chunks.unshift({ startDate: chunkStart, endDate: chunkEnd });
            const previousChunkEnd = new Date(`${chunkStart}T00:00:00.000Z`);
            previousChunkEnd.setUTCDate(previousChunkEnd.getUTCDate() - 1);
            chunkEnd = previousChunkEnd.toISOString().slice(0, 10);
          }
          for (const chunk of chunks) {
            for (let index = 0; index < fallbackFilters.length; index += 1) {
              const fallbackFilter = fallbackFilters[index];
              utmResults.push({ ...await runWithRevenueFallback(fallbackFilter, chunk.startDate, chunk.endDate), campaignName: selectedCampaignNames[index] });
            }
          }
        } else {
          for (const fallbackFilter of fallbackFilters) {
            utmResults.push(await runWithRevenueFallback(fallbackFilter, fallbackStartDate));
          }
        }
        const utmRevenueMetrics = new Set(utmResults.map((result) => result?.revenueMetric).filter(Boolean));
        if (utmRevenueMetrics.size > 1) throw new Error('GA4_DAILY_REVENUE_METRIC_MISMATCH');
        if (captureFallbackTraffic && overviewDailyTraffic) {
          overviewDailyTraffic.captured = {
            propertyId: normalizedPropertyId, startDate: dateRange, endDate, currencyCode: requestedCurrencyCode,
            campaigns: selectedCampaignNames.map((name) => ({
              name,
              rows: utmResults.filter((result) => result.campaignName === name).flatMap((result) =>
                (result.data?.rows || []).map((row: any) => ({
                  dimensionValues: row.dimensionValues,
                  metricValues: [0, 3, 5, 7].map((index) => ({ value: row.metricValues[index]?.value ?? '0' })),
                }))),
            })),
          };
        }
        const rawUtmRows = utmResults.flatMap((result) => Array.isArray(result?.data?.rows) ? result.data.rows : []);
        let utmRows = rawUtmRows;
        if (fallbackFilters.length > 1) {
          const utmRowsByDate = new Map<string, any>();
          for (const row of rawUtmRows) {
            const date = providerDateKey(row);
            if (!date) continue;
            const existing = utmRowsByDate.get(date) || {
              dimensionValues: [{ value: date }],
              metricValues: Array.from({ length: 7 }, () => ({ value: '0' })),
            };
            for (let index = 0; index < 6; index += 1) {
              existing.metricValues[index].value = String(
                (Number(existing.metricValues[index]?.value) || 0) + (Number(row?.metricValues?.[index]?.value) || 0),
              );
            }
            const sessions = Number(existing.metricValues[0]?.value) || 0;
            const engagedSessions = Number(existing.metricValues[5]?.value) || 0;
            existing.metricValues[6].value = String(sessions > 0 ? engagedSessions / sessions : 0);
            utmRowsByDate.set(date, existing);
          }
          utmRows = Array.from(utmRowsByDate.values())
            .sort((a: any, b: any) => providerDateKey(a).localeCompare(providerDateKey(b)));
        }
        if (utmRows.length > 0) {
          if (primaryRows.length === 0) {
            data = { ...utmResults[0].data, rows: utmRows };
            revenueMetric = utmResults[0].revenueMetric;
          } else {
            const primaryDates = new Set(primaryRows.map(providerDateKey));
            data = {
              ...data,
              rows: [...primaryRows, ...utmRows.filter((row: any) => !primaryDates.has(providerDateKey(row)))]
                .sort((a: any, b: any) => providerDateKey(a).localeCompare(providerDateKey(b))),
            };
          }
        }
      }
      
      console.log('GA4 Time Series API Response for property', normalizedPropertyId, ':', {
        totalRows: data.rows?.length || 0,
        dateRange: `${dateRange} to ${endDate}`,
        hasData: !!data.rows && data.rows.length > 0
      });

      // Process the response data into chart format
      let timeSeriesData: any[] = [];
      const formatDate = (value: any) => {
        let dateISO = String(value || '').trim();
        let dateLabel = dateISO;
        if (/^\d{8}$/.test(dateISO)) {
          const year = dateISO.substring(0, 4);
          const month = dateISO.substring(4, 6);
          const day = dateISO.substring(6, 8);
          dateISO = `${year}-${month}-${day}`;
          dateLabel = `${month}/${day}`;
        }
        return { dateISO, dateLabel };
      };
      
      if (data.rows) {
        for (const row of data.rows) {
          if (row.dimensionValues && row.metricValues) {
            const date = row.dimensionValues[0]?.value || '';
            const sessions = parseInt(row.metricValues[0]?.value || '0');
            const pageviews = parseInt(row.metricValues[1]?.value || '0');
            const conversions = Number.parseFloat(row.metricValues[2]?.value || '0');
            const users = parseInt(row.metricValues[3]?.value || '0');
            const revenue = Number.parseFloat(String(row.metricValues[4]?.value || '0')) || 0;
            const engagedSessions = Number.parseInt(String(row.metricValues[5]?.value || '0'), 10) || 0;
            const engagementRate = Number.parseFloat(String(row.metricValues[6]?.value || '0')) || 0;
            
            // IMPORTANT: return ISO date for downstream correctness (Insights WoW needs YYYY-MM-DD).
            // Keep a lightweight label available for charts.
            const { dateISO, dateLabel } = formatDate(date);
            
            timeSeriesData.push({
              date: dateISO,
              dateLabel,
              sessions,
              engagedSessions,
              pageviews,
              conversions,
              users,
              revenue,
              revenueMetric,
              engagementRate,
            });
          }
        }
      }

      const hasBaseTraffic = timeSeriesData.some((r) =>
        Number(r?.sessions || 0) > 0 ||
        Number(r?.users || 0) > 0 ||
        Number(r?.pageviews || 0) > 0
      );
      const hasMissingConversionRevenue = timeSeriesData.some((r) =>
        (Number(r?.sessions || 0) > 0 || Number(r?.users || 0) > 0 || Number(r?.pageviews || 0) > 0) &&
        (Number(r?.conversions || 0) === 0 || Number(r?.revenue || 0) === 0)
      );
      const campaignNameConversionFilter = this.buildCampaignDimensionFilter(campaignFilter, 'campaignName');

      if (hasBaseTraffic && hasMissingConversionRevenue && campaignNameConversionFilter) {
        const supplemental = await runConversionRevenueWithFallback(campaignNameConversionFilter).catch((error) => {
          if (this.requestSignal?.aborted) throw error;
          if (error?.code === 'GA4_DATA_QUALITY_UNAVAILABLE') throw error;
          if (error?.code === 'GA4_TRANSIENT_ERROR' || error?.name === 'TimeoutError' || error?.name === 'AbortError') throw error;
          return null;
        });
        const supplementalRows = Array.isArray(supplemental?.data?.rows) ? supplemental.data.rows : [];
        const conversionRevenueByDate = new Map<string, { conversions: number; revenue: number; revenueMetric: string }>();

        for (const row of supplementalRows) {
          const date = formatDate(row?.dimensionValues?.[0]?.value || '').dateISO;
          if (!date) continue;
          const conversions = Number.parseFloat(String(row?.metricValues?.[0]?.value || '0')) || 0;
          const revenue = Number.parseFloat(String(row?.metricValues?.[1]?.value || '0')) || 0;
          if (conversions !== 0 || revenue !== 0) {
            conversionRevenueByDate.set(date, {
              conversions,
              revenue,
              revenueMetric: String(supplemental?.revenueMetric || revenueMetric),
            });
          }
        }

        if (conversionRevenueByDate.size > 0) {
          timeSeriesData = timeSeriesData.map((row) => {
            const supplementalRow = conversionRevenueByDate.get(String(row?.date || ''));
            if (!supplementalRow) return row;
            const conversions = Number(row?.conversions || 0);
            const revenue = Number(row?.revenue || 0);
            if (conversions !== 0 && revenue !== 0) return row;
            return {
              ...row,
              conversions: conversions !== 0 ? conversions : supplementalRow.conversions,
              revenue: revenue !== 0 ? revenue : supplementalRow.revenue,
              revenueMetric: revenue !== 0 ? row.revenueMetric : supplementalRow.revenueMetric,
            };
          });
        }
      }

      console.log('Processed time series data:', {
        totalPoints: timeSeriesData.length,
        sampleData: timeSeriesData.slice(0, 3)
      });

      return timeSeriesData;
    } catch (error) {
      console.error('Error fetching GA4 time series data:', error);
      throw error;
    }
  }

  // Read-only presence check for Insights Trends. A missing date is a confirmed
  // zero only when all attribution shapes used by the daily import were checked.
  async getTrendsDailyPresenceWithToken(
    propertyId: string,
    accessToken: string,
    startDate: string,
    endDate: string,
    campaignFilter?: CampaignFilter,
    currencyCode?: string,
    overviewDailyTraffic?: GA4DailyTrafficCapture,
    initialSeries?: any[],
  ): Promise<{ dailyRows: any[]; presentDates: string[] }> {
    // The scheduler supplies its successful same-attempt result for this exact scope/window.
    const dailyRows = initialSeries ?? await this.getTimeSeriesWithToken(propertyId, accessToken, startDate, campaignFilter, endDate, currencyCode, overviewDailyTraffic);
    const presentDates = new Set(dailyRows.map((row: any) => String(row?.date || "")));
    const property = this.normalizeGA4PropertyId(propertyId);
    const currency = String(currencyCode || "").trim().toUpperCase();
    let presenceRequests = 0;
    const runPresence = async (filter: any, metrics: string[], from = startDate, to = endDate, signal = this.requestAbortSignal()): Promise<void> => {
      signal.throwIfAborted();
      if (++presenceRequests > 64) throw Object.assign(new Error('GA4_DATA_QUALITY_UNAVAILABLE: presence_request_limit'), { code: 'GA4_DATA_QUALITY_UNAVAILABLE' });
      let response: Response;
      try {
        response = await this.requestReport(`https://analyticsdata.googleapis.com/v1beta/properties/${property}:runReport`, {
        method: "POST",
        signal,
        headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          dateRanges: [{ startDate: from, endDate: to }],
          dimensions: [{ name: "date" }],
          ...(currency ? { currencyCode: currency } : {}),
          ...filter,
          metrics: metrics.map((name) => ({ name })),
        }),
        });
      } catch (error: any) {
        if (signal.aborted || error?.code !== 'GA4_DATA_QUALITY_UNAVAILABLE' || JSON.stringify(error.reasons) !== '["sampling"]' ||
            !/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to) || from >= to ||
            !Number.isFinite(Date.parse(from)) || !Number.isFinite(Date.parse(to))) throw error;
        // Presence uses dates only. Never merge sampled values or sum distinct users/rates.
        const middle = new Date(Date.parse(from) + Math.floor((Date.parse(to) - Date.parse(from)) / 172800000) * 86400000).toISOString().slice(0, 10);
        const next = new Date(Date.parse(middle) + 86400000).toISOString().slice(0, 10);
        if (from === startDate && to === endDate) console.warn('[GA4 Daily Presence] Splitting sampled date range', { propertyId: property, startDate: from, endDate: to, metrics });
        await runPresence(filter, metrics, from, middle, signal);
        await runPresence(filter, metrics, next, to, signal);
        return;
      }
      if (!response.ok) throw new Error(`GA4 Trends presence check failed: ${await response.text()}`);
      const result = await response.json();
      if (currency && String(result?.metadata?.currencyCode || "").trim().toUpperCase() !== currency) {
        throw new Error("GA4 Trends presence check currency is unverified");
      }
      const rows = Array.isArray(result?.rows) ? result.rows : [];
      if ((result?.rows !== undefined && !Array.isArray(result.rows)) ||
          !Number.isSafeInteger(Number(result?.rowCount ?? rows.length)) || Number(result?.rowCount ?? rows.length) !== rows.length) {
        throw Object.assign(new Error('GA4_DATA_QUALITY_UNAVAILABLE: incomplete_presence_rows'), { code: 'GA4_DATA_QUALITY_UNAVAILABLE' });
      }
      for (const row of rows) {
        const rawDate = String(row?.dimensionValues?.[0]?.value || "");
        const date = /^\d{8}$/.test(rawDate) ? `${rawDate.slice(0, 4)}-${rawDate.slice(4, 6)}-${rawDate.slice(6)}` : rawDate;
        if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date < from || date > to) {
          throw new Error("GA4 Trends presence check returned an out-of-window date");
        }
        presentDates.add(date);
      }
    };
    const utmFilter = this.buildUtmCampaignPageLocationFilter(campaignFilter);
    const conversionFilter = this.buildCampaignDimensionFilter(campaignFilter, "campaignName");
    if (utmFilter) await runPresence(utmFilter, ["sessions", "screenPageViews", "totalUsers"]);
    if (conversionFilter) {
      try {
        await runPresence(conversionFilter, ["conversions", "totalRevenue"]);
      } catch (error: any) {
        const message = String(error?.message || "").toLowerCase();
        if (!message.includes("totalrevenue") && !message.includes("metric") && !message.includes("invalid")) throw error;
        await runPresence(conversionFilter, ["conversions", "purchaseRevenue"]);
      }
    }
    return { dailyRows, presentDates: Array.from(presentDates) };
  }

  async getMetricsWithAutoRefresh(
    campaignId: string,
    storage: any,
    dateRange = 'today',
    propertyId?: string,
    campaignFilter?: CampaignFilter
  ): Promise<GA4Metrics> {
    const connection = await storage.getGA4Connection(campaignId, propertyId);
    if (!connection || !isSupportedGA4ConnectionMethod(connection.method)) {
      throw new Error('No valid access token connection found');
    }

    // Check if we have an access token
    if (!connection.accessToken) {
      console.log('No access token found in database for campaign:', campaignId);
      const tokenExpiredError = new Error('TOKEN_EXPIRED');
      (tokenExpiredError as any).isTokenExpired = true;
      throw tokenExpiredError;
    }

    console.log('Using access token for GA4 API call:', {
      campaignId,
      propertyId: connection.propertyId,
      tokenLength: connection.accessToken.length
    });
    
    // Try with current token
    try {
      return await this.getMetricsWithToken(connection.propertyId, connection.accessToken, dateRange, campaignFilter);
    } catch (error: any) {
      console.log('GA4 API call failed:', error.message);
      
      // Refresh only for authentication failures. A 403 is a provider permission failure,
      // not proof that the user's refresh credential has expired.
      const accessErrorMessage = String(error?.message || '').toLowerCase();
      if (accessErrorMessage.includes('invalid_grant') ||
          accessErrorMessage.includes('401') ||
          accessErrorMessage.includes('unauthenticated') ||
          accessErrorMessage.includes('invalid authentication credentials')) {
        
        console.log('Access token invalid/expired - attempting automatic background refresh');
        
        // Attempt automatic token refresh if we have a refresh token
        if (connection.refreshToken) {
          let refreshResult;
          try {
            console.log('Refreshing access token automatically in background...');
            console.log('Using stored OAuth credentials:', {
              hasClientId: !!connection.clientId,
              hasClientSecret: !!connection.clientSecret,
              clientIdLength: connection.clientId?.length || 0
            });
            
            // Use stored client credentials for automatic refresh
            refreshResult = await this.refreshAccessToken(
              connection.refreshToken, 
              connection.clientId || undefined,
              connection.clientSecret || undefined
            );
            
            // Update the connection with new access token
            await storage.updateGA4ConnectionTokens(connection.id, {
              accessToken: refreshResult.access_token,
              refreshToken: connection.refreshToken, // Keep the same refresh token
              expiresAt: new Date(Date.now() + (refreshResult.expires_in * 1000))
            });
            
          } catch (refreshError: any) {
            console.error('Failed to refresh access token automatically:', refreshError.message);

            const oauthError = String(refreshError?.oauthError || '').toLowerCase();
            if (oauthError === 'invalid_grant' || String(refreshError?.message || '').toLowerCase().includes('invalid_grant')) {
              const autoRefreshError = new Error('AUTO_REFRESH_NEEDED');
              (autoRefreshError as any).isAutoRefreshNeeded = true;
              (autoRefreshError as any).hasRefreshToken = true;
              throw autoRefreshError;
            }
            throw refreshError;
          }

          console.log('Access token refreshed successfully - retrying metrics call');

          // Retry outside the refresh catch so provider/permission failures are not mislabeled as reconnect.
          return await this.getMetricsWithToken(connection.propertyId, refreshResult.access_token, dateRange, campaignFilter);
        } else {
          console.log('No refresh token available - user needs to reconnect');
          const tokenExpiredError = new Error('TOKEN_EXPIRED');
          (tokenExpiredError as any).isTokenExpired = true;
          throw tokenExpiredError;
        }
      }
      throw error;
    }
  }

  async getMetrics(credentials: GA4Credentials, accessToken: string, dateRange = 'today', campaignFilter?: CampaignFilter): Promise<GA4Metrics> {
    try {
      const normalizedPropertyId = this.normalizeGA4PropertyId(credentials.propertyId);
      // Realtime can be misleading for campaign-scoped analytics. If we're filtering to a specific campaign,
      // skip realtime so "active users" doesn't reflect site-wide traffic.
      let realtimeData: any = null;
      if (this.normalizeCampaignFilter(campaignFilter).length === 0) {
        const realtimeResponse = await this.requestReport(`https://analyticsdata.googleapis.com/v1beta/properties/${normalizedPropertyId}:runRealtimeReport`, {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          metrics: [
            { name: 'activeUsers' },
            { name: 'screenPageViews' }
          ],
        }),
      });

      if (realtimeResponse.ok) {
        realtimeData = await realtimeResponse.json();
        console.log('Real-time GA4 data retrieved:', {
          hasData: !!realtimeData?.rows?.length,
          totalRows: realtimeData?.rows?.length || 0
        });
      } else {
        const realtimeError = await realtimeResponse.text();
        console.log('Real-time API failed (fallback to historical data):', realtimeError);
          // Continue with historical data only
        }
      }

      // Then get historical data for context
      const campaignDimensionFilter = this.buildCampaignDimensionFilter(campaignFilter, 'sessionCampaignName');
      const pageLocationCampaignFilter = this.buildUtmCampaignPageLocationFilter(campaignFilter);
      const runHistorical = async (scopeFilter: any) => this.requestReport(`https://analyticsdata.googleapis.com/v1beta/properties/${normalizedPropertyId}:runReport`, {
          method: 'POST',
          headers: {
            'Authorization': `Bearer ${accessToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            dateRanges: [
              {
                startDate: dateRange, // Use the requested date range
                endDate: 'today', // Include today for most current data
              },
            ],
            ...(scopeFilter ? scopeFilter : {}),
            metrics: [
              { name: 'sessions' },
              { name: 'screenPageViews' },
              { name: 'bounceRate' },
              { name: 'averageSessionDuration' },
              { name: 'conversions' },
              { name: 'totalUsers' },
              { name: 'newUsers' },
              { name: 'engagedSessions' },
              { name: 'engagementRate' },
              { name: 'eventCount' }
            ],
          }),
        });
      let response = await runHistorical(campaignDimensionFilter);

      if (!response.ok) {
        const errorText = await response.text();
        throw new Error(`GA4 API Error: ${errorText}`);
      }

      let data = await response.json();
      const hasHistoricalMetricData = (json: any) => Array.isArray(json?.rows) && json.rows.some((row: any) =>
        (Array.isArray(row?.metricValues) ? row.metricValues : []).some((metric: any) => Number(metric?.value || 0) > 0)
      );
      if (!hasHistoricalMetricData(data) && pageLocationCampaignFilter) {
        const utmResponse = await runHistorical(pageLocationCampaignFilter).catch((error) => {
          if (this.requestSignal?.aborted || error?.code === 'GA4_DATA_QUALITY_UNAVAILABLE' || error?.code === 'GA4_TRANSIENT_ERROR' || error?.name === 'TimeoutError' || error?.name === 'AbortError') throw error;
          return null;
        });
        if (utmResponse?.ok) {
          const utmData = await utmResponse.json().catch(() => null);
          if (hasHistoricalMetricData(utmData)) data = utmData;
        }
      }
      
      console.log('GA4 API Response for property', normalizedPropertyId, ':', {
        totalRows: data.rows?.length || 0,
        dateRange: dateRange,
        requestedDateRange: dateRange,
        hasData: !!data.rows && data.rows.length > 0
      });

      // Process real-time data first
      let realtimeActiveUsers = 0;
      let realtimePageviews = 0;
      
      if (realtimeData?.rows) {
        for (const row of realtimeData.rows) {
          if (row.metricValues) {
            realtimeActiveUsers += parseInt(row.metricValues[0]?.value || '0');
            realtimePageviews += parseInt(row.metricValues[1]?.value || '0');
          }
        }
        console.log('Real-time metrics:', { realtimeActiveUsers, realtimePageviews });
      }

      // Process the historical response data with expanded metrics
      let totalSessions = 0;
      let totalPageviews = 0;
      let totalUsers = 0;
      let totalConversions = 0;
      let totalBounceRate = 0;
      let totalSessionDuration = 0;
      let totalNewUsers = 0;
      let totalEngagedSessions = 0;
      let totalEngagementRate = 0;
      let totalEventCount = 0;
      let rowCount = 0;

      if (data.rows) {
        for (const row of data.rows) {
          if (row.metricValues) {
            const sessions = parseInt(row.metricValues[0]?.value || '0');
            const pageviews = parseInt(row.metricValues[1]?.value || '0');
            const bounceRate = parseFloat(row.metricValues[2]?.value || '0');
            const sessionDuration = parseFloat(row.metricValues[3]?.value || '0');
            const conversions = Number.parseFloat(row.metricValues[4]?.value || '0');
            const users = parseInt(row.metricValues[5]?.value || '0');
            const newUsers = parseInt(row.metricValues[6]?.value || '0');
            const engagedSessions = parseInt(row.metricValues[7]?.value || '0');
            const engagementRate = parseFloat(row.metricValues[8]?.value || '0');
            const eventCount = parseInt(row.metricValues[9]?.value || '0');
            
            totalSessions += sessions;
            totalPageviews += pageviews;
            totalBounceRate += bounceRate;
            totalSessionDuration += sessionDuration;
            totalConversions += conversions;
            totalUsers += users;
            totalNewUsers += newUsers;
            totalEngagedSessions += engagedSessions;
            totalEngagementRate += engagementRate;
            totalEventCount += eventCount;
            rowCount++;
            
            if (rowCount <= 3) {
              console.log(`GA4 Row ${rowCount}:`, {
                sessions, pageviews, bounceRate, sessionDuration, conversions, users,
                newUsers, engagedSessions, engagementRate, eventCount
              });
            }
          }
        }
      }
      
      console.log('GA4 Final totals:', {
        totalSessions,
        totalPageviews,
        totalUsers,
        realtimeActiveUsers,
        realtimePageviews,
        totalConversions,
        avgBounceRate: rowCount > 0 ? totalBounceRate / rowCount : 0,
        avgSessionDuration: rowCount > 0 ? totalSessionDuration / rowCount : 0
      });

      // IMPORTANT:
      // Keep historical and realtime metrics separate.
      // GA4 realtime "activeUsers" overlaps with historical totals (and is for last ~30 minutes),
      // so adding it into historical users/pageviews will produce misleading results.
      const finalUsers = totalUsers;
      const finalPageviews = totalPageviews;
      // IMPORTANT: sessions must reflect GA4 sessions exactly.
      // Do NOT derive sessions from users; that produces misleading KPIs (e.g., Users == Sessions).
      const finalSessions = totalSessions;
      const sessionsDerivedFromUsers = false;
      
      console.log('GA4 metrics (historical + realtime separated) for', dateRange, ':', {
        historicalUsers: totalUsers,
        historicalPageviews: totalPageviews,
        historicalSessions: totalSessions,
        finalSessions,
        sessionsDerivedFromUsers,
        realtimeActiveUsers,
        realtimePageviews,
        apiDateRange: `${dateRange} to today`
      });
      
      return {
        impressions: finalUsers,
        clicks: finalSessions,
        sessions: finalSessions,
        pageviews: finalPageviews,
        bounceRate: rowCount > 0 ? totalBounceRate / rowCount : 0,
        averageSessionDuration: rowCount > 0 ? totalSessionDuration / rowCount : 0,
        conversions: totalConversions,
        activeUsers: realtimeActiveUsers,
        newUsers: totalNewUsers,
        userEngagementDuration: 0, // Calculate from session duration
        engagedSessions: totalEngagedSessions,
        engagementRate: rowCount > 0 ? totalEngagementRate / rowCount : 0,
        eventCount: totalEventCount,
        eventsPerSession: finalSessions > 0 ? totalEventCount / finalSessions : 0,
        screenPageViewsPerSession: finalSessions > 0 ? totalPageviews / finalSessions : 0,
        sessionsDerivedFromUsers,
      };
    } catch (error) {
      if ((error as any)?.code === 'GA4_DATA_QUALITY_UNAVAILABLE') throw error;
      console.error('Error fetching GA4 metrics:', error);
      throw new Error(`Failed to fetch GA4 metrics: ${error instanceof Error ? error.message : 'Unknown error'}`);
    }
  }

  async testConnection(credentials: GA4Credentials, accessToken: string): Promise<boolean> {
    try {
      const response = await this.requestReport(`https://analyticsdata.googleapis.com/v1beta/properties/${this.normalizeGA4PropertyId(credentials.propertyId)}:runReport`, {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          dateRanges: [
            {
              startDate: '7daysAgo',
              endDate: 'today',
            },
          ],
          metrics: [{ name: 'sessions' }],
        }),
      });

      return response.ok;
    } catch (error) {
      console.error('Error testing GA4 connection:', error);
      return false;
    }
  }
}

export const ga4Service = new GoogleAnalytics4Service();
