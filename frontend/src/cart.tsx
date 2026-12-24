import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { api } from './api';

interface CartState { cart: any; error: string; reload: () => Promise<void> }
const Context = createContext<CartState>({ cart: null, error: '', reload: async () => {} });
export const useCart = () => useContext(Context);

/** One copy of the server's cart, shared by the panel, the header badge and every order preview. */
export function CartProvider({ children }: { children: ReactNode }) {
  const [cart, setCart] = useState<any>(null);
  const [error, setError] = useState('');
  const reload = useCallback(async () => {
    try { setCart(await api('/cart')); setError(''); } catch (e) { setError((e as Error).message); }
  }, []);
  useEffect(() => {
    reload();
    window.addEventListener('cart-changed', reload);
    // Another tab or an MCP client may have changed the cart meanwhile.
    window.addEventListener('focus', reload);
    return () => {
      window.removeEventListener('cart-changed', reload);
      window.removeEventListener('focus', reload);
    };
  }, [reload]);
  return <Context.Provider value={{ cart, error, reload }}>{children}</Context.Provider>;
}
