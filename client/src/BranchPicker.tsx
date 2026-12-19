import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { SessionUser } from '@avc/shared';
import { api } from './api';

/**
 * Top bar branch (Z1, RUL-131): the owner picks which branch this session works in; everyone else sees their
 * branch name. Hidden while there is only one branch.
 */
export function BranchPicker({ user }: { user: SessionUser }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['branches'], queryFn: () => api<{ branches: { id: string; name: string; code: string | null }[]; current: string }>('/api/branches'), staleTime: 5 * 60_000 });
  const list = q.data?.branches ?? [];
  if (!user.allBranches) {
    const b = list.find((x) => x.id === user.branchId);
    return b && list.length ? <span className="branch-tag" title="Your branch">{b.code ?? b.name}</span> : null;
  }
  if (list.length < 2) return null;
  const pick = async (id: string) => {
    await api('/api/auth/branch', { body: { branchId: id } });
    // every screen reloads for the new branch
    await qc.invalidateQueries();
  };
  return (
    <select className="branch-pick" value={user.branchId} onChange={(e) => void pick(e.target.value)} title="Branch you are working in (owner)">
      {list.map((b) => (
        <option key={b.id} value={b.id}>
          {b.code ? `${b.code} · ` : ''}
          {b.name}
        </option>
      ))}
    </select>
  );
}
