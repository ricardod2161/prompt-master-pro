import { Construction } from "lucide-react";

/** Aviso honesto de recurso em ativação (Fase 1 — 26/12/2026). */
export function ComingSoonBanner({ feature }: { feature: string }) {
  return (
    <div className="rounded-md border border-amber-500/50 bg-amber-500/10 px-4 py-3 text-sm text-amber-700 dark:text-amber-400 flex items-start gap-2">
      <Construction className="h-4 w-4 mt-0.5 shrink-0" />
      <p>
        <strong>{feature} está em ativação</strong> e ainda não está operacional
        nesta conta. A tela abaixo mostra como o recurso vai funcionar; a
        liberação será avisada aqui no painel.
      </p>
    </div>
  );
}
