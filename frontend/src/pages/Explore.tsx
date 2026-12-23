import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api } from '../api';
import DishCard from '../components/DishCard';

export function Explore() {
  const [filters, setFilters] = useState({ query: '', cuisine: '', max_price: '', max_eta_minutes: '', sort: 'rating' });
  const [result, setResult] = useState<any>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    const params = new URLSearchParams(Object.entries({ ...filters, limit: '20' }).filter(([, v]) => v));
    const timer = setTimeout(() => api(`/restaurants?${params}`).then((r) => { setResult(r); setError(''); }).catch((e) => setError(e.message)), 250);
    return () => clearTimeout(timer);
  }, [filters]);
  const set = (key: keyof typeof filters) => (e: { target: { value: string } }) => setFilters({ ...filters, [key]: e.target.value });

  return (
    <div className="space-y-3">
      <h1 className="text-2xl font-bold">Explore {result?.city}</h1>
      <p className="text-sm text-muted">Only open restaurants and dishes that match your diet and allergies are shown.</p>
      <div className="grid grid-cols-2 gap-2 md:grid-cols-5">
        <input className="input col-span-2 md:col-span-1" placeholder="Dish or restaurant" aria-label="Search" value={filters.query} onChange={set('query')} />
        <select className="input" aria-label="Cuisine" value={filters.cuisine} onChange={set('cuisine')}>
          <option value="">All cuisines</option>
          {['South Indian', 'North Indian', 'Chinese', 'Street Food', 'Healthy', 'Seafood', 'Biryani', 'Desserts'].map((c) => <option key={c}>{c}</option>)}
        </select>
        <input className="input" type="number" min={1} placeholder="Max ₹" aria-label="Maximum price" value={filters.max_price} onChange={set('max_price')} />
        <input className="input" type="number" min={1} placeholder="Max minutes" aria-label="Maximum delivery time" value={filters.max_eta_minutes} onChange={set('max_eta_minutes')} />
        <select className="input" aria-label="Sort by" value={filters.sort} onChange={set('sort')}>
          <option value="rating">Top rated</option><option value="price">Lowest price</option><option value="eta">Fastest</option>
        </select>
      </div>
      {error && <p className="text-sm text-red-600">{error}</p>}
      {result && !result.restaurants.length && <p className="card text-sm">Nothing matches those filters.</p>}
      <div className="grid gap-3 sm:grid-cols-2">
        {result?.restaurants.map((r: any) => (
          <Link key={r.restaurant_id} to={`/restaurants/${r.restaurant_id}`} className="card hover:border-brand">
            <p className="font-semibold">{r.name}</p>
            <p className="text-xs text-muted">★ {r.rating} · {r.cuisine} · {r.distance_km} km · {'₹'.repeat(r.price_band)}</p>
            <p className="mt-1 text-sm">{r.matching_dishes.map((d: any) => `${d.name} ₹${d.price}`).join(' · ')}</p>
          </Link>
        ))}
      </div>
    </div>
  );
}

export function Menu() {
  const { id } = useParams();
  const [menu, setMenu] = useState<any>(null);
  const [error, setError] = useState('');
  useEffect(() => { api(`/restaurants/${id}/menu`).then(setMenu).catch((e) => setError(e.message)); }, [id]);
  if (!menu) return <p className="text-sm text-muted">{error || 'Loading menu…'}</p>;
  const r = menu.restaurant;
  return (
    <div className="space-y-3">
      <h1 className="text-2xl font-bold">{r.name}</h1>
      <p className="text-sm text-muted">★ {r.rating} · {r.cuisine} · {r.city} · {r.distance_km} km · hours {r.open_hours}</p>
      {!r.is_open && <p className="card text-sm text-red-600">This restaurant is closed and cannot take orders.</p>}
      {menu.hidden_count > 0 && <p className="text-xs text-muted">{menu.hidden_count} dishes hidden by your diet or allergies.</p>}
      <div className="grid gap-3 sm:grid-cols-2">{menu.dishes.map((d: any) => <DishCard key={d.dish_id} dish={d} />)}</div>
    </div>
  );
}
