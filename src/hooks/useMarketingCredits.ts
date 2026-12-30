import { useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useUnit } from "@/contexts/UnitContext";

export interface MarketingCredits {
  total_credits: number;
  used_credits: number;
  bonus_credits: number;
  available: number;
  reset_at: string | null;
  /** true quando o registro já existe em marketing_credits; false quando a unidade ainda tem a cota gratuita inicial de 3 créditos. */
  isInitialized: boolean;
}

export function useMarketingCredits() {
  const { selectedUnit } = useUnit();
  const queryClient = useQueryClient();

  const { data: credits, isLoading, isError, error, refetch } = useQuery({
    queryKey: ["marketing-credits", selectedUnit?.id],
    queryFn: async (): Promise<MarketingCredits> => {
      if (!selectedUnit?.id) {
        throw new Error("Nenhuma unidade selecionada");
      }

      const { data, error: queryError } = await supabase
        .from("marketing_credits")
        .select("*")
        .eq("unit_id", selectedUnit.id)
        .maybeSingle();

      if (queryError) throw queryError;

      if (!data) {
        // Registro ainda não criado para a unidade — a primeira reserva inicializa os 3 créditos gratuitos mensais no servidor
        return {
          total_credits: 3,
          used_credits: 0,
          bonus_credits: 0,
          available: 3,
          reset_at: null,
          isInitialized: false,
        };
      }

      const available = data.total_credits + data.bonus_credits - data.used_credits;
      return {
        total_credits: data.total_credits,
        used_credits: data.used_credits,
        bonus_credits: data.bonus_credits,
        available: Math.max(0, available),
        reset_at: data.reset_at,
        isInitialized: true,
      };
    },
    enabled: !!selectedUnit?.id,
    retry: 1,
  });

  const invalidate = () => {
    queryClient.invalidateQueries({ queryKey: ["marketing-credits", selectedUnit?.id] });
  };

  return {
    credits: credits ?? null,
    isLoading: !!selectedUnit?.id && isLoading,
    isError,
    error,
    refetch,
    invalidate,
  };
}
