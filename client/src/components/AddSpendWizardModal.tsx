import { useEffect, useMemo, useRef, useState } from "react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from "@/components/ui/alert-dialog";
import { useToast } from "@/hooks/use-toast";
import { SimpleGoogleSheetsAuth } from "@/components/SimpleGoogleSheetsAuth";
import { InstagramSpendSetup } from "@/components/InstagramSpendSetup";
import { getFinancialImportRequestId, completeFinancialImportRequest } from "@/lib/utils";
import {
  Loader2, AlertCircle, Clock,
  ArrowLeft, Upload, FileSpreadsheet, Trash2, Zap, Instagram,
} from "lucide-react";

type Step =
  | "select"
  | "ad_platform"
  | "instagram"
  | "csv"
  | "csv_map"
  | "paste"
  | "sheets_choose"
  | "sheets_map"
  | "manual";

type AdPlatform = "linkedin" | "meta" | "google_ads";
type SpendPlatformContext = "ga4" | "linkedin" | "meta" | "google_ads" | "instagram" | "tiktok" | "google_sheets" | "custom_integration";

const ENABLE_AD_PLATFORM_TEST_MODE = String(import.meta.env.VITE_ENABLE_AD_PLATFORM_TEST_MODE || "").toLowerCase() === "true";

type LinkedInSpendCampaign = {
  id: string;
  name: string;
  status: string;
  spend: number;
  impressions: number;
  clicks: number;
};

type GoogleAdsSpendCustomer = {
  id: string;
  descriptiveName?: string;
  resourceName?: string;
  manager?: boolean;
};
type CsvPreview = {
  success: boolean;
  fileName?: string;
  headers?: string[];
  sampleRows?: Array<Record<string, string>>;
  rowCount?: number;
  error?: string;
};

const isCsvDateLikeValue = (value: unknown) => {
  const raw = String(value ?? "").trim();
  if (!raw || /^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(raw)) return false;
  return !Number.isNaN(new Date(raw).getTime());
};
const isCsvDateLikeHeader = (header: string) =>
  /(^|[_\s-])(date|day|timestamp)($|[_\s-])/i.test(header.trim());

const isRegularCsvSpendSource = (source: any) => source?.isActive !== false &&
  String(source?.sourceType || "").toLowerCase() === "csv" && !String(source?.id || "").startsWith("instagram-email-");

const isGoogleAdsSpendSource = (source: any) => {
  if (source?.isActive === false || String(source?.sourceType || "").toLowerCase() !== "ad_platforms") return false;
  if (String(source?.displayName || "").trim() === "Google Ads") return true;
  try {
    const mapping = source?.mappingConfig ? JSON.parse(String(source.mappingConfig)) : {};
    return String(mapping?.platform || "").trim().toLowerCase() === "google_ads";
  } catch { return false; }
};

