import { z } from "zod";
import { normalizeFinancialSourceDateKey, parseCsvText } from "./csv";
import { getLatestGA4ReportingDate } from "./reporting-timezone";

export const INSTAGRAM_SPEND_EMAIL_PATH = "/api/instagram-spend/email/inbound";
export const INSTAGRAM_SPEND_EMAIL_METHOD = "instagram_email";
export const INSTAGRAM_SPEND_EMAIL_SOURCE_PREFIX = "instagram-email-";

export const instagramSpendEmailBinding = z.object({
  recipient: z.string().email().toLowerCase(),
  sender: z.string().email().toLowerCase(),
  campaignId: z.string().min(1),
  ownerId: z.string().min(1),
  metaCampaignName: z.string().trim().min(1),
  metaCampaignId: z.string().regex(/^\d+$/).optional(),
  currency: z.string().regex(/^[A-Z]{3}$/),
  timeZone: z.string().min(1).refine(value => {
    try { new Intl.DateTimeFormat("en", { timeZone: value }); return true; } catch { return false; }
  }),
}).strict();
export type InstagramSpendEmailBinding = z.infer<typeof instagramSpendEmailBinding>;
export const instagramSpendReportBinding = instagramSpendEmailBinding.omit({ recipient: true, sender: true });
export type InstagramSpendReportBinding = z.infer<typeof instagramSpendReportBinding>;
export const instagramSpendEmailRouting = instagramSpendEmailBinding.partial({
  ownerId: true, currency: true, timeZone: true, metaCampaignName: true,
});
export type InstagramSpendEmailRouting = z.infer<typeof instagramSpendEmailRouting>;

export const instagramSpendEmailDay = z.object({
  date: z.string().refine(value => normalizeFinancialSourceDateKey(value) === value),
  cents: z.number().int().min(0).max(999_999_999_999),
  reportedAt: z.number().int().positive(),
});
export type InstagramSpendEmailDay = z.infer<typeof instagramSpendEmailDay>;

export class InstagramSpendEmailError extends Error {
  constructor(public readonly status: number, message: string) { super(message); }
}

export function readInstagramSpendEmailReport(
  csv: Buffer,
  binding: Omit<InstagramSpendReportBinding, "metaCampaignName"> & { metaCampaignName?: string },
  reportedAt: number,
): { metaCampaignName: string; metaCampaignId?: string; days: InstagramSpendEmailDay[] } {
  const { headers, rows } = parseCsvText(new TextDecoder("utf-8", { fatal: true }).decode(csv), 5_000, { strict: true });
  const spendColumn = `Amount spent (${binding.currency})`;
  const required = ["Campaign name", "Platform", "Day", spendColumn];
  if (binding.metaCampaignId) required.push("Campaign ID");
  if (!required.every(column => headers.includes(column))) {
    throw new InstagramSpendEmailError(422, `CSV must contain ${required.join(", ")}.`);
  }
  let { metaCampaignName, metaCampaignId } = binding;
  if (!metaCampaignName) {
    const campaigns = new Set(rows.filter(row => row.Platform?.toLowerCase() === "instagram" &&
        (!metaCampaignId || row["Campaign ID"] === metaCampaignId))
      .map(row => JSON.stringify([row["Campaign name"], row["Campaign ID"] || undefined])));
    if (campaigns.size !== 1) {
      throw new InstagramSpendEmailError(422, "The first report must contain daily Instagram rows for exactly one Meta campaign.");
    }
    const [name, id] = z.tuple([z.string(), z.string().nullable()]).parse(JSON.parse(Array.from(campaigns)[0]));
    if (!name.trim() || (id && !/^\d+$/.test(id))) {
      throw new InstagramSpendEmailError(422, "The report is missing a valid Meta campaign name or ID.");
    }
    metaCampaignName = name;
    metaCampaignId = id ?? metaCampaignId;
  }
  const lastCompleteDate = getLatestGA4ReportingDate(binding.timeZone, new Date(reportedAt));
  const days = new Map<string, InstagramSpendEmailDay>();
  for (const row of rows) {
    const matchesCampaign = metaCampaignId ? row["Campaign ID"] === metaCampaignId : row["Campaign name"] === metaCampaignName;
    if (!matchesCampaign) continue;
    if (!row.Platform) throw new InstagramSpendEmailError(422, "The selected campaign has rows without a platform.");
    if (row.Platform.toLowerCase() !== "instagram") continue;
    const day = row.Day;
    const amount = row[spendColumn];
    if (normalizeFinancialSourceDateKey(day) !== day || day > lastCompleteDate || days.has(day) ||
        (headers.includes("Delivery level") && row["Delivery level"] !== "campaign") ||
        (headers.includes("Reporting starts") && row["Reporting starts"] !== day) ||
        (headers.includes("Reporting ends") && row["Reporting ends"] !== day) ||
        !/^\d{1,10}(?:\.\d{1,2})?$/.test(amount)) {
      throw new InstagramSpendEmailError(422, "The report must have one valid, completed-day spend row per Instagram campaign date.");
    }
    const [whole, fraction = ""] = amount.split(".");
    const cents = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
    days.set(day, instagramSpendEmailDay.parse({ date: day, cents, reportedAt }));
  }
  if (!days.size) throw new InstagramSpendEmailError(422, "No daily Instagram spend rows matched the configured Meta campaign.");
  return { metaCampaignName, metaCampaignId, days: Array.from(days.values()) };
}

export function readInstagramSpendEmailCsv(csv: Buffer, binding: InstagramSpendEmailBinding, reportedAt: number): InstagramSpendEmailDay[] {
  return readInstagramSpendEmailReport(csv, binding, reportedAt).days;
}

export function mergeInstagramSpendEmailDays(saved: InstagramSpendEmailDay[], incoming: InstagramSpendEmailDay[]) {
  const days = new Map(saved.map(day => [day.date, day]));
  const updated: InstagramSpendEmailDay[] = [];
  for (const day of incoming) {
    const previous = days.get(day.date);
    if (previous?.reportedAt === day.reportedAt && previous.cents !== day.cents) {
      throw new InstagramSpendEmailError(409, "Reports with the same date disagree on daily spend.");
    }
    if (previous && previous.reportedAt >= day.reportedAt) continue;
    days.set(day.date, day);
    updated.push(day);
  }
  const allDays = Array.from(days.values()).sort((a, b) => a.date.localeCompare(b.date));
  const totalCents = allDays.reduce((sum, day) => sum + day.cents, 0);
  if (totalCents > 999_999_999_999) throw new InstagramSpendEmailError(422, "The imported spend total exceeds the supported range.");
  return { allDays, updated, totalCents };
}
