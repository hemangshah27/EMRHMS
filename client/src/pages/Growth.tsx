import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, useParams } from 'react-router-dom';
import {
  ADULT_MONTHS,
  IAP_FROM_MONTHS,
  VITAL,
  ageMonthsOn,
  ageWords,
  bmiOf,
  bmiWords,
  centileOf,
  centileWords,
  growthAt,
  sexKey,
  type BmiBandRow,
  type Centile,
  type GrowthMeasure,
  type GrowthRow,
} from '@avc/shared';
import { api } from '../api';
import { useVitalsLists } from '../clinical/Vitals';

type VitalsReply = {
  patient: { id: string; name: string; patientNo: string; sex: string; dob: string | null; dobEstimated: boolean };
  values: { visitId: string; visitDate: string; entryId: string; position: number; code: string | null; num: string | null; text: string | null; unit: string | null; at: string }[];
};

type Point = { date: string; months: number | null; value: number };

const MEASURES: { m: GrowthMeasure; code: string; title: string; unit: string }[] = [
  { m: 'HT', code: VITAL.height, title: 'Height / length', unit: 'cm' },
  { m: 'WT', code: VITAL.weight, title: 'Weight', unit: 'kg' },
  { m: 'BMI', code: VITAL.bmi, title: 'BMI', unit: 'kg/m²' },
  { m: 'HC', code: VITAL.head, title: 'Head circumference', unit: 'cm' },
];
const LINES: Centile[] = [3, 10, 25, 50, 75, 90, 97];

/**
 * O8 Growth chart (user 17 Dec 2026): the patient's height, weight, BMI and head circumference on the centile
 * curves for their sex (WHO 2006 to 5 years, IAP 2015 from 5 to 18 years), with a table of every measurement.
 * Grown-ups see their values over time against the adult BMI bands.
 */
export function GrowthPage() {
  const { id } = useParams();
  const q = useQuery({ queryKey: ['vitals', id], queryFn: () => api<VitalsReply>(`/api/patients/${id}/vitals`), enabled: !!id });
  const lists = useVitalsLists();
  if (!q.data || !lists.data) return <div className="muted">…</div>;
  const { patient, values } = q.data;
  const sex = sexKey(patient.sex);
  const today = new Date().toLocaleDateString('en-CA');
  const nowMonths = ageMonthsOn(patient.dob, today);
  const points = (code: string): Point[] => {
    const out: Point[] = [];
    for (const v of values) {
      if (v.code !== code || v.num == null) continue;
      const n = Number(v.num);
      if (Number.isFinite(n)) out.push({ date: v.visitDate, months: ageMonthsOn(patient.dob, v.visitDate), value: n });
    }
    // BMI saved before RUL-034: work it out from weight and height of the same visit
    if (code === VITAL.bmi) {
      const byVisit = new Map<string, { date: string; w?: number; h?: number }>();
      for (const v of values) {
        const r = byVisit.get(v.visitId) ?? { date: v.visitDate };
        if (v.code === VITAL.weight) r.w = Number(v.num);
        if (v.code === VITAL.height) r.h = Number(v.num);
        byVisit.set(v.visitId, r);
      }
      for (const r of byVisit.values()) {
        const b = bmiOf(r.w, r.h);
        if (b != null && !out.some((p) => p.date === r.date)) out.push({ date: r.date, months: ageMonthsOn(patient.dob, r.date), value: b });
      }
      out.sort((a, b) => a.date.localeCompare(b.date));
    }
    return out;
  };
  const child = nowMonths != null && nowMonths <= ADULT_MONTHS + 12;
  return (
    <div>
      <div className="card row between wrap">
        <div>
          <h2 style={{ margin: 0 }}>
            Growth chart · <Link to={`/patients/${patient.id}`}>{patient.name}</Link>
          </h2>
          <span className="muted">
            {patient.patientNo} · {sex === 'M' ? 'Male' : sex === 'F' ? 'Female' : 'Sex not recorded'} · {nowMonths != null ? ageWords(nowMonths) : 'age not known'}
            {patient.dobEstimated ? ' (estimated age)' : ''}
          </span>
        </div>
        <div className="row">
          <button onClick={() => window.history.back()}>Back</button>
          <button onClick={() => window.print()}>Print</button>
        </div>
      </div>
      {!sex || nowMonths == null ? (
        <p className="banner">Centile curves need the patient's sex and birth date (or age). Add them on the patient page; the measurements are listed below.</p>
      ) : null}
      <div className="growth-grid">
        {MEASURES.map((M) => {
          const pts = points(M.code);
          if (M.m === 'HC' && !pts.length && (nowMonths == null || nowMonths > IAP_FROM_MONTHS)) return null;
          return child && sex && nowMonths != null ? (
            <CentileChart key={M.m} title={M.title} unit={M.unit} measure={M.m} sex={sex} growth={lists.data!.growth} points={pts} nowMonths={nowMonths} />
          ) : (
            <TimeChart key={M.m} title={M.title} unit={M.unit} points={pts} bands={M.m === 'BMI' ? lists.data!.bands : []} />
          );
        })}
      </div>
      <ReadingsTable values={values} names={Object.fromEntries(lists.data.extras.map((x) => [x.code, x.name]))} />
      <MeasureTable values={values} points={points} sex={sex} growth={lists.data.growth} bands={lists.data.bands} dob={patient.dob} />
      <p className="muted small">
        Charts: WHO Child Growth Standards 2006 (birth to 5 years) and IAP 2015 revised growth charts for 5 to 18 year old Indian children (Indian Pediatr 2015;52:47-55). Adult BMI bands: Asian Indian
        cut-offs (normal 18.5 to 22.9, overweight 23 to 24.9, obese 25 and above). Lists: CORE masters, sheets Growth reference and BMI bands.
      </p>
    </div>
  );
}

