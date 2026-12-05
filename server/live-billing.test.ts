import express, { type Express, type Request, type Response as ExpressResponse } from "express";
import type { AddressInfo } from "node:net";
import { createHash, createHmac } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BILLING_APP_ORIGIN } from "@shared/billing-plans";
import { listLegacyBillingAccounts, registerLiveBilling } from "./live-billing";
import { getInternalAutoRefreshToken } from "./internal-request-auth";

const cutoff = Date.parse("2026-10-12T10:00:00.000Z");
const getCreatedAt = vi.fn(async (_id: string) => cutoff);
const listAccounts = vi.fn(async (_offset: number, _limit: number) => ({
  totalCount: 1, data: [{ id: "user_existing", createdAt: cutoff - 1 }],
}));
const stripeFetch = vi.fn();
const customer = "cus_livecustomer";
const bronze = "price_bronzemonthly", silver = "price_silvermonthly", gold = "price_goldmonthly";
const lookupCustomer = vi.fn(async (_userId: string): Promise<string | undefined> => undefined);
const routes = new Map<string, Function>();

async function install(paidSignup?: Parameters<typeof registerLiveBilling>[5]) {
  const app = {
    get(path: string, handler: Function) { routes.set(`GET ${path}`, handler); },
    post(path: string, ...handlers: Function[]) { routes.set(`POST ${path}`, handlers.at(-1)!); },
    use(path: string, handler: Function) { routes.set(`USE ${path}`, handler); },
  } as unknown as Express;
  await registerLiveBilling(app, {
    getBillingCustomer: lookupCustomer,
    async withBillingCustomer<T>(userId: string, createCustomer: () => Promise<string>, action: (id: string) => Promise<T>) {
      return action(await lookupCustomer(userId) ?? await createCustomer());
    },
  }, req => req.get("X-Test-User") || "", getCreatedAt, listAccounts, paidSignup);
}

async function invoke(path: string, { user = "user_new", origin = BILLING_APP_ORIGIN, body, internal = false, signature }:
  { user?: string; origin?: string; body?: unknown; internal?: boolean; signature?: string } = {}) {
  const result: { status: number; body?: unknown } = { status: 200 };
  const req = {
    body,
    socket: { remoteAddress: "127.0.0.1" },
    headers: internal ? { "x-internal-auto-refresh-token": getInternalAutoRefreshToken() } : {},
    get(name: string) { return ({ "X-Test-User": user, Origin: origin, "Stripe-Signature": signature })[name]; },
  } as Request;
  const res = {
    status(code: number) { result.status = code; return this; },
    json(value: unknown) { result.body = value; return this; },
    set() { return this; },
    end() { return this; },
  } as unknown as ExpressResponse;
  const next = vi.fn();
  await routes.get(path)!(req, res, next);
  return { ...result, continued: next.mock.calls.length > 0 };
}

function mockPrice(id: string) {
  return Response.json({ id, active: true, livemode: true, currency: "eur", unit_amount: 1000, recurring: { interval: "month", interval_count: 1 } });
}
function activeConfiguration() {
  vi.stubEnv("MIMOSAAS_BILLING_MODE", "active");
  vi.stubEnv("STRIPE_LIVE_SECRET_KEY", "sk_live_testfixture");
  vi.stubEnv("STRIPE_BRONZE_PRICE_ID", bronze);
  vi.stubEnv("STRIPE_SILVER_PRICE_ID", silver);
  vi.stubEnv("STRIPE_GOLD_PRICE_ID", gold);
  vi.stubEnv("STRIPE_LIVE_WEBHOOK_SECRET", "whsec_example");
  stripeFetch.mockResolvedValueOnce(mockPrice(bronze)).mockResolvedValueOnce(mockPrice(silver)).mockResolvedValueOnce(mockPrice(gold));
}

