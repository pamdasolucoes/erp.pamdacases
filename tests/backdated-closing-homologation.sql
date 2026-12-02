BEGIN;
DO $qa$
DECLARE admin uuid;customer uuid;branch uuid;product uuid;sale uuid;source1 uuid;source2 uuid;request uuid:=gen_random_uuid();n bigint:=800000000000+floor(random()*100000000)::bigint;
 today date:=(now() AT TIME ZONE 'America/Sao_Paulo')::date;effective date:=(date_trunc('month',now() AT TIME ZONE 'America/Sao_Paulo')-interval '1 day')::date;report jsonb;
BEGIN
 SELECT user_id INTO admin FROM public.erp_user_profiles WHERE active AND role='admin_gerencial' LIMIT 1;
 PERFORM set_config('request.jwt.claim.sub',admin::text,true);
 SELECT c.id,b.id INTO customer,branch FROM public.customers c JOIN public.customer_branches b ON b.customer_id=c.id WHERE c.active AND b.active LIMIT 1;
 INSERT INTO public.products(code,sku,name,type,current_cost,sale_price,controls_inventory,current_inventory,stock_verified) VALUES('QA-'||gen_random_uuid(),'QA-'||gen_random_uuid(),'QA retroativo rollback','fisico',5,25,true,10,true) RETURNING id INTO product;
 INSERT INTO public.erp_sales(customer_id,branch_id,created_by,order_number,subtotal,shipping_charged,shipping_confirmed,customer_snapshot,seller_snapshot) VALUES(customer,branch,'b80e49b3-f87e-4ae5-a041-ed1c63c127c1',n,25,0,true,'{"name":"QA rollback"}','QA rollback') RETURNING id INTO sale;
 INSERT INTO public.erp_sale_items(sale_id,product_id,product_code_snapshot,product_sku_snapshot,description_snapshot,quantity,negotiated_unit_price) VALUES(sale,product,'QA','QA','QA rollback',1,25);
 PERFORM set_config('request.jwt.claim.sub','b80e49b3-f87e-4ae5-a041-ed1c63c127c1',true);
 IF NOT public.pamda_has_permission('sales.backdate') THEN RAISE EXCEPTION 'Pâmela sem autorização';END IF;
 PERFORM public.pamda_finalize_sale_dated(sale,'[{"method_code":"pix","amount":25,"status":"paid","channel":"erp"}]',request,effective);
 PERFORM public.pamda_finalize_sale_dated(sale,'[{"method_code":"pix","amount":25,"status":"paid","channel":"erp"}]',request,effective);
 IF NOT EXISTS(SELECT 1 FROM public.erp_sales WHERE id=sale AND (confirmed_at AT TIME ZONE 'America/Sao_Paulo')::date=effective AND (confirmation_recorded_at AT TIME ZONE 'America/Sao_Paulo')::date=today) THEN RAISE EXCEPTION 'Datas da venda incorretas';END IF;
 IF (SELECT count(*) FROM public.erp_real_payments WHERE sale_id=sale)<>1 OR NOT EXISTS(SELECT 1 FROM public.erp_real_payments WHERE sale_id=sale AND (paid_at AT TIME ZONE 'America/Sao_Paulo')::date=effective) THEN RAISE EXCEPTION 'Recebimento duplicado ou data incorreta';END IF;
 IF NOT EXISTS(SELECT 1 FROM public.erp_receivables WHERE sale_id=sale AND due_date=effective AND paid=25) OR NOT EXISTS(SELECT 1 FROM public.erp_sale_receipts WHERE sale_id=sale AND (issued_at AT TIME ZONE 'America/Sao_Paulo')::date=effective) THEN RAISE EXCEPTION 'Financeiro ou recibo fora da data';END IF;
 IF (SELECT current_inventory FROM public.products WHERE id=product)<>9 OR (SELECT count(*) FROM public.erp_stock_movements WHERE sale_id=sale)<>1 THEN RAISE EXCEPTION 'Estoque duplicado';END IF;
 IF NOT EXISTS(SELECT 1 FROM public.erp_sale_events WHERE sale_id=sale AND event_type='sale_backdated' AND (occurred_at AT TIME ZONE 'America/Sao_Paulo')::date=today) THEN RAISE EXCEPTION 'Auditoria perdeu data real';END IF;
 PERFORM set_config('request.jwt.claim.sub',admin::text,true);
 report:=public.pamda_operation_read('profitability',effective,effective);
 IF NOT EXISTS(SELECT 1 FROM jsonb_array_elements(report->'rows')v WHERE v->>'id'=sale::text AND (v->>'product_cost')::numeric=5) THEN RAISE EXCEPTION 'Lucratividade não entrou no período retroativo';END IF;
 report:=public.pamda_operation_read('reports',today,today);
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(report->'rows')v WHERE v->>'id'=sale::text) THEN RAISE EXCEPTION 'Venda entrou no dia de operação';END IF;
 BEGIN PERFORM public.pamda_finalize_sale_dated(sale,'[]',request,today+1);RAISE EXCEPTION 'Data futura aceita';EXCEPTION WHEN raise_exception THEN IF sqlerrm='Data futura aceita' THEN RAISE;END IF;END;
 BEGIN PERFORM public.pamda_finalize_sale_dated(sale,'[]',request,effective-1);RAISE EXCEPTION 'Repetição alterou data';EXCEPTION WHEN raise_exception THEN IF sqlerrm='Repetição alterou data' THEN RAISE;END IF;END;
 -- A retroactive aggregate must also date its preserved source orders in financial reporting.
 INSERT INTO public.erp_sales(customer_id,branch_id,created_by,order_number,subtotal,shipping_charged,shipping_confirmed) VALUES(customer,branch,admin,n+1,12.5,0,true) RETURNING id INTO source1;
 INSERT INTO public.erp_sales(customer_id,branch_id,created_by,order_number,subtotal,shipping_charged,shipping_confirmed) VALUES(customer,branch,admin,n+2,12.5,0,true) RETURNING id INTO source2;
 INSERT INTO public.erp_sale_merges(request_key,actor_user_id,sale_id,source_ids,preserve_originals) VALUES(gen_random_uuid(),admin,sale,ARRAY[source1,source2],true);
 IF (SELECT count(*) FROM pamda_private.reporting_sales WHERE id IN(source1,source2) AND status='confirmed' AND (confirmed_at AT TIME ZONE 'America/Sao_Paulo')::date=effective)<>2 OR EXISTS(SELECT 1 FROM pamda_private.reporting_sales WHERE id=sale) THEN RAISE EXCEPTION 'Mesclagem duplicada ou com data incorreta';END IF;
 UPDATE public.erp_user_permission_overrides SET allowed=false WHERE user_id='b80e49b3-f87e-4ae5-a041-ed1c63c127c1' AND permission_key='sales.backdate';
 PERFORM set_config('request.jwt.claim.sub','b80e49b3-f87e-4ae5-a041-ed1c63c127c1',true);
 BEGIN PERFORM public.pamda_finalize_sale_dated(gen_random_uuid(),'[]',gen_random_uuid(),effective);RAISE EXCEPTION 'Usuário sem permissão retroativa passou';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
END $qa$;
ROLLBACK;
