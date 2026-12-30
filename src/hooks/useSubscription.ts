import { useState, useCallback } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useToast } from "@/hooks/use-toast";
import { SubscriptionTier, SUBSCRIPTION_TIERS } from "@/lib/subscription-tiers";

/**
 * Actions-only hook for subscription operations.
 * Subscription STATE lives exclusively in AuthContext (useAuth).
 * This hook only exposes checkout / portal actions.
 */
export function useSubscription() {
  const [isLoading, setIsLoading] = useState(false);
  const { toast } = useToast();

  const createCheckout = useCallback(async (tier: SubscriptionTier, extraUnits = 0, cpfCnpj?: string): Promise<string | null> => {
    setIsLoading(true);
    try {
      const { data, error } = await supabase.functions.invoke('asaas-checkout', {
        body: { tier, extraUnits, cpfCnpj }
      });

      if (error) {
        let serverMsg = error.message || 'Erro ao criar assinatura no Asaas';
        try {
          const ctx = (error as { context?: Response }).context;
          if (ctx && typeof ctx.json === 'function') {
            const errBody = await ctx.json();
            if (errBody?.error) serverMsg = errBody.error;
          }
        } catch {
          // ignore parse error
        }
        throw new Error(serverMsg);
      }

      if (data?.error) {
        if (data?.hasActiveSubscription) {
          toast({
            title: "Assinatura ativa",
            description: "Você já possui uma assinatura ativa.",
          });
          return null;
        }
        throw new Error(data.error);
      }

      return data.url;
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Erro desconhecido';
      toast({
        title: "Erro no checkout",
        description: message,
        variant: "destructive"
      });
      return null;
    } finally {
      setIsLoading(false);
    }
  }, [toast]);

  const openCustomerPortal = useCallback(async (): Promise<void> => {
    setIsLoading(true);
    try {
      const { data, error } = await supabase.functions.invoke('customer-portal');

      if (error) {
        throw new Error(error.message || 'Erro ao abrir portal');
      }

      if (data?.isManualOverride) {
        toast({
          title: "Acesso manual",
          description: data.error || "Seu acesso foi concedido manualmente pela equipe. Entre em contato para alterações.",
        });
        return;
      }

      if (data?.error) {
        throw new Error(data.error);
      }

      if (data.url) {
        window.open(data.url, '_blank');
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Erro desconhecido';
      toast({
        title: "Erro",
        description: message,
        variant: "destructive"
      });
    } finally {
      setIsLoading(false);
    }
  }, [toast]);

  const startCheckout = useCallback(async (tier: SubscriptionTier, cpfCnpj?: string): Promise<void> => {
    const config = SUBSCRIPTION_TIERS[tier];
    if (!config) {
      toast({
        title: "Erro",
        description: "Plano não encontrado",
        variant: "destructive"
      });
      return;
    }

    const url = await createCheckout(tier, 0, cpfCnpj);
    if (url) {
      window.open(url, '_blank');
    }
  }, [createCheckout, toast]);

  const cancelSubscription = useCallback(async (): Promise<boolean> => {
    setIsLoading(true);
    try {
      const { data, error } = await supabase.functions.invoke('customer-portal', {
        body: { action: 'cancel' },
      });

      if (error) {
        let serverMsg = error.message || 'Erro ao cancelar assinatura';
        try {
          const ctx = (error as { context?: Response }).context;
          if (ctx && typeof ctx.json === 'function') {
            const errBody = await ctx.json();
            if (errBody?.error) serverMsg = errBody.error;
          }
        } catch {
          // ignore
        }
        throw new Error(serverMsg);
      }

      if (data?.error) {
        toast({
          title: "Aviso",
          description: data.error,
          variant: data?.isManualOverride ? "default" : "destructive",
        });
        return false;
      }

      toast({
        title: "Assinatura cancelada",
        description: data?.message || "Renovação cancelada. Seu acesso segue liberado até o fim do período atual.",
      });
      return true;
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Erro desconhecido';
      toast({
        title: "Erro ao cancelar",
        description: message,
        variant: "destructive",
      });
      return false;
    } finally {
      setIsLoading(false);
    }
  }, [toast]);

  return {
    isLoading,
    createCheckout,
    openCustomerPortal,
    cancelSubscription,
    startCheckout
  };
}
