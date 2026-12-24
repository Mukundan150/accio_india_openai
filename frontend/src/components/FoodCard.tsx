import { useState } from 'react';
import { Clock, Flame, Minus, Plus, Star } from 'lucide-react';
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

interface Props { dish: any; restaurant?: string; note?: string; onOrder?: () => void; disabled?: boolean; row?: boolean }

const SIZE = /\s*\((Regular|Large|Special|Combo)\)$/;

/** A catalogue dish. Every action uses its dish_id, so identically named dishes never get mixed up. */
export default function FoodCard({ dish, restaurant, note, onOrder, disabled, row }: Props) {
  const [status, setStatus] = useState<{ text: string; busy?: boolean }>({ text: '' });
  const run = async (working: string, done: string, action: () => Promise<unknown>) => {
    setStatus({ text: working, busy: true });
    try {
      await action();
      setStatus({ text: done });
      cartChanged();
    } catch (e: any) {
      setStatus({ text: e.message });
      throw e;
    }
  };
  const add = (replace_cart = false): Promise<void> =>
    run('Adding…', 'Added to cart', () => api('/cart/items', 'POST', { dish_id: dish.dish_id, quantity: 1, replace_cart })).catch((e) => {
      if (e.code === 'CART_RESTAURANT_CONFLICT' && confirm('Your cart has items from another restaurant. Replace them?')) return add(true);
    });
  const setQuantity = (quantity: number) =>
    run('Updating…', quantity ? 'Cart updated' : 'Removed from cart', () => api(`/cart/items/${dish.dish_id}`, 'PATCH', { quantity })).catch(() => {});
  const from = restaurant ?? dish.restaurant_name;
  const variant = dish.name.match(SIZE)?.[1];
  const inCart: number | undefined = useCart().cart?.items.find((i: any) => i.dish_id === dish.dish_id)?.quantity;
  const off = disabled || status.busy;
  return (
    <article className={`flex animate-rise overflow-hidden rounded-2xl border border-orange-100 bg-white text-sm whitespace-normal shadow-sm transition hover:shadow-md ${row ? '' : 'flex-col'}`}>
      <div className={`relative shrink-0 ${row ? 'w-24 sm:w-32' : ''}`}>
        <FoodArt name={dish.name} className={row ? 'absolute inset-0 h-full w-full' : 'aspect-[2/1] w-full'} />
        <span className="absolute bottom-1.5 left-1.5 rounded-lg bg-white"><DietBadge type={dish.veg_type} jain={dish.jain_friendly} /></span>
      </div>
      <div className="flex min-w-0 flex-1 flex-col gap-1.5 p-3">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <h3 className="font-semibold leading-snug">{dish.name.replace(SIZE, '')}{variant && <span className="chip ml-1.5 align-middle">{variant}</span>}</h3>
            {from && <p className="truncate text-xs text-muted" title={from}>{from}</p>}
          </div>
          <p className="text-base font-bold">₹{dish.price}</p>
        </div>
        <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted">
          <span className="flex items-center gap-1"><Star size={13} className="fill-amber-400 text-amber-500" aria-hidden />{dish.rating}<span className="sr-only"> rating</span></span>
          <span className="flex items-center gap-1"><Clock size={13} aria-hidden />{dish.eta_minutes} min</span>
          <span role="img" aria-label={`Spice ${dish.spice_level} of 5`} title={`Spice ${dish.spice_level} of 5`} className="flex">
            {[1, 2, 3, 4, 5].map((n) => <Flame key={n} size={13} aria-hidden className={n <= dish.spice_level ? 'fill-orange-400 text-orange-600' : 'text-gray-300'} />)}
          </span>
        </p>
        <p className="text-xs text-muted">{dish.allergens.length ? `Contains ${dish.allergens.join(', ').replaceAll('_', ' ')}` : 'No allergens listed (not verified free)'}</p>
        {note && <p className="chip self-start">{note}</p>}
        <div className="mt-auto flex flex-wrap items-center gap-2 pt-1">
          {inCart ? (
            <div role="group" aria-label={`${dish.name} in your cart`} className="flex flex-1 items-center justify-between gap-1 rounded-xl border border-brand-dark p-0.5">
              <button type="button" className="grid size-9 cursor-pointer place-items-center pointer-coarse:size-11 disabled:opacity-50" disabled={off} aria-label={`One less ${dish.name}`} onClick={() => setQuantity(inCart - 1)}><Minus size={14} aria-hidden /></button>
              <span className="whitespace-nowrap font-semibold text-brand-dark">{inCart} in cart</span>
              <button type="button" className="grid size-9 cursor-pointer place-items-center pointer-coarse:size-11 disabled:opacity-50" disabled={off} aria-label={`One more ${dish.name}`} onClick={() => setQuantity(inCart + 1)}><Plus size={14} aria-hidden /></button>
            </div>
          ) : (
            <button type="button" className="btn flex-1 whitespace-nowrap !px-3" disabled={off} onClick={() => add()}><Plus size={14} aria-hidden />Add to cart</button>
          )}
          {onOrder && <button type="button" className="btn-ghost flex-1 whitespace-nowrap" disabled={off} onClick={onOrder}>Preview order</button>}
        </div>
        {status.text && <p className="text-xs text-muted" role="status">{status.text}</p>}
      </div>
    </article>
  );
}
