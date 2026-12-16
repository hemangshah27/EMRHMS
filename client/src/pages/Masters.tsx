import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { SECTION, type SessionUser } from '@avc/shared';
import { api, errorText, fmtDate } from '../api';
import { canEdit } from '../App';

type Status = {
  pack: { version: string; loadedAt: string; builtAt: string; changes: Record<string, unknown> } | null;
  gate: { passed: boolean; checkedCodes: number; errors: number; warnings: number; databaseMatchesPack: boolean } | null;
  counts: { pack: Record<string, number>; database: Record<string, number> | null };
};
type Module = { code: string; layer: string; name: string; phase: string; enabled: boolean; options: number; rows: number; covers: string | null };
type Sheet = { module: string; sheet: string; code_column: string | null; rows: number };
type Items = { headers: string[]; codeColumn: string | null; total: number; items: { rowNo: number; code: string | null; data: Record<string, unknown> }[] };

export function MastersPage({ me }: { me: SessionUser }) {
  const qc = useQueryClient();
  const status = useQuery({ queryKey: ['masters', 'status'], queryFn: () => api<Status>('/api/masters/status') });
  const modules = useQuery({ queryKey: ['masters', 'modules'], queryFn: () => api<{ modules: Module[] }>('/api/masters/modules') });
  const [mod, setMod] = useState<string>('CORE');
  const [sheet, setSheet] = useState<string>('');
  const [q, setQ] = useState('');
  const [code, setCode] = useState('');
  const [msg, setMsg] = useState('');
  const sheets = useQuery({ queryKey: ['masters', 'sheets', mod], queryFn: () => api<{ sheets: Sheet[] }>(`/api/masters/sheets?module=${mod}`) });
  const items = useQuery({
    queryKey: ['masters', 'items', mod, sheet, q],
    enabled: Boolean(sheet),
    queryFn: () => api<Items>(`/api/masters/items?module=${encodeURIComponent(mod)}&sheet=${encodeURIComponent(sheet)}&q=${encodeURIComponent(q)}&limit=200`),
  });
  const lookup = useQuery({
    queryKey: ['masters', 'code', code],
    enabled: false,
    queryFn: () => api<{ items: { module: string; sheet: string; data: Record<string, unknown> }[]; codeMap: unknown[] }>(`/api/masters/code/${encodeURIComponent(code)}`),
  });
  const reload = useMutation({
    mutationFn: () => api<{ version: string }>('/api/masters/reload', { method: 'POST' }),
    onSuccess: (r) => (setMsg(`Reloaded ${r.version}`), qc.invalidateQueries({ queryKey: ['masters'] })),
    onError: (e) => setMsg(errorText(e)),
  });
  const toggle = useMutation({
    mutationFn: (m: Module) => api(`/api/masters/modules/${m.code}`, { method: 'PUT', body: { enabled: !m.enabled } }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['masters', 'modules'] }),
    onError: (e) => setMsg(errorText(e)),
  });
  const s = status.data;

  return (
    <div>
      <div className="card">
        <div className="row between">
          <h2>Master pack</h2>
          {canEdit(me, SECTION.masters) && <button onClick={() => reload.mutate()}>Reload from master files</button>}
        </div>
        {s?.gate && (
          <p className={s.gate.passed ? 'ok' : 'error'}>
            {s.gate.passed
              ? `✓ Gate passed: all ${s.gate.checkedCodes.toLocaleString('en-IN')} codes in the module index were found in the module files, and the database holds exactly what was checked.`
              : `✗ Gate failed: ${s.gate.errors} problems`}
          </p>
        )}
        <p className="muted">
          {s?.pack ? `Version ${s.pack.version}, loaded ${fmtDate(s.pack.loadedAt)}` : 'No masters loaded yet'} {msg && `· ${msg}`}
        </p>
      </div>

      <div className="card">
        <h2>Modules</h2>
        <table className="data">
          <thead>
            <tr>
              <th>Code</th>
              <th>Module</th>
              <th>Layer</th>
              <th>Phase</th>
              <th>Rows</th>
              <th>Options</th>
              <th>On here</th>
            </tr>
          </thead>
          <tbody>
            {modules.data?.modules.map((m) => (
              <tr key={m.code} className={m.code === mod ? 'active' : ''} onClick={() => (setMod(m.code), setSheet(''))}>
                <td className="code">{m.code}</td>
                <td title={m.covers ?? ''}>{m.name}</td>
                <td>{m.layer}</td>
                <td>{m.phase}</td>
                <td>{m.rows.toLocaleString('en-IN')}</td>
                <td>{m.options.toLocaleString('en-IN')}</td>
                <td onClick={(e) => e.stopPropagation()}>
                  <input type="checkbox" checked={m.enabled} disabled={m.code === 'CORE' || !canEdit(me, SECTION.settings)} onChange={() => toggle.mutate(m)} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="card">
        <div className="row wrap">
          <h2>Browse {mod}</h2>
          <select value={sheet} onChange={(e) => setSheet(e.target.value)}>
            <option value="">Pick a sheet…</option>
            {sheets.data?.sheets.map((x) => (
              <option key={x.sheet} value={x.sheet}>
                {x.sheet} ({x.rows})
              </option>
            ))}
          </select>
          <input placeholder="Search" value={q} onChange={(e) => setQ(e.target.value)} />
          <span className="spacer" />
          <input placeholder="Find a code, e.g. VIS-02-034" value={code} onChange={(e) => setCode(e.target.value)} />
          <button disabled={!code} onClick={() => lookup.refetch()}>
            Find
          </button>
        </div>
        {lookup.data && (
          <div className="banner">
            {lookup.data.items.length === 0
              ? 'Not found.'
              : lookup.data.items.map((i, n) => (
                  <div key={n}>
                    <strong>{i.module}</strong> / {i.sheet}: {Object.values(i.data).filter(Boolean).slice(0, 6).join(' · ')}
                  </div>
                ))}
          </div>
        )}
        {items.data && (
          <>
            <p className="muted">{items.data.total.toLocaleString('en-IN')} rows{items.data.total > 200 ? ' (first 200 shown; search to narrow)' : ''}</p>
            <div className="scroll">
              <table className="data small">
                <thead>
                  <tr>
                    {items.data.headers.map((h) => (
                      <th key={h}>{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {items.data.items.map((r) => (
                    <tr key={r.rowNo}>
                      {items.data!.headers.map((h) => (
                        <td key={h} className={h === items.data!.codeColumn ? 'code' : ''}>
                          {String(r.data[h] ?? '')}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
