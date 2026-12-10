import {permissionVersion} from './services/permissions';
import React, { useState, useEffect, useRef, Suspense } from 'react';
import { User } from './types/erp';
import type { CustomerContext } from './types/pamdaCore';
import { authService } from './services/auth';
import { canAccessTab } from './services/access';
import { Sidebar, ActiveTab } from './components/layout/Sidebar';
import { Header } from './components/layout/Header';
import { LoginView } from './components/auth/LoginView';


import {lazyView} from './services/lazyView';
import { ViewBoundary } from './components/common/ViewBoundary';

// Views
const DashboardView = lazyView(() => import('./views/DashboardView').then(module => ({ default: module.DashboardView })));
const CustomerNetworksView=lazyView(()=>import('./views/customers/CustomerNetworksView').then(m=>({default:m.CustomerNetworksView})));
const CustomersView = lazyView(() => import('./views/customers/CustomersView').then(module => ({ default: module.CustomersView })));
const ProductsView = lazyView(() => import('./views/products/ProductsView').then(module => ({ default: module.ProductsView })));
const NewSaleView = lazyView(() => import('./views/sales/NewSaleView').then(module => ({ default: module.NewSaleView })));
const SalesListView = lazyView(() => import('./views/sales/SalesListView').then(module => ({ default: module.SalesListView })));
const ProductionView = lazyView(() => import('./views/production/ProductionView').then(module => ({ default: module.ProductionView })));
const ReceivablesView = lazyView(() => import('./views/financial/ReceivablesView').then(module => ({ default: module.ReceivablesView })));
const ClosingsView = lazyView(() => import('./views/financial/ClosingsView').then(module => ({ default: module.ClosingsView })));
const DeliveriesView = lazyView(() => import('./views/financial/DeliveriesView').then(module => ({ default: module.DeliveriesView })));
const ExpensesView = lazyView(() => import('./views/financial/ExpensesView').then(module => ({ default: module.ExpensesView })));
const PurchasesView = lazyView(() => import('./views/purchases/PurchasesView').then(module => ({ default: module.PurchasesView })));
const SalesReportView = lazyView(() => import('./views/reports/SalesReportView').then(module => ({ default: module.SalesReportView })));
const ProfitabilityView = lazyView(() => import('./views/managerial/ProfitabilityView').then(module => ({ default: module.ProfitabilityView })));
const UsersView = lazyView(() => import('./views/managerial/UsersView').then(module => ({ default: module.UsersView })));
const AuditLogsView = lazyView(() => import('./views/managerial/AuditLogsView').then(module => ({ default: module.AuditLogsView })));
const SettingsView = lazyView(() => import('./views/managerial/SettingsView').then(module => ({ default: module.SettingsView })));
const InventoryView = lazyView(() => import('./views/inventory/InventoryView').then(module => ({ default: module.InventoryView })));
const MonthlyClosingView=lazyView(()=>import('./views/financial/MonthlyClosingView').then(m=>({default:m.MonthlyClosingView})));
const MonthlyBillsNotice=lazyView(()=>import('./components/layout/MonthlyBillsNotice').then(m=>({default:m.MonthlyBillsNotice})));
const tabViews={
  fechamento_mensal: MonthlyClosingView,
  dashboard: DashboardView,
  nova_venda: NewSaleView,
  vendas: SalesListView,
  clientes: CustomersView,
  redes: CustomerNetworksView,
  produtos: ProductsView,
  kits: ProductsView,
  estoque: InventoryView,
  producao: ProductionView,
  contas_receber: ReceivablesView,
  fechamentos: ClosingsView,
  entregas: DeliveriesView,
  despesas: ExpensesView,
  compras: PurchasesView,
  fornecedores: PurchasesView,
  relatorio_vendas: SalesReportView,
  relatorio_clientes: SalesReportView,
  lucratividade: ProfitabilityView,
  custo_estoque: InventoryView,
  usuarios: UsersView,
  logs: AuditLogsView,
  configuracoes: SettingsView
} satisfies Record<ActiveTab,{preload():void}>;

