import { Loader2 } from "lucide-react";
import { useAuth } from "@/contexts/AuthContext";
import { AppLayout } from "@/components/layout/AppLayout";
import Pricing from "./Pricing";
import PublicPricing from "./PublicPricing";

/**
 * /pricing serves two audiences from a single route:
 * - visitors (not logged in): the public pricing page;
 * - logged-in users: the full internal pricing page (plan status,
 *   checkout and customer portal) inside the app layout, exactly
 *   as before.
 */
export default function PricingRoute() {
  const { user, loading } = useAuth();

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background">
        <Loader2 className="w-8 h-8 animate-spin text-primary" />
      </div>
    );
  }

  if (user) {
    return (
      <AppLayout>
        <Pricing />
      </AppLayout>
    );
  }

  return <PublicPricing />;
}
