export function PlaceholderPage({ title, description }: { title: string; description?: string }) {
  return (
    <div className="container page-enter">
      <div className="card state-card stack">
        <h1 style={{ margin: 0 }}>{title}</h1>
        <p className="muted" style={{ margin: 0 }}>{description ?? 'Cet écran sera disponible prochainement.'}</p>
      </div>
    </div>
  );
}
