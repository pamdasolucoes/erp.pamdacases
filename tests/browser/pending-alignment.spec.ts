import {test,expect} from '@playwright/test';
import {setup,selectCatalogProduct} from './support/mockErp';
import {kitId} from '../fixtures/officialProducts';
import {uuid} from '../fixtures/customerRows';
test('pendências mantêm colunas centralizadas e compactas com produtos longos no desktop e celular',async({page})=>{
 const {sales}=await setup(page);
 await page.getByRole('button',{name:'+ NOVA VENDA',exact:true}).click();await selectCatalogProduct(page,kitId(1));
 await expect(page.getByTestId('sale-save-state')).toHaveText('Salvo · Pendente');
 sales.items[0].description_snapshot='Capa personalizada TPU transparente com descrição longa do produto e do modelo Samsung Galaxy S24 FE para verificar quebra de texto';
 const second={...sales.sales[0],id:uuid(810001),order_number:10001};sales.sales.push(second);
 sales.items.push({...sales.items[0],id:uuid(810002),sale_id:second.id,description_snapshot:'Capa curta',quantity:3});
 await page.getByRole('navigation').getByRole('button',{name:'Pendências',exact:true}).click();
 await page.getByRole('button',{name:'Ver produtos do pedido 10000',exact:true}).click();await page.getByRole('button',{name:'Ver produtos do pedido 10001',exact:true}).click();
 await expect(page.locator('.pending-products-table')).toHaveCount(2);
 await expect(page.getByText('Capa curta',{exact:false})).toBeVisible();
 for(const width of [1440,1024,390]){
  await page.setViewportSize({width,height:900});
  const result=await page.evaluate(()=>{
   const center=(el:Element)=>{const r=el.getBoundingClientRect();return r.left+r.width/2;};
   const grids=[...document.querySelectorAll('.pending-products-table')];
   const quantities=grids.map(table=>{const head=table.querySelectorAll('th')[1];const cell=table.querySelectorAll('tbody td')[1];const range=document.createRange();range.selectNodeContents(cell);const rect=range.getBoundingClientRect();return {column:Math.abs(center(head)-center(cell)),text:Math.abs(center(head)-(rect.left+rect.width/2)),alignment:getComputedStyle(cell).textAlign};});
   const parent=document.querySelector('.pending-sales-table')!;const headings=[...parent.querySelectorAll(':scope > thead th')];
   const row=parent.querySelector('tr[data-testid]')!;const cells=[...row.children];
   return {quantities,columns:cells.map((cell,i)=>Math.abs(center(cell)-center(headings[i]))),padding:parseFloat(getComputedStyle(cells[0]).paddingTop)};
  });
  for(const quantity of result.quantities){expect(quantity.column).toBeLessThan(1);expect(quantity.text).toBeLessThan(1);expect(quantity.alignment).toBe('center');}
  expect(result.columns.every(diff=>diff<1)).toBe(true);expect(result.padding).toBeLessThanOrEqual(3.7);
  if(width===1440)await page.screenshot({path:'test-results/pending-centered-desktop.png',fullPage:true});
  if(width===390){
   await expect.poll(()=>page.locator('aside').evaluate(el=>el.getBoundingClientRect().right)).toBeLessThanOrEqual(0);
   expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
   await page.locator('.pending-sales-table').evaluate(el=>{const container=el.parentElement!;container.scrollLeft=container.scrollWidth-container.clientWidth;});
   await page.screenshot({path:'test-results/pending-centered-mobile.png',fullPage:true});
  }
 }
});
