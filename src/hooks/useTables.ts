import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useUnit } from "@/contexts/UnitContext";
import { useEffect } from "react";
import type { Tables, Enums } from "@/integrations/supabase/types";
import { toast } from "@/hooks/use-toast";

export type Table = Tables<"tables">;
export type TableStatus = Enums<"table_status">;

export function useTables() {
  const { selectedUnit } = useUnit();
  const queryClient = useQueryClient();

  const query = useQuery({
    queryKey: ["tables", selectedUnit?.id],
    queryFn: async () => {
      if (!selectedUnit?.id) return [];

      const { data, error } = await supabase
        .from("tables")
        .select("*")
        .eq("unit_id", selectedUnit.id)
        .is("archived_at", null)
        .order("number");

      if (error) throw error;
      return data as Table[];
    },
    enabled: !!selectedUnit?.id,
  });

  // Realtime subscription — scoped per unit to avoid cross-unit conflicts
  useEffect(() => {
    if (!selectedUnit?.id) return;

    const channel = supabase
      .channel(`tables-realtime-${selectedUnit.id}`)
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "tables",
          filter: `unit_id=eq.${selectedUnit.id}`,
        },
        () => {
          queryClient.invalidateQueries({ queryKey: ["tables", selectedUnit?.id] });
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [selectedUnit?.id, queryClient]);

  return query;
}

export function useCreateTable() {
  const { selectedUnit } = useUnit();
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({ number, capacity = 4, silent = false }: { number: number; capacity?: number; silent?: boolean }) => {
      if (!selectedUnit?.id) throw new Error("No unit selected");

      const { data, error } = await supabase
        .from("tables")
        .insert({
          unit_id: selectedUnit.id,
          number,
          status: "free",
          capacity,
        })
        .select()
        .single();

      if (error) throw error;
      return { data, silent };
    },
    onSuccess: (result) => {
      queryClient.refetchQueries({ queryKey: ["tables"] });
      if (!result.silent) {
        toast({ title: "Mesa criada com sucesso!" });
      }
    },
    onError: (error, variables) => {
      if (!variables?.silent) {
        toast({
          title: "Erro ao criar mesa",
          description: error.message,
          variant: "destructive",
        });
      }
    },
  });
}

export const OPEN_BILL_MESSAGE =
  "Esta mesa possui uma conta aberta. Confirme, rejeite ou cancele os pagamentos e encerre os pedidos antes de liberar.";

function translateTableError(error: Error): string {
  const msg = error.message || "";
  if (msg.includes("OPEN_BILL")) return OPEN_BILL_MESSAGE;
  if (msg.includes("FORBIDDEN")) return "Você não tem permissão para alterar esta mesa.";
  if (msg.includes("NOT_AUTHENTICATED")) return "Sessão expirada. Entre novamente.";
  if (msg.includes("REASON_REQUIRED")) return "Informe um motivo para o cancelamento.";
  return msg;
}

/**
 * Status changes always go through the server. Freeing a table is a
 * transactional operation that also closes the open table session.
 */
export function useUpdateTableStatus() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({
      tableId,
      status,
    }: {
      tableId: string;
      status: TableStatus;
    }) => {
      const { error } = await supabase.rpc("set_table_status", {
        _table_id: tableId,
        _status: status,
      });

      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.refetchQueries({ queryKey: ["tables"] });
      queryClient.refetchQueries({ queryKey: ["orders"] });
    },
    onError: (error: Error) => {
      toast({
        title: "Não foi possível alterar a mesa",
        description: translateTableError(error),
        variant: "destructive",
      });
    },
  });
}

/** Frees the table and closes its session in a single server transaction. */
export function useReleaseTable() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (tableId: string) => {
      const { error } = await supabase.rpc("release_table", { _table_id: tableId });
      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.refetchQueries({ queryKey: ["tables"] });
      queryClient.refetchQueries({ queryKey: ["orders"] });
      toast({ title: "Mesa liberada" });
    },
    onError: (error: Error) => {
      toast({
        title: "Conta aberta",
        description: translateTableError(error),
        variant: "destructive",
      });
    },
  });
}


export function useDeleteTable() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (tableId: string) => {
      const { data, error } = await (supabase.rpc as any)("remove_or_archive_table", {
        _table_id: tableId,
      });

      if (error) throw error;
      return data as { ok: boolean; action: "archived" | "deleted" | "already_archived"; table_id: string };
    },
    onSuccess: (res) => {
      queryClient.refetchQueries({ queryKey: ["tables"] });
      toast({
        title: res?.action === "archived" ? "Mesa arquivada" : "Mesa removida!",
        description:
          res?.action === "archived"
            ? "A mesa foi arquivada para preservar o histórico financeiro. Você já pode reutilizar o número."
            : undefined,
      });
    },
    onError: (error: Error) => {
      const msg = error?.message ?? "";
      const code = (error as { code?: string })?.code ?? "";
      console.error("[useDeleteTable] remove_or_archive_table failed:", { code, message: msg });
      const friendly = msg.includes("TABLE_HAS_OPEN_BILL")
        ? "Esta mesa possui uma conta aberta. Receba o pagamento ou encerre a conta antes de remover."
        : msg.includes("FORBIDDEN")
          ? "Apenas o gerente ou administrador pode remover mesas."
          : code === "42501" || /permission denied/i.test(msg)
            ? "Permissão negada para remover a mesa. Atualize a página para carregar a versão mais recente e tente novamente."
            : translateTableError(error);
      toast({
        title: "Não foi possível remover a mesa",
        description: friendly,
        variant: "destructive",
      });
    },
  });
}

export function buildTableQrUrl(publicToken: string) {
  return `${window.location.origin}/order/${publicToken}`;
}

export function useGenerateQRCode() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({ tableId, publicToken }: { tableId: string; publicToken: string }) => {
      // The QR always points to the revocable public token, never to the internal UUID.
      const qrCode = buildTableQrUrl(publicToken);

      const { error } = await supabase
        .from("tables")
        .update({ qr_code: qrCode })
        .eq("id", tableId);

      if (error) throw error;
      return qrCode;
    },
    onSuccess: () => {
      queryClient.refetchQueries({ queryKey: ["tables"] });
      toast({ title: "QR Code gerado!" });
    },
  });
}

export function useRotateTableToken() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (tableId: string) => {
      const { data: newToken, error } = await supabase.rpc("rotate_table_public_token", {
        _table_id: tableId,
      });
      if (error) throw error;

      const qrCode = buildTableQrUrl(newToken as string);
      const { error: updError } = await supabase
        .from("tables")
        .update({ qr_code: qrCode })
        .eq("id", tableId);
      if (updError) throw updError;

      return qrCode;
    },
    onSuccess: () => {
      queryClient.refetchQueries({ queryKey: ["tables"] });
      toast({
        title: "QR Code renovado",
        description: "O QR Code anterior deixou de funcionar. Imprima o novo.",
      });
    },
    onError: (error: Error) => {
      toast({ title: "Erro ao renovar QR Code", description: error.message, variant: "destructive" });
    },
  });
}

