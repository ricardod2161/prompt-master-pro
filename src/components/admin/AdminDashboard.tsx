import { useAdminStats } from "@/hooks/useAdminStats";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { 
  Users, 
  Building2, 
  ShoppingCart, 
  DollarSign, 
  TrendingUp, 
  Clock,
  Sparkles,
} from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { SUBSCRIPTION_TIERS } from "@/lib/subscription-tiers";

export function AdminDashboard() {
  const { data: stats, isLoading, isError, refetch } = useAdminStats();

  if (isLoading) {
    return (
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {[...Array(6)].map((_, i) => (
          <Card key={i} className="overflow-hidden">
            <CardHeader className="pb-2">
              <Skeleton className="h-4 w-24" />
            </CardHeader>
            <CardContent>
              <Skeleton className="h-8 w-16" />
            </CardContent>
          </Card>
        ))}
      </div>
    );
  }

  if (isError || !stats) return <Card className="p-6"><p className="font-medium text-destructive">Não foi possível carregar os indicadores reais.</p><button className="mt-3 underline text-sm" onClick={() => void refetch()}>Tentar novamente</button></Card>;

  const formatCurrency = (value: number) => {
    return new Intl.NumberFormat("pt-BR", {
      style: "currency",
      currency: "BRL",
    }).format(value);
  };

  const cards = [
    {
      title: "Total de Usuários",
      value: stats?.totalUsers || 0,
      icon: Users,
      gradient: "from-blue-500 to-cyan-500",
      bgGradient: "from-blue-500/10 to-cyan-500/10",
      iconBg: "bg-blue-500",
    },
    {
      title: "Unidades cadastradas",
      value: stats?.totalUnits || 0,
      icon: Building2,
      gradient: "from-green-500 to-emerald-500",
      bgGradient: "from-green-500/10 to-emerald-500/10",
      iconBg: "bg-green-500",
    },
    {
      title: "Total de Pedidos",
      value: stats?.totalOrders || 0,
      icon: ShoppingCart,
      gradient: "from-orange-500 to-amber-500",
      bgGradient: "from-orange-500/10 to-amber-500/10",
      iconBg: "bg-orange-500",
    },
    {
      title: "Recebimentos dos restaurantes",
      value: formatCurrency(stats?.totalRevenue || 0),
      icon: DollarSign,
      gradient: "from-emerald-500 to-green-600",
      bgGradient: "from-emerald-500/10 to-green-600/10",
      iconBg: "bg-emerald-500",
      isFormatted: true,
    },
    {
      title: "Pedidos (24h)",
      value: stats?.recentOrders || 0,
      icon: Clock,
      gradient: "from-purple-500 to-violet-500",
      bgGradient: "from-purple-500/10 to-violet-500/10",
      iconBg: "bg-purple-500",
    },
    {
      title: "MRR estimado (Asaas produção)",
      value: formatCurrency(
        (stats?.subscriptionsByTier.starter || 0) * SUBSCRIPTION_TIERS.starter.price +
        (stats?.subscriptionsByTier.pro || 0) * SUBSCRIPTION_TIERS.pro.price +
        (stats?.subscriptionsByTier.enterprise || 0) * SUBSCRIPTION_TIERS.enterprise.price + (stats?.extraUnits || 0) * 79
      ),
      icon: TrendingUp,
      gradient: "from-cyan-500 to-blue-500",
      bgGradient: "from-cyan-500/10 to-blue-500/10",
      iconBg: "bg-cyan-500",
      isFormatted: true,
    },
  ];

  return (
    <div className="space-y-6">
      {/* Stats Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {cards.map((card, index) => (
          <Card 
            key={card.title} 
            className={cn(
              "relative overflow-hidden group hover:shadow-xl transition-all duration-300 hover:-translate-y-1",
              "animate-fade-in"
            )}
            style={{ animationDelay: `${index * 50}ms` }}
          >
            {/* Background gradient */}
            <div className={cn(
              "absolute inset-0 bg-gradient-to-br opacity-50",
              card.bgGradient
            )} />
            
            {/* Shimmer effect on hover */}
            <div className="absolute inset-0 bg-gradient-to-r from-transparent via-white/5 to-transparent -translate-x-full group-hover:translate-x-full transition-transform duration-1000" />
            
            <CardHeader className="relative flex flex-row items-center justify-between pb-2">
              <CardTitle className="text-sm font-medium text-muted-foreground">
                {card.title}
              </CardTitle>
              <div className={cn(
                "p-2.5 rounded-xl shadow-lg",
                card.iconBg
              )}>
                <card.icon className="h-4 w-4 text-white" />
              </div>
            </CardHeader>
            <CardContent className="relative">
              <div className="flex items-end justify-between">
                <p className={cn(
                  "text-2xl sm:text-3xl font-bold bg-gradient-to-r bg-clip-text text-transparent",
                  card.gradient
                )}>
                  {card.isFormatted ? card.value : card.value.toLocaleString("pt-BR")}
                </p>
                
              </div>
            </CardContent>
          </Card>
        ))}
      </div>

      {/* Subscription Breakdown - Premium Card */}
      <Card className="relative overflow-hidden">
        <div className="absolute top-0 right-0 w-96 h-96 bg-gradient-to-br from-primary/10 to-transparent blur-3xl" />
        
        <CardHeader className="relative">
          <div className="flex items-center gap-2">
            <Sparkles className="h-5 w-5 text-yellow-500" />
            <CardTitle className="text-lg">Assinaturas ativas vinculadas ao Asaas</CardTitle>
          </div>
        </CardHeader>
        <CardContent className="relative">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            {[
              { 
                name: "Starter", 
                count: stats?.subscriptionsByTier.starter || 0,
                price: formatCurrency(SUBSCRIPTION_TIERS.starter.price),
                gradient: "from-blue-500 to-cyan-500",
                bgGradient: "from-blue-500/10 to-cyan-500/10",
              },
              { 
                name: "Pro", 
                count: stats?.subscriptionsByTier.pro || 0,
                price: formatCurrency(SUBSCRIPTION_TIERS.pro.price),
                gradient: "from-purple-500 to-pink-500",
                bgGradient: "from-purple-500/10 to-pink-500/10",
              },
              { 
                name: "Enterprise", 
                count: stats?.subscriptionsByTier.enterprise || 0,
                price: formatCurrency(SUBSCRIPTION_TIERS.enterprise.price),
                gradient: "from-amber-500 to-orange-500",
                bgGradient: "from-amber-500/10 to-orange-500/10",
              },
            ].map((tier, i) => (
              <div 
                key={tier.name}
                className={cn(
                  "relative p-5 rounded-xl border overflow-hidden group hover:shadow-lg transition-all",
                  "animate-fade-in"
                )}
                style={{ animationDelay: `${(i + 6) * 50}ms` }}
              >
                <div className={cn(
                  "absolute inset-0 bg-gradient-to-br opacity-50",
                  tier.bgGradient
                )} />
                <div className="relative text-center">
                  <p className={cn(
                    "text-4xl font-bold bg-gradient-to-r bg-clip-text text-transparent",
                    tier.gradient
                  )}>
                    {tier.count}
                  </p>
                  <p className="text-sm font-medium mt-1">{tier.name}</p>
                  <p className="text-xs text-muted-foreground">{tier.price}/mês</p>
                </div>
              </div>
            ))}
          </div>
          
          <p className="text-sm text-muted-foreground mt-4">Planos ativos manuais (override): {stats.manualActivePlans} · Testes: {stats.trialPlans} · Unidades extras de assinaturas ativas: {stats.extraUnits}. Assinaturas em Sandbox e overrides não são contabilizados como receita real.</p>
          {/* Total MRR */}
          <div className="mt-6 p-4 rounded-xl bg-gradient-to-r from-primary/5 to-primary/10 border border-primary/20">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-sm text-muted-foreground">MRR estimado a preço de tabela</p>
                <p className="text-2xl font-bold text-primary">
                  {formatCurrency(
                    (stats?.subscriptionsByTier.starter || 0) * SUBSCRIPTION_TIERS.starter.price +
                    (stats?.subscriptionsByTier.pro || 0) * SUBSCRIPTION_TIERS.pro.price +
                    (stats?.subscriptionsByTier.enterprise || 0) * SUBSCRIPTION_TIERS.enterprise.price + (stats?.extraUnits || 0) * 79
                  )}
                </p>
              </div>
              <TrendingUp className="h-8 w-8 text-primary/50" />
            </div>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
