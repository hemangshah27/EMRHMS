import { DAY_NIGHT, DESKS, FONT_COLOURS, FONT_SCOPES, GROUPS, THEMES, setDesk, setDisplay, setPracticePreview, themeOf, useDesk, useDisplay, usePracticePreview, type Theme } from '../theme';
import { useRules } from '../lists';

/**
 * Z8 My display and colours (18 Dec 2026): theme, coloured ribbons, patient ribbon, section tints and,
 * on a dark theme, a bright font colour for all text, part of it, the ribbons only or the boxes only.
 * Saved on this computer for the signed-in user; changes show at once.
 */
export function DisplayPage({ links }: { links: { to: string; label: string }[] }) {
  const p = useDisplay();
  const th = themeOf(p);
  const rules = useRules();
  const on = (c: string) => rules.on(c, true);
  const desk = useDesk();
  const preview = usePracticePreview();
  const off = (c: string) => (on(c) ? null : <span className="tag warn">switched off for the clinic (Settings &gt; Rules {c})</span>);
  return (
    <div className="display-page">
      <div className="card">
        <div className="row between wrap">
          <h2>My display and colours</h2>
          <button className="small" onClick={() => setDisplay(null)} title="Back to the default look">
            Reset to default
          </button>
        </div>
        <p className="muted small">Saved with your user, so it follows you to every PC. Other staff signing in here keep their own choice. The desk below belongs to this computer.</p>
        {!on('RUL-146') && <p className="error small">Own themes are switched off for the clinic (Settings &gt; Rules RUL-146): everyone sees the Light theme.</p>}
      </div>

      <div className="card">
        <h2>Theme</h2>
        <div className="theme-grid">
          {THEMES.map((t) => (
            <button key={t.id} className={`theme-card ${p.theme === t.id ? 'on' : ''}`} onClick={() => setDisplay({ theme: t.id })} aria-pressed={p.theme === t.id}>
              <Swatches t={t} />
              <span className="theme-name">{t.name}</span>
              <span className="theme-note">{t.note}</span>
            </button>
          ))}
        </div>
      </div>

      <div className="card">
        <h2>Ribbons and sections</h2>
        <label className="check">
          <input type="checkbox" checked={p.ribbons} onChange={(e) => setDisplay({ ribbons: e.target.checked })} />
          Coloured top ribbon and sub-page ribbon (in the page colour) {off('RUL-140')}
        </label>
        <label className="check">
          <input type="checkbox" checked={p.patientRibbon} onChange={(e) => setDisplay({ patientRibbon: e.target.checked })} />
          Fixed patient ribbon on patient screens (patient page, case paper, history, estimate, bill) {off('RUL-141')}
        </label>
        <label className="check">
          <input type="checkbox" checked={p.statusTags} onChange={(e) => setDisplay({ statusTags: e.target.checked })} />
          Status tags on the patient ribbon: allergy, high risk, diabetic, dues pending, post-op {off('RUL-142')}
        </label>
        <label className="check">
          <input type="checkbox" checked={p.sectionTints} onChange={(e) => setDisplay({ sectionTints: e.target.checked })} />
          Soft, different background on each box (section), in shades of the page colour {off('RUL-144')}
        </label>
        <div className="group-legend">
          {Object.values(GROUPS).map((g) => (
            <span key={g.id} className="group-chip" style={{ ['--hue' as string]: String(th.hue ?? th.groups?.[g.id]?.[0] ?? g.hue), ['--sat' as string]: `${Math.round((th.sat ?? th.groups?.[g.id]?.[1] ?? g.sat) * (th.satScale ?? 1))}%` }}>
              {g.name}
            </span>
          ))}
        </div>
      </div>

      <div className="card">
        <h2>Top ribbon and patient screens</h2>
        <div className="field-label">Pin screens on your top ribbon {off('RUL-149')}</div>
        <p className="muted small">Tick the screens you use most. The others go under "More". Nothing ticked = every screen shows.</p>
        <div className="chips">
          {links.map((l) => {
            const pinned = p.pinned.includes(l.to);
            return (
              <label key={l.to} className={`chip ${pinned ? 'on' : ''}`}>
                <input type="checkbox" checked={pinned} onChange={() => setDisplay({ pinned: pinned ? p.pinned.filter((x) => x !== l.to) : [...p.pinned, l.to] })} />
                {l.label}
              </label>
            );
          })}
        </div>
        <label className="check">
          <input type="checkbox" checked={p.badges} onChange={(e) => setDisplay({ badges: e.target.checked })} />
          Count badges on the ribbon: patients waiting, visits to bill and bills unpaid {off('RUL-150')}
        </label>
        <label className="check">
          <input type="checkbox" checked={p.patientTabs} onChange={(e) => setDisplay({ patientTabs: e.target.checked })} />
          Keep the last three patients open as tabs under the ribbon {off('RUL-151')}
        </label>
        <label className="check">
          <input type="checkbox" checked={p.compactScroll} onChange={(e) => setDisplay({ compactScroll: e.target.checked })} />
          Patient ribbon shrinks to one thin line when the page scrolls {off('RUL-152')}
        </label>
        <label className="check">
          <input type="checkbox" checked={p.queueBox} onChange={(e) => setDisplay({ queueBox: e.target.checked })} />
          Queue side box on patient screens and the case paper (seen patients dull, waiting bright) {off('RUL-154')} {off('RUL-155')}
        </label>
        <p className="muted small">
          Focus mode: <kbd>Ctrl</kbd> + <kbd>Shift</kbd> + <kbd>F</kbd> hides the ribbons and every section but the one you are filling; the same keys bring them back. {off('RUL-153')}
        </p>
      </div>

      <div className="card">
        <h2>Day and night</h2>
        {off('RUL-147')}
        <div className="row wrap">
          {DAY_NIGHT.map((d) => (
            <label key={d.id} className="check" title={d.note}>
              <input type="radio" name="day-night" checked={p.dayNight === d.id} onChange={() => setDisplay({ dayNight: d.id })} />
              <b>{d.name}</b> <span className="muted small">{d.note}</span>
            </label>
          ))}
        </div>
        <div className="row wrap">
          <label>
            Night from
            <input type="time" value={p.nightFrom} disabled={p.dayNight !== 'clock'} onChange={(e) => setDisplay({ nightFrom: e.target.value || '19:00' })} />
          </label>
          <label>
            Day from
            <input type="time" value={p.dayFrom} disabled={p.dayNight !== 'clock'} onChange={(e) => setDisplay({ dayFrom: e.target.value || '07:00' })} />
          </label>
          <label>
            Night theme
            <select value={p.nightTheme} onChange={(e) => setDisplay({ nightTheme: e.target.value as typeof p.nightTheme })}>
              {THEMES.filter((t) => t.dark).map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
          </label>
        </div>
        <p className="muted small">
          <kbd>Ctrl</kbd> + <kbd>Alt</kbd> + <kbd>N</kbd> flips day and night at once, on any screen (not while the cursor is in a box). It goes back at sign-out.
        </p>
      </div>

      <div className="card">
        <h2>This computer's desk</h2>
        {off('RUL-145')}
        <p className="muted small">The desk name and its colour show at the left of the top ribbon, so whoever signs in on a shared PC sees where they are. Kept on this computer for everyone.</p>
        <div className="row wrap">
          {DESKS.map((d) => (
            <button key={d.id || 'none'} className={`desk-pick ${desk === d.id ? 'on' : ''}`} style={d.hue >= 0 ? { ['--desk-hue' as string]: String(d.hue) } : undefined} onClick={() => setDesk(d.id)}>
              {d.name}
            </button>
          ))}
        </div>
        <p className="muted small">Branch tint: once branches are set up (Organisation setup), the branch name joins the desk name.</p>
      </div>

      <div className="card">
        <h2>Practice mode ribbon</h2>
        {off('RUL-148')}
        <p className="muted small">In practice (training) mode the top ribbon turns striped with "PRACTICE MODE", so training entries are never taken for real patients.</p>
        <button onClick={() => setPracticePreview(!preview)}>{preview ? 'Stop the preview' : 'Show how it looks'}</button>
      </div>

      <div className="card">
        <h2>Bright font colour (dark themes)</h2>
        {!th.dark && <p className="muted small">Pick a dark theme above to use these.</p>}
        <fieldset className="fx-scope" disabled={!th.dark}>
          <legend className="muted small">Where</legend>
          {FONT_SCOPES.map((s) => (
            <label key={s.id} className="check">
              <input type="radio" name="fx-scope" checked={p.fontScope === s.id} onChange={() => setDisplay({ fontScope: s.id })} />
              <b>{s.name}</b> <span className="muted small">{s.note}</span>
            </label>
          ))}
        </fieldset>
        <fieldset className="fx-colours" disabled={!th.dark || p.fontScope === 'off'}>
          <legend className="muted small">Colour</legend>
          {FONT_COLOURS.map((c) => (
            <button key={c.id} className={`fx-colour ${p.fontColour === c.id ? 'on' : ''}`} onClick={() => setDisplay({ fontColour: c.id })} aria-pressed={p.fontColour === c.id}>
              <i style={{ background: c.hex }} /> {c.name}
            </button>
          ))}
        </fieldset>
      </div>
    </div>
  );
}

function Swatches({ t }: { t: Theme }) {
  const gs = Object.values(GROUPS).slice(0, 5);
  return (
    <span className={`swatches ${t.dark ? 'dark' : ''}`}>
      {gs.map((g) => {
        const hue = t.hue ?? t.groups?.[g.id]?.[0] ?? g.hue;
        const sat = Math.round((t.sat ?? t.groups?.[g.id]?.[1] ?? g.sat) * (t.satScale ?? 1));
        return <i key={g.id} style={{ background: `hsl(${hue} ${sat}% ${t.dark ? 30 : 36}%)` }} />;
      })}
    </span>
  );
}
