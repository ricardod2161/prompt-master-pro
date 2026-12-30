import { useState, useMemo, useEffect } from "react";
import { useUnit } from "@/contexts/UnitContext";
import { supabase } from "@/integrations/supabase/client";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useSearchParams } from "react-router-dom";
import { toast } from "sonner";
import { PageHeader } from "@/components/shared/PageHeader";
import { ComingSoonBanner } from "@/components/shared/ComingSoonBanner";
import { FEATURE_AVAILABILITY } from "@/lib/feature-availability";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Skeleton } from "@/components/ui/skeleton";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import {
  Tag, UtensilsCrossed, PartyPopper, Truck, CalendarHeart, Star,
  Square, RectangleHorizontal, Smartphone,
  Palette, Leaf, Crown, Sparkles, Monitor,
  Loader2, Download, Trash2, ImageIcon, Wand2, Coins, Zap, AlertCircle, RefreshCw, Info
} from "lucide-react";
import { cn } from "@/lib/utils";
import { campaignTemplates } from "@/components/marketing/campaignTemplates";
import { PromptPreviewCard } from "@/components/marketing/PromptPreviewCard";
import { ExampleChips } from "@/components/marketing/ExampleChips";
import { useMarketingCredits } from "@/hooks/useMarketingCredits";
import { formatMarketingModelLabel, parseMarketingFunctionError } from "@/lib/marketing-errors";

const campaignTypes = [
  { id: "promotion", label: "Promoção", icon: Tag, color: "text-red-500" },
  { id: "daily_menu", label: "Cardápio do Dia", icon: UtensilsCrossed, color: "text-orange-500" },
  { id: "inauguration", label: "Inauguração", icon: PartyPopper, color: "text-yellow-500" },
  { id: "delivery", label: "Delivery", icon: Truck, color: "text-blue-500" },
  { id: "event", label: "Evento Especial", icon: CalendarHeart, color: "text-purple-500" },
  { id: "holiday", label: "Feriado", icon: Star, color: "text-green-500" },
  { id: "system", label: "Sistema", icon: Monitor, color: "text-cyan-500" },
];

const formats = [
  { id: "feed", label: "Feed (1024×1024)", icon: Square, desc: "Post quadrado 1:1" },
  { id: "cover", label: "Capa (1536×1024)", icon: RectangleHorizontal, desc: "Paisagem 3:2" },
  { id: "story", label: "Story (1024×1536)", icon: Smartphone, desc: "Vertical 2:3" },
];

const styles = [
  { id: "modern", label: "Moderno", icon: Sparkles, desc: "Clean e minimalista" },
  { id: "rustic", label: "Rústico", icon: Leaf, desc: "Artesanal e acolhedor" },
  { id: "premium", label: "Premium", icon: Crown, desc: "Elegante e sofisticado" },
  { id: "vibrant", label: "Vibrante", icon: Palette, desc: "Colorido e dinâmico" },
];

const styleMap: Record<string, string> = {
  modern: "Clean, modern, minimalist design with sleek typography, soft gradients, and contemporary layout",
  rustic: "Warm rustic artisanal style with wooden textures, handwritten fonts, earthy tones, and cozy atmosphere",
  premium: "Luxurious premium elegant style with gold accents, dark background, serif typography, and sophisticated lighting",
  vibrant: "Bold colorful vibrant style with bright saturated colors, dynamic composition, playful typography, and energetic mood",
};

const campaignMap: Record<string, string> = {
  promotion: "special promotional offer with discount emphasis",
  daily_menu: "daily menu or chef's special highlight",
  inauguration: "grand opening or inauguration celebration",
  delivery: "food delivery service advertisement",
  event: "special event or themed night",
  holiday: "seasonal holiday celebration",
  system: "restaurant management system or SaaS platform screenshot mockup, showing a modern tech interface with dashboard, charts, and clean UI elements",
};

const formatMap: Record<string, string> = {
  feed: "square 1:1 aspect ratio optimized for social media feed",
  cover: "wide 3:2 landscape format for Facebook cover or link preview",
  story: "tall 2:3 vertical format for Instagram/Facebook stories",
};

