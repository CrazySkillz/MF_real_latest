import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { raw, type Express, type Request } from "express";
import { z } from "zod";
import { STRIPE_TEST_APP_ORIGIN, isStripeSandboxPaywallEnabled } from "@shared/stripe-sandbox";
import type { IStorage } from "./storage";
import { isInternalAutoRefreshRequest } from "./internal-request-auth";

const webhookPath = "/api/billing/stripe/webhook";
const stripeVersion = "2026-11-18.endive";
const customerId = z.string().regex(/^cus_[a-zA-Z0-9]+$/);
const priceId = z.string().regex(/^price_[a-zA-Z0-9]+$/);
const sandboxObject = z.object({ livemode: z.literal(false) });
const expiredStatuses = new Set(["canceled", "incomplete_expired"]);
const subscriptionList = z.object({ data: z.array(sandboxObject.extend({
  customer: customerId,
  status: z.string(),
  items: z.object({ data: z.array(z.object({ price: z.object({ id: priceId }) })) }),
})) });
const checkoutSession = sandboxObject.extend({
  id: z.string().startsWith("cs_test_"),
  mode: z.literal("subscription"),
  customer: customerId,
  status: z.literal("open"),
  metadata: z.object({ price_id: priceId }),
  url: z.string(),
});
const priceDetails = sandboxObject.extend({
  id: priceId,
  active: z.literal(true),
  currency: z.literal("eur"),
  unit_amount: z.number().int().positive(),
  recurring: z.object({ interval: z.literal("month"), interval_count: z.literal(1) }),
});

export { webhookPath as STRIPE_SANDBOX_WEBHOOK_PATH };

function stripeConfiguration() {
  const key = process.env.STRIPE_TEST_SECRET_KEY || "";
  const price = process.env.STRIPE_TEST_PRICE_ID || "";
  if (!/^(?:sk|rk)_test_[a-zA-Z0-9]+$/.test(key) || !priceId.safeParse(price).success) {
    throw new Error("Missing Stripe sandbox configuration");
  }
  return { key, price };
}

export function verifyStripeSandboxWebhook(body: Buffer, header: string, secret: string, now: number): boolean {
  if (!secret.startsWith("whsec_")) return false;
  const parts = header.split(",");
  const timestamps = parts.filter(part => /^t=\d+$/.test(part));
  if (timestamps.length !== 1) return false;
  const timestamp = timestamps[0].slice(2);
  if (Math.abs(now - Number(timestamp)) > 300) return false;
  const digest = createHmac("sha256", secret).update(timestamp).update(".").update(body).digest();
  return parts.some(part => /^v1=[a-f0-9]{64}$/i.test(part)
    && timingSafeEqual(digest, Buffer.from(part.slice(3), "hex")));
}

async function stripeRequest<T>(schema: z.ZodType<T>, path: string, body?: URLSearchParams, idempotencyKey?: string): Promise<T> {
  const { key } = stripeConfiguration();
  const response = await fetch(`https://api.stripe.com/v1${path}`, {
    method: body ? "POST" : "GET",
    headers: {
      Authorization: `Bearer ${key}`,
      "Stripe-Version": stripeVersion,
      ...(idempotencyKey ? { "Idempotency-Key": idempotencyKey } : {}),
    },
    body,
    redirect: "error",
    signal: AbortSignal.timeout(6000),
  });
  if (!response.ok) throw new Error(`Stripe sandbox request failed (${response.status})`);
  return schema.parse(await response.json());
}

function stripeHostedUrl(value: string, hostname: string): string {
  const url = new URL(value);
  if (url.protocol !== "https:" || url.host !== hostname || url.username || url.password) {
    throw new Error("Unexpected Stripe hosted URL");
  }
  return url.href;
}

async function subscriptionState(id: string) {
  const { price } = stripeConfiguration();
  const query = new URLSearchParams({ customer: id, price, status: "all", limit: "100" });
  const result = await stripeRequest(subscriptionList, `/subscriptions?${query}`);
  const relevant = result.data.filter(subscription => subscription.customer === id
    && subscription.items.data.some(item => item.price.id === price));
  return {
    active: relevant.some(subscription => subscription.status === "active"),
    needsBilling: relevant.some(subscription => !expiredStatuses.has(subscription.status)),
  };
}

async function readPlan() {
  const { price } = stripeConfiguration();
  const plan = await stripeRequest(priceDetails, `/prices/${price}`);
  if (plan.id !== price) throw new Error("Unexpected Stripe sandbox price");
  return { amount: plan.unit_amount, currency: plan.currency };
}

async function getCheckoutUrl(id: string): Promise<string | null> {
  const { price } = stripeConfiguration();
  const query = new URLSearchParams({ customer: id, status: "open", limit: "100" });
  const sessions = await stripeRequest(z.object({ data: z.array(z.unknown()) }), `/checkout/sessions?${query}`);
  const existing = sessions.data.map(session => checkoutSession.safeParse(session))
    .find(session => session.success && session.data.customer === id && session.data.metadata.price_id === price);
  if (existing?.success) return stripeHostedUrl(existing.data.url, "checkout.stripe.com");

  const state = await subscriptionState(id);
  if (state.needsBilling) return null;
  await readPlan();
  const session = await stripeRequest(checkoutSession, "/checkout/sessions", new URLSearchParams({
    mode: "subscription",
    customer: id,
    "payment_method_types[0]": "card",
    "line_items[0][price]": price,
    "line_items[0][quantity]": "1",
    "metadata[price_id]": price,
    success_url: `${STRIPE_TEST_APP_ORIGIN}/?billing=success`,
    cancel_url: `${STRIPE_TEST_APP_ORIGIN}/?billing=cancelled`,
  }));
  if (session.customer !== id || session.metadata.price_id !== price) throw new Error("Unexpected Stripe Checkout session");
  return stripeHostedUrl(session.url, "checkout.stripe.com");
}

