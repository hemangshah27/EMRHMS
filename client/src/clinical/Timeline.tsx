import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api, errorText } from '../api';
import { useAreas } from '../lists';

/** Where a visit is now (from GET /api/queue's timeline). */
export type Timeline = {
  area: string | null;
  areaSince: string | null;
  waitingSince: string | null;
  done: string[];
};

/** Minutes since a time, re-drawn every 30 seconds. */
export function useMinutesSince(iso: string | null) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(t);
  }, []);
  return iso ? Math.max(0, Math.floor((now - new Date(iso).getTime()) / 60000)) : null;
}

export const fmtMin = (m: number | null | undefined) => (m == null ? '—' : m >= 60 ? `${Math.floor(m / 60)} h ${Math.round(m % 60)} min` : `${Math.round(m)} min`);

/**
 * RPT-32 waiting badge: minutes the patient has been waiting since arrival or since leaving the last area;
 * amber and red after the clinic's limits (Settings > Rules RUL-011, RUL-012). In an area, shows the time there.
 */
export function WaitBadge({ arrived, timeline, active }: { arrived: string; timeline: Timeline; active: boolean }) {
  const areas = useAreas();
  const inArea = !!timeline.area;
  const mins = useMinutesSince(active ? (inArea ? timeline.areaSince : (timeline.waitingSince ?? arrived)) : null);
  if (mins == null) return null;
  if (inArea) {
    const name = areas.data?.areas.find((a) => a.code === timeline.area)?.name ?? timeline.area;
    return (
      <span className="wait-badge in-area" title={`At ${name} for ${mins} min`}>
        {mins} min
      </span>
    );
  }
  const amber = areas.data?.waitAmber ?? 20;
  const red = areas.data?.waitRed ?? 40;
  const cls = mins >= red ? 'red' : mins >= amber ? 'amber' : '';
  return (
    <span className={`wait-badge ${cls}`} title={`Waiting ${mins} min (amber after ${amber}, red after ${red}; Settings > Rules)`}>
      waiting {mins} min
    </span>
  );
}

/**
 * "Now at": the area the patient is in. Picking an area ends the time at the last one and starts the new one;
 * "Waiting" ends it. Call in, Complete and the bill screen move the patient by themselves.
 */
export function AreaSelect({ visitId, area, canEdit, onMoved }: { visitId: string; area: string | null; canEdit: boolean; onMoved?: () => void }) {
  const areas = useAreas();
  const qc = useQueryClient();
  const [err, setErr] = useState('');
  const move = async (to: string) => {
    try {
      await api(`/api/visits/${visitId}/area`, { body: { area: to || null } });
      setErr('');
      void qc.invalidateQueries({ queryKey: ['queue'] });
      onMoved?.();
    } catch (e) {
      setErr(errorText(e));
    }
  };
  const list = areas.data?.areas ?? [];
  return (
    <span className="area-select">
      <select aria-label="Now at" value={area ?? ''} disabled={!canEdit} onChange={(e) => void move(e.target.value)} onClick={(e) => e.stopPropagation()}>
        <option value="">Waiting</option>
        {list.map((a) => (
          <option key={a.code} value={a.code}>
            {a.name}
          </option>
        ))}
        {area && !list.some((a) => a.code === area) && <option value={area}>{area}</option>}
      </select>
      {err && <span className="error small">{err}</span>}
    </span>
  );
}

/** Opening the bill screen for a visit starts the time at billing (ARE-07); saving the bill ends it. */
export function useStartArea(visitId: string | null, area: string) {
  useEffect(() => {
    if (!visitId) return;
    void api(`/api/visits/${visitId}/area`, { body: { area } }).catch(() => undefined);
  }, [visitId, area]);
}

/** RPT-35: a rough expected wait for a patient added now (Settings > Rules RUL-013). */
export function ExpectedWait() {
  const areas = useAreas();
  const on = areas.data?.expectedWait ?? false;
  const q = useQuery({
    queryKey: ['expected-wait'],
    enabled: on,
    refetchInterval: 60_000,
    queryFn: () =>
      api<{
        ahead: number;
        doctors: number;
        perPatientMin: number;
        fromTimings: boolean;
        expectedMin: number;
      }>('/api/queue/expected-wait'),
  });
  if (!on || !q.data) return null;
  const w = q.data;
  return (
    <span
      className="expected-wait"
      title={`${w.ahead} ahead × about ${w.perPatientMin} min with the doctor${w.doctors > 1 ? ` ÷ ${w.doctors} doctors` : ''}${w.fromTimings ? ' (last 30 days)' : ' (no timings yet: 10 min each)'}`}
    >
      Expected wait about {fmtMin(w.expectedMin)} · {w.ahead} ahead
    </span>
  );
}

/** "Now at" in the case paper header: the open area of this visit, changeable like the queue's. */
export function VisitArea({ visitId, canEdit }: { visitId: string; canEdit: boolean }) {
  const q = useQuery({
    queryKey: ['visit-areas', visitId],
    refetchInterval: 30_000,
    queryFn: () =>
      api<{
        arrived: string;
        stays: { area: string; startedAt: string; endedAt: string | null }[];
      }>(`/api/visits/${visitId}/areas`),
  });
  const open = q.data?.stays.filter((s) => !s.endedAt).at(-1)?.area ?? null;
  return <AreaSelect visitId={visitId} area={open} canEdit={canEdit} onMoved={() => void q.refetch()} />;
}
