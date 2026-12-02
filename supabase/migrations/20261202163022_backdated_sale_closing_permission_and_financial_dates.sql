ALTER TABLE public.erp_sales ADD COLUMN confirmation_recorded_at timestamptz;
INSERT INTO public.erp_permission_catalog(key,description) VALUES('sales.backdate','Fechar venda com data retroativa');
INSERT INTO public.erp_role_permissions(role,permission_key,allowed) VALUES('admin_gerencial','sales.backdate',true) ON CONFLICT(role,permission_key) DO UPDATE SET allowed=true;
-- Preserve every existing permission; enable this action for the confirmed Pâmela ERP profile.
INSERT INTO public.erp_user_permission_overrides(user_id,permission_key,allowed,reason,assigned_by)
 SELECT user_id,'sales.backdate',true,'Fechamento retroativo autorizado pela direção','d51cf35c-7f3d-4148-afb2-baab828b254b'::uuid FROM public.erp_user_profiles WHERE user_id='b80e49b3-f87e-4ae5-a041-ed1c63c127c1' AND active
 ON CONFLICT(user_id,permission_key) DO UPDATE SET allowed=true,reason=excluded.reason,assigned_by=excluded.assigned_by,updated_at=now();
CREATE OR REPLACE FUNCTION public.pamda_finalize_sale(p_sale_id uuid, p_payments jsonb, p_request_key uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare s public.erp_sales%rowtype; i record; c record; p jsonb; v_sum numeric:=0; v_paid numeric:=0; v_cost numeric;
 v_amount numeric; v_status text; v_key uuid:=gen_random_uuid(); v_due integer; v_after boolean; v_snap jsonb;
begin
 perform pamda_private.require_permission('sales.confirm');
 if p_request_key is null then raise exception 'Chave da operação obrigatória'; end if;
 select * into s from public.erp_sales where id=p_sale_id for update;
 if not found then raise exception 'Venda não encontrada'; end if;
 if s.status='confirmed' and not s.is_test and s.finalize_key=p_request_key then return jsonb_build_object('sale_id',s.id,'status','confirmed'); end if;
 if s.status<>'draft' or s.order_number is null or not s.shipping_confirmed then raise exception 'Venda precisa estar pendente, numerada e com frete confirmado'; end if;
 
 if not exists(select 1 from public.erp_sale_items where sale_id=s.id) then raise exception 'Inclua produtos'; end if;
 if (select sum(line_subtotal) from public.erp_sale_items where sale_id=s.id) is distinct from s.subtotal then raise exception 'Total dos itens divergente. Salve a venda novamente'; end if;
 if jsonb_typeof(p_payments) is distinct from 'array' or jsonb_array_length(p_payments)>20 then raise exception 'Pagamentos inválidos'; end if;
 for p in select value from jsonb_array_elements(p_payments) loop
 v_amount:=(p->>'amount')::numeric; v_status:=p->>'status';
 if v_amount is null or v_amount<=0 or v_amount>1000000 or v_amount<>round(v_amount,2) or v_amount='NaN'::numeric or v_status is null or v_status not in ('pending','scheduled','paid')
 or coalesce(p->>'channel','erp')<>'erp' then raise exception 'Informe pagamento válido pelo ERP'; end if;
 if p->>'method_code'='credito_cliente' then raise exception 'Créditos de teste não podem quitar vendas reais'; end if;
 if not exists(select 1 from public.erp_payment_methods where code=p->>'method_code' and active) then raise exception 'Forma de pagamento inativa'; end if;
 if v_status='paid' then
 -- sales.confirm authorizes receiving this sale only.
 -- Referência opcional: recebimento conferido pelo operador.
 v_paid:=v_paid+v_amount; end if;
 if v_status='scheduled' and nullif(p->>'scheduled_for','') is null then raise exception 'Informe o vencimento agendado'; end if;
 insert into public.erp_real_payments(sale_id,method_code,amount,status,channel,scheduled_for,paid_at,reference,actor_user_id)
 values(s.id,p->>'method_code',v_amount,v_status,'erp',nullif(p->>'scheduled_for','')::timestamptz,
 case when v_status='paid' then now() end,nullif(p->>'reference',''),auth.uid());
 v_sum:=v_sum+v_amount;
 end loop;
 if v_sum<>s.total then raise exception 'Soma dos pagamentos deve corresponder ao total'; end if;
 perform pamda_private.check_production_items(s.id,(select jsonb_agg(jsonb_build_object('product_id',product_id,'quantity',quantity,'customization',customization)) from public.erp_sale_items where sale_id=s.id));
 -- Lock all catalog rows in deterministic order, including kit components.
 perform 1 from public.products where id in (
 select product_id from public.erp_sale_items where sale_id=s.id union
 select k.component_product_id from public.kit_components k join public.erp_sale_items si on si.product_id=k.kit_product_id where si.sale_id=s.id
 ) order by id for update;
 for i in select si.*,pr.type,pr.current_cost,pr.managerial_cost,pr.controls_inventory,pr.stock_verified from public.erp_sale_items si join public.products pr on pr.id=si.product_id where si.sale_id=s.id loop
 v_cost:=i.current_cost;
 if i.type='kit' then
 if not exists(select 1 from public.kit_components where kit_product_id=i.product_id) then raise exception 'Kit sem componentes'; end if;
 if exists(select 1 from public.kit_components k join public.products pr on pr.id=k.component_product_id where k.kit_product_id=i.product_id and pr.type='kit') then raise exception 'Kit aninhado precisa ser desmembrado antes da venda'; end if;
 select case when bool_and(pr.current_cost is not null) then sum(k.quantity*pr.current_cost) end into v_cost from public.kit_components k join public.products pr on pr.id=k.component_product_id where k.kit_product_id=i.product_id;
 end if;
 update public.erp_sale_items set direct_unit_cost_snapshot=v_cost,unit_cost_snapshot=coalesce(i.managerial_cost,v_cost),cost_verified=(coalesce(i.managerial_cost,v_cost) is not null) where id=i.id;
 end loop;
 for c in select product_id,sum(qty) qty from (
 select si.product_id,si.quantity qty from public.erp_sale_items si join public.products pr on pr.id=si.product_id where si.sale_id=s.id and NOT pamda_private.production_item_managed(si.sale_id,si.customization,si.product_id,si.quantity) and pr.controls_inventory and pr.type<>'kit'
 union all select k.component_product_id,si.quantity*k.quantity from public.erp_sale_items si join public.kit_components k on k.kit_product_id=si.product_id join public.products pr on pr.id=k.component_product_id where si.sale_id=s.id and NOT pamda_private.production_item_managed(si.sale_id,si.customization,si.product_id,si.quantity) and pr.controls_inventory
 ) x group by product_id order by product_id loop
 
 if exists(select 1 from public.products where id=c.product_id and (not stock_verified or current_inventory<c.qty)) then
 perform pamda_private.audit('sale.stock_shortage',s.id,jsonb_build_object('product_id',c.product_id,'quantity',c.qty,'inventory',(select current_inventory from public.products where id=c.product_id)));
 end if;
 
 update public.products set current_inventory=current_inventory-c.qty,updated_at=now() where id=c.product_id;
 insert into public.erp_stock_movements(product_id,sale_id,quantity,balance_after,kind,unit_cost,reason,request_key,actor_user_id)
 select id,s.id,-c.qty,current_inventory,'sale',current_cost,'Venda '||s.order_number,v_key,auth.uid() from public.products where id=c.product_id;
 end loop;
 select coalesce(t.due_days,0) into v_due from public.erp_payment_terms t where t.id=s.payment_term_id;
 insert into public.erp_receivables(sale_id,due_date,total,paid) values(s.id,(now() at time zone 'America/Sao_Paulo')::date+coalesce(v_due,0),s.total,v_paid);
 select production_after_payment into v_after from public.erp_operational_settings where singleton;
 insert into public.erp_production_jobs(sale_id,status) values(s.id,case when v_after and v_paid<s.total then 'blocked' else 'queued' end);
 insert into public.erp_deliveries(sale_id) values(s.id);
 update public.erp_sales set status='confirmed',is_test=false,confirmed_at=now(),confirmation_recorded_at=now(),finalize_key=p_request_key,updated_at=now() where id=s.id;
 select jsonb_build_object('order_number',s.order_number,'customer',s.customer_snapshot,'branch',s.branch_snapshot,'total',s.total,
 'items',(select jsonb_agg(to_jsonb(si)-'unit_cost_snapshot'-'cost_verified') from public.erp_sale_items si where si.sale_id=s.id),
 'company',(select to_jsonb(st) from public.erp_operational_settings st where singleton)) into v_snap;
 insert into public.erp_sale_receipts(sale_id,receipt_number,receipt_snapshot,issued_at) values(s.id,s.order_number::text,v_snap,now());
 insert into public.erp_sale_events(sale_id,actor_user_id,event_type,details) values(s.id,auth.uid(),'sale_finalized',jsonb_build_object('total',s.total));
 perform pamda_private.audit('sale.finalized',s.id,jsonb_build_object('total',s.total));
 return jsonb_build_object('sale_id',s.id,'status','confirmed');
end $function$
;
CREATE FUNCTION public.pamda_finalize_sale_dated(p_sale_id uuid,p_payments jsonb,p_request_key uuid,p_closing_date date) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE s public.erp_sales%rowtype;today date:=(now() AT TIME ZONE 'America/Sao_Paulo')::date;effective date:=coalesce(p_closing_date,today);stamp timestamptz;result jsonb;
BEGIN
 PERFORM pamda_private.require_permission('sales.confirm');
 IF effective>today THEN RAISE EXCEPTION 'A data do fechamento não pode ser futura';END IF;
 IF effective<today THEN PERFORM pamda_private.require_permission('sales.backdate');END IF;
 IF p_request_key IS NULL THEN RAISE EXCEPTION 'Chave da operação obrigatória';END IF;
 SELECT * INTO s FROM public.erp_sales WHERE id=p_sale_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Venda não encontrada';END IF;
 IF s.status='confirmed' AND NOT s.is_test AND s.finalize_key=p_request_key THEN
  IF (s.confirmed_at AT TIME ZONE 'America/Sao_Paulo')::date<>effective THEN RAISE EXCEPTION 'Esta operação já foi concluída com outra data. Consulte a venda';END IF;
  RETURN jsonb_build_object('sale_id',s.id,'status','confirmed','closing_date',effective);
 END IF;
 -- The original guarded finalizer retains stock, cost, payment and production invariants.
 result:=public.pamda_finalize_sale(p_sale_id,p_payments,p_request_key);
 stamp:=(effective+(now() AT TIME ZONE 'America/Sao_Paulo')::time) AT TIME ZONE 'America/Sao_Paulo';
 UPDATE public.erp_sales SET confirmed_at=stamp,confirmation_recorded_at=now() WHERE id=p_sale_id;
 UPDATE public.erp_real_payments SET paid_at=stamp WHERE sale_id=p_sale_id AND status='paid';
 UPDATE public.erp_receivables SET due_date=due_date+(effective-today) WHERE sale_id=p_sale_id;
 UPDATE public.erp_sale_receipts SET issued_at=stamp,receipt_snapshot=receipt_snapshot||jsonb_build_object('closing_date',effective,'recorded_at',now()) WHERE sale_id=p_sale_id;
 IF effective<today THEN
  INSERT INTO public.erp_sale_events(sale_id,actor_user_id,event_type,details) VALUES(p_sale_id,auth.uid(),'sale_backdated',jsonb_build_object('closing_date',effective,'recorded_at',now(),'previous_default_date',today));
  PERFORM pamda_private.audit('sale.backdated',p_sale_id,jsonb_build_object('closing_date',effective,'recorded_at',now()));
 END IF;
 RETURN result||jsonb_build_object('closing_date',effective);
END $$;
REVOKE ALL ON FUNCTION public.pamda_finalize_sale_dated(uuid,jsonb,uuid,date) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.pamda_finalize_sale_dated(uuid,jsonb,uuid,date) TO authenticated;
CREATE OR REPLACE VIEW pamda_private.reporting_sales WITH(security_invoker=true) AS  WITH sources AS (
         SELECT s_1.id,
            s_1.customer_id,
            s_1.branch_id,
            s_1.created_by,
            s_1.status,
            s_1.created_at,
            s_1.updated_at,
            s_1.confirmed_at,
            s_1.payment_method_id,
            s_1.payment_term_id,
            s_1.customer_snapshot,
            s_1.branch_snapshot,
            s_1.seller_snapshot,
            s_1.notes,
            s_1.discount_reason,
            s_1.subtotal,
            s_1.discount_amount,
            s_1.shipping_charged,
            s_1.shipping_actual_cost,
            s_1.total,
            s_1.draft_key,
            s_1.shipping_confirmed,
            s_1.cancelled_at,
            s_1.cancelled_by,
            s_1.cancellation_reason,
            s_1.order_number,
            s_1.first_product_at,
            s_1.is_test,
            s_1.test_finalize_key,
            s_1.test_confirmed_by,
            s_1.finalize_key,
            s_1.internal_notes,
            m.sale_id AS closing_id,
            t.status AS closing_status,
            t.shipping_actual_cost AS closing_delivery_cost,
            t.shipping_charged AS closing_shipping,
            t.discount_amount AS closing_discount,
            sum(s_1.shipping_charged) OVER (PARTITION BY m.sale_id) AS original_shipping,
            sum(s_1.discount_amount) OVER (PARTITION BY m.sale_id) AS original_discount
           FROM erp_sales s_1
             LEFT JOIN erp_sale_merges m ON (s_1.id = ANY (m.source_ids)) AND m.preserve_originals
             LEFT JOIN erp_sales t ON t.id = m.sale_id
          WHERE NOT (EXISTS ( SELECT 1
                   FROM erp_sale_merges closing
                  WHERE closing.sale_id = s_1.id AND closing.preserve_originals))
        ), weighted AS (
         SELECT s_1.id,
            s_1.customer_id,
            s_1.branch_id,
            s_1.created_by,
            s_1.status,
            s_1.created_at,
            s_1.updated_at,
            s_1.confirmed_at,
            s_1.payment_method_id,
            s_1.payment_term_id,
            s_1.customer_snapshot,
            s_1.branch_snapshot,
            s_1.seller_snapshot,
            s_1.notes,
            s_1.discount_reason,
            s_1.subtotal,
            s_1.discount_amount,
            s_1.shipping_charged,
            s_1.shipping_actual_cost,
            s_1.total,
            s_1.draft_key,
            s_1.shipping_confirmed,
            s_1.cancelled_at,
            s_1.cancelled_by,
            s_1.cancellation_reason,
            s_1.order_number,
            s_1.first_product_at,
            s_1.is_test,
            s_1.test_finalize_key,
            s_1.test_confirmed_by,
            s_1.finalize_key,
            s_1.internal_notes,
            s_1.closing_id,
            s_1.closing_status,
            s_1.closing_delivery_cost,
            s_1.closing_shipping,
            s_1.closing_discount,
            s_1.original_shipping,
            s_1.original_discount,
                CASE
                    WHEN s_1.original_shipping > 0::numeric THEN s_1.shipping_charged
                    ELSE 1::numeric
                END AS shipping_weight,
                CASE
                    WHEN s_1.closing_discount >= s_1.original_discount THEN s_1.subtotal - s_1.discount_amount
                    ELSE s_1.discount_amount
                END AS discount_weight
           FROM sources s_1
        ), allocated AS (
         SELECT s_1.id,
            s_1.customer_id,
            s_1.branch_id,
            s_1.created_by,
            s_1.status,
            s_1.created_at,
            s_1.updated_at,
            s_1.confirmed_at,
            s_1.payment_method_id,
            s_1.payment_term_id,
            s_1.customer_snapshot,
            s_1.branch_snapshot,
            s_1.seller_snapshot,
            s_1.notes,
            s_1.discount_reason,
            s_1.subtotal,
            s_1.discount_amount,
            s_1.shipping_charged,
            s_1.shipping_actual_cost,
            s_1.total,
            s_1.draft_key,
            s_1.shipping_confirmed,
            s_1.cancelled_at,
            s_1.cancelled_by,
            s_1.cancellation_reason,
            s_1.order_number,
            s_1.first_product_at,
            s_1.is_test,
            s_1.test_finalize_key,
            s_1.test_confirmed_by,
            s_1.finalize_key,
            s_1.internal_notes,
            s_1.closing_id,
            s_1.closing_status,
            s_1.closing_delivery_cost,
            s_1.closing_shipping,
            s_1.closing_discount,
            s_1.original_shipping,
            s_1.original_discount,
            s_1.shipping_weight,
            s_1.discount_weight,
            sum(s_1.shipping_weight) OVER (PARTITION BY s_1.closing_id) AS total_shipping_weight,
            sum(s_1.shipping_weight) OVER (PARTITION BY s_1.closing_id ORDER BY s_1.created_at, s_1.id ROWS UNBOUNDED PRECEDING) AS cumulative_shipping_weight,
            sum(s_1.discount_weight) OVER (PARTITION BY s_1.closing_id) AS total_discount_weight,
            sum(s_1.discount_weight) OVER (PARTITION BY s_1.closing_id ORDER BY s_1.created_at, s_1.id ROWS UNBOUNDED PRECEDING) AS cumulative_discount_weight
           FROM weighted s_1
        ), adjusted AS (
         SELECT s_1.id,
            s_1.customer_id,
            s_1.branch_id,
            s_1.created_by,
            s_1.status,
            s_1.created_at,
            s_1.updated_at,
            s_1.confirmed_at,
            s_1.payment_method_id,
            s_1.payment_term_id,
            s_1.customer_snapshot,
            s_1.branch_snapshot,
            s_1.seller_snapshot,
            s_1.notes,
            s_1.discount_reason,
            s_1.subtotal,
            s_1.discount_amount,
            s_1.shipping_charged,
            s_1.shipping_actual_cost,
            s_1.total,
            s_1.draft_key,
            s_1.shipping_confirmed,
            s_1.cancelled_at,
            s_1.cancelled_by,
            s_1.cancellation_reason,
            s_1.order_number,
            s_1.first_product_at,
            s_1.is_test,
            s_1.test_finalize_key,
            s_1.test_confirmed_by,
            s_1.finalize_key,
            s_1.internal_notes,
            s_1.closing_id,
            s_1.closing_status,
            s_1.closing_delivery_cost,
            s_1.closing_shipping,
            s_1.closing_discount,
            s_1.original_shipping,
            s_1.original_discount,
            s_1.shipping_weight,
            s_1.discount_weight,
            s_1.total_shipping_weight,
            s_1.cumulative_shipping_weight,
            s_1.total_discount_weight,
            s_1.cumulative_discount_weight,
                CASE
                    WHEN s_1.closing_id IS NOT NULL THEN round((s_1.closing_shipping - s_1.original_shipping) * s_1.cumulative_shipping_weight / s_1.total_shipping_weight, 2) - round((s_1.closing_shipping - s_1.original_shipping) * (s_1.cumulative_shipping_weight - s_1.shipping_weight) / s_1.total_shipping_weight, 2)
                    ELSE 0::numeric
                END AS shipping_delta,
                CASE
                    WHEN s_1.closing_id IS NOT NULL AND s_1.closing_discount <> s_1.original_discount THEN round((s_1.closing_discount - s_1.original_discount) * s_1.cumulative_discount_weight / NULLIF(s_1.total_discount_weight, 0::numeric), 2) - round((s_1.closing_discount - s_1.original_discount) * (s_1.cumulative_discount_weight - s_1.discount_weight) / NULLIF(s_1.total_discount_weight, 0::numeric), 2)
                    ELSE 0::numeric
                END AS discount_delta
           FROM allocated s_1
        )
 SELECT id,
    order_number,
        CASE
            WHEN closing_id IS NOT NULL THEN coalesce((SELECT closing.confirmed_at FROM public.erp_sales closing WHERE closing.id=s.closing_id AND closing.confirmation_recorded_at IS NOT NULL AND (closing.confirmed_at AT TIME ZONE 'America/Sao_Paulo')::date<(closing.confirmation_recorded_at AT TIME ZONE 'America/Sao_Paulo')::date),created_at)
            ELSE confirmed_at
        END AS confirmed_at,
    customer_id,
    customer_snapshot,
    (total + shipping_delta - COALESCE(discount_delta, 0::numeric))::numeric(12,2) AS total,
    subtotal,
    (discount_amount + COALESCE(discount_delta, 0::numeric))::numeric(12,2) AS discount_amount,
    (shipping_charged + shipping_delta)::numeric(12,2) AS shipping_charged,
        CASE
            WHEN closing_id IS NOT NULL AND closing_delivery_cost IS NOT NULL THEN round(closing_delivery_cost * cumulative_shipping_weight / total_shipping_weight, 2) - round(closing_delivery_cost * (cumulative_shipping_weight - shipping_weight) / total_shipping_weight, 2)
            ELSE shipping_actual_cost
        END AS shipping_actual_cost,
        CASE
            WHEN closing_id IS NOT NULL THEN closing_status
            ELSE status
        END AS status,
    is_test
   FROM adjusted s;;
NOTIFY pgrst,'reload schema';

