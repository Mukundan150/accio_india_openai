import { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { Clock, MapPin, Search, Star, X } from 'lucide-react';
import { api } from '../api';
import FoodArt from '../components/FoodArt';
import FoodCard from '../components/FoodCard';
import Skeleton from '../components/Skeleton';

const CUISINES = ['South Indian', 'North Indian', 'Chinese', 'Street Food', 'Healthy', 'Seafood', 'Biryani', 'Desserts'];
const NO_FILTERS = { query: '', cuisine: '', max_price: '', max_eta_minutes: '', sort: 'rating' };

const Failure = ({ text, retry }: { text: string; retry: () => void }) => (
  <div role="alert" className="card flex items-center justify-between gap-2 text-sm text-error"><span>{text}</span><button className="btn-ghost" onClick={retry}>Retry</button></div>
);

export function Explore() {
  const [filters, setFilters] = useState(NO_FILTERS);
  const [result, setResult] = useState<any>(null);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let current = true; // an older, slower response must not replace a newer one
    const params = new URLSearchParams(Object.entries({ ...filters, limit: '20' }).filter(([, v]) => v));
    setLoading(true);
    const timer = setTimeout(() => api(`/restaurants?${params}`)
      .then((r) => { if (current) { setResult(r); setError(''); } })
      .catch((e) => current && setError(e.message))
      .finally(() => current && setLoading(false)), 250);
    return () => { current = false; clearTimeout(timer); };
  }, [filters, attempt]);
  const set = (key: keyof typeof filters) => (e: { target: { value: string } }) => setFilters({ ...filters, [key]: e.target.value });
  const active = ([
    ['query', filters.query && `"${filters.query}"`], ['cuisine', filters.cuisine],
    ['max_price', filters.max_price && `Up to ₹${filters.max_price}`], ['max_eta_minutes', filters.max_eta_minutes && `Within ${filters.max_eta_minutes} min`],
    ['sort', filters.sort !== 'rating' && (filters.sort === 'price' ? 'Lowest price first' : 'Fastest first')],
  ] as [keyof typeof filters, string | false][]).filter(([, label]) => label);
  const filtered = active.length > 0;
  const [loading, setLoading] = useState(true);
  const chip = (active: boolean) => `min-h-9 shrink-0 cursor-pointer rounded-full border px-3 text-sm transition ${active ? 'border-brand-dark bg-brand-dark font-semibold text-white' : 'border-orange-200 bg-white hover:bg-orange-50'}`;

  return (
    <div className="mx-auto max-w-5xl space-y-4">
      <div>
        <h1 className="title">Explore {result?.city}</h1>
        <p className="text-sm text-muted">Only open restaurants and dishes that match your diet and allergies are shown.</p>
      </div>
      <div className="relative">
        <Search size={18} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" aria-hidden />
        <input className="input !pl-10" type="search" placeholder="Search a dish or restaurant" aria-label="Search" value={filters.query} onChange={set('query')} />
      </div>
      <div role="group" aria-label="Cuisine" className="flex gap-2 overflow-x-auto pb-1 sm:flex-wrap">
        {['', ...CUISINES].map((c) => (
          <button key={c} className={chip(filters.cuisine === c)} aria-pressed={filters.cuisine === c} onClick={() => setFilters({ ...filters, cuisine: c })}>{c || 'All'}</button>
        ))}
      </div>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        <label><span className="label">Max price (₹)</span><input className="input" type="number" min={1} value={filters.max_price} onChange={set('max_price')} placeholder="Any" /></label>
        <label><span className="label">Max minutes</span><input className="input" type="number" min={1} value={filters.max_eta_minutes} onChange={set('max_eta_minutes')} placeholder="Any" /></label>
        <label className="col-span-2 sm:col-span-1"><span className="label">Sort by</span>
          <select className="input" value={filters.sort} onChange={set('sort')}><option value="rating">Top rated</option><option value="price">Lowest price</option><option value="eta">Fastest</option></select></label>
      </div>
      <div className="flex min-h-9 flex-wrap items-center gap-2 text-sm text-muted">
        <p role="status" className="mr-auto">{loading ? 'Updating…' : result ? `${result.total_matches} restaurant${result.total_matches === 1 ? '' : 's'} match` : ''}</p>
        {active.map(([key, label]) => (
          <button key={key} className="chip flex min-h-8 cursor-pointer items-center gap-1" aria-label={`Remove filter ${label}`} onClick={() => setFilters({ ...filters, [key]: NO_FILTERS[key] })}>
            {label}<X size={12} aria-hidden />
          </button>
        ))}
        {filtered && <button className="btn-ghost" onClick={() => setFilters(NO_FILTERS)}>Clear filters</button>}
      </div>
      {error && <Failure text={error} retry={() => setAttempt(attempt + 1)} />}
      {!result && !error && <Skeleton rows={6} grid className="h-52" />}
      {result && !loading && !result.restaurants.length && (
        <div className="card space-y-2 text-center text-sm">
          <p>Nothing matches those filters. Try a higher price or a longer delivery time.</p>
          {filtered && <button className="btn-ghost" onClick={() => setFilters(NO_FILTERS)}>Clear filters</button>}
        </div>
      )}
      <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,15rem),1fr))] gap-3">
        {result?.restaurants.map((r: any) => (
          <Link key={r.restaurant_id} to={`/restaurants/${r.restaurant_id}`} className="card flex flex-col overflow-hidden !p-0 transition hover:-translate-y-0.5 hover:border-brand hover:shadow-md">
            <FoodArt name={r.matching_dishes[0].name} className="aspect-[2/1] w-full" />
            <div className="space-y-1 p-3">
              <div className="flex items-start justify-between gap-2">
                <p className="font-semibold">{r.name}</p>
                <p className="flex shrink-0 items-center gap-1 rounded-lg bg-orange-50 px-1.5 text-sm font-semibold"><Star size={13} className="fill-amber-400 text-amber-500" aria-hidden />{r.rating}<span className="sr-only"> rating</span></p>
              </div>
              <p className="flex items-center gap-1 text-xs text-muted">{r.cuisine} · <MapPin size={12} aria-hidden />{r.distance_km} km · {'₹'.repeat(r.price_band)}</p>
              <p className="text-sm text-muted">{r.matching_dishes.slice(0, 3).map((d: any) => `${d.name} ₹${d.price}`).join(' · ')}</p>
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
  const [query, setQuery] = useState('');
  const load = useCallback(() => {
    setError(''); setQuery('');
    api(`/restaurants/${id}/menu`).then(setMenu).catch((e) => setError(e.message));
  }, [id]);
  useEffect(load, [load]);
  if (!menu) return error ? <Failure text={error} retry={load} /> : <Skeleton rows={6} grid className="h-64" />;
  const r = menu.restaurant;
  const dishes = menu.dishes.filter((d: any) => d.name.toLowerCase().includes(query.trim().toLowerCase()));
  return (
    <div className="mx-auto max-w-5xl space-y-4">
      <Link to="/explore" className="inline-flex min-h-9 items-center text-sm font-semibold text-brand-dark underline">Back to restaurants</Link>
      <div className="card">
        <div className="flex flex-wrap items-center gap-2"><h1 className="title">{r.name}</h1><span className={`chip ${r.is_open ? '' : '!text-error'}`}>{r.is_open ? 'Open' : 'Closed'}</span></div>
        <p className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-muted">
          <span className="flex items-center gap-1"><Star size={14} className="fill-amber-400 text-amber-500" aria-hidden />{r.rating}</span>
          <span>{r.cuisine}</span><span className="flex items-center gap-1"><MapPin size={14} aria-hidden />{r.city} · {r.distance_km} km</span>
          <span className="flex items-center gap-1"><Clock size={14} aria-hidden />Hours {r.open_hours}</span>
        </p>
        {menu.hidden_count > 0 && <p className="mt-2 text-xs text-muted">{menu.hidden_count} dishes hidden by your diet or allergies.</p>}
      </div>
      {!r.is_open && <p className="card text-sm text-error">This restaurant is closed and cannot take orders.</p>}
      {menu.dishes.length > 6 && <input className="input" type="search" placeholder="Search this menu" aria-label="Search this menu" value={query} onChange={(e) => setQuery(e.target.value)} />}
      {!menu.dishes.length && <p className="card text-center text-sm">No dish here matches your diet and allergies.</p>}
      {menu.dishes.length > 0 && !dishes.length && <p className="card text-center text-sm">No dish on this menu matches "{query}".</p>}
      <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,15rem),1fr))] gap-3">{dishes.map((d: any) => <FoodCard key={d.dish_id} dish={d} disabled={!r.is_open} />)}</div>
    </div>
  );
}
