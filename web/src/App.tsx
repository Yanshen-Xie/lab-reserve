import { Spin } from 'antd';
import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import type { ReactNode } from 'react';
import { useAuth } from './auth';
import AppLayout from './components/AppLayout';
import Login from './pages/Login';
import Dashboard from './pages/Dashboard';
import Devices from './pages/Devices';
import DeviceDetail from './pages/DeviceDetail';
import MyReservations from './pages/MyReservations';
import MyWaitlist from './pages/MyWaitlist';
import MyCerts from './pages/MyCerts';
import MyCredit from './pages/MyCredit';
import Reviews from './pages/admin/Reviews';
import CertReviews from './pages/admin/CertReviews';
import DeviceManage from './pages/admin/DeviceManage';
import Violations from './pages/admin/Violations';
import Stats from './pages/admin/Stats';
import Users from './pages/system/Users';
import Suspensions from './pages/system/Suspensions';
import Params from './pages/system/Params';
import BaseData from './pages/system/BaseData';

function RequireAuth({ children }: { children: ReactNode }) {
  const { me, ready } = useAuth();
  const loc = useLocation();
  if (!ready) return <Spin fullscreen />;
  if (!me) return <Navigate to="/login" state={{ from: loc.pathname }} replace />;
  return <>{children}</>;
}

function AdminOnly({ children, sys }: { children: ReactNode; sys?: boolean }) {
  const { isAdmin, isSys } = useAuth();
  if (sys ? !isSys : !isAdmin) return <Navigate to="/" replace />;
  return <>{children}</>;
}

export default function App() {
  return (
    <Routes>
      <Route path="/login" element={<Login />} />
      <Route
        path="/"
        element={
          <RequireAuth>
            <AppLayout />
          </RequireAuth>
        }
      >
        <Route index element={<Dashboard />} />
        <Route path="devices" element={<Devices />} />
        <Route path="devices/:id" element={<DeviceDetail />} />
        <Route path="my/reservations" element={<MyReservations />} />
        <Route path="my/waitlist" element={<MyWaitlist />} />
        <Route path="my/certs" element={<MyCerts />} />
        <Route path="my/credit" element={<MyCredit />} />
        <Route path="manage/reviews" element={<AdminOnly><Reviews /></AdminOnly>} />
        <Route path="manage/certs" element={<AdminOnly><CertReviews /></AdminOnly>} />
        <Route path="manage/devices" element={<AdminOnly><DeviceManage /></AdminOnly>} />
        <Route path="manage/violations" element={<AdminOnly><Violations /></AdminOnly>} />
        <Route path="manage/stats" element={<AdminOnly><Stats /></AdminOnly>} />
        <Route path="system/users" element={<AdminOnly sys><Users /></AdminOnly>} />
        <Route path="system/suspensions" element={<AdminOnly sys><Suspensions /></AdminOnly>} />
        <Route path="system/params" element={<AdminOnly sys><Params /></AdminOnly>} />
        <Route path="system/base" element={<AdminOnly sys><BaseData /></AdminOnly>} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
}
