import { useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { PageTitle } from '../components';

export default function HomePage() {
  const [slug, setSlug] = useState('');
  const navigate = useNavigate();
  function go(event: FormEvent) {
    event.preventDefault();
    const code = slug.trim().toLowerCase();
    if (code) navigate(`/t/${encodeURIComponent(code)}/login`);
  }
  return (
    <main>
      <PageTitle>toko</PageTitle>
      <p>Aplikasi pengelolaan toko bangunan. Tampilan sementara ini masih sangat sederhana.</p>
      <hr />
      <h2>Masuk sebagai pengguna toko</h2>
      <form onSubmit={go}>
        <label>
          Kode toko
          <br />
          <input value={slug} onChange={(e) => setSlug(e.target.value)} placeholder="contoh: tb-maju-jaya" />
        </label>{' '}
        <button type="submit">Buka halaman masuk toko</button>
      </form>
      <hr />
      <p>
        <Link to="/platform/login">Masuk sebagai pemilik aplikasi</Link>
      </p>
    </main>
  );
}
