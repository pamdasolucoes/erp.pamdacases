import type {SaleDetails} from '../types/pendingSales';
import {dbCents,saleCustomerCode,saleCustomerName,snapshotText} from './pendingSaleMapping';
import {customizationSummary} from './itemCustomization';
import {formatMoney} from './salePricing';

export function collectionPrintData(details:SaleDetails[]){
 if(!details.length)throw new Error('Selecione pelo menos um pedido.');
 if(new Set(details.map(d=>d.sale.customer_id)).size!==1)throw new Error('Selecione pedidos de um único cliente para produzir a cobrança.');
 const ids=new Set(details.map(d=>d.sale.id));
 if(ids.size!==details.length)throw new Error('Há pedidos repetidos na seleção.');
 if(details.some(d=>d.sale.mergeSourceIds?.some(id=>ids.has(id))))throw new Error('Selecione o fechamento ou seus pedidos originais, para não repetir valores na cobrança.');
 const orders=details.map(({sale,items})=>{
  if(sale.status!=='draft'||sale.is_test===true||!sale.order_number||!items.length)throw new Error('O print de cobrança requer pedidos pendentes, numerados e com produtos. Atualize a lista.');
  return {number:sale.order_number,date:sale.created_at,seller:sale.seller_snapshot,branch:snapshotText(sale.branch_snapshot,'name'),
   items:items.map(i=>({code:i.product_code_snapshot,name:i.description_snapshot,model:customizationSummary(i.customization),quantity:Number(i.quantity),unit:dbCents(i.negotiated_unit_price),subtotal:dbCents(i.line_subtotal)})),
   discount:dbCents(sale.discount_amount),shipping:sale.shipping_confirmed&&sale.shipping_charged!==null?dbCents(sale.shipping_charged):null,total:dbCents(sale.total)};
 }).sort((a,b)=>a.number-b.number);
 return {customer:saleCustomerName(details[0].sale),code:saleCustomerCode(details[0].sale),orders,total:orders.reduce((s,o)=>s+o.total,0)};
}
export type CollectionPrintData=ReturnType<typeof collectionPrintData>;

/** Render only customer-facing fields; costs and internal notes never enter the image. */
export async function collectionPrintImage(data:CollectionPrintData):Promise<Blob>{
 const canvas=document.createElement('canvas');const context=canvas.getContext('2d');if(!context)throw new Error('Este navegador não conseguiu gerar a imagem.');
 const logo=new Image();logo.src=new URL('../../logo pamda.png',import.meta.url).href;await logo.decode();
 type Command={kind:'box';x:number;y:number;w:number;h:number;fill:string;radius:number}|{kind:'text';x:number;y:number;text:string;font:string;color:string;align:CanvasTextAlign}|{kind:'logo';x:number;y:number;w:number;h:number};
 const commands:Command[]=[];const forest='#243c2e',ink='#24372c',muted='#536359';let y=20;
 const box=(x:number,top:number,w:number,h:number,fill:string,radius=12)=>{const command:Command={kind:'box',x,y:top,w,h,fill,radius};commands.push(command);return command;};
 const text=(value:string,x:number,top:number,size=13,bold=false,color=ink,align:CanvasTextAlign='left')=>commands.push({kind:'text',x,y:top,text:value,font:`${bold?'700':'400'} ${size}px Arial`,color,align});
 function wrapped(value:string,x:number,top:number,width:number,size=13,bold=false,color=ink,align:CanvasTextAlign='left'){
  context!.font=`${bold?'700':'400'} ${size}px Arial`;let line='';let cursor=top;
  for(const word of value.replace(/\s+/g,' ').trim().split(' ')){
   const candidate=line?line+' '+word:word;
   if(line&&context!.measureText(candidate).width>width){text(line,x,cursor,size,bold,color,align);cursor+=size+5;line='';}
   let remainder=word;
   if(!line&&context!.measureText(remainder).width>width){
    let part='';for(const character of remainder){if(context!.measureText(part+character).width>width&&part){text(part,x,cursor,size,bold,color,align);cursor+=size+5;part='';}part+=character;}line=part;
   }else line=line?line+' '+remainder:remainder;
  }
  if(line)text(line,x,cursor,size,bold,color,align);return cursor+size+5;
 }
 const header=box(20,y,440,0,forest);const logoWidth=190,logoHeight=logoWidth*logo.naturalHeight/logo.naturalWidth;
 commands.push({kind:'logo',x:(480-logoWidth)/2,y:y+16,w:logoWidth,h:logoHeight});
 y=wrapped(data.customer,240,y+16+logoHeight+28,408,18,true,'#fff','center');y+=12;header.h=y-header.y;
 const day=(value:string)=>new Date(value).toLocaleString('pt-BR',{timeZone:'America/Sao_Paulo',day:'2-digit',month:'2-digit',year:'numeric',hour:'2-digit',minute:'2-digit'});
 for(const order of data.orders){
  y+=12;const card=box(20,y,440,0,'#fff');text(`Pedido ${order.number}`,36,y+25,16,true);text(day(order.date),444,y+25,11,false,muted,'right');y+=43;
  y=wrapped(`Atendimento: Pam${order.seller?' / '+order.seller:''}`,36,y,408,11,false,muted);
  y+=4;
  for(const item of order.items){
   box(36,y-3,408,1,'#e5ece2',0);y+=13;
   y=wrapped(`${item.code} · ${item.name}`,36,y,408,13,true);
   if(item.model)y=wrapped(item.model,36,y,408,12,false,muted);
   text(`Qtd. ${item.quantity.toLocaleString('pt-BR')} · Unit. ${formatMoney(item.unit)}`,36,y+1,12,false,muted);
   text('Subtotal '+formatMoney(item.subtotal),444,y+1,12,true,ink,'right');y+=25;
  }
  if(order.discount){text('Desconto',36,y,12);text('− '+formatMoney(order.discount),444,y,12,false,ink,'right');y+=20;}
  text('Frete',36,y,12);text(order.shipping===null?'Não informado':formatMoney(order.shipping),444,y,12,false,ink,'right');y+=18;
  box(32,y-2,416,34,'#edf2e9',7);text('Total do pedido',42,y+20,13,true);text(formatMoney(order.total),434,y+20,16,true,forest,'right');y+=45;card.h=y-card.y;
 }
 y+=14;box(20,y,440,88,forest);text(`${data.orders.length} pedido(s) pendente(s)`,36,y+24,12,false,'#d1e2d1');text('TOTAL',36,y+58,15,true,'#fff');text(formatMoney(data.total),444,y+60,27,true,'#fff','right');y+=110;
 text('Resumo de pedidos pendentes para conferência.',240,y,11,false,muted,'center');y+=24;
 if(y>8000)throw new Error('Há muitos itens para uma única imagem. Selecione menos pedidos por print.');
 canvas.width=960;canvas.height=Math.ceil(y*2);context.scale(2,2);context.fillStyle='#f4f7f1';context.fillRect(0,0,480,y);
 for(const command of commands){
  if(command.kind==='box'){context.fillStyle=command.fill;context.beginPath();context.roundRect(command.x,command.y,command.w,command.h,command.radius);context.fill();}
  else if(command.kind==='logo')context.drawImage(logo,command.x,command.y,command.w,command.h);
  else{context.font=command.font;context.fillStyle=command.color;context.textAlign=command.align;context.fillText(command.text,command.x,command.y);}
 }
 return new Promise((resolve,reject)=>canvas.toBlob(blob=>blob?resolve(blob):reject(new Error('Não foi possível gerar o PNG.')),'image/png'));
}
