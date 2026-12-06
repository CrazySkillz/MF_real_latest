import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import { Readable } from "node:stream";
import { raw } from "express";
import ts from "typescript";
import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import * as resend from "./services/resend-spend-email";
import * as importer from "./utils/instagram-spend-email";

const binding = {
  recipient: "report@spend.example.test", sender: "ads@example.test", ownerId: "test-owner", campaignId: "test-campaign",
  currency: "EUR", timeZone: "Europe/London", metaCampaignName: "Example campaign",
};
const reportDate = new Date("2026-12-06T09:00:00Z");
const header = '"Campaign name",Platform,Day,"Amount spent (EUR)"\n';
const csv = Buffer.from(header + "Example campaign,instagram,2026-12-04,0.42\nExample campaign,instagram,2026-12-03,1.50\n");
const pivotFile = process.env.INSTAGRAM_SPEND_EMAIL_TEST_CSV;
const pivotCsv = pivotFile ? readFileSync(pivotFile) : Buffer.from(
  '"Campaign name",Platform,Day,"Delivery level","Amount spent (EUR)","Reporting starts","Reporting ends"\n' +
  'CC_test – Instagram spend,instagram,2026-12-04,campaign,0.42,2026-12-04,2026-12-04\n' +
  'CC_test – Instagram spend,instagram,2026-12-03,campaign,1.50,2026-12-03,2026-12-03\n',
);

function parse(source = csv) {
  return importer.readInstagramSpendEmailCsv(source, binding, reportDate.getTime());
}

describe("Daily Instagram spend CSV", () => {
  it("keeps exact dated Instagram spend and skips other platforms and campaigns", () => {
    const data = Buffer.concat([csv, Buffer.from("Example campaign,facebook,2026-12-04,500\nDifferent campaign,instagram,2026-12-03,200\n")]);
    expect(parse(data).map(({ date, cents }) => [date, cents])).toEqual([["2026-12-04", 42], ["2026-12-03", 150]]);
  });

  it("reconciles the daily pivot CSV", () => {
    const rows = importer.readInstagramSpendEmailCsv(pivotCsv, { ...binding, metaCampaignName: "CC_test – Instagram spend" }, reportDate.getTime());
    expect(rows.map(({ date, cents }) => [date, cents]).sort()).toEqual([["2026-12-03", 150], ["2026-12-04", 42]]);
    expect(importer.mergeInstagramSpendEmailDays([], rows).totalCents).toBe(192);
  });

  it.each([
    '"Campaign name","Reporting starts","Reporting ends","Amount spent (EUR)"\nExample campaign,2026-12-03,2026-12-05,1.92\n',
    header + "Example campaign,instagram,All,1.92\n",
    header + "Example campaign,,2026-12-04,1.92\n",
    header + "Example campaign,instagram,2026-12-06,1.92\n",
    header.replace("EUR", "USD") + "Example campaign,instagram,2026-12-04,1.92\n",
    csv.toString() + "Example campaign,instagram,2026-12-04,1.92\n",
  ])("rejects an ambiguous or out-of-scope file before saving", input => {
    expect(() => parse(Buffer.from(input))).toThrow(importer.InstagramSpendEmailError);
  });

  it("matches the configured Meta campaign by ID where available", () => {
    const input = Buffer.from(header.trim() + ',"Campaign ID"\nRenamed,instagram,2026-12-04,0.42,123\nExample campaign,instagram,2026-12-04,99,456\n');
    const rows = importer.readInstagramSpendEmailCsv(input, { ...binding, metaCampaignId: "123" }, reportDate.getTime());
    expect(rows.map(row => row.cents)).toEqual([42]);
  });

  it("handles repeat and overlapping deliveries, including newer zero corrections", () => {
    const first = parse();
    const firstSave = importer.mergeInstagramSpendEmailDays([], first);
    expect(firstSave.totalCents).toBe(192);
    expect(importer.mergeInstagramSpendEmailDays(firstSave.allDays, first).updated).toEqual([]);
    const later = [{ ...first[0], reportedAt: first[0].reportedAt + 1, cents: 0 }];
    const corrected = importer.mergeInstagramSpendEmailDays(firstSave.allDays, later);
    expect(corrected.totalCents).toBe(150);
    expect(corrected.allDays.map(row => row.cents)).toEqual([150, 0]);
    expect(importer.mergeInstagramSpendEmailDays(corrected.allDays, first).updated).toEqual([]);
    expect(() => importer.mergeInstagramSpendEmailDays(firstSave.allDays, [{ ...first[0], cents: 5 }])).toThrow("disagree");
  });
});

