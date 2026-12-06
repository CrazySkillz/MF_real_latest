/**
 * Meta Graph API Client
 * Handles all communication with Facebook Marketing API
 *
 * API Documentation: https://developers.facebook.com/docs/marketing-api
 * API Version: v19.0
 */

import axios, { AxiosInstance, AxiosError } from 'axios';

// Meta Graph API Types
export interface MetaConnection {
  id: string;
  campaignId: string;
  adAccountId: string;
  adAccountName: string;
  accessToken: string;
  refreshToken?: string;
  expiresAt: Date;
  createdAt: Date;
}

export interface MetaCampaign {
  id: string;
  name: string;
  status: 'ACTIVE' | 'PAUSED' | 'ARCHIVED';
  objective: string;
  dailyBudget?: number;
  lifetimeBudget?: number;
  startTime?: string;
  stopTime?: string;
}

export interface MetaInsights {
  impressions: number;
  reach: number;
  clicks: number;
  spend: number;
  conversions: number;
  actions?: MetaAction[];
  videoViews?: number;
  frequency: number;
  cpm: number;
  cpp: number;
  ctr: number;
  cpc: number;
  dateStart: string;
  dateStop: string;
}

export interface MetaAction {
  actionType: string;
  action_type?: string;
  value: string;
}

export interface MetaDemographicInsight {
  age: string;
  gender: string;
  impressions: number;
  clicks: number;
  spend: number;
  actions?: MetaAction[];
}

export interface MetaGeographicInsight {
  country: string;
  region?: string;
  impressions: number;
  clicks: number;
  spend: number;
  actions?: MetaAction[];
}

export interface MetaPlacementInsight {
  publisherPlatform: string;
  platformPosition?: string;
  impressions: number;
  clicks: number;
  spend: number;
  conversions: number;
  actions?: MetaAction[];
  dateStart?: string;
  dateStop?: string;
}

export interface MetaAdSet {
  id: string;
  name: string;
  status: string;
  dailyBudget?: number;
  lifetimeBudget?: number;
  targeting?: any;
  optimizationGoal?: string;
}

export interface MetaAd {
  id: string;
  name: string;
  status: string;
  creative?: {
    id: string;
    title?: string;
    body?: string;
    imageUrl?: string;
    videoId?: string;
  };
}

/**
 * Meta Graph API Client Class
 */
export class MetaGraphAPIClient {
  private accessToken: string;
  private apiVersion: string = 'v19.0';
  private baseUrl: string;
  private axiosInstance: AxiosInstance;
  private rateLimitDelay: number = 100; // ms between requests
  private instagramSpendDeadline = 0;

  constructor(accessToken: string, apiVersion?: string) {
    this.accessToken = accessToken;
    if (apiVersion) {
      this.apiVersion = apiVersion;
    }
    this.baseUrl = `https://graph.facebook.com/${this.apiVersion}`;

    // Configure axios instance with defaults
    this.axiosInstance = axios.create({
      baseURL: this.baseUrl,
      timeout: 30000,
      headers: {
        'Content-Type': 'application/json',
      },
    });

    // Add response interceptor for error handling
    this.axiosInstance.interceptors.response.use(
      (response) => response,
      (error) => this.handleError(error)
    );
  }

  /**
   * Error handling for Meta API responses
   */
  private handleError(error: AxiosError): Promise<never> {
    if (error.response) {
      const status = error.response.status;
      const data: any = error.response.data;

      // Rate limiting (429 or specific error codes)
      if (status === 429 || (data?.error?.code === 17 || data?.error?.code === 80000)) {
        throw new Error(`Meta API rate limit exceeded. Please try again later.`);
      }

      // Invalid or expired access token
      if (status === 401 || data?.error?.code === 190) {
        throw new Error(`Meta access token is invalid or expired. Please reconnect your account.`);
      }

      // Permission errors
      if (data?.error?.code === 200 || data?.error?.code === 10) {
        throw new Error(`Insufficient permissions. Please ensure ads_read permission is granted.`);
      }

      // Generic API error
      const message = data?.error?.message || 'Meta API request failed';
      throw new Error(`Meta API Error: ${message}`);
    }

    // Network or timeout errors
    if (error.code === 'ECONNABORTED') {
      throw new Error('Meta API request timed out. Please try again.');
    }

    throw new Error(`Network error while connecting to Meta API: ${error.message}`);
  }

