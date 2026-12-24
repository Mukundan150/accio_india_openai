import { PHOTOS } from '../components/FoodArt';

/** Attribution required by the photos' licences. */
export default function Credits() {
  const files = [...new Map(Object.values(PHOTOS).map((p) => [p.src, p])).values()];
  return (
    <div className="mx-auto max-w-3xl space-y-3 text-sm">
      <h1 className="title">Photo credits</h1>
      <p className="text-muted">Photos are representative of a dish, not of any restaurant's food. They come from Wikimedia Commons, resized and cropped to fit.</p>
      <ul className="card divide-y divide-orange-50">
        {files.map((p) => (
          <li key={p.src} className="py-2 break-words">
            <a className="font-semibold text-brand-dark underline" href={p.page} target="_blank" rel="noreferrer">{p.title}</a> by {p.author},{' '}
            {p.licenceUrl ? <a className="underline" href={p.licenceUrl} target="_blank" rel="noreferrer">{p.licence}</a> : p.licence}
          </li>
        ))}
      </ul>
    </div>
  );
}
