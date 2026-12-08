import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { InstagramSpendEmailError, type InstagramSpendEmailBinding } from "../utils/instagram-spend-email";
import { readSpendReportBytes } from "./meta-spend-report";

const signatureToleranceMs = 5 * 60_000;
const maxAttachmentBytes = 10 * 1024 * 1024;
const eventEnvelope = z.object({ type: z.string(), data: z.unknown() });
const receivedEvent = z.object({ email_id: z.string().uuid(), to: z.array(z.string()) });
const attachmentInfo = z.object({ id: z.string().uuid(), filename: z.string().nullable(), size: z.number().int().nonnegative() });
const receivedEmail = z.object({
  id: z.string().uuid(),
  from: z.string(),
  to: z.array(z.string()),
  created_at: z.string(),
  headers: z.record(z.string(), z.string()),
  authentication: z.object({ dkim: z.string() }).nullable(),
  attachments: attachmentInfo.array(),
});
const attachmentDownload = attachmentInfo.extend({ download_url: z.string().url() });

export function verifyResendSpendWebhook(
  body: unknown, id: string | undefined, timestamp: string | undefined, signatures: string | undefined, secret: string,
): body is Buffer {
  if (!Buffer.isBuffer(body) || !id || !timestamp || !/^\d+$/.test(timestamp) || !signatures ||
      Math.abs(Date.now() - Number(timestamp) * 1000) > signatureToleranceMs ||
      !/^whsec_[A-Za-z0-9+/]+={0,2}$/.test(secret)) return false;
  const key = Buffer.from(secret.slice("whsec_".length), "base64");
  if (key.length === 0) return false;
  const expected = createHmac("sha256", key).update(`${id}.${timestamp}.`).update(body).digest();
  return signatures.split(/\s+/).some(signature => {
    if (!/^v1,[A-Za-z0-9+/]{43}=$/.test(signature)) return false;
    return timingSafeEqual(expected, Buffer.from(signature.slice(3), "base64"));
  });
}

function mailbox(value: string) {
  return (value.match(/<([^<>]+)>\s*$/)?.[1] ?? value).trim().toLowerCase();
}

export async function readResendSpendEmail(body: Buffer, binding: Pick<InstagramSpendEmailBinding, "recipient" | "sender">, apiKey: string) {
  const event = eventEnvelope.parse(JSON.parse(body.toString("utf8")));
  if (event.type !== "email.received") return null;
  const { email_id: emailId, to } = receivedEvent.parse(event.data);
  if (!to.some(address => mailbox(address) === binding.recipient)) return null;

  const emailUrl = `https://api.resend.com/emails/receiving/${emailId}`;
  const headers = { Authorization: `Bearer ${apiKey}` };
  const signal = AbortSignal.timeout(12_000);
  try {
    const email = receivedEmail.parse(JSON.parse((await readSpendReportBytes(`${emailUrl}?html_format=cid`, 2 * 1024 * 1024, signal, headers)).toString("utf8")));
    if (email.id !== emailId || mailbox(email.from) !== binding.sender || email.authentication?.dkim !== "pass" ||
        !email.to.some(address => mailbox(address) === binding.recipient)) {
      throw new InstagramSpendEmailError(403, "Email sender or recipient is not authorized.");
    }

    const dates = Object.entries(email.headers).filter(([name]) => name.toLowerCase() === "date");
    const reportedAt = dates.length === 1 ? Date.parse(dates[0][1]) : NaN;
    const receivedAt = Date.parse(email.created_at);
    if (!Number.isFinite(reportedAt) || reportedAt <= 0 || !Number.isFinite(receivedAt) ||
        reportedAt > receivedAt + signatureToleranceMs) {
      throw new InstagramSpendEmailError(422, "The email is missing a valid report date.");
    }

    const files = email.attachments.filter(file => file.filename?.toLowerCase().endsWith(".csv"));
    if (files.length !== 1 || files[0].size === 0 || files[0].size > maxAttachmentBytes) {
      throw new InstagramSpendEmailError(422, "Attach one Meta Ads Reporting CSV, with daily Instagram spend rows.");
    }
    const file = files[0];
    const attachment = attachmentDownload.parse(JSON.parse((await readSpendReportBytes(`${emailUrl}/attachments/${file.id}`, 64 * 1024, signal, headers)).toString("utf8")));
    const download = new URL(attachment.download_url);
    if (attachment.id !== file.id || attachment.size !== file.size || attachment.filename !== file.filename ||
        download.origin !== "https://cdn.resend.app" || download.username || download.password) {
      throw new Error("Resend attachment metadata is invalid.");
    }
    const csv = await readSpendReportBytes(download.href, file.size, signal);
    if (csv.length !== file.size) throw new Error("Resend attachment size does not match.");
    return { csv, reportedAt };
  } catch (error) {
    if (error instanceof InstagramSpendEmailError) throw error;
    throw new InstagramSpendEmailError(502, "The received email or attachment could not be retrieved from Resend.");
  }
}
