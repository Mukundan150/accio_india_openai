import { useEffect, useState } from 'react';
import { api, cartChanged } from '../api';
import { useCart } from '../cart';

/** The exact server-computed preview. Confirming here sends this preview's confirmation id. */
export default function PreviewCard({ preview, onPlaced, superseded }: { preview: any; onPlaced?: (order: any) => void; superseded?: boolean }) {
  const { cart } = useCart();
  const [highOk, setHighOk] = useState(false);
  const [overOk, setOverOk] = useState(false);
  const [state, setState] = useState<'open' | 'placing' | 'placed'>('open');
  const [failure, setFailure] = useState<{ code: string; message: string } | null>(null);
  const [now, setNow] = useState(Date.now());
  const expiry = Date.parse(preview.expires_at);
  useEffect(() => {
    if (now >= expiry) return;
    const timer = setTimeout(() => setNow(Date.now()), Math.min(expiry - now, 30_000));
    return () => clearTimeout(timer);
  }, [now, expiry]);

  // The server is the authority (it rejects stale ids); this only stops the button from inviting a failure.
  const invalid = !preview.confirmation_id ? 'This is an earlier preview.'
    : failure?.code === 'CONFIRMATION_INVALID' ? failure.message // says which order a used one placed
    : now >= expiry || failure?.code === 'CONFIRMATION_EXPIRED' ? 'This preview has expired. Preview the order again.'
    : superseded || (cart && cart.version > preview.cart_version) || failure?.code === 'CART_CHANGED'
      ? 'Replaced by a newer cart or preview.' : '';
  const blocked = (preview.requires_high_value_ack && !highOk) || (preview.requires_over_budget_ack && !overOk);

  const place = async () => {
    setState('placing'); setFailure(null);
    try {
      const order = await api('/orders/place', 'POST', {
        confirmation_id: preview.confirmation_id, acknowledge_high_value: highOk, acknowledge_over_budget: overOk,
      });
      setState('placed');
      cartChanged();
      onPlaced?.(order);
    } catch (e: any) { setFailure({ code: e.code, message: e.message }); setState('open'); }
  };

  return (
    <section aria-label="Order preview" className={`animate-rise space-y-2 rounded-2xl border bg-white p-4 text-sm shadow-sm ${invalid && state !== 'placed' ? 'border-gray-200 opacity-70' : 'border-brand'}`}>
      <p className="flex items-start justify-between gap-2 font-semibold">
        <span>Order preview · {preview.restaurant?.name}</span>
        {invalid && state !== 'placed' && <span className="shrink-0 rounded-full bg-gray-200 px-2 text-xs text-ink">{invalid.includes('expired') ? 'Expired' : 'No longer valid'}</span>}
      </p>
      <ul className="divide-y divide-orange-50">
        {preview.items.map((i: any) => (
          <li key={i.dish_id} className="flex justify-between gap-2 py-1">
            <span>{i.quantity} × {i.name}{i.allergens.length > 0 && <span className="text-xs text-muted"> · contains {i.allergens.join(', ').replaceAll('_', ' ')}</span>}</span>
            <span>₹{i.line_total}</span>
          </li>
        ))}
      </ul>
      <div className="border-t border-orange-100 pt-2">
        <p className="flex justify-between text-muted"><span>Item subtotal</span><span>₹{preview.total}</span></p>
        <p className="flex justify-between text-muted"><span>Delivery fee and taxes</span><span>None</span></p>
        <p className="flex justify-between text-base font-bold"><span>Total</span><span>₹{preview.total}</span></p>
      </div>
      <p className="text-xs text-muted">Deliver to {preview.address} · about {preview.eta.eta_minutes} min (estimate)</p>
      {state === 'placed' ? <p className="font-semibold text-green-700">Order placed.</p> : invalid ? (
        <p className="rounded-lg bg-gray-100 px-2 py-1 text-xs text-muted">{invalid}</p>
      ) : (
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
          <p className="text-xs text-muted">Valid until {new Date(expiry).toLocaleTimeString()}.</p>
        </>
      )}
      {failure && !invalid && <p className="text-error" role="alert">{failure.message}</p>}
    </section>
  );
}
