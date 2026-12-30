import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";

describe("Tooltip Portal fora de overflow-hidden", () => {
  it("renderiza TooltipContent no document.body via Portal sem ser cortado por card overflow-hidden", () => {
    const { container } = render(
      <TooltipProvider delayDuration={0}>
        <div data-testid="clipped-card" className="overflow-hidden relative">
          <Tooltip open>
            <TooltipTrigger asChild>
              <button aria-label="Remover Mesa 8">X</button>
            </TooltipTrigger>
            <TooltipContent>Remover Mesa</TooltipContent>
          </Tooltip>
        </div>
      </TooltipProvider>,
    );

    const card = screen.getByTestId("clipped-card");
    const tooltipTexts = screen.getAllByText("Remover Mesa");
    expect(tooltipTexts.length).toBeGreaterThan(0);
    // O conteúdo do Tooltip deve estar montado fora do container overflow-hidden (via Portal no body)
    expect(card.contains(tooltipTexts[0])).toBe(false);
    expect(container.contains(tooltipTexts[0])).toBe(false);
    expect(document.body.contains(tooltipTexts[0])).toBe(true);
  });
});
