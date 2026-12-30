import { Component, ErrorInfo, ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { AlertTriangle, RefreshCw } from "lucide-react";
import { isChunkLoadError, markAutoReloadAttempt } from "@/lib/chunk-recovery";

interface Props {
  children: ReactNode;
  fallback?: ReactNode;
}

interface State {
  hasError: boolean;
  error: Error | null;
}

export class ErrorBoundary extends Component<Props, State> {
  constructor(props: Props) {
    super(props);
    this.state = { hasError: false, error: null };
  }

  static getDerivedStateFromError(error: Error): State {
    return { hasError: true, error };
  }

  componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    console.error("ErrorBoundary caught:", error, errorInfo);
  }

  handleReload = () => {
    markAutoReloadAttempt();
    window.location.reload();
  };

  handleReset = () => {
    this.setState({ hasError: false, error: null });
  };

  render() {
    if (this.state.hasError) {
      if (this.props.fallback) {
        return this.props.fallback;
      }

      const isUpdateError = isChunkLoadError(this.state.error);

      return (
        <div className="min-h-screen flex items-center justify-center bg-background p-6">
          <div className="max-w-md w-full text-center space-y-6">
            <div className="flex justify-center">
              <div className={isUpdateError ? "p-4 rounded-full bg-primary/10" : "p-4 rounded-full bg-destructive/10"}>
                {isUpdateError ? (
                  <RefreshCw className="h-12 w-12 text-primary" />
                ) : (
                  <AlertTriangle className="h-12 w-12 text-destructive" />
                )}
              </div>
            </div>

            <div className="space-y-2">
              <h1 className="text-2xl font-bold text-foreground">
                {isUpdateError ? "Nova versão disponível" : "Algo deu errado"}
              </h1>
              <p className="text-muted-foreground">
                {isUpdateError
                  ? "O sistema foi atualizado enquanto esta aba estava aberta. Nenhum dado salvo foi perdido. Clique abaixo para carregar a versão mais recente."
                  : "Ocorreu um erro inesperado. Recarregue a página para continuar."}
              </p>
              {!isUpdateError && this.state.error && (
                <p className="text-xs text-muted-foreground/60 font-mono bg-muted rounded p-2 mt-3 text-left break-all">
                  {this.state.error.message}
                </p>
              )}
            </div>

            <div className="flex gap-3 justify-center">
              {!isUpdateError && (
                <Button variant="outline" onClick={this.handleReset}>
                  Tentar novamente
                </Button>
              )}
              <Button onClick={this.handleReload}>
                {isUpdateError ? "Atualizar para nova versão" : "Recarregar página"}
              </Button>
            </div>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
