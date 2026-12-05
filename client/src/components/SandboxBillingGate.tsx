import { useEffect, useState, type ReactNode } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { UserButton } from "@clerk/clerk-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { apiRequest } from "@/lib/queryClient";
import { STRIPE_TEST_APP_ORIGIN } from "@shared/stripe-sandbox";

type BillingStatus =
  | { enabled: false }
  | { enabled: true; hasAccess: true }
  | { enabled: true; hasAccess: false; needsBilling: boolean; amount: number; currency: string };

export const isStripeSandboxApp = () => window.location.origin === STRIPE_TEST_APP_ORIGIN;

const queryKey = ["/api/billing/status"];

function useBillingAction() {
  return useMutation({
    mutationFn: async (action: "checkout" | "portal") => {
      const response = await apiRequest("POST", `/api/billing/${action}`, {});
      const { url } = await response.json() as { url: string };
      window.location.assign(url);
    },
  });
}

export function SandboxBillingGate({ children }: { children: ReactNode }) {
  const checkoutReturned = new URLSearchParams(window.location.search).get("billing") === "success";
  const [awaitingPayment, setAwaitingPayment] = useState(checkoutReturned);
  const billing = useQuery<BillingStatus>({
    queryKey,
    staleTime: 0,
    refetchOnWindowFocus: true,
    refetchInterval: awaitingPayment ? 2500 : 30_000,
  });
  const action = useBillingAction();
  const status = billing.data;

  useEffect(() => {
    if (!awaitingPayment) return;
    const timeout = window.setTimeout(() => setAwaitingPayment(false), 30_000);
    return () => window.clearTimeout(timeout);
  }, [awaitingPayment]);

  useEffect(() => {
    if (!status || !status.enabled || !status.hasAccess || !checkoutReturned) return;
    const currentUrl = new URL(window.location.href);
    currentUrl.searchParams.delete("billing");
    window.history.replaceState(window.history.state, "", currentUrl);
    setAwaitingPayment(false);
  }, [checkoutReturned, status]);

  if (!billing.isError && status && (!status.enabled || status.hasAccess)) return <>{children}</>;

  const plan = !billing.isError && status?.enabled && !status.hasAccess ? status : null;
  return (
    <main className="flex min-h-screen items-center justify-center bg-background px-5 py-10">
      <Card className="w-full max-w-md">
        <CardHeader className="flex flex-row items-center justify-between space-y-0">
          <CardTitle>{plan ? "MimoSaaS Monthly" : "MimoSaaS"}</CardTitle>
          <UserButton afterSignOutUrl="/sign-in" />
        </CardHeader>
        <CardContent className="space-y-4">
          {billing.isPending && <p role="status">Checking your subscription…</p>}
          {billing.isError && (
            <>
              <p role="alert">Billing is temporarily unavailable.</p>
              <Button onClick={() => void billing.refetch()}>Try again</Button>
            </>
          )}
          {plan && (
            <>
              <p>
                <strong className="text-xl">{new Intl.NumberFormat(undefined, { style: "currency", currency: plan.currency }).format(plan.amount / 100)}</strong>
                {" per month"}
              </p>
              {awaitingPayment ? (
                <p role="status">Checking your payment with Stripe…</p>
              ) : (
                <Button disabled={action.isPending} onClick={() => action.mutate(plan.needsBilling ? "portal" : "checkout")}>
                  {plan.needsBilling ? "Manage billing" : "Subscribe"}
                </Button>
              )}
              {checkoutReturned && <Button variant="outline" onClick={() => void billing.refetch()}>Check payment</Button>}
            </>
          )}
          {action.isError && <p role="alert" className="text-sm text-destructive">{action.error.message}</p>}
        </CardContent>
      </Card>
    </main>
  );
}

export function SandboxManageBillingButton() {
  const { data } = useQuery<BillingStatus>({ queryKey, enabled: false });
  const action = useBillingAction();
  if (!data?.enabled || !data.hasAccess) return null;
  return (
    <div>
      <Button variant="ghost" size="sm" disabled={action.isPending} onClick={() => action.mutate("portal")}>
        Manage billing
      </Button>
      {action.isError && <p role="alert" className="text-xs text-destructive">{action.error.message}</p>}
    </div>
  );
}
