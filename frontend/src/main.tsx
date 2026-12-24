import { StrictMode, Suspense, lazy, useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Link, NavLink, Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import {
  Compass, LogOut, Menu as MenuIcon, MessageSquare, PanelLeftClose, PanelLeftOpen, PanelRightClose, Plug, Plus, Receipt, ShoppingBag, User, X,
} from 'lucide-react';
import { api, session } from './api';
import { CartProvider, useCart } from './cart';
import { loginUrl, safeNext } from './lib/redirect';
import Auth, { ResetPassword } from './pages/Auth';
import Chat from './pages/Chat';
import CartPanel from './components/CartPanel';
import { PHOTOS } from './components/FoodArt';
import Skeleton from './components/Skeleton';
import './index.css';

// Loaded when first visited, so the chat opens sooner.
const Explore = lazy(() => import('./pages/Explore').then((m) => ({ default: m.Explore })));
const Menu = lazy(() => import('./pages/Explore').then((m) => ({ default: m.Menu })));
const Orders = lazy(() => import('./pages/Orders').then((m) => ({ default: m.Orders })));
const OrderDetail = lazy(() => import('./pages/Orders').then((m) => ({ default: m.OrderDetail })));
const Profile = lazy(() => import('./pages/Profile'));
const McpGuide = lazy(() => import('./pages/McpGuide'));
const Credits = lazy(() => import('./pages/Credits'));

const LINKS = [
  ['/explore', 'Explore restaurants', Compass], ['/cart', 'My cart', ShoppingBag], ['/orders', 'My orders', Receipt],
  ['/profile', 'Profile & preferences', User], ['/mcp-guide', 'Connect via MCP', Plug],
] as const;

/** A sheet over the page on small screens. A modal dialog keeps keyboard focus inside; Escape and the backdrop close it. */
function Drawer({ label, side, onClose, children }: { label: string; side: 'left' | 'bottom'; onClose: () => void; children: React.ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    const element = dialog.current!;
    element.showModal();
    return () => { element.close(); opener?.focus(); };
  }, []);
  return (
    <dialog ref={dialog} aria-label={label} onCancel={(e) => { e.preventDefault(); onClose(); }} onClick={(e) => e.target === e.currentTarget && onClose()}
      className={`fixed m-0 max-w-none animate-rise overflow-y-auto border-0 bg-cream p-0 text-ink shadow-2xl backdrop:bg-black/40 ${side === 'left' ? 'inset-y-0 left-0 h-dvh max-h-none w-72 max-w-[85vw]' : 'inset-x-0 bottom-0 top-auto max-h-[85dvh] w-full rounded-t-2xl lg:inset-y-0 lg:left-auto lg:h-dvh lg:max-h-none lg:w-96 lg:rounded-none'}`}>
      <div className="p-3">
        <div className="mb-2 flex items-center justify-between">
          <h2 className="font-bold">{label}</h2>
          <button className="grid size-10 cursor-pointer place-items-center" aria-label={`Close ${label.toLowerCase()}`} onClick={onClose}><X size={18} /></button>
        </div>
        {children}
      </div>
    </dialog>
  );
}

