import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Minus, Plus, Trash2 } from 'lucide-react';
import { api } from '../api';
import PreviewCard from './PreviewCard';

export default function CartPanel() {
  const [cart, setCart] = useState<any>(null);
  const [preview, setPreview] = useState<any>(null);
  const [error, setError] = useState('');
  const navigate = useNavigate();

  const load = useCallback(() => {
    setPreview(null); // any cart change makes an earlier preview stale
    api('/cart').then(setCart).catch((e) => setError(e.message));
  }, []);
  useEffect(() => {
    load();
    window.addEventListener('cart-changed', load);
    return () => window.removeEventListener('cart-changed', load);
  }, [load]);

  const run = async (action: () => Promise<any>) => {
    setError('');
    try { await action(); } catch (e) { setError((e as Error).message); }
  };
  const setQuantity = (id: string, quantity: number) =>
    run(async () => { await api(`/cart/items/${id}`, 'PATCH', { quantity }); load(); });

  if (!cart) return <p className="text-sm text-muted">{error || 'Loading cart…'}</p>;
  if (!cart.items.length) return <p className="card text-sm text-muted">Your cart is empty. Ask Genie for something tasty, or explore restaurants.</p>;

  return (
    <div className="space-y-3">
      <div className="card space-y-3">
        <div>
          <p className="font-semibold">{cart.restaurant.name}</p>
          <p className="text-xs text-muted">
            {cart.eta.distance_km} km · prep {cart.eta.prep_minutes} + travel {cart.eta.travel_minutes} = about {cart.eta.eta_minutes} min
          </p>
        </div>
        {cart.items.map((i: any) => (
          <div key={i.dish_id} className="text-sm">
            <div className="flex justify-between gap-2"><span>{i.name}</span><span className="font-semibold">₹{i.line_total}</span></div>
            <p className="text-xs text-muted">
              {i.veg_type}{i.jain_friendly ? ' · jain' : ''} · ₹{i.unit_price} each{i.allergens.length ? ` · contains ${i.allergens.join(', ')}` : ''}
            </p>
            <div className="mt-1 flex items-center gap-2">
              <button className="btn-ghost !p-1" aria-label={`One less ${i.name}`} onClick={() => setQuantity(i.dish_id, i.quantity - 1)}><Minus size={14} /></button>
              <span aria-label="Quantity">{i.quantity}</span>
              <button className="btn-ghost !p-1" aria-label={`One more ${i.name}`} onClick={() => setQuantity(i.dish_id, i.quantity + 1)}><Plus size={14} /></button>
              <button className="ml-auto text-muted hover:text-red-600" aria-label={`Remove ${i.name}`} onClick={() => setQuantity(i.dish_id, 0)}><Trash2 size={16} /></button>
            </div>
          </div>
        ))}
        <p className="flex justify-between border-t border-orange-100 pt-2 font-bold"><span>Total</span><span>₹{cart.total}</span></p>
        <p className="text-xs text-muted">No delivery fee or taxes in this demo, so subtotal equals total.</p>
        {cart.warning && <p className="text-xs text-red-600">{cart.warning}</p>}
        <div className="flex gap-2">
          <button className="btn flex-1" onClick={() => run(async () => setPreview(await api('/orders/preview', 'POST', {})))}>Preview order</button>
          <button className="btn-ghost" onClick={() => run(async () => { await api('/cart', 'DELETE'); load(); })}>Empty</button>
        </div>
      </div>
      {preview && <PreviewCard preview={preview} onPlaced={(o) => navigate(`/orders/${o.order_id}`)} />}
      {error && <p className="text-sm text-red-600">{error}</p>}
    </div>
  );
}
