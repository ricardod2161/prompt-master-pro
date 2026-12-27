import {describe,it,expect} from "vitest";
import {halfOptions} from "@/lib/pizza-options";
const split={id:"split",name:"Pizza Meio a Meio",price:46.4},a={id:"a",name:"Pizza Calabresa",price:62.9},b={id:"b",name:"Pizza Marguerita",price:61.9};
const variants={split:[{id:"s",name:"Grande (8 fatias): Calabresa + Marguerita",price:65}],a:[{id:"av",name:"Grande (8 fatias)",price:62.9,delivery_price:63.9}],b:[{id:"bv",name:"Grande (8 fatias)",price:61.9,delivery_price:62.9}]};
describe("Pizza meio a meio",()=>{
 it("calcula a média em centavos",()=>expect(halfOptions(split,a,b,variants,"average")[0].price).toBe(62.4));
 it("respeita o maior valor",()=>expect(halfOptions(split,a,b,variants,"highest")[0].price).toBe(62.9));
 it("respeita a combinação cadastrada",()=>expect(halfOptions(split,a,b,variants,"predefined")[0].price).toBe(65));
 it("respeita o preço de entrega cadastrado",()=>expect(halfOptions(split,a,b,variants,"average",true)[0].price).toBe(63.4));
 it("recusa duas metades iguais",()=>expect(halfOptions(split,a,a,variants,"average")).toEqual([]));
 it("recusa tamanho indisponível",()=>expect(halfOptions(split,a,b,{...variants,b:[{...variants.b[0],available:false}]},"average")).toEqual([]));
});