function Sidebar({ collapsed, chats, name }: { collapsed: boolean; chats: any[]; name: string }) {
  const navigate = useNavigate();
  const logout = async () => {
    await api('/auth/logout', 'POST', {}).catch(() => {});
    session.clear();
    location.assign('/login');
  };
  const link = ({ isActive }: { isActive: boolean }) =>
    `flex min-h-10 shrink-0 items-center gap-2.5 rounded-xl px-3 ${isActive ? 'bg-orange-100 font-semibold text-brand-dark shadow-[inset_3px_0_0_var(--color-brand-dark)]' : 'hover:bg-orange-50'} ${collapsed ? 'justify-center' : ''}`;
  return (
    <nav aria-label="Main" className="flex h-full min-h-0 flex-col gap-1 text-sm">
      <button className="btn mb-2 w-full" aria-label="New chat" title="New chat" onClick={() => navigate('/', { state: { fresh: Date.now() } })}>
        <Plus size={16} aria-hidden />{!collapsed && 'New chat'}
      </button>
      {LINKS.map(([to, label, Icon]) => (
        <NavLink key={to} className={link} to={to} title={label} aria-label={label}><Icon size={18} aria-hidden />{!collapsed && label}</NavLink>
      ))}
      <div className="relative min-h-0 flex-1 overflow-y-auto">
        {!collapsed && chats.length > 0 && <p className="label mt-3 px-3">Recent conversations</p>}
        {!collapsed && chats.map((c) => (
          <NavLink key={c.id} className={link} to={`/chat/${c.id}`} title={c.title}>
            <MessageSquare size={14} className="shrink-0" aria-hidden /><span className="truncate">{c.title}</span>
          </NavLink>
        ))}
      </div>
      <div className="border-t border-orange-100 pt-2">
        {!collapsed && Object.keys(PHOTOS).length > 0 && <Link to="/credits" className="block px-3 py-1 text-xs text-muted underline">Photo credits</Link>}
        {!collapsed && name && <p className="truncate px-3 text-xs text-muted" title={name}>Signed in as {name}</p>}
        {collapsed && name && <p className="mx-auto mb-1 grid size-8 place-items-center rounded-full bg-orange-100 font-bold text-brand-dark" title={`Signed in as ${name}`}>{name[0].toUpperCase()}</p>}
        <button className="flex min-h-10 w-full cursor-pointer items-center gap-2.5 rounded-xl px-3 hover:bg-orange-50" aria-label="Log out" title="Log out" onClick={logout}>
          <LogOut size={18} aria-hidden />{!collapsed && 'Log out'}
        </button>
      </div>
    </nav>
  );
}

