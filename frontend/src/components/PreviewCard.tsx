import { useState } from 'react';
import { api, cartChanged } from '../api';

/** The exact server-computed preview. Confirming here sends this preview's confirmation id. */
export default function PreviewCard({ preview, onPlaced }: { preview: any; onPlaced?: (order: any) => void }) {
  const [highOk, setHighOk] = useState(false);
  const [overOk, setOverOk] = useState(false);
  const [state, setState] = useState<'open' | 'placing' | 'placed'>('open');
  const [error, setError] = useState('');
  const blocked = (preview.requires_high_value_ack && !highOk) || (preview.requires_over_budget_ack && !overOk);

  const place = async () => {
    setState('placing');
    try {
      const order = await api('/orders/place', 'POST', {
        confirmation_id: preview.confirmation_id, acknowledge_high_value: highOk, acknowledge_over_budget: overOk,
      });
      setState('placed');
      cartChanged();
      onPlaced?.(order);
    } catch (e) { setError((e as Error).message); setState('open'); }
  };

  return (
    <div className="card space-y-2 border-brand text-sm">
      <p className="font-semibold">Order preview · {preview.restaurant?.name}</p>
      <ul className="divide-y divide-orange-50">
        {preview.items.map((i: any) => (
          <li key={i.dish_id} className="flex justify-between gap-2 py-1">
            <span>{i.quantity} × {i.name}{i.allergens.length > 0 && <span className="text-xs text-muted"> · contains {i.allergens.join(', ')}</span>}</span>
            <span>₹{i.line_total}</span>
          </li>
        ))}
      </ul>
      <p className="flex justify-between text-base font-bold"><span>Total</span><span>₹{preview.total}</span></p>
      <p className="text-xs text-muted">Deliver to {preview.address} · about {preview.eta.eta_minutes} min (estimate)</p>
      {preview.confirmation_id && state !== 'placed' && (
        <>
          {preview.requires_high_value_ack && (
            <label className="flex gap-2"><input type="checkbox" checked={highOk} onChange={(e) => setHighOk(e.target.checked)} />
              I approve this high-value order of ₹{preview.total}</label>
          )}
          {preview.requires_over_budget_ack && (
            <label className="flex gap-2"><input type="checkbox" checked={overOk} onChange={(e) => setOverOk(e.target.checked)} />
              This is above my saved budget of ₹{preview.saved_budget}. Continue anyway.</label>
          )}
          <button className="btn w-full" disabled={blocked || state === 'placing'} onClick={place}>
            {state === 'placing' ? 'Placing…' : `Confirm and place ₹${preview.total}`}
          </button>
          <p className="text-xs text-muted">Valid until {new Date(preview.expires_at).toLocaleTimeString()}.</p>
        </>
      )}
      {state === 'placed' && <p className="font-semibold text-green-600">Order placed.</p>}
      {error && <p className="text-red-600">{error}</p>}
    </div>
  );
}
