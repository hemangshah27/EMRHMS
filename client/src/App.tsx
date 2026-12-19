import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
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
import { GrowthPage } from './pages/Growth';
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
import { DisplayPage } from './pages/Display';
import { PatientRibbon, PatientTabs, QueueBox, SubRibbon, useBadges, usePatientContext } from './Ribbons';
import { DESKS, effectiveDisplay, flipDayNight, groupOf, pageVars, shellClasses, useDesk, useDisplay, usePracticePreview, useFocus, toggleFocus, clearPatientTabs, useDisplayUser, useFlip } from './theme';
import { useRules } from './lists';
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
    clearPatientTabs();
    toggleFocus(false);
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

  // colour ribbons and themes (Z8): page colour, theme classes, fixed ribbons whose height the sticky boxes below follow
  useDisplayUser(user.id);
  const rules = useRules();
  const display = effectiveDisplay(useDisplay(), (c) => rules.on(c, true), { now: useMinuteClock(), windowsDark: useWindowsDark(), flip: useFlip() });
  useEffect(() => {
    // Ctrl+Alt+N flips day / night for now (RUL-147). Not while typing: on Windows Ctrl+Alt is AltGr, used by Indian keyboards.
    const onKey = (e: KeyboardEvent) => {
      if (!e.ctrlKey || !e.altKey || e.shiftKey || e.key.toLowerCase() !== 'n') return;
      const el = e.target as HTMLElement | null;
      if (el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName))) return;
      if (!rules.on('RUL-147', true)) return;
      e.preventDefault();
      flipDayNight();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [rules]);
  const deskId = useDesk();
  const practicePreview = usePracticePreview();
  const desk = rules.on('RUL-145', true) ? DESKS.find((d) => d.id === deskId && d.hue >= 0) : undefined;
  // practice mode (RUL-148): striped top ribbon; on while the server says the clinic is in practice mode, or while Z8 previews it
  const practice = rules.on('RUL-148', true) && (Boolean((status.data as { practiceMode?: boolean } | undefined)?.practiceMode) || practicePreview);
  const { patientId, visitId: visitCtx } = usePatientContext();
  const focus = useFocus() && rules.on('RUL-153', true);
  useEffect(() => {
    // Ctrl+Shift+F: focus mode (RUL-153) hides the ribbons and every section but the one being filled; works while typing.
    const onKey = (e: KeyboardEvent) => {
      if (!e.ctrlKey || !e.shiftKey || e.altKey || e.key.toLowerCase() !== 'f') return;
      if (!rules.on('RUL-153', true)) return;
      e.preventDefault();
      toggleFocus();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [rules]);
  useEffect(() => {
    // focus mode keeps the section that holds the cursor
    const mark = (e: FocusEvent) => {
      const sec = (e.target as HTMLElement | null)?.closest?.('main .card');
      if (!sec) return;
      document.querySelectorAll('main .focus-here').forEach((x) => x !== sec && x.classList.remove('focus-here'));
      sec.classList.add('focus-here');
    };
    document.addEventListener('focusin', mark);
    return () => document.removeEventListener('focusin', mark);
  }, []);
  const [scrolled, setScrolled] = useState(false);
  useEffect(() => {
    const on = () => setScrolled(window.scrollY > 80);
    window.addEventListener('scroll', on, { passive: true });
    return () => window.removeEventListener('scroll', on);
  }, []);
  const badges = useBadges(display.badges, canView(user, SECTION.queue) || clinical, canView(user, SECTION.billing));
  const pinned = display.pinned.length ? shown.filter((l) => display.pinned.includes(l.to) || loc.pathname === l.to) : shown;
  const more = shown.filter((l) => !pinned.includes(l));
  const [moreOpen, setMoreOpen] = useState(false);
  useEffect(() => setMoreOpen(false), [loc.pathname]);
  // queue side box: Settings > Rules RUL-154 on patient screens (patient page, history, estimate), RUL-155 on the doctor's case paper
  const onCasePaper = /^\/visits\/[^/]+$/.test(loc.pathname);
  const queueWhere = onCasePaper ? rules.on('RUL-155', true) : rules.on('RUL-154', true) && !/^\/billing/.test(loc.pathname);
  const queueBox = display.queueBox && !!patientId && clinical && queueWhere;
  const showPt = display.patientRibbon && !!patientId;
  const ribbonsRef = useRef<HTMLDivElement>(null);
  const [stickTop, setStickTop] = useState(0);
  useLayoutEffect(() => {
    const el = ribbonsRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setStickTop(el.offsetHeight));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const vars = { ...pageVars(display, screen?.code), '--stick-top': `${stickTop}px`, ...(desk ? { '--desk-hue': String(desk.hue) } : {}) } as CSSProperties;

  return (
    <div className={`shell ${menuOpen ? 'menu-open' : ''} ${shellClasses(display)} ${showPt ? 'has-pt' : ''} ${desk ? 'has-desk' : ''} ${practice ? 'practice' : ''} ${focus ? 'focus-mode' : ''} ${scrolled && display.compactScroll ? 'pt-compact' : ''} ${queueBox ? (display.queueBoxOpen ? 'has-qbox' : 'has-qbox-folded') : ''} group-${groupOf(screen?.code).id}`} style={vars}>
      <div className="ribbons" ref={ribbonsRef}>
      {practice && (
        <div className="practice-band" role="status">
          PRACTICE MODE: training entries, not real patients
        </div>
      )}
      <header className="top">
        <span className="brand">AVC EMR</span>
        {desk && (
          <NavLink to="/display" className="desk-badge" title="This computer's desk (Z8 My display and colours)">
            {desk.name} desk
          </NavLink>
        )}
        {screen && (
          <span className="screen-tag" title="Screen code from the naming guide: use it when you give an instruction">
            {screen.code} <span className="screen-name">{screen.name}</span>
          </span>
        )}
        <button className="menu-btn" aria-expanded={menuOpen} onClick={() => setMenuOpen(!menuOpen)}>
          {menuOpen ? '✕ Close' : '☰ Menu'}
        </button>
        <nav>
          {(menuOpen ? shown : pinned).map((l) => (
            <NavLink key={l.to} to={l.to} end={l.to === '/'} style={{ ['--dot-hue' as string]: String(groupOf(codeOf(l.to)).hue) }} title={`${codeOf(l.to)} ${l.label}${alt[codeOf(l.to)] ? ` · Alt + ${alt[codeOf(l.to)]}` : ''}`}>
              <span className="nav-code">{codeOf(l.to)}</span> <AltLabel label={l.label} letter={alt[codeOf(l.to)]} />
              {badges[l.to] ? <span className="nav-badge">{badges[l.to]}</span> : null}
            </NavLink>
          ))}
          {!menuOpen && more.length > 0 && (
            <span className="nav-more">
              <button className="nav-more-btn" aria-expanded={moreOpen} onClick={() => setMoreOpen(!moreOpen)} title="Screens not pinned on your ribbon (Z8)">
                More ▾
              </button>
              {moreOpen && (
                <span className="nav-more-pop">
                  {more.map((l) => (
                    <NavLink key={l.to} to={l.to} end={l.to === '/'}>
                      <span className="nav-code">{codeOf(l.to)}</span> {l.label}
                      {badges[l.to] ? <span className="nav-badge">{badges[l.to]}</span> : null}
                    </NavLink>
                  ))}
                </span>
              )}
            </span>
          )}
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
          <NavLink to="/display" className="link small" title="My display and colours: theme, ribbons, section colours, dark screen fonts">
            Colours
          </NavLink>
          <button className="link" onClick={() => signOut()} title="Keep this screen for the next person and sign in as someone else">
            {t('switchUser')}
          </button>
        </span>
      </header>
      <SubRibbon links={links} />
      {display.patientTabs && <PatientTabs current={patientId} />}
      {showPt && <PatientRibbon patientId={patientId!} tags={display.statusTags} postOpDays={rules.num('RUL-143', 42)} />}
      </div>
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
      {queueBox && <QueueBox me={user.id} open={display.queueBoxOpen} mine={display.queueMine} current={patientId} visitId={visitCtx} />}
      {focus && (
        <button className="focus-exit" onClick={() => toggleFocus(false)} title="Show the ribbons and every section again">
          Leave focus mode (Ctrl + Shift + F)
        </button>
      )}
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
          <Route path="/patients/:id/growth" element={<GrowthPage />} />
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
          <Route path="/display" element={<DisplayPage links={shown} />} />
          <Route path="*" element={<Navigate to="/" />} />
        </Routes>
      </main>
    </div>
  );
}

/** Now, to the minute (day / night by the clock). */
function useMinuteClock() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = window.setInterval(() => setNow(new Date()), 60_000);
    return () => window.clearInterval(t);
  }, []);
  return now;
}

/** The Windows (or phone) light / dark setting. */
function useWindowsDark() {
  const q = useMemo(() => (typeof window.matchMedia === 'function' ? window.matchMedia('(prefers-color-scheme: dark)') : null), []);
  const [dark, setDark] = useState(() => Boolean(q?.matches));
  useEffect(() => {
    if (!q) return;
    const on = (e: MediaQueryListEvent) => setDark(e.matches);
    q.addEventListener('change', on);
    return () => q.removeEventListener('change', on);
  }, [q]);
  return dark;
}

