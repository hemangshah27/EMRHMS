import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { api, errorText } from '../api';
import { F_KEYS, SHORT } from '../keys';
import { useKeys } from '../KeyLayer';
import { nameOfCode } from '../screens';
import { ApprovePinCard } from '../clinical/Money';

/**
 * Z7 My function keys: each user picks what F1 to F12 do for them. Blank = the key keeps its usual
 * browser use. Clinic defaults come from CORE "Function keys" (FNK codes).
 */
export function KeysPage() {
  const qc = useQueryClient();
  const k = useKeys();
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState('');
  useEffect(() => {
    if (k.data) setDraft(k.data.keys);
  }, [k.data]);
  if (!k.data) return <div className="muted">…</div>;
  const save = async (keys: Record<string, string>) => {
    setMsg('');
    try {
      await api('/api/keys', { method: 'PUT', body: { keys } });
      await qc.invalidateQueries({ queryKey: ['keys'] });
      setMsg('Saved. The keys work at once on every screen.');
    } catch (e) {
      setMsg(errorText(e));
    }
  };
  const used = (action: string, except: string) => F_KEYS.find((f) => f !== except && draft[f] === action);
  return (
    <div>
    <div className="split wide-left">
      <form
        className="card"
        data-enter-next
        onSubmit={(e) => {
          e.preventDefault();
          void save(draft);
        }}
      >
        <h2>My function keys</h2>
        <p className="muted">
          {k.data.own ? 'You use your own keys.' : 'You use the clinic defaults.'} Point at a box and turn the mouse wheel to choose; blank keeps the key's usual use
          (F5 reloads the page, F11 full screen, F12 developer tools).
        </p>
        <table className="data keys-table">
          <tbody>
            {F_KEYS.map((f) => (
              <tr key={f}>
                <td>
                  <kbd>{f}</kbd>
                </td>
                <td>
                  <select value={draft[f] ?? ''} onChange={(e) => setDraft({ ...draft, [f]: e.target.value })} aria-label={f}>
                    <option value="">(usual use)</option>
                    {k.data!.actions.map((a) => (
                      <option key={a.code} value={a.action}>
                        {a.label}
                      </option>
                    ))}
                  </select>
                  {draft[f] && used(draft[f]!, f) && <span className="muted small"> also on {used(draft[f]!, f)}</span>}
                </td>
                <td className="muted small">{k.data!.defaults[f] ? `default: ${SHORT[k.data!.defaults[f]!] ?? k.data!.defaults[f]}` : ''}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="row">
          <button className="primary">Save my keys</button>
          <button type="button" onClick={() => (setDraft(k.data!.defaults), void save({}))}>
            Back to clinic defaults
          </button>
        </div>
        {msg && <p className="muted">{msg}</p>}
      </form>
      <div className="card">
        <h3>How the keys work</h3>
        <ul className="small">
          <li>
            <strong>Selected patient:</strong> click or Tab to a patient in the queue or the patient list, or open their page, case paper or bill. The name shows
            in the key line at the bottom.
          </li>
          <li>
            <strong>Bill paid · save · message:</strong> on a new bill it takes the whole amount as paid, saves the bill and opens WhatsApp with the follow-up date
            filled in. On a saved bill it takes what is still due. You press Send in WhatsApp; the software sends nothing by itself.
          </li>
          <li>
            <strong>Alt keys:</strong> Alt + the underlined letter in the top bar opens that screen (Alt + Q queue, Alt + P patients ...). On the case paper, Alt + 1
            to 9 jumps to a section.
          </li>
        </ul>
        <h3>Alt letters</h3>
        <table className="data small">
          <tbody>
            {Object.entries(k.data.alt).map(([code, letter]) => (
              <tr key={code}>
                <td>
                  <kbd>Alt</kbd> + <kbd>{letter}</kbd>
                </td>
                <td>
                  <span className="code">{code}</span> {nameOfCode(code)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
      <ApprovePinCard />
    </div>
  );
}
