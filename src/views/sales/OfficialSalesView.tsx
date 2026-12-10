import {SaleFinalizationModal} from './SaleFinalizationModal';
import {paymentsService} from '../../services/paymentsService';
import type {PaymentCatalog} from '../../types/payments';
import {hasPermission} from '../../services/permissions';
import {customizationSummary} from '../../services/itemCustomization';
import {SaleMovementModal} from './SaleMovementModal';
import React,{useCallback,useEffect,useRef,useState} from 'react';
import {Search,RefreshCw,X,ChevronDown,ChevronUp,Printer,Check,Eye,Trash2,FileText,Camera} from 'lucide-react';
import {CollectionPrintModal} from '../../components/CollectionPrintModal';
import {collectionPrintData,type CollectionPrintData} from '../../services/collectionPrint';
import {authService} from '../../services/auth';
import {pendingSalesService,saleWorkspace,pauseSaleSync,resumeSaleSync} from '../../services/saleWorkspace';
import {dbCents,saleCustomerName,saleCustomerCode,snapshotText} from '../../services/pendingSaleMapping';
import {formatMoney} from '../../services/salePricing';
import type {PendingSaleRow,OfficialSaleStatus,SaleDetails} from '../../types/pendingSales';
import type {TestPaymentRecord} from '../../types/testSales';
import type {ReceiptDocumentData} from '../../types/receipt';
import {testSalesService} from '../../services/testSales';
import {realSales} from '../../services/realSales';
import {pendingReceiptDocument} from '../../services/pendingReceipt';
import {testReceiptDocument} from '../../services/testReceipt';
import {ReceiptPreviewModal} from '../../components/receipt/ReceiptPreviewModal';

type Row=PendingSaleRow&{status:OfficialSaleStatus;is_test?:boolean|null};
const date=(value:string|null)=>value?new Date(value).toLocaleString('pt-BR',{timeZone:'America/Sao_Paulo'}):'Não informado';
const label=(status:OfficialSaleStatus,isTest=false)=>status==='draft'?'Pendente':status==='cancelled'?'Cancelada':isTest?'Concluída - TESTE':'Confirmada';
const eventLabels:Record<string,string>={sale_started:'Venda iniciada',draft_saved:'Pendência salva',sale_cancelled:'Venda cancelada',test_sale_finalized:'Venda concluída em TESTE'};