function Layout() {
  const [nav, setNav] = useState(false);
  const [cartOpen, setCartOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(localStorage.getItem('sidebar') === 'collapsed');
  const [cartHidden, setCartHidden] = useState(localStorage.getItem('cartPanel') === 'collapsed');
  const [chats, setChats] = useState<any[]>([]);
  const [name, setName] = useState('');
  const { pathname, state } = useLocation();
  const { cart } = useCart();
  const count = cart?.items.reduce((n: number, i: any) => n + i.quantity, 0) ?? 0;

  useEffect(() => {
    const load = () => api('/conversations').then(setChats).catch(() => {});
    load();
    api('/profile').then((p) => setName(p.full_name || p.email || '')).catch(() => {});
    window.addEventListener('conversations-changed', load);
    return () => window.removeEventListener('conversations-changed', load);
  }, []);
  useEffect(() => { setNav(false); setCartOpen(false); }, [pathname, state]);
  const toggle = () => { localStorage.setItem('sidebar', collapsed ? 'open' : 'collapsed'); setCollapsed(!collapsed); };
  const logo = <Link to="/" className="font-bold">🧞 Twiggy <span className="text-brand-dark">Genie</span></Link>;
  const chatPage = pathname === '/' || pathname.startsWith('/chat/');
  // Account and history pages have no side cart; the cart icon still opens it.
  const noPanel = /^\/(cart|profile|orders|credits|mcp-guide)(\/|$)/.test(pathname);
  const showPanel = !noPanel && !cartHidden;
  const hidePanel = (hide: boolean) => { localStorage.setItem('cartPanel', hide ? 'collapsed' : 'open'); setCartHidden(hide); };
  const openCart = () => (!noPanel && matchMedia('(min-width: 80rem)').matches ? hidePanel(false) : setCartOpen(true));
  const badge = count > 0 && <span className="absolute right-0 top-0 rounded-full bg-brand-dark px-1.5 text-[11px] font-bold text-white">{count}</span>;

  return (
    <div className="flex h-dvh flex-col overflow-hidden lg:flex-row">
      <a href="#main" className="sr-only z-40 rounded-xl bg-white px-4 py-2 font-semibold focus:not-sr-only focus:absolute focus:left-2 focus:top-2">Skip to content</a>
      <header className="flex items-center justify-between border-b border-orange-100 bg-white px-2 py-1 lg:hidden">
        <button className="grid size-11 cursor-pointer place-items-center" aria-label="Open menu" onClick={() => setNav(true)}><MenuIcon /></button>
        {logo}
        <button className="relative grid size-11 cursor-pointer place-items-center" aria-label={`Open cart, ${count} items`} onClick={() => setCartOpen(true)}>
          <ShoppingBag />{badge}
        </button>
      </header>
      <div className={`hidden shrink-0 flex-col border-r border-orange-100 bg-white p-3 transition-[width] lg:flex ${collapsed ? 'w-[4.5rem]' : 'w-64'}`}>
        <div className="mb-3 flex items-center justify-between">
          {!collapsed && <span className="text-lg">{logo}</span>}
          <button className="grid size-10 cursor-pointer place-items-center text-muted" aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'} title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'} onClick={toggle}>
            {collapsed ? <PanelLeftOpen size={18} /> : <PanelLeftClose size={18} />}
          </button>
        </div>
        <div className="min-h-0 flex-1"><Sidebar collapsed={collapsed} chats={chats} name={name} /></div>
      </div>
      {nav && <Drawer label="Menu" side="left" onClose={() => setNav(false)}><div className="h-[calc(100dvh-5rem)]"><Sidebar collapsed={false} chats={chats} name={name} /></div></Drawer>}
      <main id="main" tabIndex={-1} className={`relative min-h-0 min-w-0 flex-1 px-3 sm:px-5 ${chatPage ? 'flex flex-col' : 'overflow-y-auto py-4'}`}>
        <Suspense fallback={<Skeleton rows={3} />}>
        <Routes>
          <Route path="/" element={<Chat />} />
          <Route path="/chat/:id" element={<Chat />} />
          <Route path="/explore" element={<Explore />} />
          <Route path="/restaurants/:id" element={<Menu />} />
          <Route path="/cart" element={<div className="mx-auto max-w-3xl space-y-3"><h1 className="title">My cart</h1><CartPanel /></div>} />
          <Route path="/orders" element={<Orders />} />
          <Route path="/orders/:id" element={<OrderDetail />} />
          <Route path="/profile" element={<Profile />} />
          <Route path="/mcp-guide" element={<McpGuide />} />
          <Route path="/credits" element={<Credits />} />
          <Route path="*" element={<Navigate to="/" />} />
        </Routes>
        </Suspense>
        {/* Floating summary: visible wherever the side panel is not. */}
        {count > 0 && !noPanel && (
          <button className={`btn z-10 shrink-0 justify-between lg:hidden ${chatPage ? 'mb-2 w-full' : 'sticky bottom-0 w-full'}`} onClick={() => setCartOpen(true)}>
            <span>{count} item{count > 1 ? 's' : ''} · ₹{cart.total}</span><span>View cart</span>
          </button>
        )}
      </main>
      {!noPanel && (
        // Kept mounted while collapsed, so an open preview is not lost.
        <aside aria-label="Cart" className={showPanel ? 'relative hidden w-80 shrink-0 overflow-y-auto border-l border-orange-100 p-3 xl:block' : 'hidden'}>
          <div className="mb-2 flex items-center justify-between">
            <h2 className="font-bold">Your cart</h2>
            <button className="grid size-10 cursor-pointer place-items-center text-muted" aria-label="Collapse cart panel" title="Collapse cart panel" onClick={() => hidePanel(true)}><PanelRightClose size={18} aria-hidden /></button>
          </div>
          <CartPanel />
        </aside>
      )}
      {pathname !== '/cart' && (
        <div className={`hidden w-14 shrink-0 flex-col items-center border-l border-orange-100 bg-white py-3 lg:flex ${showPanel ? 'xl:hidden' : ''}`}>
          <button className="relative grid size-11 cursor-pointer place-items-center rounded-xl hover:bg-orange-50" aria-label={`Open cart, ${count} items`} title={`Cart: ${count} item${count === 1 ? '' : 's'}`} onClick={openCart}>
            <ShoppingBag aria-hidden />{badge}
          </button>
        </div>
      )}
      {cartOpen && <Drawer label="Your cart" side="bottom" onClose={() => setCartOpen(false)}><CartPanel /></Drawer>}
    </div>
  );
}

function Root() {
  const { pathname, search } = useLocation();
  const signedIn = Boolean(session.get());
  return (
    <Routes>
      <Route path="/login" element={signedIn ? <Navigate to={safeNext(new URLSearchParams(search).get('next'))} /> : <Auth />} />
      <Route path="/reset-password" element={<ResetPassword />} />
      <Route path="*" element={signedIn ? <CartProvider><Layout /></CartProvider> : <Navigate to={loginUrl(pathname + search)} />} />
    </Routes>
  );
}

createRoot(document.getElementById('root')!).render(<StrictMode><BrowserRouter><Root /></BrowserRouter></StrictMode>);