export function AddSpendWizardModal(props: {
  campaignId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  currency?: string;
  dateRange?: string; // spend is always distributed across this period (date-agnostic import)
  platformContext?: SpendPlatformContext;
  initialStep?: Step;
  lockInitialStep?: boolean;
  initialSource?: { id?: string; sourceType?: string; mappingConfig?: string | null; displayName?: string | null };
  onProcessed?: () => void;
}) {
  const { toast } = useToast();
  const isEditing = Boolean(props.initialSource?.id);
  const [step, setStep] = useState<Step>("select");

  // Compute the correct step for the current initialSource
  const prevOpenRef = useRef(false);
  if (props.open && !prevOpenRef.current) {
    // Modal just opened — set step synchronously during render (no flash)
    const targetStep: Step = (() => {
      if (!props.initialSource?.id) return props.initialStep || "select";
      const st = String((props.initialSource as any)?.sourceType || "").toLowerCase();
      if (st === "google_sheets") return "sheets_choose";
      if (st === "csv") return "csv";
      if (st === "ad_platforms") { try { if (JSON.parse(props.initialSource?.mappingConfig || '{}').platform === 'instagram') return 'instagram'; } catch { /* Existing validation handles malformed mappings. */ } }
      if (st === "linkedin_api" || st === "meta_api" || st === "google_ads_api" || st === "ad_platforms") return "ad_platform";
      if (st === "manual") return "manual";
      return "select";
    })();
    if (step !== targetStep) setStep(targetStep);
  }
  prevOpenRef.current = props.open;

  const [csvFile, setCsvFile] = useState<File | null>(null);
  const [csvPreview, setCsvPreview] = useState<CsvPreview | null>(null);
  const [isCsvPreviewing, setIsCsvPreviewing] = useState(false);
  const [isProcessing, setIsProcessing] = useState(false);
  const [csvInputKey, setCsvInputKey] = useState(0);
  const [pasteText, setPasteText] = useState<string>("");
  const [showSheetsConnect, setShowSheetsConnect] = useState(false);

  const [spendColumn, setSpendColumn] = useState<string>("");
  const [spendDateColumn, setSpendDateColumn] = useState<string>("");

  const [campaignKeyColumn, setCampaignKeyColumn] = useState<string>("");
  const [campaignKeyValues, setCampaignKeyValues] = useState<string[]>([]);
  const [campaignKeySearch, setCampaignKeySearch] = useState<string>("");
  const [campaignDisplayName, setCampaignDisplayName] = useState<string>("");

  const CAMPAIGN_COL_NONE = "__none__";

  const [manualAmount, setManualAmount] = useState<string>("");

  const [sheetsConnections, setSheetsConnections] = useState<Array<any>>([]);
  const [hasGoogleSheetsSpendSource, setHasGoogleSheetsSpendSource] = useState(false);
  const [activeCsvSpendSources, setActiveCsvSpendSources] = useState<Array<any>>([]);
  const [isRemovingCsvSpendSource, setIsRemovingCsvSpendSource] = useState(false);
  const [activeGoogleAdsSpendSources, setActiveGoogleAdsSpendSources] = useState<Array<any>>([]);
  const [googleAdsSpendConnected, setGoogleAdsSpendConnected] = useState(false);
  const [isRemovingGoogleAdsSpend, setIsRemovingGoogleAdsSpend] = useState(false);
  const [selectedSheetConnectionId, setSelectedSheetConnectionId] = useState<string>("");
  const [sheetsPreview, setSheetsPreview] = useState<any>(null);
  const [isSheetsLoading, setIsSheetsLoading] = useState(false);
  const [isRemovingSheet, setIsRemovingSheet] = useState(false);
  const sheetsConnectionsCampaignRef = useRef<string>("");
  const getSheetConnectionLabel = (connection: any) => {
    const spreadsheetId = String(connection?.spreadsheetId || "").trim();
    const spreadsheetName = String(connection?.spreadsheetName || "").trim();
    const sheetName = String(connection?.sheetName || "").trim();
    const generatedSpreadsheetName = spreadsheetId ? `Spreadsheet ${spreadsheetId}` : "";
    if (sheetName && spreadsheetName === generatedSpreadsheetName) return sheetName;
    if (spreadsheetName && sheetName && spreadsheetName !== sheetName) return `${spreadsheetName} - ${sheetName}`;
    return sheetName || spreadsheetName || spreadsheetId || "Google Sheet";
  };

  // Ad platform state
  const [selectedPlatform, setSelectedPlatform] = useState<AdPlatform | null>(null);
  const [linkedInPreview, setLinkedInPreview] = useState<{
    adAccountId?: string;
    adAccountName?: string;
    campaigns: LinkedInSpendCampaign[];
    totalSpend: number;
    currency: string;
    dateRange?: string;
  } | null>(null);
  const [selectedLinkedInCampaignIds, setSelectedLinkedInCampaignIds] = useState<string[]>([]);
  const [isLinkedInLoading, setIsLinkedInLoading] = useState(false);
  const [linkedInConnectionStatus, setLinkedInConnectionStatus] = useState<{ connected: boolean; adAccountName?: string } | null>(null);
  const [metaStatus, setMetaStatus] = useState<{ connected: boolean; testMode?: boolean; message?: string } | null>(null);

  // Ad platform spend preview (Meta / Google Ads)
  const [adPlatformPreview, setAdPlatformPreview] = useState<{
    platform: string;
    totalSpend: number;
    daysWithData: number;
    dateRange: string;
  } | null>(null);
  const [adPlatformStartDate, setAdPlatformStartDate] = useState<string>(() => new Date(Date.now() - 90 * 86400000).toISOString().slice(0, 10));
  const [adPlatformEndDate, setAdPlatformEndDate] = useState<string>(() => new Date().toISOString().slice(0, 10));
  const [isAdPlatformLoading, setIsAdPlatformLoading] = useState(false);

  // Meta / Google Ads connection state
  const [adPlatformConnected, setAdPlatformConnected] = useState(false);
  const [adPlatformConnectionName, setAdPlatformConnectionName] = useState<string>("");
  const [isAdPlatformTestMode, setIsAdPlatformTestMode] = useState(false);
  const [isAdPlatformConnecting, setIsAdPlatformConnecting] = useState(false);
  const [adPlatformCampaigns, setAdPlatformCampaigns] = useState<Array<{
    id: string; name: string; spend: number; impressions: number; clicks: number;
  }>>([]);
  const [selectedAdPlatformCampaignIds, setSelectedAdPlatformCampaignIds] = useState<string[]>([]);
  const [googleAdsSpendCustomers, setGoogleAdsSpendCustomers] = useState<GoogleAdsSpendCustomer[]>([]);
  const [selectedGoogleAdsCustomerId, setSelectedGoogleAdsCustomerId] = useState<string>("");
  const [googleAdsPendingAuthorization, setGoogleAdsPendingAuthorization] = useState<unknown | null>(null);
  const [googleAdsServiceAccountStatus, setGoogleAdsServiceAccountStatus] = useState<{ enabled: boolean; email: string | null; selfService?: boolean } | null>(null);
  const [googleAdsServiceAccountCustomerId, setGoogleAdsServiceAccountCustomerId] = useState("");
  const [isGoogleAdsServiceAccountConnecting, setIsGoogleAdsServiceAccountConnecting] = useState(false);
  const [googleAdsPreparedAccess, setGoogleAdsPreparedAccess] = useState<{ customerId: string; email: string } | null>(null);
  const [isGoogleAdsAccessPreparing, setIsGoogleAdsAccessPreparing] = useState(false);
  const googleAdsAccessRequest = useRef(0);
  useEffect(() => {
    googleAdsAccessRequest.current++;
    setGoogleAdsPreparedAccess(null);
    setGoogleAdsServiceAccountStatus(null);
    setGoogleAdsServiceAccountCustomerId("");
    setIsGoogleAdsAccessPreparing(false);
    setIsGoogleAdsServiceAccountConnecting(false);
    return () => { googleAdsAccessRequest.current++; };
  }, [props.campaignId, props.open]);

  // LinkedIn OAuth in-modal flow
  const [linkedInAuthStep, setLinkedInAuthStep] = useState<"idle" | "connecting" | "select_account">("idle");
  const [linkedInAdAccounts, setLinkedInAdAccounts] = useState<Array<{ id: string; name: string }>>([]);
  const [selectedLinkedInAdAccount, setSelectedLinkedInAdAccount] = useState<string>("");
  const [isLinkedInConnecting, setIsLinkedInConnecting] = useState(false);
  const [isLinkedInTestMode, setIsLinkedInTestMode] = useState(false);

  const prefillKeyRef = useRef<string | null>(null);
  const suppressCampaignResetRef = useRef(false);
  const campaignKeyTouchedRef = useRef(false);
  const autoDateDecisionRef = useRef<string | null>(null);
  const [csvPrefillMapping, setCsvPrefillMapping] = useState<any>(null);
  const [csvEditNotice, setCsvEditNotice] = useState<string>("");
  const currentCsvFileName = isEditing && String(props.initialSource?.sourceType || "").toLowerCase() === "csv"
    ? String(props.initialSource?.displayName || csvPrefillMapping?.displayName || csvPreview?.fileName || "").trim()
    : "";
  const editingExistingUndatedGa4Csv = isEditing
    && String(props.initialSource?.sourceType || "").toLowerCase() === "csv"
    && !!csvPrefillMapping
    && !String(csvPrefillMapping?.storedDateColumn || csvPrefillMapping?.dateColumn || "");
  const requiresDatedGa4Csv = props.platformContext === "ga4" && !editingExistingUndatedGa4Csv;

  useEffect(() => {
    if (props.open && props.initialSource) return;
      prefillKeyRef.current = null;
      autoDateDecisionRef.current = null;
      // Don't reset step here — we set it correctly on open below
      setCsvFile(null);
      setCsvPreview(null);
      setCsvInputKey((k) => k + 1);
      setIsCsvPreviewing(false);
      setIsProcessing(false);
      setSpendColumn("");
      setSpendDateColumn("");
      setCampaignKeyColumn("");
      setCampaignKeyValues([]);
      setCampaignKeySearch("");
      setCampaignDisplayName("");
      setManualAmount("");
      setPasteText("");
      setShowSheetsConnect(false);
      setSelectedSheetConnectionId("");
      setSheetsPreview(null);
      setIsSheetsLoading(false);
      setCsvPrefillMapping(null);
      setCsvEditNotice("");
      setSelectedPlatform(null);
      setLinkedInPreview(null);
      setSelectedLinkedInCampaignIds([]);
      setIsLinkedInLoading(false);
      setLinkedInConnectionStatus(null);
      setMetaStatus(null);
      setAdPlatformPreview(null);
      setAdPlatformStartDate(new Date(Date.now() - 90 * 86400000).toISOString().slice(0, 10));
      setAdPlatformEndDate(new Date().toISOString().slice(0, 10));
      setIsAdPlatformLoading(false);
      setLinkedInAuthStep("idle");
      setLinkedInAdAccounts([]);
      setSelectedLinkedInAdAccount("");
      setIsLinkedInConnecting(false);
      setIsLinkedInTestMode(false);
      setAdPlatformConnected(false);
      setAdPlatformConnectionName("");
      setIsAdPlatformTestMode(false);
      setIsAdPlatformConnecting(false);
      setAdPlatformCampaigns([]);
      setSelectedAdPlatformCampaignIds([]);
      setGoogleAdsSpendCustomers([]);
      setSelectedGoogleAdsCustomerId("");
      setGoogleAdsPendingAuthorization(null);
      setGoogleAdsServiceAccountStatus(null);
      setGoogleAdsServiceAccountCustomerId("");
      setIsGoogleAdsServiceAccountConnecting(false);
      setGoogleAdsSpendConnected(false);
      setActiveGoogleAdsSpendSources([]);
  }, [props.open, props.initialSource]);

  // Prefill when editing an existing spend source (e.g., after ROAS/ROI are computed).
  useEffect(() => {
    if (!props.open) return;
    if (!props.initialSource) return;

    const src = props.initialSource as any;
    const key = String(src?.id || "") + "|" + String(src?.sourceType || "") + "|" + String(src?.mappingConfig || "");
    if (prefillKeyRef.current === key) return;
    prefillKeyRef.current = key;

    let mapping: any = null;
    try {
      mapping = src?.mappingConfig ? JSON.parse(String(src.mappingConfig)) : null;
    } catch {
      mapping = null;
    }

    const sourceType = String(src?.sourceType || "").toLowerCase();
    const mapSpend = mapping?.spendColumn ? String(mapping.spendColumn) : "";
    const mapDate = mapping?.dateColumn ? String(mapping.dateColumn) : "";
    const mapCampaignCol = mapping?.campaignColumn ? String(mapping.campaignColumn) : "";
    const mapCampaignVals = Array.isArray(mapping?.campaignValues)
      ? mapping.campaignValues.map((v: any) => String(v ?? "").trim()).filter((v: string) => !!v)
      : (mapping?.campaignValue ? [String(mapping.campaignValue).trim()] : []);

    if (sourceType === "google_sheets") {
      setStep("sheets_choose");
      if (mapSpend) setSpendColumn(mapSpend);
      if (mapDate) setSpendDateColumn(mapDate);
      if (mapCampaignCol) {
        // Prevent the "campaign column changed" effect from wiping prefilled values.
        suppressCampaignResetRef.current = true;
        setCampaignKeyColumn(mapCampaignCol);
      }
      if (mapCampaignVals.length) setCampaignKeyValues(mapCampaignVals);
      setCampaignDisplayName(String(mapping?.campaignDisplayName || ""));

      const connectionId = String(mapping?.connectionId || "").trim();
      if (connectionId) {
        setSelectedSheetConnectionId(connectionId);
      }
      const savedHeaders = Array.isArray(mapping?.sheetHeaders) ? mapping.sheetHeaders.map((h: any) => String(h ?? "")).filter(Boolean) : [];
      const savedSampleRows = Array.isArray(mapping?.sheetSampleRows) ? mapping.sheetSampleRows : [];
      const savedRowCount = Number.isFinite(mapping?.sheetRowCount) ? Number(mapping.sheetRowCount) : undefined;
      if (savedHeaders.length) {
        setCsvPreview({
          success: true,
          fileName: mapping?.displayName || src?.displayName || "Google Sheets",
          headers: savedHeaders,
          sampleRows: savedSampleRows,
          rowCount: savedRowCount,
        });
      }
      return;
    }

    if (sourceType === "csv") {
      setStep("csv");
      setCsvFile(null);
      setCsvPrefillMapping(mapping);
      setCsvEditNotice("Re-upload to replace the stored rows, or continue with the saved data to update campaign selections.");
      // If we saved preview metadata (headers + sample rows) in mappingConfig, hydrate it so the mapping UI renders immediately.
      const savedHeaders = Array.isArray(mapping?.csvHeaders) ? mapping.csvHeaders.map((h: any) => String(h ?? "")).filter(Boolean) : [];
      const savedSampleRows = Array.isArray(mapping?.csvSampleRows) ? mapping.csvSampleRows : [];
      const savedRowCount = Number.isFinite(mapping?.csvRowCount) ? Number(mapping.csvRowCount) : undefined;
      if (savedHeaders.length) {
        setCsvPreview({
          success: true,
          fileName: mapping?.displayName || src?.displayName || "CSV spend",
          headers: savedHeaders,
          sampleRows: savedSampleRows,
          rowCount: savedRowCount,
        });
      } else {
        setCsvPreview(null);
      }
      if (mapCampaignCol) {
        suppressCampaignResetRef.current = true;
        setCampaignKeyColumn(mapCampaignCol);
      }
      if (mapCampaignVals.length) setCampaignKeyValues(mapCampaignVals);
      setCampaignDisplayName(String(mapping?.campaignDisplayName || ""));
      if (mapSpend) setSpendColumn(mapSpend);
      if (mapDate) setSpendDateColumn(mapDate);
      return;
    }

    if (sourceType === "linkedin_api") {
      setStep("ad_platform");
      setSelectedPlatform("linkedin");
      // Pre-populate test mode state if this was a test mode source
      if (mapping?.testMode) {
        setIsLinkedInTestMode(true);
        // Show ALL mock campaigns (not just previously selected), pre-check the ones that were selected
        const allMockCampaigns: LinkedInSpendCampaign[] = [
          { id: "mock-001", name: "Brand Awareness Q1 2025", status: "active", spend: 4250.50, impressions: 145230, clicks: 3845 },
          { id: "mock-002", name: "Lead Generation - Tech Professionals", status: "active", spend: 3180.25, impressions: 89420, clicks: 2156 },
          { id: "mock-003", name: "Product Launch - Enterprise Software", status: "active", spend: 6890.75, impressions: 203450, clicks: 5234 },
          { id: "mock-004", name: "Recruitment Marketing Campaign", status: "paused", spend: 1250.00, impressions: 45120, clicks: 892 },
        ];
        setLinkedInPreview({
          adAccountId: mapping.adAccountId || "test-account",
          adAccountName: mapping.adAccountName || "Test Mode",
          campaigns: allMockCampaigns,
          totalSpend: allMockCampaigns.reduce((s, c) => s + c.spend, 0),
          currency: mapping.currency || props.currency || "USD",
        });
        // Pre-select only the previously selected campaigns
        setSelectedLinkedInCampaignIds(
          Array.isArray(mapping.selectedCampaignIds) ? mapping.selectedCampaignIds : allMockCampaigns.map(c => c.id)
        );
        setLinkedInConnectionStatus({ connected: true, adAccountName: mapping.adAccountName || "Test Mode" });
      }
      return;
    }

    if (sourceType === "ad_platforms") {
      if (mapping?.platform === 'instagram') { setStep('instagram'); return; }
      setStep("ad_platform");
      const platform = String(mapping?.platform || "meta") as AdPlatform;
      setSelectedPlatform(platform);
      setAdPlatformConnected(true);
      setAdPlatformConnectionName(mapping?.adAccountName || "Connected Account");
      setIsAdPlatformTestMode(platform === "meta" && !!mapping?.testMode);
      // Fetch ALL campaigns from daily-metrics, then pre-select previously selected ones
      const prevSelectedIds = Array.isArray(mapping?.selectedCampaignIds) ? mapping.selectedCampaignIds : null;
      fetchAdPlatformPreview(platform).then(() => {
        if (prevSelectedIds) {
          setSelectedAdPlatformCampaignIds(prevSelectedIds);
        }
      });
      return;
    }

    if (sourceType === "manual") {
      setStep("manual");
      const savedAmount =
        (mapping && typeof (mapping as any).amount === "number") ? Number((mapping as any).amount) :
          (mapping && typeof (mapping as any).amount === "string") ? parseFloat(String((mapping as any).amount)) :
            null;
      if (savedAmount && Number.isFinite(savedAmount)) {
        setManualAmount(String(savedAmount));
      }
      return;
    }
  }, [props.open, props.initialSource]);

  useEffect(() => {
    if (!props.open) return;
    if (sheetsConnectionsCampaignRef.current !== props.campaignId) {
      sheetsConnectionsCampaignRef.current = props.campaignId;
      setSheetsConnections([]);
    }
    let mounted = true;
    (async () => {
      try {
        // Only load Spend-purpose connections for this modal (avoid pre-filling from Revenue connections).
        const resp = await fetch(`/api/campaigns/${props.campaignId}/google-sheets-connections?purpose=spend`, { credentials: "include" });
        if (!resp.ok) return;
        const json = await resp.json().catch(() => null);
        const conns = Array.isArray(json?.connections) ? json.connections : Array.isArray(json) ? json : [];
        if (!mounted) return;
        setSheetsConnections(conns.filter((c: any) => c && c.isActive !== false));
      } catch {
        // Keep existing content stable; connection refresh is intentionally silent.
      }
    })();
    return () => { mounted = false; };
  }, [props.open, props.campaignId]);

  useEffect(() => {
    if (!props.open) return;
    let mounted = true;
    setHasGoogleSheetsSpendSource(false);
    setActiveCsvSpendSources([]);
    setActiveGoogleAdsSpendSources([]);
    setGoogleAdsSpendConnected(false);
    (async () => {
      try {
        const contextQuery = props.platformContext ? `?platformContext=${encodeURIComponent(props.platformContext)}` : "";
        const [resp, connectionResp] = await Promise.all([
          fetch(`/api/campaigns/${props.campaignId}/spend-sources${contextQuery}`, { credentials: "include" }),
          props.platformContext === "ga4"
            ? fetch(`/api/google-ads/${props.campaignId}/connection?spendPreview=1`, { credentials: "include", cache: "no-store" })
            : Promise.resolve(null),
        ]);
        const [json, connectionJson] = await Promise.all([
          resp.json().catch(() => null),
          connectionResp?.json().catch(() => null),
        ]);
        if (!mounted) return;
        setGoogleAdsSpendConnected(connectionJson?.connected === true);
        if (!resp.ok || json?.success !== true) return;
        const sources = Array.isArray(json?.sources) ? json.sources : [];
        setHasGoogleSheetsSpendSource(sources.some((source: any) => source?.isActive !== false && String(source?.sourceType || "").toLowerCase() === "google_sheets"));
        setActiveCsvSpendSources(sources.filter(isRegularCsvSpendSource));
        setActiveGoogleAdsSpendSources(sources.filter(isGoogleAdsSpendSource));
      } catch {
        // Keep the existing chooser stable when source or connection status is unavailable.
      }
    })();
    return () => { mounted = false; };
  }, [props.open, props.campaignId, props.platformContext]);

  const savedSheetHeaders = useMemo(() => {
    if (!isEditing || step !== "sheets_map") return [];
    return Array.from(new Set([spendColumn, spendDateColumn, campaignKeyColumn].map((v) => String(v || "").trim()).filter(Boolean)));
  }, [isEditing, step, spendColumn, spendDateColumn, campaignKeyColumn]);
  const headers = csvPreview?.headers || savedSheetHeaders;
  const sampleRows = csvPreview?.sampleRows || [];

  const inferredSpendColumn = useMemo(() => {
    if (!headers.length) return "";
    const lc = headers.map((h) => ({ h, l: h.toLowerCase() }));
    return lc.find((x) => x.l === "spend" || x.l.includes("spend") || x.l.includes("cost") || x.l.includes("amount"))?.h || "";
  }, [headers]);

  const inferredCampaignColumn = useMemo(() => {
    if (!headers.length) return "";
    const lc = headers.map((h) => ({ h, l: h.toLowerCase() }));
    // Prefer explicit id, then name, then generic "campaign"
    return (
      lc.find((x) => x.l === "campaign id" || x.l === "campaign_id" || x.l.includes("campaign id") || x.l.includes("campaign_id"))?.h ||
      lc.find((x) => x.l === "campaign name" || x.l === "campaign_name" || x.l.includes("campaign name") || x.l.includes("campaign_name"))?.h ||
      lc.find((x) => x.l === "campaign" || x.l.includes("campaign"))?.h ||
      ""
    );
  }, [headers]);

  const effectiveCampaignColumn = useMemo(
    () => campaignKeyColumn || inferredCampaignColumn || "",
    [campaignKeyColumn, inferredCampaignColumn]
  );
  const dateColumnHeaders = step === "csv_map"
    ? headers.filter((header: string) => {
        if (header === spendColumn || header === effectiveCampaignColumn) return false;
        if (isCsvDateLikeHeader(header)) return true;
        const nonEmptyValues = sampleRows
          .map((row: any) => String(row?.[header] ?? "").trim())
          .filter(Boolean);
        if (nonEmptyValues.length === 0) return header === spendDateColumn;
        return nonEmptyValues.every(isCsvDateLikeValue);
      })
    : headers.filter((header: string) => header !== spendColumn && header !== effectiveCampaignColumn);

  useEffect(() => {
    if (
      step === "csv_map"
      && spendDateColumn
      && (spendDateColumn === spendColumn || spendDateColumn === effectiveCampaignColumn)
    ) {
      setSpendDateColumn("");
    }
  }, [step, spendDateColumn, spendColumn, effectiveCampaignColumn]);

  useEffect(() => {
    if (!csvPreview?.success) return;
    if (!spendColumn && inferredSpendColumn) setSpendColumn(inferredSpendColumn);
    // If a campaign identifier column is present (e.g. "Campaign") and the user hasn't explicitly picked/cleared it,
    // auto-select it so the UI reflects the detected identifier.
    if (!campaignKeyColumn && inferredCampaignColumn && !campaignKeyTouchedRef.current) {
      setCampaignKeyColumn(inferredCampaignColumn);
    }
  }, [csvPreview, inferredSpendColumn, spendColumn, campaignKeyColumn, inferredCampaignColumn]);

  const uniqueCampaignKeyValues = useMemo(() => {
    if (!effectiveCampaignColumn) return [];
    if ((!Array.isArray(sampleRows) || sampleRows.length === 0) && step === "sheets_map" && isEditing) {
      return campaignKeyValues;
    }
    const set = new Set<string>();
    for (const r of sampleRows) {
      const v = String((r as any)[effectiveCampaignColumn] ?? "").trim();
      if (v) set.add(v);
    }
    const all = Array.from(set);
    const q = campaignKeySearch.trim().toLowerCase();
    const filtered = q ? all.filter((x) => x.toLowerCase().includes(q)) : all;
    return filtered.slice(0, 200);
  }, [effectiveCampaignColumn, sampleRows, campaignKeySearch, step, isEditing, campaignKeyValues]);

  const previewRows = useMemo(() => {
    if (!Array.isArray(sampleRows) || sampleRows.length === 0) return [];
    if (campaignKeyValues.length === 0) return sampleRows;
    if (!effectiveCampaignColumn) return sampleRows;
    const set = new Set(campaignKeyValues);
    return sampleRows.filter((r: any) => set.has(String(r?.[effectiveCampaignColumn] ?? "").trim()));
  }, [sampleRows, campaignKeyValues, effectiveCampaignColumn]);

  const requiresCampaignValueSelection = useMemo(() => {
    return !!effectiveCampaignColumn && uniqueCampaignKeyValues.length > 0 && campaignKeyValues.length === 0;
  }, [effectiveCampaignColumn, uniqueCampaignKeyValues, campaignKeyValues]);

  const canRecalculateCsvEditWithoutReupload = useMemo(() => {
    if (!isEditing || csvFile) return true;
    if (!csvPrefillMapping) return false;

    const storedSpendRows = Array.isArray(csvPrefillMapping?.csvStoredSpendRows)
      ? csvPrefillMapping.csvStoredSpendRows
      : null;

    const sampleRows = Array.isArray(csvPrefillMapping?.csvSampleRows)
      ? csvPrefillMapping.csvSampleRows
      : null;
    const sampleRowCount = Number.isFinite(csvPrefillMapping?.csvRowCount)
      ? Number(csvPrefillMapping.csvRowCount)
      : null;
    const hasCompleteSampleDataset = !!sampleRows && sampleRows.length > 0 && sampleRowCount !== null && sampleRowCount <= sampleRows.length;

    const storedSpendColumn = String(csvPrefillMapping?.storedSpendColumn || csvPrefillMapping?.spendColumn || "");
    const storedCampaignColumn = String(csvPrefillMapping?.storedCampaignColumn || csvPrefillMapping?.campaignColumn || "");
    const storedDateColumn = String(csvPrefillMapping?.storedDateColumn || csvPrefillMapping?.dateColumn || "");

    const spendColumnMatches = !spendColumn || !storedSpendColumn || spendColumn === storedSpendColumn;
    const dateColumnMatches = String(spendDateColumn || "") === storedDateColumn;
    const campaignColumnMatches =
      (!effectiveCampaignColumn && !storedCampaignColumn) ||
      (!!effectiveCampaignColumn && !!storedCampaignColumn && effectiveCampaignColumn === storedCampaignColumn);

    return (Array.isArray(storedSpendRows) && storedSpendRows.length > 0 || hasCompleteSampleDataset)
      && spendColumnMatches
      && dateColumnMatches
      && campaignColumnMatches;
  }, [isEditing, csvFile, csvPrefillMapping, spendColumn, spendDateColumn, effectiveCampaignColumn]);

  const hasMeaningfulCsvEditChanges = useMemo(() => {
    if (!isEditing) return true;
    if (csvFile) return true;
    if (!csvPrefillMapping) return false;

    const initialSpendColumn = String(csvPrefillMapping?.spendColumn || "");
    const initialDateColumn = String(csvPrefillMapping?.storedDateColumn || csvPrefillMapping?.dateColumn || "");
    const initialCampaignColumn = String(csvPrefillMapping?.campaignColumn || "");
    const initialCampaignValues = Array.isArray(csvPrefillMapping?.campaignValues)
      ? csvPrefillMapping.campaignValues.map((v: any) => String(v ?? "").trim()).filter((v: string) => !!v)
      : (csvPrefillMapping?.campaignValue ? [String(csvPrefillMapping.campaignValue).trim()] : []);
    const initialCampaignDisplayName = String(csvPrefillMapping?.campaignDisplayName || "");

    const currentCampaignColumn = String(effectiveCampaignColumn || "");
    const currentCampaignValues = campaignKeyValues.map((v) => String(v ?? "").trim()).filter(Boolean);

    if (String(spendColumn || "") !== initialSpendColumn) return true;
    if (String(spendDateColumn || "") !== initialDateColumn) return true;
    if (currentCampaignColumn !== initialCampaignColumn) return true;
    if (String(campaignDisplayName || "").trim() !== initialCampaignDisplayName) return true;
    if (currentCampaignValues.length !== initialCampaignValues.length) return true;

    const initialSet = new Set(initialCampaignValues);
    for (const value of currentCampaignValues) {
      if (!initialSet.has(value)) return true;
    }
    return false;
  }, [isEditing, csvFile, csvPrefillMapping, spendColumn, spendDateColumn, effectiveCampaignColumn, campaignKeyValues, campaignDisplayName]);

  const hasMeaningfulSheetsEditChanges = useMemo(() => {
    if (!isEditing) return true;
    if (!props.initialSource?.mappingConfig) return false;

    let initialMapping: any = null;
    try {
      initialMapping = JSON.parse(String(props.initialSource.mappingConfig));
    } catch {
      initialMapping = null;
    }
    if (!initialMapping) return false;

    const initialSpendColumn = String(initialMapping?.spendColumn || "");
    const initialDateColumn = String(initialMapping?.dateColumn || "");
    const initialCampaignColumn = String(initialMapping?.campaignColumn || "");
    const initialConnectionId = String(initialMapping?.connectionId || "");
    const initialCampaignDisplayName = String(initialMapping?.campaignDisplayName || "");
    const initialCampaignValues = Array.isArray(initialMapping?.campaignValues)
      ? initialMapping.campaignValues.map((v: any) => String(v ?? "").trim()).filter((v: string) => !!v)
      : (initialMapping?.campaignValue ? [String(initialMapping.campaignValue).trim()] : []);

    const currentCampaignColumn = String(effectiveCampaignColumn || "");
    const currentCampaignValues = campaignKeyValues.map((v) => String(v ?? "").trim()).filter(Boolean);
    const currentConnectionId = String(selectedSheetConnectionId || "");

    if (String(spendColumn || "") !== initialSpendColumn) return true;
    if (String(spendDateColumn || "") !== initialDateColumn) return true;
    if (currentCampaignColumn !== initialCampaignColumn) return true;
    if (currentConnectionId !== initialConnectionId) return true;
    if (String(campaignDisplayName || "").trim() !== initialCampaignDisplayName) return true;
    if (currentCampaignValues.length !== initialCampaignValues.length) return true;

    const initialSet = new Set(initialCampaignValues);
    for (const value of currentCampaignValues) {
      if (!initialSet.has(value)) return true;
    }
    return false;
  }, [isEditing, props.initialSource?.mappingConfig, spendColumn, spendDateColumn, effectiveCampaignColumn, campaignKeyValues, campaignDisplayName, selectedSheetConnectionId]);

  const hasMeaningfulManualEditChanges = useMemo(() => {
    if (!isEditing) return true;
    if (!props.initialSource?.mappingConfig) return false;

    let initialMapping: any = null;
    try {
      initialMapping = JSON.parse(String(props.initialSource.mappingConfig));
    } catch {
      initialMapping = null;
    }
    if (!initialMapping) return false;

    const initialAmount = Number(String(initialMapping?.amount ?? "").replace(/[$,]/g, ""));
    const currentAmount = Number(String(manualAmount ?? "").replace(/[$,]/g, ""));
    return Number.isFinite(initialAmount) && Number.isFinite(currentAmount) && initialAmount !== currentAmount;
  }, [isEditing, props.initialSource?.mappingConfig, manualAmount]);

  const hasMeaningfulAdPlatformEditChanges = useMemo(() => {
    if (!isEditing) return true;
    if (!props.initialSource?.mappingConfig) return false;

    let initialMapping: any = null;
    try {
      initialMapping = JSON.parse(String(props.initialSource.mappingConfig));
    } catch {
      initialMapping = null;
    }
    if (!initialMapping) return false;

    const currentPlatform = String(selectedPlatform || "").trim();
    const sourceType = String(props.initialSource?.sourceType || "").toLowerCase();
    const initialPlatform = String(
      initialMapping?.platform || (sourceType === "linkedin_api" ? "linkedin" : sourceType === "ad_platforms" ? currentPlatform : "")
    ).trim();
    const initialIds = Array.isArray(initialMapping?.selectedCampaignIds)
      ? initialMapping.selectedCampaignIds.map((v: any) => String(v ?? "").trim()).filter(Boolean)
      : [];
    const currentIds = (currentPlatform === "linkedin" ? selectedLinkedInCampaignIds : selectedAdPlatformCampaignIds)
      .map((v) => String(v ?? "").trim()).filter(Boolean);

    if (initialPlatform !== currentPlatform) return true;
    if (initialIds.length !== currentIds.length) return true;

    const initialSet = new Set(initialIds);
    for (const id of currentIds) {
      if (!initialSet.has(id)) return true;
    }
    return false;
  }, [isEditing, props.initialSource?.mappingConfig, props.initialSource?.sourceType, selectedPlatform, selectedLinkedInCampaignIds, selectedAdPlatformCampaignIds]);

  // If we are editing a CSV spend source and the user re-uploads a file, try to apply the saved mapping.
  useEffect(() => {
    if (!csvPreview?.success) return;
    if (!csvPrefillMapping) return;
    const mapSpend = csvPrefillMapping?.spendColumn ? String(csvPrefillMapping.spendColumn) : "";
    const mapDate = csvPrefillMapping?.dateColumn ? String(csvPrefillMapping.dateColumn) : "";
    const mapCampaignCol = csvPrefillMapping?.campaignColumn ? String(csvPrefillMapping.campaignColumn) : "";
    if (mapSpend && headers.includes(mapSpend)) setSpendColumn(mapSpend);
    if (mapDate && headers.includes(mapDate)) setSpendDateColumn(mapDate);
    if (mapCampaignCol && headers.includes(mapCampaignCol)) setCampaignKeyColumn(mapCampaignCol);
  }, [csvPreview?.success, csvPrefillMapping, headers]);

  // Reset selected campaign values when the identifier column changes.
  useEffect(() => {
    if (suppressCampaignResetRef.current) {
      suppressCampaignResetRef.current = false;
      return;
    }
    setCampaignKeyValues([]);
    setCampaignKeySearch("");
    setCampaignDisplayName("");
  }, [campaignKeyColumn]);

  const previewCsv = async () => {
    if (!csvFile) return;
    setIsCsvPreviewing(true);
    try {
      const fd = new FormData();
      fd.append("file", csvFile);
      const resp = await fetch(`/api/campaigns/${props.campaignId}/spend/csv/preview`, { method: "POST", credentials: "include", body: fd });
      const json = await resp.json().catch(() => null);
      if (!resp.ok || !json?.success) {
        throw new Error(json?.error || "Failed to preview CSV");
      }
      const nextHeaders = Array.isArray(json?.headers) ? json.headers.map((h: any) => String(h ?? "")) : [];
      const guessDateColumn = nextHeaders.find((h: string) => /^date$/i.test(h.trim()) || /(^|[_\s-])date($|[_\s-])/i.test(h)) || "";
      if (spendColumn && !nextHeaders.includes(spendColumn)) setSpendColumn("");
      if (spendDateColumn && !nextHeaders.includes(spendDateColumn)) setSpendDateColumn(guessDateColumn);
      if (!spendDateColumn) setSpendDateColumn(guessDateColumn);
      if (campaignKeyColumn && !nextHeaders.includes(campaignKeyColumn)) setCampaignKeyColumn("");
      setCampaignKeyValues([]);
      setCampaignKeySearch("");
      setCsvPreview(json);
      setStep("csv_map");
    } catch (e: any) {
      toast({ title: "CSV preview failed", description: e?.message || "Please try again.", variant: "destructive" });
    } finally {
      setIsCsvPreviewing(false);
    }
  };

  const clearCsvFile = () => {
    setCsvFile(null);
    setCsvPreview(null);
    setCsvPrefillMapping(null);
    setCsvEditNotice("");
    setCsvInputKey((k) => k + 1); // forces <input type="file"> to reset
  };

  const parsePastedTable = (raw: string) => {
    const text = String(raw || "").replace(/\r\n/g, "\n").trim();
    if (!text) return null;
    const lines = text.split("\n").filter(Boolean);
    if (!lines.length) return null;

    // Prefer tab-delimited (common when copying from Excel/Sheets), otherwise fallback to comma.
    const delim = lines[0].includes("\t") ? "\t" : ",";
    const split = (line: string) => line.split(delim).map((c) => String(c ?? "").trim());

    const headers = split(lines[0]).filter((h) => !!h);
    if (!headers.length) return null;

    const sampleRows: Array<Record<string, string>> = [];
    for (const line of lines.slice(1, 1 + 25)) {
      const cells = split(line);
      const row: Record<string, string> = {};
      headers.forEach((h, idx) => {
        row[h] = String(cells[idx] ?? "");
      });
      sampleRows.push(row);
    }

    // Build a CSV file to reuse the existing server-side CSV pipeline.
    const escapeCsv = (v: string) => {
      const s = String(v ?? "");
      if (s.includes('"') || s.includes(",") || s.includes("\n")) {
        return `"${s.replace(/"/g, '""')}"`;
      }
      return s;
    };
    const csvLines: string[] = [];
    csvLines.push(headers.map(escapeCsv).join(","));
    for (const r of sampleRows) {
      csvLines.push(headers.map((h) => escapeCsv(String((r as any)[h] ?? ""))).join(","));
    }
    const csvText = csvLines.join("\n");
    const file = new File([csvText], "pasted_spend.csv", { type: "text/csv" });

    return { headers, sampleRows, rowCount: Math.max(lines.length - 1, 0), file };
  };

  const previewPaste = async () => {
    setIsCsvPreviewing(true);
    try {
      const parsed = parsePastedTable(pasteText);
      if (!parsed) throw new Error("Paste a table with a header row (Date, Spend, optional Campaign).");
      setCsvFile(parsed.file);
      setCsvPreview({ success: true, fileName: "Pasted table", headers: parsed.headers, sampleRows: parsed.sampleRows, rowCount: parsed.rowCount });
      setStep("csv_map");
    } catch (e: any) {
      toast({ title: "Paste preview failed", description: e?.message || "Please try again.", variant: "destructive" });
    } finally {
      setIsCsvPreviewing(false);
    }
  };

  const previewSheet = async (connectionId = selectedSheetConnectionId) => {
    if (!connectionId) return;
    setIsSheetsLoading(true);
    try {
      const resp = await fetch(`/api/campaigns/${props.campaignId}/spend/sheets/preview`, {
        method: "POST", credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ connectionId }),
      });
      const json = await resp.json().catch(() => null);
      if (!resp.ok || !json?.success) {
        if (json?.requiresReauthorization || String(json?.error || "").includes("UNAUTHENTICATED")) {
          throw new Error("Google Sheets needs to be reconnected. Click Reconnect.");
        }
        throw new Error(json?.error || "Failed to preview sheet");
      }
      const nextHeaders = Array.isArray(json?.headers) ? json.headers.map((h: any) => String(h ?? "")) : [];
      let initialConnectionId = "";
      try {
        const initialMapping = props.initialSource?.mappingConfig ? JSON.parse(String(props.initialSource.mappingConfig)) : null;
        initialConnectionId = String(initialMapping?.connectionId || "");
      } catch {
        initialConnectionId = "";
      }
      const changedConnection = !!initialConnectionId && String(connectionId) !== initialConnectionId;
      const guessDateColumn = nextHeaders.find((h: string) => /^date$/i.test(h.trim()) || /(^|[_\s-])date($|[_\s-])/i.test(h)) || "";
      if (changedConnection || (spendColumn && !nextHeaders.includes(spendColumn))) setSpendColumn("");
      if (changedConnection || (spendDateColumn && !nextHeaders.includes(spendDateColumn))) setSpendDateColumn(guessDateColumn);
      if (changedConnection || (campaignKeyColumn && !nextHeaders.includes(campaignKeyColumn))) setCampaignKeyColumn("");
      if (!changedConnection && !spendDateColumn) setSpendDateColumn(guessDateColumn);
      if (changedConnection) {
        setCampaignKeyValues([]);
        setCampaignKeySearch("");
        setCampaignDisplayName("");
        campaignKeyTouchedRef.current = false;
      }
      setSheetsPreview(json);
      setCsvPreview({ success: true, fileName: `${json.spreadsheetName || "Google Sheet"}`, headers: json.headers, sampleRows: json.sampleRows, rowCount: json.rowCount });
      setStep("sheets_map");
    } catch (e: any) {
      toast({ title: "Sheet preview failed", description: e?.message || "Please try again.", variant: "destructive" });
    } finally {
      setIsSheetsLoading(false);
    }
  };

  const refreshSheetsConnections = async () => {
    try {
      const resp = await fetch(`/api/campaigns/${props.campaignId}/google-sheets-connections?purpose=spend`, { credentials: "include" });
      const json = await resp.json().catch(() => null);
      const conns = Array.isArray(json?.connections) ? json.connections : Array.isArray(json) ? json : [];
      const filtered = conns
        .filter((c: any) => c && c.isActive !== false)
        .map((c: any) => ({ ...c, spreadsheetName: getSheetConnectionLabel(c), sheetName: "" }));
      setSheetsConnections(filtered);
      return filtered;
    } catch {
      return null;
    }
  };

  const removeSelectedSheetConnection = async () => {
    if (!selectedSheetConnectionId) return;
    setIsRemovingSheet(true);
    try {
      const resp = await fetch(
        `/api/google-sheets/${encodeURIComponent(props.campaignId)}/connection?connectionId=${encodeURIComponent(selectedSheetConnectionId)}`,
        { method: "DELETE", credentials: "include" }
      );
      const json = await resp.json().catch(() => null);
      if (!resp.ok || json?.success === false) {
        throw new Error(json?.error || "Failed to remove Google Sheets connection");
      }
      // Refresh list and reset selection
      const filtered = await refreshSheetsConnections();
      setSelectedSheetConnectionId("");
      setSheetsPreview(null);
      setCsvPreview(null);
      // Stay on the sheets_choose view
      if (!filtered || filtered.length === 0) setShowSheetsConnect(false);
      toast({ title: "Google Sheet removed", description: "You can now connect a different sheet." });
    } catch (e: any) {
      toast({ title: "Remove failed", description: e?.message || "Please try again.", variant: "destructive" });
    } finally {
      setIsRemovingSheet(false);
    }
  };

  const handleGoogleSheetsSpendDisconnect = async () => {
    setIsRemovingSheet(true);
    try {
      const resp = await fetch(`/api/campaigns/${props.campaignId}/ga4/google-sheets-spend/disconnect`, { method: "DELETE", credentials: "include" });
      const json = await resp.json().catch(() => null);
      if (!resp.ok || json?.success !== true) throw new Error(json?.error || "Failed to disconnect Google Sheets Spend");
      const removedConnectionIds = new Set(Array.isArray(json?.removedConnectionIds) ? json.removedConnectionIds.map(String) : []);
      setHasGoogleSheetsSpendSource(false);
      setSheetsConnections((current) => current.filter((connection: any) => !removedConnectionIds.has(String(connection?.id || ""))));
      setSelectedSheetConnectionId("");
      setSheetsPreview(null);
      setCsvPreview(null);
      setShowSheetsConnect(false);
      props.onProcessed?.();
      toast({ title: "Google Sheets disconnected", description: "Spend sources and unused sheet connections removed." });
    } catch (error: any) {
      toast({ title: "Disconnect failed", description: error?.message || "Please try again.", variant: "destructive" });
    } finally {
      setIsRemovingSheet(false);
    }
  };

  const handleGoogleAdsSpendDisconnect = async () => {
    setIsRemovingGoogleAdsSpend(true);
    try {
      const resp = await fetch(`/api/campaigns/${props.campaignId}/ga4/google-ads-spend/disconnect`, { method: "DELETE", credentials: "include" });
      const json = await resp.json().catch(() => null);
      if (!resp.ok || json?.success !== true) throw new Error(json?.error || "Failed to disconnect Google Ads Spend");
      setActiveGoogleAdsSpendSources([]);
      setGoogleAdsSpendConnected(false);
      setAdPlatformConnected(false);
      setAdPlatformConnectionName("");
      setAdPlatformCampaigns([]);
      setSelectedAdPlatformCampaignIds([]);
      props.onProcessed?.();
      toast({ title: "Google Ads disconnected", description: "Spend source and connection removed. Total Spend has been recalculated." });
    } catch (error: any) {
      toast({ title: "Disconnect failed", description: error?.message || "Please try again.", variant: "destructive" });
    } finally {
      setIsRemovingGoogleAdsSpend(false);
    }
  };

  const handleCsvSpendSourceRemove = async () => {
    const sourceId = activeCsvSpendSources.length === 1 ? String(activeCsvSpendSources[0]?.id || "").trim() : "";
    if (!sourceId) return;
    setIsRemovingCsvSpendSource(true);
    try {
      const contextQuery = props.platformContext ? `?platformContext=${encodeURIComponent(props.platformContext)}` : "";
      const currentResp = await fetch(`/api/campaigns/${props.campaignId}/spend-sources${contextQuery}`, { credentials: "include", cache: "no-store" });
      const currentJson = await currentResp.json().catch(() => null);
      if (!currentResp.ok || currentJson?.success !== true || !Array.isArray(currentJson?.sources)) throw new Error("Spend sources are unavailable. Refresh and try again.");
      const currentCsvSources = currentJson.sources.filter(isRegularCsvSpendSource);
      if (currentCsvSources.length !== 1 || String(currentCsvSources[0]?.id || "").trim() !== sourceId) throw new Error("CSV sources changed. Open Spend Sources and choose the exact file to remove.");
      const resp = await fetch(`/api/campaigns/${props.campaignId}/spend-sources/${encodeURIComponent(sourceId)}${contextQuery}`, { method: "DELETE", credentials: "include" });
      const json = await resp.json().catch(() => null);
      if (!resp.ok || json?.success !== true) throw new Error(json?.error || "Failed to remove CSV Spend source");
      setActiveCsvSpendSources([]);
      props.onProcessed?.();
      toast({ title: "CSV Spend source removed", description: "Total Spend has been recalculated." });
    } catch (error: any) {
      toast({ title: "Delete failed", description: error?.message || "Please try again.", variant: "destructive" });
    } finally {
      setIsRemovingCsvSpendSource(false);
    }
  };

  const processCsv = async () => {
    if (!csvFile && !canRecalculateCsvEditWithoutReupload) {
      toast({
        title: isEditing ? "Re-upload CSV required" : "CSV file required",
        description: isEditing
          ? "Re-upload the CSV if you changed the mapped columns or if the original dataset is not fully available for recalculation."
          : "Please upload a CSV file before importing spend.",
        variant: "destructive"
      });
      return;
    }
    if (!spendColumn) {
      toast({ title: "Missing mappings", description: "Select a Spend column.", variant: "destructive" });
      return;
    }
    if (requiresDatedGa4Csv && !spendDateColumn) {
      toast({ title: "Missing mappings", description: "Select a Date column.", variant: "destructive" });
      return;
    }
    if (requiresCampaignValueSelection) {
      toast({
        title: "Campaign mapping incomplete",
        description: "Select at least one campaign value, or clear the campaign identifier to import the full file.",
        variant: "destructive"
      });
      return;
    }
    if (campaignKeyValues.length > 0 && !effectiveCampaignColumn) {
      toast({ title: "Campaign mapping incomplete", description: "Select a campaign identifier column (or clear campaign values).", variant: "destructive" });
      return;
    }

    setIsProcessing(true);
    try {
      const hasCampaignScope = !!effectiveCampaignColumn && campaignKeyValues.length > 0;
      const mapping = {
        displayName: csvFile?.name || csvPrefillMapping?.displayName || props.initialSource?.displayName || "CSV",
        dateColumn: spendDateColumn || null,
        spendColumn,
        campaignColumn: hasCampaignScope ? effectiveCampaignColumn : null,
        campaignValue: hasCampaignScope && campaignKeyValues.length === 1 ? campaignKeyValues[0] : null,
        campaignValues: hasCampaignScope ? campaignKeyValues : null,
        campaignDisplayName: hasCampaignScope ? (campaignDisplayName.trim() || null) : null,
        currency: props.currency || "USD",
        dateRange: props.dateRange || "30days",
        // Persist lightweight preview metadata so "Edit" can reopen directly into a pre-filled mapping UI.
        // This is NOT used for processing (the user must re-upload to reprocess); it's purely for UX.
        csvHeaders: Array.isArray(csvPreview?.headers) ? csvPreview?.headers : undefined,
        csvSampleRows: Array.isArray(csvPreview?.sampleRows) ? csvPreview?.sampleRows : undefined,
        csvRowCount: typeof csvPreview?.rowCount === "number" ? csvPreview?.rowCount : undefined,
        platformContext: props.platformContext,
        ...(isEditing && props.initialSource?.id ? { sourceId: String(props.initialSource.id) } : {}),
      };
      const fd = new FormData();
      if (csvFile) fd.append("file", csvFile);
      fd.append("mapping", JSON.stringify(mapping));
      const importRequestId = props.platformContext === "ga4" && !isEditing ? getFinancialImportRequestId(props.campaignId, "spend:csv") : undefined;
      const resp = await fetch(`/api/campaigns/${props.campaignId}/spend/csv/process`, { method: "POST", credentials: "include", body: fd, headers: importRequestId ? { "X-Import-Request-Id": importRequestId } : undefined });
      const json = await resp.json().catch(() => null);
      if (json?.code === "FINANCIAL_IMPORT_RETIRED") completeFinancialImportRequest(props.campaignId, "spend:csv", importRequestId);
      if (!resp.ok || !json?.success) throw new Error(json?.error || "Failed to process spend");

      toast({
        title: json.alreadySaved ? "Import already saved" : isEditing ? "Spend updated" : "Spend imported",
        description: json.alreadySaved ? "The previous import was saved. Review its current values in Spend Sources." : `Imported ${json.keptRows} row(s), total ${props.currency || "USD"} ${json.spendToDate}.`,
      });
      props.onProcessed?.();
      props.onOpenChange(false);
      completeFinancialImportRequest(props.campaignId, "spend:csv", importRequestId);
    } catch (e: any) {
      toast({ title: "Processing failed", description: e?.message || "Please try again.", variant: "destructive" });
    } finally {
      setIsProcessing(false);
    }
  };

  const processSheets = async () => {
    if (!selectedSheetConnectionId) return;
    if (!spendColumn) {
      toast({ title: "Missing mappings", description: "Select a Spend column.", variant: "destructive" });
      return;
    }
    if (requiresCampaignValueSelection) {
      toast({
        title: "Campaign mapping incomplete",
        description: "Select at least one campaign value, or clear the campaign identifier to import the full sheet.",
        variant: "destructive",
      });
      return;
    }
    if (campaignKeyValues.length > 0 && !effectiveCampaignColumn) {
      toast({ title: "Campaign mapping incomplete", description: "Select a campaign identifier column (or clear campaign values).", variant: "destructive" });
      return;
    }
    setIsProcessing(true);
    try {
      const hasCampaignScope = !!effectiveCampaignColumn && campaignKeyValues.length > 0;
      const mapping = {
        displayName: "Google Sheets",
        dateColumn: spendDateColumn || null,
        spendColumn,
        campaignColumn: hasCampaignScope ? effectiveCampaignColumn : null,
        campaignValue: hasCampaignScope && campaignKeyValues.length === 1 ? campaignKeyValues[0] : null,
        campaignValues: hasCampaignScope ? campaignKeyValues : null,
        campaignDisplayName: hasCampaignScope ? (campaignDisplayName.trim() || null) : null,
        currency: props.currency || "USD",
        dateRange: props.dateRange || "30days",
        sheetHeaders: Array.isArray(csvPreview?.headers) ? csvPreview.headers : undefined,
        sheetSampleRows: Array.isArray(csvPreview?.sampleRows) ? csvPreview.sampleRows : undefined,
        sheetRowCount: typeof csvPreview?.rowCount === "number" ? csvPreview.rowCount : undefined,
        platformContext: props.platformContext,
        ...(isEditing && props.initialSource?.id ? { sourceId: String(props.initialSource.id) } : {}),
      };
      const importRequestId = props.platformContext === "ga4" && !isEditing ? getFinancialImportRequestId(props.campaignId, "spend:google_sheets") : undefined;
      const resp = await fetch(`/api/campaigns/${props.campaignId}/spend/sheets/process`, {
        method: "POST", credentials: "include",
        headers: { "Content-Type": "application/json", ...(importRequestId ? { "X-Import-Request-Id": importRequestId } : {}) },
        body: JSON.stringify({ connectionId: selectedSheetConnectionId, mapping, platformContext: props.platformContext }),
      });
      const json = await resp.json().catch(() => null);
      if (json?.code === "FINANCIAL_IMPORT_RETIRED") completeFinancialImportRequest(props.campaignId, "spend:google_sheets", importRequestId);
      if (!resp.ok || !json?.success) throw new Error(json?.error || "Failed to process spend");
      toast({
        title: json.alreadySaved ? "Import already saved" : isEditing ? "Spend updated" : "Spend imported",
        description: json.alreadySaved ? "The previous import was saved. Review its current values in Spend Sources." : `Imported ${json.keptRows} row(s), total ${props.currency || "USD"} ${json.spendToDate}.`,
      });
      props.onProcessed?.();
      props.onOpenChange(false);
      completeFinancialImportRequest(props.campaignId, "spend:google_sheets", importRequestId);
    } catch (e: any) {
      toast({ title: "Processing failed", description: e?.message || "Please try again.", variant: "destructive" });
    } finally {
      setIsProcessing(false);
    }
  };

  // ── Ad Platform: LinkedIn spend preview ──
  const previewLinkedInSpend = async () => {
    setIsLinkedInLoading(true);
    try {
      const resp = await fetch(`/api/campaigns/${props.campaignId}/spend/linkedin/preview`, {
        method: "POST", credentials: "include",
        headers: { "Content-Type": "application/json" },
      });
      const json = await resp.json().catch(() => null);
      if (!resp.ok || !json?.success) {
        throw new Error(json?.error || "Failed to fetch LinkedIn spend data");
      }
      setLinkedInPreview({
        adAccountId: json.adAccountId,
        adAccountName: json.adAccountName,
        campaigns: json.campaigns || [],
        totalSpend: json.totalSpend || 0,
        currency: json.currency || props.currency || "USD",
        dateRange: json.dateRange,
      });
      // Auto-select all campaigns
      setSelectedLinkedInCampaignIds((json.campaigns || []).map((c: any) => c.id));
    } catch (e: any) {
      toast({ title: "LinkedIn preview failed", description: e?.message || "Please try again.", variant: "destructive" });
    } finally {
      setIsLinkedInLoading(false);
    }
  };

  const processLinkedInSpend = async () => {
    if (!linkedInPreview || selectedLinkedInCampaignIds.length === 0) {
      toast({ title: "No campaigns selected", description: "Select at least one LinkedIn campaign to import spend from.", variant: "destructive" });
      return;
    }
    setIsProcessing(true);
    try {
      // In test mode, save via manual spend endpoint since there's no real LinkedIn connection
      if (isLinkedInTestMode) {
        const selectedCampaigns = linkedInPreview.campaigns
          .filter((c) => selectedLinkedInCampaignIds.includes(c.id));
        const selectedSpend = selectedCampaigns.reduce((sum, c) => sum + c.spend, 0);
        const resp = await fetch(`/api/campaigns/${props.campaignId}/spend/process/manual`, {
          method: "POST", credentials: "include",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            amount: Number(selectedSpend.toFixed(2)),
            currency: props.currency || "USD",
            sourceType: "linkedin_api",
            displayName: "LinkedIn Ads",
            platformContext: props.platformContext,
            ...(isEditing && props.initialSource?.id ? { sourceId: String(props.initialSource.id) } : {}),
            mappingConfig: {
              platform: "linkedin",
              adAccountId: linkedInPreview.adAccountId || "test-account",
              adAccountName: linkedInPreview.adAccountName || "Test Mode",
              selectedCampaignIds: selectedLinkedInCampaignIds,
              breakdown: selectedCampaigns.map(c => ({
                campaignId: c.id,
                name: c.name,
                spend: Number(c.spend.toFixed(2)),
                impressions: c.impressions || 0,
                clicks: c.clicks || 0,
              })),
              dateRange: props.dateRange || "30days",
              fetchedAt: new Date().toISOString(),
              testMode: true,
            },
          }),
        });
        const json = await resp.json().catch(() => null);
        if (!resp.ok || !json?.success) throw new Error(json?.error || "Failed to save test spend");
        toast({
          title: "Test spend imported",
          description: `Saved ${props.currency || "USD"} ${selectedSpend.toFixed(2)} from ${selectedLinkedInCampaignIds.length} mock campaign(s).`,
        });
        props.onProcessed?.();
        props.onOpenChange(false);
        return;
      }

      const resp = await fetch(`/api/campaigns/${props.campaignId}/spend/linkedin/process`, {
        method: "POST", credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          campaignIds: selectedLinkedInCampaignIds,
          currency: props.currency || "USD",
          platformContext: props.platformContext,
          ...(isEditing && props.initialSource?.id ? { sourceId: String(props.initialSource.id) } : {}),
        }),
      });
      const json = await resp.json().catch(() => null);
      if (!resp.ok || !json?.success) throw new Error(json?.error || "Failed to import LinkedIn spend");
      toast({
        title: isEditing ? "Spend updated" : "Spend imported",
        description: `Imported ${props.currency || "USD"} ${json.totalSpend} from ${json.campaignCount} LinkedIn campaign(s).`,
      });
      props.onProcessed?.();
      props.onOpenChange(false);
    } catch (e: any) {
      toast({ title: "Import failed", description: e?.message || "Please try again.", variant: "destructive" });
    } finally {
      setIsProcessing(false);
    }
  };

  // ── Ad Platform: Check LinkedIn connection status ──
  const checkLinkedInConnection = async () => {
    try {
      const resp = await fetch(`/api/campaigns/${props.campaignId}/connected-platforms`, { credentials: "include" });
      const json = await resp.json().catch(() => null);
      const platforms = json?.platforms || json?.statuses || [];
      const li = platforms.find((p: any) => p.id === "linkedin");
      setLinkedInConnectionStatus(li ? { connected: !!li.connected, adAccountName: li.adAccountName } : { connected: false });
      const meta = platforms.find((p: any) => p.id === "facebook");
      if (meta) {
        setMetaStatus({ connected: !!meta.connected, message: meta.connected ? "Connected" : undefined });
      }
    } catch {
      setLinkedInConnectionStatus({ connected: false });
    }
  };

  // ── Ad Platform: Check Meta status ──
  const checkMetaStatus = async () => {
    try {
      const resp = await fetch(`/api/campaigns/${props.campaignId}/spend/meta/preview`, {
        method: "POST", credentials: "include",
        headers: { "Content-Type": "application/json" },
      });
      const json = await resp.json().catch(() => null);
      if (json?.success) {
        setMetaStatus({ connected: json.connected, testMode: json.testMode, message: json.message });
      }
    } catch { /* ignore */ }
  };

  // Fetch ad platform spend preview (Meta / Google Ads) — groups by campaign for selection
  const fetchAdPlatformPreview = async (platform: string) => {
    const accessRequest = googleAdsAccessRequest.current;
    setIsAdPlatformLoading(true);
    setAdPlatformCampaigns([]);
    setSelectedAdPlatformCampaignIds([]);
    const startDate = "2020-01-01";
    const endDate = new Date().toISOString().slice(0, 10);
    try {
      if (platform === "meta") {
        const resp = await fetch(`/api/meta/${props.campaignId}/analytics`, { credentials: "include" });
        const json = await resp.json().catch(() => ({ campaigns: [] }));
        if (!resp.ok) throw new Error(json?.error || "Could not fetch Meta spend data.");

        const campaigns = (Array.isArray(json?.campaigns) ? json.campaigns : []).map((item: any) => ({
          id: String(item?.campaign?.id || item?.id || ""),
          name: String(item?.campaign?.name || item?.name || "Meta campaign"),
          spend: Number(Number(item?.totals?.spend || 0).toFixed(2)),
          impressions: Number(item?.totals?.impressions || 0),
          clicks: Number(item?.totals?.clicks || 0),
        })).filter((c: any) => c.id);

        if (!campaigns.length) {
          toast({ title: "No campaigns found", description: "No Meta campaigns were found for this ad account.", variant: "destructive" });
          setIsAdPlatformLoading(false);
          return;
        }

        setAdPlatformCampaigns(campaigns);
        setSelectedAdPlatformCampaignIds(campaigns.map((c: any) => c.id));
        return;
      }

      const apiPath = platform === "google_ads" ? "google-ads" : platform;
      const spendPreviewParam = platform === "google_ads" ? "&spendPreview=1" : "";
      const resp = await fetch(
        `/api/${apiPath}/${props.campaignId}/daily-metrics?startDate=${startDate}&endDate=${endDate}${spendPreviewParam}`
      , { credentials: "include" });
      const json = await resp.json().catch(() => ({ metrics: [] }));
      if (platform === "google_ads" && accessRequest !== googleAdsAccessRequest.current) return;
      if (!resp.ok || json?.success === false) throw new Error(json?.error || "Could not fetch spend data.");
      const metrics = Array.isArray(json?.metrics) ? json.metrics : [];

      if (!metrics.length) {
        if (platform === "google_ads") {
          toast({ title: "No spend yet", description: "Refresh completed. Google Ads has not reported spend for this campaign yet." });
        } else {
          toast({ title: "No data found", description: "No Meta spend data available.", variant: "destructive" });
        }
        setIsAdPlatformLoading(false);
        return;
      }

      // Group metrics by campaign
      const campaignIdKey = platform === "google_ads" ? "googleCampaignId" : "metaCampaignId";
      const campaignNameKey = platform === "google_ads" ? "googleCampaignName" : "metaCampaignName";
      const grouped = new Map<string, { name: string; spend: number; impressions: number; clicks: number }>();
      for (const m of metrics) {
        const cid = String(m[campaignIdKey] || "unknown");
        const existing = grouped.get(cid) || { name: String(m[campaignNameKey] || cid), spend: 0, impressions: 0, clicks: 0 };
        existing.spend += parseFloat(String(m.spend || "0"));
        existing.impressions += Number(m.impressions || 0);
        existing.clicks += Number(m.clicks || 0);
        grouped.set(cid, existing);
      }

      const campaigns = Array.from(grouped.entries()).map(([id, data]) => ({
        id,
        name: data.name,
        spend: platform === "google_ads" ? data.spend : Number(data.spend.toFixed(2)),
        impressions: data.impressions,
        clicks: data.clicks,
      }));

      setAdPlatformCampaigns(campaigns);
      setSelectedAdPlatformCampaignIds(platform === "google_ads"
        ? campaigns.filter(c => selectedAdPlatformCampaignIds.includes(c.id)).map(c => c.id)
        : campaigns.map(c => c.id));
    } catch (e: any) {
      if (platform === "google_ads" && accessRequest !== googleAdsAccessRequest.current) return;
      toast({ title: "Preview failed", description: e?.message || "Could not fetch spend data.", variant: "destructive" });
    } finally {
      if (platform !== "google_ads" || accessRequest === googleAdsAccessRequest.current) setIsAdPlatformLoading(false);
    }
  };

  const refreshGoogleAdsSpendPreview = async () => {
    setIsAdPlatformLoading(true);
    try {
      const resp = await fetch(`/api/google-ads/${props.campaignId}/refresh?spendPreview=1`, { method: "POST", credentials: "include" });
      const json = await resp.json().catch(() => null);
      if (!resp.ok || json?.success !== true) throw new Error(json?.error || "Failed to refresh Google Ads Spend");
      await fetchAdPlatformPreview("google_ads");
    } catch (error: any) {
      toast({ title: "Refresh failed", description: error?.message || "Please try again.", variant: "destructive" });
    } finally {
      setIsAdPlatformLoading(false);
    }
  };

  // Import ad platform spend (selected campaigns only)
  const importAdPlatformSpend = async () => {
    if (!selectedPlatform || selectedAdPlatformCampaignIds.length === 0) {
      toast({ title: "No campaigns selected", description: "Select at least one campaign to import spend from.", variant: "destructive" });
      return;
    }
    const selectedCampaigns = adPlatformCampaigns.filter(c => selectedAdPlatformCampaignIds.includes(c.id));
    const selectedSpend = selectedCampaigns.reduce((sum, c) => sum + c.spend, 0);
    const platformLabel = selectedPlatform === "google_ads" ? "Google Ads" : "Meta Ads";
    setIsProcessing(true);
    try {
      const importRequestId = props.platformContext === "ga4" && selectedPlatform === "google_ads" && !isEditing ? getFinancialImportRequestId(props.campaignId, "spend:google_ads") : undefined;
      const resp = await fetch(`/api/campaigns/${props.campaignId}/spend/process/manual`, {
        method: "POST", credentials: "include",
        headers: { "Content-Type": "application/json", ...(importRequestId ? { "X-Import-Request-Id": importRequestId } : {}) },
        body: JSON.stringify({
          amount: Number(selectedSpend.toFixed(2)),
          currency: props.currency || "USD",
          sourceType: "ad_platforms",
          displayName: platformLabel,
          platformContext: props.platformContext,
          ...(isEditing && props.initialSource?.id ? { sourceId: String(props.initialSource.id) } : {}),
          mappingConfig: {
            platform: selectedPlatform,
            adAccountName: adPlatformConnectionName || `${platformLabel} Account`,
            selectedCampaignIds: selectedAdPlatformCampaignIds,
            breakdown: selectedCampaigns.map(c => ({
              campaignId: c.id,
              name: c.name,
              spend: c.spend,
              impressions: c.impressions,
              clicks: c.clicks,
            })),
            fetchedAt: new Date().toISOString(),
            testMode: selectedPlatform === "meta" ? isAdPlatformTestMode : false,
          },
        }),
      });
      const json = await resp.json().catch(() => null);
      if (json?.code === "FINANCIAL_IMPORT_RETIRED") completeFinancialImportRequest(props.campaignId, "spend:google_ads", importRequestId);
      if (!resp.ok || !json?.success) throw new Error(json?.error || "Failed to import spend");
      const importedSpend = Number(json?.spendToDate);
      const importedCurrency = String(json?.currency || props.currency || "USD").trim().toUpperCase();
      const importedSpendLabel = Number.isFinite(importedSpend)
        ? new Intl.NumberFormat(undefined, { style: "currency", currency: importedCurrency }).format(importedSpend)
        : "the verified server total";
      toast({
        title: json.alreadySaved ? "Import already saved" : "Spend imported",
        description: json.alreadySaved ? "The previous import was saved. Review its current values in Spend Sources." : json?.derivedValuesUpdated === false
          ? `Imported ${importedSpendLabel}. Total Spend is updated, but some KPI/Benchmark values could not be refreshed.`
          : `Imported ${importedSpendLabel} from ${selectedCampaigns.length} ${platformLabel} campaign(s).`,
      });
      props.onProcessed?.();
      props.onOpenChange(false);
      completeFinancialImportRequest(props.campaignId, "spend:google_ads", importRequestId);
    } catch (e: any) {
      toast({ title: "Import failed", description: e?.message || "Please try again.", variant: "destructive" });
    } finally {
      setIsProcessing(false);
    }
  };

  // Check Meta / Google Ads connection when entering ad_platform step
  const checkGoogleAdsServiceAccountStatus = async () => {
    const requestId = googleAdsAccessRequest.current;
    try {
      const resp = await fetch(`/api/campaigns/${props.campaignId}/google-ads-service-account/status`, { credentials: "include" });
      const json = await resp.json().catch(() => null);
      if (requestId !== googleAdsAccessRequest.current) return;
      setGoogleAdsServiceAccountStatus({ enabled: resp.ok && json?.enabled === true, email: json?.email || null, selfService: json?.selfService === true });
    } catch {
      if (requestId === googleAdsAccessRequest.current) setGoogleAdsServiceAccountStatus({ enabled: false, email: null });
    }
  };

  const checkAdPlatformConnection = async (platform: AdPlatform) => {
    if (platform === "linkedin") return; // LinkedIn has its own flow
    if (platform === "google_ads") void checkGoogleAdsServiceAccountStatus();
    try {
      const endpoint = platform === "google_ads"
        ? `/api/google-ads/${props.campaignId}/connection?spendPreview=1`
        : `/api/meta/${props.campaignId}/connection`;
      const resp = await fetch(endpoint, { credentials: "include" });
      const json = await resp.json().catch(() => null);
      if (json?.connected) {
        if (platform === "meta" && json.method === "test_mode" && !ENABLE_AD_PLATFORM_TEST_MODE) {
          setAdPlatformConnected(false);
          setAdPlatformConnectionName("");
          setIsAdPlatformTestMode(false);
          return;
        }
        if (platform === "meta" && json.method !== "test_mode" && ENABLE_AD_PLATFORM_TEST_MODE) {
          setAdPlatformConnected(false);
          setAdPlatformConnectionName("");
          setIsAdPlatformTestMode(false);
          return;
        }
        setAdPlatformConnected(true);
        setAdPlatformConnectionName(
          platform === "google_ads" ? (json.customerName || "Google Ads Account") : (json.adAccountName || "Meta Account")
        );
        setIsAdPlatformTestMode(platform === "meta" && json.method === "test_mode");
        // Auto-fetch spend data
        await fetchAdPlatformPreview(platform);
      }
    } catch { /* ignore */ }
  };

  const prepareGoogleAdsServiceAccount = async () => {
    const customerId = googleAdsServiceAccountCustomerId.trim().replace(/-/g, "");
    if (!/^\d{10}$/.test(customerId)) {
      toast({ title: "Google Ads account required", description: "Enter the 10-digit Google Ads Customer ID.", variant: "destructive" });
      return;
    }
    const requestId = ++googleAdsAccessRequest.current;
    setIsGoogleAdsAccessPreparing(true);
    try {
      const resp = await fetch(`/api/campaigns/${props.campaignId}/google-ads-service-account/prepare`, {
        method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ customerId }),
      });
      const json = await resp.json().catch(() => null);
      if (requestId !== googleAdsAccessRequest.current) return;
      if (!resp.ok || json?.success !== true || json.customerId !== customerId || !json.email) throw new Error(json?.message || "Could not prepare the access email.");
      setGoogleAdsPreparedAccess({ customerId, email: json.email });
    } catch (error: any) {
      if (requestId === googleAdsAccessRequest.current) toast({ title: "Access email unavailable", description: error?.message || "Please retry.", variant: "destructive" });
    } finally {
      if (requestId === googleAdsAccessRequest.current) setIsGoogleAdsAccessPreparing(false);
    }
  };

  const connectGoogleAdsServiceAccount = async () => {
    const customerId = googleAdsServiceAccountCustomerId.trim().replace(/-/g, "");
    if (!/^\d{10}$/.test(customerId)) {
      toast({ title: "Google Ads account required", description: "Enter the 10-digit Google Ads Customer ID.", variant: "destructive" });
      return;
    }
    if (googleAdsServiceAccountStatus?.selfService && googleAdsPreparedAccess?.customerId !== customerId) return;
    const requestId = ++googleAdsAccessRequest.current;
    setIsGoogleAdsServiceAccountConnecting(true);
    try {
      const resp = await fetch(`/api/campaigns/${props.campaignId}/google-ads-service-account/connect`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ customerId }),
      });
      const json = await resp.json().catch(() => null);
      if (requestId !== googleAdsAccessRequest.current) return;
      if (!resp.ok || json?.success !== true) throw new Error(json?.message || json?.error || "Temporary Google Ads connection failed");
      setAdPlatformConnected(true);
      setAdPlatformConnectionName(json?.customer?.name || `Account ${customerId}`);
      setGoogleAdsServiceAccountCustomerId("");
      await fetchAdPlatformPreview("google_ads");
      if (requestId !== googleAdsAccessRequest.current) return;
      toast({ title: "Connected to Google Ads", description: "Google Ads spend data is ready to preview and import." });
    } catch (error: any) {
      if (requestId === googleAdsAccessRequest.current) toast({ title: "Connection failed", description: error?.message || "Google Ads connection failed", variant: "destructive" });
    } finally {
      if (requestId === googleAdsAccessRequest.current) setIsGoogleAdsServiceAccountConnecting(false);
    }
  };
  const connectGoogleAdsSpendCustomer = async () => {
    if (selectedPlatform !== "google_ads") return;
    const selected = googleAdsSpendCustomers.find((customer) => String(customer.id) === selectedGoogleAdsCustomerId);
    if (!selected || !googleAdsPendingAuthorization) {
      toast({ title: "Google Ads account required", description: "Select a Google Ads account to continue.", variant: "destructive" });
      return;
    }

    setIsAdPlatformConnecting(true);
    try {
      const resp = await fetch(`/api/google-ads/${props.campaignId}/select-customer`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          customerId: selected.id,
          authorization: googleAdsPendingAuthorization,
          spendOnly: true,
        }),
      });
      const json = await resp.json().catch(() => null);
      if (!resp.ok || json?.success === false) throw new Error(json?.error || json?.message || "Failed to connect Google Ads account");

      setAdPlatformConnected(true);
      setAdPlatformConnectionName(selected.descriptiveName || "Google Ads Account");
      setIsAdPlatformTestMode(false);
      setGoogleAdsSpendCustomers([]);
      setSelectedGoogleAdsCustomerId("");
      setGoogleAdsPendingAuthorization(null);
      await fetchAdPlatformPreview("google_ads");
      toast({ title: "Connected to Google Ads", description: "Google Ads spend data is ready to preview and import." });
    } catch (e: any) {
      toast({ title: "Connection failed", description: e?.message || "Please try again.", variant: "destructive" });
    } finally {
      setIsAdPlatformConnecting(false);
    }
  };
  // Handle test mode toggle for Meta demos only
  const handleAdPlatformTestToggle = async (checked: boolean) => {
    if (!checked || selectedPlatform !== "meta" || !ENABLE_AD_PLATFORM_TEST_MODE) return;
    setIsAdPlatformTestMode(true);
    setIsAdPlatformConnecting(true);
    try {
      const resp = await fetch(`/api/meta/${props.campaignId}/connect-test`, {
        method: "POST", credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ spendOnly: true }),
      });
      const json = await resp.json().catch(() => null);
      if (resp.ok && (json?.success !== false)) {
        setAdPlatformConnected(true);
        setAdPlatformConnectionName("Test Meta Ad Account");
        setIsAdPlatformTestMode(true);
        toast({ title: "Test mode enabled", description: "Using mock Meta data. You can test the full import flow." });
        // Auto-fetch all available spend data
        setIsAdPlatformConnecting(false);
        await fetchAdPlatformPreview("meta");
        return;
      } else {
        throw new Error(json?.error || "Failed to enable test mode");
      }
    } catch (e: any) {
      toast({ title: "Test mode failed", description: e?.message || "Please try again.", variant: "destructive" });
      setIsAdPlatformTestMode(false);
    } finally {
      setIsAdPlatformConnecting(false);
    }
  };

  // OAuth connection for Meta / Google Ads
  const connectAdPlatformOAuth = async () => {
    if (!selectedPlatform || selectedPlatform === "linkedin") return;
    setIsAdPlatformConnecting(true);
    try {
      const authEndpoint = selectedPlatform === "google_ads"
        ? "/api/auth/google-ads/connect"
        : "/api/auth/meta/connect";
      const resp = await fetch(authEndpoint, {
        method: "POST", credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ campaignId: props.campaignId, spendOnly: true }),
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok || !data?.authUrl) throw new Error(data?.message || data?.error || "Failed to start connection");

      const popup = window.open(data.authUrl, `${selectedPlatform}-oauth`, "width=500,height=600");
      if (!popup) {
        toast({ title: "Popup blocked", description: "Please allow popups for this site and try again.", variant: "destructive" });
        setIsAdPlatformConnecting(false);
        return;
      }

      const platform = selectedPlatform;
      const handleMessage = async (event: MessageEvent) => {
        if (event.origin !== window.location.origin) return;
        const successType = platform === "google_ads" ? "google_ads_auth_success" : "meta_auth_success";
        if (event.data.type === successType) {
          window.removeEventListener("message", handleMessage);
          if (platform === "google_ads") {
            const customers = Array.isArray(event.data.customers) ? event.data.customers : [];
            setGoogleAdsPendingAuthorization(event.data.authorization || null);
            setGoogleAdsSpendCustomers(customers);
            setSelectedGoogleAdsCustomerId(customers.length === 1 ? String(customers[0]?.id || "") : "");
            setIsAdPlatformConnecting(false);
            if (customers.length === 0) {
              toast({ title: "No Google Ads accounts found", description: "The connected Google account has no accessible Google Ads customer accounts.", variant: "destructive" });
            }
            return;
          }
          // Check connection status after OAuth
          await checkAdPlatformConnection(platform);
          setIsAdPlatformConnecting(false);
          toast({ title: "Connected to Meta!", description: "You can now preview and import spend data." });
        }
        const errorType = platform === "google_ads" ? "google_ads_auth_error" : "meta_auth_error";
        if (event.data.type === errorType) {
          window.removeEventListener("message", handleMessage);
          setIsAdPlatformConnecting(false);
          toast({ title: "Connection failed", description: event.data.error || "OAuth failed.", variant: "destructive" });
        }
      };
      window.addEventListener("message", handleMessage);

      // Fallback timeout — clean up listener after 5 minutes
      setTimeout(() => {
        window.removeEventListener("message", handleMessage);
        setIsAdPlatformConnecting(false);
      }, 300000);
    } catch (e: any) {
      toast({ title: "Connection failed", description: e?.message || "Please try again.", variant: "destructive" });
      setIsAdPlatformConnecting(false);
    }
  };

  // Load platform connection statuses when ad_platform step is entered
  useEffect(() => {
    if (!props.open || step !== "ad_platform") return;
    checkLinkedInConnection();
    checkMetaStatus();
    if (selectedPlatform && selectedPlatform !== "linkedin") {
      checkAdPlatformConnection(selectedPlatform);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.open, step]);

  const processManual = async () => {
    const amount = manualAmount.trim();
    if (!amount) {
      toast({ title: "Invalid amount", description: "Enter a spend amount greater than 0.", variant: "destructive" });
      return;
    }
    setIsProcessing(true);
    try {
      const resp = await fetch(`/api/campaigns/${props.campaignId}/spend/process/manual`, {
        method: "POST", credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          amount,
          currency: props.currency || "USD",
          dateRange: props.dateRange || "30days",
          platformContext: props.platformContext,
          ...(isEditing && props.initialSource?.id ? { sourceId: String(props.initialSource.id) } : {}),
        }),
      });
      const json = await resp.json().catch(() => null);
      if (!resp.ok || !json?.success) throw new Error(json?.error || "Failed to save manual spend");
      toast({ title: "Spend saved", description: "Manual spend is now available for financial metrics." });
      props.onProcessed?.();
      props.onOpenChange(false);
    } catch (e: any) {
      toast({ title: "Save failed", description: e?.message || "Please try again.", variant: "destructive" });
    } finally {
      setIsProcessing(false);
    }
  };

  // ── Navigation ──
  const handleBack = () => {
    if (step === "select") return;
    if (step === "csv_map") return setStep("csv");
    if (props.lockInitialStep && step === props.initialStep) return;
    if (step === "sheets_choose" && showSheetsConnect && sheetsConnections.length > 0) {
      setShowSheetsConnect(false);
      return;
    }
    if (step === "sheets_map") return setStep("sheets_choose");
    setStep("select");
  };

  // ── Dynamic title / description ──
  const title =
    step === "select" ? "Add spend source" :
      step === "instagram" ? "Instagram spend" :
      step === "ad_platform" ? (selectedPlatform === "linkedin" ? "LinkedIn Ads" : selectedPlatform === "meta" ? "Meta / Facebook" : selectedPlatform === "google_ads" ? "Google Ads" : "Ad platform spend") :
        step === "csv" ? (isEditing ? "Edit CSV spend" : "Upload CSV") :
          step === "csv_map" ? (isEditing ? "Edit CSV spend" : "Map CSV columns") :
            step === "paste" ? "Paste table" :
              step === "sheets_choose" ? (isEditing ? "Edit Google Sheets spend" : "Google Sheets") :
                step === "sheets_map" ? (isEditing ? "Edit Google Sheets spend" : "Map sheet columns") :
                  step === "manual" ? (isEditing ? "Edit manual spend" : "Manual spend") :
                    "Add spend source";

  const description =
    step === "select"
      ? "Choose where your spend data comes from."
      : `Currency: ${props.currency || "USD"}`;
  const formatAdPlatformSpend = (amount: number) => selectedPlatform === "google_ads"
    ? new Intl.NumberFormat(undefined, { style: "currency", currency: props.currency || "USD" }).format(amount)
    : `$${amount.toLocaleString(undefined, { minimumFractionDigits: 2 })}`;
  const canOpenGoogleAdsSpend = activeGoogleAdsSpendSources.length === 0;

  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent data-add-spend-dialog className={`${step === "select" ? "w-[640px]" : "w-[980px]"} max-w-[95vw] h-[95vh] max-h-[95vh] p-0 flex flex-col min-h-0 overflow-hidden`}>
        <div className="flex flex-col h-full">
          {/* ── Header ── */}
          <DialogHeader className="px-6 py-4 border-b">
            <div className="flex items-start justify-between gap-4">
              <div className="min-w-0">
                <DialogTitle className="truncate leading-normal">{title}</DialogTitle>
                <DialogDescription className="mt-1">{description}</DialogDescription>
              </div>
              {step !== "select" && (!props.lockInitialStep || step !== props.initialStep) && (!isEditing || step === "csv_map" || step === "sheets_map") && (
                <Button variant="ghost" onClick={handleBack}>
                  <ArrowLeft className="w-4 h-4 mr-2" />
                  Back
                </Button>
              )}
            </div>
          </DialogHeader>

          {/* ── Body ── */}
          <div className={`px-6 py-5 flex-1 min-h-0 flex flex-col overflow-y-auto ${step === "select" ? "scrollbar-hide" : ""}`}>

            {/* ═══════════════════ STEP: SELECT SOURCE ═══════════════════ */}
            {step === 'instagram' && props.open && <InstagramSpendSetup key={props.campaignId} campaignId={props.campaignId}
              sourceId={props.initialSource?.id} initialMappingConfig={props.initialSource?.mappingConfig}
              onSaved={() => { props.onProcessed?.(); props.onOpenChange(false); }} />}
            {step === "select" && (
              <div className="grid grid-cols-1 gap-4">
                {props.platformContext === 'ga4' && <Card className="cursor-pointer hover:border-blue-500 transition-colors" onClick={() => setStep('instagram')}>
                  <CardHeader><CardTitle className="text-lg flex items-center gap-2"><Instagram className="w-4 h-4" />Instagram</CardTitle>
                    <CardDescription>Connect through Meta or import a scheduled Meta report.</CardDescription></CardHeader>
                </Card>}
                <Card
                  className={`${activeGoogleAdsSpendSources.length > 0
                    ? "cursor-default"
                    : "cursor-pointer hover:border-blue-500"} transition-colors ${isRemovingGoogleAdsSpend ? "opacity-60 pointer-events-none" : ""}`}
                  aria-disabled={!canOpenGoogleAdsSpend}
                  onClick={() => {
                    if (!canOpenGoogleAdsSpend) return;
                    setSelectedPlatform("google_ads");
                    setStep("ad_platform");
                  }}
                >
                  <CardHeader>
                    <CardTitle className="text-lg flex items-center gap-2">
                      <Zap className="w-4 h-4" />
                      Google Ads
                      {(googleAdsSpendConnected || activeGoogleAdsSpendSources.length > 0) && (
                        <span className="ml-auto flex items-center gap-1">
                          <span className={`text-xs font-normal ${googleAdsSpendConnected ? "text-green-600 dark:text-green-400" : "text-amber-600 dark:text-amber-400"}`}>
                            {googleAdsSpendConnected ? "Connected" : "Reconnect required"}
                          </span>
                          <AlertDialog>
                            <AlertDialogTrigger asChild>
                              <button type="button" className="p-0.5 rounded hover:bg-red-100 dark:hover:bg-red-900/30" title="Disconnect Google Ads Spend" aria-label="Disconnect Google Ads Spend" onClick={(event) => event.stopPropagation()}>
                                <Trash2 className="w-3.5 h-3.5 text-red-500" />
                              </button>
                            </AlertDialogTrigger>
                            <AlertDialogContent onClick={(event) => event.stopPropagation()}>
                              <AlertDialogHeader>
                                <AlertDialogTitle>Disconnect Google Ads Spend?</AlertDialogTitle>
                                <AlertDialogDescription>This removes the Google Ads Spend source, its imported rows, and its Spend-only connection. The separate Google Ads Connected Platform is preserved.</AlertDialogDescription>
                              </AlertDialogHeader>
                              <AlertDialogFooter>
                                <AlertDialogCancel>Cancel</AlertDialogCancel>
                                <AlertDialogAction className="bg-red-600 hover:bg-red-700" disabled={isRemovingGoogleAdsSpend} onClick={() => void handleGoogleAdsSpendDisconnect()}>
                                  {isRemovingGoogleAdsSpend ? "Disconnecting..." : "Disconnect"}
                                </AlertDialogAction>
                              </AlertDialogFooter>
                            </AlertDialogContent>
                          </AlertDialog>
                        </span>
                      )}
                    </CardTitle>
                    <CardDescription>
                      {activeGoogleAdsSpendSources.length > 0
                        ? "Already added. Edit campaigns from Spend Sources."
                        : "Pull spend via Google Ads API."}
                    </CardDescription>
                  </CardHeader>
                </Card>

                <Card
                  className={`${hasGoogleSheetsSpendSource ? "cursor-default" : "cursor-pointer hover:border-blue-500"} transition-colors ${isRemovingSheet ? "opacity-60 pointer-events-none" : ""}`}
                  onClick={() => {
                    if (hasGoogleSheetsSpendSource) return;
                    setStep("sheets_choose");
                  }}
                >
                  <CardHeader>
                    <CardTitle className="text-lg flex items-center gap-2">
                      <FileSpreadsheet className="w-4 h-4" />
                      Google Sheets
                      {hasGoogleSheetsSpendSource && (
                        <span className="ml-auto flex items-center gap-1 text-xs font-normal text-green-600 dark:text-green-400">
                          <span>Connected</span>
                          <span aria-hidden="true">|</span>
                          <button type="button" className="hover:underline" onClick={(event) => {
                            event.stopPropagation();
                            setShowSheetsConnect(true);
                            setStep("sheets_choose");
                          }}>
                            Add another sheet
                          </button>
                          {props.platformContext === "ga4" && (
                            <AlertDialog>
                              <AlertDialogTrigger asChild>
                                <button type="button" className="p-0.5 rounded hover:bg-red-100 dark:hover:bg-red-900/30" title="Disconnect Google Sheets Spend" aria-label="Disconnect Google Sheets Spend" onClick={(event) => event.stopPropagation()}>
                                  <Trash2 className="w-3.5 h-3.5 text-red-500" />
                                </button>
                              </AlertDialogTrigger>
                              <AlertDialogContent onClick={(event) => event.stopPropagation()}>
                                <AlertDialogHeader>
                                  <AlertDialogTitle>Disconnect Google Sheets Spend</AlertDialogTitle>
                                  <AlertDialogDescription>This removes all GA4 Google Sheets Spend sources for this campaign. Sheet connections used by Revenue or another platform will be preserved.</AlertDialogDescription>
                                </AlertDialogHeader>
                                <AlertDialogFooter>
                                  <AlertDialogCancel>Cancel</AlertDialogCancel>
                                  <AlertDialogAction className="bg-red-600 hover:bg-red-700" disabled={isRemovingSheet} onClick={() => void handleGoogleSheetsSpendDisconnect()}>
                                    {isRemovingSheet ? "Disconnecting…" : "Disconnect"}
                                  </AlertDialogAction>
                                </AlertDialogFooter>
                              </AlertDialogContent>
                            </AlertDialog>
                          )}
                        </span>
                      )}
                    </CardTitle>
                    <CardDescription>Import spend from a connected Google Sheet tab.</CardDescription>
                  </CardHeader>
                </Card>

                <Card className={`cursor-pointer hover:border-blue-500 transition-colors ${isRemovingCsvSpendSource ? "opacity-60 pointer-events-none" : ""}`} onClick={() => setStep("csv")}>
                  <CardHeader>
                    <CardTitle className="text-lg flex items-center gap-2">
                      <Upload className="w-4 h-4" />
                      Upload CSV
                      {activeCsvSpendSources.length > 0 && (
                        <span className="ml-auto flex items-center gap-1 text-xs font-normal text-green-600 dark:text-green-400">
                          <span>Uploaded</span>
                          <span aria-hidden="true">|</span>
                          <button type="button" className="hover:underline" onClick={(event) => {
                            event.stopPropagation();
                            setStep("csv");
                          }}>
                            Add another file
                          </button>
                          {activeCsvSpendSources.length === 1 ? (
                            <AlertDialog>
                              <AlertDialogTrigger asChild>
                                <button type="button" className="rounded p-0.5 hover:bg-red-100 dark:hover:bg-red-900/30" title="Remove CSV Spend source" aria-label="Remove CSV Spend source" onClick={(event) => event.stopPropagation()}>
                                  <Trash2 className="h-3.5 w-3.5 text-red-500" />
                                </button>
                              </AlertDialogTrigger>
                              <AlertDialogContent onClick={(event) => event.stopPropagation()}>
                                <AlertDialogHeader>
                                  <AlertDialogTitle>Remove CSV Spend source?</AlertDialogTitle>
                                  <AlertDialogDescription>This removes {String(activeCsvSpendSources[0]?.displayName || "this CSV upload")}. Total Spend will be recalculated.</AlertDialogDescription>
                                </AlertDialogHeader>
                                <AlertDialogFooter>
                                  <AlertDialogCancel>Cancel</AlertDialogCancel>
                                  <AlertDialogAction className="bg-red-600 hover:bg-red-700" disabled={isRemovingCsvSpendSource} onClick={() => void handleCsvSpendSourceRemove()}>
                                    {isRemovingCsvSpendSource ? "Removing…" : "Remove"}
                                  </AlertDialogAction>
                                </AlertDialogFooter>
                              </AlertDialogContent>
                            </AlertDialog>
                          ) : (
                            <button type="button" className="rounded p-0.5 hover:bg-red-100 dark:hover:bg-red-900/30" title="Choose a CSV file in Spend Sources" aria-label="Choose a CSV file to remove" onClick={(event) => {
                              event.stopPropagation();
                              toast({ title: "Choose the exact CSV file", description: "Open Spend Sources and use the trash icon beside the file you want to remove." });
                            }}>
                              <Trash2 className="h-3.5 w-3.5 text-red-500" />
                            </button>
                          )}
                        </span>
                      )}
                    </CardTitle>
                    <CardDescription>
                      <div className="flex items-start gap-2">
                        <span className="text-amber-600 dark:text-amber-500 font-medium">⚠️</span>
                        <span>{activeCsvSpendSources.length > 0
                          ? "Each additional file is a separate source and adds to Total Spend. To replace a file, use its pencil in Spend Sources."
                          : "Import spend from a CSV. Requires manual re-upload to update."}</span>
                      </div>
                    </CardDescription>
                  </CardHeader>
                </Card>

                <Card className="hidden" onClick={() => setStep("manual")}>
                  <CardHeader>
                    <CardTitle className="text-lg">Manual</CardTitle>
                    <CardDescription>
                      <div className="flex items-start gap-2">
                        <span className="text-amber-600 dark:text-amber-500 font-medium">⚠️</span>
                        <span>Enter spend manually. Requires manual updates (best for testing only).</span>
                      </div>
                    </CardDescription>
                  </CardHeader>
                </Card>
              </div>
            )}

            {/* ── AD PLATFORM STEP ── */}
            {step === "ad_platform" && (
              <div className="space-y-4">
                <Card>
                  <CardHeader>
                    <CardTitle className="text-base">
                      {selectedPlatform === "linkedin" ? "LinkedIn Ads" : selectedPlatform === "meta" ? "Meta / Facebook" : "Google Ads"} spend
                    </CardTitle>
                    <CardDescription>
                      {selectedPlatform === "linkedin" ? "Pull spend directly from LinkedIn Marketing API." : selectedPlatform === "meta" ? "Pull spend via Meta Marketing API." : "Pull spend via Google Ads API."}
                    </CardDescription>
                  </CardHeader>
                  <CardContent className="space-y-4">
                    {/* ── LinkedIn panel ── */}
                    {selectedPlatform === "linkedin" && (
                      <div className="rounded-lg border p-4 space-y-4">
                        {!linkedInConnectionStatus?.connected && !isLinkedInTestMode ? (
                          <div className="space-y-3">
                            {linkedInAuthStep === "idle" && (
                              <>
                                <div className="flex items-center justify-between">
                                  <div className="text-sm font-medium">LinkedIn Ads — Not connected</div>
                                  <div className="flex items-center gap-2">
                                    <Label htmlFor="li-test-mode" className="text-xs text-muted-foreground cursor-pointer">Test mode</Label>
                                    <Switch
                                      id="li-test-mode"
                                      checked={isLinkedInTestMode}
                                      onCheckedChange={(checked) => {
                                        setIsLinkedInTestMode(checked);
                                        if (checked) {
                                          // Immediately populate mock data
                                          const mockCampaigns = [
                                            { id: "mock-001", name: "Brand Awareness Q1 2025", status: "active", spend: 4250.50, impressions: 145230, clicks: 3845 },
                                            { id: "mock-002", name: "Lead Generation - Tech Professionals", status: "active", spend: 3180.25, impressions: 89420, clicks: 2156 },
                                            { id: "mock-003", name: "Product Launch - Enterprise Software", status: "active", spend: 6890.75, impressions: 203450, clicks: 5234 },
                                            { id: "mock-004", name: "Recruitment Marketing Campaign", status: "paused", spend: 1250.00, impressions: 45120, clicks: 892 },
                                          ];
                                          setLinkedInPreview({
                                            adAccountId: "mock-account-001",
                                            adAccountName: "Test Ad Account",
                                            campaigns: mockCampaigns,
                                            totalSpend: mockCampaigns.reduce((s, c) => s + c.spend, 0),
                                            currency: props.currency || "USD",
                                            dateRange: "Last 90 days (test data)",
                                          });
                                          setSelectedLinkedInCampaignIds(mockCampaigns.map(c => c.id));
                                          setLinkedInConnectionStatus({ connected: true, adAccountName: "Test Ad Account" });
                                          toast({ title: "Test mode enabled", description: "Using mock LinkedIn Ads data. You can test the full import flow." });
                                        }
                                      }}
                                    />
                                  </div>
                                </div>
                                <p className="text-xs text-muted-foreground/70">
                                  Connect your LinkedIn Ads account to pull spend data directly.
                                </p>
                                <Button
                                  type="button"
                                  variant="default"
                                  size="sm"
                                  disabled={isLinkedInConnecting}
                                  onClick={async () => {
                                    setIsLinkedInConnecting(true);
                                    setLinkedInAuthStep("connecting");
                                    try {
                                      const resp = await fetch("/api/auth/linkedin/connect", {
                                        method: "POST", credentials: "include",
                                        headers: { "Content-Type": "application/json" },
                                        body: JSON.stringify({ campaignId: props.campaignId, spendOnly: true }),
                                      });
                                      const data = await resp.json().catch(() => ({}));
                                      if (!resp.ok || !data?.authUrl) throw new Error(data?.message || "Failed to start LinkedIn connection");

                                      const popup = window.open(data.authUrl, "linkedin-oauth", "width=500,height=600");
                                      if (!popup) {
                                        toast({ title: "Popup blocked", description: "Please allow popups for this site and try again.", variant: "destructive" });
                                        setLinkedInAuthStep("idle");
                                        setIsLinkedInConnecting(false);
                                        return;
                                      }

                                      const handleMessage = async (event: MessageEvent) => {
                                        if (event.origin !== window.location.origin) return;
                                        if (event.data.type === "linkedin_auth_success") {
                                          try {
                                            const acResp = await fetch("/api/linkedin/ad-accounts", {
                                              method: "POST", credentials: "include",
                                              headers: { "Content-Type": "application/json" },
                                              body: JSON.stringify({ campaignId: props.campaignId }),
                                            });
                                            const acData = await acResp.json();
                                            if (acData.success && acData.adAccounts?.length > 0) {
                                              setLinkedInAdAccounts(acData.adAccounts);
                                              if (acData.adAccounts.length === 1) {
                                                setSelectedLinkedInAdAccount(acData.adAccounts[0].id);
                                              }
                                              setLinkedInAuthStep("select_account");
                                              toast({ title: "Connected to LinkedIn!", description: "Now select an ad account to continue." });
                                            } else {
                                              throw new Error("No ad accounts found");
                                            }
                                          } catch (err: any) {
                                            toast({ title: "Connection failed", description: err?.message || "Could not fetch ad accounts.", variant: "destructive" });
                                            setLinkedInAuthStep("idle");
                                          }
                                        } else if (event.data.type === "linkedin_auth_error") {
                                          toast({ title: "OAuth error", description: event.data.error || "Authentication failed", variant: "destructive" });
                                          setLinkedInAuthStep("idle");
                                        }
                                        cleanup();
                                      };

                                      const cleanup = () => {
                                        window.removeEventListener("message", handleMessage);
                                        if (popup && !popup.closed) popup.close();
                                        setIsLinkedInConnecting(false);
                                        clearInterval(checkClosed);
                                        clearTimeout(timeoutId);
                                      };

                                      window.addEventListener("message", handleMessage);

                                      const checkClosed = setInterval(() => {
                                        if (popup?.closed) {
                                          clearInterval(checkClosed);
                                          window.removeEventListener("message", handleMessage);
                                          setIsLinkedInConnecting(false);
                                          setLinkedInAuthStep("idle");
                                          clearTimeout(timeoutId);
                                        }
                                      }, 1000);

                                      const timeoutId = setTimeout(() => {
                                        toast({ title: "Connection timeout", description: "The connection process timed out. Please try again.", variant: "destructive" });
                                        setLinkedInAuthStep("idle");
                                        cleanup();
                                      }, 5 * 60 * 1000);
                                    } catch (err: any) {
                                      toast({ title: "Connection failed", description: err?.message || "Failed to start LinkedIn connection", variant: "destructive" });
                                      setIsLinkedInConnecting(false);
                                      setLinkedInAuthStep("idle");
                                    }
                                  }}
                                >
                                  <Zap className="w-3.5 h-3.5 mr-1.5" />
                                  Connect LinkedIn Ads
                                </Button>
                              </>
                            )}

                            {linkedInAuthStep === "connecting" && (
                              <div className="flex items-center gap-3">
                                <Loader2 className="w-4 h-4 animate-spin text-blue-500" />
                                <div>
                                  <div className="text-sm font-medium">Connecting to LinkedIn…</div>
                                  <p className="text-xs text-muted-foreground/70">Complete the authorization in the popup window.</p>
                                </div>
                              </div>
                            )}

                            {linkedInAuthStep === "select_account" && (
                              <div className="space-y-3">
                                <div className="text-sm font-medium">Select an ad account</div>
                                <p className="text-xs text-muted-foreground/70">
                                  Choose which LinkedIn ad account to use for pulling spend data.
                                </p>
                                <Select value={selectedLinkedInAdAccount} onValueChange={setSelectedLinkedInAdAccount}>
                                  <SelectTrigger className="w-full">
                                    <SelectValue placeholder="Choose an ad account…" />
                                  </SelectTrigger>
                                  <SelectContent>
                                    {linkedInAdAccounts.map((acc) => (
                                      <SelectItem key={acc.id} value={acc.id}>{acc.name}</SelectItem>
                                    ))}
                                  </SelectContent>
                                </Select>
                                <Button
                                  type="button"
                                  size="sm"
                                  disabled={!selectedLinkedInAdAccount || isLinkedInConnecting}
                                  onClick={async () => {
                                    setIsLinkedInConnecting(true);
                                    try {
                                      const resp = await fetch(`/api/linkedin/${props.campaignId}/select-ad-account`, {
                                        method: "POST", credentials: "include",
                                        headers: { "Content-Type": "application/json" },
                                        body: JSON.stringify({ adAccountId: selectedLinkedInAdAccount, spendOnly: true }),
                                      });
                                      const data = await resp.json().catch(() => ({}));
                                      if (!resp.ok || !data?.success) throw new Error(data?.error || "Failed to select ad account");
                                      toast({ title: "Ad account connected", description: "LinkedIn Ads is ready. Fetching spend data…" });
                                      setLinkedInAuthStep("idle");
                                      // Refresh connection status so the panel switches to the "connected" state
                                      await checkLinkedInConnection();
                                      // Auto-start the spend preview fetch
                                      previewLinkedInSpend();
                                    } catch (err: any) {
                                      toast({ title: "Failed", description: err?.message || "Could not set ad account.", variant: "destructive" });
                                    } finally {
                                      setIsLinkedInConnecting(false);
                                    }
                                  }}
                                >
                                  {isLinkedInConnecting ? (
                                    <><Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" /> Connecting…</>
                                  ) : "Continue"}
                                </Button>
                              </div>
                            )}
                          </div>
                        ) : !linkedInPreview ? (
                          <div className="space-y-3">
                            <div className="flex items-center gap-2">
                              <div className="text-sm font-medium">LinkedIn Ads — Connected</div>
                              {isLinkedInTestMode && <Badge variant="outline" className="text-[10px] text-amber-600 border-amber-300">Test mode</Badge>}
                            </div>
                            <p className="text-xs text-muted-foreground/70">
                              {linkedInConnectionStatus?.adAccountName
                                ? `Ad account: ${linkedInConnectionStatus.adAccountName}`
                                : "Your LinkedIn Ads account is connected."}
                              {" "}We'll fetch the last 90 days of campaign spend.
                            </p>
                            <Button
                              type="button"
                              variant="default"
                              size="sm"
                              onClick={previewLinkedInSpend}
                              disabled={isLinkedInLoading}
                            >
                              {isLinkedInLoading ? (
                                <>
                                  <Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" />
                                  Fetching spend data…
                                </>
                              ) : "Fetch LinkedIn spend"}
                            </Button>
                          </div>
                        ) : (
                          <div className="space-y-4">
                            <div className="flex items-center justify-between">
                              <div>
                                <div className="flex items-center gap-2">
                                  <div className="text-sm font-medium">LinkedIn Ads spend</div>
                                  {isLinkedInTestMode && <Badge variant="outline" className="text-[10px] text-amber-600 border-amber-300">Test data</Badge>}
                                </div>
                                <p className="text-xs text-muted-foreground/70">
                                  {linkedInPreview.adAccountName || "Ad account"} · {linkedInPreview.dateRange || "Last 90 days"}
                                </p>
                              </div>
                              <div className="text-right">
                                <div className="text-lg font-semibold">
                                  {linkedInPreview.currency} {(() => {
                                    const selectedSpend = linkedInPreview.campaigns
                                      .filter((c) => selectedLinkedInCampaignIds.includes(c.id))
                                      .reduce((sum, c) => sum + c.spend, 0);
                                    return selectedSpend.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
                                  })()}
                                </div>
                                <div className="text-xs text-muted-foreground">{selectedLinkedInCampaignIds.length} of {linkedInPreview.campaigns.length} campaigns selected</div>
                              </div>
                            </div>

                            {linkedInPreview.campaigns.length === 0 ? (
                              <div className="text-xs text-muted-foreground/70">
                                No campaigns with spend found in the last 90 days.
                              </div>
                            ) : (
                              <div className="rounded-md border max-h-64 overflow-y-auto">
                                <table className="w-full text-sm">
                                  <thead className="sticky top-0 bg-card">
                                    <tr className="border-b">
                                      <th className="text-left py-2 px-3 w-8">
                                        <Checkbox
                                          checked={selectedLinkedInCampaignIds.length === linkedInPreview.campaigns.length}
                                          onCheckedChange={(checked) => {
                                            setSelectedLinkedInCampaignIds(
                                              checked ? linkedInPreview.campaigns.map((c) => c.id) : []
                                            );
                                          }}
                                        />
                                      </th>
                                      <th className="text-left py-2 px-3 font-medium">Campaign</th>
                                      <th className="text-right py-2 px-3 font-medium">Spend</th>
                                      <th className="text-right py-2 px-3 font-medium">Impressions</th>
                                      <th className="text-right py-2 px-3 font-medium">Clicks</th>
                                    </tr>
                                  </thead>
                                  <tbody>
                                    {linkedInPreview.campaigns.map((c) => (
                                      <tr key={c.id} className="border-b last:border-b-0 hover:bg-muted/50">
                                        <td className="py-2 px-3">
                                          <Checkbox
                                            checked={selectedLinkedInCampaignIds.includes(c.id)}
                                            onCheckedChange={(checked) => {
                                              setSelectedLinkedInCampaignIds((prev) =>
                                                checked ? [...prev, c.id] : prev.filter((x) => x !== c.id)
                                              );
                                            }}
                                          />
                                        </td>
                                        <td className="py-2 px-3">
                                          <div className="font-medium text-xs">{c.name}</div>
                                          <div className="text-[10px] text-muted-foreground/70">{c.status}</div>
                                        </td>
                                        <td className="py-2 px-3 text-right tabular-nums">{c.spend.toLocaleString(undefined, { minimumFractionDigits: 2 })}</td>
                                        <td className="py-2 px-3 text-right tabular-nums">{c.impressions.toLocaleString()}</td>
                                        <td className="py-2 px-3 text-right tabular-nums">{c.clicks.toLocaleString()}</td>
                                      </tr>
                                    ))}
                                  </tbody>
                                </table>
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    )}

                    {/* ── Meta / Google Ads panel ── */}
                    {(selectedPlatform === "meta" || selectedPlatform === "google_ads") && (
                      <div className="rounded-lg border p-4 space-y-4">
                        {!adPlatformConnected ? (
                          <>
                            <div className="flex items-center justify-between">
                              <div className="text-sm font-medium">
                                {selectedPlatform === "meta" ? "Meta / Facebook Ads" : "Google Ads"} — Not connected
                              </div>
                              {selectedPlatform === "meta" && ENABLE_AD_PLATFORM_TEST_MODE && (
                                <div className="flex items-center gap-2">
                                  <Label htmlFor="ap-test-mode" className="text-xs text-muted-foreground cursor-pointer">Test mode</Label>
                                  <Switch
                                    id="ap-test-mode"
                                    checked={isAdPlatformTestMode}
                                    disabled={isAdPlatformConnecting}
                                    onCheckedChange={handleAdPlatformTestToggle}
                                  />
                                </div>
                              )}
                            </div>
                            <p className="text-xs text-muted-foreground/70">
                              {selectedPlatform === "meta" && ENABLE_AD_PLATFORM_TEST_MODE
                                ? "Use Meta test data to validate the spend import flow."
                                : `Connect your ${selectedPlatform === "meta" ? "Meta" : "Google Ads"} account to pull spend data directly.`}
                            </p>
                            {selectedPlatform === "google_ads" && googleAdsPendingAuthorization ? (
                              <div className="space-y-3">
                                {googleAdsSpendCustomers.length > 0 ? (
                                  <>
                                    <div className="space-y-2">
                                      <Label htmlFor="google-ads-spend-customer">Google Ads account</Label>
                                      <Select value={selectedGoogleAdsCustomerId} onValueChange={setSelectedGoogleAdsCustomerId}>
                                        <SelectTrigger id="google-ads-spend-customer">
                                          <SelectValue placeholder="Select an account..." />
                                        </SelectTrigger>
                                        <SelectContent className="z-[10000]">
                                          {googleAdsSpendCustomers.map((customer) => (
                                            <SelectItem key={customer.id} value={String(customer.id)}>
                                              {customer.descriptiveName || `Account ${customer.id}`}
                                            </SelectItem>
                                          ))}
                                        </SelectContent>
                                      </Select>
                                    </div>
                                    <Button
                                      type="button"
                                      variant="default"
                                      size="sm"
                                      disabled={!selectedGoogleAdsCustomerId || isAdPlatformConnecting}
                                      onClick={connectGoogleAdsSpendCustomer}
                                    >
                                      {isAdPlatformConnecting && <Loader2 className="w-4 h-4 mr-1 animate-spin" />}
                                      Connect account
                                    </Button>
                                  </>
                                ) : (
                                  <p className="text-xs text-muted-foreground/70">No accessible Google Ads accounts found.</p>
                                )}
                              </div>
                            ) : isAdPlatformConnecting ? (
                              <div className="flex items-center gap-2 text-sm text-muted-foreground">
                                <Loader2 className="w-4 h-4 animate-spin" />
                                {isAdPlatformTestMode ? "Setting up test data..." : "Connecting..."}
                              </div>
                            ) : (
                              <Button
                                type="button"
                                variant="default"
                                size="sm"
                                onClick={
                                  selectedPlatform === "meta" && ENABLE_AD_PLATFORM_TEST_MODE
                                    ? () => handleAdPlatformTestToggle(true)
                                    : connectAdPlatformOAuth
                                }
                              >
                                {selectedPlatform === "meta" && ENABLE_AD_PLATFORM_TEST_MODE
                                  ? "Use test mode"
                                  : `Connect ${selectedPlatform === "meta" ? "Meta Ads" : "Google Ads"}`}
                              </Button>
                            )}
                            {selectedPlatform === "google_ads" && googleAdsServiceAccountStatus?.enabled && !googleAdsPendingAuthorization && (
                              <div className="space-y-3 border-t pt-4">
                                <div>
                                  <p className="text-sm font-medium">{googleAdsServiceAccountStatus.selfService ? "Connect using an access email" : "Temporary test connection"}</p>
                                  <p className="text-xs text-muted-foreground">
                                    {googleAdsServiceAccountStatus.selfService ? "Enter your Google Ads Customer ID to generate this client's access email." : <>Add {googleAdsServiceAccountStatus.email} to the Google Ads account with Read only access, then enter its Customer ID.</>}
                                  </p>
                                </div>
                                <div className="space-y-2">
                                  <Label htmlFor="google-ads-service-account-customer">Google Ads Customer ID</Label>
                                  <Input
                                    id="google-ads-service-account-customer"
                                    inputMode="numeric"
                                    placeholder="123-456-7890"
                                    value={googleAdsServiceAccountCustomerId}
                                    disabled={isGoogleAdsAccessPreparing || isGoogleAdsServiceAccountConnecting}
                                    onChange={(event) => { googleAdsAccessRequest.current++; setGoogleAdsServiceAccountCustomerId(event.target.value); setGoogleAdsPreparedAccess(null); }}
                                  />
                                </div>
                                {googleAdsServiceAccountStatus.selfService && (
                                  <div className="space-y-3">
                                    <Button type="button" variant="outline" size="sm" disabled={isGoogleAdsAccessPreparing || isGoogleAdsServiceAccountConnecting || !/^\d{10}$/.test(googleAdsServiceAccountCustomerId.replace(/-/g, "").trim())} onClick={() => void prepareGoogleAdsServiceAccount()}>
                                      {isGoogleAdsAccessPreparing ? "Preparing email…" : "Generate access email"}
                                    </Button>
                                    <div className="min-h-[8rem] space-y-2" aria-live="polite">
                                      {googleAdsPreparedAccess ? <>
                                        <Label htmlFor="google-ads-access-email">Access email</Label>
                                        <Input id="google-ads-access-email" readOnly value={googleAdsPreparedAccess.email} onFocus={(event) => event.currentTarget.select()} />
                                        <p className="text-xs text-muted-foreground">In Google Ads, open Admin → Access and security → Users → +. Add this email with Read only access, then click Verify connection below.</p>
                                      </> : <p className="text-xs text-muted-foreground">Your generated email and Google Ads access instructions will appear here.</p>}
                                    </div>
                                  </div>
                                )}
                                <Button
                                  type="button"
                                  variant="outline"
                                  size="sm"
                                  disabled={isGoogleAdsServiceAccountConnecting || isGoogleAdsAccessPreparing || isAdPlatformConnecting || !googleAdsServiceAccountCustomerId.trim() || (googleAdsServiceAccountStatus.selfService && !googleAdsPreparedAccess)}
                                  onClick={() => void connectGoogleAdsServiceAccount()}
                                >
                                  {isGoogleAdsServiceAccountConnecting
                                    ? <><Loader2 className="w-4 h-4 mr-1 animate-spin" />Validating account...</>
                                    : googleAdsServiceAccountStatus.selfService ? "Verify connection" : "Connect test account"}
                                </Button>
                              </div>
                            )}
                          </>
                        ) : (
                          <>
                            <div className="flex items-center justify-between gap-3">
                              <div className="text-sm font-medium text-green-600 dark:text-green-400">
                                {selectedPlatform === "meta" ? "Meta / Facebook Ads" : "Google Ads"} — Connected
                                {adPlatformConnectionName && (
                                  <span className="text-muted-foreground/70 font-normal ml-1">({adPlatformConnectionName})</span>
                                )}
                              </div>
                              {selectedPlatform === "google_ads" && (
                                <Button type="button" variant="outline" size="sm" disabled={isAdPlatformLoading} onClick={() => void refreshGoogleAdsSpendPreview()}>
                                  {isAdPlatformLoading ? <><Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" />Refreshing…</> : "Refresh data"}
                                </Button>
                              )}
                            </div>

                            {adPlatformCampaigns.length > 0 ? (
                              <>
                                <div className="rounded-md border max-h-64 overflow-y-auto">
                                  <table className="w-full text-sm">
                                    <thead className="sticky top-0 bg-card">
                                      <tr className="border-b">
                                        <th className="text-left py-2 px-3 w-8">
                                          <Checkbox
                                            checked={selectedAdPlatformCampaignIds.length === adPlatformCampaigns.length}
                                            onCheckedChange={(checked) => {
                                              setSelectedAdPlatformCampaignIds(
                                                checked ? adPlatformCampaigns.map(c => c.id) : []
                                              );
                                            }}
                                          />
                                        </th>
                                        <th className="text-left py-2 px-3 font-medium">Campaign</th>
                                        <th className="text-right py-2 px-3 font-medium">Spend</th>
                                        <th className="text-right py-2 px-3 font-medium">Impressions</th>
                                        <th className="text-right py-2 px-3 font-medium">Clicks</th>
                                      </tr>
                                    </thead>
                                    <tbody>
                                      {adPlatformCampaigns.map((c) => (
                                        <tr key={c.id} className="border-b last:border-b-0 hover:bg-muted/50">
                                          <td className="py-2 px-3">
                                            <Checkbox
                                              checked={selectedAdPlatformCampaignIds.includes(c.id)}
                                              onCheckedChange={(checked) => {
                                                setSelectedAdPlatformCampaignIds(prev =>
                                                  checked ? [...prev, c.id] : prev.filter(x => x !== c.id)
                                                );
                                              }}
                                            />
                                          </td>
                                          <td className="py-2 px-3">
                                            <div className="font-medium text-xs">{c.name}</div>
                                          </td>
                                          <td className="py-2 px-3 text-right tabular-nums">{formatAdPlatformSpend(c.spend)}</td>
                                          <td className="py-2 px-3 text-right tabular-nums">{c.impressions.toLocaleString()}</td>
                                          <td className="py-2 px-3 text-right tabular-nums">{c.clicks.toLocaleString()}</td>
                                        </tr>
                                      ))}
                                    </tbody>
                                  </table>
                                </div>
                                <div className="flex justify-between items-center text-sm pt-1">
                                  <span className="text-muted-foreground/70">
                                    {selectedAdPlatformCampaignIds.length} of {adPlatformCampaigns.length} campaigns selected
                                  </span>
                                  <span className="font-bold text-foreground">
                                    Total: {formatAdPlatformSpend(adPlatformCampaigns
                                      .filter(c => selectedAdPlatformCampaignIds.includes(c.id))
                                      .reduce((sum, c) => sum + c.spend, 0))}
                                  </span>
                                </div>
                              </>
                            ) : (
                              <div className="space-y-3">
                                <p className="text-xs text-muted-foreground/70">
                                  {selectedPlatform === "google_ads" ? "No campaigns with spend found yet." : "No campaigns found."}
                                </p>
                                {selectedPlatform === "meta" && ENABLE_AD_PLATFORM_TEST_MODE && (
                                  <Button
                                    type="button"
                                    variant="outline"
                                    size="sm"
                                    disabled={isAdPlatformConnecting}
                                    onClick={() => handleAdPlatformTestToggle(true)}
                                  >
                                    {isAdPlatformConnecting ? "Setting up test data..." : "Use test mode"}
                                  </Button>
                                )}
                              </div>
                            )}
                          </>
                        )}
                      </div>
                    )}

                    {/* Action buttons */}
                    <div className="flex justify-end gap-2">
                      <Button variant="outline" onClick={() => isEditing ? props.onOpenChange(false) : setStep("select")}>Cancel</Button>
                      {selectedPlatform === "linkedin" && linkedInPreview && (
                        <Button
                          onClick={processLinkedInSpend}
                          disabled={isProcessing || selectedLinkedInCampaignIds.length === 0 || (isEditing && !hasMeaningfulAdPlatformEditChanges)}
                        >
                          {isProcessing ? "Importing..." : (isEditing ? "Update spend" : "Import spend")}
                        </Button>
                      )}
                      {(selectedPlatform === "meta" || selectedPlatform === "google_ads") && adPlatformCampaigns.length > 0 && (selectedPlatform === "google_ads" || selectedAdPlatformCampaignIds.length > 0) && (
                        <Button
                          onClick={importAdPlatformSpend}
                          disabled={isProcessing || selectedAdPlatformCampaignIds.length === 0 || (isEditing && !hasMeaningfulAdPlatformEditChanges)}
                        >
                          {isProcessing ? "Importing..." : (isEditing ? "Update spend" : "Import spend")}
                        </Button>
                      )}
                    </div>
                  </CardContent>
                </Card>
              </div>
            )}

            {step === "sheets_choose" && (
              <div className="space-y-4">
                <Card>
                  <CardHeader>
                    <CardTitle className="text-base">Google Sheets</CardTitle>
                    <CardDescription>Choose the Google Sheet tab that contains your spend data.</CardDescription>
                  </CardHeader>
                  <CardContent className="space-y-3">
                    {sheetsConnections.length === 0 ? (
                      <SimpleGoogleSheetsAuth
                        campaignId={props.campaignId}
                        selectionMode="append"
                        purpose="spend"
                        onSuccess={async (info) => {
                          setShowSheetsConnect(false);
                          const preferredId = String(info?.connectionId || info?.connectionIds?.[0] || "");
                          if (preferredId) {
                            setSelectedSheetConnectionId(preferredId);
                            setSheetsPreview(null);
                            setCsvPreview(null);
                            setSpendColumn("");
                            setSpendDateColumn("");
                            setCampaignKeyColumn("");
                            setCampaignKeyValues([]);
                            setCampaignKeySearch("");
                            setCampaignDisplayName("");
                            campaignKeyTouchedRef.current = false;
                            setSheetsConnections((prev) => {
                              const exists = prev.some((c: any) => String(c?.id) === preferredId);
                              if (exists) return prev;
                              const optimistic = {
                                id: preferredId,
                                spreadsheetId: info?.spreadsheetId || "",
                                spreadsheetName: info?.spreadsheetId || "Google Sheet",
                                sheetName: Array.isArray(info?.sheetNames) ? info?.sheetNames?.[0] : undefined,
                                isActive: true,
                              };
                              return [optimistic, ...prev];
                            });
                          }
                          await refreshSheetsConnections();
                          if (preferredId) {
                            toast({ title: "Google Sheets connected", description: "Click Next to preview the sheet." });
                          } else {
                            toast({ title: "Google Sheets connected", description: "Now pick the sheet you want to use for spend." });
                          }
                        }}
                        onError={(err) => toast({ title: "Google Sheets connect failed", description: err, variant: "destructive" })}
                      />
                    ) : showSheetsConnect ? (
                      <div>
                        <SimpleGoogleSheetsAuth
                          campaignId={props.campaignId}
                          selectionMode="append"
                          purpose="spend"
                          onSuccess={async (info) => {
                            setShowSheetsConnect(false);
                            const preferredId = String(info?.connectionId || info?.connectionIds?.[0] || "");
                            // Optimistically select the just-created connection so the field immediately shows a value
                            // (even before we finish refreshing the connections list).
                            if (preferredId) {
                              setSelectedSheetConnectionId(preferredId);
                              setSheetsPreview(null);
                              setCsvPreview(null);
                              setSpendColumn("");
                              setSpendDateColumn("");
                              setCampaignKeyColumn("");
                              setCampaignKeyValues([]);
                              setCampaignKeySearch("");
                              setCampaignDisplayName("");
                              campaignKeyTouchedRef.current = false;
                              setSheetsConnections((prev) => {
                                const exists = prev.some((c: any) => String(c?.id) === preferredId);
                                if (exists) return prev;
                                const optimistic = {
                                  id: preferredId,
                                  spreadsheetId: info?.spreadsheetId || "",
                                  spreadsheetName: info?.spreadsheetId || "Google Sheet",
                                  sheetName: Array.isArray(info?.sheetNames) ? info?.sheetNames?.[0] : undefined,
                                  isActive: true,
                                };
                                return [optimistic, ...prev];
                              });
                            }
                            try {
                              const filtered = await refreshSheetsConnections();
                              // If we don't have a selection yet, auto-select when there's only one option.
                              if (!preferredId && !selectedSheetConnectionId && filtered && filtered.length === 1) {
                                setSelectedSheetConnectionId(String(filtered[0].id));
                              }
                              if (preferredId) {
                                toast({ title: "Google Sheets connected", description: "Click Next to preview the sheet." });
                              } else {
                                toast({ title: "Google Sheets connected", description: "Now pick the sheet you want to use for spend." });
                              }
                            } catch {
                              // ignore
                            }
                          }}
                          onError={(err) => toast({ title: "Google Sheets connect failed", description: err, variant: "destructive" })}
                        />
                      </div>
                    ) : (
                      <div className="space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <Label>Choose Google Sheet</Label>
                          <div className="flex items-center gap-2">
                            <Button type="button" variant="outline" size="sm" onClick={() => setShowSheetsConnect(true)}>
                              Reconnect
                            </Button>
                            <Button type="button" variant="outline" size="sm" onClick={() => setShowSheetsConnect(true)}>
                              Change sheet/tab
                            </Button>
                          </div>
                        </div>
                        <Select
                          value={selectedSheetConnectionId}
                          onValueChange={(v) => {
                            setSelectedSheetConnectionId(v);
                            setSheetsPreview(null);
                            setCsvPreview(null);
                            setSpendColumn("");
                            setSpendDateColumn("");
                            setCampaignKeyColumn("");
                            setCampaignKeyValues([]);
                            setCampaignKeySearch("");
                            setCampaignDisplayName("");
                            campaignKeyTouchedRef.current = false;
                          }}
                        >
                          <SelectTrigger>
                            <SelectValue placeholder={"Select a connected sheet"} />
                          </SelectTrigger>
                          <SelectContent className="z-[10000]">
                            {sheetsConnections.map((c: any) => (
                              <SelectItem key={c.id} value={String(c.id)}>
                                {c.spreadsheetName || c.spreadsheetId}{c.sheetName ? ` — ${c.sheetName}` : ""}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                        <p className="text-xs text-muted-foreground/70">
                          This uses your Google Sheets connection for this campaign.
                        </p>
                      </div>
                    )}
                    <div className="flex justify-end gap-2">
                      <Button variant="outline" onClick={() => isEditing ? props.onOpenChange(false) : setStep("select")}>Cancel</Button>
                      {!showSheetsConnect && sheetsConnections.length > 0 && (
                        <Button onClick={() => previewSheet()} disabled={!selectedSheetConnectionId || isSheetsLoading}>
                          Next
                        </Button>
                      )}
                    </div>
                  </CardContent>
                </Card>
              </div>
            )}

            {step === "csv" && (
              <div className="space-y-4">
                <Card>
                  <CardContent className="space-y-3 pt-6">
                    <div className="rounded-md bg-amber-50 dark:bg-amber-950/20 border border-amber-200 dark:border-amber-800 p-3">
                      <div className="flex items-start gap-2">
                        <AlertCircle className="w-4 h-4 text-amber-600 dark:text-amber-500 flex-shrink-0 mt-0.5" />
                        <div className="text-xs text-amber-800 dark:text-amber-300">
                          <strong>CSV data won't auto-update.</strong> Consider using Google Sheets for automatic daily refreshes.
                        </div>
                      </div>
                    </div>
                    {csvEditNotice && (
                      <div className="text-xs text-muted-foreground/70">
                        {csvEditNotice}
                      </div>
                    )}
                    {currentCsvFileName && !csvFile && (
                      <div className="rounded-md border bg-muted/30 px-3 py-2 text-sm">
                        <span className="text-muted-foreground">Current file:</span>{" "}
                        <span className="font-medium break-all">{currentCsvFileName}</span>
                      </div>
                    )}
                    {csvFile && csvPreview?.success && (
                      <div className="rounded-md border bg-muted/30 px-3 py-2 text-sm">
                        <span className="text-muted-foreground">Selected file:</span>{" "}
                        <span className="font-medium break-all">{csvFile.name}</span>
                      </div>
                    )}
                    <div className="space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <Label htmlFor="csv-file">{isEditing ? "Choose replacement file (CSV)" : "Upload file (CSV)"}</Label>
                        {csvFile && (
                          <Button type="button" variant="outline" size="sm" onClick={clearCsvFile}>
                            Remove file
                          </Button>
                        )}
                      </div>
                      <Input
                        key={`csv-file-${csvInputKey}`}
                        id="csv-file"
                        type="file"
                        accept=".csv,text/csv"
                        className="cursor-pointer file:cursor-pointer file:rounded-md file:border-0 file:bg-muted file:px-3 file:py-2 file:text-sm file:font-medium file:text-foreground hover:file:bg-muted"
                        onChange={(e) => {
                          const file = e.target.files?.[0] || null;
                          setCsvFile(file);
                          if (file) {
                            setCsvPreview(null);
                            setCsvPrefillMapping(null);
                            setCampaignKeyValues([]);
                            setCampaignKeySearch("");
                            setCampaignDisplayName("");
                            campaignKeyTouchedRef.current = false;
                          }
                        }}
                      />
                      <p className="text-xs text-muted-foreground/70">
                        Required: a Spend column and a Date column. You’ll map them next.
                      </p>
                    </div>
                    <div className="flex justify-end gap-2">
                      <Button variant="outline" onClick={() => isEditing ? props.onOpenChange(false) : setStep("select")}>Cancel</Button>
                      <Button
                        onClick={() => {
                          if (csvFile) {
                            void previewCsv();
                            return;
                          }
                          if (isEditing && csvPreview?.success && canRecalculateCsvEditWithoutReupload) {
                            setStep("csv_map");
                          }
                        }}
                        disabled={(!csvFile && !(isEditing && csvPreview?.success && canRecalculateCsvEditWithoutReupload)) || isCsvPreviewing}
                      >
                        {isCsvPreviewing ? "Previewing..." : "Next"}
                      </Button>
                    </div>
                  </CardContent>
                </Card>
              </div>
            )}

            {step === "paste" && (
              <div className="space-y-4">
                <Card>
                  <CardContent className="space-y-3 pt-6">
                    <div className="rounded-md bg-amber-50 dark:bg-amber-950/20 border border-amber-200 dark:border-amber-800 p-3">
                      <div className="flex items-start gap-2">
                        <AlertCircle className="w-4 h-4 text-amber-600 dark:text-amber-500 flex-shrink-0 mt-0.5" />
                        <div className="text-xs text-amber-800 dark:text-amber-300">
                          <strong>Pasted data won't auto-update.</strong> Consider using Google Sheets for automatic daily refreshes.
                        </div>
                      </div>
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="paste-table">Paste table</Label>
                      <Textarea
                        id="paste-table"
                        value={pasteText}
                        onChange={(e) => setPasteText(e.target.value)}
                        placeholder={"Paste from Excel/Google Sheets with a header row.\nExample:\nDate\tSpend\tCampaign\n2026-01-01\t125.50\tbrand_awareness"}
                        className="min-h-[140px] font-mono text-xs"
                      />
                      <p className="text-xs text-muted-foreground/70">
                        Works with tab-delimited (copy/paste) or comma-delimited text. We’ll preview it before processing.
                      </p>
                    </div>
                    <div className="flex justify-end gap-2">
                      <Button variant="outline" onClick={() => setStep("select")}>Cancel</Button>
                      <Button onClick={previewPaste} disabled={!pasteText.trim() || isCsvPreviewing}>
                        {isCsvPreviewing ? "Previewing..." : "Next"}
                      </Button>
                    </div>
                  </CardContent>
                </Card>
              </div>
            )}

            {/* ═══════════════════ STEP: MANUAL ═══════════════════ */}
            {step === "manual" && (
              <div className="space-y-4">
                <Card>
                  <CardHeader>
                    <CardTitle className="text-base">Enter spend</CardTitle>
                    <CardDescription>Enter the current total spend. You can update it any time.</CardDescription>
                  </CardHeader>
                  <CardContent className="space-y-3">
                    <div className="space-y-2">
                      <Label htmlFor="manual-spend">Total spend amount ({props.currency || "USD"})</Label>
                      <Input
                        id="manual-spend"
                        type="text"
                        inputMode="decimal"
                        value={manualAmount}
                        onChange={(e) => setManualAmount(e.target.value)}
                        placeholder="0.00"
                        className="max-w-xs"
                      />
                    </div>
                    <div className="flex justify-end gap-2">
                      <Button variant="outline" onClick={() => setStep("select")}>Cancel</Button>
                      <Button
                        onClick={processManual}
                        disabled={isProcessing || !manualAmount.trim() || (isEditing && !hasMeaningfulManualEditChanges)}
                      >
                        {isProcessing ? "Saving..." : (isEditing ? "Update spend" : "Import spend")}
                      </Button>
                    </div>
                  </CardContent>
                </Card>
              </div>
            )}

            {(step === "csv_map" || step === "sheets_map") && (
              <div className="space-y-4">
                <Card className="fade-in">
                  <CardContent className="space-y-4 pt-6">
                    {step === "csv_map" && !csvPreview?.success ? (
                      <div className="space-y-4">
                        {csvEditNotice && (
                          <div className="text-xs text-muted-foreground/70">
                            {csvEditNotice}
                          </div>
                        )}
                        {(spendColumn || campaignKeyColumn || campaignKeyValues.length > 0) && (
                          <div className="rounded-md bg-muted border p-3">
                            <div className="text-xs font-medium text-foreground/80/60 mb-1">Current mapping</div>
                            <div className="text-xs text-muted-foreground/70">
                              Spend: <span className="font-medium">{spendColumn || "—"}</span>
                              {campaignKeyColumn ? (
                                <>
                                  {" "}· Campaign: <span className="font-medium">{campaignKeyColumn}</span>
                                </>
                              ) : null}
                            </div>
                            {campaignKeyValues.length > 0 && (
                              <div className="mt-2 flex flex-wrap gap-1">
                                {campaignKeyValues.slice(0, 6).map((v) => (
                                  <span key={v} className="text-[11px] px-2 py-0.5 rounded-full bg-card border text-foreground/80/60">
                                    {v}
                                  </span>
                                ))}
                                {campaignKeyValues.length > 6 && (
                                  <span className="text-[11px] px-2 py-0.5 rounded-full bg-card border text-muted-foreground/70">
                                    +{campaignKeyValues.length - 6} more
                                  </span>
                                )}
                              </div>
                            )}
                          </div>
                        )}
                        <div className="space-y-2">
                          <div className="flex items-center justify-between gap-2">
                            <Label htmlFor="csv-file-remap">Upload file (CSV)</Label>
                            {csvFile && (
                              <Button type="button" variant="outline" size="sm" onClick={clearCsvFile}>
                                Remove file
                              </Button>
                            )}
                          </div>
                          <Input
                            key={`csv-file-remap-${csvInputKey}`}
                            id="csv-file-remap"
                            type="file"
                            accept=".csv,text/csv"
                            className="cursor-pointer file:cursor-pointer file:rounded-md file:border-0 file:bg-muted file:px-3 file:py-2 file:text-sm file:font-medium file:text-foreground hover:file:bg-muted"
                            onChange={(e) => {
                              const file = e.target.files?.[0] || null;
                              setCsvFile(file);
                              if (file) {
                                setCsvPreview(null);
                                setCsvPrefillMapping(null);
                                setCampaignKeyValues([]);
                                setCampaignKeySearch("");
                                campaignKeyTouchedRef.current = false;
                              }
                            }}
                          />
                          <p className="text-xs text-muted-foreground/70">
                            Re-upload the CSV to preview rows, adjust columns, and re-process spend.
                          </p>
                        </div>
                        <div className="flex justify-end gap-2">
                          <Button variant="outline" onClick={() => setStep("select")}>Cancel</Button>
                          <Button onClick={previewCsv} disabled={!csvFile || isCsvPreviewing}>
                            {isCsvPreviewing ? "Previewing..." : "Preview"}
                          </Button>
                        </div>
                      </div>
                    ) : (
                      <div className="space-y-4">
                        <div className="space-y-2">
                          <div className="grid gap-4 md:grid-cols-2">
                            <div className="space-y-2">
                              <Label className="font-normal">Spend</Label>
                              <Select
                                value={spendColumn}
                                onValueChange={(value) => {
                                  setSpendColumn(value);
                                  if (step === "csv_map" && spendDateColumn === value) setSpendDateColumn("");
                                }}
                              >
                                <SelectTrigger><SelectValue placeholder="Select spend column" /></SelectTrigger>
                                <SelectContent className="z-[10000]">
                                  {headers.filter((h) => h !== effectiveCampaignColumn && h !== spendDateColumn).map((h) => <SelectItem key={h} value={h}>{h}</SelectItem>)}
                                </SelectContent>
                              </Select>
                              <p className="text-xs text-muted-foreground/70">
                                Spend values will be imported from this column
                              </p>
                            </div>
                          </div>
                        </div>
                        {(step === "csv_map" || step === "sheets_map") && (
                          <div className="pt-2 border-t space-y-2">
                            <Label className="font-normal">
                              {requiresDatedGa4Csv && step === "csv_map" ? "Date column (required)" : "Date column (recommended for daily tracking)"}
                            </Label>
                            <Select
                              value={spendDateColumn || CAMPAIGN_COL_NONE}
                              onValueChange={(v) => setSpendDateColumn(v === CAMPAIGN_COL_NONE ? "" : v)}
                            >
                              <SelectTrigger>
                                <SelectValue placeholder="Select date column" />
                              </SelectTrigger>
                              <SelectContent className="z-[10000]">
                                {(!requiresDatedGa4Csv || step !== "csv_map") && (
                                  <SelectItem value={CAMPAIGN_COL_NONE}>None</SelectItem>
                                )}
                                {dateColumnHeaders.map((h) => <SelectItem key={h} value={h}>{h}</SelectItem>)}
                              </SelectContent>
                            </Select>
                            <p className="text-xs text-muted-foreground/70">
                              {requiresDatedGa4Csv && step === "csv_map"
                                ? "A date column is required for GA4 Overview CSV spend."
                                : "Select a date column for daily spend tracking. If you leave this blank, the source will behave like a spend-to-date snapshot rather than daily history."}
                            </p>
                            {props.platformContext === "ga4" && (
                              <div className="flex items-start gap-2 rounded-md border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800 dark:border-amber-800 dark:bg-amber-950/20 dark:text-amber-300">
                                <AlertCircle className="mt-0.5 h-4 w-4 flex-shrink-0" />
                                <p><strong>Use individual dated amounts.</strong> Each row must contain spend for that day or transaction. Do not use repeated running or cumulative totals because all eligible dated rows are added together.</p>
                              </div>
                            )}
                          </div>
                        )}

                        <div className="pt-2 border-t space-y-3">

                          <div className="grid gap-4 md:grid-cols-2">
                            <div className="space-y-2">
                              <Label className="font-normal">Campaign identifier (optional)</Label>
                              <Select
                                value={campaignKeyColumn || CAMPAIGN_COL_NONE}
                                onValueChange={(v) => {
                                  campaignKeyTouchedRef.current = true;
                                  if (step === "csv_map" && spendDateColumn === v) setSpendDateColumn("");
                                  setCampaignKeyColumn(v === CAMPAIGN_COL_NONE ? "" : v);
                                  setCampaignDisplayName("");
                                }}
                              >
                                <SelectTrigger><SelectValue placeholder="Search values..." /></SelectTrigger>
                                <SelectContent className="z-[10000]">
                                  <SelectItem value={CAMPAIGN_COL_NONE}>None — import the full file</SelectItem>
                                  {headers.filter((h) => h !== spendColumn && h !== spendDateColumn).map((h) => <SelectItem key={h} value={h}>{h}</SelectItem>)}
                                </SelectContent>
                              </Select>
                            </div>
                            <div className="space-y-2">
                              <Label className="font-normal">Campaign value(s)</Label>
                              <Input
                                value={campaignKeySearch}
                                onChange={(e) => setCampaignKeySearch(e.target.value)}
                                placeholder="Search values..."
                                disabled={!effectiveCampaignColumn}
                              />
                              <div className="rounded-md border max-h-48 overflow-y-auto p-2 space-y-2">
                                {!effectiveCampaignColumn ? (
                                  <div className="text-xs text-muted-foreground/70">Select a campaign column only when you want to filter the file.</div>
                                ) : uniqueCampaignKeyValues.length === 0 ? (
                                  <div className="text-xs text-muted-foreground/70">No values found in the preview.</div>
                                ) : (
                                  uniqueCampaignKeyValues.map((val) => (
                                    <div key={val} className="flex items-start gap-2">
                                      <Checkbox
                                        checked={campaignKeyValues.includes(val)}
                                        onCheckedChange={(checked) => {
                                          const next = Boolean(checked);
                                          setCampaignKeyValues((prev) => {
                                            if (next) return prev.includes(val) ? prev : [...prev, val];
                                            return prev.filter((x) => x !== val);
                                          });
                                        }}
                                      />
                                      <div className="text-sm text-foreground/80/60">{val}</div>
                                    </div>
                                  ))
                                )}
                              </div>
                            </div>
                          </div>
                        </div>

                    {previewRows.length > 0 && (
                      <div className="rounded-md border overflow-hidden p-3">
                        <div className="text-sm font-medium mb-3">Preview</div>
                        <div className="overflow-auto">
                          <table className="w-full text-sm">
                            <thead>
                              <tr className="border-b">
                                {headers.map((h) => (
                                  <th key={h} className="text-left py-2 pr-4 font-medium">{h}</th>
                                ))}
                              </tr>
                            </thead>
                            <tbody>
                              {previewRows.slice(0, 5).map((r, idx) => (
                                <tr key={idx} className="border-b last:border-b-0">
                                  {headers.map((h) => (
                                    <td key={h} className="py-2 pr-4 text-foreground/80/60">{String((r as any)[h] ?? "")}</td>
                                  ))}
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                        <p className="text-xs text-muted-foreground/70 mt-2">
                          Processing will automatically sum spend
                        </p>
                      </div>
                    )}

                    <div className="flex justify-end gap-2">
                      <Button variant="outline" onClick={() => props.lockInitialStep ? props.onOpenChange(false) : setStep("select")} disabled={isProcessing}>Cancel</Button>
      <Button
        onClick={step === "csv_map" ? processCsv : processSheets}
        disabled={
          isProcessing ||
          ((step === "csv_map" || step === "sheets_map") && requiresCampaignValueSelection) ||
          (step === "csv_map" && (
            (isEditing && !hasMeaningfulCsvEditChanges) ||
            (isEditing && !csvFile && !canRecalculateCsvEditWithoutReupload)
          )) ||
          (step === "sheets_map" && isEditing && !hasMeaningfulSheetsEditChanges)
        }
      >
                        {isProcessing ? "Processing..." : (isEditing ? "Update spend" : "Import spend")}
                      </Button>
                    </div>
                      </div>
                    )}
                  </CardContent>
                </Card>
              </div>
            )}

          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
