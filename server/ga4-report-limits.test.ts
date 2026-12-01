import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import ts from "typescript";

// Run the actual transaction methods, with an isolated database that enforces
// advisory-lock ownership. No production connection, report, or schedule is used.
const source = readFileSync("server/storage.ts", "utf8");
const ast = ts.createSourceFile("storage.ts", source, ts.ScriptTarget.Latest, true);
const definitions: Record<string, string> = {};
function visit(node: ts.Node) {
  if ((ts.isMethodDeclaration(node) || ts.isFunctionDeclaration(node)) && node.name) {
    const name = node.name.getText(ast);
    if (["createCampaignDeepDivePlatformReport", "updateCampaignDeepDivePlatformReport", "resolveCampaignDeepDiveReportWriteLimit"].includes(name)) definitions[name] = node.getText(ast);
  }
  ts.forEachChild(node, visit);
}
visit(ast);
const limits = { maxActiveReports: 50, maxScheduledActiveReports: 10 };
const row = (id: string, scheduleEnabled = true, platformType = "google_analytics", campaignId = "a") => ({ id, scheduleEnabled, platformType, campaignId, status: "active" });
function fixture(initial: any[]) {
  const rows = structuredClone(initial), events: string[] = [], locks = new Map<string, Promise<void>>();
  let serial = 0, failRead = false;
  const db = { transaction: async (run: any) => {
    let release: (() => void) | undefined, locked = false;
    const check = () => { expect(locked).toBe(true); if (failRead) throw new Error("Unavailable count"); };
    const tx = {
      execute: async (key: string) => {
        expect(key).toContain("pg_advisory_xact_lock");
        const previous = locks.get(key) || Promise.resolve();
        const next = new Promise<void>(resolve => { release = resolve; }); locks.set(key, next);
        await previous; locked = true; events.push(key);
      },
      select: () => ({ from: () => ({ where: async (predicate: any) => { check(); return structuredClone(rows.filter(predicate)); } }) }),
      insert: () => ({ values: (value: any) => ({ returning: async () => { check(); const created = { id: `new-${++serial}`, ...value }; rows.push(created); return [created]; } }) }),
      update: () => ({ set: (value: any) => ({ where: (predicate: any) => ({ returning: async () => { check(); const matches = rows.filter(predicate); matches.forEach(r => Object.assign(r, value)); return matches; } }) }) }),
    };
    try { return await run(tx); } finally { release?.(); }
  } };
  const code = `${definitions.resolveCampaignDeepDiveReportWriteLimit.replace(/^export /, "")}\nreturn {${definitions.createCampaignDeepDivePlatformReport},${definitions.updateCampaignDeepDivePlatformReport}};`;
  const functions = new Function("db", "sql", "linkedinReports", "eq", "and", ts.transpileModule(code, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText)(
    db, (parts: string[], ...values: any[]) => parts.map((p, i) => p + (values[i] ?? "")).join(""),
    Object.fromEntries(["id", "status", "scheduleEnabled", "platformType", "campaignId"].map(k => [k, k])),
    (key: string, value: any) => (r: any) => r[key] === value,
    (...predicates: any[]) => (r: any) => predicates.every(p => p(r)),
  );
  return { rows, events, fail: () => { failRead = true; },
    create: (value: any, platform: any = "google_analytics") => functions.createCampaignDeepDivePlatformReport(value, limits, platform),
    update: (id: string, value: any, platform: any = "google_analytics") => functions.updateCampaignDeepDivePlatformReport(id, "a", value, limits, platform),
  };
}

describe("GA4 report limits at the transactional write boundary", () => {
  it("permits only one of concurrent creates/enables for the final scheduled slot", async () => {
    const f = fixture([...Array.from({ length: 9 }, (_, i) => row(String(i))), row("disabled", false)]);
    const results = await Promise.all([f.create({ ...row("ignored"), id: undefined }), f.update("disabled", { scheduleEnabled: true })]);
    expect(results.filter(r => r.report)).toHaveLength(1);
    expect(results.filter(r => r.limitCode === "SCHEDULED_REPORT_LIMIT_REACHED")).toHaveLength(1);
    expect(f.rows.filter(r => r.scheduleEnabled)).toHaveLength(10);
    expect(new Set(f.events).size).toBe(1);
  });
  it("permits only one concurrent activation at the active-library limit", async () => {
    const f = fixture([...Array.from({ length: 49 }, (_, i) => row(String(i), false)), { ...row("archived", false), status: "archived" }]);
    const results = await Promise.all([f.create(row("new", false)), f.update("archived", { status: "active" })]);
    expect(results.filter(r => r.limitCode === "REPORT_LIMIT_REACHED")).toHaveLength(1);
    expect(f.rows.filter(r => r.status !== "archived")).toHaveLength(50);
  });
  it("allows editing, disabling and archiving existing over-limit reports", async () => {
    const f = fixture(Array.from({ length: 51 }, (_, i) => row(String(i))));
    expect((await f.update("0", { name: "Renamed" })).limitCode).toBeNull();
    expect((await f.update("1", { scheduleEnabled: false })).limitCode).toBeNull();
    expect((await f.update("2", { status: "archived" })).limitCode).toBeNull();
  });
  it("does not count or update other campaigns/platforms and preserves the Diagnostics lock", async () => {
    const foreign = [...Array.from({ length: 50 }, (_, i) => row(`other-${i}`, true, "linkedin")), row("foreign", true, "google_analytics", "b")];
    const f = fixture(foreign);
    expect((await f.create(row("own"))).report.platformType).toBe("google_analytics");
    expect((await f.update("foreign", { name: "Wrong" })).report).toBeUndefined();
    expect((await f.update("other-1", { name: "Wrong" })).report).toBeUndefined();
    expect(f.rows.slice(0, foreign.length)).toEqual(foreign);
    await f.create(row("diagnostics", false), "campaign_deepdive");
    expect(f.events.some(key => key.includes("campaign_deepdive_reports:a"))).toBe(true);
    expect(f.events.some(key => key.includes("google_analytics_reports:a"))).toBe(true);
  });
  it("fails closed on a database read failure without writing", async () => {
    const f = fixture([row("one", false)]); f.fail();
    await expect(f.create(row("new"))).rejects.toThrow("Unavailable count");
    await expect(f.update("one", { scheduleEnabled: true })).rejects.toThrow("Unavailable count");
    expect(f.rows).toEqual([row("one", false)]);
  });
});
