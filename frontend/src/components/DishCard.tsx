import { useState } from 'react';
import { api, cartChanged } from '../api';

const emoji: [RegExp, string][] = [
  [/biryani|rice|khichdi/i, '🍛'], [/dosa|paratha/i, '🫓'], [/idli|vada|upma/i, '🥘'], [/noodle|manchurian/i, '🍜'],
  [/chicken|mutton|rogan/i, '🍗'], [/fish|prawn|crab/i, '🦐'], [/salad|sprout|quinoa|bowl/i, '🥗'],
  [/brownie|jamun|rasmalai|custard|chikki/i, '🍮'], [/pav|puri|chaat|dabeli|roll/i, '🌮'],
];

export default function DishCard({ dish, note }: { dish: any; note?: string }) {
  const [message, setMessage] = useState('');
  const add = async (replace_cart = false): Promise<void> => {
    try {
      await api('/cart/items', 'POST', { dish_id: dish.dish_id, quantity: 1, replace_cart });
      setMessage('Added to cart');
      cartChanged();
    } catch (e: any) {
      if (e.code === 'CART_RESTAURANT_CONFLICT' && confirm('Your cart has items from another restaurant. Replace them?')) return add(true);
      setMessage(e.message);
    }
  };
  return (
    <div className="card flex gap-3">
      <span className="grid size-12 shrink-0 place-items-center rounded-xl bg-orange-50 text-2xl" aria-hidden>
        {emoji.find(([re]) => re.test(dish.name))?.[1] ?? '🍽️'}
      </span>
      <div className="min-w-0 flex-1 text-sm">
        <div className="flex justify-between gap-2"><p className="font-semibold">{dish.name}</p><p className="font-semibold">₹{dish.price}</p></div>
        <p className="text-xs text-muted">
          ★ {dish.rating} · {dish.veg_type}{dish.jain_friendly ? ' · jain' : ''} · spice {dish.spice_level}/5 · about {dish.eta_minutes} min
        </p>
        {dish.allergens.length > 0 && <p className="text-xs text-muted">Contains {dish.allergens.join(', ')}</p>}
        {note && <p className="chip mt-1">{note}</p>}
        <div className="mt-1.5 flex items-center gap-2">
          <button className="btn-ghost" onClick={() => add()}>Add</button>
          <span className="text-xs text-muted">{message}</span>
        </div>
      </div>
    </div>
  );
}
