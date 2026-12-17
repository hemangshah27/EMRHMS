import { useAssist, useWorkupLists } from '../clinical/hooks';
import { useParams, useSearchParams } from 'react-router-dom';
import { AS_ROWS, BIO_CODES, DRAW_TOOLS, EYE_SECTIONS, FINAL_RX, PS_ROWS, TYPED_CHARTS, VISION_ROWS, fmtD, kBand, printHeading, rxLine, sphericalEquivalent } from '@avc/shared';
import { fmtDate } from '../api';
import { labelOf } from '../lists';
import { BOTH, first, groupEntries, numOf, useEyeLists, vals, type Entry, type Eye } from '../eye/common';
import { DiagramPrint } from '../eye/Diagram';
import { rxOf } from '../eye/Refraction';
import { marksOf } from '../eye/Segment';
import { kOf } from '../eye/Tests';
import { AutoPrint, FollowUpPrint, Footer, Letterhead, PageSize, PatientLine, PrintAlerts, SectionPrint, useVisitPrint } from './Print';
import type { Obs, SectionRow } from './Visit';
import { LangSwitch } from '../clinical/Prints';

/**
 * Eye prints: the eye exam block of the A4 case paper, the eye prescription (A4 or A5) and the
 * glasses prescription (A5) for the optical shop.
 */

const bySection = (obs: Obs[], key: string) => groupEntries(obs.filter((o) => o.section === key));
const by = (sections: SectionRow[], key: string) => {
  const m = sections.find((s) => s.section === key);
  return m ? <div className="pby">By {m.performedByName}, {fmtDate(m.performedAt)}</div> : null;
};
const title = (key: string) => (key === 'E-DW' ? 'Diagnosis workups' : EYE_SECTIONS.find((s) => s.key === key)!.title);

function vaText(e: Entry | undefined, field: string, eye: Eye) {
  const v = first(e, field, eye);
  if (!v) return '';
  const chart = first(e, 'VA-05')?.code;
  const typed = chart ? TYPED_CHARTS[chart] : undefined;
  const shown = v.code ? labelOf(v.code) : `${v.text ?? ''} ${typed?.unit ?? ''}`.trim();
  return v.num != null && typed?.unit !== 'logMAR' ? `${shown} (${Number(v.num).toFixed(2)})` : shown;
}

export function VisionPrint({ obs }: { obs: Obs[] }) {
  const entries = bySection(obs, 'E-VA');
  const rows = VISION_ROWS.map((r) => ({ r, e: entries.find((e) => e.values.some((v) => v.field === r.field)) })).filter((x) => x.e);
  if (!rows.length) return null;
  return (
    <table className="ptable">
      <thead>
        <tr>
          <th>Vision</th>
          <th>RE</th>
          <th>LE</th>
          <th>Chart</th>
        </tr>
      </thead>
      <tbody>
        {rows.map(({ r, e }) => (
          <tr key={r.field}>
            <td>{r.label}</td>
            <td>{vaText(e, r.field, 'RE')}</td>
            <td>{vaText(e, r.field, 'LE')}</td>
            <td>{labelOf(first(e, 'VA-05')?.code)}</td>
          </tr>
        ))}
      </tbody>
      <tfoot>
        <tr>
          <td colSpan={4} className="small">
            Figures in brackets: LogMAR.
          </td>
        </tr>
      </tfoot>
    </table>
  );
}

