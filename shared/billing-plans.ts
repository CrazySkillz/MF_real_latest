export const BILLING_APP_ORIGIN = "https://app.mimosaas.app";

export const BILLING_PLANS = [
  { id: "bronze", label: "Bronze" },
  { id: "silver", label: "Silver" },
  { id: "gold", label: "Gold" },
] as const;

export type BillingPlanId = typeof BILLING_PLANS[number]["id"];
export type BillingPlan = (typeof BILLING_PLANS)[number] & { amount?: number };
export type BillingStatus =
  | { enabled: false }
  | { enabled: true; access: "legacy" | "subscription" }
  | { enabled: true; access: "choose_plan"; checkoutReady: boolean; manageBilling: boolean; currency?: "eur"; plans: BillingPlan[] };

export function liveBillingMode(env: NodeJS.ProcessEnv = process.env): "off" | "preview" | "active" {
  if (env.RENDER_SERVICE_ID !== "srv-d7b9gl94tr6s73bed78g") return "off";
  const mode = env.MIMOSAAS_BILLING_MODE;
  if (mode !== "preview" && mode !== "active") return "off";
  if (env.APP_BASE_URL?.replace(/\/$/, "") !== BILLING_APP_ORIGIN) {
    throw new Error("Live billing requires the canonical MimoSaaS app URL");
  }
  return mode;
}
