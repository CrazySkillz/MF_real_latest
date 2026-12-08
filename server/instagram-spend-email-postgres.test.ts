import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { getTableColumns, getTableName, SQL } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { PgDialect } from "drizzle-orm/pg-core";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import * as schema from "../shared/schema";
import { DatabaseStorage } from "./storage";
import { readInstagramSpendEmailCsv, type InstagramSpendEmailBinding } from "./utils/instagram-spend-email";

const database = vi.hoisted(() => ({ current: null as any }));
vi.mock("./db", () => ({ get db() { return database.current; }, pool: null }));

const url = process.env.GA4_TEST_DATABASE_URL || "";
if (url) {
  const parsed = new URL(url);
  if (parsed.hostname !== "127.0.0.1" || parsed.pathname !== "/ga4_alignment_test" || parsed.search || process.env.DATABASE_URL) {
    throw new Error("Isolated local test database required");
  }
}
const isolatedSchema = `instagram_email_${randomUUID().replaceAll("-", "")}`;
const tables = [schema.campaigns, schema.ga4Connections, schema.spendSources, schema.spendRecords, schema.ga4RefreshWork];
const storage = new DatabaseStorage();
const testFile = process.env.INSTAGRAM_SPEND_EMAIL_TEST_CSV;
const binding: InstagramSpendEmailBinding = {
  recipient: "report@spend.example.test", sender: "ads@example.test", ownerId: "owner-a", campaignId: "campaign-a",
  currency: "EUR", timeZone: "Europe/London", metaCampaignName: testFile ? "CC_test – Instagram spend" : "Example campaign",
};
const reportDate = Date.parse("2026-12-06T09:00:00Z");
const csv = testFile ? readFileSync(testFile) : Buffer.from(
  '"Campaign name",Platform,Day,"Amount spent (EUR)"\nExample campaign,instagram,2026-12-04,0.42\nExample campaign,instagram,2026-12-03,1.50\n',
);