export function registerStripeSandboxBilling(
  app: Express, storage: Pick<IStorage, "getStripeSandboxCustomer" | "withStripeSandboxCustomer">,
  getUserId: (req: Request) => string,
): void {
  const enabled = isStripeSandboxPaywallEnabled();
  const cache = new Map<string, { expiresAt: number; result: ReturnType<typeof subscriptionState> }>();

  function cachedSubscriptionState(id: string) {
    const cached = cache.get(id);
    if (cached && cached.expiresAt > Date.now()) return cached.result;
    if (cache.size >= 256) cache.clear();
    const result = subscriptionState(id).catch(error => {
      if (cache.get(id)?.result === result) cache.delete(id);
      throw error;
    });
    cache.set(id, { result, expiresAt: Date.now() + 10_000 });
    return result;
  }

  app.get("/api/billing/status", async (req, res) => {
    res.set("Cache-Control", "no-store");
    if (!enabled) return res.json({ enabled: false });
    const userId = getUserId(req);
    if (!userId) return res.status(401).json({ error: "Sign in to continue." });
    try {
      const id = await storage.getStripeSandboxCustomer(userId);
      const state = id ? await cachedSubscriptionState(id) : null;
      if (state?.active) return res.json({ enabled, hasAccess: true });
      const plan = await readPlan();
      res.json({ enabled, hasAccess: false, needsBilling: state?.needsBilling === true, ...plan });
    } catch {
      res.status(503).json({ error: "Billing is temporarily unavailable. Please try again." });
    }
  });

  if (!enabled) return;

  app.post(webhookPath, raw({ type: "application/json", limit: "512kb" }), (req, res) => {
    const secret = process.env.STRIPE_TEST_WEBHOOK_SECRET || "";
    const header = req.get("Stripe-Signature") || "";
    if (!Buffer.isBuffer(req.body) || !verifyStripeSandboxWebhook(req.body, header, secret, Math.floor(Date.now() / 1000))) {
      return res.status(400).end();
    }
    try {
      const event = JSON.parse(req.body.toString("utf8"));
      if (event.livemode !== false) return res.status(400).end();
      const customer = customerId.safeParse(event.data?.object?.customer);
      if (customer.success) cache.delete(customer.data);
      res.status(204).end();
    } catch {
      res.status(400).end();
    }
  });

  app.post("/api/billing/checkout", async (req, res) => {
    res.set("Cache-Control", "no-store");
    const userId = getUserId(req);
    if (!userId) return res.status(401).json({ error: "Sign in to continue." });
    if (req.get("Origin") !== STRIPE_TEST_APP_ORIGIN) return res.status(403).end();
    try {
      const url = await storage.withStripeSandboxCustomer(userId, async () => {
        const ownerHash = createHash("sha256").update(userId).digest("hex");
        const customer = await stripeRequest(sandboxObject.extend({ id: customerId }), "/customers",
          new URLSearchParams(), `mimosaas-test-customer-${ownerHash}`);
        return customer.id;
      }, getCheckoutUrl);
      if (!url) return res.status(409).json({ error: "You already have a subscription. Check your access or open Manage billing." });
      res.json({ url });
    } catch {
      res.status(503).json({ error: "Checkout is temporarily unavailable. Please try again." });
    }
  });

  app.post("/api/billing/portal", async (req, res) => {
    res.set("Cache-Control", "no-store");
    const userId = getUserId(req);
    if (!userId) return res.status(401).json({ error: "Sign in to continue." });
    if (req.get("Origin") !== STRIPE_TEST_APP_ORIGIN) return res.status(403).end();
    try {
      const id = await storage.getStripeSandboxCustomer(userId);
      if (!id) return res.status(404).json({ error: "This account does not have billing details yet." });
      const portal = await stripeRequest(z.object({ url: z.string() }), "/billing_portal/sessions",
        new URLSearchParams({ customer: id, return_url: STRIPE_TEST_APP_ORIGIN }));
      res.json({ url: stripeHostedUrl(portal.url, "billing.stripe.com") });
    } catch {
      res.status(503).json({ error: "Manage billing is temporarily unavailable. Please try again." });
    }
  });

  app.use("/api", async (req, res, next) => {
    if (isInternalAutoRefreshRequest(req)) return next();
    const userId = getUserId(req);
    // Signed-out callbacks retain their existing provider/state authentication.
    if (!userId) return next();
    try {
      const id = await storage.getStripeSandboxCustomer(userId);
      if (id && (await cachedSubscriptionState(id)).active) return next();
      res.set("Cache-Control", "no-store").status(402).json({ error: "An active subscription is required." });
    } catch {
      res.set("Cache-Control", "no-store").status(503).json({ error: "Billing is temporarily unavailable. Please try again." });
    }
  });
}
