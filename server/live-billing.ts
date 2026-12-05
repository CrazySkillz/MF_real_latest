import { raw, type Express, type Request } from "express";
import rateLimit from "express-rate-limit";
import { z } from "zod";
import {
  BILLING_APP_ORIGIN, BILLING_PLANS, liveBillingMode, type BillingStatus,
} from "@shared/billing-plans";
import { StripeLiveBilling, billingPlanId, parseStripeBillingCustomer, verifyStripeBillingEvent } from "./stripe-live";
import type { IStorage } from "./storage";
import { isInternalAutoRefreshRequest } from "./internal-request-auth";

export const BILLING_WEBHOOK_PATH = "/api/billing/stripe/webhook";
const enrollmentInput = z.object({
  plan: billingPlanId,
  email: z.string().trim().max(254).email().transform(email => email.toLowerCase()),
  checkoutKey: z.string().uuid(),
});

type PaidSignup = Pick<IStorage, "withBillingEnrollment" | "claimBillingEnrollment"> & {
  isRestricted: () => Promise<boolean>;
  emailHasAccount: (email: string) => Promise<boolean>;
  invitePaidCustomer: (email: string, customerId: string) => Promise<string>;
  getVerifiedEnrollment: (userId: string) => Promise<{ email: string; customerId: string } | undefined>;
};

const enrollmentRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 6,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Too many checkout attempts. Please wait a few minutes and try again." },
});

export function existingAccountCutoff() {
  const cutoff = process.env.MIMOSAAS_FREE_ACCOUNT_CUTOFF || "";
  const time = Date.parse(cutoff);
  if (!Number.isSafeInteger(time) || time <= 0 || time > Date.now() || new Date(time).toISOString() !== cutoff) {
    throw new Error("Billing requires a fixed UTC cutoff for existing free accounts");
  }
  return time;
}

function cacheLookup<Key, Value>(load: (key: Key) => Promise<Value>, ttlMs: number) {
  const cache = new Map<Key, { expiresAt: number; promise: Promise<Value> }>();
  return {
    get(key: Key) {
      const current = cache.get(key);
      if (current && current.expiresAt > Date.now()) return current.promise;
      if (cache.size >= 1024) cache.clear();
      const promise = load(key).catch(error => {
        if (cache.get(key)?.promise === promise) cache.delete(key);
        throw error;
      });
      cache.set(key, { expiresAt: Date.now() + ttlMs, promise });
      return promise;
    },
    delete(key: Key) { cache.delete(key); },
  };
}

export async function listLegacyBillingAccounts(
  cutoff: number,
  list: (offset: number, limit: number) => Promise<{ data: Array<{ id: string; createdAt: number }>; totalCount: number }>,
) {
  const ids = new Set<string>();
  let offset = 0;
  let previousDate = 0;
  while (true) {
    const { data, totalCount } = await list(offset, 100);
    for (const account of data) {
      if (!account.id || !Number.isSafeInteger(account.createdAt) || account.createdAt <= 0 || account.createdAt < previousDate) {
        throw new Error("Clerk did not return valid, ordered account dates");
      }
      if (account.createdAt >= cutoff) return ids;
      ids.add(account.id);
      previousDate = account.createdAt;
    }
    offset += data.length;
    if (offset >= totalCount) return ids;
    if (!data.length) throw new Error("The existing-account list was incomplete");
  }
}

