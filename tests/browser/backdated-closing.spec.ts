import {test,expect} from '@playwright/test';
import {setup,selectCatalogProduct} from './support/mockErp';
import {kitId} from '../fixtures/officialProducts';
test('operador autorizado fecha com data anterior e envia a data escolhida ao servidor',async({page})=>{
 const {sales}=await setup(page);const calls:any[]=[];
 await page.route('**/rpc/pamda_has_permission',route=>route.fulfill({json:true}));
 await page.route('**/rpc/pamda_finalize_sale_dated',route=>{
  const body=route.request().postDataJSON();calls.push(body);const sale=sales.sales.find(s=>s.id===body.p_sale_id)!;
  sale.status='confirmed';sale.is_test=false;sale.confirmed_at=body.p_closing_date+'T15:00:00Z';return route.fulfill({json:{sale_id:sale.id,status:'confirmed'}});
 });
 await page.getByRole('button',{name:'+ NOVA VENDA',exact:true}).click();await selectCatalogProduct(page,kitId(1));await page.getByRole('region',{name:'Pagamento da venda'}).getByLabel('Forma de pagamento da venda',{exact:true}).selectOption({index:1});
 await expect(page.getByTestId('sale-save-state')).toHaveText('Salvo · Pendente');
 await page.getByRole('button',{name:'Finalizar venda',exact:true}).click();
 const modal=page.getByRole('dialog',{name:'Finalizar venda',exact:true});const date=modal.getByLabel('Data do fechamento',{exact:true});
 await expect(date).toBeVisible();const today=await date.getAttribute('max');expect(today).toBeTruthy();
 const prior=new Date(today!+'T12:00:00Z');prior.setUTCDate(prior.getUTCDate()-1);const selected=prior.toISOString().slice(0,10);
 await date.fill(selected);await modal.getByRole('button',{name:'Confirmar venda',exact:true}).click();
 await expect(page.getByText('Venda finalizada com sucesso',{exact:true})).toBeVisible();
 expect(calls).toHaveLength(1);expect(calls[0].p_closing_date).toBe(selected);expect(calls[0].p_payments[0].status).toBe('paid');
});
test('operador sem permissão fecha na data atual e não recebe opção retroativa',async({page})=>{
 const {sales}=await setup(page);const calls:any[]=[];
 await page.route('**/rpc/pamda_has_permission',route=>route.fulfill({json:route.request().postDataJSON().p_permission!=='sales.backdate'}));
 await page.route('**/rpc/pamda_finalize_sale',route=>{const body=route.request().postDataJSON();calls.push(body);const sale=sales.sales.find(s=>s.id===body.p_sale_id)!;sale.status='confirmed';sale.is_test=false;sale.confirmed_at=new Date().toISOString();return route.fulfill({json:{sale_id:sale.id,status:'confirmed'}});});
 await page.getByRole('button',{name:'+ NOVA VENDA',exact:true}).click();await selectCatalogProduct(page,kitId(1));await page.getByRole('region',{name:'Pagamento da venda'}).getByLabel('Forma de pagamento da venda',{exact:true}).selectOption({index:1});await expect(page.getByTestId('sale-save-state')).toHaveText('Salvo · Pendente');
 await page.getByRole('button',{name:'Finalizar venda',exact:true}).click();const modal=page.getByRole('dialog',{name:'Finalizar venda',exact:true});
 await expect(modal.getByLabel('Data do fechamento',{exact:true})).toHaveCount(0);
 await modal.getByRole('button',{name:'Confirmar venda',exact:true}).click();await expect(page.getByText('Venda finalizada com sucesso',{exact:true})).toBeVisible();
 expect(calls).toHaveLength(1);expect(calls[0].p_closing_date).toBeUndefined();
});
