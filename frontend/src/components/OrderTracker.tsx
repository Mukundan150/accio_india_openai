import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Check } from 'lucide-react';
import { api, stream } from '../api';
import Skeleton from './Skeleton';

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
  if (!order) return error ? <div role="alert" className="card text-sm text-error">{error}</div> : <Skeleton rows={1} className="h-48" />;
  const reached = STEPS.findIndex(([s]) => s === order.status);

  const time = (status: string) => {
    const at = order.history.find((h: any) => h.status === status)?.at;
    return at ? new Date(at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', second: '2-digit' }) : '';
  };

  const cancel = async () => {
    if (!confirm('Cancel this order?')) return;
    try { setOrder(await api(`/orders/${orderId}/cancel`, 'POST', {})); }
    catch (e) { setCancelError((e as Error).message); }
  };

  return (
    <div className="card animate-rise space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <Link to={`/orders/${order.order_id}`} className="font-semibold hover:underline">{order.restaurant_name}</Link>
          <p className="text-xs text-muted">{order.order_id}</p>
        </div>
        <div className="text-right text-sm">
          <p className="font-semibold">₹{order.total}</p>
          <p className="text-xs text-muted">Est. {order.eta_minutes} min</p>
        </div>
      </div>
      <ul className="text-sm">{order.items.map((i: any) => <li key={i.dish_id}>{i.quantity} × {i.name}</li>)}</ul>
      {order.status === 'CANCELLED' ? (
        <p className="font-semibold text-error">Cancelled {time('CANCELLED')}</p>
      ) : (
        <ol aria-label="Order status">
          {STEPS.map(([status, label], i) => (
            <li key={status} aria-current={i === reached ? 'step' : undefined} className={`flex gap-3 text-sm ${i > reached ? 'text-muted' : ''}`}>
              <div className="flex flex-col items-center">
                <span className={`grid size-6 place-items-center rounded-full transition-colors duration-500 ${i <= reached ? 'bg-success text-white' : 'border border-gray-300 bg-white'}`}>
                  {i <= reached && <Check size={14} aria-label="Done" />}
                </span>
                {i < STEPS.length - 1 && <span className={`h-5 w-0.5 transition-colors duration-500 ${i < reached ? 'bg-success' : 'bg-gray-200'}`} />}
              </div>
              <span className={`flex-1 ${i === reached ? 'font-semibold' : ''}`}>{label}</span>
              <span className="text-xs text-muted">{i <= reached ? time(status) : ''}</span>
            </li>
          ))}
        </ol>
      )}
      {order.cancellable && <button className="btn-ghost text-red-600" onClick={cancel}>Cancel order</button>}
      {(cancelError || error) && <p className="text-xs text-red-600">{cancelError || error}</p>}
    </div>
  );
}
