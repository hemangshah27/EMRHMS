import { and, asc, eq, isNull, sql } from 'drizzle-orm';
import type { DbOrTx } from '../db/index.js';
import { masterItem, visitArea } from '../db/schema.js';
import { enabledModules } from '../routes/lists.js';

/**
 * Patient timeline (Dec 2026). Areas come from CORE "Patient areas" (ARE codes); an area shows only when its
 * module is switched on, so a new module plugs in by adding a row to the masters.
 */
export type Area = { code: string; key: string; name: string; module: string };

export const AREA = {
  reception: 'ARE-01',
  optometry: 'ARE-02',
  doctor: 'ARE-05',
  billing: 'ARE-07',
} as const;

export async function allAreas(db: DbOrTx): Promise<Area[]> {
  const rows = await db
    .select({ code: masterItem.code, data: masterItem.data })
    .from(masterItem)
    .where(and(eq(masterItem.module, 'CORE'), eq(masterItem.sheet, 'Patient areas')))
    .orderBy(asc(masterItem.rowNo));
  return rows.map((r) => {
    const d = r.data as Record<string, unknown>;
    return {
      code: r.code!,
      key: String(d['Area key'] ?? ''),
      name: String(d['Area'] ?? r.code),
      module: String(d['Module'] ?? 'CORE'),
    };
  });
}

/** Areas of the modules switched on here. */
export async function areaList(db: DbOrTx): Promise<Area[]> {
  const mods = new Set(await enabledModules(db));
  return (await allAreas(db)).filter((a) => mods.has(a.module));
}

/**
 * Move a visit to an area: every open stay ends now, and a new one starts (unless `area` is null, which only
 * ends the open stay). Moving to the area the patient is already in changes nothing.
 */
export async function moveToArea(
  db: DbOrTx,
  p: {
    organisationId: string;
    visitId: string;
    area: string | null;
    userId: string;
    at?: Date;
  },
) {
  const at = p.at ?? new Date();
  const open = await db
    .select()
    .from(visitArea)
    .where(and(eq(visitArea.visitId, p.visitId), isNull(visitArea.endedAt)));
  if (p.area && open.length === 1 && open[0]!.area === p.area) return open[0]!;
  if (open.length)
    await db
      .update(visitArea)
      .set({ endedAt: at, endedBy: p.userId })
      .where(and(eq(visitArea.visitId, p.visitId), isNull(visitArea.endedAt)));
  if (!p.area) return null;
  const [row] = await db
    .insert(visitArea)
    .values({
      organisationId: p.organisationId,
      visitId: p.visitId,
      area: p.area,
      startedAt: at,
      startedBy: p.userId,
    })
    .returning();
  return row!;
}

/** End the stay at one area only, if the patient is still there (e.g. the bill is saved: billing ends). */
export async function leaveArea(db: DbOrTx, p: { visitId: string; area: string; userId: string; at?: Date }) {
  await db
    .update(visitArea)
    .set({ endedAt: p.at ?? new Date(), endedBy: p.userId })
    .where(and(eq(visitArea.visitId, p.visitId), eq(visitArea.area, p.area), isNull(visitArea.endedAt)));
}

/** A stay that was never started (bill saved without the bill screen opened from the queue): record it as done now. */
export async function touchArea(db: DbOrTx, p: { organisationId: string; visitId: string; area: string; userId: string }) {
  const [any] = await db
    .select({ id: visitArea.id })
    .from(visitArea)
    .where(and(eq(visitArea.visitId, p.visitId), eq(visitArea.area, p.area)));
  const now = new Date();
  if (!any) {
    await moveToArea(db, { ...p, at: now });
  }
  await leaveArea(db, {
    visitId: p.visitId,
    area: p.area,
    userId: p.userId,
    at: now,
  });
}

/** Current area and waiting start for each visit of a day: drives the queue's "Now at" and waiting badge. */
export async function queueTimeline(db: DbOrTx, visitIds: string[]) {
  const out = new Map<
    string,
    {
      area: string | null;
      areaSince: string | null;
      waitingSince: string | null;
      done: string[];
    }
  >();
  if (!visitIds.length) return out;
  const rows = (await db.execute(sql`
    SELECT visit_id, area, started_at, ended_at FROM visit_area
    WHERE visit_id IN (${sql.join(
      visitIds.map((v) => sql`${v}`),
      sql`, `,
    )})
    ORDER BY started_at
  `)) as unknown as {
    visit_id: string;
    area: string;
    started_at: string | Date;
    ended_at: string | Date | null;
  }[];
  const iso = (d: string | Date | null) => (d == null ? null : new Date(d).toISOString());
  const by = new Map<string, typeof rows>();
  for (const r of rows) by.set(r.visit_id, [...(by.get(r.visit_id) ?? []), r]);
  for (const [id, list] of by) {
    const open = list.filter((r) => r.ended_at == null).at(-1);
    const ends = list.filter((r) => r.ended_at != null).map((r) => new Date(r.ended_at!).getTime());
    out.set(id, {
      area: open?.area ?? null,
      areaSince: open ? iso(open.started_at) : null,
      waitingSince: open || !ends.length ? null : new Date(Math.max(...ends)).toISOString(),
      done: [...new Set(list.filter((r) => r.ended_at != null).map((r) => r.area))],
    });
  }
  return out;
}

