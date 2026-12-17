import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { TREND_BY_CODE } from '@avc/shared';
import { api, errorText } from '../api';
import type { ActiveDx, History, HistoryFlag } from './hooks';
import { useRules } from '../lists';

const short = (d: string) => {
  const [y, m, dd] = d.split('-');
  return `${dd}/${m}/${y!.slice(2)}`;
};

const nameOf = (param: string) => TREND_BY_CODE.get(param)?.name.replace(/ \(LogMAR\)$/, '') ?? param;

function FlagChip({ f, onClick }: { f: HistoryFlag; onClick: () => void }) {
  const arrow = f.direction === 'up' ? '▲' : f.direction === 'down' ? '▼' : '';
  return (
    <button className={`hdr-chip ${f.abnormal && !f.cleared ? 'bad' : ''}`} onClick={onClick} title={`${nameOf(f.param)}${f.why ? `: ${f.why}` : ''}${f.cleared ? ` (cleared: ${f.cleared.note})` : ''}`}>
      {nameOf(f.param)} {f.eye ?? ''} <b>{f.text}</b> <span className="muted">({short(f.date)})</span>
      {f.change && (
        <span className={`chg ${f.trend ?? ''}`}>
          {' '}
          {arrow}
          {f.change}
        </span>
      )}
    </button>
  );
}

function DxChip({ d, onClick }: { d: ActiveDx; onClick: () => void }) {
  return (
    <button className="hdr-chip dx" onClick={onClick} title={`Since ${short(d.since)}${d.icd ? `, ICD-10 ${d.icd}` : ''}${d.gradeBefore ? `; before: ${d.gradeBefore.label} (${short(d.gradeBefore.date)})` : ''}`}>
      {d.eye && d.eye !== 'BE' ? `${d.eye} ` : d.eye === 'BE' ? 'BE ' : ''}
      {d.label}
      {d.grade && (
        <>
          {' '}
          <b>{d.grade.label}</b>
        </>
      )}{' '}
      <span className="muted">since {d.since.slice(5, 7)}/{d.since.slice(2, 4)}</span>
    </button>
  );
}

/**
 * Patient header strip (HDR, M3): active diagnoses with grade, abnormal values in red with date
 * and change, pending items, alerts and the last visit. Built from the record and carried to every
 * visit. The most important items show first; "+N more" opens the full list on hover or tap.
 */
export function HeaderStrip({ patientId, h, canClear, onChanged }: { patientId: string; h: History; canClear: boolean; onChanged: () => void }) {
  const nav = useNavigate();
  const [more, setMore] = useState(false);
  // the allergy is in the red banner above when RUL-038 is on
  const banner = useRules().on('RUL-038', true);
  const alerts = banner ? h.alerts.filter((a) => !a.startsWith('Allergy:')) : h.alerts;
  const trend = (param?: string) => nav(`/patients/${patientId}/history?tab=trends${param ? `&param=${param}` : ''}`);
  const flags = [...h.flags].sort((a, b) => Number(b.abnormal && !b.cleared) - Number(a.abnormal && !a.cleared) || b.date.localeCompare(a.date));
  const bad = flags.filter((f) => f.abnormal && !f.cleared);
  const shownDx = h.diagnoses.slice(0, 3);
  const shownFlags = bad.slice(0, 4);
  const hidden = h.diagnoses.length - shownDx.length + flags.length - shownFlags.length;
  if (!h.diagnoses.length && !flags.length && !h.pending.length && !alerts.length && !h.lastVisit) return null;
  return (
    <div className="hdr-strip">
      {alerts.map((a) => (
        <span key={a} className="hdr-chip alert">
          ⚠ {a}
        </span>
      ))}
      {shownDx.map((d) => (
        <DxChip key={d.key} d={d} onClick={() => trend()} />
      ))}
      {shownFlags.map((f) => (
        <FlagChip key={f.key} f={f} onClick={() => trend(f.param)} />
      ))}
      {hidden > 0 && (
        <span className="hdr-more" onMouseEnter={() => setMore(true)} onMouseLeave={() => setMore(false)}>
          <button className="hdr-chip" onClick={() => setMore(!more)}>
            {shownDx.length || shownFlags.length ? `+${hidden} more` : `${hidden} recorded values`}
          </button>
          {more && <MoreList patientId={patientId} h={h} flags={flags} canClear={canClear} onChanged={onChanged} onTrend={trend} />}
        </span>
      )}
      {h.pending.map((p) => (
        <span key={p} className={`hdr-chip pending ${/overdue/.test(p) ? 'bad' : ''}`}>
          ⏳ {p}
        </span>
      ))}
      {h.lastVisit && (
        <span className="hdr-last muted small">
          Last: {short(h.lastVisit.date)}
          {h.lastVisit.doctor ? `, ${/^dr\b/i.test(h.lastVisit.doctor) ? '' : 'Dr '}${h.lastVisit.doctor}` : ''}
          {h.lastVisit.diagnoses.length ? `, ${h.lastVisit.diagnoses.slice(0, 2).join('; ')}` : ''}
          {h.lastVisit.plan.length ? `, ${h.lastVisit.plan.slice(0, 2).join('; ')}` : ''}
        </span>
      )}
      <button className="link small" onClick={() => nav(`/patients/${patientId}/history`)}>
        history and trends
      </button>
    </div>
  );
}

function MoreList({ patientId, h, flags, canClear, onChanged, onTrend }: { patientId: string; h: History; flags: HistoryFlag[]; canClear: boolean; onChanged: () => void; onTrend: (p?: string) => void }) {
  const [clearing, setClearing] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [err, setErr] = useState('');
  const clear = async (key: string) => {
    try {
      await api(`/api/patients/${patientId}/header-note`, { body: { key, note } });
      setClearing(null);
      setNote('');
      onChanged();
    } catch (e) {
      setErr(errorText(e));
    }
  };
  return (
    <div className="hdr-dropdown">
      {h.diagnoses.length > 0 && <div className="field-label">Diagnoses</div>}
      {h.diagnoses.map((d) => (
        <div key={d.key} className="hdr-row">
          <DxChip d={d} onClick={() => onTrend()} />
          {d.gradeBefore && (
            <span className="muted small">
              before: {d.gradeBefore.label} ({short(d.gradeBefore.date)})
            </span>
          )}
        </div>
      ))}
      <div className="field-label">Values</div>
      {flags.map((f) => (
        <div key={f.key} className="hdr-row">
          <FlagChip f={f} onClick={() => onTrend(f.param)} />
          {f.why && <span className="muted small">{f.why}</span>}
          {f.cleared && <span className="muted small">cleared: {f.cleared.note}</span>}
          {canClear && f.abnormal && !f.cleared && (clearing === f.key ? (
            <span className="row tight">
              <input autoFocus value={note} placeholder="note (needed)" onChange={(e) => setNote(e.target.value)} />
              <button className="small" disabled={note.trim().length < 2} onClick={() => clear(f.key)}>
                Clear
              </button>
            </span>
          ) : (
            <button className="link small" onClick={() => setClearing(f.key)}>
              clear with a note
            </button>
          ))}
        </div>
      ))}
      {err && <div className="error small">{err}</div>}
    </div>
  );
}
