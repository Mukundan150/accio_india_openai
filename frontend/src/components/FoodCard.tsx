import { useState } from 'react';
import { Clock, Flame, Plus, Star } from 'lucide-react';
import { api, cartChanged } from '../api';
import { useCart } from '../cart';
import FoodArt from './FoodArt';

const DIET: Record<string, [string, string]> = {
  veg: ['Veg', 'border-success text-green-700'], egg: ['Egg', 'border-amber-500 text-amber-700'], nonveg: ['Non-veg', 'border-error text-red-700'],
};

export function DietBadge({ type, jain }: { type: string; jain?: boolean }) {
  const [label, colour] = DIET[type] ?? [type, 'border-gray-300'];
  return <span className={`inline-block rounded border px-1.5 text-[11px] font-semibold ${colour}`}>{label}{jain ? ' · Jain' : ''}</span>;
}

interface Props { dish: any; restaurant?: string; note?: string; onOrder?: () => void; disabled?: boolean }

/** A catalogue dish. Every action uses its dish_id, so identically named dishes never get mixed up. */
export default function FoodCard({ dish, restaurant, note, onOrder, disabled }: Props) {
  const [status, setStatus] = useState<{ text: string; busy?: boolean }>({ text: '' });
  const add = async (replace_cart = false): Promise<void> => {
    setStatus({ text: 'Adding…', busy: true });
    try {
      await api('/cart/items', 'POST', { dish_id: dish.dish_id, quantity: 1, replace_cart });
      setStatus({ text: 'Added to cart' });
      cartChanged();
    } catch (e: any) {
      if (e.code === 'CART_RESTAURANT_CONFLICT' && confirm('Your cart has items from another restaurant. Replace them?')) return add(true);
      setStatus({ text: e.message });
    }
  };
  const from = restaurant ?? dish.restaurant_name;
  const inCart = useCart().cart?.items.find((i: any) => i.dish_id === dish.dish_id)?.quantity;
  return (
    <article className="flex animate-rise flex-col gap-2 rounded-2xl border border-orange-100 bg-white p-3 text-sm whitespace-normal shadow-sm transition hover:shadow-md">
      <div className="flex gap-3">
        <FoodArt name={dish.name} />
        <div className="min-w-0 flex-1">
          <h3 className="font-semibold leading-snug">{dish.name}</h3>
          {from && <p className="truncate text-xs text-muted">{from}</p>}
          <p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-muted">
            <DietBadge type={dish.veg_type} jain={dish.jain_friendly} />
            <span className="flex items-center gap-0.5"><Star size={12} aria-label="Rating" />{dish.rating}</span>
            <span className="flex items-center gap-0.5"><Clock size={12} aria-label="Delivery" />{dish.eta_minutes} min</span>
            <span className="flex items-center gap-0.5"><Flame size={12} aria-label="Spice" />{dish.spice_level}/5</span>
          </p>
        </div>
        <p className="font-bold">₹{dish.price}</p>
      </div>
      <p className="text-xs text-muted">{dish.allergens.length ? `Contains ${dish.allergens.join(', ').replaceAll('_', ' ')}` : 'No listed allergens'}</p>
      {note && <p className="chip self-start">{note}</p>}
      {inCart && <p className="chip self-start">{inCart} already in your cart</p>}
      <div className="mt-auto flex flex-wrap gap-2">
        {onOrder && <button type="button" className="btn flex-1" disabled={disabled} onClick={onOrder}>Order this</button>}
        <button type="button" className="btn-ghost flex-1" disabled={disabled || status.busy} onClick={() => add()}><Plus size={14} aria-hidden />Add to cart</button>
      </div>
      <p className="min-h-4 text-xs text-muted" role="status">{status.text}</p>
    </article>
  );
}
