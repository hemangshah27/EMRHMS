import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { NavLink, Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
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
import { PatientsPage, NewPatientPage, PatientDetailPage } from './pages/Patients';
import { QueuePage } from './pages/Queue';
import { AppointmentsPage } from './pages/Appointments';
import { VisitPage } from './pages/Visit';
import { HistoryPage } from './pages/History';
import { BillsPage, NewBillPage, BillDetailPage } from './pages/Billing';
import { SettingsPage } from './pages/Settings';
import { ReportsPage } from './pages/Reports';
import { EstimatePage, PrintEstimatePage } from './pages/Estimate';
import { PrintBillPage, PrintRxPage, PrintVisitPage, PrintSectionPage } from './pages/Print';
import { PrintEyeRxPage, PrintGlassesPage } from './pages/PrintEye';
import { setLanguage, t } from './i18n';
import { useIdleLock } from './useIdleLock';
import { codeOf, screenOf } from './screens';
import { AltLabel, KeyLayer, useKeys } from './KeyLayer';
import { UpdateNotice } from './UpdateNotice';
import { UndoToast } from './clinical/SectionTools';
import { KeysPage } from './pages/Keys';
import { CommandBar, FavouritesBar, ProblemButton, SearchButton } from './CommandBar';
import { OrgSetupPage } from './pages/OrgSetup';
import { BranchPicker } from './BranchPicker';
import { PrintTrail } from './PrintTrail';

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
  if (setup.error)
    return (
      <div className="center error">
        <div>
          The clinic server is not answering. Check that the server PC is on and that this device is on the clinic network (LAN or Wi-Fi).
          <div className="row">
            <button onClick={() => location.reload()}>Try again</button>
          </div>
        </div>
      </div>
    );
  if (!setup.data?.setupDone) return <SetupPage />;
  if (!me.data?.user) return <LoginPage />;
  setLanguage(me.data.user.language);
  return <Shell user={me.data.user} />;
}

/** Print pages open in their own tab, without the menu bar. */
function PrintRoutes() {
  return (
    <>
    <PrintTrail />
    <Routes>
      <Route path="/print/visit/:id" element={<PrintVisitPage />} />
      <Route path="/print/section/:id" element={<PrintSectionPage />} />
      <Route path="/print/estimate/:id" element={<PrintEstimatePage />} />
      <Route path="/print/rx/:id" element={<PrintRxPage />} />
      <Route path="/print/bill/:id" element={<PrintBillPage />} />
      <Route path="/print/eye-rx/:id" element={<PrintEyeRxPage />} />
      <Route path="/print/glasses/:id" element={<PrintGlassesPage />} />
    </Routes>
    </>
  );
}

function Shell({ user }: { user: SessionUser }) {
  const loc = useLocation();
  if (loc.pathname.startsWith('/print/')) return <PrintRoutes />;
  return <Chrome user={user} />;
}

