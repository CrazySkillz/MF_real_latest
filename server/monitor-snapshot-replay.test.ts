import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve, sep } from "node:path";
import ts from "typescript";
import { and, eq, ne, sql, getTableColumns, getTableName } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import * as schema from "../shared/schema";
import { prepareMonitorApplication } from "../scripts/monitor-application-source";

function reader(source: string) {
  const file = ts.createSourceFile("storage.ts", source, ts.ScriptTarget.Latest, true);
  const declaration = file.statements.find(node => ts.isClassDeclaration(node) && node.name?.text === "DatabaseStorage") as ts.ClassDeclaration;
  const method = declaration.members.find(node => ts.isMethodDeclaration(node) && node.name.getText(file) === "getLiveNumberCheckSnapshot");
  expect(method, "Pinned app overlay must retain the monitor's read-only snapshot reader").toBeDefined();
  return method!.getText(file);
}
for (const variant of ["-ga4-empty-tail", "-insights-spend-details"]) describe(`monitor snapshot after ${variant} replay`, () => {
  let root: string, method: string;
  beforeAll(() => {
    root = mkdtempSync(join(tmpdir(), "monitor-reader-test-"));
    const manifestPath = `scripts/monitor-current-day${variant}.json`;
    const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
    for (const name of ["server", "shared", "client", "scripts"]) mkdirSync(join(root, name));
    for (const path of [...manifest.files.map((file: any) => file.path), "server/storage.ts", manifestPath, manifestPath.replace(/\.json$/, ".patch")]) {
      mkdirSync(dirname(join(root, path)), { recursive: true }); copyFileSync(path, join(root, path));
    }
    const prepared = prepareMonitorApplication(root, true, true, variant);
    method = reader(readFileSync(join(prepared, "server/storage.ts"), "utf8"));
    expect(method).toBe(reader(readFileSync("server/storage.ts", "utf8")));
  }, 30_000);
  afterAll(() => {
    if (root) {
      if (!resolve(root).startsWith(resolve(tmpdir()) + sep + "monitor-reader-test-")) throw Error("UNSAFE_TEST_CLEANUP");
      rmSync(root, { recursive: true, force: true });
    }
  });
  function fixture(matches: any[] = [{ campaign: { id: "campaign-a", ownerId: "owner-a", clientId: "client-a" } }], oversized = false) {
    const filters: any[] = [];
    let table: any;
    const tx: any = { select: vi.fn(() => tx), from: vi.fn(value => { table = value; return tx; }), innerJoin: vi.fn(() => tx),
      where: vi.fn(filter => { filters.push({ table: getTableName(table), query: new PgDialect().sqlToQuery(filter) }); return tx; }),
      limit: vi.fn(async () => table === schema.campaigns ? matches : oversized ? Array(10001).fill({ id: "x" }) : [{ id: "z" }, { id: "a" }]) };
    const db = { transaction: vi.fn(async (callback: any, options: any) => {
      expect(options).toEqual({ isolationLevel: "repeatable read", readOnly: true }); return callback(tx);
    }) };
    const bindings = { db, and, eq, ne, sql, getTableColumns, ...schema };
    const js = ts.transpileModule(`class SnapshotReader { ${method} }`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
    const read = new Function(...Object.keys(bindings), `${js}; return new SnapshotReader().getLiveNumberCheckSnapshot.bind(new SnapshotReader());`)(...Object.values(bindings));
    return { read, db, filters };
  }
  it("reads all 21 campaign-scoped tables in a read-only snapshot and preserves deterministic ordering", async () => {
    const { read, filters } = fixture(); const result = await read("123456789abc");
    expect(Object.keys(result.rows)).toHaveLength(21);
    expect(Object.values(result.rows).every((rows: any) => rows.map((row: any) => row.id).join() === "a,z")).toBe(true);
    expect(filters.slice(1)).toHaveLength(21);
    expect(filters.slice(1).every(({ query }) => query.params.length === 1 && query.params[0] === "campaign-a")).toBe(true);
    expect(filters[0].query.sql).toContain('"campaigns"."status" <>');
  });
  it("rejects malformed scope before querying", async () => {
    const { read, db } = fixture(); await expect(read("invalid")).rejects.toThrow("MONITOR_SCOPE_INVALID"); expect(db.transaction).not.toHaveBeenCalled();
  });
  it.each([[], [{ campaign: {} }, { campaign: {} }]])("rejects missing or ambiguous campaign matches", async (...matches) => {
    await expect(fixture(matches as any[]).read("123456789abc")).rejects.toThrow("MONITOR_CAMPAIGN_UNAVAILABLE");
  });
  it("rejects missing ownership instead of broadening the scope", async () => {
    await expect(fixture([{ campaign: { id: "a", ownerId: null, clientId: "c" } }]).read("123456789abc")).rejects.toThrow("MONITOR_SCOPE_INVALID");
  });
  it("rejects oversized inputs rather than silently truncating them", async () => {
    await expect(fixture(undefined, true).read("123456789abc")).rejects.toThrow("MONITOR_INPUT_LIMIT_EXCEEDED");
  });
});
