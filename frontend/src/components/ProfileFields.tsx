const CITIES = ['Bengaluru', 'Mumbai', 'Delhi', 'Hyderabad', 'Chennai', 'Pune'];
const ALLERGENS = ['peanut', 'tree_nut', 'dairy', 'gluten', 'soy', 'egg', 'shellfish'];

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

export default function ProfileFields({ value }: { value?: any }) {
  return (
    <>
      <label className="block"><span className="label">Full name</span><input className="input" name="full_name" defaultValue={value?.full_name} /></label>
      <label className="block"><span className="label">Phone (optional)</span><input className="input" name="phone" defaultValue={value?.phone ?? ''} /></label>
      <div className="grid grid-cols-2 gap-3">
        <label><span className="label">City</span>
          <select className="input" name="city" defaultValue={value?.city ?? 'Bengaluru'}>{CITIES.map((c) => <option key={c}>{c}</option>)}</select></label>
        <label><span className="label">Diet</span>
          <select className="input" name="diet" defaultValue={value?.diet ?? 'veg'}>
            <option value="veg">Vegetarian</option><option value="jain">Jain</option>
            <option value="eggetarian">Eggetarian</option><option value="nonveg">Non-vegetarian</option>
          </select></label>
        <label><span className="label">Budget per order (₹)</span>
          <input className="input" name="default_budget" type="number" min={1} defaultValue={value?.default_budget ?? 500} /></label>
        <label><span className="label">Language</span>
          <select className="input" name="language" defaultValue={value?.language ?? 'en'}>
            <option value="en">English</option><option value="hi">हिन्दी</option><option value="hinglish">Hinglish</option>
          </select></label>
      </div>
      <label className="block"><span className="label">Delivery address</span>
        <input className="input" name="address" defaultValue={value?.address} placeholder="Blank uses a demo address at the city centre" /></label>
      <fieldset>
        <legend className="label">Allergies</legend>
        <div className="flex flex-wrap gap-3 text-sm">
          {ALLERGENS.map((a) => (
            <label key={a} className="flex items-center gap-1">
              <input type="checkbox" name="allergens" value={a} defaultChecked={value?.allergens?.includes(a)} /> {a.replace('_', ' ')}
            </label>
          ))}
        </div>
      </fieldset>
    </>
  );
}
