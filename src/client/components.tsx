import type { InputHTMLAttributes, ReactNode } from 'react';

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

type MoneyInputProps = Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange' | 'type'> & {
  value: string;
  onChange: (value: string) => void;
};

/** Input Rupiah: hanya angka, titik ribuan, dan spasi yang dapat diketik. */
export function MoneyInput({ value, onChange, ...rest }: MoneyInputProps) {
  return (
    <input
      {...rest}
      type="text"
      inputMode="numeric"
      value={value}
      onChange={(event) => onChange(event.target.value.replace(/[^0-9.\s]/g, ''))}
    />
  );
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
