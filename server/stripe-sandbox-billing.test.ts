import type { Express, Request, Response as ExpressResponse } from "express";
import { createHmac } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { STRIPE_TEST_APP_ORIGIN } from "@shared/stripe-sandbox";
import { registerStripeSandboxBilling, verifyStripeSandboxWebhook } from "./stripe-sandbox-billing";
import { getInternalAutoRefreshToken } from "./internal-request-auth";

const price = "price_testmonthly";
const customer = "cus_testaccount";
const routes = new Map<string, Function>();
const fetchStripe = vi.fn();
const customerForUser = vi.fn(async (_userId: string): Promise<string | undefined> => undefined);
const billingStorage = {
  getStripeSandboxCustomer: customerForUser,
  async withStripeSandboxCustomer<T>(userId: string, createCustomer: () => Promise<string>, action: (id: string) => Promise<T>) {
    return action(await customerForUser(userId) ?? await createCustomer());
  },
};

function install() {
  const app = {
    get(path: string, handler: Function) { routes.set(`GET ${path}`, handler); },
    post(path: string, ...handlers: Function[]) { routes.set(`POST ${path}`, handlers.at(-1)!); },
    use(path: string, handler: Function) { routes.set(`USE ${path}`, handler); },
  } as unknown as Express;
  registerStripeSandboxBilling(app, billingStorage, req => req.get("X-Test-User") || "");
}

