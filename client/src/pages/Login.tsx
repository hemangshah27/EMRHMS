import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { api, errorText, setWorkstation, workstation } from '../api';

export function LoginPage() {
  const qc = useQueryClient();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [pc, setPc] = useState(workstation());
  const [err, setErr] = useState('');
  const [note] = useState(() => {
    const n = sessionStorage.getItem('avc.loginNote');
    sessionStorage.removeItem('avc.loginNote');
    return n;
  });

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr('');
    try {
      if (pc) setWorkstation(pc);
      await api('/api/auth/login', { body: { username, password } });
      await qc.invalidateQueries();
    } catch (e) {
      setErr(errorText(e));
    }
  };

  return (
    <form className="card narrow" onSubmit={submit}>
      <h1>AVC EMR</h1>
      {note && <p className="banner">{note}</p>}
      <label>
        Username
        <input autoFocus required value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="username" />
      </label>
      <label>
        Password
        <input required type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" />
      </label>
      {!workstation() && (
        <label>
          Name of this PC (for example RECEPTION-1)
          <input required value={pc} onChange={(e) => setPc(e.target.value)} />
        </label>
      )}
      {err && <p className="error">{err}</p>}
      <button className="primary">Sign in</button>
    </form>
  );
}
