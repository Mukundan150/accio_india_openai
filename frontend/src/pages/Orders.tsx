import { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api } from '../api';
import OrderTracker from '../components/OrderTracker';
import Skeleton from '../components/Skeleton';

export function Orders() {
  const [orders, setOrders] = useState<any[] | null>(null);
  const [error, setError] = useState('');
  const load = useCallback(() => {
    setError('');
    api('/orders').then(setOrders).catch((e) => setError(e.message));
  }, []);
  useEffect(load, [load]);
  return (
    <div className="mx-auto max-w-2xl space-y-3">
      <h1 className="title">My orders</h1>
      {error && <div role="alert" className="card flex items-center justify-between text-sm text-error"><span>{error}</span><button className="btn-ghost" onClick={load}>Retry</button></div>}
      {!orders && !error && <Skeleton rows={4} className="h-16" />}
      {orders?.length === 0 && <p className="card text-sm">No orders yet. <Link className="font-semibold text-brand-dark underline" to="/">Ask Genie for something</Link>.</p>}
      {orders?.map((o) => (
        <Link key={o.order_id} to={`/orders/${o.order_id}`} className="card flex justify-between gap-3 text-sm transition hover:border-brand hover:shadow-md">
          <div><p className="font-semibold">{o.restaurant_name}</p><p className="text-xs text-muted">{new Date(o.created_at).toLocaleString()}</p></div>
          <div className="text-right"><p className="font-semibold">₹{o.total}</p><span className="chip">{o.status.replaceAll('_', ' ')}</span></div>
        </Link>
      ))}
    </div>
  );
}

export function OrderDetail() {
  const { id } = useParams();
  return (
    <div className="mx-auto max-w-xl space-y-3">
      <h1 className="title">Track order</h1>
      <OrderTracker key={id} orderId={id!} />
    </div>
  );
}
