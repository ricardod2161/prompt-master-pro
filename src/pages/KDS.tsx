import { useEffect, useMemo, useRef, useState } from "react";
import { Clock, ChefHat, CheckCircle, AlertTriangle, Play, Bell, BellOff, Truck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card3D, Card3DContent, Card3DHeader, Card3DTitle } from "@/components/ui/card-3d";
import { Badge } from "@/components/ui/badge";
import { ScrollArea } from "@/components/ui/scroll-area";
import { useOrders, useUpdateOrderStatus, useUpdateKitchenStatus, type Order, type KitchenStatus } from "@/hooks/useOrders";
import { useOrderNotification } from "@/hooks/useOrderNotification";
import { LoadingSkeleton } from "@/components/shared/LoadingSkeleton";
import { ChannelBadge } from "@/components/shared/StatusBadge";
import { cn } from "@/lib/utils";
import { formatDistanceToNow } from "date-fns";
import { ptBR } from "date-fns/locale";

interface OrderWithKitchen extends Order {
  allReady?: boolean;
  readyCount?: number;
  totalItemsCount?: number;
}

function getWaitTime(createdAt: string, nowMs: number): { minutes: number; label: string; isLate: boolean } {
  const created = new Date(createdAt);
  const minutes = Math.max(0, Math.floor((nowMs - created.getTime()) / 60000));
  const isLate = minutes > 15;
  const label = formatDistanceToNow(created, { locale: ptBR, addSuffix: false });
  return { minutes, label, isLate };
}

function playBeep() {
  try {
    const audioCtx = new (window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext)();
    const oscillator = audioCtx.createOscillator();
    const gainNode = audioCtx.createGain();
    oscillator.connect(gainNode);
    gainNode.connect(audioCtx.destination);
    oscillator.type = "sine";
    oscillator.frequency.value = 880;
    gainNode.gain.setValueAtTime(0.4, audioCtx.currentTime);
    gainNode.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + 0.4);
    oscillator.start(audioCtx.currentTime);
    oscillator.stop(audioCtx.currentTime + 0.4);
  } catch {
    // AudioContext not supported or blocked — silently ignore
  }
}

function KDSOrderCard({
  order,
  nowMs,
  isBusy,
  onStartPreparing,
  onMarkReady,
  onMarkDelivered,
  onUpdateItem,
}: {
  order: OrderWithKitchen;
  nowMs: number;
  isBusy: boolean;
  onStartPreparing: () => void;
  onMarkReady: () => void;
  onMarkDelivered: () => void;
  onUpdateItem: (itemId: string, status: KitchenStatus) => void;
}) {
  const waitTime = getWaitTime(order.created_at, nowMs);

  return (
    <Card3D
      variant="subtle"
      className={cn(
        "transition-all",
        waitTime.isLate && order.status === "pending" && "border-destructive glow-error animate-pulse-glow"
      )}
    >
      <Card3DHeader className="pb-2">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-2 min-w-0">
            <Card3DTitle className="text-lg">#{order.order_number}</Card3DTitle>
            {order.channel === "table" && order.table?.number != null && (
              <Badge variant="outline" className="text-xs font-semibold border-primary/40 text-primary">
                Mesa {order.table.number}
              </Badge>
            )}
          </div>
          <ChannelBadge channel={order.channel} />
        </div>
        <div className={cn(
          "flex items-center gap-1 text-xs mt-1",
          waitTime.isLate ? "text-destructive font-medium" : "text-muted-foreground"
        )}>
          {waitTime.isLate && <AlertTriangle className="h-3 w-3 shrink-0" />}
          <Clock className="h-3 w-3 shrink-0" />
          <span>{waitTime.label}</span>
        </div>
      </Card3DHeader>
      <Card3DContent className="space-y-3">
        <div className="space-y-2">
          {order.order_items?.map((item) => (
            <div
              key={item.id}
              className={cn(
                "flex items-center justify-between gap-2 p-2.5 rounded-lg transition-colors",
                item.kitchen_status === "ready" && "bg-status-success/10 border border-status-success/20",
                item.kitchen_status === "preparing" && "bg-status-info/10 border border-status-info/20",
                !item.kitchen_status && "bg-muted/50"
              )}
            >
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2">
                  <span className="font-bold text-primary shrink-0">{item.quantity}x</span>
                  <span className="font-medium break-words">{item.product_name}</span>
                </div>
                {item.variation_name && !item.product_name.includes(item.variation_name) && (
                  <p className="text-sm font-semibold mt-1 whitespace-normal">{item.variation_name}</p>
                )}
                {item.notes && (
                  <p className="text-xs text-muted-foreground mt-1">📝 {item.notes}</p>
                )}
              </div>
              {order.status === "preparing" && item.kitchen_status !== "ready" && (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  disabled={isBusy}
                  aria-label={`Marcar item ${item.product_name} como pronto`}
                  title="Marcar item como pronto"
                  className="text-status-success hover:bg-status-success/10 shrink-0"
                  onClick={() => onUpdateItem(item.id, "ready")}
                >
                  <CheckCircle className="h-4 w-4" />
                </Button>
              )}
            </div>
          ))}
        </div>

        {order.notes && (
          <div className="p-3 bg-muted/50 rounded-lg text-sm border border-border/50 break-words">
            📋 {order.notes}
          </div>
        )}

        {order.customer_name && (
          <p className="text-sm text-muted-foreground truncate">👤 {order.customer_name}</p>
        )}

        {order.status === "pending" && (
          <Button
            type="button"
            disabled={isBusy}
            className="w-full gradient-info text-white hover-lift"
            onClick={onStartPreparing}
          >
            <Play className="h-4 w-4 mr-2" />
            Iniciar Preparo
          </Button>
        )}

        {order.status === "preparing" && (
          <Button
            type="button"
            disabled={isBusy}
            variant={order.allReady ? "default" : "outline"}
            className={cn(
              "w-full hover-lift",
              order.allReady
                ? "gradient-success text-white animate-glow-pulse"
                : "border-status-success/40 text-status-success hover:bg-status-success/10"
            )}
            onClick={onMarkReady}
          >
            <CheckCircle className="h-4 w-4 mr-2" />
            {order.allReady
              ? "Marcar como Pronto"
              : `Pronto (${order.readyCount ?? 0}/${order.totalItemsCount ?? 0})`}
            {order.allReady && <Bell className="h-3 w-3 ml-2" />}
          </Button>
        )}

        {order.status === "ready" && (
          <Button
            type="button"
            disabled={isBusy}
            variant="outline"
            className="w-full border-primary/40 text-primary hover:bg-primary/10"
            onClick={onMarkDelivered}
          >
            <Truck className="h-4 w-4 mr-2" />
            Marcar como Entregue
          </Button>
        )}
      </Card3DContent>
    </Card3D>
  );
}

