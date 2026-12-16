import { Fragment, useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ACCESS_SECTIONS, SECTION, type SessionUser, type UserSummary, type Grant } from '@avc/shared';
import { api, errorText, fmtDate } from '../api';
import { canEdit } from '../App';

type Template = { code: string; name: string; grants: Grant[] };
type G = { section: string; view: boolean; edit: boolean };

function fullGrid(grants: G[]): G[] {
  return ACCESS_SECTIONS.map((s) => {
    const g = grants.find((x) => x.section === s.code);
    return { section: s.code, view: Boolean(g?.view || g?.edit), edit: Boolean(g?.edit) };
  });
}

/** The tick-box grid: View and Edit per section, grouped. Edit ticks View; unticking View unticks Edit. */
export function GrantGrid({ grants, onChange, readOnly }: { grants: G[]; onChange: (g: G[]) => void; readOnly?: boolean }) {
  const groups = [...new Set(ACCESS_SECTIONS.map((s) => s.group))];
  const toggle = (code: string, what: 'view' | 'edit', value: boolean) =>
    onChange(
      grants.map((g) =>
        g.section !== code ? g : what === 'edit' ? { ...g, edit: value, view: value || g.view } : { ...g, view: value, edit: value ? g.edit : false },
      ),
    );
  return (
    <table className="grid-table">
      <thead>
        <tr>
          <th>Section</th>
          <th>View</th>
          <th>Edit</th>
        </tr>
      </thead>
      <tbody>
        {groups.map((group) => (
          <Fragment key={group}>
            <tr className="group">
              <td colSpan={3}>{group}</td>
            </tr>
            {ACCESS_SECTIONS.filter((s) => s.group === group).map((s) => {
              const g = grants.find((x) => x.section === s.code)!;
              return (
                <tr key={s.code}>
                  <td>
                    {s.name} <span className="code">{s.code}</span>
                    {s.module !== 'CORE' && <span className="tag">{s.module}</span>}
                  </td>
                  <td>
                    <input type="checkbox" disabled={readOnly} checked={g.view} onChange={(e) => toggle(s.code, 'view', e.target.checked)} />
                  </td>
                  <td>
                    <input type="checkbox" disabled={readOnly} checked={g.edit} onChange={(e) => toggle(s.code, 'edit', e.target.checked)} />
                  </td>
                </tr>
              );
            })}
          </Fragment>
        ))}
      </tbody>
    </table>
  );
}

export function UsersPage({ me }: { me: SessionUser }) {
  const qc = useQueryClient();
  const editable = canEdit(me, SECTION.users);
  const users = useQuery({ queryKey: ['users'], queryFn: () => api<{ users: UserSummary[] }>('/api/users') });
  const templates = useQuery({ queryKey: ['templates'], queryFn: () => api<{ templates: Template[] }>('/api/access/templates') });
  const [selected, setSelected] = useState<string | 'new' | null>(null);
  const sel = users.data?.users.find((u) => u.id === selected);

  return (
    <div className="split">
      <div className="card">
        <div className="row between">
          <h2>Users</h2>
          {editable && <button onClick={() => setSelected('new')}>Add user</button>}
        </div>
        <ul className="list">
          {users.data?.users.map((u) => (
            <li key={u.id} className={u.id === selected ? 'active' : ''} onClick={() => setSelected(u.id)}>
              <strong>{u.displayName}</strong> <span className="muted">{u.username}</span>
              {!u.active && <span className="tag">inactive</span>}
            </li>
          ))}
        </ul>
      </div>
      <div className="card grow">
        {selected === 'new' && editable && (
          <NewUser templates={templates.data?.templates ?? []} onDone={(id) => (qc.invalidateQueries({ queryKey: ['users'] }), setSelected(id))} />
        )}
        {sel && <EditUser key={sel.id} user={sel} me={me} editable={editable} templates={templates.data?.templates ?? []} />}
        {!selected && <p className="muted">Pick a user to see and change their tick boxes.</p>}
      </div>
    </div>
  );
}

