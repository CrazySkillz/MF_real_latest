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
  const invalidLink = new InstagramSpendEmailError(422, "Paste the Download CSV link from your scheduled Meta email.");
  let url: URL;
  try {
    url = new URL(link);
    if (url.username || url.password || url.hash) throw invalidLink;
    if (url.origin === "https://deref-gmx.com" && url.pathname === "/r/" && url.search.startsWith("?to=")) {
      // GMX can encode the whole destination or only its query string.
      const destination = url.search.slice("?to=".length);
      const hasUnencodedQuery = destination.startsWith("https://") && destination.includes("?");
      url = new URL(hasUnencodedQuery ? destination : url.searchParams.get("to") ?? "");
    }
  } catch { throw invalidLink; }
  if (url.origin !== "https://www.facebook.com" || url.username || url.password || url.hash) throw invalidLink;
  const scheduledCsv = /^\/ads\/report_builder\/past_report\/download_report\/?$/.test(url.pathname) &&
    /^\d+$/.test(url.searchParams.get("report_run_id") ?? "") && url.searchParams.get("export_format") === "csv";
  if (!scheduledCsv && !/^\/ads\/ads_insights\/export_report\/?$/.test(url.pathname)) throw invalidLink;
  try {
    return await readSpendReportBytes(url.href, 10 * 1024 * 1024, AbortSignal.timeout(12_000));
  } catch {
    throw new InstagramSpendEmailError(422, "Meta could not provide the CSV. Try the Download CSV link from your latest report.");
  }
}
