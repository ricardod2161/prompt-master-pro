import { Check, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { SUBSCRIPTION_TIERS, SubscriptionTier } from "@/lib/subscription-tiers";

interface PlanComparisonTableProps {
  currentTier?: SubscriptionTier | null;
  isTrialing?: boolean;
}

const COMPARISON_ROWS: {
  label: string;
  starter: boolean | string;
  pro: boolean | string;
  enterprise: boolean | string;
}[] = [
  { label: "PDV completo", starter: true, pro: true, enterprise: true },
  { label: "Cardápio Digital", starter: true, pro: true, enterprise: true },
  { label: "KDS (Cozinha)", starter: true, pro: true, enterprise: true },
  { label: "Módulo Delivery", starter: false, pro: true, enterprise: true },
  { label: "Integração WhatsApp (em breve)", starter: false, pro: true, enterprise: true },
  { label: "Relatórios avançados", starter: false, pro: true, enterprise: true },
  { label: "Número de unidades", starter: "1", pro: "1", enterprise: "Até 5 (+R$ 79/unidade extra)" },
  { label: "Implantação", starter: "Guiada passo a passo", pro: "Assistida", enterprise: "Assistida em todas as unidades" },
  { label: "Suporte", starter: "24h, 1ª resposta imediata + humano em horário comercial", pro: "24h, 1ª resposta imediata + humano em horário comercial", enterprise: "24h com prioridade na fila + humano em horário comercial" },
];

export function PlanComparisonTable({ currentTier = null, isTrialing = false }: PlanComparisonTableProps) {
  const tiers = Object.entries(SUBSCRIPTION_TIERS) as [SubscriptionTier, (typeof SUBSCRIPTION_TIERS)[SubscriptionTier]][];

  return (
    <div className="overflow-x-auto rounded-2xl border bg-card">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b">
            <th className="text-left p-4 font-medium text-muted-foreground w-1/2">Funcionalidade</th>
            {tiers.map(([tier, config]) => {
              const isCurrentPlan = currentTier === tier;
              return (
                <th key={tier} className={cn(
                  "p-4 text-center font-semibold",
                  isCurrentPlan && "bg-primary/5 text-primary"
                )}>
                  <div className="flex flex-col items-center gap-1">
                    <span>{config.name}</span>
                    {isCurrentPlan && (
                      <span className="text-xs font-normal px-2 py-0.5 rounded-full bg-primary/10 text-primary">
                        {isTrialing ? "Trial ativo" : "Seu plano"}
                      </span>
                    )}
                    <span className="text-xs font-normal text-muted-foreground">R$ {config.price}/mês</span>
                  </div>
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {COMPARISON_ROWS.map((row, i) => (
            <tr key={i} className={cn("border-b last:border-0", i % 2 === 0 && "bg-muted/20")}>
              <td className="p-4 font-medium">{row.label}</td>
              {(["starter", "pro", "enterprise"] as const).map((tier) => {
                const isCurrentPlan = currentTier === tier;
                const val = row[tier];
                return (
                  <td key={tier} className={cn("p-4 text-center", isCurrentPlan && "bg-primary/5")}>
                    {val === true ? (
                      <Check className="h-5 w-5 text-green-500 mx-auto" />
                    ) : val === false ? (
                      <X className="h-4 w-4 text-muted-foreground/40 mx-auto" />
                    ) : (
                      <span className="text-muted-foreground text-xs">{val}</span>
                    )}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