const W = 520;
const H = 300;
const PAD = { l: 44, r: 52, t: 14, b: 32 };

function scale(d0: number, d1: number, r0: number, r1: number) {
  return (v: number) => r0 + ((v - d0) / (d1 - d0 || 1)) * (r1 - r0);
}
function ticks(lo: number, hi: number, n = 5) {
  const raw = (hi - lo) / n;
  const mag = 10 ** Math.floor(Math.log10(raw || 1));
  const step = [1, 2, 5, 10].map((k) => k * mag).find((s) => s >= raw) ?? raw;
  const out: number[] = [];
  for (let v = Math.ceil(lo / step) * step; v <= hi + 1e-9; v += step) out.push(Math.round(v * 100) / 100);
  return out;
}

/** One measure on its centile curves; x = age. */
function CentileChart({ title, unit, measure, sex, growth, points, nowMonths }: { title: string; unit: string; measure: GrowthMeasure; sex: 'M' | 'F'; growth: GrowthRow[]; points: Point[]; nowMonths: number }) {
  const [hover, setHover] = useState<Point | null>(null);
  const maxSeen = Math.max(nowMonths, ...points.map((p) => p.months ?? 0));
  // under 5: the WHO chart to 5 years; older: the whole 0 to 18 years (head circumference stops at 5 years)
  const x1 = measure === 'HC' || maxSeen < IAP_FROM_MONTHS ? IAP_FROM_MONTHS : ADULT_MONTHS;
  const ref = growth
    .filter((r) => r.measure === measure && r.sex === sex && r.months <= x1 && (x1 <= IAP_FROM_MONTHS ? r.chart === 'WHO 2006' : r.chart === 'WHO 2006' ? r.months < IAP_FROM_MONTHS : r.months >= IAP_FROM_MONTHS))
    .sort((a, b) => a.months - b.months);
  if (!ref.length) return null;
  const inRange = points.filter((p) => p.months != null && p.months <= x1);
  const all = ref.flatMap((r) => [r.p[3], r.p[97], r.cut27].filter((v): v is number => v != null)).concat(inRange.map((p) => p.value));
  const y0 = Math.floor(Math.min(...all) * 0.95);
  const y1 = Math.ceil(Math.max(...all) * 1.03);
  const sx = scale(0, x1, PAD.l, W - PAD.r);
  const sy = scale(y0, y1, H - PAD.b, PAD.t);
  const path = (get: (r: GrowthRow) => number | null | undefined) =>
    ref
      .map((r) => [r.months, get(r)] as const)
      .filter((x): x is readonly [number, number] => x[1] != null)
      .map(([m, v], i) => `${i ? 'L' : 'M'}${sx(m).toFixed(1)},${sy(v).toFixed(1)}`)
      .join('');
  const last = (get: (r: GrowthRow) => number | null | undefined) => {
    for (let i = ref.length - 1; i >= 0; i--) {
      const v = get(ref[i]!);
      if (v != null) return { m: ref[i]!.months, v };
    }
    return null;
  };
  const xt = x1 <= 60 ? [0, 12, 24, 36, 48, 60] : [0, 24, 48, 72, 96, 120, 144, 168, 192, 216];
  return (
    <figure className="card growth-chart">
      <figcaption>
        <b>{title}</b> <span className="muted">({unit}) · {sex === 'M' ? 'boys' : 'girls'}, {x1 <= 60 ? 'birth to 5 years (WHO 2006)' : 'birth to 18 years (WHO 2006 to 5 y, IAP 2015 after)'}</span>
      </figcaption>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${title} centile chart`}>
        {ticks(y0, y1).map((v) => (
          <g key={v}>
            <line x1={PAD.l} x2={W - PAD.r} y1={sy(v)} y2={sy(v)} className="g-grid" />
            <text x={PAD.l - 6} y={sy(v) + 4} textAnchor="end" className="g-axis">
              {v}
            </text>
          </g>
        ))}
        {xt.map((m) => (
          <text key={m} x={sx(m)} y={H - PAD.b + 16} textAnchor="middle" className="g-axis">
            {m < 24 && x1 <= 60 ? `${m} m` : `${m / 12} y`}
          </text>
        ))}
        {x1 > 60 && <line x1={sx(IAP_FROM_MONTHS)} x2={sx(IAP_FROM_MONTHS)} y1={PAD.t} y2={H - PAD.b} className="g-seam" />}
        {LINES.map((c) => {
          const d = path((r) => r.p[c]);
          const end = last((r) => r.p[c]);
          if (!d || !end) return null;
          return (
            <g key={c}>
              <path d={d} className={`g-curve ${c === 50 ? 'mid' : c === 3 || c === 97 ? 'edge' : ''}`} />
              <text x={sx(end.m) + 4} y={sy(end.v) + 4} className="g-label">
                P{c}
              </text>
            </g>
          );
        })}
        {measure === 'BMI' &&
          (['cut23', 'cut27'] as const).map((k) => {
            const d = path((r) => r[k]);
            const end = last((r) => r[k]);
            return d && end ? (
              <g key={k}>
                <path d={d} className="g-cut" />
                <text x={sx(end.m) + 4} y={sy(end.v) + 4} className="g-label">
                  {k === 'cut23' ? 'Adult 23' : 'Adult 27'}
                </text>
              </g>
            ) : null;
          })}
        {inRange.length > 1 && <path d={inRange.map((p, i) => `${i ? 'L' : 'M'}${sx(p.months!).toFixed(1)},${sy(p.value).toFixed(1)}`).join('')} className="g-patient" />}
        {inRange.map((p) => (
          <g key={p.date} onMouseEnter={() => setHover(p)} onMouseLeave={() => setHover(null)}>
            <circle cx={sx(p.months!)} cy={sy(p.value)} r={12} fill="transparent" />
            <circle cx={sx(p.months!)} cy={sy(p.value)} r={4.5} className="g-dot" />
          </g>
        ))}
        {hover && hover.months != null && (
          <g transform={`translate(${Math.min(sx(hover.months) + 8, W - 170)},${Math.max(sy(hover.value) - 46, PAD.t)})`} className="g-tip">
            <rect width={160} height={40} rx={4} />
            <text x={8} y={16}>
              {hover.value} {unit} · {centileWords(centileOf(hover.value, growthAt(growth, measure, sex, hover.months)?.p ?? {}))}
            </text>
            <text x={8} y={32}>
              {hover.date} · {ageWords(hover.months)}
            </text>
          </g>
        )}
      </svg>
      {!inRange.length && <p className="muted small">No {title.toLowerCase()} recorded yet.</p>}
    </figure>
  );
}

/** A grown-up's values over time (x = visit date), with the adult BMI bands for BMI. */
function TimeChart({ title, unit, points, bands }: { title: string; unit: string; points: Point[]; bands: BmiBandRow[] }) {
  const [hover, setHover] = useState<Point | null>(null);
  if (!points.length)
    return (
      <figure className="card growth-chart">
        <figcaption>
          <b>{title}</b> <span className="muted">({unit})</span>
        </figcaption>
        <p className="muted small">No {title.toLowerCase()} recorded yet.</p>
      </figure>
    );
  const cuts = bands.filter((b) => /adult/i.test(b.who) && b.from != null).map((b) => ({ v: b.from!, label: b.band }));
  const t = (d: string) => new Date(d).getTime();
  const x0 = t(points[0]!.date);
  const x1 = Math.max(t(points[points.length - 1]!.date), x0 + 86400000 * 30);
  const vals = points.map((p) => p.value).concat(cuts.map((c) => c.v));
  const y0 = Math.floor(Math.min(...vals) * 0.92);
  const y1 = Math.ceil(Math.max(...vals) * 1.06);
  const R = cuts.length ? 104 : PAD.r; // room for the band names on the right
  const sx = scale(x0, x1, PAD.l, W - R);
  const sy = scale(y0, y1, H - PAD.b, PAD.t);
  return (
    <figure className="card growth-chart">
      <figcaption>
        <b>{title}</b> <span className="muted">({unit}) · over time</span>
      </figcaption>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${title} over time`}>
        {ticks(y0, y1).map((v) => (
          <g key={v}>
            <line x1={PAD.l} x2={W - R} y1={sy(v)} y2={sy(v)} className="g-grid" />
            <text x={PAD.l - 6} y={sy(v) + 4} textAnchor="end" className="g-axis">
              {v}
            </text>
          </g>
        ))}
        {cuts.map((c) => (
          <g key={c.v}>
            <line x1={PAD.l} x2={W - R} y1={sy(c.v)} y2={sy(c.v)} className="g-cut" />
            <text x={W - R + 4} y={sy(c.v) + 4} className="g-label">
              {c.v} {c.label}
            </text>
          </g>
        ))}
        <text x={PAD.l} y={H - PAD.b + 16} className="g-axis">
          {points[0]!.date}
        </text>
        <text x={W - R} y={H - PAD.b + 16} textAnchor="end" className="g-axis">
          {points[points.length - 1]!.date}
        </text>
        {points.length > 1 && <path d={points.map((p, i) => `${i ? 'L' : 'M'}${sx(t(p.date)).toFixed(1)},${sy(p.value).toFixed(1)}`).join('')} className="g-patient" />}
        {points.map((p) => (
          <g key={p.date} onMouseEnter={() => setHover(p)} onMouseLeave={() => setHover(null)}>
            <circle cx={sx(t(p.date))} cy={sy(p.value)} r={12} fill="transparent" />
            <circle cx={sx(t(p.date))} cy={sy(p.value)} r={4.5} className="g-dot" />
          </g>
        ))}
        {hover && (
          <g transform={`translate(${Math.min(sx(t(hover.date)) + 8, W - 150)},${Math.max(sy(hover.value) - 30, PAD.t)})`} className="g-tip">
            <rect width={140} height={24} rx={4} />
            <text x={8} y={16}>
              {hover.date} · {hover.value} {unit}
            </text>
          </g>
        )}
      </svg>
    </figure>
  );
}

