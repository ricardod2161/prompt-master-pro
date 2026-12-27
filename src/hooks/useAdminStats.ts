import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";

interface AdminStats {
  totalUsers: number;
  totalUnits: number;
  totalOrders: number;
  totalRevenue: number;
  subscriptionsByTier: {
    starter: number;
    pro: number;
    enterprise: number;
  };
  manualActivePlans: number;
  trialPlans: number;
  extraUnits: number;
  recentOrders: number;
}

export function useAdminStats() {
  return useQuery({
    queryKey: ["admin-commercial-stats"],
    queryFn: async (): Promise<AdminStats> => {
      const { data, error } = await supabase.rpc("admin_commercial_metrics" as never);
      if (error || !data) throw new Error("Não foi possível consultar os indicadores reais.");
      return data as unknown as AdminStats;
    },
    staleTime: 60 * 1000,
  });
}
