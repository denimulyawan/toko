import type { ReactNode } from 'react';

export function ErrorBox({ children }: { children?: ReactNode }) {
  if (!children) return null;
  return <div className="error" role="alert">{children}</div>;
}

export function InfoBox({ children }: { children?: ReactNode }) {
  if (!children) return null;
  return <div className="info">{children}</div>;
}

export function Loading() {
  return <p className="muted">Memuat...</p>;
}

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label>
      {label}
      <br />
      {children}
    </label>
  );
}

export function PageTitle({ children }: { children: ReactNode }) {
  return <h1>{children}</h1>;
}

export function Muted({ children }: { children: ReactNode }) {
  return <span className="muted">{children}</span>;
}

export function statusLabel(status: string): string {
  switch (status) {
    case 'active':
      return 'Aktif';
    case 'suspended':
      return 'Ditangguhkan';
    case 'provisioning':
      return 'Sedang disiapkan';
    default:
      return status;
  }
}

export function roleLabel(role: string): string {
  switch (role) {
    case 'owner':
      return 'Pemilik Toko';
    case 'admin':
      return 'Admin';
    case 'cashier':
      return 'Kasir';
    case 'platform_owner':
      return 'Pemilik Aplikasi';
    default:
      return role;
  }
}