function KDSColumn({
  title,
  icon: Icon,
  orders,
  nowMs,
  isBusy,
  className,
  columnColor,
  onStartPreparing,
  onMarkReady,
  onMarkDelivered,
  onUpdateItem,
}: {
  title: string;
  icon: React.ElementType;
  orders: OrderWithKitchen[];
  nowMs: number;
  isBusy: boolean;
  className?: string;
  columnColor: "warning" | "info" | "success";
  onStartPreparing: (orderId: string) => void;
  onMarkReady: (orderId: string) => void;
  onMarkDelivered: (orderId: string) => void;
  onUpdateItem: (itemId: string, status: KitchenStatus) => void;
}) {
  const colorClasses = {
    warning: "bg-status-warning/5 border-status-warning/20",
    info: "bg-status-info/5 border-status-info/20",
    success: "bg-status-success/5 border-status-success/20",
  };
  const iconColorClasses = {
    warning: "text-status-warning bg-status-warning/10",
    info: "text-status-info bg-status-info/10",
    success: "text-status-success bg-status-success/10",
  };

  return (
    <div className={cn("flex flex-col min-h-0 min-w-0 rounded-xl p-4 border", colorClasses[columnColor], className)}>
      <div className="flex items-center gap-3 mb-4 px-1">
        <div className={cn("p-2 rounded-lg shrink-0", iconColorClasses[columnColor])}>
          <Icon className="h-5 w-5" />
        </div>
        <h2 className="font-semibold text-lg truncate">{title}</h2>
        <Badge variant="secondary" className="ml-auto shrink-0">{orders.length}</Badge>
      </div>
      <ScrollArea className="flex-1">
        <div className="space-y-3 pr-2">
          {orders.map((order, index) => (
            <div
              key={order.id}
              className="animate-fade-in-up"
              style={{ animationDelay: `${0.05 * index}s` }}
            >
              <KDSOrderCard
                order={order}
                nowMs={nowMs}
                isBusy={isBusy}
                onStartPreparing={() => onStartPreparing(order.id)}
                onMarkReady={() => onMarkReady(order.id)}
                onMarkDelivered={() => onMarkDelivered(order.id)}
                onUpdateItem={onUpdateItem}
              />
            </div>
          ))}
          {orders.length === 0 && (
            <div className="text-center text-muted-foreground py-12 text-sm">
              Nenhum pedido
            </div>
          )}
        </div>
      </ScrollArea>
    </div>
  );
}

