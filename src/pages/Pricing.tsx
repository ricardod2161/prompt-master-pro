import { useState } from "react";
import { Sparkles, RefreshCw, Shield, HeadphonesIcon, CreditCard, HelpCircle, Mail } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { useAuth } from "@/contexts/AuthContext";
import { useSubscription } from "@/hooks/useSubscription";
import { PricingCard } from "@/components/subscription/PricingCard";
import { PlanComparisonTable } from "@/components/subscription/PlanComparisonTable";
import { SubscriptionBadge } from "@/components/subscription/SubscriptionBadge";
import { PageHeader } from "@/components/shared/PageHeader";
import { SUBSCRIPTION_TIERS, SubscriptionTier } from "@/lib/subscription-tiers";
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";

const faqItems = [
  {
    question: "Posso trocar de plano depois?",
    answer: "Sim! Você pode fazer upgrade ou downgrade a qualquer momento através do portal de assinatura. O valor será ajustado proporcionalmente ao tempo restante do seu plano atual."
  },
  {
    question: "Como funciona o período de teste?",
    answer: "Novas contas recebem 30 dias de teste grátis a partir do cadastro. Durante esse período, você tem acesso completo às funcionalidades. Para contas que já utilizaram o teste, a cobrança inicia na contratação."
  },
  {
    question: "Quais formas de pagamento são aceitas?",
    answer: "Aceitamos Pix, Cartão de Crédito e Boleto Bancário. Todos os pagamentos e assinaturas são processados de forma segura pelo Asaas."
  },
  {
    question: "Posso cancelar a qualquer momento?",
    answer: "Sim! Não há fidelidade ou multa. Você pode cancelar sua assinatura quando quiser através do portal de assinatura. Seu acesso continuará até o fim do período pago."
  },
  {
    question: "O que acontece se eu exceder os limites do meu plano?",
    answer: "Você receberá uma notificação antes de atingir os limites. Quando necessário, oferecemos a opção de fazer upgrade para um plano maior sem perder nenhum dado."
  }
];

