import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { BILLING_APP_ORIGIN, BILLING_PLANS, type BillingPlanId } from "@shared/billing-plans";

const stripeVersion = "2026-11-18.endive";
const stripePriceId = z.string().regex(/^price_[a-zA-Z0-9]+$/);
const stripeCustomerId = z.string().regex(/^cus_[a-zA-Z0-9]+$/);
const liveObject = z.object({ livemode: z.literal(true) });
export const billingPlanId = z.enum(["bronze", "silver", "gold"]);
const priceDetails = liveObject.extend({
  id: stripePriceId,
  active: z.literal(true),
  currency: z.literal("eur"),
  unit_amount: z.number().int().positive(),
  recurring: z.object({ interval: z.literal("month"), interval_count: z.literal(1) }),
});
const subscription = liveObject.extend({
  customer: stripeCustomerId,
  status: z.string(),
  metadata: z.object({ mimosaas_plan: billingPlanId.optional() }).optional(),
});
const checkoutSession = liveObject.extend({
  id: z.string().regex(/^cs_live_[a-zA-Z0-9]+$/),
  mode: z.literal("subscription"),
  customer: stripeCustomerId,
  status: z.literal("open"),
  metadata: z.object({ mimosaas_plan: billingPlanId, price_id: stripePriceId }),
  url: z.string(),
});
const terminalSubscriptions = new Set(["canceled", "incomplete_expired"]);

export function verifyStripeBillingEvent(body: Buffer, header: string, secret: string, now: number): boolean {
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

export class StripeLiveBilling {
  private readonly key = process.env.STRIPE_LIVE_SECRET_KEY || "";
  private readonly prices = {
    bronze: process.env.STRIPE_BRONZE_PRICE_ID || "",
    silver: process.env.STRIPE_SILVER_PRICE_ID || "",
    gold: process.env.STRIPE_GOLD_PRICE_ID || "",
  };

  constructor() {
    if (!/^(?:sk|rk)_live_[a-zA-Z0-9]+$/.test(this.key)
      || !Object.values(this.prices).every(id => stripePriceId.safeParse(id).success)
      || new Set(Object.values(this.prices)).size !== BILLING_PLANS.length) {
      throw new Error("Live billing requires a live Stripe key and three distinct price IDs");
    }
  }

  private async request<T>(schema: z.ZodType<T>, path: string, body?: URLSearchParams, idempotencyKey?: string): Promise<T> {
    const response = await fetch(`https://api.stripe.com/v1${path}`, {
      method: body ? "POST" : "GET",
      headers: {
        Authorization: `Bearer ${this.key}`,
        "Stripe-Version": stripeVersion,
        ...(idempotencyKey ? { "Idempotency-Key": idempotencyKey } : {}),
      },
      body,
      signal: AbortSignal.timeout(6000),
      redirect: "error",
    });
    if (!response.ok) throw new Error(`Stripe billing request failed (${response.status})`);
    return schema.parse(await response.json());
  }

  private hostedUrl(value: string, hostname: string) {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.host !== hostname || url.username || url.password) {
      throw new Error("Unexpected Stripe hosted URL");
    }
    return url.href;
  }

  async plans() {
    return Promise.all(BILLING_PLANS.map(async plan => {
      const price = await this.request(priceDetails, `/prices/${this.prices[plan.id]}`);
      if (price.id !== this.prices[plan.id]) throw new Error("Stripe returned an unexpected price");
      return { ...plan, amount: price.unit_amount };
    }));
  }

  async createCustomer(userId: string) {
    const ownerHash = createHash("sha256").update(userId).digest("hex");
    const customer = await this.request(liveObject.extend({ id: stripeCustomerId }), "/customers",
      new URLSearchParams(), `mimosaas-live-customer-${ownerHash}`);
    return customer.id;
  }

  async subscriptionState(customerId: string) {
    let cursor: string | undefined;
    let manageBilling = false;
    do {
      const params = new URLSearchParams({ customer: customerId, status: "all", limit: "100" });
      if (cursor) params.set("starting_after", cursor);
      const page = await this.request(z.object({
        data: z.array(subscription.extend({ id: z.string().regex(/^sub_[a-zA-Z0-9]+$/) })),
        has_more: z.boolean(),
      }), `/subscriptions?${params}`);
      const matching = page.data.filter(item => item.customer === customerId && item.metadata?.mimosaas_plan);
      if (matching.some(item => item.status === "active")) return { subscribed: true, manageBilling: true };
      manageBilling ||= matching.some(item => !terminalSubscriptions.has(item.status));
      const next = page.has_more ? page.data.at(-1)?.id : undefined;
      if (page.has_more && (!next || next === cursor)) throw new Error("Stripe subscription list could not be completed");
      cursor = next;
    } while (cursor);
    return { subscribed: false, manageBilling };
  }

  async checkout(customerId: string, plan: BillingPlanId): Promise<string | null> {
    const price = await this.request(priceDetails, `/prices/${this.prices[plan]}`);
    if (price.id !== this.prices[plan]) throw new Error("Stripe returned an unexpected price");
    const params = new URLSearchParams({ customer: customerId, status: "open", limit: "100" });
    const sessions = await this.request(z.object({ data: z.array(z.unknown()), has_more: z.literal(false) }), `/checkout/sessions?${params}`);
    const open = sessions.data.map(session => checkoutSession.safeParse(session))
      .filter(session => session.success && session.data.customer === customerId)
      .map(session => session.success ? session.data : null)
      .filter(session => session !== null);
    const matching = open.find(session => session.metadata.mimosaas_plan === plan && session.metadata.price_id === price.id);
    for (const session of open) {
      if (session.id !== matching?.id) {
        await this.request(liveObject, `/checkout/sessions/${session.id}/expire`, new URLSearchParams());
      }
    }
    const state = await this.subscriptionState(customerId);
    if (state.subscribed) return null;
    if (matching) return this.hostedUrl(matching.url, "checkout.stripe.com");
    if (state.manageBilling) return null;
    const created = await this.request(checkoutSession, "/checkout/sessions", new URLSearchParams({
      mode: "subscription",
      customer: customerId,
      "payment_method_types[0]": "card",
      "line_items[0][price]": price.id,
      "line_items[0][quantity]": "1",
      "metadata[mimosaas_plan]": plan,
      "metadata[price_id]": price.id,
      "subscription_data[metadata][mimosaas_plan]": plan,
      "subscription_data[metadata][mimosaas_price_id]": price.id,
      success_url: `${BILLING_APP_ORIGIN}/?billing=success`,
      cancel_url: `${BILLING_APP_ORIGIN}/`,
    }));
    if (created.customer !== customerId || created.metadata.mimosaas_plan !== plan || created.metadata.price_id !== price.id) {
      throw new Error("Unexpected Stripe Checkout session");
    }
    return this.hostedUrl(created.url, "checkout.stripe.com");
  }

  async portal(customerId: string) {
    const result = await this.request(liveObject.extend({ url: z.string() }), "/billing_portal/sessions",
      new URLSearchParams({ customer: customerId, return_url: BILLING_APP_ORIGIN }));
    return this.hostedUrl(result.url, "billing.stripe.com");
  }
}

export function parseStripeBillingCustomer(value: unknown): string | undefined {
  const validated = stripeCustomerId.safeParse(value);
  return validated.success ? validated.data : undefined;
}
