import { useEffect, useMemo, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useLocation, useNavigate } from 'react-router-dom';
import { paiseToRupees } from '@avc/shared';
import { api, errorText } from './api';
import { useRules } from './lists';
import { useKeys } from './KeyLayer';
import { getSelected, say } from './keys';
import { codeOf, screenOf } from './screens';

/**
 * Front desk (PR B, Dec 2026):
 *  - One search box, Ctrl+K (RUL-039): names, mobiles (also old numbers), patient IDs, bills, diagnoses,
 *    plus every screen and key action. Arrows move, Enter opens, Esc closes.
 *  - Favourites (RUL-072): the star on a screen or action keeps it in the top bar for this user.
 *  - Report a problem (RUL-069): a picture of the screen, its code and the selected patient go to the admin.
 */

type Link = { to: string; label: string; show: boolean };
type Hit = { key: string; group: string; label: string; sub?: string; fav?: string; go: () => void };

/** Ask the key layer to run an F-key action (same as pressing its key). */
export function runAction(action: string) {
  window.dispatchEvent(new CustomEvent('avc-action', { detail: action }));
}

export function useFavourites() {
  return useQuery({ queryKey: ['favourites'], queryFn: () => api<{ on: boolean; favourites: string[] }>('/api/me/favourites'), staleTime: 10 * 60_000 });
}

function useCommands(links: Link[]) {
  const keys = useKeys();
  const nav = useNavigate();
  return useMemo(() => {
    const screens = links
      .filter((l) => l.show)
      .map((l) => ({ id: l.to, label: l.label, code: codeOf(l.to), go: () => nav(l.to) }));
    screens.push({ id: '/keys', label: 'My function keys', code: 'Z7', go: () => nav('/keys') });
    screens.push({ id: '/display', label: 'My display and colours', code: 'Z8', go: () => nav('/display') });
    const actions = (keys.data?.actions ?? [])
      .filter((a) => a.action && a.action !== 'home' && a.action !== 'queue')
      .map((a) => ({ id: `action:${a.action}`, label: a.label, code: a.defaultKey, go: () => runAction(a.action) }));
    return [...screens, ...actions];
  }, [links, keys.data]);
}

/** Starred screens and actions in the top bar. */
export function FavouritesBar({ links }: { links: Link[] }) {
  const fav = useFavourites();
  const cmds = useCommands(links);
  const loc = useLocation();
  if (!fav.data?.on || !fav.data.favourites.length) return null;
  const items = fav.data.favourites.map((f) => cmds.find((c) => c.id === f)).filter(Boolean) as ReturnType<typeof useCommands>;
  if (!items.length) return null;
  return (
    <span className="fav-bar" aria-label="Favourites">
      {items.map((c) => (
        <button key={c.id} className={`fav-chip ${c.id === loc.pathname ? 'on' : ''}`} onClick={c.go} title={`★ ${c.label}`}>
          ★ {c.label}
        </button>
      ))}
    </span>
  );
}

type SearchReply = {
  on: boolean;
  patients: { id: string; patientNo: string; name: string; nameLocal: string | null; mobile: string | null; sex: string; dob: string | null }[];
  oldMobiles: { id: string; patientNo: string; name: string; oldValue: string; at: string }[];
  bills: { id: string; billNo: string; billDate: string; name: string; totalPaise: number }[];
  diagnoses: { patientId: string; visitId: string; name: string; patientNo: string; label: string | null; valueText: string | null; valueCode: string | null; visitDate: string }[];
};