const source = ts.createSourceFile("routes-oauth.ts", readFileSync("server/routes-oauth.ts", "utf8"), ts.ScriptTarget.Latest, true);
let route: ts.CallExpression | undefined;
function findRoute(node: ts.Node) {
  if (ts.isCallExpression(node) && node.expression.getText(source) === "app.post" && node.arguments[0]?.getText(source) === "INSTAGRAM_SPEND_EMAIL_PATH") route = node;
  ts.forEachChild(node, findRoute);
}
findRoute(source);
const signingKey = Buffer.from("test signing key for the Instagram email route");
const emailId = "4ef9a417-02e9-4d39-ad75-9611e0fcc33c";
const attachmentId = "2a0c9ce0-3112-4728-976e-47ddcd16a318";

async function postEmail(options: {
  enabled?: boolean; signed?: boolean; stale?: boolean; dkim?: string; sender?: string; recipient?: string;
  includeFile?: boolean; pivot?: Buffer; downloadHost?: string; automatic?: boolean; savedSelection?: string;
} = {}) {
  const config = options.automatic ? {
    recipient: binding.recipient, sender: binding.sender, campaignId: binding.campaignId,
  } : options.pivot ? { ...binding, metaCampaignName: "CC_test – Instagram spend" } : binding;
  vi.stubEnv("INSTAGRAM_SPEND_EMAIL_BINDING", options.enabled === false ? "" : JSON.stringify(config));
  vi.stubEnv("INSTAGRAM_SPEND_RESEND_WEBHOOK_SECRET", `whsec_${signingKey.toString("base64")}`);
  vi.stubEnv("INSTAGRAM_SPEND_RESEND_API_KEY", "test-resend-key");
  vi.spyOn(Date, "now").mockReturnValue(reportDate.getTime());
  const timestamp = String(reportDate.getTime() / 1000 - (options.stale ? 301 : 0));
  const id = "msg_instagram_test";
  const body = Buffer.from(JSON.stringify({
    type: "email.received", data: { email_id: emailId, to: [options.recipient ?? binding.recipient] },
  }, null, 2));
  const signedBody = options.signed === false ? Buffer.from(body.toString().trim() + "\n") : body;
  const signature = createHmac("sha256", signingKey).update(Buffer.concat([Buffer.from(`${id}.${timestamp}.`), signedBody])).digest("base64");
  const headers: Record<string, string> = {
    "content-type": "application/json", "content-length": String(body.length),
    "svix-id": id, "svix-timestamp": timestamp, "svix-signature": `v1,${signature}`,
  };
  const req = Object.assign(Readable.from([body]), { headers, get: (name: string) => headers[name], is: () => true });
  const file = options.pivot ?? csv;
  const metadata = { id: attachmentId, filename: "report.csv", size: file.length };
  const emailUrl = `https://api.resend.com/emails/receiving/${emailId}`;
  const downloadUrl = `https://${options.downloadHost ?? "cdn.resend.app"}/${emailId}/attachments/${attachmentId}?signature=test`;
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    expect(init?.redirect).toBe("error");
    if (url === downloadUrl) {
      expect(init?.headers).toBeUndefined();
      return new Response(new Uint8Array(file));
    }
    expect(init?.headers).toEqual({ Authorization: "Bearer test-resend-key" });
    if (url === `${emailUrl}/attachments/${attachmentId}`) return Response.json({ ...metadata, download_url: downloadUrl });
    expect(url).toBe(`${emailUrl}?html_format=cid`);
    return Response.json({
      id: emailId, from: `Ads <${options.sender ?? binding.sender}>`, to: [binding.recipient],
      created_at: reportDate.toISOString(), headers: { date: reportDate.toUTCString() },
      authentication: { dkim: options.dkim ?? "pass" },
      attachments: options.includeFile === false ? [] : [metadata, { ...metadata, filename: "logo.png" }],
    });
  });
  vi.stubGlobal("fetch", fetchMock);
  const storage = {
    getCampaign: vi.fn(async () => ({ ...binding, status: "active", reportingTimeZone: binding.timeZone })),
    getSpendSource: vi.fn(async () => options.savedSelection ? { mappingConfig: JSON.stringify({ metaCampaignName: options.savedSelection }) } : undefined),
    importInstagramSpendEmail: vi.fn(async (_binding, days: importer.InstagramSpendEmailDay[]) => ({
      sourceId: "test-source", updatedDays: days.length, totalSpend: days.reduce((sum, day) => sum + day.cents, 0) / 100,
    })),
  };
  const result = await new Promise<{ status: number; body?: unknown }>((resolve, reject) => {
    const res = { code: 200, status(code: number) { this.code = code; return this; },
      json(value: unknown) { resolve({ status: this.code, body: value }); }, sendStatus(code: number) { resolve({ status: code }); } };
    const app = { post(path: string, ...handlers: Function[]) {
      expect(path).toBe(importer.INSTAGRAM_SPEND_EMAIL_PATH);
      const next = (error?: unknown) => {
        if (error) return reject(error);
        Promise.resolve(handlers.shift()?.(req, res, next)).catch(reject);
      };
      next();
    } };
    const context = { app, raw, z, storage, importRateLimiter: (_req: unknown, _res: unknown, next: () => void) => next(), ...importer, ...resend };
    const code = ts.transpile(`${route!.getText(source)};`);
    new Function(...Object.keys(context), code)(...Object.values(context));
  });
  return { ...result, save: storage.importInstagramSpendEmail, fetch: fetchMock };
}

