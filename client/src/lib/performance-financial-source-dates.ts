export const datedFinancialSourceIds = (response: any, kind: "spend" | "revenue", currency: string): string[] | null => {
  if (response?.success !== true || !Array.isArray(response?.sources) || !currency) return null;
  const ids: string[] = [];
  for (const source of response.sources) {
    const id = String(source?.id || "").trim();
    const type = String(source?.sourceType || "").trim().toLowerCase();
    let mapping: any;
    try { mapping = typeof source?.mappingConfig === "string" ? JSON.parse(source.mappingConfig) : source?.mappingConfig; } catch { return null; }
    const mappedDate = String(mapping?.storedDateColumn || mapping?.dateColumn || "").trim();
    const dated = type === "csv" || type === "google_sheets" ? !!mappedDate
      : kind === "revenue" && (type === "hubspot" || type === "salesforce") ? !!String(mapping?.dateField || "").trim()
      : kind === "revenue" && type === "shopify" ? mapping?.materializationGranularity === "order" && !!mapping?.orderDateBasis
      : false;
    if (!id || source?.isActive === false || String(source?.currency || "").toUpperCase() !== currency || !dated
      || (kind === "revenue" && source?.materializedRevenueStatus !== "available")) return null;
    ids.push(id);
  }
  return new Set(ids).size === ids.length ? ids.sort() : null;
};

export const datedFinancialSourceSetsCompatible = (activeIds: string[] | null, currentIds: unknown, priorIds: unknown): boolean => {
  if (activeIds === null || !Array.isArray(currentIds) || !Array.isArray(priorIds)) return false;
  const normalize = (ids: unknown[]): string[] | null => {
    const values = ids.map((id) => String(id || "").trim()).sort();
    return values.every(Boolean) && new Set(values).size === values.length ? values : null;
  };
  const current = normalize(currentIds);
  const prior = normalize(priorIds);
  return current !== null && prior !== null
    && JSON.stringify(current) === JSON.stringify(activeIds)
    && prior.every((id) => activeIds.includes(id));
};

export const datedNativeRevenueResponsesCompatible = (current: any, prior: any): boolean => {
  const currentProperty = String(current?.propertyId || "").replace(/^properties\//, "");
  const priorProperty = String(prior?.propertyId || "").replace(/^properties\//, "");
  const currentCurrency = String(current?.currencyCode || "").trim().toUpperCase();
  const priorCurrency = String(prior?.currencyCode || "").trim().toUpperCase();
  const currentMetric = String(current?.revenueMetric || "").trim();
  const priorMetric = String(prior?.revenueMetric || "").trim();
  const currentRevenue = Number(current?.totals?.revenue);
  const priorRevenue = Number(prior?.totals?.revenue);
  if (current?.success !== true || prior?.success !== true || !currentProperty || currentProperty !== priorProperty
    || !currentCurrency || currentCurrency !== priorCurrency || !Number.isFinite(currentRevenue) || !Number.isFinite(priorRevenue)) return false;
  if (prior.historyBasis !== undefined && (prior.startDate !== current.startDate || prior.historyBasis?.endDate !== current.endDate
    || prior.endDate >= current.endDate || typeof prior.historyBasis?.revenue !== 'number' || !Number.isFinite(prior.historyBasis.revenue)
    || Math.abs(prior.historyBasis.revenue - currentRevenue) >= 0.005)) return false;
  if (!currentMetric) return currentRevenue === 0 && !priorMetric && priorRevenue === 0;
  return priorMetric === currentMetric || (!priorMetric && priorRevenue === 0);
};

// Financial snapshots are campaign-scoped. Only use their native-only revenue
// when both publications have the same verified window and no imported sources.
export const savedNativeRevenueComparison = (current: any, prior: any, campaignId: string, date: string, activeIds: string[] | null): number | null => {
  if (!campaignId || !/^\d{4}-\d{2}-\d{2}$/.test(date) || activeIds?.length !== 0 || current?.native?.success !== true
    || current.native.revenueMetric !== "totalRevenue" || !current.native.propertyId || date > current.native.endDate) return null;
  const valid = (response: any, endDate: string): boolean => {
    const row = response?.snapshot, financial = row?.metrics?.financialDaily, publication = row?.metrics?.revenuePublication;
    const window = financial?.currentValueWindow, revenue = financial?.inputs?.revenue, imported = response?.imported;
    return row?.campaignId === campaignId && row?.snapshotType === "financial_daily" && row?.reportingDate === endDate
      && financial?.version === "financial_daily_snapshot_v1" && financial.currency === current.native.currencyCode
      && window?.mode === "initial_import_to_latest_available_day" && window.startDate === current.native.startDate
      && window.endDate === endDate && window.dataThroughDate === endDate && window.startDate <= endDate
      && (!window.nativeDataThroughDate || window.nativeDataThroughDate === endDate)
      && !!window.reportingTimeZone && window.reportingTimeZone === current.snapshot?.metrics?.financialDaily?.currentValueWindow?.reportingTimeZone
      && revenue?.available === true && JSON.stringify(revenue.sources) === '["ga4"]'
      && typeof revenue.value === "string" && /^-?(?:0|[1-9]\d{0,7})(?:\.\d{1,2})?$/.test(revenue.value)
      && publication?.version === 1 && publication.reportingDate === endDate && publication.workId?.length > 0
      && Array.isArray(publication.pendingSourceIds) && publication.pendingSourceIds.length === 0
      && publication.sources && Object.keys(publication.sources).length === 0
      && Array.isArray(publication.display?.sources) && publication.display.sources.length === 0
      && typeof publication.display.nativeRevenue === "number" && Number.isFinite(publication.display.nativeRevenue)
      && Number(publication.display.nativeRevenue.toFixed(2)) === Number(revenue.value)
      && imported?.success === true && imported.platformContext === "ga4" && imported.endDate === endDate
      && imported.currency === financial.currency && imported.totalRevenue === 0
      && Array.isArray(imported.sourceIds) && imported.sourceIds.length === 0;
  };
  if (!valid(current, current.native.endDate) || !valid(prior, date)
    || typeof current.native.totals?.revenue !== "number" || !Number.isFinite(current.native.totals.revenue)
    || Number(current.native.totals.revenue.toFixed(2)) !== Number(current.snapshot.metrics.financialDaily.inputs.revenue.value)) return null;
  return Number(prior.snapshot.metrics.financialDaily.inputs.revenue.value);
};
