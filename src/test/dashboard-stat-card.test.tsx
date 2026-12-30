import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { Clock } from "lucide-react";
import { StatCard } from "@/components/ui/stat-card";

describe("StatCard", () => {
  it("renders custom changeLabel even when change is undefined", () => {
    render(
      <StatCard
        title="Em andamento"
        value="R$ 95,80"
        icon={Clock}
        changeLabel="pedidos ativos — não é faturamento"
      />
    );
    expect(screen.getByText("R$ 95,80")).toBeInTheDocument();
    expect(screen.getByText("pedidos ativos — não é faturamento")).toBeInTheDocument();
  });

  it("does not render default 'vs ontem' when change is undefined", () => {
    render(<StatCard title="Pedidos" value={5} icon={Clock} />);
    expect(screen.queryByText("vs ontem")).not.toBeInTheDocument();
  });

  it("renders formatted pt-BR percentage when change is provided", () => {
    render(<StatCard title="Faturamento" value="R$ 308,10" change={12.5} icon={Clock} />);
    expect(screen.getByText("+12,5%")).toBeInTheDocument();
    expect(screen.getByText("vs ontem")).toBeInTheDocument();
  });
});