export default function Pricing() {
  const { subscription, isSubscriptionLoading, checkSubscription } = useAuth();
  const { isLoading, startCheckout, openCustomerPortal, cancelSubscription } = useSubscription();
  const [selectedTier, setSelectedTier] = useState<SubscriptionTier | null>(null);
  const [cpfCnpj, setCpfCnpj] = useState("");
  const [docError, setDocError] = useState<string | null>(null);
  const [cancelOpen, setCancelOpen] = useState(false);

  const tiers = Object.entries(SUBSCRIPTION_TIERS) as [SubscriptionTier, typeof SUBSCRIPTION_TIERS[SubscriptionTier]][];

  const handleRequestSubscribe = (tier: SubscriptionTier) => {
    setDocError(null);
    setSelectedTier(tier);
  };

  const handleConfirmSubscribe = async () => {
    if (!selectedTier) return;
    const digits = cpfCnpj.replace(/\D/g, "");
    if (digits.length !== 11 && digits.length !== 14) {
      setDocError("Informe um CPF (11 dígitos) ou CNPJ (14 dígitos) válido.");
      return;
    }
    setDocError(null);
    const tierToStart = selectedTier;
    await startCheckout(tierToStart, digits);
    setSelectedTier(null);
  };

  return (
    <div className="min-h-full">
      {/* Header Section */}
      <div className="relative overflow-hidden rounded-2xl bg-gradient-to-br from-muted/50 via-background to-muted/30 border mb-8">
        {/* Background Pattern */}
        <div className="absolute inset-0 bg-[radial-gradient(circle_at_center,hsl(var(--primary)/0.08)_0%,transparent_70%)]" />
        <div className="absolute inset-0 bg-[radial-gradient(circle_at_top_right,hsl(var(--primary)/0.05)_0%,transparent_50%)]" />
        
        <div className="relative px-6 py-10 sm:py-12">
          <div className="text-center animate-fade-in-up">
            <div className="mb-4 inline-flex items-center gap-2 rounded-full bg-primary/10 px-4 py-1.5 text-sm font-medium text-primary">
              <Sparkles className="h-4 w-4" />
              Planos e Preços
            </div>
            
            <h1 className="mb-4 text-2xl font-extrabold tracking-tight sm:text-3xl lg:text-4xl">
              Escolha o Plano Ideal para seu{" "}
              <span className="bg-gradient-to-r from-primary to-primary/60 bg-clip-text text-transparent">
                Restaurante
              </span>
            </h1>
            
            <p className="mx-auto max-w-2xl text-sm sm:text-base text-muted-foreground">
              30 dias grátis para novas contas. Sem fidelidade. Cancele quando quiser.
            </p>

            {/* Current Subscription Status */}
            <div className="mt-6 flex flex-col sm:flex-row items-center justify-center gap-3">
              <span className="text-sm text-muted-foreground">Seu plano atual:</span>
              <SubscriptionBadge 
                tier={subscription.tier} 
                subscriptionEnd={subscription.subscriptionEnd}
                isTrialing={subscription.isTrialing}
                trialEnd={subscription.trialEnd}
              />
              <Button 
                variant="ghost" 
                size="sm" 
                className="gap-1.5"
                onClick={checkSubscription}
                disabled={isSubscriptionLoading}
              >
                <RefreshCw className={`h-3.5 w-3.5 ${isSubscriptionLoading ? 'animate-spin' : ''}`} />
                Atualizar
              </Button>
              {subscription.hasAsaasSubscription && !subscription.isManualOverride && !subscription.inheritedFromUnitOwner && !subscription.cancelAtPeriodEnd && (
                <Button
                  variant="outline"
                  size="sm"
                  className="text-destructive border-destructive/30 hover:bg-destructive/10"
                  onClick={() => setCancelOpen(true)}
                  disabled={isLoading}
                >
                  Cancelar assinatura
                </Button>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Pricing Cards */}
      <div className="grid gap-6 sm:gap-8 md:grid-cols-2 lg:grid-cols-3 mb-12">
        {tiers.map(([tier, config], index) => (
          <PricingCard
            key={tier}
            tier={tier}
            config={config}
            currentTier={subscription.tier}
            isLoading={isLoading}
            onSubscribe={handleRequestSubscribe}
            onManage={openCustomerPortal}
            index={index}
            isTrialing={subscription.isTrialing}
            isManualOverride={subscription.isManualOverride}
          />
        ))}
      </div>

      {/* Comparison Table */}
      <div className="mb-12 animate-fade-in-up">
        <div className="text-center mb-6">
          <h2 className="text-xl sm:text-2xl font-bold">Comparativo de Planos</h2>
          <p className="text-muted-foreground text-sm mt-1">Veja tudo que cada plano oferece</p>
        </div>
        <PlanComparisonTable currentTier={subscription.tier} isTrialing={subscription.isTrialing} />
      </div>

      {/* Trust Badges */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-6 sm:gap-8 mb-12">
        <div className="flex flex-col items-center text-center p-6 rounded-xl bg-muted/30 border animate-fade-in-up animate-stagger-1">
          <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-primary/10">
            <Shield className="h-6 w-6 text-primary" />
          </div>
          <h3 className="font-semibold mb-1">Dados Protegidos</h3>
          <p className="text-sm text-muted-foreground">Conexão protegida via HTTPS/TLS e isolamento de dados por restaurante</p>
        </div>
        
        <div className="flex flex-col items-center text-center p-6 rounded-xl bg-muted/30 border animate-fade-in-up animate-stagger-2">
          <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-primary/10">
            <HeadphonesIcon className="h-6 w-6 text-primary" />
          </div>
          <h3 className="font-semibold mb-1">Suporte Humanizado</h3>
          <p className="text-sm text-muted-foreground">Equipe brasileira pronta para ajudar seu negócio</p>
        </div>
        
        <div className="flex flex-col items-center text-center p-6 rounded-xl bg-muted/30 border animate-fade-in-up animate-stagger-3">
          <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-primary/10">
            <CreditCard className="h-6 w-6 text-primary" />
          </div>
          <h3 className="font-semibold mb-1">Sem Surpresas</h3>
          <p className="text-sm text-muted-foreground">Preços transparentes, sem taxas escondidas</p>
        </div>
      </div>

      {/* FAQ Section */}
      <div className="mb-12">
        <div className="text-center mb-8">
          <div className="inline-flex items-center gap-2 mb-3 text-primary">
            <HelpCircle className="h-5 w-5" />
            <span className="text-sm font-medium">Perguntas Frequentes</span>
          </div>
          <h2 className="text-xl sm:text-2xl font-bold">
            Tire suas Dúvidas
          </h2>
        </div>
        
        <div className="mx-auto max-w-2xl">
          <Accordion type="single" collapsible className="w-full">
            {faqItems.map((item, index) => (
              <AccordionItem 
                key={index} 
                value={`item-${index}`}
                className="border rounded-lg mb-3 px-4 bg-card"
              >
                <AccordionTrigger className="text-left hover:no-underline py-4">
                  <span className="font-medium">{item.question}</span>
                </AccordionTrigger>
                <AccordionContent className="text-muted-foreground pb-4">
                  {item.answer}
                </AccordionContent>
              </AccordionItem>
            ))}
          </Accordion>
        </div>
      </div>

      {/* Final CTA */}
      <div className="text-center p-8 sm:p-12 rounded-2xl bg-gradient-to-br from-primary/5 via-primary/10 to-primary/5 border animate-fade-in-up">
        <h2 className="text-xl sm:text-2xl font-bold mb-3">
          Ainda tem dúvidas?
        </h2>
        <p className="text-muted-foreground mb-6 max-w-lg mx-auto">
          Nossa equipe está pronta para ajudar você a escolher o melhor plano para seu restaurante.
        </p>
        <a href="mailto:ricardodelima1988@gmail.com">
          <Button size="lg" className="gap-2">
            <Mail className="h-5 w-5" />
            Falar com o suporte
          </Button>
        </a>
      </div>

      {/* CPF/CNPJ Dialog for Asaas Checkout */}
      <Dialog open={!!selectedTier} onOpenChange={(open) => { if (!open) setSelectedTier(null); }}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Confirmar assinatura</DialogTitle>
            <DialogDescription>
              Informe seu CPF ou CNPJ para gerar sua assinatura segura pelo Asaas (Pix, Cartão ou Boleto). Novas contas em período de teste só têm a primeira cobrança ao fim dos 30 dias do cadastro.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2 py-2">
            <Label htmlFor="asaas-cpf-cnpj">CPF ou CNPJ</Label>
            <Input
              id="asaas-cpf-cnpj"
              name="cpfCnpj"
              placeholder="000.000.000-00 ou 00.000.000/0001-00"
              value={cpfCnpj}
              onChange={(e) => {
                setCpfCnpj(e.target.value);
                if (docError) setDocError(null);
              }}
              onKeyDown={(e) => { if (e.key === "Enter") void handleConfirmSubscribe(); }}
              autoFocus
            />
            {docError && <p className="text-xs text-destructive">{docError}</p>}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setSelectedTier(null)} disabled={isLoading}>
              Cancelar
            </Button>
            <Button onClick={() => void handleConfirmSubscribe()} disabled={isLoading}>
              {isLoading ? "Gerando..." : "Continuar para o Asaas"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {/* Cancel Subscription Confirmation Dialog */}
      <AlertDialog open={cancelOpen} onOpenChange={setCancelOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Cancelar renovação da assinatura?</AlertDialogTitle>
            <AlertDialogDescription>
              Ao cancelar, a renovação automática no Asaas será encerrada sem multa. Conforme nossos Termos de Uso, seu acesso permanece liberado até o fim do período atual
              {subscription.subscriptionEnd
                ? ` (${new Date(subscription.subscriptionEnd).toLocaleDateString("pt-BR")})`
                : ""}
              .
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={isLoading}>Manter assinatura</AlertDialogCancel>
            <AlertDialogAction
              disabled={isLoading}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={async () => {
                const ok = await cancelSubscription();
                if (ok) await checkSubscription();
                setCancelOpen(false);
              }}
            >
              {isLoading ? "Cancelando..." : "Confirmar cancelamento"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
