import type { SupabaseClient } from '@supabase/supabase-js';
import type { PendingSaleRow,OfficialSaleRow,OfficialSaleItemRow,OfficialSaleEventRow,SaleDetails,SavePendingSaleArgs } from '../types/pendingSales';
import { isUuid } from './customerEdits';
import { dbCents } from './pendingSaleMapping';
import { readAllPages } from './readPages';

export const PENDING_COLUMNS='id,order_number,first_product_at,customer_id,branch_id,created_by,created_at,updated_at,customer_snapshot,branch_snapshot,seller_snapshot,subtotal,discount_amount,shipping_charged,shipping_confirmed,total,notes';
export const SALE_COLUMNS=PENDING_COLUMNS+',confirmation_recorded_at,internal_notes,status,confirmed_at,payment_method_id,payment_term_id,discount_reason,shipping_actual_cost,draft_key,cancelled_at,cancelled_by,cancellation_reason,is_test';
export const ITEM_COLUMNS='id,sale_id,product_id,product_code_snapshot,product_sku_snapshot,description_snapshot,quantity,negotiated_unit_price,line_subtotal,customization,created_at';
export const EVENT_COLUMNS='id,sale_id,actor_user_id,event_type,details,occurred_at';
export class SaleAccessError extends Error {}
export function saleError(error:{code?:string;message?:string}|null):Error {
  if(error?.code==='42501') return new SaleAccessError('Você não tem permissão para esta operação. Confira seu perfil com a administração.');
  if(['PGRST202','PGRST205','42P01'].includes(error?.code||'')) return new Error('A integração de pendências não está disponível no servidor.');
  if(['P0001','22023','23514','40001'].includes(error?.code||'')&&error?.message) return new Error(error.message);
  return new Error('Não foi possível confirmar a operação no Supabase. Verifique a conexão e tente novamente.');
}
function validateSale(row:PendingSaleRow) {
  if(!row||![row.id,row.customer_id,row.branch_id,row.created_by].every(id=>typeof id==='string'&&isUuid(id))||
    !Number.isFinite(Date.parse(row.created_at))||!Number.isFinite(Date.parse(row.updated_at))||typeof row.seller_snapshot!=='string'||
    !(row.order_number===null||Number.isSafeInteger(row.order_number)&&row.order_number>=10000)||
    !(row.first_product_at===null||Number.isFinite(Date.parse(row.first_product_at)))||
    !row.customer_snapshot||!row.branch_snapshot||typeof row.shipping_confirmed!=='boolean') throw new Error('Dados de venda incompatíveis com o contrato oficial.');
  [row.subtotal,row.discount_amount,row.total].forEach(dbCents);if(row.shipping_charged!==null)dbCents(row.shipping_charged);
}
export class PendingSalesService {
  constructor(private client:SupabaseClient|null){}
  private async mergeLinks(){
    return readAllPages<{sale_id:string;source_ids:string[]}>(async(from,to)=>{
      const {data,error,count}=await this.client!.from('erp_sale_merges').select('sale_id,source_ids',{count:'exact'}).eq('preserve_originals',true).order('sale_id').range(from,to);
      if(error)throw saleError(error);if(!data||count===null)throw new Error('Não foi possível consultar os vínculos de fechamento.');
      return {rows:data,total:count};
    });
  }
  async merge(userId:string,saleIds:string[],key:string):Promise<SaleDetails>{
    await this.identity(userId);
    const {data,error}=await this.client!.rpc('pamda_merge_pending_sales',{p_sale_ids:saleIds,p_request_key:key});
    if(error)throw saleError(error);
    if(!isUuid(data))throw new Error('O servidor não confirmou o pedido mesclado.');
    return this.details(userId,data);
  }
  async reserveNumber(userId:string,draftKey:string,previousKey:string|null=null):Promise<number>{
    if(!isUuid(draftKey)||previousKey!==null&&!isUuid(previousKey))throw new Error('Chave da preparação inválida.');
    await this.identity(userId);
    const {data,error}=await this.client!.rpc('pamda_prepare_order_number',{p_draft_key:draftKey,p_previous_key:previousKey});
    if(error)throw saleError(error);
    const number=Number(data);if(!Number.isSafeInteger(number)||number<10000)throw new Error('O servidor não confirmou o número da nova venda.');
    return number;
  }
  async releaseNumber(userId:string,draftKey:string):Promise<void>{
    if(!isUuid(draftKey))throw new Error('Chave da preparação inválida.');await this.identity(userId);
    const {error}=await this.client!.rpc('pamda_release_order_number',{p_draft_key:draftKey});if(error)throw saleError(error);
  }
  private async identity(userId:string){
    if(!this.client) throw new Error('Configure o Supabase PAMDA CORE.');
    const {data,error}=await this.client.auth.getUser();
    if(error||data.user?.id!==userId)throw new SaleAccessError('A sessão mudou. Valide o acesso antes de continuar.');
  }
  private async lock<T>(saleKey:string,write:()=>Promise<T>):Promise<T>{
    const name=`pamda-sale-write:${saleKey}`;
    return typeof navigator!=='undefined'&&navigator.locks?navigator.locks.request(name,write):write();
  }
  async hasPermission(userId:string,permission:string):Promise<boolean>{
    return (await this.hasPermissions(userId,[permission]))[0];
  }
  async hasPermissions(userId:string,permissions:readonly string[]):Promise<boolean[]>{
    await this.identity(userId);
    return Promise.all(permissions.map(async permission=>{
      const {data,error}=await this.client!.rpc('pamda_has_permission',{p_permission:permission});
      if(error)throw saleError(error);if(typeof data!=='boolean')throw new Error('Resposta de permissão inválida.');return data;
    }));
  }
  async start(userId:string,customerId:string,branchId:string,draftKey:string):Promise<string>{
    if(![customerId,branchId,draftKey].every(isUuid))throw new Error('Cliente ou unidade inválidos.');
    return this.lock(draftKey,async()=>{
      await this.identity(userId);
      const {data,error}=await this.client!.rpc('pamda_iniciar_venda',{p_cliente_id:customerId,p_filial_id:branchId,p_draft_key:draftKey});
      if(error)throw saleError(error);if(typeof data!=='string'||!isUuid(data))throw new Error('O servidor não confirmou a venda iniciada.');return data;
    });
  }
  async save(userId:string,args:SavePendingSaleArgs):Promise<{orderNumber:number|null;firstProductAt:string|null}>{
    if(!isUuid(args.p_venda_id))throw new Error('A venda precisa ser iniciada antes de salvar.');
    return this.lock(args.p_venda_id,async()=>{
      await this.identity(userId);
      const {data,error}=await this.client!.rpc('pamda_salvar_rascunho_venda',args);
      if(error)throw saleError(error);if(data!==args.p_venda_id)throw new Error('O servidor não confirmou a venda esperada.');
      return this.progress(userId,args.p_venda_id);
    });
  }
  async discardEmpty(userId:string,saleId:string):Promise<boolean>{
    if(!isUuid(saleId))throw new Error('Venda inválida para descarte.');
    return this.lock(saleId,async()=>{
      await this.identity(userId);
      const {data,error}=await this.client!.rpc('pamda_descartar_venda_vazia',{p_venda_id:saleId});
      if(error)throw saleError(error);
      if(typeof data!=='boolean')throw new Error('O servidor não confirmou o descarte da venda vazia.');
      return data;
    });
  }
  async progress(userId:string,saleId:string):Promise<{orderNumber:number|null;firstProductAt:string|null}>{
    await this.identity(userId);
    if(!isUuid(saleId))throw new Error('Venda inválida para consultar numeração.');
    const {data,error}=await this.client!.from('erp_sales').select('order_number,first_product_at').eq('id',saleId).returns<{order_number:number|null;first_product_at:string|null}[]>().maybeSingle();
    if(error)throw saleError(error);
    if(!data||!(data.order_number===null||Number.isSafeInteger(data.order_number)&&data.order_number>=10000)||
      !(data.first_product_at===null||Number.isFinite(Date.parse(data.first_product_at))))throw new Error('O servidor retornou numeração de venda inválida.');
    return {orderNumber:data.order_number,firstProductAt:data.first_product_at};
  }
  private async rows<T>(table:string,columns:string,filter:(query:any)=>any):Promise<T[]>{
    const rows=await readAllPages<T>(async(from,to)=>{
      const {data,error,count}=await filter(this.client!.from(table).select(columns,{count:'exact'})).order('id').range(from,to);
      if(error)throw saleError(error);if(!data||count===null)throw new Error('Leitura de vendas incompleta.');return {rows:data as T[],total:count};
    });
    if(new Set(rows.map((row:any)=>row.id)).size!==rows.length)throw new Error('A consulta retornou registros repetidos. Atualize a lista.');return rows;
  }
  async list(userId:string,history=false,customerId?:string):Promise<(PendingSaleRow&{status:'draft'|'confirmed'|'cancelled';is_test?:boolean|null})[]>{
    await this.identity(userId);
    const [links,rows]=await Promise.all([this.mergeLinks(),this.rows<OfficialSaleRow>(history?'erp_sales':'erp_pending_sales',history?SALE_COLUMNS:PENDING_COLUMNS,query=>{
      if(history)query=query.in('status',['confirmed','cancelled']);if(customerId)query=query.eq('customer_id',customerId);return query;
    })]);
    rows.forEach(validateSale);
    const closings=new Map(links.map(link=>[link.sale_id,link]));
    const sources=new Map<string,string>();
    for(const link of links)for(const id of link.source_ids)if(!sources.has(id))sources.set(id,link.sale_id);
    return rows.filter(row=>!customerId||!closings.has(row.id)).map(row=>{
      const closing=closings.get(row.id),source=sources.get(row.id);
      return {...row,status:history?row.status:'draft' as const,mergeRole:closing?'closing' as const:source?'source' as const:undefined,mergeSourceIds:closing?.source_ids,mergedIntoId:source};
    }).sort((a,b)=>b.created_at.localeCompare(a.created_at)||a.id.localeCompare(b.id));
  }
  async details(userId:string,saleId:string):Promise<SaleDetails>{
    await this.identity(userId);if(!isUuid(saleId))throw new Error('Venda inválida.');
    const {data:sale,error}=await this.client!.from('erp_sales').select(SALE_COLUMNS).eq('id',saleId).returns<OfficialSaleRow[]>().maybeSingle();
    if(error)throw saleError(error);if(!sale||sale.id!==saleId)throw new SaleAccessError('Venda não encontrada ou sem permissão de leitura.');
    validateSale(sale);if(!['draft','confirmed','cancelled'].includes(sale.status))throw new Error('Situação da venda incompatível.');
    if(!(sale.is_test===null||typeof sale.is_test==='boolean'))throw new Error('Indicador de venda de teste incompatível.');
    const [links,items,events]=await Promise.all([
      this.mergeLinks(),
      this.rows<OfficialSaleItemRow>('erp_sale_items',ITEM_COLUMNS,q=>q.eq('sale_id',saleId)),
      this.rows<OfficialSaleEventRow>('erp_sale_events',EVENT_COLUMNS,q=>q.eq('sale_id',saleId)),
    ]);
    const closing=links.find(m=>m.sale_id===sale.id),source=links.find(m=>m.source_ids.includes(sale.id));
    Object.assign(sale,{mergeRole:closing?'closing':source?'source':undefined,mergeSourceIds:closing?.source_ids,mergedIntoId:source?.sale_id});
    for(const item of items){
      if(item.sale_id!==saleId||!isUuid(item.id)||!isUuid(item.product_id)||typeof item.product_code_snapshot!=='string'||typeof item.product_sku_snapshot!=='string'||typeof item.description_snapshot!=='string'||!Number.isFinite(Number(item.quantity))||Number(item.quantity)<=0)throw new Error('Item incompatível com a venda consultada.');
      dbCents(item.negotiated_unit_price);dbCents(item.line_subtotal);
    }
    if(events.some(event=>event.sale_id!==saleId||!isUuid(event.id)||!isUuid(event.actor_user_id)||!Number.isFinite(Date.parse(event.occurred_at))))throw new Error('Histórico incompatível com a venda consultada.');
    const ids=[...new Set([sale.cancelled_by,...events.map(event=>event.actor_user_id)].filter(Boolean))];
    const actors:Record<string,string>={};
    // RLS may allow only the current profile. Never expose UUIDs as a fallback name.
    if(ids.length){const {data}=await this.client!.from('erp_user_profiles').select('user_id,username').in('user_id',ids);for(const profile of data||[])if(typeof profile.username==='string')actors[profile.user_id]=profile.username;}
    return {sale,items,events:events.sort((a,b)=>a.occurred_at.localeCompare(b.occurred_at)),actors};
  }
  async cancel(userId:string,saleId:string,reason:string):Promise<SaleDetails>{
    if(!isUuid(saleId)||!reason.trim())throw new Error('Informe o motivo do cancelamento.');
    return this.lock(saleId,async()=>{
      await this.identity(userId);
      const {error}=await this.client!.rpc('pamda_cancelar_venda',{p_venda_id:saleId,p_motivo:reason.trim()});
      if(error)throw saleError(error);
      const details=await this.details(userId,saleId);
      if(details.sale.status!=='cancelled')throw new Error('Não foi possível confirmar o cancelamento. Atualize a consulta.');return details;
    });
  }
}
