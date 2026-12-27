export type MenuVariation = { id: string; name: string; price: number; delivery_price?: number | null; available?: boolean };
export type MenuProduct = { id: string; name: string; price: number; delivery_price?: number | null; is_variable_price?: boolean | null; min_price?: number | null; max_price?: number | null; category_id?: string | null; category?: {name: string} | null };
export type ItemChoice = { label: string; price: number; variationId?: string; halfVariationIds?: [string,string] };
export const normalize = (value: string) => value.normalize("NFD").replace(/[\u0300-\u036f]/g,"").trim().toLowerCase();
export const sizeKey = (value: string) => normalize(value.split(":")[0].replace(/\s*\(.*\)\s*$/,""));
export const isSplit = (p: MenuProduct) => normalize(p.name) === "pizza meio a meio";
const money = (n: number) => Math.round(n * 100) / 100;
export const menuPrice = (p: {price:number;delivery_price?:number|null}, delivery=false) => Number(delivery ? p.delivery_price ?? p.price : p.price);
export const active = (v: MenuVariation[] = []) => v.filter(v => v.available !== false);
export function halfOptions(split: MenuProduct, first: MenuProduct, second: MenuProduct, variants: Record<string,MenuVariation[]>, rule: string, delivery=false): ItemChoice[] {
  if (first.id===second.id || first.id===split.id || second.id===split.id) return [];
  const sv=active(variants[split.id]), av=active(variants[first.id]), bv=active(variants[second.id]);
  const a=first.name.replace(/^pizza\s+(de\s+)?/i,""), b=second.name.replace(/^pizza\s+(de\s+)?/i,"");
  const seen=new Set<string>(); const out:ItemChoice[]=[];
  for (const v of av) {
    const key=sizeKey(v.name); if(!key || seen.has(key) || av.filter(x=>sizeKey(x.name)===key).length!==1) continue;
    const right=bv.filter(x=>sizeKey(x.name)===key), presets=sv.filter(x=>sizeKey(x.name)===key);
    if(right.length!==1 || !presets.length) continue;
    const va=menuPrice(v,delivery), vb=menuPrice(right[0],delivery);
    if(!Number.isFinite(va)||!Number.isFinite(vb)||va<=0||vb<=0) continue;
    let price:number;
    if(rule==="average") price=money((Math.round(va*100)+Math.round(vb*100))/200);
    else if(rule==="highest") price=Math.max(va,vb);
    else {
      const preset=presets.find(x=>{const pair=normalize(x.name.split(":").slice(1).join(":"));return pair===normalize(a+" + "+b)||pair===normalize(b+" + "+a)});
      if(!preset) continue; price=menuPrice(preset,delivery);
    }
    seen.add(key);out.push({label:v.name+": "+a+" + "+b,price,halfVariationIds:[v.id,right[0].id]});
  }
  return out;
}
