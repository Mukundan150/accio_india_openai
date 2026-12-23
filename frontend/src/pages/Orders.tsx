import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api } from '../api';
import OrderTracker from '../components/OrderTracker';

export function Orders() {
  const [orders, setOrders] = useState<any[] | null>(null);
  useEffect(() => { api('/orders').then(setOrders).catch(() => setOrders([])); }, []);
  return (
    <div className="space-y-3">
      <h1 className="text-2xl font-bold">Your orders</h1>
      {orders?.length === 0 && <p className="card text-sm">No orders yet.</p>}
      {orders?.map((o) => (
        <Link key={o.order_id} to={`/orders/${o.order_id}`} className="card flex justify-between gap-3 text-sm hover:border-brand">
          <div><p className="font-semibold">{o.restaurant_name}</p><p className="text-xs text-muted">{new Date(o.created_at).toLocaleString()}</p></div>
          <div className="text-right"><p>₹{o.total}</p><span className="chip">{o.status.replaceAll('_', ' ')}</span></div>
        </Link>
      ))}
    </div>
  );
}

export function OrderDetail() {
  const { id } = useParams();
  return (
    <div className="max-w-xl space-y-3">
      <h1 className="text-2xl font-bold">Track order</h1>
      <OrderTracker key={id} orderId={id!} />
    </div>
  );
}