describe("Instagram Spend email webhook", () => {
  afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  it("reads a verified Resend attachment and writes its exact configured scope", async () => {
    const result = await postEmail();
    expect(result).toMatchObject({ status: 200, body: { success: true, sourceId: "test-source", updatedDays: 2, totalSpend: 1.92, currency: "EUR" } });
    expect(result.save).toHaveBeenCalledExactlyOnceWith(binding, parse());
  });

  it("reads a daily pivot CSV as a verified email attachment", async () => {
    const result = await postEmail({ pivot: pivotCsv, automatic: true });
    expect(result).toMatchObject({ status: 200, body: { success: true, updatedDays: 2, totalSpend: 1.92, currency: "EUR" } });
    const [scope, days] = result.save.mock.calls[0];
    expect(scope).toMatchObject({
      ownerId: binding.ownerId, campaignId: binding.campaignId, currency: binding.currency,
      timeZone: binding.timeZone, metaCampaignName: "CC_test – Instagram spend",
    });
    expect(days.map(({ date, cents }) => [date, cents]).sort()).toEqual([["2026-12-03", 150], ["2026-12-04", 42]]);
  });

  it("rejects an ambiguous first report and keeps the existing campaign on later imports", async () => {
    const multiCampaignCsv = Buffer.concat([csv, Buffer.from("Different campaign,instagram,2026-12-03,99\n")]);
    const first = await postEmail({ pivot: multiCampaignCsv, automatic: true });
    expect(first.status).toBe(422);
    expect(first.save).not.toHaveBeenCalled();
    const followUp = await postEmail({ pivot: multiCampaignCsv, automatic: true, savedSelection: binding.metaCampaignName });
    expect(followUp.body).toMatchObject({ updatedDays: 2, totalSpend: 1.92 });
  });

  it.each([
    [{ enabled: false }, 404, 0],
    [{ signed: false }, 401, 0],
    [{ stale: true }, 401, 0],
    [{ recipient: "other@example.test" }, 200, 0],
    [{ sender: "unrelated@example.test" }, 403, 1],
    [{ dkim: "gray" }, 403, 1],
    [{ includeFile: false }, 422, 1],
    [{ downloadHost: "untrusted.example.test" }, 502, 2],
  ] as const)("handles %j without a spend write", async (options, status, requests) => {
    const result = await postEmail(options);
    expect(result.status).toBe(status);
    expect(result.save).not.toHaveBeenCalled();
    expect(result.fetch).toHaveBeenCalledTimes(requests);
  });
});