describe.skipIf(!url)("Instagram email spend persistence", () => {
  let admin: Pool;
  let pool: Pool;
  let schemaCreated = false;

  beforeAll(async () => {
    admin = new Pool({ connectionString: url });
    await admin.query(`CREATE SCHEMA "${isolatedSchema}"`);
    schemaCreated = true;
    pool = new Pool({ connectionString: url, options: `-c search_path=${isolatedSchema}` });
    database.current = drizzle(pool, { schema });
    const dialect = new PgDialect();
    for (const table of tables) {
      const columns = Object.values(getTableColumns(table)).map(column => {
        const d = column.default;
        const value = d instanceof SQL ? dialect.sqlToQuery(d).sql : typeof d === "string" ? `'${d.replaceAll("'", "''")}'` : String(d);
        return `"${column.name}" ${column.getSQLType()}${column.notNull ? " NOT NULL" : ""}${d !== undefined ? ` DEFAULT ${value}` : ""}${column.primary ? " PRIMARY KEY" : ""}`;
      });
      await pool.query(`CREATE TABLE "${getTableName(table)}" (${columns.join(",")})`);
    }
    for (const id of ["a", "b", "c"]) {
      await database.current.insert(schema.campaigns).values({ id: `campaign-${id}`, ownerId: `owner-${id}`, name: id, currency: "EUR", reportingTimeZone: "Europe/London", ga4CampaignFilter: id });
      await database.current.insert(schema.ga4Connections).values({ id: `ga4-${id}`, campaignId: `campaign-${id}`, propertyId: String(100 + id.charCodeAt(0)), method: "access_token", isActive: true });
    }
    await database.current.insert(schema.spendSources).values({ id: "other-source", campaignId: "campaign-b", sourceType: "csv", platformContext: "ga4", currency: "EUR" });
    await database.current.insert(schema.spendRecords).values({ id: "other-record", campaignId: "campaign-b", spendSourceId: "other-source", date: "2026-12-03", spend: "9.99", currency: "EUR" });
  });

  afterAll(async () => {
    await pool?.end();
    if (schemaCreated) await admin.query(`DROP SCHEMA "${isolatedSchema}" CASCADE`);
    await admin?.end();
  });

  it("creates one scoped source, replaces only corrected dates, and keeps retries harmless", async () => {
    const days = readInstagramSpendEmailCsv(csv, binding, reportDate);
    const before = (await pool.query("SELECT * FROM campaigns ORDER BY id")).rows;
    const first = await storage.importInstagramSpendEmail(binding, days);
    expect(first).toMatchObject({ updatedDays: 2, totalSpend: 1.92 });
    expect((await pool.query("SELECT count(*)::int AS count FROM ga4_refresh_work")).rows[0].count).toBe(0);
    expect(await storage.getSpendTotalForRange(binding.campaignId, "2026-12-03", "2026-12-04", "ga4")).toMatchObject({ totalSpend: 1.92, currency: "EUR", sourceIds: [first.sourceId] });
    expect(await storage.importInstagramSpendEmail(binding, days)).toMatchObject({ sourceId: first.sourceId, updatedDays: 0, totalSpend: 1.92 });
    const originalDec3 = (await pool.query("SELECT id FROM spend_records WHERE spend_source_id = $1 AND date = '2026-12-03'", [first.sourceId])).rows;
    expect(originalDec3).toHaveLength(1);
    const correction = { date: "2026-12-04", cents: 0, reportedAt: reportDate + 60_000 };
    expect(await storage.importInstagramSpendEmail(binding, [correction])).toMatchObject({ sourceId: first.sourceId, updatedDays: 1, totalSpend: 1.50 });
    expect(await storage.importInstagramSpendEmail(binding, days)).toMatchObject({ sourceId: first.sourceId, updatedDays: 0, totalSpend: 1.50 });
    expect((await pool.query("SELECT id FROM spend_records WHERE spend_source_id = $1 AND date = '2026-12-03'", [first.sourceId])).rows).toEqual(originalDec3);
    expect(await storage.getSpendTotalForRange("campaign-b", "2026-12-03", "2026-12-04", "ga4")).toMatchObject({ totalSpend: 9.99 });
    expect((await pool.query("SELECT * FROM campaigns ORDER BY id")).rows).toEqual(before);
    await expect(storage.replaceCsvSpendSourceWithRecords(binding.campaignId, first.sourceId, { campaignId: binding.campaignId, sourceType: "csv" }, [])).rejects.toThrow("Update this spend source with an Instagram report");
    // Disconnect before testing deletion so this exercises removal without a financial recompute.
    await pool.query("UPDATE campaigns SET ga4_campaign_filter = NULL WHERE id = $1", [binding.campaignId]);
    expect(await storage.deleteSpendSourceWithRecords(binding.campaignId, first.sourceId, "ga4")).toBe(true);
    await expect(storage.importInstagramSpendEmail(binding, days)).rejects.toThrow("removed or changed");
    expect(await storage.getSpendTotalForRange(binding.campaignId, "2026-12-03", "2026-12-04", "ga4")).toMatchObject({ totalSpend: 0 });
  });

  it("rejects wrong owners and campaigns already using Instagram API spend", async () => {
    const days = readInstagramSpendEmailCsv(csv, binding, reportDate);
    await expect(storage.importInstagramSpendEmail({ ...binding, campaignId: "campaign-b" }, days)).rejects.toThrow("owner");
    await database.current.insert(schema.spendSources).values({ id: "api-source", campaignId: "campaign-b", sourceType: "ad_platforms", platformContext: "ga4", mappingConfig: '{"platform":"instagram"}' });
    await expect(storage.importInstagramSpendEmail({ ...binding, campaignId: "campaign-b", ownerId: "owner-b" }, days)).rejects.toThrow("already exists");
    expect((await pool.query("SELECT count(*)::int AS count FROM spend_records WHERE campaign_id = 'campaign-b'")).rows[0].count).toBe(1);
  });

  it("retries a delivery later when a campaign already has a publication in progress", async () => {
    const work = {
      campaignId: binding.campaignId, dueAt: new Date(), reportingDate: "2026-12-05",
      scopeHash: "existing-publication", scope: {}, status: "pending",
    };
    await database.current.insert(schema.ga4RefreshWork).values(work);
    const days = readInstagramSpendEmailCsv(csv, binding, reportDate);
    await expect(storage.importInstagramSpendEmail(binding, days)).rejects.toThrow("GA4_REFRESH_PUBLICATION_BUSY");
    const { rows } = await pool.query("SELECT status, scope_hash FROM ga4_refresh_work WHERE campaign_id = $1", [binding.campaignId]);
    expect(rows).toEqual([{ status: "pending", scope_hash: work.scopeHash }]);
  });

  it("uses a single Meta report source, preserves it from email imports and allows opt-in reattachment", async () => {
    const reportScope = { ...binding, campaignId: "campaign-c", ownerId: "owner-c" };
    const days = readInstagramSpendEmailCsv(csv, reportScope, reportDate);
    const saved = await storage.importInstagramSpendEmail(reportScope, days, "link");
    expect(saved).toMatchObject({ totalSpend: 1.92, updatedDays: 2 });
    expect(await storage.getSpendSource(reportScope.campaignId, saved.sourceId, "ga4")).toMatchObject({ displayName: "Instagram (Meta report)" });
    const laterDays = days.map(day => ({ ...day, reportedAt: day.reportedAt + 1_000 }));
    await expect(storage.importInstagramSpendEmail(reportScope, laterDays)).rejects.toThrow("removed or changed");
    expect(await storage.importInstagramSpendEmail(reportScope, laterDays, "link")).toMatchObject({ sourceId: saved.sourceId, totalSpend: 1.92 });
    expect((await pool.query("SELECT count(*)::int AS count FROM ga4_refresh_work WHERE campaign_id = $1", [reportScope.campaignId])).rows[0].count).toBe(0);

    await pool.query("UPDATE campaigns SET ga4_campaign_filter = NULL WHERE id = $1", [reportScope.campaignId]);
    expect(await storage.deleteSpendSourceWithRecords(reportScope.campaignId, saved.sourceId, "ga4")).toBe(true);
    expect(await storage.getSpendTotalForRange(reportScope.campaignId, "2026-12-03", "2026-12-04", "ga4")).toMatchObject({ totalSpend: 0 });
    expect(await storage.importInstagramSpendEmail(reportScope, days, "link")).toMatchObject({ sourceId: saved.sourceId, totalSpend: 1.92 });
  });
});
