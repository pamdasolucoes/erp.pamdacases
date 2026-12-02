import {test,expect} from '@playwright/test';
import {setup} from './support/mockErp';
test('CSV de lucratividade exporta números com vírgula decimal sem moeda e mantém reais na tela',async({page})=>{
 await setup(page,'admin_gerencial',{stayOnDashboard:true});
 await page.route('**/rest/v1/rpc/pamda_operation_read',route=>route.fulfill({json:{expenses:0,rows:[
  {id:'a',order_number:10001,confirmed_at:'2026-12-01T12:00:00Z',customer_name:'Cliente Alfa',subtotal:'1234.56',discount_amount:'34.56',shipping_charged:'0.00',delivery_cost:'5.00',product_cost:'1300.00',cost_verified:true},
  {id:'b',order_number:10002,confirmed_at:'2026-12-01T12:00:00Z',customer_name:'Cliente Beta',subtotal:'25.00',discount_amount:'0.00',shipping_charged:'0.00',delivery_cost:null,product_cost:null,cost_verified:false}
 ]}}));
 await page.getByRole('navigation').getByRole('button',{name:'Lucratividade Real',exact:true}).click();
 const report=page.getByRole('region',{name:'Análise de lucratividade'});
 await expect(report.getByRole('cell',{name:'R$ 1.234,56',exact:true})).toBeVisible();
 const waiting=page.waitForEvent('download');await report.getByRole('button',{name:'Exportar CSV',exact:true}).click();const download=await waiting;
 const stream=await download.createReadStream();const chunks:Buffer[]=[];for await(const chunk of stream!)chunks.push(Buffer.from(chunk));const text=Buffer.concat(chunks).toString('utf8');
 expect(download.suggestedFilename()).toBe('lucratividade.csv');expect(text).not.toContain('R$');expect(text.charCodeAt(0)).toBe(0xfeff);
 const rows=text.replace(/^\uFEFF/,'').split('\r\n').map(row=>row.split(';').map(cell=>cell.slice(1,-1)));
 expect(rows[1].slice(3,11)).toEqual(['1234,56','34,56','1200,00','1300,00','-100,00','0,00','5,00','-105,00']);
 expect(rows[2][6]).toBe('Custo pendente');expect(rows[2][7]).toBe('Custo pendente');
 await expect(report.getByRole('cell',{name:'R$ 1.234,56',exact:true})).toBeVisible();
});