beforeEach(() => {
  routes.clear();
  stripeFetch.mockReset();
  lookupCustomer.mockReset().mockResolvedValue(undefined);
  getCreatedAt.mockReset().mockResolvedValue(cutoff);
  listAccounts.mockClear();
  vi.stubGlobal("fetch", stripeFetch);
  vi.stubEnv("RENDER_SERVICE_ID", "srv-d7b9gl94tr6s73bed78g");
  vi.stubEnv("APP_BASE_URL", BILLING_APP_ORIGIN);
  vi.stubEnv("MIMOSAAS_BILLING_MODE", "preview");
  vi.stubEnv("MIMOSAAS_FREE_ACCOUNT_CUTOFF", new Date(cutoff).toISOString());
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("Live billing launch", () => {
  it("keeps Test free of billing even if preview is set there", async () => {
    vi.stubEnv("RENDER_SERVICE_ID", "srv-dbm4vmdg1s2s73c50rng");
    await install();
    expect((await invoke("GET /api/billing/status")).body).toEqual({ enabled: false });
    expect(routes.has("USE /api")).toBe(false);
    expect(listAccounts).not.toHaveBeenCalled();
  });

  it("preserves free access for existing Clerk users independently of their campaign ownership", async () => {
    await install();
    expect(await invoke("USE /api", { user: "user_existing" })).toMatchObject({ continued: true });
    expect((await invoke("GET /api/billing/status", { user: "user_existing" })).body).toEqual({ enabled: true, access: "legacy" });
    expect(getCreatedAt).not.toHaveBeenCalled();
    expect(lookupCustomer).not.toHaveBeenCalled();
  });

  it("includes an existing account verified individually and excludes an account created at the cutoff", async () => {
    getCreatedAt.mockImplementation(async id => id === "user_existing_other" ? cutoff - 1 : cutoff);
    await install();
    expect(await invoke("USE /api", { user: "user_existing_other" })).toMatchObject({ continued: true });
    expect(await invoke("USE /api", { user: "user_new" })).toMatchObject({ status: 402 });
  });

  it("shows three placeholder plans to a new account during preview and keeps internal scheduler routes available", async () => {
    await install();
    expect((await invoke("GET /api/billing/status")).body).toEqual({
      enabled: true, access: "choose_plan", checkoutReady: false, manageBilling: false,
      plans: [{ id: "bronze", label: "Bronze" }, { id: "silver", label: "Silver" }, { id: "gold", label: "Gold" }],
    });
    expect(await invoke("USE /api")).toMatchObject({ continued: false, status: 402 });
    expect(await invoke("USE /api", { internal: true })).toMatchObject({ continued: true });
    expect(await invoke("GET /api/billing/status", { user: "" })).toMatchObject({ status: 401 });
    expect(await invoke("GET /api/billing/plans", { user: "" })).toMatchObject({
      status: 200, body: { checkoutReady: false, plans: [{ label: "Bronze" }, { label: "Silver" }, { label: "Gold" }] },
    });
    expect(routes.has("POST /api/billing/checkout")).toBe(false);
    expect(routes.has("POST /api/billing/enroll")).toBe(false);
    expect(stripeFetch).not.toHaveBeenCalled();
  });

  it("reads every existing Clerk account page before accepting the cutoff", async () => {
    const list = vi.fn().mockResolvedValueOnce({ data: [{ id: "one", createdAt: cutoff - 10 }], totalCount: 3 })
      .mockResolvedValueOnce({ data: [{ id: "two", createdAt: cutoff - 9 }, { id: "new", createdAt: cutoff }], totalCount: 3 });
    expect([...await listLegacyBillingAccounts(cutoff, list)]).toEqual(["one", "two"]);
    expect(list).toHaveBeenNthCalledWith(2, 1, 100);
  });

  it("requires a real Stripe key when activated and uses the selected server-side plan", async () => {
    activeConfiguration();
    vi.stubEnv("STRIPE_LIVE_SECRET_KEY", "sk_test_example");
    await expect(install()).rejects.toThrow("requires a live Stripe key");
    vi.stubEnv("STRIPE_LIVE_SECRET_KEY", "sk_live_testfixture");
    await install();
    expect(await invoke("POST /api/billing/checkout", { origin: "https://example.com", body: { plan: "silver" } })).toMatchObject({ status: 403 });
    expect(await invoke("POST /api/billing/checkout", { body: { plan: "price_injected" } })).toMatchObject({ status: 400 });
    expect(await invoke("POST /api/billing/checkout", { user: "user_existing", body: { plan: "silver" } })).toMatchObject({ status: 409 });

    lookupCustomer.mockResolvedValue(customer);
    stripeFetch.mockResolvedValueOnce(mockPrice(silver))
      .mockResolvedValueOnce(Response.json({ data: [], has_more: false }))
      .mockResolvedValueOnce(Response.json({ data: [], has_more: false }))
      .mockResolvedValueOnce(Response.json({
        id: "cs_live_example", mode: "subscription", livemode: true, status: "open", customer,
        metadata: { mimosaas_plan: "silver", price_id: silver }, url: "https://checkout.stripe.com/c/pay/cs_live_example",
      }));
    expect(await invoke("POST /api/billing/checkout", { body: { plan: "silver", price: bronze } })).toMatchObject({ status: 200 });
    const details = stripeFetch.mock.calls.at(-1)?.[1]?.body as URLSearchParams;
    expect(details.get("line_items[0][price]")).toBe(silver);
    expect(details.get("subscription_data[metadata][mimosaas_plan]")).toBe("silver");
  });

  it("releases the app to a new user only after a Stripe subscription is active", async () => {
    activeConfiguration();
    await install();
    lookupCustomer.mockResolvedValue(customer);
    stripeFetch.mockResolvedValueOnce(Response.json({
      has_more: false,
      data: [{ id: "sub_active", livemode: true, customer, status: "active", metadata: { mimosaas_plan: "gold" } }],
    }));
    expect(await invoke("USE /api")).toMatchObject({ continued: true });
    expect((await invoke("GET /api/billing/status")).body).toEqual({ enabled: true, access: "subscription" });
  });
});

it("offers payment before account creation and only invites after a genuine paid checkout", async () => {
  activeConfiguration();
  const email = "customer@example.test";
  const checkoutKey = "db1bc4c8-16a4-4f94-9f7e-d3856d236347";
  const hash = createHash("sha256").update(checkoutKey).digest("hex");
  const checkoutSession = {
    id: "cs_live_payfirst",
    mode: "subscription",
    livemode: true,
    status: "open",
    customer,
    metadata: { mimosaas_plan: "silver", price_id: silver, signup_key: hash },
    url: "https://checkout.stripe.com/c/pay/cs_live_payfirst",
  };
  const invitePaidCustomer = vi.fn(async () => "inv_paid");
  let pending: import("@shared/schema").BillingEnrollment | undefined;
  await install({
    isRestricted: async () => true,
    emailHasAccount: async () => false,
    async withBillingEnrollment(_email, work) {
      return work(pending, async value => { pending = { email, ...value }; });
    },
    invitePaidCustomer,
    getVerifiedEnrollment: async () => ({ email, customerId: customer }),
    async claimBillingEnrollment(_userId, address, id) {
      return pending?.email === address && pending.customerId === id && pending.invitationId ? id : undefined;
    },
  });
  expect((await invoke("GET /api/billing/plans", { user: "" })).body).toMatchObject({ checkoutReady: true });
  const body = { plan: "silver", email: "Customer@example.test", checkoutKey };
  expect(await invoke("POST /api/billing/enroll", { body, user: "", origin: "https://example.test" })).toMatchObject({ status: 403 });
  stripeFetch
    .mockResolvedValueOnce(Response.json({ livemode: true, id: customer }))
    .mockResolvedValueOnce(mockPrice(silver))
    .mockResolvedValueOnce(Response.json({ data: [], has_more: false }))
    .mockResolvedValueOnce(Response.json({ data: [], has_more: false }))
    .mockResolvedValueOnce(Response.json(checkoutSession));
  expect(await invoke("POST /api/billing/enroll", { body, user: "" })).toMatchObject({ status: 200, body: { url: checkoutSession.url } });
  expect(invitePaidCustomer).not.toHaveBeenCalled();
  expect(await invoke("USE /api")).toMatchObject({ status: 402 });

  stripeFetch.mockResolvedValueOnce(mockPrice(silver))
    .mockResolvedValueOnce(Response.json({ data: [checkoutSession], has_more: false }));
  expect(await invoke("POST /api/billing/enroll", { user: "", body: {
    ...body, checkoutKey: "0af1a487-9372-4155-918a-4fda10967836",
  } })).toMatchObject({ status: 409 });

  const paidEvent = Buffer.from(JSON.stringify({
    type: "checkout.session.completed", livemode: true, data: { object: checkoutSession },
  }));
  const timestamp = Math.floor(Date.now() / 1000);
  const digest = createHmac("sha256", "whsec_example").update(`${timestamp}.`).update(paidEvent).digest("hex");
  const signature = `t=${timestamp},v1=${digest}`;
  const sendWebhook = () => invoke("POST /api/billing/stripe/webhook", { body: paidEvent, signature, user: "" });
  expect(await invoke("POST /api/billing/stripe/webhook", { body: paidEvent, user: "" })).toMatchObject({ status: 400 });
  const completeSession = {
    ...checkoutSession,
    status: "complete",
    amount_total: 1000,
    currency: "eur",
    customer_details: { email },
    line_items: { has_more: false, data: [{ quantity: 1, price: { id: silver } }] },
  };
  stripeFetch.mockResolvedValueOnce(Response.json({ ...completeSession, payment_status: "unpaid" }));
  expect(await sendWebhook()).toMatchObject({ status: 204 });
  expect(invitePaidCustomer).not.toHaveBeenCalled();

  stripeFetch.mockResolvedValueOnce(Response.json({ ...completeSession, payment_status: "paid" }))
    .mockResolvedValueOnce(Response.json({ ...completeSession, payment_status: "paid" }));
  expect(await sendWebhook()).toMatchObject({ status: 204 });
  expect(await sendWebhook()).toMatchObject({ status: 204 });
  expect(invitePaidCustomer).toHaveBeenCalledTimes(1);
  expect(invitePaidCustomer).toHaveBeenCalledWith(email, customer);

  stripeFetch.mockResolvedValueOnce(Response.json({
    has_more: false, data: [{ id: "sub_paid", livemode: true, customer, status: "active", metadata: { mimosaas_plan: "silver" } }],
  }));
  expect(await invoke("USE /api")).toMatchObject({ continued: true });
});

it("serves the preview over HTTP while keeping existing campaign access and gating new accounts", async () => {
  vi.unstubAllGlobals();
  const app = express();
  await registerLiveBilling(app, {
    getBillingCustomer: lookupCustomer,
    withBillingCustomer: async () => { throw new Error("Checkout can’t run in the preview"); },
  }, req => req.get("X-Test-User") || "", getCreatedAt, listAccounts);
  app.get("/api/campaigns", (req, res) => {
    if (!req.get("X-Test-User")) return res.sendStatus(401);
    res.json({ campaigns: [] });
  });
  const server = app.listen(0, "127.0.0.1");
  try {
    await new Promise<void>((resolve, reject) => {
      server.once("listening", resolve);
      server.once("error", reject);
    });
    const address = server.address() as AddressInfo;
    const origin = `http://127.0.0.1:${address.port}`;
    const call = (path: string, user?: string) => fetch(origin + path, { headers: user ? { "X-Test-User": user } : {} });
    expect((await call("/api/campaigns", "user_existing")).status).toBe(200);
    expect((await call("/api/campaigns", "user_new")).status).toBe(402);
    expect((await call("/api/campaigns")).status).toBe(401);
    const preview = await (await call("/api/billing/status", "user_new")).json();
    expect(preview).toMatchObject({ checkoutReady: false, plans: [{ label: "Bronze" }, { label: "Silver" }, { label: "Gold" }] });
  } finally {
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  }
});
