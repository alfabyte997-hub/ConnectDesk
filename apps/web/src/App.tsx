import type { ReactNode } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { ROLES } from '@connectdesk/shared';
import { useAuth } from './lib/context.tsx';
import { Layout } from './components/Layout.tsx';
import { AuthPage } from './pages/Auth.tsx';
import { DashboardPage } from './pages/Dashboard.tsx';
import { MeetingHubPage, MeetingWorkspacePage } from './pages/Meetings.tsx';
import { AccountPage } from './pages/Account.tsx';
import { AdminPage } from './pages/Admin.tsx';

function Protected({ children, roles }: { children: ReactNode; roles?: string[] }) {
  const { user, loading } = useAuth();
  if (loading) {
    return (
      <div className="flex h-full items-center justify-center bg-slate-50 text-sm text-slate-500">
        Loading workspace...
      </div>
    );
  }
  if (!user) return <Navigate to="/login" replace />;
  if (roles && !roles.includes(user.role)) return <Navigate to="/" replace />;
  return <Layout>{children}</Layout>;
}

export default function App() {
  const { user, loading } = useAuth();

  if (loading) {
    return (
      <div className="flex h-full items-center justify-center bg-navy-950 text-sm text-slate-300">
        Starting ConnectDesk...
      </div>
    );
  }

  return (
    <Routes>
      <Route path="/login" element={user ? <Navigate to="/" replace /> : <AuthPage initialMode="login" />} />
      <Route path="/register" element={user ? <Navigate to="/" replace /> : <AuthPage initialMode="register" />} />

      <Route path="/" element={<Protected><DashboardPage /></Protected>} />
      <Route
        path="/meetings"
        element={
          <Protected>
            <MeetingHubPage
              title="Meetings"
              subtitle="Join an active meeting room or return to your session"
            />
          </Protected>
        }
      />
      <Route path="/meetings/join" element={<Protected><MeetingWorkspacePage /></Protected>} />
      <Route path="/meetings/:meetingId" element={<Protected><MeetingWorkspacePage /></Protected>} />

      <Route
        path="/screens"
        element={
          <Protected>
            <MeetingHubPage
              title="Multi-PC Screen Sharing"
              subtitle="Open a meeting room to share your screen, request student screens, or view full-screen"
              actionLabel="Open Screens"
            />
          </Protected>
        }
      />
      <Route
        path="/files"
        element={
          <Protected>
            <MeetingHubPage
              title="File Sharing"
              subtitle="Select an active meeting to upload, download, or target documents to participants"
              actionLabel="Open Files"
            />
          </Protected>
        }
      />
      <Route
        path="/live-text"
        element={
          <Protected>
            <MeetingHubPage
              title="Live Text Sharing"
              subtitle="Select an active meeting to broadcast real-time instructions in Marathi, Hindi, or English"
              actionLabel="Open Live Text"
            />
          </Protected>
        }
      />
      <Route path="/history" element={<Protected><DashboardPage historyOnly /></Protected>} />
      <Route path="/profile" element={<Protected><AccountPage mode="profile" /></Protected>} />
      <Route path="/settings" element={<Protected><AccountPage mode="settings" /></Protected>} />
      <Route
        path="/admin"
        element={
          <Protected roles={[ROLES.SUPER_ADMIN]}>
            <AdminPage />
          </Protected>
        }
      />
      <Route path="*" element={<Navigate to={user ? '/' : '/login'} replace />} />
    </Routes>
  );
}
