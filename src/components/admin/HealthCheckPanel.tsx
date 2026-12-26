import { useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Loader2, HeartPulse } from "lucide-react";

interface HealthResult {
  checked_at: string;
  secrets: Record<string, boolean>;
  connectivity: Record<string, string>;
  functions: string[];
  table_online_payment_enabled: boolean;
}

export function HealthCheckPanel() {
  const [result, setResult] = useState<HealthResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = async () => {
    setLoading(true);
    setError(null);
    const { data, error: fnError } = await supabase.functions.invoke("health-check");
    setLoading(false);
    if (fnError || !data) {
      setError("Não foi possível rodar o health-check. A função já foi publicada?");
      return;
    }
    setResult(data as HealthResult);
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <HeartPulse className="h-5 w-5" /> Saúde das integrações
        </CardTitle>
        <CardDescription>
          Presença de segredos por nome (sem valores) e conectividade. Só developer.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <Button onClick={run} disabled={loading}>
          {loading ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : null}
          Rodar verificação
        </Button>
        {error && <p className="text-sm text-destructive">{error}</p>}
        {result && (
          <div className="space-y-4 text-sm">
            <p className="text-muted-foreground">
              Verificado em {new Date(result.checked_at).toLocaleString("pt-BR")} ·{" "}
              Pagamento de mesa: {result.table_online_payment_enabled ? "ligado" : "desativado"}
            </p>
            <div>
              <h4 className="font-medium mb-2">Conectividade</h4>
              <div className="flex flex-wrap gap-2">
                {Object.entries(result.connectivity).map(([k, v]) => (
                  <Badge key={k} variant={v === "ok" ? "default" : "secondary"}>
                    {k}: {v}
                  </Badge>
                ))}
              </div>
            </div>
            <div>
              <h4 className="font-medium mb-2">Segredos configurados</h4>
              <div className="flex flex-wrap gap-2">
                {Object.entries(result.secrets).map(([k, v]) => (
                  <Badge key={k} variant={v ? "default" : "outline"}>
                    {k}: {v ? "sim" : "não"}
                  </Badge>
                ))}
              </div>
            </div>
            <p className="text-muted-foreground">
              Edge Functions esperadas: {result.functions.length}
            </p>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
