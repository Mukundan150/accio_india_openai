import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Clock, Minus, Plus, ShoppingBag, Trash2 } from 'lucide-react';
import { api } from '../api';
import { useCart } from '../cart';
import FoodArt from './FoodArt';
import { DietBadge } from './FoodCard';
import PreviewCard from './PreviewCard';
import Skeleton from './Skeleton';

export default function CartPanel() {
  const { cart, error: loadError, reload } = useCart();
  const [preview, setPreview] = useState<any>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const navigate = useNavigate();

  const run = async (label: string, action: () => Promise<unknown>) => {
    setError(''); setBusy(label);
    try { await action(); } catch (e) { setError((e as Error).message); }
    setBusy('');
  };
  const setQuantity = (id: string, quantity: number) =>
    run(id, async () => { await api(`/cart/items/${id}`, 'PATCH', { quantity }); await reload(); });

  if (!cart) {
    return loadError
      ? <div className="card text-sm text-error"><p>{loadError}</p><button className="btn-ghost mt-2" onClick={reload}>Retry</button></div>
      : <Skeleton rows={2} />;
  }
  const unverifiable: string[] = cart.constraints?.unverifiable_allergens ?? [];
  const restriction = unverifiable.length > 0 && (
    <div className="card space-y-2 text-xs text-error" role="alert">
      <p>Ordering is blocked: the menu data does not record {unverifiable.join(', ')}, so no dish can be confirmed free of it.</p>
      <button className="btn-ghost" disabled={busy !== ''}
        onClick={() => confirm(`Remove the ${unverifiable.join(', ')} restriction? Dishes are not checked for it.`)
          && run('allergy', async () => { await api('/cart/allergy-restrictions', 'DELETE', { confirm: true, allergens: unverifiable }); await reload(); })}>
        Remove restriction
      </button>
    </div>
  );
  if (!cart.items.length) {
    return (
      <>
      {restriction}
      <div className="card flex flex-col items-center gap-2 py-8 text-center text-sm text-muted">
        <ShoppingBag size={28} aria-hidden />
        <p className="font-semibold text-ink">Your cart is empty</p>
        <p>Ask Genie for something tasty, or browse for yourself.</p>
        <Link to="/explore" className="btn-ghost">Explore restaurants</Link>
      </div>
      </>
    );
  }

  return (
    <div className="space-y-3">
      {restriction}
      <div className="card space-y-3">
        <div>
          <p className="font-semibold">{cart.restaurant.name}</p>
          <p className="flex items-center gap-1 text-xs text-muted">
            <Clock size={12} aria-hidden />About {cart.eta.eta_minutes} min · {cart.eta.distance_km} km
          </p>
        </div>
        <ul className="space-y-3">
          {cart.items.map((i: any) => (
            <li key={i.dish_id} className="flex gap-2 text-sm">
              <FoodArt name={i.name} className="size-14 rounded-xl" />
              <div className="min-w-0 flex-1">
                <div className="flex justify-between gap-2"><span className="font-medium">{i.name}</span><span className="font-semibold">₹{i.line_total}</span></div>
                <p className="flex flex-wrap items-center gap-1 text-xs text-muted">
                  <DietBadge type={i.veg_type} jain={i.jain_friendly} /> ₹{i.unit_price} each
                </p>
                {i.allergens.length > 0 && <p className="text-xs text-muted">Contains {i.allergens.join(', ').replaceAll('_', ' ')}</p>}
                <div className="mt-1 flex items-center gap-2">
                  <button className="btn-ghost !size-9 !p-0 pointer-coarse:!size-11" disabled={busy !== ''} aria-label={`One less ${i.name}`} onClick={() => setQuantity(i.dish_id, i.quantity - 1)}><Minus size={14} /></button>
                  <span aria-label="Quantity" className="w-5 text-center font-semibold">{i.quantity}</span>
                  <button className="btn-ghost !size-9 !p-0 pointer-coarse:!size-11" disabled={busy !== ''} aria-label={`One more ${i.name}`} onClick={() => setQuantity(i.dish_id, i.quantity + 1)}><Plus size={14} /></button>
                  <button className="ml-auto grid size-9 cursor-pointer place-items-center text-muted hover:text-error" disabled={busy !== ''} aria-label={`Remove ${i.name}`} onClick={() => setQuantity(i.dish_id, 0)}><Trash2 size={16} /></button>
                </div>
              </div>
            </li>
          ))}
        </ul>
        <div className="sticky -bottom-3 z-10 -mx-4 -mb-4 space-y-3 rounded-b-2xl border-t border-orange-100 bg-white p-4">
        <dl className="space-y-1 text-sm">
          <div className="flex justify-between text-muted"><dt>Item subtotal</dt><dd>₹{cart.total}</dd></div>
          <div className="flex justify-between text-muted"><dt>Delivery fee and taxes</dt><dd>None</dd></div>
          <div className="flex justify-between border-t border-orange-100 pt-1 text-lg font-bold"><dt>Total</dt><dd>₹{cart.total}</dd></div>
        </dl>
        <p className="text-xs text-muted">This demo has no fees. Nothing is ordered until you confirm a preview.</p>
        {cart.warning && <p className="text-xs text-error">{cart.warning}</p>}
        <div className="flex gap-2">
          <button className="btn flex-1" disabled={busy !== ''} onClick={() => run('preview', async () => setPreview(await api('/orders/preview', 'POST', {})))}>
            {busy === 'preview' ? 'Preparing…' : 'Preview order'}
          </button>
          <button className="btn-ghost" disabled={busy !== ''} onClick={() => confirm('Remove everything from your cart?') && run('empty', async () => { await api('/cart', 'DELETE'); await reload(); })}>Empty</button>
        </div>
        </div>
      </div>
      {preview && <PreviewCard preview={preview} onPlaced={(o) => navigate(`/orders/${o.order_id}`)} />}
      {error && <p className="text-sm text-error" role="alert">{error}</p>}
    </div>
  );
}
