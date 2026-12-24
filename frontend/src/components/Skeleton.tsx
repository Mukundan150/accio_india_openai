export default function Skeleton({ rows = 3, className = 'h-28', grid = false }: { rows?: number; className?: string; grid?: boolean }) {
  return (
    <div role="status" aria-label="Loading" className={grid ? 'grid gap-3 sm:grid-cols-2' : 'space-y-3'}>
      {Array.from({ length: rows }, (_, i) => <div key={i} className={`skeleton ${className}`} />)}
    </div>
  );
}
