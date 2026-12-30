import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useUnit } from "@/contexts/UnitContext";
import { useEffect } from "react";
import type { Tables, Enums } from "@/integrations/supabase/types";
import { toast } from "@/hooks/use-toast";

export type CashRegister = Tables<"cash_registers"> & {
  movements?: Tables<"cash_movements">[];
};

export type CashMovement = Tables<"cash_movements">;
export type CashMovementType = Enums<"cash_movement_type">;

export function useCashRegister() {
  const { selectedUnit } = useUnit();
  const queryClient = useQueryClient();

  const query = useQuery({
    queryKey: ["cash-register", selectedUnit?.id],
    queryFn: async () => {
      if (!selectedUnit?.id) return null;


      const { data, error } = await supabase
        .from("cash_registers")
        .select(`
          *,
          movements:cash_movements(*)
        `)
        .eq("unit_id", selectedUnit.id)
        .is("closed_at", null)
        .order("opened_at", { ascending: false })
        .limit(1)
        .maybeSingle();

      if (error) throw error;
      return data as CashRegister | null;
    },
    enabled: !!selectedUnit?.id,
  });

  // Realtime subscription
  useEffect(() => {
    if (!selectedUnit?.id) return;

    const channel = supabase
      .channel("cash-register-realtime")
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "cash_registers",
          filter: `unit_id=eq.${selectedUnit.id}`,
        },
        () => {
          queryClient.invalidateQueries({ queryKey: ["cash-register", selectedUnit.id] });
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [selectedUnit?.id, queryClient]);

  return query;
}

export function useOpenCashRegister() {
  const { selectedUnit } = useUnit();
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (initialAmount: number) => {
      if (!selectedUnit?.id) throw new Error("Nenhuma unidade selecionada");

      const { data, error } = await (supabase.rpc as any)("open_cash_register", {
        _unit_id: selectedUnit.id,
        _initial_amount: initialAmount,
      });

      if (error) throw error;
      return data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["cash-register"] });
      toast({ title: "Caixa aberto com sucesso!" });
    },
    onError: (error) => {
      toast({
        title: "Erro ao abrir caixa",
        description: error.message,
        variant: "destructive",
      });
    },
  });
}

export function useCloseCashRegister() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({
      registerId,
      finalAmount,
      notes,
    }: {
      registerId: string;
      finalAmount: number;
      notes?: string;
    }) => {
      const { error } = await (supabase.rpc as any)("close_cash_register", {
        _register_id: registerId,
        _final_amount: finalAmount,
        _notes: notes ?? null,
      });

      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["cash-register"] });
      toast({ title: "Caixa fechado com sucesso!" });
    },
    onError: (error) => {
      toast({
        title: "Erro ao fechar caixa",
        description: error.message,
        variant: "destructive",
      });
    },
  });
}

export function useAddCashMovement() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({
      registerId,
      type,
      amount,
      description,
    }: {
      registerId: string;
      type: CashMovementType;
      amount: number;
      description?: string;
    }) => {
      const { error } = await (supabase.rpc as any)("add_cash_movement", {
        _register_id: registerId,
        _type: type,
        _amount: amount,
        _description: description ?? null,
      });

      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["cash-register"] });
      toast({ title: "Movimentação registrada!" });
    },
    onError: (error) => {
      toast({
        title: "Erro ao registrar movimentação",
        description: error.message,
        variant: "destructive",
      });
    },
  });
}