export function CommandBar({ links }: { links: Link[] }) {
  const rules = useRules();
  const on = rules.on('RUL-039', true);
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const [deb, setDeb] = useState('');
  const [i, setI] = useState(0);
  const nav = useNavigate();
  const qc = useQueryClient();
  const cmds = useCommands(links);
  const fav = useFavourites();
  const favOn = fav.data?.on ?? false;
  const favs = fav.data?.favourites ?? [];
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!on) return;
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setOpen(true);
      }
    };
    const onOpen = () => setOpen(true);
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('avc-search', onOpen);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('avc-search', onOpen);
    };
  }, [on]);
  useEffect(() => {
    const h = setTimeout(() => setDeb(q.trim()), 200);
    return () => clearTimeout(h);
  }, [q]);
  useEffect(() => {
    if (open) setTimeout(() => input.current?.focus(), 0);
    else {
      setQ('');
      setI(0);
    }
  }, [open]);
  const found = useQuery({ queryKey: ['search', deb], enabled: open && deb.length >= 2, queryFn: () => api<SearchReply>(`/api/search?q=${encodeURIComponent(deb)}`) });

  const toggleFav = async (id: string) => {
    const next = favs.includes(id) ? favs.filter((f) => f !== id) : [...favs, id];
    try {
      const r = await api<{ favourites: string[] }>('/api/me/favourites', { method: 'PUT', body: { favourites: next } });
      qc.setQueryData(['favourites'], { on: true, favourites: r.favourites });
    } catch (e) {
      say(errorText(e));
    }
  };

  const close = () => setOpen(false);
  const hits: Hit[] = [];
  const ql = q.trim().toLowerCase();
  const cmdHits = cmds.filter((c) => (ql ? `${c.label} ${c.code}`.toLowerCase().includes(ql) : favs.includes(c.id)));
  for (const c of cmdHits.slice(0, ql ? 8 : 20))
    hits.push({ key: c.id, group: ql ? 'Screens and actions' : 'Favourites', label: c.label, sub: c.code, fav: c.id, go: c.go });
  const r = found.data && deb === q.trim() ? found.data : null;
  for (const p of r?.patients ?? [])
    hits.push({ key: `p${p.id}`, group: 'Patients', label: `${p.name}${p.nameLocal ? ` (${p.nameLocal})` : ''}`, sub: `${p.patientNo} · ${p.mobile ?? ''}`, go: () => nav(`/patients/${p.id}`) });
  for (const p of r?.oldMobiles ?? [])
    hits.push({ key: `o${p.id}${p.oldValue}`, group: 'Earlier mobile number', label: p.name, sub: `${p.patientNo} · used ${p.oldValue}`, go: () => nav(`/patients/${p.id}`) });
  for (const b of r?.bills ?? []) hits.push({ key: `b${b.id}`, group: 'Bills', label: b.billNo, sub: `${b.name} · ${b.billDate} · ₹ ${paiseToRupees(b.totalPaise)}`, go: () => nav(`/billing/${b.id}`) });
  for (const d of r?.diagnoses ?? [])
    hits.push({ key: `d${d.patientId}`, group: 'Diagnosis', label: d.name, sub: `${d.label ?? d.valueText ?? d.valueCode} · ${d.visitDate} · ${d.patientNo}`, go: () => nav(`/visits/${d.visitId}`) });
  const sel = Math.min(i, Math.max(hits.length - 1, 0));

  if (!on || !open) return null;
  const pick = (h: Hit) => {
    close();
    h.go();
  };
  return (
    <div className="cmd-back" onMouseDown={close}>
      <div className="cmd" role="dialog" aria-label="Search" onMouseDown={(e) => e.stopPropagation()}>
        <input
          ref={input}
          className="cmd-input"
          placeholder="Name, mobile, patient ID, bill no., diagnosis, or a screen… (Esc closes)"
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            setI(0);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Escape') close();
            else if (e.key === 'ArrowDown') {
              e.preventDefault();
              setI(Math.min(sel + 1, hits.length - 1));
            } else if (e.key === 'ArrowUp') {
              e.preventDefault();
              setI(Math.max(sel - 1, 0));
            } else if (e.key === 'Enter' && hits[sel]) {
              e.preventDefault();
              pick(hits[sel]!);
            }
          }}
        />
        <div className="cmd-list">
          {hits.map((h, n) => (
            <div key={h.key}>
              {(n === 0 || hits[n - 1]!.group !== h.group) && <div className="cmd-group">{h.group}</div>}
              <div className={`cmd-row ${n === sel ? 'on' : ''}`} onMouseEnter={() => setI(n)} onClick={() => pick(h)}>
                <span className="cmd-label">{h.label}</span> <span className="muted small">{h.sub}</span>
                {h.fav && favOn && (
                  <button
                    className={`link cmd-star ${favs.includes(h.fav) ? 'on' : ''}`}
                    title={favs.includes(h.fav) ? 'Remove from favourites' : 'Add to favourites (top bar)'}
                    onClick={(e) => {
                      e.stopPropagation();
                      void toggleFav(h.fav!);
                    }}
                  >
                    {favs.includes(h.fav) ? '★' : '☆'}
                  </button>
                )}
              </div>
            </div>
          ))}
          {!hits.length && <div className="muted small cmd-empty">{q.trim().length < 2 ? (favOn ? 'Type to search. Star a screen or action to keep it in the top bar.' : 'Type to search.') : found.isFetching ? 'Searching…' : 'Nothing found.'}</div>}
        </div>
      </div>
    </div>
  );
}