export function App() {
  const [currentUser, setCurrentUser] = useState<User | null>(authService.getCurrentUser());
  const [authReady, setAuthReady] = useState(!authService.isLoading());
  const [sessionError, setSessionError] = useState<string | null>(authService.getError());
  const [currentTab, setCurrentTab] = useState<ActiveTab>('dashboard');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [customerContext, setCustomerContext] = useState<CustomerContext | null>(null);
  const [historyCustomer, setHistoryCustomer] = useState<CustomerContext | null>(null);
  const [salesRefreshVersion,setSalesRefreshVersion]=useState(0);
  const [newSaleCustomer, setNewSaleCustomer] = useState<CustomerContext | null>(null);
  const [saleSuccess,setSaleSuccess]=useState('');
  const [navigationError,setNavigationError]=useState('');
  const [monthlyClosingDirty,setMonthlyClosingDirty]=useState(false);
  const [monthlyOpen,setMonthlyOpen]=useState<{month:string;key:number}|null>(null);
  const monthlyOpenCounter=useRef(0);
  const [navigating,setNavigating]=useState(false);
  const leavingSale=useRef(false);
  const preloadTab=(tab:ActiveTab)=>{if(currentUser&&canAccessTab(currentUser,tab))tabViews[tab].preload();};
  const [newSaleVersion,setNewSaleVersion]=useState(0);
  const openingNewSale=useRef(false);
  const authenticatedId = useRef<string | null>(null);
  const recoveringSession = useRef(true);

  useEffect(() => {
    const unsubscribeAuth = authService.subscribe((user, loading, error) => {
      setCurrentUser(user);
      setSessionError(error);
      if (!loading) setAuthReady(true);
      if (user && authenticatedId.current !== user.id) {
        authenticatedId.current = user.id;
        setCustomerContext(null);
        setHistoryCustomer(null);
        setNewSaleCustomer(null);
        let savedTab: string | null = null;
        if (recoveringSession.current) {
          try { savedTab = sessionStorage.getItem(`pamda_navigation:${import.meta.env.VITE_SUPABASE_URL}:${user.id}`); } catch {}
        }
        setCurrentTab(savedTab && canAccessTab(user, savedTab) ? savedTab as ActiveTab : 'dashboard');
        recoveringSession.current = false;
      } else if (!user && !loading) {
        recoveringSession.current = false;
        authenticatedId.current = null;
        setCustomerContext(null);
        setHistoryCustomer(null);
        setNewSaleCustomer(null);
        setMobileMenuOpen(false);
      }
    });
    void authService.initialize();
    let revalidationTimer: ReturnType<typeof setTimeout> | undefined;
    const revalidate=()=>{clearTimeout(revalidationTimer);revalidationTimer=setTimeout(()=>{if(authService.getCurrentUser()) void authService.refresh();},100);};
    const visible=()=>{if(document.visibilityState==='visible') revalidate();};
    const permissionTimer = setInterval(visible, 30000);
    window.addEventListener('online',revalidate);
    window.addEventListener('focus',revalidate);
    document.addEventListener('visibilitychange',visible);

    return () => {
      clearInterval(permissionTimer);
      clearTimeout(revalidationTimer);
      unsubscribeAuth();
      window.removeEventListener('online',revalidate);
      window.removeEventListener('focus',revalidate);
      document.removeEventListener('visibilitychange',visible);
    };
  }, []);

  useEffect(()=>{
    if(!currentUser) return;
    try{sessionStorage.setItem(`pamda_navigation:${import.meta.env.VITE_SUPABASE_URL}:${currentUser.id}`,currentTab);}catch{}
  },[currentTab,currentUser?.id]);

  const openNewSale = async(customer: CustomerContext | null = null) => {
    if(!currentUser||!canAccessTab(currentUser,'nova_venda')||openingNewSale.current||leavingSale.current)return;
    openingNewSale.current=true;setNavigating(true);preloadTab('nova_venda');
    setNavigationError('');setSaleSuccess('');
    try{
      const {saleWorkspace}=await import('./services/saleWorkspace');
      const workspace=saleWorkspace(currentUser.id);
      await workspace.newDraft();
      if(customer){
        workspace.store.update(previous=>({...previous,customerId:customer.id,branchId:'',commercialDefaultsPending:true}));
        setCustomerContext(customer);
      }
      setNewSaleCustomer(customer);
      setNewSaleVersion(version=>version+1);
      setCurrentTab('nova_venda');
    }catch(error){setNavigationError(error instanceof Error?error.message:'Falha ao abrir nova venda.');}
    finally{openingNewSale.current=false;setNavigating(false);}
  };
  const openCustomerSales = (customer: CustomerContext) => {
    preloadTab('vendas');
    setCustomerContext(customer);
    setHistoryCustomer(customer);
    setCurrentTab('vendas');
  };
  const navigate = async(tab: ActiveTab,requestedMonth?:string) => {
    if(currentTab==='fechamento_mensal'&&(tab!==currentTab||!!requestedMonth)&&monthlyClosingDirty&&!window.confirm('Há alterações não salvas no fechamento mensal. Sair sem salvar?'))return;
    if(leavingSale.current||openingNewSale.current)return;
    preloadTab(tab);
    if(currentTab==='nova_venda'&&tab!=='nova_venda'&&currentUser){
      leavingSale.current=true;setNavigating(true);setNavigationError('');
      try{const {saleWorkspace}=await import('./services/saleWorkspace');await saleWorkspace(currentUser.id).leave();}
      catch(error){setNavigationError(error instanceof Error?error.message:'Não foi possível concluir a saída da venda.');return;}
      finally{leavingSale.current=false;setNavigating(false);}
    }
    if (tab === 'nova_venda') { openNewSale(); return; }
    if (tab === 'vendas') {setHistoryCustomer(null);setSalesRefreshVersion(value=>value+1);}
    if(tab==='fechamento_mensal'&&(currentTab!==tab||requestedMonth))setMonthlyOpen(requestedMonth?{month:requestedMonth,key:++monthlyOpenCounter.current}:null);
    setCurrentTab(tab);
  };

  // Se não estiver logado, exibe a tela de login
  if (!authReady) {
    return <div role="status" className="min-h-screen flex items-center justify-center bg-slate-50">Validando sessão...</div>;
  }
  if (!currentUser) {
    return <LoginView onLoginSuccess={() => {}} sessionError={sessionError} />;
  }
  // Título dinâmico do cabeçalho
  const tabTitles: Record<ActiveTab, string> = {
    dashboard: 'Painel Geral de Operações B2B',
    nova_venda: 'Emissão de Nova Venda B2B',
    vendas: 'Todas as Vendas',
    clientes: 'Clientes e Unidades — PAMDA CORE',
    redes: 'Rede de Lojas',
    produtos: 'Catálogo de Produtos & Serviços',
    kits: 'Kits & Produtos Compostos',
    estoque: 'Controle de Estoque & Movimentações',
    producao: 'Fila de Produção & Estamparia UV',
    contas_receber: 'Financeiro: Contas a Receber & Pix',
    fechamentos: 'Fechamentos Semanais & Mensais',
    entregas: 'Fretes & Controle de Motoboys',
    despesas: 'Despesas Operacionais',
    compras: 'Compras & Entradas de Lote',
    fornecedores: 'Fornecedores Homologados',
    relatorio_vendas: 'Relatórios Comerciais de Vendas',
    relatorio_clientes: 'Análise de Vendas por Cliente',
    lucratividade: 'Demonstrativo de Lucratividade Real',
    custo_estoque: 'Custo Total de Estoque',
    usuarios: 'Controle de Usuários e Permissões',
    logs: 'Auditoria & Logs Administrativos',
    fechamento_mensal: 'Fechamento mensal',
    configuracoes: 'Configurações Globais & Chave Pix',
  };

  return (
    <React.Fragment key={currentUser.id}>
    {sessionError && <div role="alertdialog" aria-modal="true" aria-label="Validação da sessão pendente" className="fixed inset-0 z-[100] bg-slate-50 flex items-center justify-center p-6"><div className="max-w-lg space-y-4"><h1 className="text-xl font-bold">Não foi possível revalidar seu acesso</h1><p>{sessionError}</p><p className="text-sm text-slate-600">A preparação foi preservada nesta aba. Valide a sessão para continuar.</p><div className="flex gap-4"><button type="button" onClick={()=>{void authService.refresh();}} className="bg-blue-600 text-white rounded-xl px-4 py-2">Tentar validar novamente</button><button type="button" onClick={()=>{void authService.logout();}} className="underline">Sair</button></div></div></div>}
    <div inert={!!sessionError} aria-hidden={!!sessionError || undefined} className="erp-shell min-h-screen flex w-full">
      {/* Sidebar Navigation */}
      <Sidebar
        currentTab={currentTab}
        onSelectTab={navigate}
        onPreloadTab={preloadTab}
        currentUser={currentUser}
        onLogout={() => {if(!monthlyClosingDirty||window.confirm('Há alterações não salvas no fechamento mensal. Sair sem salvar?'))void authService.logout();}}
        mobileOpen={mobileMenuOpen}
        onCloseMobile={() => setMobileMenuOpen(false)}
      />

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0 lg:pl-64">
        <Header
          currentUser={currentUser}
          onOpenMobileMenu={() => setMobileMenuOpen(true)}
          title={tabTitles[currentTab] || 'PAMDA ERP'}
        />

        <main className={`flex-1 min-w-0 p-4 sm:p-6 lg:p-8 w-full mx-auto ${['dashboard','nova_venda','configuracoes'].includes(currentTab)?'max-w-7xl':''}`}>
          {currentUser.role==='admin_gerencial'&&<Suspense fallback={null}><MonthlyBillsNotice userId={currentUser.id} onOpen={month=>void navigate('fechamento_mensal',month)}/></Suspense>}
          {saleSuccess&&<p role="status" className="mb-4 rounded-xl bg-emerald-50 p-4 text-emerald-800">{saleSuccess}</p>}
          {navigating&&<p role="status" className="mb-4 text-sm text-emerald-800">Preparando tela…</p>}
          {navigationError&&<p role="alert" className="mb-4 text-sm text-rose-800">{navigationError}</p>}
          {!canAccessTab(currentUser, currentTab) ? (
            <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-rose-800">Acesso não autorizado a este módulo.</p>
          ) : (
          <ViewBoundary key={currentTab+permissionVersion(currentUser)}><Suspense fallback={<p role="status" className="rounded-xl border bg-white p-6 text-slate-600">Carregando tela...</p>}>
          {currentTab === 'dashboard' && (
            <DashboardView
              onNavigate={navigate}
            />
          )}

          {currentTab === 'nova_venda' && (
            <NewSaleView key={newSaleVersion} initialCustomer={newSaleCustomer} onNewSale={()=>{setSaleSuccess('');openNewSale();}} onFinalized={()=>{setSaleSuccess('Venda finalizada com sucesso');setHistoryCustomer(null);setNewSaleCustomer(null);setCurrentTab('vendas');}} />
          )}

          {currentTab === 'vendas' && (
            <SalesListView
              key={salesRefreshVersion}
              refreshToken={salesRefreshVersion}
              customerContext={historyCustomer}
              onBackToCustomer={() => setCurrentTab('clientes')}
              onNewSaleClick={() => openNewSale(historyCustomer)}
              onContinuePending={() => { setNewSaleCustomer(null); setCurrentTab('nova_venda'); }}
            />
          )}

          {currentTab==='redes'&&<CustomerNetworksView onOpen={customer=>{setCustomerContext(customer);setCurrentTab('clientes');}}/>}
          {currentTab === 'clientes' && <CustomersView initialCustomerId={customerContext?.id} onSelectCustomer={setCustomerContext} onConsultSales={openCustomerSales} onNewSale={openNewSale} />}

          {(currentTab === 'produtos' || currentTab === 'kits') && (
            <ProductsView />
          )}

          {currentTab === 'estoque' && <InventoryView />}

          {currentTab === 'producao' && (
            <ProductionView />
          )}

          {currentTab === 'contas_receber' && (
            <ReceivablesView />
          )}

          {currentTab === 'fechamentos' && <ClosingsView />}

          {currentTab === 'entregas' && <DeliveriesView />}

          {currentTab === 'despesas' && <ExpensesView />}

          {(currentTab === 'compras' || currentTab === 'fornecedores') && (
            <PurchasesView suppliers={currentTab === 'fornecedores'} />
          )}

          {(currentTab === 'relatorio_vendas' || currentTab === 'relatorio_clientes') && (
            <SalesReportView byCustomer={currentTab === 'relatorio_clientes'} />
          )}

          {currentTab === 'lucratividade' && (
            <ProfitabilityView />
          )}

          {currentTab === 'custo_estoque' && <InventoryView costOnly />}

          {currentTab === 'usuarios' && <UsersView />}

          {currentTab === 'logs' && <AuditLogsView />}

          {currentTab==='fechamento_mensal'&&<MonthlyClosingView key={monthlyOpen?.key||0} initialMonth={monthlyOpen?.month} initialSection={monthlyOpen?'Contas':undefined} onDirtyChange={setMonthlyClosingDirty}/>}
          {currentTab === 'configuracoes' && <SettingsView />}
          </Suspense></ViewBoundary>
          )}
        </main>
      </div>

    </div>
    </React.Fragment>
  );
}

export default App;