function buildPromptPreview(
  campaignType: string, title: string, description: string,
  format: string, style: string, restaurantName: string, promptHint?: string
): string {
  const styleDesc = styleMap[style] || styleMap.modern;
  const campaignDesc = campaignMap[campaignType] || campaignType;
  const formatDesc = formatMap[format] || formatMap.feed;

  return `Create a professional, high-quality restaurant marketing image for a Facebook campaign.

Visual Style: ${styleDesc}
Campaign Type: ${campaignDesc}
Restaurant Name: "${restaurantName || 'Restaurante'}"
Headline: "${title}"
${description ? `Details: "${description}"` : ""}
Format: ${formatDesc}
${promptHint ? `\nCreative Direction: ${promptHint}` : ""}

Requirements:
- Professional food photography style with appetizing presentation
- Warm, inviting lighting that makes food look delicious
- Clean professional typography overlay with the headline text
- Cohesive color palette matching the chosen style
- High contrast and vibrant colors optimized for social media
- Modern layout with clear visual hierarchy

Do NOT include:
- Misspelled text or garbled characters
- Watermarks or logos
- Low quality or blurry elements
- Generic clip art style graphics`;
}

const CREDIT_PACKAGES = [
  { id: "credits_10", credits: 10, price: "R$ 14,90", priceNum: 14.90, perCredit: "R$ 1,49" },
  { id: "credits_30", credits: 30, price: "R$ 34,90", priceNum: 34.90, perCredit: "R$ 1,16", popular: true },
  { id: "credits_100", credits: 100, price: "R$ 89,90", priceNum: 89.90, perCredit: "R$ 0,90" },
];

