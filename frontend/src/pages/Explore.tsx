import { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { Star } from 'lucide-react';
import { api } from '../api';
import FoodArt from '../components/FoodArt';
import FoodCard from '../components/FoodCard';
import Skeleton from '../components/Skeleton';

const Failure = ({ text, retry }: { text: string; retry: () => void }) => (
  <div role="alert" className="card flex items-center justify-between gap-2 text-sm text-error"><span>{text}</span><button className="btn-ghost" onClick={retry}>Retry</button></div>
);

export function Explore() {
  const [filters, setFilters] = useState({ query: '', cuisine: '', max_price: '', max_eta_minutes: '', sort: 'rating' });
  const [result, setResult] = useState<any>(null);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let current = true; // an older, slower response must not replace a newer one
    const params = new URLSearchParams(Object.entries({ ...filters, limit: '20' }).filter(([, v]) => v));
    const timer = setTimeout(() => api(`/restaurants?${params}`)
      .then((r) => { if (current) { setResult(r); setError(''); } })
      .catch((e) => current && setError(e.message)), 250);
    return () => { current = false; clearTimeout(timer); };
  }, [filters, attempt]);
  const set = (key: keyof typeof filters) => (e: { target: { value: string } }) => setFilters({ ...filters, [key]: e.target.value });

  return (
    <div className="space-y-3">
      <h1 className="title">Explore {result?.city}</h1>
      <p className="text-sm text-muted">Only open restaurants and dishes that match your diet and allergies are shown.</p>
      <div className="grid grid-cols-2 gap-2 md:grid-cols-3 2xl:grid-cols-5">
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
      {error && <Failure text={error} retry={() => setAttempt(attempt + 1)} />}
      {!result && !error && <Skeleton rows={6} grid />}
      {result && !result.restaurants.length && <p className="card text-sm">Nothing matches those filters. Try a higher price or a longer delivery time.</p>}
      <div className="grid gap-3 md:grid-cols-2">
        {result?.restaurants.map((r: any) => (
          <Link key={r.restaurant_id} to={`/restaurants/${r.restaurant_id}`} className="card flex gap-3 transition hover:-translate-y-0.5 hover:border-brand hover:shadow-md">
            <FoodArt name={r.matching_dishes[0].name} />
            <div className="min-w-0">
              <p className="font-semibold">{r.name}</p>
              <p className="flex flex-wrap items-center gap-1 text-xs text-muted"><Star size={12} aria-label="Rating" />{r.rating} · {r.cuisine} · {r.distance_km} km · {'₹'.repeat(r.price_band)}</p>
              <p className="mt-1 text-sm">{r.matching_dishes.map((d: any) => `${d.name} ₹${d.price}`).join(' · ')}</p>
            </div>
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
  const load = useCallback(() => {
    setError('');
    api(`/restaurants/${id}/menu`).then(setMenu).catch((e) => setError(e.message));
  }, [id]);
  useEffect(load, [load]);
  if (!menu) return error ? <Failure text={error} retry={load} /> : <Skeleton rows={6} grid className="h-36" />;
  const r = menu.restaurant;
  return (
    <div className="space-y-3">
      <h1 className="title">{r.name}</h1>
      <p className="text-sm text-muted">★ {r.rating} · {r.cuisine} · {r.city} · {r.distance_km} km · hours {r.open_hours}</p>
      {!r.is_open && <p className="card text-sm text-error">This restaurant is closed and cannot take orders.</p>}
      {menu.hidden_count > 0 && <p className="text-xs text-muted">{menu.hidden_count} dishes hidden by your diet or allergies.</p>}
      {!menu.dishes.length && <p className="card text-sm">No dish here matches your diet and allergies.</p>}
      <div className="grid gap-3 md:grid-cols-2">{menu.dishes.map((d: any) => <FoodCard key={d.dish_id} dish={d} disabled={!r.is_open} />)}</div>
    </div>
  );
}