export function OfficialSalesView({onContinue,customerId,refreshToken=0}:{onContinue():void;customerId?:string;refreshToken?:number}){
  const user=authService.getCurrentUser()!;
  const [quickClosing,setQuickClosing]=useState<{details:SaleDetails;catalog:PaymentCatalog}|null>(null);
  const [openingOrder,setOpeningOrder]=useState<{id:string;label:string}|null>(null);
  const [closingError,setClosingError]=useState('');
  const [pendingReceipt,setPendingReceipt]=useState<ReceiptDocumentData|null>(null);
  const [collectionPrint,setCollectionPrint]=useState<CollectionPrintData|null>(null);
  const closeCollectionPrint=useCallback(()=>setCollectionPrint(null),[]);
  const closePendingReceipt=useCallback(()=>setPendingReceipt(null),[]);
  const [movementSale,setMovementSale]=useState<string|null>(null);
  const [history,setHistory]=useState(false),[query,setQuery]=useState('');
  const [rows,setRows]=useState<Row[]>([]),[loading,setLoading]=useState(true),[error,setError]=useState('');
  const [permissions,setPermissions]=useState({draft:false,cancel:false,confirm:false}),[permissionError,setPermissionError]=useState('');
  const [details,setDetails]=useState<SaleDetails|null>(null),[cancelTarget,setCancelTarget]=useState<Row|null>(null);
  const [reason,setReason]=useState(''),[busy,setBusy]=useState(false),[notice,setNotice]=useState('');
  const [discardTarget,setDiscardTarget]=useState<Row|null>(null);
  const [testPayments,setTestPayments]=useState<TestPaymentRecord[]>([]);
  const [testReceipt,setTestReceipt]=useState<ReceiptDocumentData|null>(null);
  const [showTestReceipt,setShowTestReceipt]=useState(false);
  const [expanded,setExpanded]=useState<Record<string,SaleDetails|null>>({});
  const [expandedIds,setExpandedIds]=useState<string[]>([]),[selected,setSelected]=useState<string[]>([]),[mergeReview,setMergeReview]=useState(false);
  const mergeKey=useRef(crypto.randomUUID());
  const toggleProducts=async(row:Row)=>{if(expandedIds.includes(row.id)){setExpandedIds(ids=>ids.filter(id=>id!==row.id));return;}setExpandedIds(ids=>[...ids,row.id]);try{const value=await pendingSalesService.details(user.id,row.id);setExpanded(prev=>({...prev,[row.id]:value}));}catch(e){setError(e instanceof Error?e.message:'Erro ao consultar produtos.');setExpandedIds(ids=>ids.filter(id=>id!==row.id));}};
  const selectedCustomerId=rows.find(row=>selected.includes(row.id))?.customer_id;
  const selectionValid=selected.length>=2&&selected.every(id=>rows.some(row=>row.id===id&&row.customer_id===selectedCustomerId&&row.mergeRole!=='closing'));
  const merge=async()=>{if(busy||!selectionValid)return;setBusy(true);setError('');try{for(const id of selected)await pauseSaleSync(user.id,id);const value=await pendingSalesService.merge(user.id,selected,mergeKey.current);await saleWorkspace(user.id).open(value);setMergeReview(false);setSelected([]);onContinue();}catch(e){for(const id of selected)resumeSaleSync(user.id,id);setError(e instanceof Error?e.message:'Erro ao mesclar.');}finally{setBusy(false);}};
  const revision=useRef(0);
  const reload=useCallback(async()=>{
    const token=++revision.current;setLoading(true);setError('');
    try{
      await saleWorkspace(user.id).flush();
      const result=await pendingSalesService.list(user.id,history,customerId);
      if(token===revision.current){const available=result.filter(row=>row.is_test!==true||row.status==='draft');setRows(available);setSelected(ids=>ids.filter(id=>available.some(row=>row.id===id&&row.status==='draft')));}
    }catch(error){if(token===revision.current){setRows([]);setError(error instanceof Error?error.message:'Erro ao consultar vendas.');}}
    finally{if(token===revision.current)setLoading(false);}
  },[user.id,history,customerId,refreshToken]);
  const loadPermissions=useCallback(async()=>{
    setPermissionError('');setPermissions({draft:false,cancel:false,confirm:false});
    try{
      const [draft,cancel,confirm]=await pendingSalesService.hasPermissions(user.id,['sales.draft','sales.cancel','sales.confirm']);
      setPermissions({draft,cancel,confirm});
    }catch(error){setPermissionError(error instanceof Error?error.message:'Não foi possível verificar permissões.');}
  },[user.id]);
  useEffect(()=>{setSelected([]);setQuery('');setExpandedIds([]);setMergeReview(false);mergeKey.current=crypto.randomUUID();},[history,customerId,refreshToken]);
  useEffect(()=>{void reload();return()=>{revision.current++;};},[reload]);
  useEffect(()=>{void loadPermissions();},[loadPermissions,refreshToken]);
  const openDetails=async(row:Row)=>{
    if(row.status!=='draft'&&row.is_test!==true){setMovementSale(row.id);return;}
    setBusy(true);setError('');setTestPayments([]);setTestReceipt(null);setShowTestReceipt(false);
    try{
      const value=await pendingSalesService.details(user.id,row.id);if(value.sale.status==='confirmed'&&value.sale.is_test===false)setTestReceipt(await realSales.receipt(user.id,value));
      setDetails(value);
      if(value.sale.status==='confirmed'&&value.sale.is_test===true){
        const [payments,receipt]=await Promise.all([testSalesService.payments(user.id,row.id),testSalesService.receipt(user.id,row.id)]);
        setTestPayments(payments);setTestReceipt(testReceiptDocument(value,receipt));
      }
    }catch(error){setError(error instanceof Error?error.message:'Erro ao abrir detalhes.');}finally{setBusy(false);}
  };
  const openQuickClosing=async(row:Row)=>{
    if(busy)return;
    setBusy(true);setClosingError('');
    try{
      if(!await pendingSalesService.hasPermission(user.id,'sales.confirm')){
        setPermissions(value=>({...value,confirm:false}));
        throw new Error('Seu usuário não tem permissão para fechar pedidos.');
      }
      if(!await saleWorkspace(user.id).flush())throw new Error('Há alterações não salvas. Salve a venda antes de fechar o pedido.');
      await pauseSaleSync(user.id,row.id);
      const [details,catalog]=await Promise.all([pendingSalesService.details(user.id,row.id),paymentsService.catalog(user.id)]);
      if(details.sale.status!=='draft'||details.sale.is_test===true)throw new Error('Este pedido não está pendente. Atualize a lista.');
      if(details.sale.order_number===null||!details.items.length||details.sale.first_product_at===null||!details.sale.shipping_confirmed||details.sale.shipping_charged===null)
        throw new Error('O pedido precisa ter número, produtos e frete confirmado (inclusive zero). Abra o pedido para completar os dados.');
      if(!catalog.methods.some(method=>method.active&&method.code!=='credito_cliente'))throw new Error('Não há forma de pagamento ativa para fechar o pedido.');
      setQuickClosing({details,catalog});
    }catch(error){resumeSaleSync(user.id,row.id);setClosingError(error instanceof Error?error.message:'Não foi possível preparar o fechamento.');}
    finally{setBusy(false);}
  };
  const closeQuickClosing=()=>{if(quickClosing)resumeSaleSync(user.id,quickClosing.details.sale.id);setQuickClosing(null);};
  const completeQuickClosing=(confirmed:SaleDetails)=>{
    saleWorkspace(user.id).acceptClosed(confirmed);setQuickClosing(null);setClosingError('');
    setSelected(ids=>ids.filter(id=>id!==confirmed.sale.id));
    setNotice('Pedido '+confirmed.sale.order_number+' fechado com sucesso.');void reload();
  };
  const openPendingReceipt=async(row:Row)=>{
    if(busy)return;
    setBusy(true);setError('');
    try{setPendingReceipt(pendingReceiptDocument(await pendingSalesService.details(user.id,row.id)));}
    catch(error){setError(error instanceof Error?error.message:'Não foi possível abrir o recibo.');}
    finally{setBusy(false);}
  };
  const confirmTestPayment=async(payment:TestPaymentRecord)=>{
    if(!hasPermission(user,'finance.manage')||payment.channel!=='erp'||payment.status==='paid')return;
    const reference=window.prompt('Informe a referência ou justificativa para confirmar o pagamento de TESTE:')||'';
    if(!reference.trim())return;
    setBusy(true);setError('');
    try{await testSalesService.confirmPayment(user.id,payment.id,reference);setTestPayments(await testSalesService.payments(user.id,payment.saleId));setNotice('Pagamento confirmado no ambiente de TESTE.');}
    catch(error){setError(error instanceof Error?error.message:'Não foi possível confirmar o pagamento de teste.');}
    finally{setBusy(false);}
  };
  const continueSale=async(row:Row)=>{
    if(busy)return;
    setOpeningOrder({id:row.id,label:row.order_number===null?'sem número':String(row.order_number)});setBusy(true);setError('');
    try{
      const value=await pendingSalesService.details(user.id,row.id);
      if(value.sale.status!=='draft')throw new Error('Esta venda não está pendente. Atualize a consulta.');
      if(value.sale.created_by!==user.id&&!permissions.confirm)throw new Error('Somente o responsável ou a administração pode continuar esta venda.');
      await saleWorkspace(user.id).open(value);onContinue();
    }catch(error){setError(error instanceof Error?error.message:'Erro ao continuar venda.');}finally{setBusy(false);setOpeningOrder(null);}
  };
  const cancel=async()=>{
    if(!cancelTarget||!reason.trim())return;
    setBusy(true);setError('');
    try{
      await pauseSaleSync(user.id,cancelTarget.id);
      const value=await pendingSalesService.cancel(user.id,cancelTarget.id,reason);
      // Refresh the current workspace status without permitting a later save.
      saleWorkspace(user.id).acceptClosed(value);
      setDetails(value);setCancelTarget(null);setReason('');setNotice('Venda cancelada. O registro e o histórico foram preservados.');await reload();
    }catch(error){resumeSaleSync(user.id,cancelTarget.id);setError(error instanceof Error?error.message:'Erro ao cancelar.');}
    finally{setBusy(false);}
  };
  const discard=async()=>{
    if(!discardTarget||!permissions.draft)return;
    setBusy(true);setError('');
    try{
      await pauseSaleSync(user.id,discardTarget.id);
      const current=await pendingSalesService.details(user.id,discardTarget.id);
      if(current.sale.status!=='draft'||current.sale.first_product_at!==null||current.items.length)throw new Error('Esta venda já foi utilizada. O descarte não está disponível; consulte o histórico.');
      if(!await pendingSalesService.discardEmpty(user.id,current.sale.id))throw new Error('O servidor não confirmou o descarte. O registro foi preservado para revisão.');
      saleWorkspace(user.id).acceptDiscarded(current.sale.id);
      setDetails(null);setDiscardTarget(null);setNotice('Descarte confirmado pelo PAMDA CORE. A numeração é gerenciada exclusivamente pelo servidor.');await reload();
    }catch(error){resumeSaleSync(user.id,discardTarget.id);setError(error instanceof Error?error.message:'Não foi possível confirmar o descarte.');}
    finally{setBusy(false);}
  };
  const normalize=(value:string)=>value.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLocaleLowerCase('pt-BR');
  const matches=rows.filter(row=>normalize([saleCustomerName(row),saleCustomerCode(row),row.seller_snapshot].join(' ')).includes(normalize(query.trim())));
  const visibleSelectable=matches.filter(row=>row.status==='draft');
  const allVisibleSelected=visibleSelectable.length>0&&visibleSelectable.every(row=>selected.includes(row.id));
  const someVisibleSelected=visibleSelectable.some(row=>selected.includes(row.id));
  const toggleVisibleSelection=(checked:boolean)=>{
    const ids=new Set(visibleSelectable.map(row=>row.id));mergeKey.current=crypto.randomUUID();
    setSelected(previous=>checked?[...new Set([...previous,...ids])]:previous.filter(id=>!ids.has(id)));
  };
  const visibleTotal=matches.reduce((sum,row)=>sum+dbCents(row.total),0);
  const selectedRows=rows.filter(row=>selected.includes(row.id));
  const selectedTotal=selectedRows.reduce((sum,row)=>sum+dbCents(row.total),0);
  const printSelectionValid=selectedRows.length>0&&new Set(selectedRows.map(row=>row.customer_id)).size===1;
  const prepareCollectionPrint=async(chosen:Row[])=>{
    if(busy)return;setBusy(true);setError('');
    try{
      if(!chosen.length||new Set(chosen.map(row=>row.customer_id)).size!==1)throw new Error('Selecione pedidos de um único cliente para produzir a cobrança.');
      const documents:SaleDetails[]=[];
      for(let index=0;index<chosen.length;index+=4)documents.push(...await Promise.all(chosen.slice(index,index+4).map(row=>pendingSalesService.details(user.id,row.id))));
      const imageData=collectionPrintData(documents);
      const parentIds=[...new Set(documents.filter(d=>d.sale.mergeRole==='source'&&d.sale.mergedIntoId).map(d=>d.sale.mergedIntoId!))];
      for(const id of parentIds){const parent=await pendingSalesService.details(user.id,id);if(parent.sale.status!=='draft')throw new Error('Um pedido selecionado já foi fechado por mesclagem. Atualize a lista.');}
      setCollectionPrint(imageData);
    }catch(e){setError(e instanceof Error?e.message:'Não foi possível preparar o print de cobrança.');}finally{setBusy(false);}
  };
  const hiddenSelectionCount=selectedRows.filter(row=>!matches.some(match=>match.id===row.id)).length;
  const canEdit=(row:Pick<Row,'status'|'created_by'>)=>
    row.status==='draft'&&permissions.draft&&(row.created_by===user.id||permissions.confirm);
  const canCancel=(row:Pick<Row,'status'|'first_product_at'>)=>
    row.status==='draft'&&row.first_product_at!==null&&permissions.cancel;
  return <div className="space-y-5">{collectionPrint&&<CollectionPrintModal data={collectionPrint} onClose={closeCollectionPrint}/>} {movementSale&&<SaleMovementModal saleId={movementSale} onClose={()=>setMovementSale(null)} onChanged={()=>void reload()}/>}
    <div className="flex flex-wrap justify-between items-center gap-3"><div><h1 className="text-2xl font-black text-slate-900">Todas as Vendas</h1><p className="text-sm text-slate-500">Consulte e continue pendências registradas no PAMDA CORE</p></div><button type="button" onClick={()=>{void loadPermissions();void reload();}} className="rounded-xl border px-4 py-2 flex gap-2 items-center text-sm"><RefreshCw className="w-4 h-4"/>Atualizar vendas</button></div>
    {!history&&<section aria-label="Resumo das pendências" aria-busy={loading} className="grid gap-3 sm:grid-cols-2">
      <div className="rounded-2xl border bg-white p-4"><p className="text-sm text-slate-500">{query.trim()?'Total das pendências na pesquisa':'Total das pendências'}</p><p data-testid="pending-visible-total" className="mt-1 text-2xl font-black text-slate-900">{loading||error?'—':formatMoney(visibleTotal)}</p><p data-testid="pending-visible-count" className="mt-1 text-xs text-slate-500">{loading?'Consultando valores…':error?'Valores indisponíveis':matches.length+' pedido(s) exibido(s) · valores atuais com o frete registrado'}</p></div>
      {permissions.confirm&&<div className="rounded-2xl border bg-emerald-50 p-4" aria-live="polite"><p className="text-sm text-slate-600">Total selecionado</p><p data-testid="pending-selected-total" className="mt-1 text-2xl font-black text-emerald-900">{loading||error?'—':formatMoney(selectedTotal)}</p><div className="mt-1 flex flex-wrap items-center gap-3 text-xs text-slate-600"><span>{loading?'Consultando seleção…':error?'Valores indisponíveis':selectedRows.length+' pedido(s) selecionado(s)'}</span>{selectedRows.length>0&&<button type="button" disabled={busy} onClick={()=>{setSelected([]);mergeKey.current=crypto.randomUUID();}} className="underline underline-offset-2">Limpar seleção</button>}</div>{!loading&&!error&&hiddenSelectionCount>0&&<p className="mt-2 text-xs text-slate-600">Inclui {hiddenSelectionCount} pedido(s) selecionado(s) fora da pesquisa atual.</p>}</div>}
    </section>}
    <div className="flex flex-wrap gap-3 items-center"><button type="button" aria-pressed={!history} onClick={()=>setHistory(false)} className={`rounded-xl px-4 py-2 text-sm font-bold ${!history?'bg-slate-900 text-white':'bg-white border'}`}>Pendências</button><button type="button" aria-pressed={history} onClick={()=>setHistory(true)} className={`rounded-xl px-4 py-2 text-sm font-bold ${history?'bg-slate-900 text-white':'bg-white border'}`}>Histórico</button><label className="flex items-center gap-2 bg-white border rounded-xl px-3 py-2"><Search className="w-4 h-4 text-slate-400"/><input aria-label="Pesquisar pendências" placeholder="Cliente, código ou vendedor" value={query} onChange={event=>setQuery(event.target.value)} className="text-sm min-w-0 outline-none"/></label></div>
    {!history&&permissions.confirm&&selected.length>0&&<div className="rounded-xl border bg-emerald-50 p-3 flex gap-3 items-center"><span>{selected.length} pedidos selecionados</span><button type="button" disabled={busy||!selectionValid} onClick={()=>{const chosen=rows.filter(r=>selected.includes(r.id));if(chosen.length!==selected.length||new Set(chosen.map(r=>r.customer_id)).size!==1){setError('Selecione somente pendências do mesmo cliente.');return;}setMergeReview(true);}} className="rounded-lg bg-emerald-700 text-white px-3 py-2 disabled:opacity-50">Mesclar para fechamento</button><button type="button" disabled={busy||!printSelectionValid} onClick={()=>void prepareCollectionPrint(selectedRows)} className="rounded-lg border border-emerald-700 bg-white px-3 py-2 font-semibold disabled:opacity-50">Produzir print para cobrança</button></div>}
    {mergeReview&&<div className="fixed inset-0 z-50 bg-black/60 p-4 grid place-items-center"><div role="dialog" aria-modal="true" aria-label="Mesclar pedidos" className="bg-white rounded-2xl p-5 max-w-lg space-y-4"><h2 className="font-bold">Mesclar pedidos do mesmo cliente</h2><p>O agrupamento serve somente para fechamento. Os pedidos originais continuam disponíveis com seus números, datas e horários. Relatórios e lucratividade consideram os originais uma única vez, após o fechamento.</p><p>O endereço será o do primeiro pedido selecionado. Os fretes serão somados, incluindo zero para frete liberado. Confira os dados e escolha o pagamento antes de finalizar.</p><p>Frete somado: {formatMoney(rows.filter(r=>selected.includes(r.id)).reduce((sum,r)=>sum+(r.shipping_charged===null?0:dbCents(r.shipping_charged)),0))}. Endereço do pedido {rows.find(r=>r.id===selected[0])?.order_number}: {snapshotText(rows.find(r=>r.id===selected[0])?.branch_snapshot||{},'name')}</p><p>{rows.filter(r=>selected.includes(r.id)).map(r=>'Pedido '+r.order_number).join(' · ')}</p><button type="button" disabled={busy} onClick={()=>void merge()} className="bg-emerald-700 text-white rounded-lg px-4 py-2">{busy?'Mesclando…':'Mesclar e abrir fechamento'}</button><button type="button" disabled={busy} onClick={()=>setMergeReview(false)} className="ml-3">Voltar</button></div></div>}
    {openingOrder!==null&&<p role="status" className="text-sm text-emerald-800">Abrindo pedido {openingOrder.label}…</p>}
    {notice&&<p role="status" className="text-emerald-800 text-sm">{notice}</p>}
    {permissionError&&<p role="alert" className="text-sm text-amber-800">{permissionError} As ações de edição e cancelamento ficam indisponíveis até validar as permissões.</p>}
    {closingError&&<p role="alert" className="rounded-xl bg-amber-50 text-amber-900 p-4 text-sm">{closingError}</p>}
    {error&&<p role="alert" className="rounded-xl bg-rose-50 text-rose-800 p-4 text-sm">{error}</p>}
    {loading?<p role="status" className="p-6 bg-white rounded-xl border">Carregando vendas…</p>:!error&&<div className="overflow-x-auto rounded-2xl border bg-white"><table className="erp-data-table pending-sales-table w-full text-sm"><colgroup>{[8,11,19,12,15,10,10,15].map((width,index)=><col key={index} style={{width:width+'%'}}/>)}</colgroup><thead className="bg-slate-50 text-xs uppercase text-slate-500"><tr><th className="p-3"><div className="flex flex-col items-center gap-1"><span>Produtos / seleção</span>{!history&&permissions.confirm&&<input type="checkbox" aria-label="Selecionar todos os pedidos exibidos" checked={allVisibleSelected} ref={el=>{if(el)el.indeterminate=someVisibleSelected&&!allVisibleSelected;}} disabled={busy||!visibleSelectable.length} onChange={event=>toggleVisibleSelection(event.target.checked)}/>}</div></th><th className="p-3">Pedido</th><th className="p-3">Cliente / Código</th><th className="p-3">Valor atual</th><th className="p-3">Início</th><th className="p-3">Vendedor</th><th className="p-3">Situação</th><th className="p-3">Ações</th></tr></thead><tbody>{matches.length?matches.map(row=><React.Fragment key={row.id}><tr className="border-t" data-testid={`pending-sale-${row.id}`}><td className="p-3"><div className="flex items-center gap-3"><button type="button" aria-label={`Ver produtos do pedido ${row.order_number}`} aria-expanded={expandedIds.includes(row.id)} onClick={()=>void toggleProducts(row)}>{expandedIds.includes(row.id)?<ChevronUp size={20}/>:<ChevronDown size={20}/>}</button>{!history&&permissions.confirm&&<input type="checkbox" aria-label={`Selecionar pedido ${row.order_number}`} checked={selected.includes(row.id)} disabled={busy} onChange={e=>{mergeKey.current=crypto.randomUUID();setSelected(ids=>e.target.checked?[...ids,row.id]:ids.filter(id=>id!==row.id));}}/>}</div></td><td className="p-3 font-bold">{canEdit(row)?<button type="button" disabled={busy} aria-busy={openingOrder?.id===row.id||undefined} onClick={()=>{void continueSale(row);}} className="text-blue-700 underline underline-offset-2">{row.order_number===null?'Sem número · revisar':`Pedido ${row.order_number}`}{openingOrder?.id===row.id&&<span aria-hidden="true" className="ml-2 text-xs font-normal">Abrindo…</span>}</button>:<button type="button" onClick={()=>setMovementSale(row.id)} className="underline underline-offset-2">Pedido {row.order_number??'sem número'}</button>}{row.mergeRole==='closing'&&<p className="text-xs text-blue-700">Fechamento · {row.mergeSourceIds?.length} pedidos originais</p>}{row.mergeRole==='source'&&<p className="text-xs text-blue-700">Original agrupado para fechamento</p>}</td><td className="p-3"><p className="font-semibold">{saleCustomerName(row)}</p><p className="text-xs text-slate-500 whitespace-pre-wrap">Código: {saleCustomerCode(row)||'Não informado'}</p></td><td className="p-3 whitespace-nowrap">{formatMoney(dbCents(row.total))}{!row.shipping_confirmed&&<p className="text-xs text-amber-800">Frete ainda não informado</p>}</td><td className="p-3">{date(row.created_at)}</td><td className="p-3">{row.seller_snapshot}</td><td className="p-3"><span className={`rounded-lg px-2 py-1 text-xs font-bold ${row.status==='cancelled'?'bg-rose-50 text-rose-800':'bg-amber-50 text-amber-900'}`}>{row.mergeRole==='source'?'Agrupada':row.mergeRole==='closing'?'Fechamento · '+label(row.status,row.is_test===true):label(row.status,row.is_test===true)}</span></td><td className="p-3"><div className="flex items-center gap-1.5">{row.status==='draft'&&permissions.confirm&&<button type="button" disabled={busy} onClick={()=>void openQuickClosing(row)} aria-label="Fechar pedido" title="Fechar pedido" className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-emerald-700 text-white hover:bg-emerald-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700 disabled:opacity-50"><Check size={16} aria-hidden="true"/></button>}{row.mergeRole==='closing'&&<button type="button" onClick={()=>setMovementSale(row.id)} aria-label="Ver pedidos originais" title="Ver pedidos originais" className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full border bg-white text-slate-700 hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-600"><Eye size={16} aria-hidden="true"/></button>}{canEdit(row)&&<button type="button" disabled={busy} onClick={()=>{void openPendingReceipt(row);}} aria-label={`Ver recibo do pedido ${row.order_number??'sem número'}`} title="Ver recibo" className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-blue-600 text-white hover:bg-blue-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700 disabled:opacity-50"><Printer size={16} aria-hidden="true"/></button>}{history&&<button type="button" disabled={busy} onClick={()=>{void openDetails(row);}} aria-label="Consultar detalhes" title="Consultar detalhes" className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full border bg-white text-slate-700 hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-600 disabled:opacity-50"><FileText size={16} aria-hidden="true"/></button>}{row.status==='draft'&&row.first_product_at===null&&permissions.draft&&(row.created_by===user.id||permissions.confirm)&&<button type="button" disabled={busy} onClick={()=>setDiscardTarget(row)} aria-label="Revisar descarte" title="Revisar descarte" className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full border bg-white text-amber-800 hover:bg-amber-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-700 disabled:opacity-50"><Trash2 size={16} aria-hidden="true"/></button>}{!history&&row.status==='draft'&&<button type="button" disabled={busy} onClick={()=>void prepareCollectionPrint([row])} aria-label={`Print para cobrança do pedido ${row.order_number??'sem número'}`} title="Print para cobrança" className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-emerald-700 bg-white text-emerald-800 hover:bg-emerald-50 disabled:opacity-50"><Camera size={16} aria-hidden="true"/></button>}{canCancel(row)&&<button type="button" disabled={busy} onClick={()=>{setReason('');setCancelTarget(row);}} aria-label="Cancelar venda" title="Cancelar venda" className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-rose-200 bg-white text-rose-600 hover:bg-rose-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose-600 disabled:opacity-50"><X size={16} aria-hidden="true"/></button>}</div></td></tr>{expandedIds.includes(row.id)&&<tr className="bg-emerald-50/50"><td colSpan={8} className="pending-products-cell p-4">{!expanded[row.id]?<p role="status">Carregando produtos…</p>:<table className="erp-data-table pending-products-table w-full text-sm"><colgroup><col style={{width:'45%'}}/><col style={{width:'10%'}}/><col style={{width:'12%'}}/><col style={{width:'12%'}}/><col style={{width:'21%'}}/></colgroup><thead><tr><th>Produto / modelo</th><th>Quantidade</th><th>Preço unitário</th><th>Subtotal</th><th aria-hidden="true"></th></tr></thead><tbody>{expanded[row.id]!.items.map(item=><tr key={item.id}><td className="py-2">{item.product_code_snapshot} · {item.description_snapshot}{customizationSummary(item.customization)&&<p>{customizationSummary(item.customization)}</p>}</td><td className="text-center">{String(item.quantity)}</td><td className="text-center">{formatMoney(dbCents(item.negotiated_unit_price))}</td><td className="text-center">{formatMoney(dbCents(item.line_subtotal))}</td><td aria-hidden="true"></td></tr>)}</tbody></table>}</td></tr>}</React.Fragment>):<tr><td colSpan={8} className="p-8 text-center text-slate-500">{history?'Nenhuma venda encontrada no histórico.':'Nenhuma pendência encontrada.'}</td></tr>}</tbody></table></div>}
    {details&&<div className="fixed inset-0 z-50 bg-slate-900/60 p-3 sm:p-6 flex items-center justify-center"><div role="dialog" aria-modal="true" aria-label="Detalhes da venda" className="w-full max-w-3xl max-h-[90vh] overflow-y-auto rounded-2xl bg-white p-5 space-y-4">
      <div className="flex justify-between items-center"><h2 className="font-bold text-lg">Detalhes da venda · {label(details.sale.status,details.sale.is_test===true)}</h2><button type="button" aria-label="Fechar detalhes" onClick={()=>setDetails(null)}><X className="w-5 h-5"/></button></div>
      <p className="text-sm">Pedido: {details.sale.order_number??'Sem número · revisar'} · Primeiro produto: {date(details.sale.first_product_at)}</p><p className="font-semibold">{saleCustomerCode(details.sale)} · {saleCustomerName(details.sale)}</p><p className="text-sm">{snapshotText(details.sale.branch_snapshot,'name')} · {[snapshotText(details.sale.branch_snapshot,'address'),snapshotText(details.sale.branch_snapshot,'number'),snapshotText(details.sale.branch_snapshot,'city')].filter(Boolean).join(', ')}</p><p className="text-sm">Vendedor: {details.sale.seller_snapshot} · Início: {date(details.sale.created_at)}</p>
      <div className="overflow-x-auto"><table className="w-full text-sm text-left"><thead><tr><th className="p-2">Item</th><th className="p-2">Quantidade</th><th className="p-2">Preço</th><th className="p-2">Subtotal</th></tr></thead><tbody>{details.items.map(item=><tr key={item.id} className="border-t"><td className="p-2"><p>{item.description_snapshot}</p><p className="text-xs text-slate-500">{item.product_code_snapshot} · {item.product_sku_snapshot}</p><p className="text-xs">{customizationSummary(item.customization)}</p></td><td className="p-2">{String(item.quantity)}</td><td className="p-2">{formatMoney(dbCents(item.negotiated_unit_price))}</td><td className="p-2">{formatMoney(dbCents(item.line_subtotal))}</td></tr>)}</tbody></table>{!details.items.length&&<p className="text-sm p-3 text-slate-500">Venda sem itens.</p>}</div>
      <div className="text-sm space-y-1"><p>Subtotal: {formatMoney(dbCents(details.sale.subtotal))}</p><p>Desconto: {formatMoney(dbCents(details.sale.discount_amount))}{details.sale.discount_reason?` · ${details.sale.discount_reason}`:''}</p><p>Frete: {details.sale.shipping_confirmed&&details.sale.shipping_charged!==null?formatMoney(dbCents(details.sale.shipping_charged)):'Não informado'}</p><p className="font-bold">Total: {formatMoney(dbCents(details.sale.total))}</p><p className="whitespace-pre-wrap">{details.sale.notes}</p></div>
      {details.sale.is_test===false&&testReceipt&&<button type="button" className="rounded-lg bg-blue-700 text-white px-4 py-2" onClick={()=>setShowTestReceipt(true)}>Consultar recibo</button>}
      {details.sale.is_test===true&&<section className="rounded-xl border border-amber-300 bg-amber-50 p-4 space-y-3"><div><h3 className="font-bold">Pagamentos de TESTE</h3><p className="text-xs text-amber-900">Sem cobrança ou movimentação financeira real.</p></div>{testPayments.length?testPayments.map(payment=><div key={payment.id} className="flex flex-wrap justify-between gap-2 border-t border-amber-200 pt-2 text-sm"><span>{payment.methodCode} · {payment.channel.toUpperCase()} · {payment.status==='paid'?'Pago em teste':payment.status==='scheduled'?'Agendado':'Pendente'}{payment.scheduledFor&&` · ${date(payment.scheduledFor)}`}{payment.reference&&` · ${payment.reference}`}</span><strong>{formatMoney(payment.amountCents)}</strong>{hasPermission(user,'finance.manage')&&payment.channel==='erp'&&payment.status!=='paid'&&<button type="button" disabled={busy} onClick={()=>void confirmTestPayment(payment)} className="rounded-lg border px-2 py-1 text-xs font-bold">Confirmar pagamento TESTE</button>}</div>):<p className="text-sm">Nenhum pagamento encontrado.</p>}{testReceipt&&<button type="button" onClick={()=>setShowTestReceipt(true)} className="rounded-lg bg-amber-700 px-3 py-2 text-xs font-bold text-white">Consultar recibo de TESTE</button>}</section>}
      {details.sale.status==='cancelled'&&<div className="rounded-xl bg-rose-50 text-rose-900 p-3 text-sm space-y-1"><p className="font-bold">Cancelamento registrado</p><p>Em {date(details.sale.cancelled_at)}</p><p>Responsável: {details.actors[details.sale.cancelled_by||'']||'Identificação não disponível para esta conta'}</p><p>Motivo: {details.sale.cancellation_reason}</p></div>}
      <div><h3 className="font-semibold text-sm mb-2">Histórico</h3><ol className="space-y-2 text-xs">{details.events.map(event=><li key={event.id} className="border rounded-lg p-2">{eventLabels[event.event_type]||'Evento registrado'} · {date(event.occurred_at)} · {details.actors[event.actor_user_id]||'Responsável não disponível para esta conta'}</li>)}</ol></div>
      <div className="flex justify-end gap-2">{canEdit(details.sale)&&<button type="button" disabled={busy} onClick={()=>{void continueSale(details.sale);}} className="rounded-lg bg-blue-600 text-white px-4 py-2 text-sm font-bold">Abrir venda</button>}<button type="button" disabled={busy} onClick={()=>setDetails(null)} className="rounded-lg border px-4 py-2 text-sm">Fechar</button></div>
    </div></div>}
    {quickClosing&&<SaleFinalizationModal userId={user.id} details={quickClosing.details} catalog={quickClosing.catalog} onClose={closeQuickClosing} onCompleted={completeQuickClosing}/>}
    {pendingReceipt&&<ReceiptPreviewModal data={pendingReceipt} closeLabel="Fechar recibo" onClose={closePendingReceipt}/>}
    {showTestReceipt&&testReceipt&&<ReceiptPreviewModal data={testReceipt} onClose={()=>setShowTestReceipt(false)}/>}
    {discardTarget&&<div className="fixed inset-0 z-[60] bg-slate-900/60 p-4 flex items-center justify-center"><div role="dialog" aria-modal="true" aria-label="Revisar descarte de pendência" className="bg-white rounded-2xl p-5 max-w-lg w-full space-y-4"><h2 className="font-bold text-lg">Revisar pendência sem histórico de produtos</h2><p className="text-sm">{saleCustomerName(discardTarget)} · Pedido {discardTarget.order_number??'sem número'}. O servidor verificará se esta pendência pode ser descartada. Vendas já utilizadas serão preservadas.</p><div className="flex gap-3"><button type="button" disabled={busy} onClick={()=>void discard()} className="rounded-xl bg-amber-600 text-white px-4 py-2 text-sm font-bold">Confirmar descarte protegido</button><button type="button" disabled={busy} onClick={()=>setDiscardTarget(null)} className="rounded-xl border px-4 py-2 text-sm">Voltar</button></div></div></div>}
    {cancelTarget&&<div className="fixed inset-0 z-[60] bg-slate-900/60 p-4 flex items-center justify-center"><form role="dialog" aria-modal="true" aria-label="Cancelar venda pendente" onSubmit={event=>{event.preventDefault();void cancel();}} className="bg-white rounded-2xl p-5 max-w-lg w-full space-y-4"><h2 className="font-bold text-lg">Cancelar venda pendente</h2><p className="text-sm">Confirme o cancelamento de {saleCustomerName(cancelTarget)}. O registro e seu histórico serão preservados.</p><label className="block text-sm font-bold">Motivo do cancelamento<textarea required maxLength={4000} value={reason} onChange={event=>setReason(event.target.value)} className="mt-1 w-full border rounded-xl p-3 font-normal"/></label><div className="flex gap-3"><button type="submit" disabled={busy||!reason.trim()} className="rounded-xl bg-rose-600 text-white px-4 py-2 text-sm font-bold disabled:opacity-50">{busy?'Cancelando…':'Confirmar cancelamento'}</button><button type="button" disabled={busy} onClick={()=>setCancelTarget(null)} className="rounded-xl border px-4 py-2 text-sm">Voltar</button></div></form></div>}
  </div>;
}
