import { useEffect, useRef } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { api } from './api';
import { F_KEYS, SHORT, getSelected, openFollowUpMessage, say, screenHandles, setPending, useNote, useSelected, type KeysReply } from './keys';
import { codeOf } from './screens';
import { useRules } from './lists';
import { setDatePartsRule } from './wheel';

export function useKeys() {
  return useQuery({ queryKey: ['keys'], queryFn: () => api<KeysReply>('/api/keys'), staleTime: 10 * 60_000 });
}

/** A menu name with its Alt letter underlined (Word style); a letter not in the name is shown after it. */
export function AltLabel({ label, letter }: { label: string; letter?: string }) {
  if (!letter) return <>{label}</>;
  const i = label.toLowerCase().indexOf(letter.toLowerCase());
  if (i < 0)
    return (
      <>
        {label} <u className="alt-letter">({letter})</u>
      </>
    );
  return (
    <>
      {label.slice(0, i)}
      <u className="alt-letter">{label[i]}</u>
      {label.slice(i + 1)}
    </>
  );
}

/**
 * F1 to F12 and Alt keys, on every screen. F keys run the user's own action (or the clinic default);
 * the browser's own use of that key (F5 reload, F1 help ...) is stopped only for keys that have an action.
 * Alt + letter opens a top-bar screen; Alt + 1..9 jumps to a case paper section.
 */
export function KeyLayer({ links, onSwitchUser }: { links: { to: string; label: string; show: boolean }[]; onSwitchUser: () => void }) {
  const nav = useNavigate();
  const loc = useLocation();
  const keys = useKeys();
  const sel = useSelected();
  const note = useNote();
  const rules = useRules();
  // RUL-088: the wheel changes only the day, month or year under the pointer
  useEffect(() => setDatePartsRule(rules.on('RUL-088', true)), [rules.data]);
  const live = useRef({ keys: keys.data, links, loc: loc.pathname });
  live.current = { keys: keys.data, links, loc: loc.pathname };

  useEffect(() => {
    const needPatient = () => {
      say('Select a patient first: click or Tab to them in the queue or the patient list, or open their page.');
      return null;
    };
    const run = async (action: string) => {
      const own = screenHandles(action);
      if (own) return own();
      const s = getSelected();
      switch (action) {
        case 'appointment':
          return nav(s ? `/appointments?patient=${s.patientId}` : '/appointments');
        case 'new-patient':
          setPending('new-patient');
          return nav('/patients');
        case 'find-patient':
          setPending('find-patient');
          return nav('/patients');
        case 'bill':
          return nav(s ? `/billing/new?patient=${s.patientId}${s.visitId ? `&visit=${s.visitId}` : ''}` : '/billing/new');
        case 'bill-add':
          if (!s) return needPatient();
          setPending('bill-add');
          return nav(`/billing/new?patient=${s.patientId}${s.visitId ? `&visit=${s.visitId}` : ''}`);
        case 'paid-save-message':
        case 'message':
          if (!s) return needPatient();
          return openFollowUpMessage(s.patientId, s.visitId).catch(() => say('The message could not be made.'));
        case 'queue':
          return nav('/queue');
        case 'case-paper':
          if (!s?.visitId) return needPatient();
          return nav(`/visits/${s.visitId}`);
        case 'follow-up':
          if (!s?.visitId) return say('Select a visit first: click the patient in the queue, or open their case paper.');
          return nav(`/visits/${s.visitId}?fu=1`);
        case 'print':
          return say('Nothing to print on this screen. Open a bill or a case paper first.');
        case 'home':
          return nav('/');
        case 'switch-user':
          return onSwitchUser();
      }
    };
    const onKey = (e: KeyboardEvent) => {
      const { keys: k, links: ls, loc: path } = live.current;
      if (/^F([1-9]|1[0-2])$/.test(e.key) && !e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey) {
        const action = k?.keys[e.key];
        if (!action) return;
        e.preventDefault();
        e.stopPropagation();
        void run(action);
        return;
      }
      if (e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && k) {
        // Alt + 1..9: case paper sections
        if (/^Digit[1-9]$/.test(e.code) && path.startsWith('/visits/')) {
          const items = document.querySelectorAll<HTMLAnchorElement>('.rail a');
          const a = items[Number(e.code.slice(5)) - 1];
          if (a) {
            e.preventDefault();
            a.click();
            const id = a.getAttribute('href')?.slice(1);
            setTimeout(() => document.getElementById(id ?? '')?.querySelector<HTMLElement>('input:not([type=checkbox]), select, textarea, button')?.focus({ preventScroll: true }), 400);
          }
          return;
        }
        const letter = /^Key([A-Z])$/.exec(e.code)?.[1];
        if (!letter) return;
        const link = ls.find((l) => l.show && k.alt[codeOf(l.to)] === letter);
        if (link) {
          e.preventDefault();
          nav(link.to);
        } else if (letter === k.alt['Z7']) {
          e.preventDefault();
          nav('/keys');
        }
      }
    };
    // the search box (Ctrl+K) and favourites run an action the same way as its key
    const onAction = (e: Event) => void run(String((e as CustomEvent).detail));
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('avc-action', onAction);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('avc-action', onAction);
    };
  }, []);

  const mapped = F_KEYS.filter((f) => keys.data?.keys[f]);
  return (
    <>
      {note && (
        <div className="key-note" role="status">
          {note.text}
        </div>
      )}
      {mapped.length > 0 && (
        <div className="key-hints" aria-label="Function keys">
          {mapped.map((f) => (
            <span key={f} title={keys.data?.actions.find((a) => a.action === keys.data?.keys[f])?.label}>
              <kbd>{f}</kbd> {SHORT[keys.data!.keys[f]!] ?? keys.data!.keys[f]}
            </span>
          ))}
          <span className="key-sel">{sel ? <>Selected: <strong>{sel.name}</strong></> : 'No patient selected'}</span>
          <Link to="/keys" className="key-change">
            change keys
          </Link>
        </div>
      )}
    </>
  );
}
