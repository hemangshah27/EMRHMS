import { useEffect, useState } from 'react';
import { useRules } from './lists';

/** The app's own script, as named in a page: /assets/index-<hash>.js (the hash changes with every new version). */
function scriptOf(html: string): string | null {
  return /\/assets\/index-[\w-]+\.js/.exec(html)?.[0] ?? null;
}

/**
 * After the clinic PC is updated, a screen left open keeps the old version until it is reloaded.
 * Every few minutes this asks the server for the page and, when its script differs from the one
 * running here, shows "New version ready: reload" (RUL-094). Unsaved case paper changes are kept
 * as drafts on this PC (RUL-019) and offered back after the reload.
 */
export function UpdateNotice() {
  const rules = useRules();
  const on = rules.on('RUL-094', true);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    if (!on) return;
    const mine = [...document.scripts].map((s) => scriptOf(s.src)).find(Boolean) ?? null;
    if (!mine) return; // development server: nothing to compare
    let live = true;
    const check = async () => {
      try {
        const r = await fetch('/index.html', { cache: 'no-store' }) // not '/': the home-screen app keeps that one;
        const theirs = scriptOf(await r.text());
        if (live && theirs && theirs !== mine) setReady(true);
      } catch {
        /* server out of reach: try again later */
      }
    };
    void check();
    const t = setInterval(check, 3 * 60_000);
    const onFocus = () => void check();
    window.addEventListener('focus', onFocus);
    return () => {
      live = false;
      clearInterval(t);
      window.removeEventListener('focus', onFocus);
    };
  }, [on]);
  if (!on || !ready) return null;
  return (
    <div className="banner update-notice no-print">
      New version of the software is ready.{' '}
      <button className="primary" onClick={() => window.location.reload()}>
        Reload now
      </button>{' '}
      <span className="muted small">Unsaved changes are kept as a draft and offered back.</span>
    </div>
  );
}
