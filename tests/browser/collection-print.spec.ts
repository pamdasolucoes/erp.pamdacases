import {test,expect} from '@playwright/test';
import {setup,selectCatalogProduct} from './support/mockErp';import {kitId} from '../fixtures/officialProducts';import {uuid} from '../fixtures/customerRows';
test('seleção produz imagem vertical de cobrança e nota individual sem mesclar ou fechar pedidos',async({page})=>{
 const {sales}=await setup(page);await page.getByRole('button',{name:'+ NOVA VENDA',exact:true}).click();await selectCatalogProduct(page,kitId(1));await page.getByLabel('Frete cobrado (R$)',{exact:true}).fill('5,00');await expect(page.getByTestId('sale-save-state')).toHaveText('Salvo · Pendente');
 const original=sales.sales[0];original.customer_snapshot={name:'UTACELL COLOMBO',code:'390'};original.internal_notes='SEGREDO INTERNO';
 sales.items[0].description_snapshot='Capa personalizada TPU transparente para Samsung Galaxy S24 FE com descrição longa para conferência de quebra de texto';
 for(let i=1;i<=3;i++){const id=uuid(820000+i);sales.sales.push({...original,id,order_number:10000+i,draft_key:uuid(830000+i),shipping_charged:0,total:25});sales.items.push({...sales.items[0],id:uuid(840000+i),sale_id:id,description_snapshot:'Capa personalizada modelo '+i});}
 await page.getByRole('navigation').getByRole('button',{name:'Pendências',exact:true}).click();await page.getByLabel('Pesquisar pendências',{exact:true}).fill('390');await page.getByRole('checkbox',{name:'Selecionar todos os pedidos exibidos',exact:true}).check();
 const before=sales.writes.length;await page.getByRole('button',{name:'Produzir print para cobrança',exact:true}).click();
 const modal=page.getByRole('dialog',{name:'Print para cobrança',exact:true});await expect(modal).toContainText('4 pedido(s)');await expect(modal).toContainText('105,00');await expect(modal.getByRole('img')).toHaveAttribute('alt',/10000, 10001, 10002, 10003/);
 const waiting=page.waitForEvent('download');await modal.getByRole('link',{name:'Baixar imagem PNG'}).click();const download=await waiting;
 const stream=await download.createReadStream();const chunks:Buffer[]=[];for await(const chunk of stream!)chunks.push(Buffer.from(chunk));const image=Buffer.concat(chunks);
 expect(image.subarray(0,8).toString('hex')).toBe('89504e470d0a1a0a');expect(image.readUInt32BE(16)).toBe(960);expect(image.readUInt32BE(20)).toBeGreaterThan(960);await download.saveAs('test-results/cobranca-vertical.png');
 expect(sales.writes.length).toBe(before);expect(sales.sales.every(s=>s.status==='draft')).toBe(true);expect(sales.merges).toHaveLength(0);
 await page.setViewportSize({width:390,height:844});await expect(modal.getByRole('img')).toBeVisible();expect(await modal.evaluate(el=>el.scrollWidth<=el.clientWidth)).toBe(true);
 await modal.getByRole('button',{name:'Fechar print'}).click();await page.getByRole('button',{name:'Print para cobrança do pedido 10000',exact:true}).click();
 await expect(modal).toContainText('1 pedido(s)');await expect(modal).toContainText('30,00');await expect(modal.getByRole('img')).toHaveAttribute('alt',/pedidos 10000$/);expect(sales.writes.length).toBe(before);
});
