import { useEffect, useState } from 'react';
import { Check } from 'lucide-react';
import { api, stream } from '../api';

const STEPS = [
  ['PLACED', 'Order placed'], ['ACCEPTED', 'Restaurant accepted'], ['PREPARING', 'Preparing your food'],
  ['OUT_FOR_DELIVERY', 'Out for delivery'], ['DELIVERED', 'Delivered'],
];
const done = (status: string) => status === 'DELIVERED' || status === 'CANCELLED';

/** Live status over SSE, reconnecting with a delay if the connection drops. */
export function useLiveOrder(orderId: string) {
  const [order, setOrder] = useState<any>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    const abort = new AbortController();
    (async () => {
      let status = '';
      while (!abort.signal.aborted && !done(status)) {
        try {
          await stream(`/orders/${orderId}/events`, (_e, data) => { status = data.status; setOrder(data); setError(''); }, abort.signal);
        } catch (e) {
          if (abort.signal.aborted) return;
          setError(`${(e as Error).message} Reconnecting…`);
        }
        if (!done(status)) await new Promise((r) => setTimeout(r, 3000));
      }
    })();
    return () => abort.abort();
  }, [orderId]);
  return { order, setOrder, error };
}

export default function OrderTracker({ orderId }: { orderId: string }) {
  const { order, setOrder, error } = useLiveOrder(orderId);
  const [cancelError, setCancelError] = useState('');
  if (!order) return <div className="card text-sm text-muted">{error || 'Loading order…'}</div>;
  const reached = STEPS.findIndex(([s]) => s === order.status);

  const cancel = async () => {
    if (!confirm('Cancel this order?')) return;
    try { setOrder(await api(`/orders/${orderId}/cancel`, 'POST', {})); }
    catch (e) { setCancelError((e as Error).message); }
  };

  return (
    <div className="card space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <a href={`/orders/${order.order_id}`} className="font-semibold hover:underline">{order.restaurant_name}</a>
          <p className="text-xs text-muted">{order.order_id}</p>
        </div>
        <div className="text-right text-sm">
          <p className="font-semibold">₹{order.total}</p>
          <p className="text-xs text-muted">Est. {order.eta_minutes} min</p>
        </div>
      </div>
      <ul className="text-sm">{order.items.map((i: any) => <li key={i.dish_id}>{i.quantity} × {i.name}</li>)}</ul>
      {order.status === 'CANCELLED' ? (
        <p className="font-semibold text-red-600">Cancelled</p>
      ) : (
        <ol className="space-y-1.5">
          {STEPS.map(([status, label], i) => (
            <li key={status} className={`flex items-center gap-2 text-sm ${i > reached ? 'text-muted' : ''}`}>
              <span className={`grid size-5 place-items-center rounded-full ${i <= reached ? 'bg-green-600 text-white' : 'border border-gray-300'}`}>
                {i <= reached && <Check size={12} />}
              </span>
              <span className={i === reached ? 'font-semibold' : ''}>{label}</span>
            </li>
          ))}
        </ol>
      )}
      {order.cancellable && <button className="btn-ghost text-red-600" onClick={cancel}>Cancel order</button>}
      {(cancelError || error) && <p className="text-xs text-red-600">{cancelError || error}</p>}
    </div>
  );
}