  /**
   * Rate limiting helper - adds delay between requests
   */
  private async rateLimit(): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, this.rateLimitDelay));
  }

  /**
   * Get ad account information
   */
  async getAdAccount(adAccountId: string): Promise<any> {
    await this.rateLimit();

    const response = await this.axiosInstance.get(`/act_${adAccountId}`, {
      params: {
        access_token: this.accessToken,
        fields: 'id,name,account_status,currency,timezone_name,business',
      },
    });

    return response.data;
  }

  // Spend-only reads deliberately use their own validated, fully paginated path.
  // They do not change the retained Meta/Instagram analytics response contracts.
  async getInstagramSpendAccount(adAccountId: string): Promise<any> {
    await this.rateLimit();
    const response = await this.axiosInstance.get(`/act_${adAccountId}`, {
      params: { access_token: this.accessToken, fields: 'id,name,account_status,currency,timezone_name' },
    });
    return response.data;
  }

  async getInstagramSpendRows(path: string, params: Record<string, any> = {}): Promise<any[]> {
    if (!this.instagramSpendDeadline) this.instagramSpendDeadline = Date.now() + 90000;
    const rows: any[] = [], cursors = new Set<string>();
    let after: string | undefined;
    for (let page = 0; page < 500; page++) {
      await this.rateLimit();
      const remaining = this.instagramSpendDeadline - Date.now();
      if (remaining <= 0) throw new Error('Instagram spend read timed out; saved spend has been retained');
      const { data } = await this.axiosInstance.get(path, { timeout: Math.min(30000, remaining), params: { ...params, limit: 500, access_token: this.accessToken, ...(after ? { after } : {}) } });
      if (!data || !Array.isArray(data.data) || data.error) throw new Error("Instagram spend response is incomplete; saved spend has been retained");
      rows.push(...data.data);
      if (rows.length > 100000) throw new Error("Instagram spend report exceeds the supported size; saved spend has been retained");
      if (!data.paging?.next) return rows;
      after = data.paging?.cursors?.after;
      if (typeof after !== 'string' || !after || cursors.has(after)) throw new Error("Instagram spend pagination is incomplete");
      cursors.add(after);
    }
    throw new Error("Instagram spend pagination limit reached");
  }

  async getInstagramSpendReport(input: { adAccountId: string; startDate: string; endDate: string; currency: string; timeZone: string; selectedCampaignIds?: string[] }) {
    this.instagramSpendDeadline = Date.now() + 90000;
    const validDate = (date: string) => /^\d{4}-\d{2}-\d{2}$/.test(date) && Number.isFinite(Date.parse(date)) && new Date(date).toISOString().slice(0, 10) === date;
    if (!/^\d+$/.test(input.adAccountId) || !validDate(input.startDate) || !validDate(input.endDate) || input.startDate > input.endDate
      || (Date.parse(input.endDate) - Date.parse(input.startDate)) / 86400000 > 1095) throw new Error("Instagram spend requires a valid imported date range of at most three years");
    const daily = new Map<string, number>();
    for (let date = input.startDate; date <= input.endDate; date = new Date(Date.parse(date) + 86400000).toISOString().slice(0, 10)) daily.set(date, 0);
    if (input.selectedCampaignIds?.length === 0) {
      return { amount: 0, currency: input.currency, timeZone: input.timeZone, startDate: input.startDate, endDate: input.endDate,
        campaigns: [], records: Array.from(daily.keys(), date => ({ date, spend: '0.00', currency: input.currency })) };
    }
    const account = await this.getInstagramSpendAccount(input.adAccountId);
    if (account?.id !== `act_${input.adAccountId}` || account.currency !== input.currency) throw new Error("Instagram ad-account currency must match the campaign currency; automatic currency conversion is not supported");
    const zone = (value: string) => new Intl.DateTimeFormat('en', { timeZone: value }).resolvedOptions().timeZone;
    if (!account.timezone_name || zone(account.timezone_name) !== zone(input.timeZone)) throw new Error("Instagram ad-account time zone must match the campaign reporting time zone to keep daily spend aligned");
    const campaigns = await this.getInstagramSpendRows(`/act_${input.adAccountId}/campaigns`, { fields: 'id,name' });
    const names = new Map<string, string>();
    for (const row of campaigns) {
      if (!/^\d+$/.test(row?.id) || typeof row.name !== 'string' || !row.name || names.has(row.id)) throw new Error("Instagram campaign list is invalid");
      names.set(row.id, row.name);
    }
    const selected = input.selectedCampaignIds;
    if (selected && (new Set(selected).size !== selected.length || selected.some(id => !names.has(id)))) throw new Error("Selected Instagram campaigns are unavailable in this ad account");
    const totals = new Map<string, number>(), seen = new Set<string>();
    // Monthly requests avoid oversized synchronous year-long Insights responses.
    for (let start = input.startDate; start <= input.endDate;) {
      const end = new Date(Math.min(Date.parse(input.endDate), Date.parse(start) + 30 * 86400000)).toISOString().slice(0, 10);
      const filtering: any[] = [{ field: 'publisher_platform', operator: 'IN', value: ['instagram'] }];
      if (selected) filtering.push({ field: 'campaign.id', operator: 'IN', value: selected });
      const rows = await this.getInstagramSpendRows(`/act_${input.adAccountId}/insights`, {
        fields: 'campaign_id,campaign_name,account_currency,spend,date_start,date_stop', level: 'campaign', time_increment: 1,
        breakdowns: 'publisher_platform', filtering: JSON.stringify(filtering), time_range: JSON.stringify({ since: start, until: end }),
      });
      for (const row of rows) {
        const key = `${row.campaign_id}:${row.date_start}`;
        if (row.publisher_platform !== 'instagram' || !names.has(row.campaign_id) || (selected && !selected.includes(row.campaign_id))
          || row.account_currency !== input.currency || !validDate(row.date_start) || row.date_start !== row.date_stop
          || row.date_start < start || row.date_start > end || seen.has(key)
          || typeof row.spend !== 'string' || !/^\d+(?:\.\d{1,2})?$/.test(row.spend)) throw new Error("Instagram spend facts are invalid or outside the selected scope; saved spend has been retained");
        const cents = Math.round(Number(row.spend) * 100);
        if (!Number.isSafeInteger(cents) || cents > 9999999999) throw new Error("Instagram spend amount is outside supported bounds");
        seen.add(key); daily.set(row.date_start, daily.get(row.date_start)! + cents); totals.set(row.campaign_id, (totals.get(row.campaign_id) || 0) + cents);
      }
      start = new Date(Date.parse(end) + 86400000).toISOString().slice(0, 10);
    }
    const amount = Array.from(daily.values()).reduce((a, b) => a + b, 0) / 100;
    if (!Number.isFinite(amount) || amount > 99999999.99) throw new Error("Instagram spend total is outside supported bounds");
    return { amount, currency: input.currency, timeZone: account.timezone_name, startDate: input.startDate, endDate: input.endDate,
      campaigns: Array.from(names, ([id, name]) => ({ id, name, spend: (totals.get(id) || 0) / 100 })),
      records: Array.from(daily, ([date, cents]) => ({ date, spend: (cents / 100).toFixed(2), currency: input.currency })) };
  }

  /**
   * Get all campaigns for an ad account
   */
  async getCampaigns(
    adAccountId: string,
    dateRange?: { since: string; until: string }
  ): Promise<MetaCampaign[]> {
    await this.rateLimit();

    const params: any = {
      access_token: this.accessToken,
      fields: 'id,name,status,objective,daily_budget,lifetime_budget,start_time,stop_time',
      limit: 100,
    };

    if (dateRange) {
      params.time_range = JSON.stringify(dateRange);
    }

    const response = await this.axiosInstance.get(`/act_${adAccountId}/campaigns`, {
      params,
    });

    return response.data.data.map((campaign: any) => ({
      id: campaign.id,
      name: campaign.name,
      status: campaign.status,
      objective: campaign.objective,
      dailyBudget: campaign.daily_budget ? parseFloat(campaign.daily_budget) / 100 : undefined,
      lifetimeBudget: campaign.lifetime_budget ? parseFloat(campaign.lifetime_budget) / 100 : undefined,
      startTime: campaign.start_time,
      stopTime: campaign.stop_time,
    }));
  }

  /**
   * Get campaign insights (aggregated metrics)
   */
  async getCampaignInsights(
    campaignId: string,
    dateRange: { since: string; until: string }
  ): Promise<MetaInsights> {
    await this.rateLimit();

    const response = await this.axiosInstance.get(`/${campaignId}/insights`, {
      params: {
        access_token: this.accessToken,
        time_range: JSON.stringify(dateRange),
        fields: 'impressions,reach,clicks,spend,actions,video_views,frequency,cpm,cpp,ctr,cpc,cost_per_action_type',
        level: 'campaign',
      },
    });

    const data = response.data.data[0]; // Meta returns array with single object for campaign-level

    if (!data) {
      throw new Error(`No insights data available for campaign ${campaignId}`);
    }

    return this.transformInsights(data);
  }

  /**
   * Get daily time-series insights for a campaign
   */
  async getCampaignDailyInsights(
    campaignId: string,
    dateRange: { since: string; until: string }
  ): Promise<MetaInsights[]> {
    await this.rateLimit();

    const response = await this.axiosInstance.get(`/${campaignId}/insights`, {
      params: {
        access_token: this.accessToken,
        time_range: JSON.stringify(dateRange),
        time_increment: 1, // Daily breakdown
        fields: 'impressions,reach,clicks,spend,actions,video_views,frequency,cpm,cpp,ctr,cpc',
        level: 'campaign',
      },
    });

    return response.data.data.map((day: any) => this.transformInsights(day));
  }

  /**
   * Get demographic breakdown (age + gender)
   */
  async getDemographicInsights(
    campaignId: string,
    dateRange: { since: string; until: string }
  ): Promise<MetaDemographicInsight[]> {
    await this.rateLimit();

    const response = await this.axiosInstance.get(`/${campaignId}/insights`, {
      params: {
        access_token: this.accessToken,
        time_range: JSON.stringify(dateRange),
        breakdowns: 'age,gender',
        fields: 'impressions,clicks,spend,actions',
        level: 'campaign',
      },
    });

    return response.data.data.map((demo: any) => ({
      age: demo.age,
      gender: demo.gender,
      impressions: parseInt(demo.impressions) || 0,
      clicks: parseInt(demo.clicks) || 0,
      spend: parseFloat(demo.spend) || 0,
      actions: demo.actions,
    }));
  }

  /**
   * Get geographic breakdown (country)
   */
  async getGeographicInsights(
    campaignId: string,
    dateRange: { since: string; until: string }
  ): Promise<MetaGeographicInsight[]> {
    await this.rateLimit();

    const response = await this.axiosInstance.get(`/${campaignId}/insights`, {
      params: {
        access_token: this.accessToken,
        time_range: JSON.stringify(dateRange),
        breakdowns: 'country',
        fields: 'impressions,clicks,spend,actions',
        level: 'campaign',
      },
    });

    return response.data.data.map((geo: any) => ({
      country: geo.country,
      impressions: parseInt(geo.impressions) || 0,
      clicks: parseInt(geo.clicks) || 0,
      spend: parseFloat(geo.spend) || 0,
      actions: geo.actions,
    }));
  }

  /**
   * Get placement breakdown (publisher platform + position)
   */
  async getPlacementInsights(
    campaignId: string,
    dateRange: { since: string; until: string }
  ): Promise<MetaPlacementInsight[]> {
    await this.rateLimit();

    const response = await this.axiosInstance.get(`/${campaignId}/insights`, {
      params: {
        access_token: this.accessToken,
        time_range: JSON.stringify(dateRange),
        breakdowns: 'publisher_platform,platform_position',
        fields: 'impressions,clicks,spend,actions',
        level: 'campaign',
      },
    });

    return response.data.data.map((placement: any) => {
      const actions = Array.isArray(placement.actions) ? placement.actions : [];
      const conversions = actions.reduce((sum: number, action: MetaAction) => {
        const actionType = String(action.actionType || action.action_type || "");
        if (actionType.includes('purchase') || actionType.includes('lead') || actionType.includes('conversion')) {
          return sum + (parseInt(action.value) || 0);
        }
        return sum;
      }, 0);

      return {
        publisherPlatform: placement.publisher_platform,
        platformPosition: placement.platform_position,
        impressions: parseInt(placement.impressions) || 0,
        clicks: parseInt(placement.clicks) || 0,
        spend: parseFloat(placement.spend) || 0,
        conversions,
        actions: placement.actions,
      };
    });
  }

  /**
   * Get daily placement breakdown (publisher platform + position)
   */
  async getCampaignDailyPlacementInsights(
    campaignId: string,
    dateRange: { since: string; until: string }
  ): Promise<MetaPlacementInsight[]> {
    await this.rateLimit();

    const response = await this.axiosInstance.get(`/${campaignId}/insights`, {
      params: {
        access_token: this.accessToken,
        time_range: JSON.stringify(dateRange),
        time_increment: 1,
        breakdowns: 'publisher_platform,platform_position',
        fields: 'impressions,clicks,spend,actions',
        level: 'campaign',
      },
    });

    return response.data.data.map((placement: any) => {
      const actions = Array.isArray(placement.actions) ? placement.actions : [];
      const conversions = actions.reduce((sum: number, action: MetaAction) => {
        const actionType = String(action.actionType || action.action_type || "");
        if (actionType.includes('purchase') || actionType.includes('lead') || actionType.includes('conversion')) {
          return sum + (parseInt(action.value) || 0);
        }
        return sum;
      }, 0);

      return {
        publisherPlatform: placement.publisher_platform,
        platformPosition: placement.platform_position,
        impressions: parseInt(placement.impressions) || 0,
        clicks: parseInt(placement.clicks) || 0,
        spend: parseFloat(placement.spend) || 0,
        conversions,
        actions: placement.actions,
        dateStart: placement.date_start,
        dateStop: placement.date_stop,
      };
    });
  }

  /**
   * Get ad sets for a campaign
   */
  async getAdSets(campaignId: string): Promise<MetaAdSet[]> {
    await this.rateLimit();

    const response = await this.axiosInstance.get(`/${campaignId}/adsets`, {
      params: {
        access_token: this.accessToken,
        fields: 'id,name,status,daily_budget,lifetime_budget,targeting,optimization_goal',
        limit: 100,
      },
    });

    return response.data.data.map((adSet: any) => ({
      id: adSet.id,
      name: adSet.name,
      status: adSet.status,
      dailyBudget: adSet.daily_budget ? parseFloat(adSet.daily_budget) / 100 : undefined,
      lifetimeBudget: adSet.lifetime_budget ? parseFloat(adSet.lifetime_budget) / 100 : undefined,
      targeting: adSet.targeting,
      optimizationGoal: adSet.optimization_goal,
    }));
  }

  /**
   * Get ads for an ad set
   */
  async getAds(adSetId: string): Promise<MetaAd[]> {
    await this.rateLimit();

    const response = await this.axiosInstance.get(`/${adSetId}/ads`, {
      params: {
        access_token: this.accessToken,
        fields: 'id,name,status,creative{id,title,body,image_url,video_id}',
        limit: 100,
      },
    });

    return response.data.data.map((ad: any) => ({
      id: ad.id,
      name: ad.name,
      status: ad.status,
      creative: ad.creative
        ? {
            id: ad.creative.id,
            title: ad.creative.title,
            body: ad.creative.body,
            imageUrl: ad.creative.image_url,
            videoId: ad.creative.video_id,
          }
        : undefined,
    }));
  }

  /**
   * Get ad-level insights
   */
  async getAdInsights(
    adId: string,
    dateRange: { since: string; until: string }
  ): Promise<MetaInsights> {
    await this.rateLimit();

    const response = await this.axiosInstance.get(`/${adId}/insights`, {
      params: {
        access_token: this.accessToken,
        time_range: JSON.stringify(dateRange),
        fields: 'impressions,reach,clicks,spend,actions,video_views,frequency,cpm,cpp,ctr,cpc',
        level: 'ad',
      },
    });

    const data = response.data.data[0];

    if (!data) {
      return this.createEmptyInsights();
    }

    return this.transformInsights(data);
  }

  /**
   * Transform Meta API insights to internal format
   */
  private transformInsights(data: any): MetaInsights {
    const impressions = parseInt(data.impressions) || 0;
    const reach = parseInt(data.reach) || 0;
    const clicks = parseInt(data.clicks) || 0;
    const spend = parseFloat(data.spend) || 0;
    const videoViews = parseInt(data.video_views) || 0;

    // Extract conversions from actions array
    const conversions = this.extractActionValue(data.actions, [
      'offsite_conversion.fb_pixel_purchase',
      'omni_purchase',
      'purchase',
      'offsite_conversion.fb_pixel_lead',
      'lead',
    ]);

    return {
      impressions,
      reach,
      clicks,
      spend,
      conversions,
      actions: data.actions,
      videoViews,
      frequency: parseFloat(data.frequency) || (reach > 0 ? impressions / reach : 0),
      cpm: parseFloat(data.cpm) || (impressions > 0 ? (spend / impressions) * 1000 : 0),
      cpp: parseFloat(data.cpp) || (reach > 0 ? (spend / reach) * 1000 : 0),
      ctr: parseFloat(data.ctr) || (impressions > 0 ? (clicks / impressions) * 100 : 0),
      cpc: parseFloat(data.cpc) || (clicks > 0 ? spend / clicks : 0),
      dateStart: data.date_start,
      dateStop: data.date_stop,
    };
  }

  /**
   * Extract specific action value from actions array
   */
  private extractActionValue(actions: MetaAction[] | undefined, actionTypes: string[]): number {
    if (!actions || !Array.isArray(actions)) {
      return 0;
    }

    for (const actionType of actionTypes) {
      const action = actions.find((a) => a.actionType === actionType || a['action_type'] === actionType);
      if (action) {
        return parseInt(action.value) || 0;
      }
    }

    return 0;
  }

  /**
   * Create empty insights object (for when no data is available)
   */
  private createEmptyInsights(): MetaInsights {
    return {
      impressions: 0,
      reach: 0,
      clicks: 0,
      spend: 0,
      conversions: 0,
      actions: [],
      videoViews: 0,
      frequency: 0,
      cpm: 0,
      cpp: 0,
      ctr: 0,
      cpc: 0,
      dateStart: '',
      dateStop: '',
    };
  }

  /**
   * Batch request - get insights for multiple campaigns
   */
  async getBatchCampaignInsights(
    campaignIds: string[],
    dateRange: { since: string; until: string }
  ): Promise<Map<string, MetaInsights>> {
    const results = new Map<string, MetaInsights>();

    // Process in batches of 5 to avoid rate limits
    const batchSize = 5;
    for (let i = 0; i < campaignIds.length; i += batchSize) {
      const batch = campaignIds.slice(i, i + batchSize);
      const promises = batch.map((id) => this.getCampaignInsights(id, dateRange));

      const batchResults = await Promise.allSettled(promises);

      batchResults.forEach((result, index) => {
        const campaignId = batch[index];
        if (result.status === 'fulfilled') {
          results.set(campaignId, result.value);
        } else {
          console.error(`Failed to fetch insights for campaign ${campaignId}:`, result.reason);
          results.set(campaignId, this.createEmptyInsights());
        }
      });

      // Add delay between batches
      if (i + batchSize < campaignIds.length) {
        await new Promise((resolve) => setTimeout(resolve, 1000));
      }
    }

    return results;
  }

  /**
   * Verify access token is valid
   */
  async verifyToken(): Promise<{ isValid: boolean; expiresAt?: Date; scopes?: string[] }> {
    try {
      const response = await this.axiosInstance.get('/debug_token', {
        params: {
          input_token: this.accessToken,
          access_token: this.accessToken,
        },
      });

      const data = response.data.data;

      return {
        isValid: data.is_valid,
        expiresAt: data.expires_at ? new Date(data.expires_at * 1000) : undefined,
        scopes: data.scopes,
      };
    } catch (error) {
      return { isValid: false };
    }
  }

  /**
   * Get long-lived access token (60 days) from short-lived token
   */
  static async exchangeToken(
    appId: string,
    appSecret: string,
    shortLivedToken: string
  ): Promise<{ accessToken: string; expiresIn: number }> {
    const response = await axios.get('https://graph.facebook.com/v19.0/oauth/access_token', {
      params: {
        grant_type: 'fb_exchange_token',
        client_id: appId,
        client_secret: appSecret,
        fb_exchange_token: shortLivedToken,
      },
    });

    return {
      accessToken: response.data.access_token,
      expiresIn: response.data.expires_in,
    };
  }
}

/**
 * Utility function to format date for Meta API
 */
export function formatMetaDate(date: Date): string {
  return date.toISOString().split('T')[0]; // YYYY-MM-DD
}

/**
 * Utility function to get date range for last N days
 */
export function getLastNDaysRange(days: number): { since: string; until: string } {
  const until = new Date();
  const since = new Date();
  since.setDate(since.getDate() - days);

  return {
    since: formatMetaDate(since),
    until: formatMetaDate(until),
  };
}
