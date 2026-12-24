import { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api } from '../api';
import OrderTracker, { StatusBadge } from '../components/OrderTracker';
import Skeleton from '../components/Skeleton';

export function Orders() {
  const [orders, setOrders] = useState<any[] | null>(null);
  const [error, setError] = useState('');
  const [items, setItems] = useState<Record<string, string>>({});
  const load = useCallback(() => {
    setError('');
    api<any[]>('/orders').then((list) => {
      setOrders(list);
      // The list has no items, so the newest orders are read one by one. A failure just leaves that line out.
      list.slice(0, 20).forEach((o) => api(`/orders/${o.order_id}`)
        .then((full) => setItems((all) => ({ ...all, [o.order_id]: full.items.map((i: any) => `${i.quantity} × ${i.name}`).join(', ') })))
        .catch(() => {}));
    }).catch((e) => setError(e.message));
  }, []);
  useEffect(load, [load]);
  return (
    <div className="mx-auto max-w-3xl space-y-3">
      <h1 className="title">My orders</h1>
      {error && <div role="alert" className="card flex items-center justify-between text-sm text-error"><span>{error}</span><button className="btn-ghost" onClick={load}>Retry</button></div>}
      {!orders && !error && <Skeleton rows={4} className="h-16" />}
      {orders?.length === 0 && <p className="card text-sm">No orders yet. <Link className="font-semibold text-brand-dark underline" to="/">Ask Genie for something</Link>.</p>}
      {orders?.map((o) => (
        <Link key={o.order_id} to={`/orders/${o.order_id}`} className="card flex justify-between gap-3 text-sm transition hover:border-brand hover:shadow-md">
          <div className="min-w-0">
            <p className="font-semibold">{o.restaurant_name}</p>
            {items[o.order_id] && <p className="truncate" title={items[o.order_id]}>{items[o.order_id]}</p>}
            <p className="text-xs text-muted">{new Date(o.created_at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}</p>
          </div>
          <div className="shrink-0 text-right"><p className="font-semibold">₹{o.total}</p><StatusBadge status={o.status} /></div>
        </Link>
      ))}
    </div>
  );
}

export function OrderDetail() {
  const { id } = useParams();
  return (
    <div className="mx-auto max-w-3xl space-y-3">
      <Link to="/orders" className="inline-flex min-h-9 items-center text-sm font-semibold text-brand-dark underline">Back to orders</Link>
      <h1 className="title">Track order</h1>
      <OrderTracker key={id} orderId={id!} />
    </div>
  );
}
