import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { api, errorText, setWorkstation, workstation } from '../api';

export function SetupPage() {
  const qc = useQueryClient();
  const [f, setF] = useState({
    organisationName: '',
    organisationCode: '',
    branchName: 'Main',
    displayName: '',
    username: 'admin',
    password: '',
    password2: '',
    pc: workstation() || 'SERVER',
  });
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [key, setKey] = useState<{ recoveryKey: string | null; recoveryKeyNote: string } | null>(null);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value });

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr('');
    if (f.password !== f.password2) return setErr('The two passwords are not the same');
    setBusy(true);
    try {
      setWorkstation(f.pc);
      const r = await api<{ recoveryKey: string | null; recoveryKeyNote: string }>('/api/setup', {
        body: {
          organisationName: f.organisationName,
          organisationCode: f.organisationCode,
          branchName: f.branchName,
          admin: { username: f.username, displayName: f.displayName, password: f.password },
        },
      });
      setKey(r);
    } catch (e) {
      setErr(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  if (key) {
    return (
      <div className="card narrow">
        <h1>Setup done</h1>
        {key.recoveryKey ? (
          <>
            <p>
              <strong>Backup recovery key.</strong> {key.recoveryKeyNote}
            </p>
            <pre className="recovery">{key.recoveryKey}</pre>
            <div className="row">
              <button onClick={() => window.print()}>Print this page</button>
              <button className="primary" onClick={() => qc.invalidateQueries()}>
                I have kept it safe, continue
              </button>
            </div>
          </>
        ) : (
          <>
            <p>{key.recoveryKeyNote}</p>
            <button className="primary" onClick={() => qc.invalidateQueries()}>
              Continue
            </button>
          </>
        )}
      </div>
    );
  }

  return (
    <form className="card narrow" onSubmit={submit}>
      <h1>Welcome to AVC EMR</h1>
      <p className="muted">First-time setup of this server. This is done once.</p>
      <h3>Clinic</h3>
      <label>
        Clinic or hospital name
        <input required value={f.organisationName} onChange={set('organisationName')} />
      </label>
      <label>
        Short code for patient IDs (2 to 6 letters, e.g. AVC)
        <input required autoComplete="off" spellCheck={false} value={f.organisationCode} onChange={set('organisationCode')} maxLength={6} />
      </label>
      <label>
        Branch name
        <input required value={f.branchName} onChange={set('branchName')} />
      </label>
      <h3>First admin user</h3>
      <label>
        Full name
        <input required value={f.displayName} onChange={set('displayName')} />
      </label>
      <label>
        Username
        <input required value={f.username} onChange={set('username')} autoComplete="username" />
      </label>
      <label>
        Password (at least 8 characters)
        <input required type="password" value={f.password} onChange={set('password')} autoComplete="new-password" />
      </label>
      <label>
        Password again
        <input required type="password" value={f.password2} onChange={set('password2')} autoComplete="new-password" />
      </label>
      <label>
        Name of this PC (shown in the activity log)
        <input required value={f.pc} onChange={set('pc')} />
      </label>
      {err && <p className="error">{err}</p>}
      <button className="primary" disabled={busy}>
        {busy ? 'Setting up…' : 'Finish setup'}
      </button>
    </form>
  );
}
