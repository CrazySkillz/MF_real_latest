import { useEffect, useState, type ReactNode } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { UserButton } from "@clerk/clerk-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { apiRequest } from "@/lib/queryClient";
import { BILLING_APP_ORIGIN, type BillingPlanId, type BillingStatus } from "@shared/billing-plans";

const queryKey = ["/api/billing/status"];
export const isLiveBillingSite = () => window.location.origin === BILLING_APP_ORIGIN;

function useBillingAction() {
  return useMutation({
    mutationFn: async (target: BillingPlanId | "portal") => {
      const response = target === "portal"
        ? await apiRequest("POST", "/api/billing/portal", {})
        : await apiRequest("POST", "/api/billing/checkout", { plan: target });
      const { url } = await response.json() as { url: string };
      window.location.assign(url);
    },
  });
}

export function BillingGate({ children }: { children: ReactNode }) {
  const checkoutReturned = new URLSearchParams(window.location.search).get("billing") === "success";
  const [awaitingPayment, setAwaitingPayment] = useState(checkoutReturned);
  const billing = useQuery<BillingStatus>({
    queryKey,
    staleTime: 30_000,
    refetchOnWindowFocus: true,
    refetchInterval: query => query.state.data?.enabled === false ? false : awaitingPayment ? 2500 : 30_000,
  });
  const action = useBillingAction();
  const status = billing.data;
  const hasAccess = status?.enabled === false || (status?.enabled && status.access !== "choose_plan");
  const planOptions = status?.enabled && status.access === "choose_plan" ? status : null;

  useEffect(() => {
    if (!awaitingPayment) return;
    const timeout = window.setTimeout(() => setAwaitingPayment(false), 30_000);
    return () => window.clearTimeout(timeout);
  }, [awaitingPayment]);

  useEffect(() => {
    if (!hasAccess || !checkoutReturned) return;
    const url = new URL(window.location.href);
    url.searchParams.delete("billing");
    window.history.replaceState(window.history.state, "", url);
    setAwaitingPayment(false);
  }, [checkoutReturned, hasAccess]);

  if (!billing.isError && hasAccess) return <>{children}</>;

  return (
    <main className="flex min-h-screen items-center justify-center bg-background px-5 py-10">
      <section className="w-full max-w-4xl" aria-labelledby="billing-title">
        <div className="mb-6 flex items-center justify-between gap-3">
          <h1 id="billing-title" className="text-2xl font-semibold sm:text-3xl">
            {planOptions ? "Choose your plan" : "MimoSaaS"}
          </h1>
          <UserButton afterSignOutUrl="/sign-in" />
        </div>
        {billing.isPending && <p role="status">Checking your account…</p>}
        {billing.isError && (
          <div className="space-y-4">
            <p role="alert">We couldn’t verify your access.</p>
            <Button onClick={() => void billing.refetch()}>Try again</Button>
          </div>
        )}
        {!billing.isError && planOptions && (
          <div className="space-y-5">
            {!planOptions.checkoutReady && <p className="text-muted-foreground">Checkout will open when pricing is available.</p>}
            {awaitingPayment && <p role="status">Checking your payment with Stripe…</p>}
            <div className="grid gap-4 sm:grid-cols-3">
              {planOptions.plans.map(plan => (
                <Card key={plan.id}>
                  <CardHeader><CardTitle>{plan.label}</CardTitle></CardHeader>
                  <CardContent className="space-y-4">
                    {planOptions.currency && plan.amount != null ? (
                      <p>
                        <strong className="text-xl">{new Intl.NumberFormat(undefined, { style: "currency", currency: planOptions.currency }).format(plan.amount / 100)}</strong>
                        {" per month"}
                      </p>
                    ) : <p className="text-muted-foreground">Pricing coming soon</p>}
                    {planOptions.checkoutReady && !planOptions.manageBilling && (
                      <Button disabled={action.isPending || awaitingPayment} onClick={() => action.mutate(plan.id)}>
                        Choose {plan.label}
                      </Button>
                    )}
                  </CardContent>
                </Card>
              ))}
            </div>
            {planOptions.manageBilling && <Button disabled={action.isPending} onClick={() => action.mutate("portal")}>Manage billing</Button>}
            {checkoutReturned && <Button variant="outline" onClick={() => void billing.refetch()}>Check payment</Button>}
            {action.isError && <p role="alert" className="text-sm text-destructive">{action.error.message}</p>}
          </div>
        )}
      </section>
    </main>
  );
}

export function ManageBillingButton() {
  const { data } = useQuery<BillingStatus>({ queryKey, enabled: false });
  const action = useBillingAction();
  if (!data?.enabled || data.access !== "subscription") return null;
  return (
    <div>
      <Button variant="ghost" size="sm" disabled={action.isPending} onClick={() => action.mutate("portal")}>
        Manage billing
      </Button>
      {action.isError && <p role="alert" className="text-xs text-destructive">{action.error.message}</p>}
    </div>
  );
}