/** Glasses Rx table of one refraction row. */
export function RxTable({ e, big }: { e: Entry; big?: boolean }) {
  const near = BOTH.some((eye) => rxOf(e, eye).add);
  const prism = BOTH.some((eye) => rxOf(e, eye).prism);
  return (
    <table className={`ptable rxtable ${big ? 'big' : ''}`}>
      <thead>
        <tr>
          <th />
          <th>Sphere</th>
          <th>Cylinder</th>
          <th>Axis</th>
          {near && <th>Near add</th>}
          {prism && <th>Prism / base</th>}
          <th>Vision</th>
        </tr>
      </thead>
      <tbody>
        {BOTH.map((eye) => {
          const rx = rxOf(e, eye);
          return (
            <tr key={eye}>
              <td>
                <b>{eye === 'RE' ? 'Right (RE)' : 'Left (LE)'}</b>
              </td>
              <td>{rx.sph != null || rx.cyl ? fmtD(rx.sph ?? 0, { plano: true }) : '—'}</td>
              <td>{rx.cyl ? fmtD(rx.cyl) : 'DS'}</td>
              <td>{rx.cyl ? `${rx.axis}°` : ''}</td>
              {near && <td>{rx.add ? fmtD(rx.add) : ''}</td>}
              {prism && <td>{rx.prism ? `${rx.prism} Δ ${labelOf(rx.base)}` : ''}</td>}
              <td>{labelOf(first(e, 'VA-02', eye)?.code)}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

function RefractionPrint({ obs }: { obs: Obs[] }) {
  const entries = bySection(obs, 'E-RF');
  const rows = entries.filter((e) => first(e, 'RF-01'));
  const main = entries.find((e) => !first(e, 'RF-01'));
  if (!rows.length && !main) return null;
  return (
    <>
      {rows.map((e, i) => (
        <div key={i} className="pline">
          <span className="pl">{labelOf(first(e, 'RF-01')?.code)}:</span>{' '}
          {BOTH.map((eye) => {
            const rx = rxOf(e, eye);
            const se = sphericalEquivalent(rx);
            return `${eye} ${rxLine(rx, labelOf) || '—'}${se != null ? ` (SE ${fmtD(se)})` : ''}${first(e, 'VA-02', eye) ? `, ${labelOf(first(e, 'VA-02', eye)!.code)}` : ''}`;
          }).join(' · ')}
        </div>
      ))}
      {main && <GlassesNotes e={main} />}
    </>
  );
}

function GlassesNotes({ e }: { e: Entry }) {
  const rec = vals(e, 'RF-09').map((v) => labelOf(v.code));
  const use = first(e, 'RF-10')?.code;
  const cyclo = first(e, 'RF-08')?.code;
  return (
    <>
      {rec.length > 0 && (
        <div className="pline">
          <span className="pl">Lenses:</span> {rec.join(', ')}
        </div>
      )}
      {use && (
        <div className="pline">
          <span className="pl">Use:</span> {labelOf(use)}
        </div>
      )}
      {cyclo && (
        <div className="pline">
          <span className="pl">Cycloplegic:</span> {labelOf(cyclo)}
        </div>
      )}
    </>
  );
}

export function IopPrint({ obs, last }: { obs: Obs[]; last?: boolean }) {
  const entries = bySection(obs, 'E-IOP');
  let readings = entries.filter((e) => first(e, 'IOP-01'));
  const main = entries.find((e) => !first(e, 'IOP-01'));
  if (last) readings = readings.slice(-1);
  if (!readings.length && !main) return null;
  return (
    <>
      {readings.map((e, i) => (
        <div key={i} className="pline">
          <span className="pl">IOP{first(e, 'IOP-06')?.text ? ` ${first(e, 'IOP-06')!.text}` : ''}:</span>{' '}
          {BOTH.map((eye) => {
            const v = numOf(first(e, 'IOP-02', eye));
            return `${eye} ${v != null ? `${v} mmHg` : '—'}`;
          }).join(' · ')}{' '}
          <span className="small">({labelOf(first(e, 'IOP-01')?.code)})</span>
        </div>
      ))}
      {main && BOTH.some((eye) => first(main, 'IOP-08', eye)) && (
        <div className="pline">
          <span className="pl">CCT:</span> {BOTH.map((eye) => `${eye} ${first(main, 'IOP-08', eye)?.num ?? '—'} µm`).join(' · ')}
        </div>
      )}
    </>
  );
}

function KPrint({ obs }: { obs: Obs[] }) {
  const e = bySection(obs, 'E-K')[0];
  if (!e) return null;
  return (
    <div className="pline">
      <span className="pl">K:</span>{' '}
      {BOTH.map((eye) => {
        const k = kOf(e, eye);
        if (k.k1 == null && k.k2 == null) return `${eye} —`;
        return `${eye} K1 ${k.k1 ?? '?'}${k.a1 != null ? ` @${k.a1}` : ''} / K2 ${k.k2 ?? '?'}${k.a2 != null ? ` @${k.a2}` : ''}${k.k1 != null && k.k2 != null ? ` (${kBand(Math.max(k.k1, k.k2))})` : ''}`;
      }).join(' · ')}
      {first(e, 'AT-09') && <span className="small"> ({labelOf(first(e, 'AT-09')!.code)})</span>}
    </div>
  );
}

function SegmentPrint({ obs, kind }: { obs: Obs[]; kind: 'AS' | 'PS' }) {
  const key = kind === 'AS' ? 'E-AS' : 'E-PS';
  const e = bySection(obs, key)[0];
  if (!e) return null;
  const rows = (kind === 'AS' ? AS_ROWS : PS_ROWS).filter((r) => vals(e, r.field).length);
  const stampField = kind === 'AS' ? 'AS-13' : 'PS-07';
  const hasMarks = BOTH.some((eye) => marksOf(e, stampField, eye).length);
  const extra = kind === 'AS' ? [first(e, 'AS-01')?.code] : [first(e, 'PS-02')?.code, ...vals(e, 'PS-01').map((v) => v.code)];
  return (
    <>
      {extra.filter(Boolean).length > 0 && <div className="small">{extra.filter(Boolean).map((c) => labelOf(c)).join(' · ')}</div>}
      {rows.length > 0 && (
        <table className="ptable seg">
          <thead>
            <tr>
              <th>RE</th>
              <th />
              <th>LE</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.field}>
                <td>{vals(e, r.field, 'RE').map((v) => labelOf(v.code)).join(', ')}</td>
                <td className="structure">{r.label}</td>
                <td>{vals(e, r.field, 'LE').map((v) => labelOf(v.code)).join(', ')}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {hasMarks && (
        <div className="pdiagrams">
          {BOTH.map((eye) => (
            <div key={eye}>
              <div className="small">
                <b>{eye}</b> {[...new Set(marksOf(e, stampField, eye).map((m) => m.code))].filter((c) => !DRAW_TOOLS[c]).map((c) => labelOf(c)).join(', ')}
              </div>
              <DiagramPrint kind={kind} eye={eye} marks={marksOf(e, stampField, eye)} />
            </div>
          ))}
        </div>
      )}
    </>
  );
}

function BioPrint({ obs }: { obs: Obs[] }) {
  const e = bySection(obs, 'E-BIO')[0];
  if (!e) return null;
  const n = (eye: Eye, code: string) => e.values.find((v) => v.field === 'AT-15' && v.eye === eye && v.code === code)?.num;
  return (
    <table className="ptable">
      <thead>
        <tr>
          <th />
          <th>AL mm</th>
          <th>K1 / K2 D</th>
          <th>ACD</th>
          <th>Lens</th>
          <th>A-const</th>
          <th>Formula</th>
          <th>IOL power</th>
          <th>Expected</th>
        </tr>
      </thead>
      <tbody>
        {BOTH.filter((eye) => e.values.some((v) => v.eye === eye)).map((eye) => (
          <tr key={eye}>
            <td>
              <b>{eye}</b> {(e?.values ?? []).filter((v) => v.field === 'AT-14' && v.eye === eye).map((v) => labelOf(v.code)).join(', ')}
            </td>
            <td>{n(eye, BIO_CODES.al)}</td>
            <td>
              {n(eye, BIO_CODES.k1)} / {n(eye, BIO_CODES.k2)}
            </td>
            <td>{n(eye, BIO_CODES.acd)}</td>
            <td>{first(e, 'SX-06', eye)?.text ?? labelOf(first(e, 'SX-04', eye)?.code)}</td>
            <td>{first(e, 'AT-08', eye)?.num}</td>
            <td>{labelOf(first(e, 'AT-13', eye)?.code)}</td>
            <td>
              <b>{n(eye, BIO_CODES.power) != null ? fmtD(Number(n(eye, BIO_CODES.power))) : ''}</b>
            </td>
            <td>{n(eye, BIO_CODES.expected) != null ? fmtD(Number(n(eye, BIO_CODES.expected))) : ''}</td>
          </tr>
        ))}
      </tbody>
      <tfoot>
        <tr>
          <td colSpan={9} className="small">
            Machine: {labelOf(first(e, 'AT-12')?.code) || '—'}
          </td>
        </tr>
      </tfoot>
    </table>
  );
}

/** The eye exam in the A4 case paper: every eye section that has values, with who did it. */
export function EyeExamPrint({ observations, sections, only }: { observations: Obs[]; sections: SectionRow[]; only?: Set<string> }) {
  const lists = useEyeLists();
  if (!lists.data) return null;
  const has = (k: string) => (!only || only.has(k)) && observations.some((o) => o.section === k);
  const block = (k: string, body: React.ReactNode) =>
    has(k) ? (
      <section className="psec" key={k}>
        <h4>{title(k)}</h4>
        {body}
        {by(sections, k)}
      </section>
    ) : null;
  return (
    <>
      {block('E-VA', <VisionPrint obs={observations} />)}
      {block('E-RF', <RefractionPrint obs={observations} />)}
      {block('E-K', <KPrint obs={observations} />)}
      {block('E-IOP', <IopPrint obs={observations} />)}
      {block('E-AS', <SegmentPrint obs={observations} kind="AS" />)}
      {block('E-PS', <SegmentPrint obs={observations} kind="PS" />)}
      {block('E-BIO', <BioPrint obs={observations} />)}
      {block('E-DW', <WorkupPrint obs={observations} />)}
    </>
  );
}

/** Diagnosis workups (M3): ticked items and result values per workup. */
function WorkupPrint({ obs }: { obs: Obs[] }) {
  const wl = useWorkupLists();
  if (!wl.data) return null;
  const mine = obs.filter((o) => o.section === 'E-DW');
  return (
    <>
      {[...new Set(mine.map((o) => o.fieldCode))].map((f) => {
        const w = wl.data!.workups.find((x) => x.code === f);
        const item = (c: string | null) => w?.items.find((i) => i.code === c)?.text ?? c ?? '';
        const rows = mine.filter((o) => o.fieldCode === f);
        const ticks = rows.filter((o) => o.valueCode && o.valueNum == null && !o.valueText).map((o) => item(o.valueCode));
        const values = rows.filter((o) => o.valueCode && (o.valueNum != null || o.valueText));
        const own = rows.filter((o) => !o.valueCode && o.valueText).map((o) => o.valueText);
        return (
          <div key={f} className="pline">
            <span className="pl">{w?.diagnosis ?? f}:</span> {[...ticks, ...own].join(', ')}
            {values.length > 0 && (ticks.length || own.length ? ' · ' : '')}
            {values.map((o) => `${item(o.valueCode).replace(/\s*\(.*$/, '')}${o.eye ? ` ${o.eye}` : ''} ${o.valueNum ?? o.valueText}${o.unit ? ` ${o.unit}` : ''}`).join('; ')}
          </div>
        );
      })}
    </>
  );
}

const finalRx = (obs: Obs[]) => bySection(obs, 'E-RF').find((e) => first(e, 'RF-01')?.code === FINAL_RX);

/** Eye prescription: vision, IOP, diagnosis with ICD-10, medicines, glasses, advice. A4 by default, A5 with ?size=A5. */
export function PrintEyeRxPage() {
  const { id } = useParams();
  const [sp] = useSearchParams();
  const size = sp.get('size') === 'A5' ? 'A5' : 'A4';
  const { lists, lh, d, label, fieldNames, words, lang, setLang, ready: r1 } = useVisitPrint(id);
  const eye = useEyeLists();
  const ready = r1 && Boolean(eye.data);
  if (!ready) return <div className="muted">…</div>;
  const { visit, patient, observations } = d.data!;
  const rx = finalRx(observations);
  const rfMain = bySection(observations, 'E-RF').find((e) => !first(e, 'RF-01'));
  const layout = (k: string) => lists.data!.layout.find((s) => s.key === k)!;
  const cp = (k: string) => {
    const obs = observations.filter((o) => o.section === k);
    return obs.length ? <SectionPrint key={k} layout={layout(k)} obs={obs} fieldNames={fieldNames} label={label} lang={lang} words={words} /> : null;
  };
  return (
    <div className={`paper ${size}`}>
      <PageSize size={size} />
      <AutoPrint ready={ready} log={{ visitId: visit.id, what: 'rx', lang }} tools={<LangSwitch value={lang} onChange={setLang} />} />
      <Letterhead lh={lh.data?.letterhead} showDoctor />
      <h3 className="ptitle">Eye prescription</h3>
      <PatientLine p={patient} extra={`${printHeading('Date', lang, words)} ${visit.visitDate}`} />
      <PrintAlerts p={patient} allergyWord={printHeading('Allergies', lang, words)} />
      <section className="psec">
        <VisionPrint obs={observations} />
        <IopPrint obs={observations} last />
      </section>
      {cp('DX')}
      <div className="rx">℞</div>
      {cp('RX')}
      {rx && (
        <section className="psec">
          <h4>Glasses</h4>
          <RxTable e={rx} />
          {rfMain && <GlassesNotes e={rfMain} />}
        </section>
      )}
      {cp('INV')}
      {cp('ADV')}
      {cp('SX')}
      <FollowUpPrint visitId={visit.id} />
      <Footer lh={lh.data?.letterhead} sign signWord={printHeading('Signature', lang, words)} />
    </div>
  );
}

/** Glasses prescription (A5) for the patient and the optical shop. */
export function PrintGlassesPage() {
  const { id } = useParams();
  const { lh, d, ready: r1 } = useVisitPrint(id);
  const eye = useEyeLists();
  const assist = useAssist(id);
  const held = assist.data?.blockers.glasses ?? [];
  const ready = r1 && Boolean(eye.data) && Boolean(assist.data) && !held.length;
  if (assist.data && held.length)
    return (
      <div className="paper A5">
        <p className="error">The glasses prescription is held until the doctor answers: {held.join('; ')}. Answer it in the visit's Clinical assist panel, then print again.</p>
      </div>
    );
  if (!ready) return <div className="muted">…</div>;
  const { visit, patient, observations, sections } = d.data!;
  const rx = finalRx(observations);
  const rfMain = bySection(observations, 'E-RF').find((e) => !first(e, 'RF-01'));
  return (
    <div className="paper A5">
      <PageSize size="A5" />
      <AutoPrint ready={ready} log={{ visitId: visit.id, what: 'glasses', lang: 'en' }} />
      <Letterhead lh={lh.data?.letterhead} showDoctor />
      <h3 className="ptitle">Spectacle prescription</h3>
      <PatientLine p={patient} extra={`Date ${visit.visitDate}`} />
      {rx ? (
        <>
          <RxTable e={rx} big />
          {rfMain && <GlassesNotes e={rfMain} />}
          <div className="pline">
            <span className="pl">PD:</span> ____________ mm
          </div>
          {by(sections, 'E-RF')}
        </>
      ) : (
        <p className="error">No final glasses prescription in this visit. Add a “Final prescription” row in Refraction.</p>
      )}
      <Footer lh={lh.data?.letterhead} sign />
    </div>
  );
}
