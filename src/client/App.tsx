import type { ReactNode } from 'react';
import { Link, Navigate, Route, Routes } from 'react-router-dom';
import HomePage from './pages/Home';
import {
  PlatformDashboardPage,
  PlatformLayout,
  PlatformLoginPage,
  PlatformTenantDetailPage,
  PlatformTenantNewPage,
} from './pages/platform';
import {
  TenantDashboardPage,
  TenantLayout,
  TenantLoginPage,
  useTenantContext,
} from './pages/tenant';
import { PosPage, ReceiptPage } from './pages/pos';
import { BranchesUsersPage, CustomersPage, ProductsPage, StockPage } from './pages/master';
import { ReceivablesPage, ReportsPage } from './pages/finance';

function ManagerOnly({ children }: { children: ReactNode }) {
  const { slug, user } = useTenantContext();
  if (user.role === 'cashier') return <Navigate to={`/t/${slug}/pos`} replace />;
  return children;
}

function NotFoundPage() {
  return (
    <main>
      <h1>Halaman tidak ditemukan</h1>
      <p>
        <Link to="/">Kembali ke beranda</Link>
      </p>
    </main>
  );
}

export default function App() {
  return (
    <Routes>
      <Route path="/" element={<HomePage />} />
      <Route path="/platform/login" element={<PlatformLoginPage />} />
      <Route path="/platform" element={<PlatformLayout />}>
        <Route index element={<PlatformDashboardPage />} />
        <Route path="tenants/new" element={<PlatformTenantNewPage />} />
        <Route path="tenants/:id" element={<PlatformTenantDetailPage />} />
      </Route>
      <Route path="/t/:slug/login" element={<TenantLoginPage />} />
      <Route path="/t/:slug" element={<TenantLayout />}>
        <Route index element={<TenantDashboardPage />} />
        <Route path="pos" element={<PosPage />} />
        <Route path="sales/:id" element={<ReceiptPage />} />
        <Route
          path="products"
          element={
            <ManagerOnly>
              <ProductsPage />
            </ManagerOnly>
          }
        />
        <Route
          path="customers"
          element={
            <ManagerOnly>
              <CustomersPage />
            </ManagerOnly>
          }
        />
        <Route
          path="branches-users"
          element={
            <ManagerOnly>
              <BranchesUsersPage />
            </ManagerOnly>
          }
        />
        <Route path="stock" element={<StockPage />} />
        <Route path="receivables" element={<ReceivablesPage />} />
        <Route
          path="reports"
          element={
            <ManagerOnly>
              <ReportsPage />
            </ManagerOnly>
          }
        />
      </Route>
      <Route path="*" element={<NotFoundPage />} />
    </Routes>
  );
}