export default function KDS() {
  const { data: orders, isLoading } = useOrders({ activeKitchenOrders: true });
  const updateOrderStatus = useUpdateOrderStatus();
  const updateKitchenStatus = useUpdateKitchenStatus();
  const sendNotification = useOrderNotification();
  const lastOrderCount = useRef(0);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [soundEnabled, setSoundEnabled] = useState(() => {
    const stored = localStorage.getItem("kds-sound-enabled");
    return stored === null ? true : stored === "true";
  });

  // Atualiza cronômetros de espera e alertas de atraso (> 15 min) a cada 30s
  useEffect(() => {
    const timer = setInterval(() => setNowMs(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);

  // Exibe TODOS os pedidos ativos até sua conclusão (sem limite arbitrário e sem corte de 24h)
  const { pending, preparing, ready } = useMemo(() => {
    if (!orders) return { pending: [], preparing: [], ready: [] };

    const withKitchenStatus: OrderWithKitchen[] = orders.map((order) => {
      const items = order.order_items ?? [];
      const readyCount = items.filter((item) => item.kitchen_status === "ready").length;
      return {
        ...order,
        readyCount,
        totalItemsCount: items.length,
        allReady: items.length === 0 || readyCount === items.length,
      };
    });

    return {
      pending: withKitchenStatus.filter((o) => o.status === "pending"),
      preparing: withKitchenStatus.filter((o) => o.status === "preparing"),
      ready: withKitchenStatus.filter((o) => o.status === "ready"),
    };
  }, [orders]);

  // Play Web Audio API beep on new pending orders
  useEffect(() => {
    if (pending.length > lastOrderCount.current && soundEnabled) {
      playBeep();
    }
    lastOrderCount.current = pending.length;
  }, [pending.length, soundEnabled]);

  const toggleSound = () => {
    setSoundEnabled((prev) => {
      const next = !prev;
      localStorage.setItem("kds-sound-enabled", String(next));
      return next;
    });
  };

  const handleStartPreparing = (orderId: string) => {
    updateOrderStatus.mutate({ orderId, status: "preparing" });
  };

  const handleMarkReady = (orderId: string) => {
    updateOrderStatus.mutate(
      { orderId, status: "ready" },
      {
        onSuccess: () => {
          sendNotification.mutate({ orderId, status: "ready" });
        },
      }
    );
  };

  const handleMarkDelivered = (orderId: string) => {
    updateOrderStatus.mutate({ orderId, status: "delivered" });
  };

  const handleUpdateItem = (itemId: string, status: KitchenStatus) => {
    updateKitchenStatus.mutate({ itemId, status });
  };

  const isBusy = updateOrderStatus.isPending || updateKitchenStatus.isPending;

  if (isLoading) {
    return (
      <div className="grid grid-cols-1 md:grid-cols-3 gap-6 md:h-[calc(100dvh-7.5rem)]">
        <LoadingSkeleton variant="card" count={3} />
        <LoadingSkeleton variant="card" count={3} />
        <LoadingSkeleton variant="card" count={3} />
      </div>
    );
  }

  return (
    <div className="md:h-[calc(100dvh-7.5rem)] flex flex-col gap-3 min-w-0">
      {/* Sound toggle */}
      <div className="flex justify-end">
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={toggleSound}
          className={cn(
            "gap-2",
            soundEnabled ? "text-primary" : "text-muted-foreground"
          )}
          title={soundEnabled ? "Desativar som" : "Ativar som"}
        >
          {soundEnabled ? <Bell className="h-4 w-4" /> : <BellOff className="h-4 w-4" />}
          {soundEnabled ? "Som ativo" : "Som desativado"}
        </Button>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-6 flex-1 min-h-0">
        <KDSColumn
          title="Pendentes"
          icon={Clock}
          orders={pending}
          nowMs={nowMs}
          isBusy={isBusy}
          columnColor="warning"
          onStartPreparing={handleStartPreparing}
          onMarkReady={handleMarkReady}
          onMarkDelivered={handleMarkDelivered}
          onUpdateItem={handleUpdateItem}
        />
        <KDSColumn
          title="Preparando"
          icon={ChefHat}
          orders={preparing}
          nowMs={nowMs}
          isBusy={isBusy}
          columnColor="info"
          onStartPreparing={handleStartPreparing}
          onMarkReady={handleMarkReady}
          onMarkDelivered={handleMarkDelivered}
          onUpdateItem={handleUpdateItem}
        />
        <KDSColumn
          title="Prontos"
          icon={CheckCircle}
          orders={ready}
          nowMs={nowMs}
          isBusy={isBusy}
          columnColor="success"
          onStartPreparing={handleStartPreparing}
          onMarkReady={handleMarkReady}
          onMarkDelivered={handleMarkDelivered}
          onUpdateItem={handleUpdateItem}
        />
      </div>
    </div>
  );
}
