import type { ReactNode } from 'react';

const CITIES = ['Bengaluru', 'Mumbai', 'Delhi', 'Hyderabad', 'Chennai', 'Pune'];
const ALLERGENS = ['peanut', 'tree_nut', 'dairy', 'gluten', 'soy', 'egg', 'shellfish'];
const DIETS = [['veg', 'Vegetarian', 'No meat or egg'], ['jain', 'Jain', 'Jain-friendly only'], ['eggetarian', 'Eggetarian', 'Veg and egg'], ['nonveg', 'Non-vegetarian', 'Everything']];

export function readProfile(form: FormData) {
  const budget = Number(form.get('default_budget'));
  return {
    full_name: String(form.get('full_name') ?? ''),
    phone: String(form.get('phone') ?? '') || null,
    city: form.get('city'),
    address: String(form.get('address') ?? ''),
    diet: form.get('diet'),
    allergens: form.getAll('allergens'),
    default_budget: budget > 0 ? Math.round(budget) : null,
    language: form.get('language'),
  };
}

const Group = ({ title, children }: { title: string; children: ReactNode }) => (
  <fieldset className="space-y-3 border-t border-orange-100 pt-3">
    <legend className="pr-2 text-sm font-bold">{title}</legend>
    {children}
  </fieldset>
);
const choice = 'flex min-h-11 cursor-pointer items-center gap-2 rounded-xl border border-orange-200 bg-white px-3 py-2 text-sm transition hover:bg-orange-50 has-checked:border-brand-dark has-checked:bg-orange-50';

export default function ProfileFields({ value }: { value?: any }) {
  return (
    <>
      <Group title="Personal information">
        <label className="block"><span className="label">Full name</span><input className="input" name="full_name" autoComplete="name" required maxLength={80} defaultValue={value?.full_name} /></label>
        <label className="block"><span className="label">Phone (optional)</span><input className="input" name="phone" type="tel" autoComplete="tel" maxLength={20} defaultValue={value?.phone ?? ''} /></label>
      </Group>
      <Group title="Delivery">
        <label className="block"><span className="label">City</span>
          <select className="input" name="city" defaultValue={value?.city ?? 'Bengaluru'}>{CITIES.map((c) => <option key={c}>{c}</option>)}</select></label>
        <label className="block"><span className="label">Delivery address</span>
          <input className="input" name="address" autoComplete="street-address" maxLength={200} defaultValue={value?.address} placeholder="Blank uses a demo address at the city centre" /></label>
      </Group>
      <Group title="Dietary preference">
        <div className="grid grid-cols-2 gap-2">
          {DIETS.map(([id, label, hint]) => (
            <label key={id} className={choice}>
              <input type="radio" name="diet" value={id} defaultChecked={(value?.diet ?? 'veg') === id} className="accent-brand-dark" />
              <span><span className="block font-semibold">{label}</span><span className="block text-xs text-muted">{hint}</span></span>
            </label>
          ))}
        </div>
      </Group>
      <Group title="Allergies">
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          {ALLERGENS.map((a) => (
            <label key={a} className={`${choice} capitalize`}>
              <input type="checkbox" name="allergens" value={a} defaultChecked={value?.allergens?.includes(a)} className="accent-brand-dark" /> {a.replace('_', ' ')}
            </label>
          ))}
        </div>
      </Group>
      <Group title="Budget and language">
        <div className="grid grid-cols-2 gap-3">
          <label><span className="label">Budget per order (₹)</span>
            <input className="input" name="default_budget" type="number" min={1} max={100000} defaultValue={value ? value.default_budget ?? '' : 500} /></label>
          <label><span className="label">Language</span>
            <select className="input" name="language" defaultValue={value?.language ?? 'en'}>
              <option value="en">English</option><option value="hi">हिन्दी</option><option value="hinglish">Hinglish</option>
            </select></label>
        </div>
      </Group>
    </>
  );
}
