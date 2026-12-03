// Se muestra al instante al cambiar de sección, mientras el servidor termina de preparar la página
export default function Loading() {
  return (
    <div className="p-6" role="status" aria-label="Cargando">
      <div className="mb-6 h-8 w-56 animate-pulse rounded-lg bg-slate-200" />
      <div className="mb-8 h-4 w-80 animate-pulse rounded bg-slate-200" />
      <div className="grid gap-4 md:grid-cols-3">
        {[0, 1, 2].map((i) => <div key={i} className="h-40 animate-pulse rounded-2xl bg-slate-200/70" />)}
      </div>
    </div>
  );
}
