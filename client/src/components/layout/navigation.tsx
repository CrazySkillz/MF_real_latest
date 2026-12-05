import { Bell } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useQuery } from "@tanstack/react-query";
import { useLocation } from "wouter";
import type { Notification } from "@shared/schema";
import { UserButton } from "@clerk/clerk-react";
import { SandboxManageBillingButton, isStripeSandboxApp } from "@/components/SandboxBillingGate";

export default function Navigation() {
  const [location, setLocation] = useLocation();
  const isNotificationsPage = location === "/notifications" || location.startsWith("/notifications?");

  // Fetch visible notifications to show active KPI/Benchmark breach state.
  const { data: allNotifications = [] } = useQuery<Notification[]>({
    queryKey: ["/api/notifications"],
    staleTime: 0,
    refetchOnMount: "always",
    refetchOnWindowFocus: true,
    refetchInterval: 30000, // Refetch every 30 seconds
  });

  const notifications = allNotifications;
  const hasActiveKpiBenchmarkBreach = notifications.some((notification) => {
    if (notification.type !== "performance-alert") return false;

    let metadata: any = notification.metadata;
    if (typeof metadata === "string") {
      try {
        metadata = metadata ? JSON.parse(metadata) : {};
      } catch {
        metadata = {};
      }
    }

    const itemType = String(metadata?.itemType || "").toLowerCase();
    return itemType === "kpi" || itemType === "benchmark" || Boolean(metadata?.kpiId || metadata?.benchmarkId);
  });
  const hasActiveNotificationAttention = hasActiveKpiBenchmarkBreach;

  return (
    <nav className="bg-card border-b border-border/40 px-6 py-4 shadow-[0_1px_3px_rgba(0,0,0,0.05)]">
      <div className="flex items-center justify-between">
        <div className="flex items-center">
          <img
            src="/logo_fff8f3_bg_orange_fill.jpg"
            alt="MimoSaaS Marketing Analytics"
            width={273}
            height={172}
            className="h-20 w-auto object-contain"
          />
        </div>

        <div className="flex items-center space-x-4">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="relative disabled:opacity-100 disabled:cursor-default"
            onClick={() => setLocation("/notifications")}
            disabled={isNotificationsPage}
            aria-current={isNotificationsPage ? "page" : undefined}
            aria-label={hasActiveNotificationAttention ? "Open Notifications, active alert" : "Open Notifications"}
            title="Open Notifications"
            data-testid="button-notifications"
          >
            <span className="relative inline-flex">
              <Bell className="w-4 h-4" />
              {hasActiveNotificationAttention && (
                <span
                  className="absolute -bottom-0.5 -right-0.5 h-1.5 w-1.5 rounded-full bg-red-500 ring-1 ring-background"
                  aria-hidden="true"
                  data-testid="notification-breach-indicator"
                />
              )}
            </span>
          </Button>

          {isStripeSandboxApp() && <SandboxManageBillingButton />}
          <UserButton afterSignOutUrl="/sign-in" />
        </div>
      </div>
    </nav>
  );
}
