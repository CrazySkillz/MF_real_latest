import { describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import ts from "typescript";

const source = readFileSync("client/src/pages/ga4-metrics.tsx", "utf8");
const ast = ts.createSourceFile("ga4-metrics.tsx", source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
let query = "";
function visit(node: ts.Node) {
  if (ts.isCallExpression(node) && node.expression.getText(ast) === "useQuery" && node.arguments[0]?.getText(ast).includes('queryKey: ["/api/platforms/google_analytics/reports", campaignId]')) {
    const options = node.arguments[0] as ts.ObjectLiteralExpression;
    query = (options.properties.find(p => p.name?.getText(ast) === "queryFn") as ts.PropertyAssignment).initializer.getText(ast);
  }
  ts.forEachChild(node, visit);
}
visit(ast);
const valid = { id: "report", name: "Weekly report", campaignId: "campaign", platformType: "google_analytics", reportType: "insights", createdAt: "2026-12-01T10:00:00Z", description: null, configuration: "{}", scheduleEnabled: true, scheduleFrequency: "weekly", scheduleTime: "09:00", scheduleTimeZone: "Europe/London", scheduleRecipients: ["report@example.invalid"], scheduleDayOfWeek: 1, scheduleDayOfMonth: null, lastSentAt: null, status: "active" };
const run = async (rows: any, ok = true) => {
  expect(query).not.toBe("");
  const fetch = vi.fn(async () => ({ ok, json: async () => rows }));
  const execute = new Function("fetch", "campaignId", ts.transpileModule(`return (${query});`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText)(fetch, "campaign");
  return execute();
};
describe("GA4 saved report response boundary", () => {
  it("accepts saved configurations and the genuine empty state", async () => {
    await expect(run([valid])).resolves.toEqual([valid]);
    await expect(run([])).resolves.toEqual([]);
  });
  it.each([null, {}, [null], [false], [{ ...valid, name: {} }], [{ ...valid, description: {} }], [{ ...valid, scheduleTime: 900 }], [{ ...valid, scheduleRecipients: {} }], [{ ...valid, createdAt: "invalid" }], [{ ...valid, campaignId: "foreign" }], [{ ...valid, platformType: "linkedin" }], [{ ...valid, reportType: "unknown" }]])("rejects malformed or out-of-scope rows instead of rendering them: %j", async rows => {
    await expect(run(rows)).rejects.toThrow("Invalid saved reports response");
  });
  it("fails on HTTP errors and accepts a subsequent good response", async () => {
    await expect(run({ message: "Read failed" }, false)).rejects.toThrow("Read failed");
    await expect(run([valid])).resolves.toEqual([valid]);
  });
});
