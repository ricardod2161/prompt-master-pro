import { useState, useMemo, memo, useCallback, useEffect } from "react";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetFooter,
} from "@/components/ui/sheet";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Separator } from "@/components/ui/separator";
import { Checkbox } from "@/components/ui/checkbox";
import { toast } from "sonner";
import {
  Users,
  Receipt,
  DollarSign,
  Phone,
  CheckCircle2,
  Loader2,
  PartyPopper,
  Minus,
  Plus,
  User,
  Clock,
  CreditCard,
  Banknote,
  QrCode,
  AlertCircle,
} from "lucide-react";
import { cn } from "@/lib/utils";
import type { Tables } from "@/integrations/supabase/types";
import { useSplitBill, type SplitMethod, type StaffPaymentMethod } from "@/hooks/useSplitBill";
import { FEATURE_AVAILABILITY } from "@/lib/feature-availability";
import {
  formatBRLFromCents,
  parseCentInput,
  formatCentInput,
  hasDirectUnitPix,
  toCents,
} from "@/lib/split-bill-math";
import { PixPaymentCard } from "./PixPaymentCard";

type OrderWithItems = Tables<"orders"> & {
  order_items: Tables<"order_items">[];
};

interface SplitBillSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  orders: OrderWithItems[];
  billTotal: number;
  tableToken: string;
  staffTableId?: string;
  unitId: string | undefined;
  tableNumber: number;
  onBillFullyPaid: () => void;
  pixConfig?: {
    pix_key: string;
    pix_merchant_name: string | null;
    pix_merchant_city: string | null;
  } | null;
}

const SplitMethodButton = memo(function SplitMethodButton({
  icon: Icon,
  label,
  isActive,
  onClick,
}: {
  method: SplitMethod;
  icon: React.ElementType;
  label: string;
  isActive: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={isActive}
      className={cn(
        "flex-1 min-w-0 flex flex-col items-center gap-1.5 p-3 rounded-xl border-2 transition-all duration-200",
        isActive
          ? "border-primary bg-primary/10 text-primary"
          : "border-border/50 bg-background/50 text-muted-foreground hover:border-border hover:bg-muted/30",
      )}
    >
      <Icon className="h-5 w-5 shrink-0" />
      <span className="text-xs font-medium truncate">{label}</span>
    </button>
  );
});

const OrderSelectionCard = memo(function OrderSelectionCard({
  order,
  isSelected,
  isCovered,
  onToggle,
}: {
  order: OrderWithItems;
  isSelected: boolean;
  isCovered: boolean;
  onToggle: () => void;
}) {
  const formattedPrice = useMemo(() => formatBRLFromCents(toCents(order.total_price)), [order.total_price]);

  return (
    <button
      type="button"
      onClick={onToggle}
      disabled={isCovered}
      className={cn(
        "w-full flex items-center justify-between gap-2 p-3.5 rounded-xl border-2 transition-all duration-200 text-left",
        isCovered
          ? "border-border/30 bg-muted/40 opacity-60 cursor-not-allowed"
          : isSelected
            ? "border-primary bg-primary/10"
            : "border-border/30 bg-background/50 hover:border-border",
      )}
    >
      <div className="flex items-center gap-3 min-w-0">
        <Checkbox checked={isSelected || isCovered} disabled={isCovered} className="pointer-events-none shrink-0" />
        <div className="min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="font-semibold text-sm">Pedido #{order.order_number}</span>
            {isCovered && (
              <Badge variant="secondary" className="text-[10px]">
                Já registrado
              </Badge>
            )}
          </div>
          <p className="text-xs text-muted-foreground">
            {order.order_items.length} {order.order_items.length === 1 ? "item" : "itens"}
          </p>
        </div>
      </div>
      <span className={cn("font-bold text-sm shrink-0", isSelected && !isCovered && "text-primary")}>
        {formattedPrice}
      </span>
    </button>
  );
});

const STAFF_METHODS: Array<{ id: StaffPaymentMethod; label: string; icon: React.ElementType }> = [
  { id: "pix", label: "Pix", icon: QrCode },
  { id: "cash", label: "Dinheiro", icon: Banknote },
  { id: "credit", label: "Crédito", icon: CreditCard },
  { id: "debit", label: "Débito", icon: CreditCard },
];

