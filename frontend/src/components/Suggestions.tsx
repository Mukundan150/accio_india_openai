import { useState } from 'react';
import { Plus } from 'lucide-react';
import { api, cartChanged } from '../api';
import type { Suggestion } from '../suggestions';

/** One button per suggested dish. A click adds it to the cart; ordering still needs a preview and approval. */
export default function Suggestions({ dishes }: { dishes: Suggestion[] }) {
  const [status, setStatus] = useState('');
  const add = async (dish: Suggestion, replace_cart = false): Promise<void> => {
    try {
      await api('/cart/items', 'POST', { dish_id: dish.dish_id, quantity: 1, replace_cart });
      setStatus(`Added ${dish.name} to your cart`);
      cartChanged();
    } catch (e: any) {
      if (e.code === 'CART_RESTAURANT_CONFLICT' && confirm('Your cart has items from another restaurant. Replace them?')) return add(dish, true);
      setStatus(e.message);
    }
  };
  if (!dishes.length) return null;
  return (
    <div className="space-y-1">
      <div className="flex flex-wrap gap-2">
        {dishes.map((dish) => (
          <button key={dish.dish_id} className="btn-ghost flex items-center gap-1 text-left" onClick={() => add(dish)}>
            <Plus size={14} aria-hidden /> {dish.name} · ₹{dish.price}
            <span className="text-xs text-muted">{dish.restaurant}</span>
          </button>
        ))}
      </div>
      <p className="text-xs text-muted" role="status">{status}</p>
    </div>
  );
}
