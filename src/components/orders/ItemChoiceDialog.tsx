import { useState } from "react";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { active, halfOptions, isSplit, menuPrice, normalize, type MenuProduct, type MenuVariation, type ItemChoice } from "@/lib/pizza-options";

const brl=(n:number)=>n.toLocaleString("pt-BR",{style:"currency",currency:"BRL"});
export function ItemChoiceDialog({product,products,variants,rule,delivery=false,allowVariable=false,onClose,onChoose}:{
  product:MenuProduct; products:MenuProduct[]; variants:Record<string,MenuVariation[]>; rule:string; delivery?:boolean; allowVariable?:boolean; onClose:()=>void; onChoose:(choice:ItemChoice)=>void
}){
  const [first,setFirst]=useState(""); const [second,setSecond]=useState(""); const [value,setValue]=useState("");
  const dynamic=isSplit(product) && (rule==="average" || rule==="highest");
  const flavors=products.filter(p=>!isSplit(p)&&(normalize(p.name).startsWith("pizza ")||normalize(p.category?.name||"").includes("pizza"))&&active(variants[p.id]).length>0);
  const a=flavors.find(p=>p.id===first),b=flavors.find(p=>p.id===second);
  const choices=dynamic?(a&&b?halfOptions(product,a,b,variants,rule,delivery):[]):active(variants[product.id]).map(v=>({label:v.name,price:menuPrice(v,delivery),variationId:v.id}));
  const variable=product.is_variable_price&&!active(variants[product.id]).length&&!dynamic;
  const parsed=Number(value.replace(",","."));
  return <Dialog open onOpenChange={o=>{if(!o)onClose()}}><DialogContent className="max-w-md max-h-[85vh] overflow-y-auto">
    <DialogHeader><DialogTitle>{product.name}</DialogTitle></DialogHeader>
    {dynamic&&<div className="space-y-3">
      <label className="block text-sm">Primeira metade<select className="mt-1 w-full rounded-md border bg-background p-2" value={first} onChange={e=>{setFirst(e.target.value);if(second===e.target.value)setSecond("")}}><option value="">Selecione um sabor</option>{flavors.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
      <label className="block text-sm">Segunda metade<select className="mt-1 w-full rounded-md border bg-background p-2" value={second} onChange={e=>setSecond(e.target.value)}><option value="">Selecione outro sabor</option>{flavors.filter(p=>p.id!==first).map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
      {a&&b&&!choices.length&&<p className="text-sm text-muted-foreground">Os sabores não têm tamanho disponível em comum.</p>}
    </div>}
    {variable ? allowVariable ? <div className="space-y-2">
      <label className="text-sm">Valor do produto (R$)</label><Input inputMode="decimal" value={value} onChange={e=>setValue(e.target.value)} />
      <Button className="w-full" disabled={!Number.isFinite(parsed)||parsed<Math.max(0.01,product.min_price||0)||parsed>Math.min(100000,product.max_price||100000)} onClick={()=>onChoose({label:"",price:parsed})}>Adicionar</Button>
    </div> : <p>Este produto deve ser solicitado ao atendente.</p> : <div className="space-y-2">
      {choices.length>0&&<p className="text-sm text-muted-foreground">Selecione o tamanho ou opção</p>}
      {choices.map(c=><Button key={c.label} variant="outline" className="h-auto min-h-11 w-full flex justify-between gap-3 whitespace-normal text-left" onClick={()=>onChoose(c)}><span>{c.label}</span><strong className="shrink-0">{brl(c.price)}</strong></Button>)}
      {!dynamic&&!choices.length&&<p className="text-sm">Nenhuma opção disponível. Atualize o cardápio.</p>}
    </div>}
  </DialogContent></Dialog>
}
