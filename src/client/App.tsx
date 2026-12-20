import { Link, Route, Routes } from 'react-router-dom';
import { ActivatePage, ForgotPasswordPage, LoginPage, ResetPasswordPage } from './pages/Login';
import { PlatformHomePage, PlatformLayout, PlatformTenantPage } from './pages/Platform';
import {
  AccountsPage,
  ProfilesPage,
  StoresPage,
  TenantHomePage,
  TenantLayout,
  TenantStoreWorkspacePage,
} from './pages/Tenant';
import { CustomersPage, ProductsPage, SuppliersPage } from './pages/Catalog';

function NotFoundPage() {
  return (
    <main>
      <h1>Halaman tidak ditemukan</h1>
      <p><Link to="/">Kembali ke halaman masuk</Link></p>
    </main>
  );
}

export default function App() {
  return (
    <Routes>
      <Route path="/" element={<LoginPage />} />
      <Route path="/aktivasi" element={<ActivatePage />} />
      <Route path="/reset-password" element={<ResetPasswordPage />} />
      <Route path="/forgot-password" element={<ForgotPasswordPage />} />
      <Route path="/platform" element={<PlatformLayout />}>
        <Route index element={<PlatformHomePage />} />
        <Route path="tenants/:id" element={<PlatformTenantPage />} />
        <Route path="tenants/:tenantId/workspace" element={<TenantLayout mode="platform" />}>
          <Route index element={<TenantHomePage />} />
          <Route path="stores" element={<StoresPage />} />
          <Route path="stores/:storeId" element={<TenantStoreWorkspacePage />} />
          <Route path="profiles" element={<ProfilesPage />} />
          <Route path="accounts" element={<AccountsPage />} />
          <Route path="products" element={<ProductsPage />} />
          <Route path="customers" element={<CustomersPage />} />
          <Route path="suppliers" element={<SuppliersPage />} />
        </Route>
      </Route>
      <Route path="/app" element={<TenantLayout />}>
        <Route index element={<TenantHomePage />} />
        <Route path="stores" element={<StoresPage />} />
        <Route path="stores/:storeId" element={<TenantStoreWorkspacePage />} />
        <Route path="profiles" element={<ProfilesPage />} />
        <Route path="accounts" element={<AccountsPage />} />
        <Route path="products" element={<ProductsPage />} />
        <Route path="customers" element={<CustomersPage />} />
        <Route path="suppliers" element={<SuppliersPage />} />
      </Route>
      <Route path="*" element={<NotFoundPage />} />
    </Routes>
  );
}