/** Every measurement with its centile (child) or band (adult BMI): the table view of the charts. */
function MeasureTable({ values, points, sex, growth, bands, dob }: { values: VitalsReply['values']; points: (code: string) => Point[]; sex: 'M' | 'F' | null; growth: GrowthRow[]; bands: BmiBandRow[]; dob: string | null }) {
  const dates = [...new Set(values.filter((v) => [VITAL.height, VITAL.weight, VITAL.bmi, VITAL.head].includes(v.code as never)).map((v) => v.visitDate))].sort().reverse();
  if (!dates.length) return <p className="muted">No height, weight or head circumference recorded yet. They are entered in the Vitals section of the case paper.</p>;
  const cell = (m: GrowthMeasure, code: string, date: string) => {
    const p = points(code).find((x) => x.date === date);
    if (!p) return <td />;
    let note = '';
    if (p.months != null && p.months <= ADULT_MONTHS && sex) {
      const g = growthAt(growth, m, sex, p.months);
      note = g ? centileWords(centileOf(p.value, g.p)) : '';
    } else if (m === 'BMI') note = bmiWords(p.value, p.months, sex, growth, bands).text;
    return (
      <td>
        {p.value} {note && <span className="muted small">{note}</span>}
      </td>
    );
  };
  return (
    <div className="card">
      <h3>Measurements</h3>
      <table className="data small">
        <thead>
          <tr>
            <th>Date</th>
            <th>Age</th>
            <th>Height (cm)</th>
            <th>Weight (kg)</th>
            <th>BMI</th>
            <th>Head (cm)</th>
          </tr>
        </thead>
        <tbody>
          {dates.map((d) => {
            const m = ageMonthsOn(dob, d);
            return (
              <tr key={d}>
                <td>{d}</td>
                <td>{m != null ? ageWords(m) : ''}</td>
                {cell('HT', VITAL.height, d)}
                {cell('WT', VITAL.weight, d)}
                {cell('BMI', VITAL.bmi, d)}
                {cell('HC', VITAL.head, d)}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** Every vitals reading, newest first: one row per reading with its time and where it was taken. */
function ReadingsTable({ values, names }: { values: VitalsReply['values']; names: Record<string, string> }) {
  const byEntry = new Map<string, VitalsReply['values']>();
  for (const v of values) byEntry.set(v.entryId, [...(byEntry.get(v.entryId) ?? []), v]);
  const readings = [...byEntry.values()]
    .map((rows) => ({ date: rows[0]!.visitDate, time: rows.find((r) => r.code === VITAL.time)?.text ?? new Date(rows[0]!.at).toTimeString().slice(0, 5), place: rows.find((r) => r.code === VITAL.takenAt)?.text ?? '', rows }))
    .sort((a, b) => (b.date + b.time).localeCompare(a.date + a.time));
  const codes = [...new Set(values.map((v) => v.code).filter((c): c is string => !!c && c !== VITAL.time && c !== VITAL.takenAt))].sort();
  if (!readings.length) return null;
  const short = (c: string) => (names[c] ?? c).replace(/\s*\(([^)]*)\)\s*$/, ' ($1)');
  return (
    <div className="card">
      <h3>All vital readings</h3>
      <div className="scroll-x">
        <table className="data small">
          <thead>
            <tr>
              <th>Date</th>
              <th>Time</th>
              <th>Taken at</th>
              {codes.map((c) => (
                <th key={c}>{short(c)}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {readings.map((r, i) => (
              <tr key={i}>
                <td>{r.date}</td>
                <td>{r.time}</td>
                <td>{r.place}</td>
                {codes.map((c) => {
                  const v = r.rows.find((x) => x.code === c);
                  return <td key={c}>{v ? v.num ?? v.text ?? '' : ''}</td>;
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
