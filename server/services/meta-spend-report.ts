import { InstagramSpendEmailError } from "../utils/instagram-spend-email";

export async function readSpendReportBytes(url: string, limit: number, signal: AbortSignal, headers?: HeadersInit): Promise<Buffer> {
  const response = await fetch(url, { signal, redirect: "error", credentials: "omit", headers });
  if (!response.ok || !response.body || Number(response.headers.get("content-length")) > limit) {
    await response.body?.cancel();
    throw new Error("Report response is unavailable or too large.");
  }
  const chunks: Buffer[] = [];
  let length = 0;
  for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
    length += chunk.length;
    if (length > limit) throw new Error("Report response is too large.");
    chunks.push(Buffer.from(chunk));
  }
  return Buffer.concat(chunks, length);
}

export async function downloadMetaSpendReport(link: string): Promise<Buffer> {
  let url: URL;
  try { url = new URL(link); }
  catch { throw new InstagramSpendEmailError(422, "Paste the Download report link from your Meta email."); }
  if (url.origin !== "https://www.facebook.com" || url.username || url.password || url.hash ||
      !/^\/ads\/ads_insights\/export_report\/?$/.test(url.pathname)) {
    throw new InstagramSpendEmailError(422, "Paste the direct Facebook Download report link.");
  }
  try {
    return await readSpendReportBytes(url.href, 10 * 1024 * 1024, AbortSignal.timeout(12_000));
  } catch {
    throw new InstagramSpendEmailError(422, "Meta could not provide the CSV. Try the Download report link from your latest report.");
  }
}
