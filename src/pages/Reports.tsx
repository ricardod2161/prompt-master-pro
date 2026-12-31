import { useState, useMemo } from "react";
import { format, subDays, startOfDay, endOfDay } from "date-fns";
import { formatBRL } from "@/lib/format";
import { ptBR } from "date-fns/locale";
import { TrendingUp, DollarSign, ShoppingBag, Users, Calendar, QrCode, CheckCircle2 } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Calendar as CalendarComponent } from "@/components/ui/calendar";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useOrders } from "@/hooks/useOrders";
import { useConfirmedPayments } from "@/hooks/useConfirmedPayments";
import { LoadingSkeleton } from "@/components/shared/LoadingSkeleton";
import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, PieChart, Pie, Cell } from "recharts";
import { PixTransactionsDashboard } from "@/components/reports/PixTransactionsDashboard";
import { ConfirmedPaymentsReport } from "@/components/reports/ConfirmedPaymentsReport";
import { SubscriptionGate } from "@/components/subscription/SubscriptionGate";

const COLORS = ["#3b82f6", "#22c55e", "#f59e0b", "#ef4444", "#8b5cf6"];

type DateRangeType = "today" | "week" | "month" | "custom";

export default function Reports() {
  const [activeTab, setActiveTab] = useState("sales");
  const [dateRangeType, setDateRangeType] = useState<DateRangeType>("today");
  const [customDate, setCustomDate] = useState<Date | undefined>(undefined);

  // Compute the server-side date range — push filtering to the database
  const serverDateRange = useMemo(() => {
    const now = new Date();
    switch (dateRangeType) {
      case "today":
        return { start: startOfDay(now), end: endOfDay(now) };
      case "week":
        return { start: startOfDay(subDays(now, 7)), end: endOfDay(now) };
      case "month":
        return { start: startOfDay(subDays(now, 30)), end: endOfDay(now) };
      case "custom":
        return customDate
          ? { start: startOfDay(customDate), end: endOfDay(customDate) }
          : { start: startOfDay(now), end: endOfDay(now) };
      default:
        return { start: startOfDay(now), end: endOfDay(now) };
    }
  }, [dateRangeType, customDate]);

  // Pass dateRange directly to query — no more fetching ALL history
  const { data: orders = [], isLoading } = useOrders({
    dateRange: serverDateRange,
    limit: 500,
  });

  // [Correção M3 — 17/12/2026, NÃO PUBLICADA] Faturamento = pagamentos
  // confirmados (order_payments de pedidos não cancelados), NÃO a soma dos
  // total_price de pedidos em qualquer estado. A soma por pedidos continua
  // a alimentar os gráficos de canal/produto/hora (visão operacional).
  const { data: confirmedPayments = [] } = useConfirmedPayments({
    start: serverDateRange.start,
    end: serverDateRange.end,
  });
  const confirmedRevenue = confirmedPayments.reduce((sum, p) => sum + p.amount_paid, 0);
  const paidOrderCount = new Set(confirmedPayments.map((p) => p.order_id)).size;
  const confirmedAverageTicket = paidOrderCount > 0 ? confirmedRevenue / paidOrderCount : 0;
  // A lista de pedidos é truncada em 500 — avisar em vez de somar em silêncio.
  const ordersTruncated = orders.length >= 500;

  const stats = useMemo(() => {
    const completedOrders = orders.filter((o) => o.status !== "cancelled");
    const totalRevenue = completedOrders.reduce((sum, o) => sum + o.total_price, 0);
    const totalOrders = completedOrders.length;
    const averageTicket = totalOrders > 0 ? totalRevenue / totalOrders : 0;

    // By channel
    const byChannel = completedOrders.reduce((acc, order) => {
      acc[order.channel] = (acc[order.channel] || 0) + order.total_price;
      return acc;
    }, {} as Record<string, number>);

    const channelData = Object.entries(byChannel).map(([name, value]) => ({
      name: name === "counter" ? "Balcão" : name === "table" ? "Mesa" : name === "delivery" ? "Delivery" : "WhatsApp",
      value,
    }));

    // Top products
    const productSales: Record<string, { name: string; quantity: number; revenue: number }> = {};
    completedOrders.forEach((order) => {
      order.order_items?.forEach((item) => {
        if (!productSales[item.product_name]) {
          productSales[item.product_name] = { name: item.product_name, quantity: 0, revenue: 0 };
        }
        productSales[item.product_name].quantity += item.quantity;
        productSales[item.product_name].revenue += item.total_price;
      });
    });

    const topProducts = Object.values(productSales)
      .sort((a, b) => b.revenue - a.revenue)
      .slice(0, 10);

    // By hour (for today only)
    const byHour: Record<number, number> = {};
    if (dateRangeType === "today") {
      for (let i = 0; i < 24; i++) byHour[i] = 0;
      completedOrders.forEach((order) => {
        const hour = new Date(order.created_at).getHours();
        byHour[hour] += order.total_price;
      });
    }

    const hourlyData = Object.entries(byHour).map(([hour, value]) => ({
      hour: `${hour}h`,
      value,
    }));

    return {
      totalRevenue,
      totalOrders,
      averageTicket,
      cancelled: orders.filter((o) => o.status === "cancelled").length,
      channelData,
      topProducts,
      hourlyData,
    };
  }, [orders, dateRangeType]);

  if (isLoading) {
    return <LoadingSkeleton variant="card" count={6} />;
  }

  return (
    <SubscriptionGate requiredTier="pro">
      <div className="space-y-6">
        {/* Header */}
        <div>
          <h1 className="text-2xl font-bold">Relatórios</h1>
          <p className="text-muted-foreground">Análise de vendas e desempenho</p>
        </div>

        <Tabs value={activeTab} onValueChange={setActiveTab}>
          <TabsList className="flex-wrap h-auto">
            <TabsTrigger value="sales">📊 Vendas</TabsTrigger>
            <TabsTrigger value="payments" className="gap-1">
              <CheckCircle2 className="h-3.5 w-3.5" />
              Pagamentos Confirmados
            </TabsTrigger>
            <TabsTrigger value="pix" className="gap-1">
              <QrCode className="h-3.5 w-3.5" />
              Pix
            </TabsTrigger>
          </TabsList>

          <TabsContent value="sales" className="mt-4 space-y-6">
            {/* Date filters */}
            <div className="flex flex-wrap gap-2">
              <Button
                variant={dateRangeType === "today" ? "default" : "outline"}
                size="sm"
                onClick={() => setDateRangeType("today")}
              >
                Hoje
              </Button>
              <Button
                variant={dateRangeType === "week" ? "default" : "outline"}
                size="sm"
                onClick={() => setDateRangeType("week")}
              >
                7 dias
              </Button>
              <Button
                variant={dateRangeType === "month" ? "default" : "outline"}
                size="sm"
                onClick={() => setDateRangeType("month")}
              >
                30 dias
              </Button>
              <Popover>
                <PopoverTrigger asChild>
                  <Button
                    variant={dateRangeType === "custom" ? "default" : "outline"}
                    size="sm"
                  >
                    <Calendar className="h-4 w-4 mr-2" />
                    {dateRangeType === "custom" && customDate
                      ? format(customDate, "dd/MM")
                      : "Data"}
                  </Button>
                </PopoverTrigger>
                <PopoverContent className="w-auto p-0">
                  <CalendarComponent
                    mode="single"
                    selected={customDate}
                    onSelect={(date) => {
                      setCustomDate(date);
                      setDateRangeType("custom");
                    }}
                    locale={ptBR}
                  />
                </PopoverContent>
              </Popover>
            </div>

            {ordersTruncated && (
              <p className="rounded-md border border-amber-500/50 bg-amber-500/10 px-3 py-2 text-sm text-amber-700 dark:text-amber-400">
                Período com muitos pedidos: os gráficos abaixo mostram os 500 pedidos mais recentes do período. O faturamento (pagamentos confirmados) não é afetado por este limite.
              </p>
            )}

            {/* Summary Cards */}
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <Card>
                <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
                  <CardTitle className="text-sm font-medium">Faturamento</CardTitle>
                  <DollarSign className="h-4 w-4 text-muted-foreground" />
                </CardHeader>
                <CardContent>
                  <div className="text-2xl font-bold">{formatBRL(confirmedRevenue)}</div>
                  <p className="text-xs text-muted-foreground">Somente pagamentos confirmados</p>
                </CardContent>
              </Card>
              <Card>
                <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
                  <CardTitle className="text-sm font-medium">Pedidos</CardTitle>
                  <ShoppingBag className="h-4 w-4 text-muted-foreground" />
                </CardHeader>
                <CardContent>
                  <div className="text-2xl font-bold">{stats.totalOrders}</div>
                </CardContent>
              </Card>
              <Card>
                <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
                  <CardTitle className="text-sm font-medium">Ticket Médio</CardTitle>
                  <TrendingUp className="h-4 w-4 text-muted-foreground" />
                </CardHeader>
                <CardContent>
                  <div className="text-2xl font-bold">{formatBRL(confirmedAverageTicket)}</div>
                  <p className="text-xs text-muted-foreground">Por pedido pago no período</p>
                </CardContent>
              </Card>
              <Card>
                <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
                  <CardTitle className="text-sm font-medium">Cancelados</CardTitle>
                  <Users className="h-4 w-4 text-muted-foreground" />
                </CardHeader>
                <CardContent>
                  <div className="text-2xl font-bold">{stats.cancelled}</div>
                </CardContent>
              </Card>
            </div>

            {/* Charts */}
            <div className="grid gap-6 lg:grid-cols-2">
              {/* Sales by Channel */}
              <Card>
                <CardHeader>
                  <CardTitle>Vendas por Canal</CardTitle>
                </CardHeader>
                <CardContent>
                  {stats.channelData.length > 0 ? (
                    <ResponsiveContainer width="100%" height={250}>
                      <PieChart>
                        <Pie
                          data={stats.channelData}
                          dataKey="value"
                          nameKey="name"
                          cx="50%"
                          cy="50%"
                          outerRadius={80}
                          label={({ name, percent }) => `${name} ${(percent * 100).toFixed(0)}%`}
                        >
                          {stats.channelData.map((_, index) => (
                            <Cell key={`cell-${index}`} fill={COLORS[index % COLORS.length]} />
                          ))}
                        </Pie>
                        <Tooltip formatter={(value: number) => formatBRL(value)} />
                      </PieChart>
                    </ResponsiveContainer>
                  ) : (
                    <div className="h-[250px] flex items-center justify-center text-muted-foreground">
                      Sem dados para o período
                    </div>
                  )}
                </CardContent>
              </Card>

              {/* Hourly Sales — today only */}
              {dateRangeType === "today" && (
                <Card>
                  <CardHeader>
                    <CardTitle>Vendas por Hora</CardTitle>
                  </CardHeader>
                  <CardContent>
                    {stats.hourlyData.some((d) => d.value > 0) ? (
                      <ResponsiveContainer width="100%" height={250}>
                        <BarChart data={stats.hourlyData}>
                          <CartesianGrid strokeDasharray="3 3" />
                          <XAxis dataKey="hour" fontSize={12} />
                          <YAxis fontSize={12} />
                          <Tooltip
                            cursor={{ fill: "hsl(var(--muted) / 0.25)" }}
                            formatter={(value: number) => formatBRL(value)}
                          />
                          <Bar dataKey="value" fill="#3b82f6" radius={[4, 4, 0, 0]} />
                        </BarChart>
                      </ResponsiveContainer>
                    ) : (
                      <div className="h-[250px] flex items-center justify-center text-muted-foreground">
                        Sem vendas registradas
                      </div>
                    )}
                  </CardContent>
                </Card>
              )}

              {/* Top Products */}
              <Card className={dateRangeType !== "today" ? "lg:col-span-2" : ""}>
                <CardHeader>
                  <CardTitle>Top 10 Produtos</CardTitle>
                </CardHeader>
                <CardContent>
                  {stats.topProducts.length > 0 ? (
                    <div className="space-y-3">
                      {stats.topProducts.map((product, index) => (
                        <div key={product.name} className="flex items-center gap-3">
                          <span className="w-6 text-center font-bold text-muted-foreground">
                            {index + 1}
                          </span>
                          <div className="flex-1 min-w-0">
                            <p className="font-medium truncate">{product.name}</p>
                            <p className="text-xs text-muted-foreground">{product.quantity} vendidos</p>
                          </div>
                          <span className="font-semibold">{formatBRL(product.revenue)}</span>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="py-8 text-center text-muted-foreground">
                      Sem produtos vendidos no período
                    </div>
                  )}
                </CardContent>
              </Card>
            </div>
          </TabsContent>

          <TabsContent value="payments" className="mt-4">
            <ConfirmedPaymentsReport />
          </TabsContent>

          <TabsContent value="pix" className="mt-4">
            <PixTransactionsDashboard />
          </TabsContent>
        </Tabs>
      </div>
    </SubscriptionGate>
  );
}
