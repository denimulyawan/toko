import { useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import type { Session } from '../types';
import { api, errorText, isUnauthorized } from '../lib/api';
import { ErrorBox, Field, Loading, PageTitle } from '../components';

function destination(session: Session): string {
  return session.area === 'platform' ? '/platform' : '/app';
}

export function LoginPage() {
  const navigate = useNavigate();
  const [config, setConfig] = useState<{ needsBootstrap: boolean; googleEnabled: boolean } | null>(null);
  const [step, setStep] = useState<'loading' | 'login' | 'bootstrap'>('loading');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [name, setName] = useState('');
  const [token, setToken] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');

  useEffect(() => {
    let active = true;
    Promise.all([
      api<{ needsBootstrap: boolean; googleEnabled: boolean }>('/api/auth/config'),
      api<Session>('/api/auth/me').catch((err: unknown) => {
        if (isUnauthorized(err)) return null;
        throw err;
      }),
    ])
      .then(([appConfig, session]) => {
        if (!active) return;
        if (session) {
          navigate(destination(session), { replace: true });
          return;
        }
        setConfig(appConfig);
        setStep(appConfig.needsBootstrap ? 'bootstrap' : 'login');
      })
      .catch((err: unknown) => {
        if (active) setError(errorText(err));
      });
    return () => {
      active = false;
    };
  }, [navigate]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setBusy(true);
    try {
      if (step === 'bootstrap') {
        await api('/api/auth/bootstrap', {
          method: 'POST',
          body: { token, name, email, password },
        });
      }
      const session = await api<Session>('/api/auth/login', { method: 'POST', body: { email, password } });
      navigate(destination(session));
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  if (step === 'loading') {
    return (
      <main>
        <PageTitle>toko</PageTitle>
        {error ? <ErrorBox>{error}</ErrorBox> : <Loading />}
      </main>
    );
  }

  return (
    <main>
      <PageTitle>{step === 'bootstrap' ? 'Siapkan Pemilik Aplikasi' : 'Masuk ke toko'}</PageTitle>
      {step === 'bootstrap' && (
        <p>Belum ada akun pembuat. Isi formulir ini sekali untuk membuat akun pembuat permanen aplikasi.</p>
      )}
      <ErrorBox>{error}</ErrorBox>
      <form onSubmit={submit}>
        {step === 'bootstrap' && (
          <>
            <Field label="Token penyiapan server">
              <input type="password" value={token} onChange={(e) => setToken(e.target.value)} required autoComplete="off" />
            </Field>
            <br />
            <Field label="Nama pembuat">
              <input value={name} onChange={(e) => setName(e.target.value)} required minLength={2} />
            </Field>
            <br />
          </>
        )}
        <Field label="Email">
          <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoComplete="username" />
        </Field>
        <br />
        <Field label="Kata sandi">
          <input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
            minLength={step === 'bootstrap' ? 8 : 1}
            autoComplete={step === 'bootstrap' ? 'new-password' : 'current-password'}
          />
        </Field>
        <br />
        <button type="submit" disabled={busy}>
          {busy ? 'Memproses...' : step === 'bootstrap' ? 'Buat Akun Pembuat dan Masuk' : 'Masuk'}
        </button>
      </form>
      {config?.googleEnabled && (
        <p>
          <a href="/api/auth/google/start">Masuk dengan Google</a>
        </p>
      )}
      {step === 'login' && (
        <p>
          <Link to="/forgot-password">Lupa kata sandi?</Link>
        </p>
      )}
      {step === 'bootstrap' && (
        <p className="muted">Token penyiapan berasal dari secret server BOOTSTRAP_TOKEN yang diatur saat deploy.</p>
      )}
    </main>
  );
}

function PasswordFromEmailPage({ purpose }: { purpose: 'activation' | 'password_reset' }) {
  const [params] = useSearchParams();
  const token = params.get('token') ?? '';
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState(false);
  const [busy, setBusy] = useState(false);
  const isActivation = purpose === 'activation';

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    if (password !== confirm) {
      setError('Konfirmasi kata sandi tidak sama.');
      return;
    }
    setBusy(true);
    try {
      await api(isActivation ? '/api/auth/activate' : '/api/auth/reset-password', {
        method: 'POST',
        body: { token, password },
      });
      setSuccess(true);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  if (!token) {
    return (
      <main>
        <PageTitle>{isActivation ? 'Aktivasi Akun' : 'Reset Kata Sandi'}</PageTitle>
        <ErrorBox>Tautan tidak lengkap. Buka kembali tautan dari email Anda.</ErrorBox>
        <p><Link to="/">Ke halaman masuk</Link></p>
      </main>
    );
  }

  return (
    <main>
      <PageTitle>{isActivation ? 'Aktivasi Akun' : 'Buat Kata Sandi Baru'}</PageTitle>
      {success ? (
        <>
          <div className="success">
            {isActivation ? 'Akun berhasil diaktifkan. Silakan masuk.' : 'Kata sandi berhasil diubah. Silakan masuk dengan kata sandi baru.'}
          </div>
          <p><Link to="/">Ke halaman masuk</Link></p>
        </>
      ) : (
        <>
          <ErrorBox>{error}</ErrorBox>
          <form onSubmit={submit}>
            <Field label="Kata sandi baru (minimal 8 karakter)">
              <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} required minLength={8} autoComplete="new-password" />
            </Field>
            <br />
            <Field label="Ulangi kata sandi baru">
              <input type="password" value={confirm} onChange={(e) => setConfirm(e.target.value)} required minLength={8} autoComplete="new-password" />
            </Field>
            <br />
            <button type="submit" disabled={busy}>{busy ? 'Memproses...' : isActivation ? 'Aktifkan Akun' : 'Simpan Kata Sandi'}</button>
          </form>
        </>
      )}
    </main>
  );
}

export function ActivatePage() {
  return <PasswordFromEmailPage purpose="activation" />;
}

export function ResetPasswordPage() {
  return <PasswordFromEmailPage purpose="password_reset" />;
}

export function ForgotPasswordPage() {
  const [email, setEmail] = useState('');
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const data = await api<{ message: string }>('/api/auth/forgot-password', { method: 'POST', body: { email } });
      setMessage(data.message);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <main>
      <PageTitle>Lupa Kata Sandi</PageTitle>
      <ErrorBox>{error}</ErrorBox>
      {message ? (
        <div className="success">{message}</div>
      ) : (
        <form onSubmit={submit}>
          <Field label="Email akun">
            <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoComplete="username" />
          </Field>
          <br />
          <button type="submit" disabled={busy}>{busy ? 'Memproses...' : 'Kirim Tautan Reset'}</button>
        </form>
      )}
      <p><Link to="/">Kembali ke halaman masuk</Link></p>
    </main>
  );
}