function Chrome({ user }: { user: SessionUser }) {
  const qc = useQueryClient();
  const nav = useNavigate();
  const [lockedMsg, setLockedMsg] = useState<string | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const loc = useLocation();
  const screen = screenOf(loc.pathname);
  useEffect(() => setMenuOpen(false), [loc.pathname]);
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

  const clinical = [SECTION.examination, SECTION.diagnosisRx, SECTION.visionRefraction, SECTION.eyeExam, SECTION.eyeTests].some((s) => canView(user, s));
  const links = [
    { to: '/', label: t('home'), show: true },
    { to: '/queue', label: t('queue'), show: canView(user, SECTION.queue) || clinical },
    { to: '/patients', label: t('patients'), show: canView(user, SECTION.registration) || clinical },
    { to: '/appointments', label: t('appointments'), show: canView(user, SECTION.queue) },
    { to: '/billing', label: t('billing'), show: canView(user, SECTION.billing) },
    { to: '/reports', label: t('reports'), show: canView(user, SECTION.reports) },
    { to: '/organisation', label: 'Setup', show: canView(user, SECTION.settings) || canView(user, SECTION.users) },
    { to: '/settings', label: t('settings'), show: canView(user, SECTION.settings) || canView(user, SECTION.billing) },
    { to: '/users', label: t('users'), show: canView(user, SECTION.users) },
    { to: '/masters', label: t('masters'), show: canView(user, SECTION.masters) },
    { to: '/activity', label: t('activity'), show: canView(user, SECTION.activityLog) },
    { to: '/backups', label: t('backups'), show: canView(user, SECTION.backups) },
  ];

  const shown = links.filter((l) => l.show);
  const alt = useKeys().data?.alt ?? {};
  // phone: the four desk screens sit in a bar at the bottom; everything else is under "Menu"
  const bottom = shown.filter((l) => ['/queue', '/patients', '/appointments', '/billing'].includes(l.to)).slice(0, 4);

  return (
    <div className={`shell ${menuOpen ? 'menu-open' : ''}`}>
      <header className="top">
        <span className="brand">AVC EMR</span>
        {screen && (
          <span className="screen-tag" title="Screen code from the naming guide: use it when you give an instruction">
            {screen.code} <span className="screen-name">{screen.name}</span>
          </span>
        )}
        <button className="menu-btn" aria-expanded={menuOpen} onClick={() => setMenuOpen(!menuOpen)}>
          {menuOpen ? '✕ Close' : '☰ Menu'}
        </button>
        <nav>
          {shown.map((l) => (
            <NavLink key={l.to} to={l.to} end={l.to === '/'} title={`${codeOf(l.to)} ${l.label}${alt[codeOf(l.to)] ? ` · Alt + ${alt[codeOf(l.to)]}` : ''}`}>
              <span className="nav-code">{codeOf(l.to)}</span> <AltLabel label={l.label} letter={alt[codeOf(l.to)]} />
            </NavLink>
          ))}
        </nav>
        <FavouritesBar links={links} />
        <span className="who">
          <SearchButton />
          <ProblemButton />
          <BranchPicker user={user} />
          {user.displayName}
          <NavLink to="/keys" className="link small" title={`My function keys${alt['Z7'] ? ` · Alt + ${alt['Z7']}` : ''}`}>
            <AltLabel label="Keys" letter={alt['Z7']} />
          </NavLink>
          <button className="link" onClick={() => signOut()} title="Keep this screen for the next person and sign in as someone else">
            {t('switchUser')}
          </button>
        </span>
      </header>
      {status.data?.backup.overdue && canView(user, SECTION.backups) && (
        <div className="banner danger">
          No backup in the last 26 hours. Open <NavLink to="/backups">Backups</NavLink> and run one now.
        </div>
      )}
      {bottom.length > 1 && (
        <nav className="bottom-bar">
          {bottom.map((l) => (
            <NavLink key={l.to} to={l.to}>
              {l.label}
            </NavLink>
          ))}
        </nav>
      )}
      <PrintTrail />
      <KeyLayer links={links} onSwitchUser={() => void signOut()} />
      <CommandBar links={links} />
      <UndoToast />
      <UpdateNotice />
      <main>
        <Routes>
          <Route path="/" element={<HomePage user={user} status={status.data} />} />
          <Route path="/patients" element={<PatientsPage me={user} />} />
          <Route path="/patients/new" element={<NewPatientPage />} />
          <Route path="/patients/:id" element={<PatientDetailPage me={user} />} />
          <Route path="/patients/:id/history" element={<HistoryPage />} />
          <Route path="/queue" element={<QueuePage me={user} />} />
          <Route path="/appointments" element={<AppointmentsPage me={user} />} />
          <Route path="/visits/:id" element={<VisitPage me={user} />} />
          <Route path="/visits/:id/estimate" element={<EstimatePage />} />
          <Route path="/billing" element={<BillsPage me={user} />} />
          <Route path="/billing/new" element={<NewBillPage />} />
          <Route path="/billing/:id" element={<BillDetailPage me={user} />} />
          <Route path="/reports" element={<ReportsPage me={user} />} />
          <Route path="/settings" element={<SettingsPage me={user} />} />
          <Route path="/organisation" element={<OrgSetupPage me={user} />} />
          <Route path="/users" element={<UsersPage me={user} />} />
          <Route path="/masters" element={<MastersPage me={user} />} />
          <Route path="/activity" element={<ActivityPage />} />
          <Route path="/backups" element={<BackupsPage me={user} />} />
          <Route path="/keys" element={<KeysPage />} />
          <Route path="*" element={<Navigate to="/" />} />
        </Routes>
      </main>
    </div>
  );
}
