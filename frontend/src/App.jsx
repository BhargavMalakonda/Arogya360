import React from 'react';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { AuthProvider, useAuth } from './context/AuthContext';
import Layout from './components/Layout';
import DashboardLayout from './components/DashboardLayout';
import Auth from './pages/Auth';
import Onboarding from './pages/Onboarding';
import Home from './pages/Home';
import Triage from './pages/Triage';
import Result from './pages/Result';
import History from './pages/History';
import HistoryDetail from './pages/HistoryDetail';
import Profile from './pages/Profile';
import KidsZone from './pages/KidsZone';
import CureAI from './pages/CureAI';
import PublicSummary from './pages/PublicSummary';
import FindCare from './pages/FindCare';
import EntryPage from './pages/dashboard/EntryPage';
import SubmissionsPage from './pages/dashboard/SubmissionsPage';
import HeatmapPage from './pages/dashboard/HeatmapPage';
import FounderPage from './pages/founder/FounderPage';
import HospitalAdminPage from './pages/HospitalAdminPage';

// ── Spinner shared by guards ───────────────────────────────────────────────────
const Spinner = () => (
  <div style={{ display:'flex', alignItems:'center', justifyContent:'center', height:'100vh' }}>
    <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-indigo-500" />
  </div>
);

// ── Role-based default route ───────────────────────────────────────────────────
function roleDefault(role) {
  if (role === 'platform_admin')  return '/founder';
  if (role === 'hospital_admin')  return '/hospital-admin';
  if (role === 'contributor')     return '/dashboard/entry';
  if (role === 'health_official') return '/dashboard/heatmap';
  return '/home';
}

// ── FounderRoute — only platform_admin can enter ──────────────────────────────
const FounderRoute = ({ children }) => {
  const { user, role, loading } = useAuth();
  if (loading)                       return <Spinner />;
  if (!user)                         return <Navigate to="/auth" replace />;
  if (role !== 'platform_admin')     return <Navigate to={roleDefault(role)} replace />;
  return children;
};

// ── HospitalAdminRoute — only hospital_admin can enter ───────────────────────
const HospitalAdminRoute = ({ children }) => {
  const { user, role, loading } = useAuth();
  if (loading)                       return <Spinner />;
  if (!user)                         return <Navigate to="/auth" replace />;
  if (role !== 'hospital_admin')     return <Navigate to={roleDefault(role)} replace />;
  return children;
};

// ── RoleRoute — per-route guard inside /dashboard ────────────────────────────
const RoleRoute = ({ allowedRoles, children }) => {
  const { role } = useAuth();
  if (!allowedRoles.includes(role)) return <Navigate to={roleDefault(role)} replace />;
  return children;
};

// ── ProtectedRoute — requires authentication (patient pages) ─────────────────
const ProtectedRoute = ({ children, showBottomNav = true, showTopBar = true }) => {
  const { user, loading } = useAuth();
  if (loading) {
    return (
      <Layout showTopBar={showTopBar} showBottomNav={showBottomNav}>
        <div className="flex items-center justify-center h-16">
          <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-indigo-500" />
        </div>
      </Layout>
    );
  }
  if (!user) return <Navigate to="/auth" replace />;
  return (
    <Layout showTopBar={showTopBar} showBottomNav={showBottomNav}>
      {children}
    </Layout>
  );
};

// ── DashboardRoute — contributor / health_official dashboard ─────────────────
const DashboardRoute = ({ requiredRoles }) => {
  const { user, role, loading } = useAuth();
  if (loading) return <Spinner />;
  if (!user)   return <Navigate to="/auth" replace />;
  if (!requiredRoles.includes(role)) return <Navigate to={roleDefault(role)} replace />;
  return <DashboardLayout />;
};

// ── IndexRedirect — post-login routing (waits for role) ──────────────────────
const IndexRedirect = () => {
  const { user, role, loading } = useAuth();
  if (loading) return <Spinner />;
  if (!user)   return <Navigate to="/auth" replace />;
  // role may be null if the account has no Firestore doc yet
  if (role === null) return <Navigate to="/onboarding" replace />;
  return <Navigate to={roleDefault(role)} replace />;
};

const App = () => (
  <AuthProvider>
    <BrowserRouter>
      <Routes>

        {/* ── Public ───────────────────────────────────────────────────── */}
        <Route path="/auth"           element={<Auth />} />
        <Route path="/summary/:token" element={<PublicSummary />} />

        {/* ── Root → role-aware redirect ────────────────────────────────── */}
        <Route path="/" element={<IndexRedirect />} />

        {/* ── Founder dashboard ─────────────────────────────────────────── */}
        <Route path="/founder" element={
          <FounderRoute><FounderPage /></FounderRoute>
        } />

        {/* ── Hospital admin placeholder ─────────────────────────────────── */}
        <Route path="/hospital-admin" element={
          <HospitalAdminRoute><HospitalAdminPage /></HospitalAdminRoute>
        } />

        {/* ── Contributor / health_official dashboard ───────────────────── */}
        <Route
          path="/dashboard"
          element={<DashboardRoute requiredRoles={['contributor', 'health_official']} />}
        >
          <Route index element={<RoleIndexRedirect />} />
          <Route path="entry" element={
            <RoleRoute allowedRoles={['contributor']}><EntryPage /></RoleRoute>
          }/>
          <Route path="submissions" element={
            <RoleRoute allowedRoles={['contributor']}><SubmissionsPage /></RoleRoute>
          }/>
          <Route path="heatmap" element={
            <RoleRoute allowedRoles={['health_official']}><HeatmapPage /></RoleRoute>
          }/>
        </Route>

        {/* ── Legacy redirect ───────────────────────────────────────────── */}
        <Route path="/contributor-portal" element={<Navigate to="/dashboard/entry" replace />} />

        {/* ── Patient-facing protected routes ───────────────────────────── */}
        <Route path="/onboarding" element={
          <ProtectedRoute showBottomNav={false}><Onboarding /></ProtectedRoute>
        }/>
        <Route path="/home"       element={<ProtectedRoute><Home /></ProtectedRoute>}/>
        <Route path="/triage"     element={<ProtectedRoute><Triage /></ProtectedRoute>}/>
        <Route path="/result/:assessmentId" element={<ProtectedRoute><Result /></ProtectedRoute>}/>
        <Route path="/history"    element={<ProtectedRoute><History /></ProtectedRoute>}/>
        <Route path="/history/:assessmentId" element={<ProtectedRoute><HistoryDetail /></ProtectedRoute>}/>
        <Route path="/profile"    element={<ProtectedRoute showBottomNav={false}><Profile /></ProtectedRoute>}/>
        <Route path="/kids-zone"  element={<ProtectedRoute><KidsZone /></ProtectedRoute>}/>
        <Route path="/cure-ai"    element={<ProtectedRoute><CureAI /></ProtectedRoute>}/>
        <Route path="/find-care"  element={<ProtectedRoute><FindCare /></ProtectedRoute>}/>

        {/* ── Catch-all ─────────────────────────────────────────────────── */}
        <Route path="*" element={<CatchAll />} />

      </Routes>
    </BrowserRouter>
  </AuthProvider>
);

function RoleIndexRedirect() {
  const { role } = useAuth();
  if (role === 'health_official') return <Navigate to="/dashboard/heatmap" replace />;
  return <Navigate to="/dashboard/entry" replace />;
}

function CatchAll() {
  const { user, role, loading } = useAuth();
  if (loading) return null;
  if (!user)   return <Navigate to="/auth" replace />;
  return <Navigate to={roleDefault(role)} replace />;
}

export default App;
