export const STRIPE_TEST_APP_ORIGIN = "https://marketforensics-test.onrender.com";

export function isStripeSandboxPaywallEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.RENDER_EXTERNAL_URL?.replace(/\/$/, "") === STRIPE_TEST_APP_ORIGIN
    && env.STRIPE_TEST_PAYWALL_ENABLED === "true";
}
