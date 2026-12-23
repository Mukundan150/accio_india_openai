import { StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Link, NavLink, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { Menu as MenuIcon, ShoppingBag, X } from 'lucide-react';
import { api, session } from './api';
import Auth from './pages/Auth';
import Chat from './pages/Chat';
import { Explore, Menu } from './pages/Explore';
import { OrderDetail, Orders } from './pages/Orders';
import Profile from './pages/Profile';
import McpGuide from './pages/McpGuide';
import CartPanel from './components/CartPanel';
import './index.css';

function Layout() {
  const [nav, setNav] = useState(false);
  const [cartOpen, setCartOpen] = useState(false);
  const [chats, setChats] = useState<any[]>([]);
  const { pathname } = useLocation();

  useEffect(() => {
    const load = () => api('/conversations').then(setChats).catch(() => {});
    load();
    window.addEventListener('conversations-changed', load);
    return () => window.removeEventListener('conversations-changed', load);
  }, []);
  useEffect(() => { setNav(false); setCartOpen(false); }, [pathname]);

  const logout = async () => {
    await api('/auth/logout', 'POST', {}).catch(() => {});
    session.clear();
    location.assign('/login');
  };
  const link = ({ isActive }: { isActive: boolean }) => `block rounded-lg px-3 py-1.5 ${isActive ? 'bg-orange-100 font-semibold' : 'hover:bg-orange-50'}`;

  return (
    <div className="flex h-dvh flex-col lg:flex-row">
      <header className="flex items-center justify-between border-b border-orange-100 bg-white p-3 lg:hidden">
        <button aria-label="Menu" onClick={() => setNav(!nav)}>{nav ? <X /> : <MenuIcon />}</button>
        <Link to="/" className="font-bold">🧞 Twiggy Genie</Link>
        <button aria-label="Cart" onClick={() => setCartOpen(!cartOpen)}><ShoppingBag /></button>
      </header>
      <nav className={`${nav ? 'block' : 'hidden'} overflow-y-auto border-r border-orange-100 bg-white p-3 text-sm lg:block lg:w-56 lg:shrink-0`}>
        <Link to="/" className="mb-3 hidden text-lg font-bold lg:block">🧞 Twiggy <span className="text-brand-dark">Genie</span></Link>
        <a href="/" className="btn mb-3 w-full">New chat</a>
        <NavLink className={link} to="/explore">Explore restaurants</NavLink>
        <NavLink className={link} to="/cart">Cart</NavLink>
        <NavLink className={link} to="/orders">Orders</NavLink>
        <NavLink className={link} to="/profile">Profile & preferences</NavLink>
        <NavLink className={link} to="/mcp-guide">Connect via MCP</NavLink>
        <button className="block w-full rounded-lg px-3 py-1.5 text-left hover:bg-orange-50" onClick={logout}>Log out</button>
        {chats.length > 0 && <p className="label mt-4 px-3">Recent chats</p>}
        {chats.map((c) => <NavLink key={c.id} className={link} to={`/chat/${c.id}`}><span className="line-clamp-1">{c.title}</span></NavLink>)}
      </nav>
      <main className="min-h-0 flex-1 overflow-y-auto p-4">
        <Routes>
          <Route path="/" element={<Chat />} />
          <Route path="/chat/:id" element={<Chat />} />
          <Route path="/explore" element={<Explore />} />
          <Route path="/restaurants/:id" element={<Menu />} />
          <Route path="/cart" element={<div className="max-w-xl"><h1 className="mb-3 text-2xl font-bold">Your cart</h1><CartPanel /></div>} />
          <Route path="/orders" element={<Orders />} />
          <Route path="/orders/:id" element={<OrderDetail />} />
          <Route path="/profile" element={<Profile />} />
          <Route path="/mcp-guide" element={<McpGuide />} />
          <Route path="*" element={<Navigate to="/" />} />
        </Routes>
      </main>
      {pathname !== '/cart' && (
        <aside className={`${cartOpen ? 'fixed inset-x-0 bottom-0 max-h-[75dvh] rounded-t-2xl border-t shadow-2xl' : 'hidden'} overflow-y-auto border-orange-200 bg-cream p-3 lg:static lg:block lg:max-h-none lg:w-80 lg:shrink-0 lg:rounded-none lg:border-l lg:border-t-0 lg:shadow-none`}>
          <div className="mb-2 flex justify-between"><h2 className="font-bold">Your cart</h2>
            <button className="lg:hidden" aria-label="Close cart" onClick={() => setCartOpen(false)}><X size={18} /></button></div>
          <CartPanel />
        </aside>
      )}
    </div>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter>
      <Routes>
        <Route path="/login" element={session.get() ? <Navigate to="/" /> : <Auth />} />
        <Route path="*" element={session.get() ? <Layout /> : <Navigate to="/login" />} />
      </Routes>
    </BrowserRouter>
  </StrictMode>,
);
