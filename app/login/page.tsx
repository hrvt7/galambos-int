export default async function Login({ searchParams }: { searchParams: Promise<{ hiba?: string; next?: string }> }) {
  const { hiba, next } = await searchParams;
  return (
    <main className="login panel">
      <p className="label">{next === '/gongyoleg' ? 'GöngyölegKontroll · demó' : 'Galambos Intelligence · demó'}</p>
      <h1 style={{ fontSize: 20, margin: '0 0 6px' }}>Belépés</h1>
      <p className="muted" style={{ marginTop: 0 }}>A demó kitalált adatokkal működik.</p>
      <form method="post" action="/api/login">
        <input type="hidden" name="next" value={next ?? '/gi'} />
        <input type="password" name="password" placeholder="Jelszó" autoFocus required />
        {hiba && <p style={{ color: 'var(--signal)', marginTop: 0 }}>Hibás jelszó.</p>}
        <button className="btn" type="submit">Belépés</button>
      </form>
    </main>
  );
}