const minutes = (a: Date, b: Date) => Math.max(0, (b.getTime() - a.getTime()) / 60000);
const avg = (xs: number[]) => (xs.length ? Math.round((xs.reduce((s, x) => s + x, 0) / xs.length) * 10) / 10 : null);

type Stay = {
  visitId: string;
  area: string;
  startedAt: Date;
  endedAt: Date | null;
  startedBy: string | null;
};
type VisitRow = {
  id: string;
  createdAt: Date;
  completedAt: Date | null;
  status: string;
  visitDate: string;
  patientNo: string;
  name: string;
  doctorId: string | null;
};

/**
 * The timeline reports over a date range (RPT-24, 33, 34, 36). Waiting time before a stay is the gap since the
 * patient arrived or left the previous area. Visits that are cancelled are left out.
 */
export function timelineReport(visits: VisitRow[], stays: Stay[], names: Map<string, string>, areas: Area[]) {
  const byVisit = new Map<string, Stay[]>();
  for (const s of stays) byVisit.set(s.visitId, [...(byVisit.get(s.visitId) ?? []), s]);
  const areaName = new Map(areas.map((a) => [a.code, a.name]));
  const perArea = new Map<string, { waits: number[]; times: number[]; visits: Set<string> }>();
  const perStaff = new Map<string, { userId: string | null; area: string; times: number[] }>();
  const byHour = Array.from({ length: 24 }, () => 0);
  const byWeekday = Array.from({ length: 7 }, () => 0);
  const grid = Array.from({ length: 7 }, () => Array.from({ length: 24 }, () => 0));
  const rows = [];
  for (const v of visits) {
    const arrived = new Date(v.createdAt);
    byHour[arrived.getHours()]!++;
    byWeekday[arrived.getDay()]!++;
    grid[arrived.getDay()]![arrived.getHours()]!++;
    const list = (byVisit.get(v.id) ?? []).sort((a, b) => a.startedAt.getTime() - b.startedAt.getTime());
    let free = arrived;
    let waitTotal = 0;
    let chairTotal = 0;
    let last = arrived;
    for (const s of list) {
      const start = new Date(s.startedAt);
      const wait = start > free ? minutes(free, start) : 0;
      waitTotal += wait;
      const a = perArea.get(s.area) ?? {
        waits: [],
        times: [],
        visits: new Set<string>(),
      };
      a.waits.push(wait);
      a.visits.add(v.id);
      if (s.endedAt) {
        const end = new Date(s.endedAt);
        const t = minutes(start, end);
        a.times.push(t);
        chairTotal += t;
        const k = `${s.startedBy ?? ''}|${s.area}`;
        const st = perStaff.get(k) ?? {
          userId: s.startedBy,
          area: s.area,
          times: [],
        };
        st.times.push(t);
        perStaff.set(k, st);
        if (end > free) free = end;
        if (end > last) last = end;
      } else if (start > last) last = start;
      perArea.set(s.area, a);
    }
    const finished = v.completedAt && new Date(v.completedAt) > last ? new Date(v.completedAt) : list.length || v.completedAt ? last : null;
    rows.push({
      visitId: v.id,
      date: v.visitDate,
      patientNo: v.patientNo,
      name: v.name,
      arrived: arrived.toISOString(),
      finished: finished ? finished.toISOString() : null,
      totalMin: finished ? Math.round(minutes(arrived, finished)) : null,
      // no area recorded: nothing to say about waiting (not zero)
      waitMin: list.length ? Math.round(waitTotal) : null,
      chairMin: Math.round(chairTotal),
      areas: list.map((s) => s.area),
    });
  }
  const order = new Map(areas.map((a, i) => [a.code, i]));
  const areaRows = [...perArea.entries()]
    .map(([code, a]) => ({
      area: code,
      name: areaName.get(code) ?? code,
      patients: a.visits.size,
      avgWait: avg(a.waits),
      avgTime: avg(a.times),
      maxTime: a.times.length ? Math.round(Math.max(...a.times)) : null,
    }))
    .sort((x, y) => (order.get(x.area) ?? 99) - (order.get(y.area) ?? 99));
  // the area where patients wait longest on average is the bottleneck
  const bottleneck = areaRows.filter((a) => (a.avgWait ?? 0) > 0).sort((x, y) => (y.avgWait ?? 0) - (x.avgWait ?? 0))[0]?.area ?? null;
  const staff = [...perStaff.values()]
    .map((s) => ({
      userId: s.userId,
      name: (s.userId && names.get(s.userId)) || 'Not recorded',
      area: s.area,
      areaName: areaName.get(s.area) ?? s.area,
      patients: s.times.length,
      avgTime: avg(s.times),
    }))
    .sort((x, y) => x.name.localeCompare(y.name) || (order.get(x.area) ?? 99) - (order.get(y.area) ?? 99));
  const done = rows.filter((r) => r.totalMin != null);
  return {
    visits: rows,
    areas: areaRows,
    bottleneck,
    staff,
    peak: { byHour, byWeekday, grid },
    summary: {
      patients: rows.length,
      avgTotal: avg(done.map((r) => r.totalMin!)),
      avgWait: avg(rows.filter((r) => r.waitMin != null).map((r) => r.waitMin!)),
      avgChair: avg(done.map((r) => r.chairMin)),
    },
  };
}