export default function MarketingStudio() {
  const { selectedUnit } = useUnit();
  const queryClient = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();
  const {
    credits,
    isLoading: creditsLoading,
    isError: creditsError,
    refetch: refetchCredits,
    invalidate: invalidateCredits,
  } = useMarketingCredits();

  const [campaignType, setCampaignType] = useState("");
  const [format, setFormat] = useState("feed");
  const [style, setStyle] = useState("modern");
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [generating, setGenerating] = useState(false);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [lastUsedModel, setLastUsedModel] = useState<string | null>(null);
  const [lastErrorMessage, setLastErrorMessage] = useState<string | null>(null);
  const [selectedTemplateIndex, setSelectedTemplateIndex] = useState<number | null>(null);
  const [customPrompt, setCustomPrompt] = useState("");
  const [purchaseModalOpen, setPurchaseModalOpen] = useState(false);

  // Limpa parâmetro legado session_id sem acionar rota Stripe desativada
  useEffect(() => {
    const sessionId = searchParams.get("session_id");
    if (sessionId) {
      searchParams.delete("session_id");
      setSearchParams(searchParams, { replace: true });
    }
  }, [searchParams, setSearchParams]);

  const currentTemplates = campaignType ? (campaignTemplates[campaignType] || []) : [];

  const promptPreview = useMemo(() => {
    if (!campaignType || !title) return "";
    const hint = selectedTemplateIndex !== null ? currentTemplates[selectedTemplateIndex]?.promptHint : undefined;
    return buildPromptPreview(campaignType, title, description, format, style, selectedUnit?.name || "", hint);
  }, [campaignType, title, description, format, style, selectedUnit?.name, selectedTemplateIndex, currentTemplates]);

  const handleCampaignSelect = (id: string) => {
    setCampaignType(id);
    setSelectedTemplateIndex(null);
    const templates = campaignTemplates[id];
    if (templates?.length) {
      setTitle(templates[0].title);
      setDescription(templates[0].description);
      setSelectedTemplateIndex(0);
    } else {
      setTitle("");
      setDescription("");
    }
    setCustomPrompt("");
  };

  const handleTemplateSelect = (index: number) => {
    const t = currentTemplates[index];
    if (t) {
      setTitle(t.title);
      setDescription(t.description);
      setSelectedTemplateIndex(index);
      setCustomPrompt("");
    }
  };

  const { data: gallery, isLoading: galleryLoading } = useQuery({
    queryKey: ["marketing-images", selectedUnit?.id],
    queryFn: async () => {
      if (!selectedUnit?.id) return [];
      const { data, error } = await supabase
        .from("marketing_images")
        .select("*")
        .eq("unit_id", selectedUnit.id)
        .order("created_at", { ascending: false })
        .limit(20);
      if (error) throw error;
      return data;
    },
    enabled: !!selectedUnit?.id,
  });

  const handleGenerate = async () => {
    if (!selectedUnit?.id || !campaignType || !title.trim()) {
      toast.error("Preencha o tipo de campanha e o título");
      return;
    }

    if (creditsError || !credits) {
      toast.error("Não foi possível consultar seu saldo de créditos. Atualize e tente novamente.");
      return;
    }

    if (credits.available <= 0) {
      setPurchaseModalOpen(true);
      return;
    }

    setGenerating(true);
    setPreviewUrl(null);
    setLastErrorMessage(null);

    const requestId =
      typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
        ? crypto.randomUUID()
        : `mkt-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;

    try {
      const { data, error } = await supabase.functions.invoke("generate-marketing-image", {
        body: {
          unitId: selectedUnit.id,
          campaignType,
          title: title.trim(),
          description: description.trim(),
          format,
          style,
          restaurantName: selectedUnit.name,
          customPrompt: customPrompt.trim() || undefined,
          promptHint: selectedTemplateIndex !== null ? currentTemplates[selectedTemplateIndex]?.promptHint : undefined,
          requestId,
        },
      });

      if (error || data?.error) {
        const parsed = await parseMarketingFunctionError(error, data as Record<string, unknown> | null);
        setLastErrorMessage(parsed.message);
        if (parsed.openPurchaseModal) {
          setPurchaseModalOpen(true);
        }
        toast.error(parsed.message);
        invalidateCredits();
        return;
      }

      if (!data?.imageUrl) {
        const fallbackMsg = "Não foi possível obter a URL da imagem gerada. Tente novamente.";
        setLastErrorMessage(fallbackMsg);
        toast.error(fallbackMsg);
        invalidateCredits();
        return;
      }

      setPreviewUrl(data.imageUrl);
      setLastUsedModel(typeof data.model === "string" ? data.model : null);
      invalidateCredits();
      await queryClient.refetchQueries({ queryKey: ["marketing-images", selectedUnit?.id] });
      toast.success("Imagem gerada com sucesso!");
    } catch (e: unknown) {
      const parsed = await parseMarketingFunctionError(e, null);
      setLastErrorMessage(parsed.message);
      toast.error(parsed.message);
      invalidateCredits();
    } finally {
      setGenerating(false);
    }
  };

  const handleDelete = async (id: string) => {
    const { error } = await supabase.from("marketing_images").delete().eq("id", id);
    if (error) {
      toast.error("Erro ao excluir imagem");
    } else {
      queryClient.invalidateQueries({ queryKey: ["marketing-images"] });
      toast.success("Imagem excluída");
    }
  };

  const totalPool = credits ? credits.total_credits + credits.bonus_credits : 0;
  const creditPercent =
    credits && totalPool > 0 ? Math.min(100, Math.round((credits.available / totalPool) * 100)) : 0;

  return (
    <div className="space-y-6">
      {!FEATURE_AVAILABILITY.marketingAi && <ComingSoonBanner feature="O Marketing com IA" />}
      <div className="flex items-center justify-between flex-wrap gap-4">
        <PageHeader
          title="Marketing Studio"
          description="Gere imagens profissionais para suas campanhas nas redes sociais com IA"
        />
        {/* Credits Badge */}
        <Card className="px-4 py-3 flex items-center gap-3 border-primary/20">
          <Coins className="w-5 h-5 text-primary shrink-0" />
          <div className="min-w-[140px]">
            <div className="flex items-center justify-between gap-2 mb-1">
              <span className="text-xs font-medium text-muted-foreground">Saldo da unidade</span>
              {creditsLoading ? (
                <span className="text-xs text-muted-foreground">Carregando...</span>
              ) : creditsError ? (
                <button
                  type="button"
                  onClick={() => refetchCredits()}
                  className="inline-flex items-center gap-1 text-xs font-medium text-destructive hover:underline"
                >
                  <RefreshCw className="w-3 h-3" />
                  Recarregar
                </button>
              ) : (
                <span className="text-sm font-bold">
                  {credits ? `${credits.available} crédito${credits.available !== 1 ? "s" : ""}` : "—"}
                </span>
              )}
            </div>
            <Progress value={creditPercent} className="h-1.5" />
          </div>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => setPurchaseModalOpen(true)}
          >
            <Info className="w-3.5 h-3.5 mr-1" />
            Pacotes
          </Button>
        </Card>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Left: Form */}
        <div className="lg:col-span-2 space-y-6">
          {/* Campaign Type */}
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-base">Tipo de Campanha</CardTitle>
            </CardHeader>
            <CardContent>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                {campaignTypes.map((ct) => (
                  <button
                    key={ct.id}
                    type="button"
                    onClick={() => handleCampaignSelect(ct.id)}
                    className={cn(
                      "flex flex-col items-center gap-2 p-4 rounded-lg border-2 transition-all",
                      campaignType === ct.id
                        ? "border-primary bg-primary/10 shadow-sm"
                        : "border-border hover:border-primary/50 hover:bg-muted/50"
                    )}
                  >
                    <ct.icon className={cn("w-6 h-6", ct.color)} />
                    <span className="text-sm font-medium">{ct.label}</span>
                  </button>
                ))}
              </div>
            </CardContent>
          </Card>

          {/* Title & Description with Examples */}
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-base">Conteúdo</CardTitle>
              {campaignType && <CardDescription>Escolha um exemplo ou personalize</CardDescription>}
            </CardHeader>
            <CardContent className="space-y-4">
              {currentTemplates.length > 0 && (
                <ExampleChips
                  templates={currentTemplates}
                  selectedIndex={selectedTemplateIndex}
                  onSelect={handleTemplateSelect}
                />
              )}
              <div>
                <Label htmlFor="marketing-title">Título da Campanha *</Label>
                <Input
                  id="marketing-title"
                  placeholder='Ex: "Feijoada Completa - R$29,90"'
                  value={title}
                  onChange={(e) => { setTitle(e.target.value); setSelectedTemplateIndex(null); }}
                />
              </div>
              <div>
                <Label htmlFor="marketing-description">Descrição / Detalhes</Label>
                <Textarea
                  id="marketing-description"
                  placeholder='Ex: "Todos os sábados, das 11h às 15h."'
                  value={description}
                  onChange={(e) => { setDescription(e.target.value); setSelectedTemplateIndex(null); }}
                  rows={3}
                />
              </div>
            </CardContent>
          </Card>

          {/* Format & Style */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-6">
            <Card>
              <CardHeader className="pb-3">
                <CardTitle className="text-base">Formato</CardTitle>
              </CardHeader>
              <CardContent className="space-y-2">
                {formats.map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setFormat(f.id)}
                    className={cn(
                      "flex items-center gap-3 w-full p-3 rounded-lg border transition-all text-left",
                      format === f.id
                        ? "border-primary bg-primary/10"
                        : "border-border hover:border-primary/50"
                    )}
                  >
                    <f.icon className="w-5 h-5 text-muted-foreground shrink-0" />
                    <div>
                      <p className="text-sm font-medium">{f.label}</p>
                      <p className="text-xs text-muted-foreground">{f.desc}</p>
                    </div>
                  </button>
                ))}
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-3">
                <CardTitle className="text-base">Estilo Visual</CardTitle>
              </CardHeader>
              <CardContent className="space-y-2">
                {styles.map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => setStyle(s.id)}
                    className={cn(
                      "flex items-center gap-3 w-full p-3 rounded-lg border transition-all text-left",
                      style === s.id
                        ? "border-primary bg-primary/10"
                        : "border-border hover:border-primary/50"
                    )}
                  >
                    <s.icon className="w-5 h-5 text-muted-foreground shrink-0" />
                    <div>
                      <p className="text-sm font-medium">{s.label}</p>
                      <p className="text-xs text-muted-foreground">{s.desc}</p>
                    </div>
                  </button>
                ))}
              </CardContent>
            </Card>
          </div>

          {/* Prompt Preview */}
          {promptPreview && (
            <PromptPreviewCard
              prompt={promptPreview}
              customPrompt={customPrompt}
              onCustomPromptChange={setCustomPrompt}
              modelUsed={lastUsedModel}
            />
          )}

          {lastErrorMessage && (
            <div className="flex items-start gap-2.5 rounded-lg border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{lastErrorMessage}</span>
            </div>
          )}

          {/* Generate Button */}
          <div className="space-y-1.5">
            <Button
              type="button"
              size="lg"
              className="w-full"
              onClick={handleGenerate}
              disabled={generating || creditsLoading || creditsError || !credits || !campaignType || !title.trim()}
            >
              {generating ? (
                <>
                  <Loader2 className="w-5 h-5 mr-2 animate-spin" />
                  Gerando imagem...
                </>
              ) : credits && credits.available <= 0 ? (
                <>
                  <Coins className="w-5 h-5 mr-2" />
                  Sem créditos disponíveis
                </>
              ) : (
                <>
                  <Wand2 className="w-5 h-5 mr-2" />
                  Gerar Imagem · Custo: 1 crédito
                </>
              )}
            </Button>
            {credits && !creditsError && (
              <p className="text-xs text-muted-foreground text-center">
                Saldo disponível na unidade: <strong className="text-foreground">{credits.available}</strong> crédito{credits.available !== 1 ? "s" : ""} (renovação mensal gratuita de 3 créditos).
              </p>
            )}
          </div>
        </div>

        {/* Right: Preview & Gallery */}
        <div className="space-y-6">
          <Card>
            <CardHeader className="pb-3">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <CardTitle className="text-base">Preview</CardTitle>
                  <CardDescription>Resultado da imagem gerada</CardDescription>
                </div>
                {lastUsedModel && (
                  <Badge variant="outline" className="text-[10px] shrink-0">
                    {formatMarketingModelLabel(lastUsedModel)}
                  </Badge>
                )}
              </div>
            </CardHeader>
            <CardContent>
              {generating ? (
                <div className="flex flex-col items-center justify-center gap-4 py-12">
                  <Loader2 className="w-10 h-10 animate-spin text-primary" />
                  <p className="text-sm text-muted-foreground text-center">
                    Gerando sua imagem profissional...<br />
                    Isso pode levar 10–30 segundos.
                  </p>
                </div>
              ) : previewUrl ? (
                <div className="space-y-3">
                  <img src={previewUrl} alt="Imagem de marketing gerada" className="w-full rounded-lg border shadow-sm" />
                  <a href={previewUrl} download target="_blank" rel="noopener noreferrer">
                    <Button type="button" variant="outline" className="w-full">
                      <Download className="w-4 h-4 mr-2" />
                      Baixar Imagem
                    </Button>
                  </a>
                </div>
              ) : (
                <div className="flex flex-col items-center justify-center gap-3 py-12 text-muted-foreground">
                  <ImageIcon className="w-12 h-12 opacity-30" />
                  <p className="text-sm text-center">Configure sua campanha e clique em "Gerar Imagem"</p>
                </div>
              )}
            </CardContent>
          </Card>

          {/* Gallery */}
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-base">Galeria</CardTitle>
              <CardDescription>Imagens geradas anteriormente</CardDescription>
            </CardHeader>
            <CardContent>
              {galleryLoading ? (
                <div className="grid grid-cols-2 gap-2">
                  {[1, 2, 3, 4].map((i) => (
                    <Skeleton key={i} className="aspect-square rounded-lg" />
                  ))}
                </div>
              ) : gallery && gallery.length > 0 ? (
                <div className="grid grid-cols-2 gap-2">
                  {gallery.map((img: any) => (
                    <div key={img.id} className="group relative">
                      <img
                        src={img.image_url}
                        alt={img.title || "Imagem de marketing"}
                        className="aspect-square object-cover rounded-lg border cursor-pointer hover:opacity-90 transition-opacity"
                        onClick={() => setPreviewUrl(img.image_url)}
                      />
                      <div className="absolute top-1 left-1">
                        <Badge variant="secondary" className="text-[10px] px-1 py-0">
                          {img.campaign_type}
                        </Badge>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleDelete(img.id)}
                        aria-label={`Excluir imagem ${img.title || ""}`}
                        className="absolute top-1 right-1 opacity-0 group-hover:opacity-100 focus:opacity-100 transition-opacity bg-destructive/90 text-destructive-foreground rounded-full p-1"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-sm text-muted-foreground text-center py-6">
                  Nenhuma imagem gerada ainda
                </p>
              )}
            </CardContent>
          </Card>
        </div>
      </div>

      {/* Purchase Credits Modal (honestly informs unavailability without Stripe) */}
      <Dialog open={purchaseModalOpen} onOpenChange={setPurchaseModalOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Coins className="w-5 h-5 text-primary" />
              Pacotes de Créditos
            </DialogTitle>
            <DialogDescription>
              A compra avulsa de pacotes de créditos estará disponível em breve. Você continua com 3 créditos gratuitos renovados mensalmente.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 pt-2">
            {CREDIT_PACKAGES.map((pkg) => (
              <div
                key={pkg.id}
                aria-disabled="true"
                className={cn(
                  "w-full flex items-center justify-between p-4 rounded-lg border-2 text-left opacity-60",
                  pkg.popular ? "border-primary/40 bg-primary/5" : "border-border"
                )}
              >
                <div className="flex items-center gap-3">
                  <div className={cn(
                    "w-10 h-10 rounded-full flex items-center justify-center",
                    pkg.popular ? "bg-primary/20" : "bg-muted"
                  )}>
                    <Zap className={cn("w-5 h-5", pkg.popular ? "text-primary" : "text-muted-foreground")} />
                  </div>
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-semibold">{pkg.credits} créditos</span>
                      <Badge variant="secondary" className="text-[10px]">Em breve</Badge>
                    </div>
                    <span className="text-xs text-muted-foreground">{pkg.perCredit}/crédito</span>
                  </div>
                </div>
                <div className="text-right">
                  <span className="font-bold text-lg">{pkg.price}</span>
                </div>
              </div>
            ))}
          </div>
          <p className="text-xs text-muted-foreground text-center pt-2">
            Compra avulsa indisponível no momento enquanto concluímos a integração de pacotes no Asaas.
          </p>
        </DialogContent>
      </Dialog>
    </div>
  );
}