async function invoke(path: string, { user = "user_test", origin = STRIPE_TEST_APP_ORIGIN, body, signature, internal = false }:
  { user?: string; origin?: string; body?: Buffer; signature?: string; internal?: boolean } = {}) {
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

const invoicePlan = { id: price, active: true, livemode: false, currency: "eur", unit_amount: 1000, recurring: { interval: "month", interval_count: 1 } };
const subscription = (status: string, foundPrice = price) => ({
  customer, status, livemode: false, items: { data: [{ price: { id: foundPrice } }] },
});
function reply(value: unknown) { return Response.json(value); }

beforeEach(() => {
  routes.clear();
  fetchStripe.mockReset();
  customerForUser.mockReset().mockResolvedValue(undefined);
  vi.stubGlobal("fetch", fetchStripe);
  vi.stubEnv("RENDER_EXTERNAL_URL", STRIPE_TEST_APP_ORIGIN);
  vi.stubEnv("STRIPE_TEST_PAYWALL_ENABLED", "true");
  vi.stubEnv("STRIPE_TEST_SECRET_KEY", "sk_test_example");
  vi.stubEnv("STRIPE_TEST_PRICE_ID", price);
  vi.stubEnv("STRIPE_TEST_WEBHOOK_SECRET", "whsec_example");
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("Stripe sandbox paywall", () => {
  it("leaves other services outside the paywall even if the feature flag is set", async () => {
    vi.stubEnv("RENDER_EXTERNAL_URL", "https://app.mimosaas.app");
    install();
    expect((await invoke("GET /api/billing/status")).body).toEqual({ enabled: false });
    expect(routes.has("USE /api")).toBe(false);
    expect(routes.has("POST /api/billing/checkout")).toBe(false);
    expect(fetchStripe).not.toHaveBeenCalled();
  });

  it("requires a subscription for a signed-in user and preserves existing signed-out callbacks", async () => {
    install();
    expect(await invoke("USE /api")).toMatchObject({ status: 402, continued: false });
    expect(await invoke("USE /api", { user: "" })).toMatchObject({ continued: true });
    expect(await invoke("USE /api", { internal: true })).toMatchObject({ continued: true });
    expect(fetchStripe).not.toHaveBeenCalled();
  });

  it("only grants access for the current owner's active subscription to the configured price", async () => {
    customerForUser.mockImplementation(async id => id === "user_test" ? customer : undefined);
    fetchStripe.mockResolvedValueOnce(reply({ data: [subscription("active")] }));
    install();
    expect(await invoke("USE /api")).toMatchObject({ continued: true });
    expect(await invoke("USE /api", { user: "user_other" })).toMatchObject({ status: 402, continued: false });
    expect(fetchStripe.mock.calls[0][0]).toContain("customer=cus_testaccount&price=price_testmonthly");
  });

  it.each([["trialing", price], ["canceled", price], ["past_due", price], ["active", "price_different"]])(
    "denies %s Stripe subscriptions for the %s price",
    async (status, foundPrice) => {
      customerForUser.mockResolvedValue(customer);
      fetchStripe.mockResolvedValueOnce(reply({ data: [subscription(status, foundPrice)] }));
      install();
      expect(await invoke("USE /api")).toMatchObject({ status: 402, continued: false });
    },
  );

  it("exposes the EUR test plan and will not use a live Stripe API key", async () => {
    fetchStripe.mockResolvedValueOnce(reply(invoicePlan));
    install();
    expect((await invoke("GET /api/billing/status")).body).toEqual({
      enabled: true, hasAccess: false, needsBilling: false, amount: 1000, currency: "eur",
    });

    vi.stubEnv("STRIPE_TEST_SECRET_KEY", "sk_live_example");
    expect(await invoke("GET /api/billing/status")).toMatchObject({ status: 503 });
    expect(fetchStripe).toHaveBeenCalledTimes(1);
  });

  it("opens sandbox Checkout for the fixed price and reuses an open checkout", async () => {
    const session = {
      id: "cs_test_checkout", mode: "subscription", livemode: false, customer, status: "open",
      metadata: { price_id: price }, url: "https://checkout.stripe.com/c/pay/cs_test_checkout",
    };
    fetchStripe.mockResolvedValueOnce(reply({ id: customer, livemode: false }))
      .mockResolvedValueOnce(reply({ data: [] }))
      .mockResolvedValueOnce(reply({ data: [] }))
      .mockResolvedValueOnce(reply(invoicePlan))
      .mockResolvedValueOnce(reply(session));
    install();
    expect(await invoke("POST /api/billing/checkout", { origin: "https://example.com" })).toMatchObject({ status: 403 });
    expect(await invoke("POST /api/billing/checkout")).toMatchObject({ body: { url: session.url } });
    const checkout = fetchStripe.mock.calls.at(-1)?.[1]?.body as URLSearchParams;
    expect(checkout.get("line_items[0][price]")).toBe(price);
    expect(checkout.get("success_url")).toBe(`${STRIPE_TEST_APP_ORIGIN}/?billing=success`);

    customerForUser.mockResolvedValueOnce(customer);
    fetchStripe.mockResolvedValueOnce(reply({ data: [session] }));
    expect(await invoke("POST /api/billing/checkout")).toMatchObject({ body: { url: session.url } });
    expect(fetchStripe).toHaveBeenCalledTimes(6);
  });

  it("rechecks subscription access after a signed sandbox webhook", async () => {
    customerForUser.mockResolvedValue(customer);
    fetchStripe.mockResolvedValueOnce(reply({ data: [subscription("active")] }))
      .mockResolvedValueOnce(reply({ data: [subscription("canceled")] }));
    install();
    expect(await invoke("USE /api")).toMatchObject({ continued: true });
    const body = Buffer.from(JSON.stringify({ livemode: false, data: { object: { customer } } }));
    const timestamp = Math.floor(Date.now() / 1000);
    const digest = createHmac("sha256", "whsec_example").update(`${timestamp}.`).update(body).digest("hex");
    const signature = `t=${timestamp},v1=${digest}`;
    expect(verifyStripeSandboxWebhook(body, signature, "whsec_example", timestamp + 301)).toBe(false);
    expect(await invoke("POST /api/billing/stripe/webhook", { body, signature: signature + "a" })).toMatchObject({ status: 400 });
    expect(await invoke("POST /api/billing/stripe/webhook", { body, signature })).toMatchObject({ status: 204 });
    expect(await invoke("USE /api")).toMatchObject({ status: 402, continued: false });
  });
});
