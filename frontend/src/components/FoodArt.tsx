import { useState } from 'react';
import manifest from '../photos.json';

/**
 * A representative photo for the dish where an openly licensed one is bundled, else a drawing of its category.
 * The dataset has no photos, so these never claim to show a restaurant's own food.
 */
export const PHOTOS = manifest as Record<string, { src: string; title: string; author: string; licence: string; licenceUrl: string; page: string }>;
const baseName = (name: string) => name.replace(/\s*\((Regular|Large|Special|Combo)\)$/, '');
const KINDS: [RegExp, Kind][] = [
  [/biryani|rice|khichdi/i, 'rice'], [/dosa|paratha|bhature|roll/i, 'flat'], [/idli|vada|upma/i, 'steamed'],
  [/noodle|manchurian|kung pao|chilli/i, 'noodles'], [/salad|sprout|quinoa|bowl|thali/i, 'salad'],
  [/brownie|jamun|rasmalai|custard|chikki/i, 'sweet'], [/pav|puri|chaat|dabeli/i, 'snack'],
  [/fish|prawn|crab/i, 'sea'],
];
type Kind = 'rice' | 'flat' | 'steamed' | 'noodles' | 'salad' | 'sweet' | 'snack' | 'sea' | 'curry';
export const foodKind = (name: string): Kind => KINDS.find(([pattern]) => pattern.test(name))?.[1] ?? 'curry';

const ART: Record<Kind, React.ReactNode> = {
  rice: <><path d="M14 36c3-14 33-14 36 0z" fill="#fbbf24" /><g fill="#fff7ed"><circle cx="24" cy="31" r="2" /><circle cx="33" cy="28" r="2" /><circle cx="41" cy="32" r="2" /></g><circle cx="30" cy="34" r="2.5" fill="#16a34a" /></>,
  flat: <><path d="M10 40 44 16c6 3 10 9 9 16L16 44z" fill="#f59e0b" /><path d="M16 39 42 21" stroke="#b45309" strokeWidth="2" fill="none" /><circle cx="49" cy="42" r="6" fill="#84cc16" /></>,
  steamed: <><g fill="#fffbeb" stroke="#d6b88a" strokeWidth="1.5"><ellipse cx="23" cy="34" rx="10" ry="7" /><ellipse cx="42" cy="34" rx="10" ry="7" /><ellipse cx="32" cy="27" rx="10" ry="7" /></g></>,
  noodles: <><g stroke="#fbbf24" strokeWidth="3" fill="none"><path d="M16 36c4-12 8 4 12-8s8 6 12-4 8 8 8 10" /><path d="M20 38c3-8 8 2 12-6s8 4 14 4" /></g><circle cx="26" cy="28" r="3" fill="#dc2626" /><circle cx="42" cy="32" r="3" fill="#16a34a" /></>,
  salad: <><g fill="#65a30d"><circle cx="24" cy="31" r="8" /><circle cx="39" cy="30" r="9" /></g><circle cx="31" cy="34" r="5" fill="#ef4444" /><circle cx="42" cy="35" r="4" fill="#fbbf24" /></>,
  sweet: <><g fill="#92400e"><circle cx="24" cy="33" r="8" /><circle cx="40" cy="33" r="8" /></g><circle cx="32" cy="27" r="8" fill="#b45309" /><circle cx="32" cy="23" r="2" fill="#86efac" /></>,
  snack: <><path d="M14 36c0-18 26-18 26 0z" fill="#f59e0b" /><path d="M28 36c0-16 24-16 24 0z" fill="#fbbf24" /><g fill="#dc2626"><circle cx="26" cy="29" r="2" /><circle cx="40" cy="30" r="2" /></g></>,
  sea: <><path d="M14 33c8-14 24-14 30 0-6 12-22 12-30 0z" fill="#fb923c" /><path d="m44 33 10-9v18z" fill="#f97316" /><circle cx="22" cy="31" r="2" fill="#202020" /></>,
  curry: <><ellipse cx="32" cy="35" rx="19" ry="7" fill="#ea580c" /><g fill="#fff7ed"><rect x="22" y="30" width="7" height="7" rx="2" /><rect x="35" y="32" width="7" height="7" rx="2" /></g><circle cx="33" cy="31" r="2.5" fill="#16a34a" /></>,
};

export default function FoodArt({ name, className = 'size-16 rounded-xl' }: { name: string; className?: string }) {
  const [broken, setBroken] = useState('');
  const photo = PHOTOS[baseName(name)];
  if (photo && broken !== photo.src) {
    return <img src={photo.src} alt="" title="Representative photo" loading="lazy" decoding="async" width={330} height={220}
      onError={() => setBroken(photo.src)} className={`shrink-0 bg-orange-50 object-cover ${className}`} />;
  }
  return (
    <svg viewBox="0 0 64 64" preserveAspectRatio="xMidYMid meet" className={`shrink-0 bg-orange-50 ${className}`} aria-hidden="true">
      {ART[foodKind(name)]}
      <path d="M8 38h48c-2 10-12 16-24 16S10 48 8 38z" fill="#c2410c" />
    </svg>
  );
}