export async function registerLiveBilling(
  app: Express, storage: Pick<IStorage, "getBillingCustomer" | "withBillingCustomer">,
  getUserId: (req: Request) => string, getAccountCreatedAt: (userId: string) => Promise<number>,
  listAccounts: Parameters<typeof listLegacyBillingAccounts>[1],
  paidSignup?: PaidSignup,
) {
  const mode = liveBillingMode();
  if (mode === "off") {
    app.get("/api/billing/status", (_req, res) => res.set("Cache-Control", "no-store").json({ enabled: false }));
    return;
  }

  const cutoff = existingAccountCutoff();
  const stripe = mode === "active" ? new StripeLiveBilling() : undefined;
  const webhookSecret = process.env.STRIPE_LIVE_WEBHOOK_SECRET || "";
  if (stripe && !/^whsec_[a-zA-Z0-9]+$/.test(webhookSecret)) throw new Error("Live billing requires a Stripe webhook signing secret");
  const [plans, existingAccounts] = await Promise.all([
    stripe ? stripe.plans() : BILLING_PLANS.map(plan => ({ ...plan })),
    listLegacyBillingAccounts(cutoff, listAccounts),
  ]);
  console.log(`[Billing] ${mode} mode, verified ${existingAccounts.size} existing free accounts`);

  const legacyAccounts = cacheLookup(async (userId: string) => {
    if (existingAccounts.has(userId)) return true;
    const createdAt = await getAccountCreatedAt(userId);
    if (!Number.isSafeInteger(createdAt) || createdAt <= 0) throw new Error("Account creation date unavailable");
    return createdAt < cutoff;
  }, 24 * 60 * 60 * 1000);

  const subscriptions = cacheLookup(async (customerId: string) => {
    if (!stripe) throw new Error("Live checkout is unavailable");
    return stripe.subscriptionState(customerId);
  }, 10_000);

  const signupReady = cacheLookup(async (_: string) => Boolean(stripe && paidSignup && await paidSignup.isRestricted()), 30_000);
  app.get("/api/billing/plans", async (_req, res) => {
    res.set("Cache-Control", "no-store");
    const checkoutReady = await signupReady.get("clerk-access").catch(() => false);
    res.json({ plans: checkoutReady ? plans : BILLING_PLANS, checkoutReady });
  });

  async function billingCustomerFor(userId: string) {
    if (!stripe) return undefined;
    const current = await storage.getBillingCustomer(userId);
    if (current || !paidSignup) return current;
    const enrollment = await paidSignup.getVerifiedEnrollment(userId);
    if (!enrollment) return undefined;
    return paidSignup.claimBillingEnrollment(userId, enrollment.email, enrollment.customerId);
  }

  async function accessFor(userId: string): Promise<BillingStatus> {
    if (await legacyAccounts.get(userId)) return { enabled: true, access: "legacy" };
    const customer = await billingCustomerFor(userId);
    const subscription = customer ? await subscriptions.get(customer) : undefined;
    if (subscription?.subscribed) return { enabled: true, access: "subscription" };
    return {
      enabled: true,
      access: "choose_plan",
      checkoutReady: Boolean(stripe),
      manageBilling: subscription?.manageBilling === true,
      ...(stripe ? { currency: "eur" as const } : {}),
      plans,
    };
  }

  app.get("/api/billing/status", async (req, res) => {
    res.set("Cache-Control", "no-store");
    const userId = getUserId(req);
    if (!userId) return res.status(401).json({ error: "Sign in to continue." });
    try {
      res.json(await accessFor(userId));
    } catch {
      res.status(503).json({ error: "We couldn’t verify your access. Please try again." });
    }
  });

  if (stripe) {
    if (paidSignup) {
      app.post("/api/billing/enroll", enrollmentRateLimiter, async (req, res) => {
        res.set("Cache-Control", "no-store");
        if (req.get("Origin") !== BILLING_APP_ORIGIN) return res.status(403).end();
        if (getUserId(req)) return res.status(409).json({ error: "Open the app to manage your account." });
        const input = enrollmentInput.safeParse(req.body);
        if (!input.success) return res.status(400).json({ error: "Choose a plan and enter a valid email address." });
        const { plan, email, checkoutKey } = input.data;
        try {
          if (!await signupReady.get("clerk-access")) {
            return res.status(503).json({ error: "Checkout is temporarily unavailable." });
          }
          const url = await paidSignup.withBillingEnrollment(email, async (pending, save) => {
            if (pending?.paidSessionId || await paidSignup.emailHasAccount(email)) return null;
            const customerId = pending?.customerId ?? await stripe.createCustomer(`enrollment:${email}`, email);
            if (!pending) await save({ customerId, paidSessionId: null, invitationId: null });
            return stripe.checkout(customerId, plan, checkoutKey);
          });
          if (!url) return res.status(409).json({ error: "If you already have an account, log in. If you started checkout, finish it in the original tab or try again later." });
          res.json({ url });
        } catch {
          res.status(503).json({ error: "Checkout is temporarily unavailable. Please try again." });
        }
      });
    }

    app.post(BILLING_WEBHOOK_PATH, raw({ type: "application/json", limit: "512kb" }), async (req, res) => {
      const signature = req.get("Stripe-Signature") || "";
      if (!Buffer.isBuffer(req.body) || !verifyStripeBillingEvent(req.body, signature, webhookSecret, Math.floor(Date.now() / 1000))) {
        return res.status(400).end();
      }
      let event;
      try { event = JSON.parse(req.body.toString("utf8")); }
      catch { return res.status(400).end(); }
      if (event?.livemode !== true) return res.status(400).end();
      const customer = parseStripeBillingCustomer(event.data?.object?.customer);
      if (customer) subscriptions.delete(customer);
      const session = event.data?.object;
      const enrollmentEvent = event.type === "checkout.session.completed" || event.type === "checkout.session.async_payment_succeeded";
      if (!paidSignup || !enrollmentEvent || !session?.metadata?.signup_key) return res.status(204).end();
      try {
        const paid = await stripe.paidEnrollment(session.id);
        if (paid) {
          await paidSignup.withBillingEnrollment(paid.email, async (pending, save) => {
            if (pending?.customerId !== paid.customerId || (pending.paidSessionId && pending.paidSessionId !== paid.sessionId)) {
              throw new Error("Paid session does not match the saved enrollment");
            }
            if (pending.invitationId) return;
            const invitationId = await paidSignup.invitePaidCustomer(paid.email, paid.customerId);
            await save({ customerId: paid.customerId, paidSessionId: paid.sessionId, invitationId });
          });
        }
        res.status(204).end();
      } catch {
        res.status(503).end();
      }
    });

    app.post("/api/billing/checkout", async (req, res) => {
      res.set("Cache-Control", "no-store");
      const userId = getUserId(req);
      if (!userId) return res.status(401).json({ error: "Sign in to continue." });
      if (req.get("Origin") !== BILLING_APP_ORIGIN) return res.status(403).end();
      const plan = billingPlanId.safeParse(req.body?.plan);
      if (!plan.success) return res.status(400).json({ error: "Choose Bronze, Silver, or Gold." });
      try {
        if (await legacyAccounts.get(userId)) return res.status(409).json({ error: "Your account already has free access." });
        const url = await storage.withBillingCustomer(userId, () => stripe.createCustomer(userId), id => stripe.checkout(id, plan.data));
        if (!url) return res.status(409).json({ error: "Your account already has a subscription. Check your access or open Manage billing." });
        res.json({ url });
      } catch {
        res.status(503).json({ error: "Checkout is temporarily unavailable. Please try again." });
      }
    });

    app.post("/api/billing/portal", async (req, res) => {
      res.set("Cache-Control", "no-store");
      const userId = getUserId(req);
      if (!userId) return res.status(401).json({ error: "Sign in to continue." });
      if (req.get("Origin") !== BILLING_APP_ORIGIN) return res.status(403).end();
      try {
        const customer = await billingCustomerFor(userId);
        if (!customer) return res.status(404).json({ error: "This account does not have billing details yet." });
        res.json({ url: await stripe.portal(customer) });
      } catch {
        res.status(503).json({ error: "Manage billing is temporarily unavailable. Please try again." });
      }
    });
  }

  app.use("/api", async (req, res, next) => {
    if (isInternalAutoRefreshRequest(req)) return next();
    const userId = getUserId(req);
    // Signed-out callbacks retain their existing provider/state authentication.
    if (!userId) return next();
    try {
      if (await legacyAccounts.get(userId)) return next();
      const customer = await billingCustomerFor(userId);
      if (customer && (await subscriptions.get(customer)).subscribed) return next();
      res.set("Cache-Control", "no-store").status(402).json({ error: "An active subscription is required." });
    } catch {
      res.set("Cache-Control", "no-store").status(503).json({ error: "We couldn’t verify your access. Please try again." });
    }
  });
}
