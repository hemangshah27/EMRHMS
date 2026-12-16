import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { NavLink, Navigate, Route, Routes, useNavigate } from 'react-router-dom';
import type { HealthReport, SessionUser } from '@avc/shared';
import { SECTION } from '@avc/shared';
import { api } from './api';
import { SetupPage } from './pages/Setup';
import { LoginPage } from './pages/Login';
import { HomePage } from './pages/Home';
import { UsersPage } from './pages/Users';
import { MastersPage } from './pages/Masters';
import { ActivityPage } from './pages/Activity';
import { BackupsPage } from './pages/Backups';
import { useIdleLock } from './useIdleLock';

export function canView(user: SessionUser | null | undefined, section: string) {
  const g = user?.grants.find((x) => x.section === section);
  return Boolean(g && (g.view || g.edit));
}
export function canEdit(user: SessionUser | null | undefined, section: string) {
  return Boolean(user?.grants.find((x) => x.section === section)?.edit);
}

export function App() {
  const setup = useQuery({ queryKey: ['setup'], queryFn: () => api<{ setupDone: boolean }>('/api/setup/status') });
  const me = useQuery({ queryKey: ['me'], queryFn: () => api<{ user: SessionUser | null }>('/api/auth/me') });

  if (setup.isLoading || me.isLoading) return <div className="center muted">Loading…</div>;
  if (setup.error) return <div className="center error">The server is not answering. Check that the server PC is on.</div>;
  if (!setup.data?.setupDone) return <SetupPage />;
  if (!me.data?.user) return <LoginPage />;
  return <Shell user={me.data.user} />;
}

function Shell({ user }: { user: SessionUser }) {
  const qc = useQueryClient();
  const nav = useNavigate();
  const [lockedMsg, setLockedMsg] = useState<string | null>(null);
  const status = useQuery({ queryKey: ['status'], queryFn: () => api<HealthReport>('/api/status'), refetchInterval: 5 * 60_000 });

  const signOut = async (msg?: string) => {
    await api('/api/auth/logout', { method: 'POST' }).catch(() => {});
    if (msg) sessionStorage.setItem('avc.loginNote', msg);
    nav('/');
    // Show the sign-in screen at once and drop everything the last user loaded.
    qc.setQueryData(['me'], { user: null });
    qc.removeQueries({ predicate: (q) => q.queryKey[0] !== 'me' && q.queryKey[0] !== 'setup' });
  };
  useIdleLock(10 * 60_000, () => setLockedMsg('Locked after 10 minutes without use. Please sign in again.'));
  useEffect(() => {
    if (lockedMsg) void signOut(lockedMsg);
  }, [lockedMsg]);

  const links = [
    { to: '/', label: 'Home', show: true },
    { to: '/users', label: 'Users and access', show: canView(user, SECTION.users) },
    { to: '/masters', label: 'Masters', show: canView(user, SECTION.masters) },
    { to: '/activity', label: 'Activity log', show: canView(user, SECTION.activityLog) },
    { to: '/backups', label: 'Backups', show: canView(user, SECTION.backups) },
  ];

  return (
    <div className="shell">
      <header className="top">
        <span className="brand">AVC EMR</span>
        <nav>
          {links
            .filter((l) => l.show)
            .map((l) => (
              <NavLink key={l.to} to={l.to} end={l.to === '/'}>
                {l.label}
              </NavLink>
            ))}
        </nav>
        <span className="who">
          {user.displayName}
          <button className="link" onClick={() => signOut()} title="Keep this screen for the next person and sign in as someone else">
            Switch user
          </button>
        </span>
      </header>
      {status.data?.backup.overdue && canView(user, SECTION.backups) && (
        <div className="banner danger">
          No backup in the last 26 hours. Open <NavLink to="/backups">Backups</NavLink> and run one now.
        </div>
      )}
      <main>
        <Routes>
          <Route path="/" element={<HomePage user={user} status={status.data} />} />
          <Route path="/users" element={<UsersPage me={user} />} />
          <Route path="/masters" element={<MastersPage me={user} />} />
          <Route path="/activity" element={<ActivityPage />} />
          <Route path="/backups" element={<BackupsPage me={user} />} />
          <Route path="*" element={<Navigate to="/" />} />
        </Routes>
      </main>
    </div>
  );
}
