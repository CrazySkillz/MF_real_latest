import { useState, type FormEvent, type ReactNode } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { ArrowRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { MarketingAccountLayout } from "@/components/MarketingAccountLayout";
import { apiRequest } from "@/lib/queryClient";
import { BILLING_PLANS, type BillingPlan, type BillingPlanId } from "@shared/billing-plans";

const audience: Record<BillingPlanId, string> = {
  bronze: "Getting started",
  silver: "Growing teams",
  gold: "Larger teams",
};

const featureRows = ["Campaign limits", "Data connections", "Reporting", "Support"];

export function PricingComparison({
  plans, checkoutReady, onSubscribe, busy, children,
}: {
  plans: readonly BillingPlan[];
  checkoutReady: boolean;
  onSubscribe?: (plan: BillingPlanId) => void;
  busy?: boolean;
  children?: ReactNode;
}) {
  return (
    <MarketingAccountLayout footer={<a href="/sign-in" className="font-medium hover:underline">Log in</a>}>
      <section aria-labelledby="pricing-title" className="mx-auto max-w-6xl px-5 pb-12 pt-9 sm:px-8 sm:pt-14">
        <h1 id="pricing-title" className="text-center text-4xl font-semibold tracking-tight sm:text-5xl">
          Compare plans
        </h1>
        <p className="mx-auto mt-3 max-w-xl text-center text-base text-muted-foreground sm:text-lg">
          {checkoutReady
            ? "Choose a plan to continue to secure checkout."
            : "Plan features and pricing are being finalized. Checkout will open when pricing is available."}
        </p>
        <p className="mt-7 text-sm text-muted-foreground sm:hidden">Scroll across to compare all three plans.</p>
        <div className="mt-3 overflow-x-auto rounded-2xl border border-border bg-card shadow-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring sm:mt-8"
          role="region" aria-label="Plan comparison" tabIndex={0}>
          <table className="w-full min-w-[35rem] table-fixed border-separate border-spacing-0 text-sm sm:text-base">
            <thead>
              <tr className="text-left">
                <th scope="col" className="sticky left-0 z-10 w-[22%] border-b border-border bg-card px-3 py-5 align-bottom sm:px-6">
                  Features
                </th>
                {plans.map(plan => (
                  <th key={plan.id} scope="col" className={plan.id === "silver"
                    ? "border-x border-b border-t-4 border-primary bg-muted px-3 py-5 text-center sm:px-6"
                    : "border-b border-border bg-background px-3 py-5 text-center sm:px-6"}>
                    <span className="block text-xl font-semibold tracking-tight sm:text-2xl">{plan.label}</span>
                    <span className="mt-1 block text-xs font-normal text-muted-foreground sm:text-sm">{audience[plan.id]}</span>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {featureRows.map(feature => (
                <tr key={feature}>
                  <th scope="row" className="sticky left-0 z-10 border-b border-border bg-card px-3 py-3.5 text-left font-medium sm:px-6">
                    {feature}
                  </th>
                  {plans.map(plan => (
                    <td key={plan.id} className={plan.id === "silver"
                      ? "border-b border-border border-x border-x-primary bg-background px-3 py-3.5 text-center text-muted-foreground"
                      : "border-b border-border px-3 py-3.5 text-center text-muted-foreground"}>
                      To be announced
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <th scope="row" className="sticky left-0 z-10 bg-card px-3 py-5 text-left align-top font-medium sm:px-6">
                  Monthly price
                </th>
                {plans.map(plan => (
                  <td key={plan.id} className={plan.id === "silver"
                    ? "border-x border-primary bg-background px-3 py-5 text-center sm:px-6"
                    : "px-3 py-5 text-center sm:px-6"}>
                    <p className="mb-3 text-lg font-semibold tracking-tight">
                      {plan.amount == null ? "Coming soon" : new Intl.NumberFormat(undefined, {
                        style: "currency", currency: "EUR", maximumFractionDigits: 2,
                      }).format(plan.amount / 100)}
                    </p>
                    <Button type="button" className="w-full gap-1.5" variant={plan.id === "silver" ? "default" : "outline"}
                      aria-label={`Subscribe to ${plan.label}`} disabled={!checkoutReady || !onSubscribe || busy}
                      onClick={() => onSubscribe?.(plan.id)}>
                      Subscribe <ArrowRight className="hidden h-4 w-4 sm:inline" aria-hidden="true" />
                    </Button>
                  </td>
                ))}
              </tr>
            </tfoot>
          </table>
        </div>
        {children}
      </section>
    </MarketingAccountLayout>
  );
}

export function PublicPricing({ signedIn = false }: { signedIn?: boolean }) {
  const [selected, setSelected] = useState<BillingPlanId>();
  const query = useQuery<{ plans: BillingPlan[]; checkoutReady: boolean }>({ queryKey: ["/api/billing/plans"] });
  const checkout = useMutation({
    async mutationFn({ plan, email }: { plan: BillingPlanId; email: string }) {
      let checkoutKey = sessionStorage.getItem("mimosaas-checkout-key");
      if (!checkoutKey) {
        checkoutKey = crypto.randomUUID();
        sessionStorage.setItem("mimosaas-checkout-key", checkoutKey);
      }
      const response = await apiRequest("POST", "/api/billing/enroll", { plan, email, checkoutKey });
      const { url } = await response.json() as { url: string };
      window.location.assign(url);
    },
  });
  const paymentReturned = new URLSearchParams(window.location.search).get("payment") === "received";

  function startCheckout(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (signedIn || !selected || !query.data?.checkoutReady) return;
    const email = String(new FormData(event.currentTarget).get("email") || "");
    checkout.mutate({ plan: selected, email });
  }

  return (
    <PricingComparison plans={query.data?.plans ?? BILLING_PLANS} checkoutReady={query.data?.checkoutReady === true && !paymentReturned}
      onSubscribe={signedIn ? undefined : plan => { checkout.reset(); setSelected(plan); }} busy={checkout.isPending}>
      {signedIn && query.data?.checkoutReady && !paymentReturned && (
        <p className="mt-6 text-center text-muted-foreground">To subscribe for a new account, open this page in a private window.</p>
      )}
      {paymentReturned && (
        <p className="mt-6 text-center" role="status">
          Once Stripe confirms payment, you’ll receive an email with a link to create your account.
        </p>
      )}
      {!signedIn && selected && query.data?.checkoutReady && !paymentReturned && (
        <form onSubmit={startCheckout} className="mx-auto mt-6 flex max-w-lg flex-col gap-3 rounded-xl border border-border bg-card p-5">
          <label htmlFor="checkout-email" className="font-medium">Email for your account</label>
          <Input id="checkout-email" name="email" type="email" required autoComplete="email" maxLength={254} autoFocus />
          <p className="text-sm text-muted-foreground">We’ll send your account setup link here after payment is confirmed.</p>
          {checkout.isError && <p role="alert" className="text-sm text-destructive">{checkout.error.message}</p>}
          <Button type="submit" disabled={checkout.isPending}>
            {checkout.isPending ? "Opening checkout…" : `Continue with ${BILLING_PLANS.find(plan => plan.id === selected)?.label}`}
          </Button>
        </form>
      )}
    </PricingComparison>
  );
}