function TemplateButtons({ templates, onPick }: { templates: Template[]; onPick: (g: G[]) => void }) {
  return (
    <div className="row wrap">
      <span className="muted">Fill from a template:</span>
      {templates.map((t) => (
        <button key={t.code} type="button" onClick={() => onPick(fullGrid(t.grants))}>
          {t.name}
        </button>
      ))}
    </div>
  );
}

function NewUser({ templates, onDone }: { templates: Template[]; onDone: (id: string) => void }) {
  const [f, setF] = useState({ displayName: '', username: '', password: '', language: 'en' });
  const [grants, setGrants] = useState<G[]>(fullGrid([]));
  const [err, setErr] = useState('');
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const r = await api<{ user: UserSummary }>('/api/users', { body: { ...f, grants } });
      onDone(r.user.id);
    } catch (e) {
      setErr(errorText(e));
    }
  };
  return (
    <form onSubmit={submit}>
      <h2>Add user</h2>
      <div className="row wrap">
        <label>
          Full name
          <input required value={f.displayName} onChange={(e) => setF({ ...f, displayName: e.target.value })} />
        </label>
        <label>
          Username
          <input required value={f.username} onChange={(e) => setF({ ...f, username: e.target.value })} />
        </label>
        <label>
          Password
          <input required type="password" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} autoComplete="new-password" />
        </label>
        <label>
          Screen language
          <select value={f.language} onChange={(e) => setF({ ...f, language: e.target.value })}>
            <option value="en">English</option>
            <option value="hi">Hindi</option>
            <option value="gu">Gujarati</option>
          </select>
        </label>
      </div>
      <TemplateButtons templates={templates} onPick={setGrants} />
      <GrantGrid grants={grants} onChange={setGrants} />
      {err && <p className="error">{err}</p>}
      <button className="primary">Create user</button>
    </form>
  );
}

function EditUser({ user, me, editable, templates }: { user: UserSummary; me: SessionUser; editable: boolean; templates: Template[] }) {
  const qc = useQueryClient();
  const [grants, setGrants] = useState<G[]>(fullGrid(user.grants));
  const [password, setPassword] = useState('');
  const [msg, setMsg] = useState('');
  useEffect(() => setGrants(fullGrid(user.grants)), [user]);
  const done = (m: string) => {
    setMsg(m);
    void qc.invalidateQueries({ queryKey: ['users'] });
    if (user.id === me.id) void qc.invalidateQueries({ queryKey: ['me'] });
  };
  const save = useMutation({
    mutationFn: () => api(`/api/users/${user.id}/grants`, { method: 'PUT', body: { grants } }),
    onSuccess: () => done('Tick boxes saved.'),
    onError: (e) => setMsg(errorText(e)),
  });
  const patch = useMutation({
    mutationFn: (body: object) => api(`/api/users/${user.id}`, { method: 'PATCH', body }),
    onSuccess: () => (setPassword(''), done('Saved.')),
    onError: (e) => setMsg(errorText(e)),
  });
  return (
    <div>
      <div className="row between">
        <h2>{user.displayName}</h2>
        <span className="muted">
          {user.username} · added {fmtDate(user.createdAt)}
        </span>
      </div>
      {editable && (
        <div className="row wrap">
          <button onClick={() => patch.mutate({ active: !user.active })}>{user.active ? 'Make inactive' : 'Make active again'}</button>
          <input type="password" placeholder="New password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" />
          <button disabled={password.length < 8} onClick={() => patch.mutate({ password })}>
            Set password
          </button>
        </div>
      )}
      {editable && <TemplateButtons templates={templates} onPick={setGrants} />}
      <GrantGrid grants={grants} onChange={setGrants} readOnly={!editable} />
      {editable && (
        <button className="primary" onClick={() => save.mutate()}>
          Save tick boxes
        </button>
      )}
      {msg && <p className="muted">{msg}</p>}
    </div>
  );
}