/** The search button in the top bar (same as Ctrl+K). */
export function SearchButton() {
  const rules = useRules();
  if (!rules.on('RUL-039', true)) return null;
  return (
    <button className="link search-btn" onClick={() => window.dispatchEvent(new Event('avc-search'))} title="Search patients, mobiles, bills, diagnoses and screens (Ctrl+K)">
      🔍 <kbd>Ctrl K</kbd>
    </button>
  );
}

/** Report a problem (RUL-069): a picture of the screen is taken first, then the note is asked. */
export function ProblemButton() {
  const rules = useRules();
  const loc = useLocation();
  const [pic, setPic] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState('');
  const [attach, setAttach] = useState(true);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  if (!rules.on('RUL-069', true)) return null;
  const start = async () => {
    setErr('');
    setNote('');
    setPic(null);
    setBusy(true);
    try {
      const { toJpeg } = await import('html-to-image');
      const main = document.querySelector<HTMLElement>('.shell') ?? document.body;
      setPic(await toJpeg(main, { quality: 0.7, pixelRatio: 1, backgroundColor: '#ffffff', cacheBust: true, filter: (n) => !(n instanceof HTMLElement && n.classList.contains('no-shot')) }));
    } catch {
      setPic(null);
    } finally {
      setBusy(false);
      setOpen(true);
    }
  };
  const send = async () => {
    setBusy(true);
    setErr('');
    const s = getSelected();
    try {
      await api('/api/problems', {
        body: { note, path: loc.pathname + loc.search, screen: screenOf(loc.pathname)?.code ?? null, patientId: s?.patientId ?? null, visitId: s?.visitId ?? null, picture: attach && pic && pic.length < 4_000_000 ? pic : null },
      });
      setOpen(false);
      say('Thank you. The problem was sent to the admin (Activity log, Problems).');
    } catch (e) {
      setErr(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  const s = getSelected();
  const screen = screenOf(loc.pathname);
  return (
    <>
      <button className="link no-shot" onClick={start} disabled={busy} title="Report a problem on this screen to the admin">
        ⚑ Problem
      </button>
      {open && (
        <div className="cmd-back no-shot" onMouseDown={() => setOpen(false)}>
          <div className="cmd problem" role="dialog" aria-label="Report a problem" onMouseDown={(e) => e.stopPropagation()}>
            <h3>Report a problem</h3>
            <p className="muted small">
              Screen {screen ? `${screen.code} ${screen.name}` : loc.pathname}
              {s ? ` · patient ${s.name}` : ''}
            </p>
            <textarea autoFocus rows={4} className="wide" placeholder="What went wrong, or what should be different?" value={note} onChange={(e) => setNote(e.target.value)} onKeyDown={(e) => e.key === 'Escape' && setOpen(false)} />
            {pic && (
              <label className="row">
                <input type="checkbox" checked={attach} onChange={(e) => setAttach(e.target.checked)} /> Send a picture of the screen
              </label>
            )}
            {pic && attach && <img className="problem-pic" src={pic} alt="Picture of the screen" />}
            {err && <p className="error">{err}</p>}
            <div className="row">
              <button className="primary" onClick={send} disabled={busy || note.trim().length < 3}>
                Send
              </button>
              <button onClick={() => setOpen(false)}>Cancel</button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
