import test from 'node:test';import assert from 'node:assert/strict';
import {collectionPrintData} from '../src/services/collectionPrint';
import type {SaleDetails} from '../src/types/pendingSales';
function order(id='a',number=10000):SaleDetails{return {sale:{branch_id:'branch',created_by:'seller',updated_at:'2026-12-10T12:00:00Z',first_product_at:null,confirmed_at:null,payment_method_id:null,payment_term_id:null,discount_reason:null,shipping_actual_cost:null,draft_key:null,cancelled_at:null,cancelled_by:null,cancellation_reason:null,id,customer_id:'client',status:'draft',is_test:false,order_number:number,created_at:'2026-12-10T12:00:00Z',customer_snapshot:{name:'UTACELL',code:'390'},branch_snapshot:{name:'Matriz'},seller_snapshot:'Pâmela',subtotal:'25.00',discount_amount:'0.00',shipping_charged:'5.00',shipping_confirmed:true,total:'30.00',internal_notes:'SEGREDO DA PRODUÇÃO',notes:'Não imprimir no resumo'},items:[{sale_id:id,product_id:'product',product_sku_snapshot:'sku',created_at:'2026-12-10T12:00:00Z',id:'item-'+id,product_code_snapshot:'20493',description_snapshot:'Capa personalizada',quantity:1,negotiated_unit_price:'25.00',line_subtotal:'25.00',customization:{model:'Samsung A07'}}],events:[],actors:{}};}
test('cobrança soma pedidos sem recalcular valores e não carrega custos ou observações internas',()=>{
 const data=collectionPrintData([order('b',10001),order()]);assert.equal(data.total,6000);assert.equal(data.customer,'UTACELL');assert.equal(data.code,'390');assert.deepEqual(data.orders.map(o=>o.number),[10000,10001]);assert.equal(data.orders[0].items[0].unit,2500);assert.equal(data.orders[0].shipping,500);
 assert.ok(!JSON.stringify(data).includes('SEGREDO'));assert.ok(!JSON.stringify(data).includes('Não imprimir'));assert.ok(!('cost' in data.orders[0].items[0]));
});
test('cobrança bloqueia mistura de clientes, pedidos fechados e fechamento repetido com seus originais',()=>{
 const a=order(),b=order('b',10001);b.sale.customer_id='other';assert.throws(()=>collectionPrintData([a,b]),/único cliente/);
 a.sale.status='confirmed';assert.throws(()=>collectionPrintData([a]),/pendentes/);a.sale.status='draft';a.sale.mergeSourceIds=['b'];b.sale.customer_id='client';assert.throws(()=>collectionPrintData([a,b]),/não repetir valores/);
});