export const SplitBillSheet = memo(function SplitBillSheet({
  open,
  onOpenChange,
  orders,
  billTotal,
  tableToken,
  staffTableId,
  unitId,
  tableNumber,
  onBillFullyPaid,
  pixConfig,
}: SplitBillSheetProps) {
  const isStaffMode = Boolean(staffTableId);
  const directPixAvailable = FEATURE_AVAILABILITY.tableDirectPixSplit && hasDirectUnitPix(pixConfig);

  const [customerName, setCustomerName] = useState("");
  const [phone, setPhone] = useState("");
  const [staffMethod, setStaffMethod] = useState<StaffPaymentMethod>("pix");

  const {
    splitMethod,
    setSplitMethod,
    peopleCount,
    setPeopleCount,
    customAmountCents,
    setCustomAmountCents,
    selectedOrderIds,
    coveredOrderIds,
    toggleOrderSelection,
    equalPlan,
    billTotalCents,
    totalPaidCents,
    totalPendingCents,
    remainingCents,
    paymentsCount,
    amountToPayCents,
    amountToPay,
    payments,
    payPartial,
    receiveStaffPartial,
    payingPartial,
    paymentSuccess,
    lastOutcome,
    resetSplitState,
  } = useSplitBill(tableToken, unitId, orders, billTotal, staffTableId);

  const handlePublicSubmit = useCallback(async () => {
    try {
      await payPartial(customerName, phone);
      toast.success("Solicitação registrada! Aguarde a conferência do caixa.");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Erro ao registrar pagamento");
    }
  }, [payPartial, customerName, phone]);

  const handleStaffSubmit = useCallback(async () => {
    try {
      const res = await receiveStaffPartial(staffMethod);
      toast.success(
        res.closed
          ? "Conta quitada e mesa liberada!"
          : `Recebimento de ${formatBRLFromCents(res.amountCents)} confirmado no caixa.`,
      );
      if (res.closed) {
        onOpenChange(false);
        onBillFullyPaid();
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Erro ao receber pagamento");
    }
  }, [receiveStaffPartial, staffMethod, onOpenChange, onBillFullyPaid]);

  useEffect(() => {
    if (!open) {
      setPhone("");
      setCustomerName("");
      setStaffMethod("pix");
      resetSplitState();
    }
  }, [open, resetSplitState]);

  const progressPct = billTotalCents > 0 ? Math.min(100, Math.round(((totalPaidCents + totalPendingCents) / billTotalCents) * 100)) : 0;

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="bottom"
        className="h-[92dvh] max-h-[92dvh] sm:h-[85dvh] sm:max-h-[85dvh] flex flex-col p-0 rounded-t-3xl overflow-hidden glass border-t border-border/50"
      >
        {/* Fixed Header — pr-12 avoids overlap with Radix close (X) button */}
        <SheetHeader className="px-5 py-4 pr-12 border-b border-border/30 flex-shrink-0 bg-background/80 backdrop-blur-sm">
          <SheetTitle className="flex items-center justify-between gap-2 min-w-0">
            <div className="flex items-center gap-3 min-w-0">
              <div className="h-9 w-9 rounded-full bg-primary/10 flex items-center justify-center shrink-0">
                <Users className="h-4 w-4 text-primary" />
              </div>
              <div className="text-left min-w-0">
                <span className="text-lg font-bold block truncate">Dividir Conta</span>
                <span className="text-xs text-muted-foreground font-normal block truncate">
                  Mesa {tableNumber} {isStaffMode ? "· Modo Caixa" : "· Pix Direto"}
                </span>
              </div>
            </div>
            {paymentsCount > 0 && (
              <Badge variant="secondary" className="font-bold rounded-full px-2.5 shrink-0 text-xs">
                {paymentsCount} {paymentsCount === 1 ? "parte" : "partes"}
              </Badge>
            )}
          </SheetTitle>
        </SheetHeader>

        {/* Scrollable Body */}
        <ScrollArea className="flex-1 min-h-0">
          <div className="px-5 py-4 space-y-5">
            {paymentSuccess ? (
              <div className="flex flex-col items-center justify-center py-10 px-4 text-center space-y-4">
                <div className="h-20 w-20 rounded-full bg-primary/15 flex items-center justify-center text-primary">
                  {lastOutcome?.closed ? (
                    <PartyPopper className="h-10 w-10" />
                  ) : lastOutcome?.staffConfirmed ? (
                    <CheckCircle2 className="h-10 w-10" />
                  ) : (
                    <Clock className="h-10 w-10" />
                  )}
                </div>
                <h3 className="text-xl font-bold">
                  {lastOutcome?.staffConfirmed ? "Recebimento confirmado" : "Solicitação enviada para conferência"}
                </h3>
                <p className="text-sm text-muted-foreground max-w-[300px]">
                  {lastOutcome?.staffConfirmed
                    ? `Valor de ${formatBRLFromCents(lastOutcome.amountCents)} registrado no caixa. Saldo restante: ${formatBRLFromCents(remainingCents)}.`
                    : `Registramos sua parte de ${formatBRLFromCents(lastOutcome?.amountCents ?? 0)} como pendente. A baixa é feita assim que o caixa confirmar o recebimento.`}
                </p>
                <div className="flex gap-2">
                  {remainingCents > 0 && (
                    <Button
                      variant="default"
                      onClick={() => resetSplitState()}
                      className="rounded-full"
                    >
                      Dividir restante ({formatBRLFromCents(remainingCents)})
                    </Button>
                  )}
                  <Button
                    variant="outline"
                    onClick={() => onOpenChange(false)}
                    className="rounded-full"
                  >
                    Fechar
                  </Button>
                </div>
              </div>
            ) : (
              <>
                {/* Payment progress */}
                {(totalPaidCents > 0 || totalPendingCents > 0) && (
                  <div className="glass rounded-2xl p-3.5 space-y-2.5 border border-primary/30">
                    <div className="flex items-center justify-between text-xs sm:text-sm">
                      <span className="text-muted-foreground">Confirmado</span>
                      <span className="font-bold text-primary">{formatBRLFromCents(totalPaidCents)}</span>
                    </div>
                    {totalPendingCents > 0 && (
                      <div className="flex items-center justify-between text-xs sm:text-sm">
                        <span className="text-amber-600 dark:text-amber-400">Aguardando conferência</span>
                        <span className="font-bold text-amber-600 dark:text-amber-400">
                          {formatBRLFromCents(totalPendingCents)}
                        </span>
                      </div>
                    )}
                    <div className="h-2 rounded-full bg-muted overflow-hidden">
                      <div className="h-full bg-primary transition-all duration-500" style={{ width: `${progressPct}%` }} />
                    </div>
                    <div className="flex items-center justify-between text-xs sm:text-sm">
                      <span className="text-muted-foreground">Saldo disponível para dividir</span>
                      <span className="font-bold">{formatBRLFromCents(remainingCents)}</span>
                    </div>
                  </div>
                )}

                {/* Existing payments list */}
                {payments.length > 0 && (
                  <div className="space-y-2">
                    <span className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">
                      Pagamentos registrados
                    </span>
                    <div className="space-y-1.5">
                      {payments.map((p) => (
                        <div
                          key={p.id}
                          className="flex items-center justify-between gap-2 text-xs rounded-lg border border-border/40 bg-background/60 px-3 py-2"
                        >
                          <div className="min-w-0">
                            <span className="font-medium truncate block">{p.customer_name || "Cliente"}</span>
                            <span className="text-[11px] text-muted-foreground uppercase">{p.payment_method || "pix"}</span>
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            <span className="font-bold">{formatBRLFromCents(toCents(Number(p.amount)))}</span>
                            <Badge
                              variant={p.status === "confirmed" ? "default" : p.status === "pending" ? "secondary" : "destructive"}
                              className="text-[10px]"
                            >
                              {p.status === "confirmed"
                                ? "Confirmado"
                                : p.status === "pending"
                                  ? "Pendente"
                                  : p.status === "rejected"
                                    ? "Rejeitado"
                                    : "Cancelado"}
                            </Badge>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Split method selector */}
                <div className="space-y-2.5">
                  <span className="text-sm font-semibold">Como deseja dividir?</span>
                  <div className="flex gap-2.5">
                    <SplitMethodButton
                      method="equal"
                      icon={Users}
                      label="Por Pessoas"
                      isActive={splitMethod === "equal"}
                      onClick={() => setSplitMethod("equal")}
                    />
                    <SplitMethodButton
                      method="by_order"
                      icon={Receipt}
                      label="Por Pedido"
                      isActive={splitMethod === "by_order"}
                      onClick={() => setSplitMethod("by_order")}
                    />
                    <SplitMethodButton
                      method="custom"
                      icon={DollarSign}
                      label="Valor"
                      isActive={splitMethod === "custom"}
                      onClick={() => setSplitMethod("custom")}
                    />
                  </div>
                </div>

                <Separator className="bg-border/30" />

                {/* Equal split */}
                {splitMethod === "equal" && (
                  <div className="space-y-3">
                    <span className="text-sm font-semibold block">Quantas pessoas na conta?</span>
                    <div className="flex items-center justify-center gap-6">
                      <Button
                        type="button"
                        variant="outline"
                        size="icon"
                        aria-label="Diminuir pessoas"
                        className="h-11 w-11 rounded-full"
                        onClick={() => setPeopleCount(Math.max(2, peopleCount - 1))}
                        disabled={peopleCount <= 2}
                      >
                        <Minus className="h-5 w-5" />
                      </Button>
                      <div className="flex items-center gap-2">
                        <span className="text-3xl font-bold">{peopleCount}</span>
                        <User className="h-5 w-5 text-muted-foreground" />
                      </div>
                      <Button
                        type="button"
                        variant="outline"
                        size="icon"
                        aria-label="Aumentar pessoas"
                        className="h-11 w-11 rounded-full"
                        onClick={() => setPeopleCount(Math.min(20, peopleCount + 1))}
                        disabled={peopleCount >= 20}
                      >
                        <Plus className="h-5 w-5" />
                      </Button>
                    </div>
                    <p className="text-xs text-muted-foreground text-center">
                      {equalPlan.remainingPeople === 1
                        ? `Última parte restante: ${formatBRLFromCents(equalPlan.nextCents)}`
                        : `${equalPlan.remainingPeople} partes restantes (${equalPlan.planCents.map(formatBRLFromCents).join(" + ")})`}
                    </p>
                  </div>
                )}

                {/* By order split */}
                {splitMethod === "by_order" && (
                  <div className="space-y-3">
                    <span className="text-sm font-semibold block">Selecione os pedidos para pagar</span>
                    <div className="space-y-2.5">
                      {orders.map((order) => (
                        <OrderSelectionCard
                          key={order.id}
                          order={order}
                          isSelected={selectedOrderIds.includes(order.id)}
                          isCovered={coveredOrderIds.has(order.id)}
                          onToggle={() => toggleOrderSelection(order.id)}
                        />
                      ))}
                    </div>
                  </div>
                )}

                {/* Custom amount in integer cents (pt-BR) */}
                {splitMethod === "custom" && (
                  <div className="space-y-3">
                    <label htmlFor="split-custom-amount" className="text-sm font-semibold block">
                      Quanto deseja pagar?
                    </label>
                    <div className="relative">
                      <span className="absolute left-4 top-1/2 -translate-y-1/2 text-muted-foreground font-semibold">
                        R$
                      </span>
                      <Input
                        id="split-custom-amount"
                        type="text"
                        inputMode="numeric"
                        placeholder="0,00"
                        aria-label="Valor da parte em reais"
                        value={formatCentInput(customAmountCents)}
                        onChange={(e) => setCustomAmountCents(parseCentInput(e.target.value, remainingCents))}
                        className="pl-12 h-13 text-xl font-bold rounded-xl bg-background/80 border-border/50"
                      />
                    </div>
                    <div className="flex items-center justify-between text-xs text-muted-foreground">
                      <span>Digite os centavos (ex.: 3000 = R$ 30,00)</span>
                      <button
                        type="button"
                        className="text-primary font-medium hover:underline"
                        onClick={() => setCustomAmountCents(remainingCents)}
                      >
                        Máx: {formatBRLFromCents(remainingCents)}
                      </button>
                    </div>
                  </div>
                )}

                {/* Direct Unit Pix QR (shown whenever unit has verified key + merchant name) */}
                {directPixAvailable && amountToPayCents > 0 && pixConfig && (
                  <PixPaymentCard
                    pixKey={pixConfig.pix_key}
                    merchantName={pixConfig.pix_merchant_name || "RESTAURANTE"}
                    merchantCity={pixConfig.pix_merchant_city || "BRASIL"}
                    amount={amountToPay}
                  />
                )}

                {/* Notice when unit Pix is not configured */}
                {!directPixAvailable && (
                  <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3.5 text-xs text-amber-700 dark:text-amber-300 flex gap-2.5 items-start">
                    <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                    <div>
                      {isStaffMode ? (
                        <>
                          <p className="font-semibold">Chave Pix da unidade não configurada</p>
                          <p className="mt-0.5 opacity-90">
                            Configure a chave Pix e o nome do recebedor em <strong>Configurações → Pix</strong> para liberar o QR Code aos clientes. Você já pode receber esta parte presencialmente abaixo.
                          </p>
                        </>
                      ) : (
                        <>
                          <p className="font-semibold">Pix direto indisponível nesta unidade</p>
                          <p className="mt-0.5 opacity-90">
                            Realize o pagamento da sua parte diretamente no caixa ou balcão.
                          </p>
                        </>
                      )}
                    </div>
                  </div>
                )}

                {/* Admin mode: presencial payment method selector */}
                {isStaffMode && remainingCents > 0 && (
                  <div className="space-y-2.5">
                    <span className="text-sm font-semibold block">Forma recebida no caixa (após conferência)</span>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                      {STAFF_METHODS.map(({ id, label, icon: Icon }) => (
                        <button
                          key={id}
                          type="button"
                          onClick={() => setStaffMethod(id)}
                          aria-pressed={staffMethod === id}
                          className={cn(
                            "flex items-center justify-center gap-1.5 py-2.5 px-3 rounded-xl border-2 text-xs font-semibold transition-all",
                            staffMethod === id
                              ? "border-primary bg-primary/10 text-primary"
                              : "border-border/50 bg-background/60 text-muted-foreground hover:border-border",
                          )}
                        >
                          <Icon className="h-4 w-4 shrink-0" />
                          <span>{label}</span>
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {/* Public QR mode: optional identification (no mandatory WhatsApp/phone) */}
                {!isStaffMode && directPixAvailable && remainingCents > 0 && (
                  <div className="glass rounded-2xl p-3.5 space-y-2.5 border border-border/50">
                    <span className="text-xs font-semibold text-muted-foreground block">
                      Identificação para o caixa (opcional)
                    </span>
                    <div className="relative">
                      <User className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                      <Input
                        placeholder="Seu nome (opcional)"
                        type="text"
                        value={customerName}
                        onChange={(e) => setCustomerName(e.target.value)}
                        className="pl-10 h-11 rounded-xl bg-background/80 border-border/50"
                      />
                    </div>
                    <div className="relative">
                      <Phone className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                      <Input
                        placeholder="Telefone com DDD (opcional)"
                        type="tel"
                        value={phone}
                        onChange={(e) => setPhone(e.target.value)}
                        className="pl-10 h-11 rounded-xl bg-background/80 border-border/50"
                      />
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        </ScrollArea>

        {/* Fixed Footer */}
        {!paymentSuccess && (
          <SheetFooter className="flex-shrink-0 px-5 py-4 border-t border-border/30 bg-background/90 backdrop-blur-sm pb-safe">
            <div className="w-full space-y-3">
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs sm:text-sm text-muted-foreground">
                  <span>Total da conta</span>
                  <span>{formatBRLFromCents(billTotalCents)}</span>
                </div>
                {totalPaidCents > 0 && (
                  <div className="flex items-center justify-between text-xs sm:text-sm text-muted-foreground">
                    <span>Já confirmado</span>
                    <span className="text-primary">-{formatBRLFromCents(totalPaidCents)}</span>
                  </div>
                )}
                <Separator className="bg-border/30" />
                <div className="flex items-center justify-between text-lg font-bold">
                  <span>Esta Parte</span>
                  <span className="text-primary">{formatBRLFromCents(amountToPayCents)}</span>
                </div>
              </div>

              {isStaffMode ? (
                <Button
                  type="button"
                  className="w-full h-12 text-sm sm:text-base font-bold rounded-xl"
                  onClick={handleStaffSubmit}
                  disabled={payingPartial || amountToPayCents <= 0 || remainingCents <= 0}
                >
                  {payingPartial ? (
                    <>
                      <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                      Registrando...
                    </>
                  ) : (
                    <>
                      <CheckCircle2 className="h-4 w-4 mr-2" />
                      Receber {formatBRLFromCents(amountToPayCents)} no Caixa
                    </>
                  )}
                </Button>
              ) : directPixAvailable ? (
                <Button
                  type="button"
                  className="w-full h-12 text-sm sm:text-base font-bold rounded-xl"
                  onClick={handlePublicSubmit}
                  disabled={payingPartial || amountToPayCents <= 0 || remainingCents <= 0}
                >
                  {payingPartial ? (
                    <>
                      <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                      Enviando...
                    </>
                  ) : (
                    <>
                      <CheckCircle2 className="h-4 w-4 mr-2" />
                      Já paguei / enviar para confirmação
                    </>
                  )}
                </Button>
              ) : (
                <div className="w-full rounded-xl border border-border/40 bg-muted/40 px-4 py-3 text-center text-xs sm:text-sm text-muted-foreground">
                  Pague sua parte de <strong className="text-foreground">{formatBRLFromCents(amountToPayCents)}</strong> diretamente no caixa ou balcão.
                </div>
              )}
            </div>
          </SheetFooter>
        )}
      </SheetContent>
    </Sheet>
  );
});
