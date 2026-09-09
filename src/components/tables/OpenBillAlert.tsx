import { AlertCircle } from "lucide-react";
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
import { OPEN_BILL_MESSAGE } from "@/hooks/useTables";

/**
 * Alert shown when releasing a table is blocked by an open bill.
 * "Ver conta" closes the alert and opens the real bill panel for THIS table.
 * When there is no way to open the bill, the action is not rendered as a
 * dead button — only "Fechar" is offered.
 */
export function OpenBillAlert({
  open,
  onOpenChange,
  tableNumber,
  activeOrdersCount,
  activeOrdersTotal,
  onViewBill,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  tableNumber: number;
  activeOrdersCount: number;
  activeOrdersTotal: number;
  onViewBill?: () => void;
}) {
  const canViewBill = typeof onViewBill === "function";

  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle className="flex items-center gap-2">
            <AlertCircle className="h-5 w-5 text-destructive" />
            Mesa {tableNumber} com conta aberta
          </AlertDialogTitle>
          <AlertDialogDescription asChild>
            <div className="space-y-2">
              <p>{OPEN_BILL_MESSAGE}</p>
              {activeOrdersCount > 0 && (
                <div className="rounded-lg bg-destructive/10 border border-destructive/30 px-3 py-2 text-sm text-destructive">
                  {activeOrdersCount} pedido{activeOrdersCount > 1 ? "s" : ""} ativo
                  {activeOrdersCount > 1 ? "s" : ""} — Total:{" "}
                  <strong>R$ {activeOrdersTotal.toFixed(2)}</strong>
                </div>
              )}
            </div>
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Fechar</AlertDialogCancel>
          {canViewBill && (
            <AlertDialogAction
              onClick={() => {
                onOpenChange(false);
                onViewBill?.();
              }}
            >
              Ver conta
            </AlertDialogAction>
          )}
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
