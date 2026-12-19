import { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { EYES, EYE_SECTIONS, SECTION, VISIT_STATUS, ageMonthsOn, ageOn, sexKey, isRepeat, type FieldUse, type RepeatGroup, type SectionLayout, type SessionUser } from '@avc/shared';
import { useAssist, useHistory, useIcd10, useWorkupLists } from '../clinical/hooks';
import { AssistPanel } from '../clinical/AssistPanel';
import { HeaderStrip } from '../clinical/HeaderStrip';
import { AlertBanner, NotesLine } from '../clinical/FrontDesk';
import { DuesLine } from '../clinical/Money';
import { OccupationLine } from '../clinical/Occupation';
import { FlagsLine, ReasonLine, reasonText, useFlagLists } from '../clinical/Flags';
import { FamilyEditor, QuickTickPick, useQuickPicks, type QuickGroup } from '../clinical/HistoryPick';
import { WorkupsCard } from '../clinical/Workups';
import { ClinicalContext, GradePick } from '../clinical/GradePick';
import { GroupedPick, type OptionGroup } from '../clinical/GroupedPick';
import { WheelInput, type ValueRange } from '../clinical/WheelInput';
import { VitalsContext, VitalsInput } from '../clinical/Vitals';
import { OrderedChips, byUse, useFrequent, type TickTopic } from '../clinical/OrderedChips';
import { changedByWheel } from '../wheel';
import { ChargesCard } from '../clinical/Charges';
import { SectionPrintButton, VisitIdContext, printState, usePrints } from '../clinical/Prints';
import { api, errorText, fmtDate } from '../api';
import { canEdit, canView } from '../App';
import { useEyeLists } from '../eye/common';
import { VisionCard } from '../eye/Vision';
import { RefractionCard } from '../eye/Refraction';
import { IopCard, KeratometryCard } from '../eye/Tests';
import { SegmentCard } from '../eye/Segment';
import { BiometryCard } from '../eye/Biometry';
import { t } from '../i18n';
import { labelOf, seedLabels, useCasePaperLists, useCoreLists, useLabels, useRules, type Opt } from '../lists';
import { ageSex, type Patient } from './Patients';
import { AddSelect } from '../clinical/AddSelect';
import { VisitArea } from '../clinical/Timeline';
import { CaseToolsContext, DraftBar, LockBar, LockContext, SectionToolbar, entriesToObs, offerUndo, useCaseToolsBus, useDraft, type LoadMode, type ToolEntry } from '../clinical/SectionTools';
import { useKeyAction, useSelectPatient } from '../keys';
import { MedicineEditor } from '../clinical/Medicines';
import { FollowUpBox, FollowUpChip, useFollowUp } from '../clinical/FollowUp';
import type { RxProblem } from '@avc/shared';

/** Option groups and vital ranges from the masters, for every field on the case paper. */
const CaseLists = createContext<{ groups: OptionGroup[]; ranges: Record<string, ValueRange[]>; quick: QuickGroup[]; canPin: boolean; canArrange?: boolean; userId?: string; modules?: string[]; firsts?: Record<string, { codes: string[]; specialty: string[] }>; topics?: TickTopic[] }>({ groups: [], ranges: {}, quick: [], canPin: false });

export type Val = { field: string; eye?: string | null; code?: string | null; num?: string | null; text?: string | null; unit?: string | null };
type Entry = { entryId: string | null; group: number | 'main'; values: Val[] };

export type Obs = {
  id: string;
  section: string;
  fieldCode: string;
  entryId: string;
  position: number;
  eye: string | null;
  valueCode: string | null;
  valueNum: string | null;
  valueText: string | null;
  unit: string | null;
  performedAt: string;
};
export type SectionRow = { section: string; performedByName: string; performedAt: string; updatedAt: string | null };
export type VisitDetail = {
  visit: { id: string; visitDate: string; queueNo: number; status: string; reason: string | null; reasons: string | null; doctorId: string | null; patientId: string };
  patient: Patient;
  doctorName: string | null;
  sections: SectionRow[];
  observations: Obs[];
  locked?: boolean;
  lockHours?: number;
};

const toVal = (o: Obs): Val => ({ field: o.fieldCode, eye: o.eye, code: o.valueCode, num: o.valueNum, text: o.valueText, unit: o.unit });

/** Split a section's saved values into the main entry and one entry per repeated row. */
function toEntries(layout: SectionLayout, obs: Obs[]): Entry[] {
  const groups = layout.items.map((i, n) => (isRepeat(i) ? { n, fields: new Set(i.parts.map((p) => p.field)) } : null)).filter(Boolean) as { n: number; fields: Set<string> }[];
  const byEntry = new Map<string, Obs[]>();
  for (const o of obs) byEntry.set(o.entryId, [...(byEntry.get(o.entryId) ?? []), o]);
  const out: Entry[] = [];
  for (const [entryId, rows] of [...byEntry.entries()].sort((a, b) => a[1][0]!.position - b[1][0]!.position)) {
    const g = groups.find((x) => rows.some((r) => x.fields.has(r.fieldCode)));
    out.push({ entryId, group: g ? g.n : 'main', values: rows.map(toVal) });
  }
  if (!out.some((e) => e.group === 'main')) out.unshift({ entryId: null, group: 'main', values: [] });
  return out;
}

export function VisitPage({ me }: { me: SessionUser }) {
  const { id } = useParams();
  const nav = useNavigate();
  const lists = useCasePaperLists();
  const core = useCoreLists();
  const qc = useQueryClient();
  const flagLists = useFlagLists();
  if (flagLists.data) seedLabels(flagLists.data.flags);
  const d = useQuery({ queryKey: ['visit', id], queryFn: () => api<VisitDetail>(`/api/visits/${id}`) });
  const [msg, setMsg] = useState('');
  if (lists.data) seedLabels(lists.data.options);
  if (core.data) seedLabels([...core.data.visitReasons, ...core.data.visitStatuses]);
  const labels = useLabels(d.data?.observations.map((o) => o.valueCode) ?? []);
  void labels;
  const assist = useAssist(id);
  const history = useHistory(d.data?.patient.id, id);
  const wl = useWorkupLists();
  const quick = useQuickPicks();
  const refresh = () => {
    void d.refetch();
    void assist.refetch();
    void history.refetch();
    void qc.invalidateQueries({ queryKey: ['flags'] });
  };

  useSelectPatient(d.data ? { patientId: d.data.patient.id, name: d.data.patient.name, visitId: d.data.visit.id } : null);
  const toolsBus = useCaseToolsBus(id ?? '', d.data?.patient.id ?? '');
  const [lockReason, setLockReason] = useState<string | null>(null);
  const lock = { locked: !!d.data?.locked, lockHours: d.data?.lockHours ?? 0, reason: lockReason, setReason: setLockReason };
  useKeyAction('print', () => void window.open(`/print/visit/${id}`, '_blank'), !!d.data);
  // follow-up box (RUL-107): F9 (FNK-13), the Follow-up button, Complete (RUL-108), or ?fu=1 from another screen
  const fu = useFollowUp(id);
  const [fuOpen, setFuOpen] = useState<null | 'edit' | 'complete'>(null);
  const [sp, setSp] = useSearchParams();
  useEffect(() => {
    const q = sp.get('fu');
    if (!q || !fu.data) return;
    if (fu.data.rules.box) setFuOpen(q === 'complete' ? 'complete' : 'edit');
    sp.delete('fu');
    setSp(sp, { replace: true });
  }, [sp, fu.data]);
  useKeyAction('follow-up', () => (fu.data?.rules.box ? setFuOpen('edit') : setMsg('The follow-up box is switched off (Settings > Rules RUL-107)')), !!fu.data);

  if (!d.data || !lists.data) return <div className="muted">…</div>;
  const { visit, patient } = d.data;
  const glassesHeld = assist.data?.blockers.glasses ?? [];
  const status = async (s: string) => {
    try {
      await api(`/api/visits/${visit.id}/status`, { body: { status: s } });
      setMsg('');
      refresh();
    } catch (e) {
      setMsg(errorText(e));
    }
  };
  const mayMove = [SECTION.queue, SECTION.examination, SECTION.diagnosisRx, SECTION.visionRefraction, SECTION.eyeExam, SECTION.eyeTests].some((s) => canEdit(me, s));
  const eyeClinic = lists.data.modules?.some((m) => m === 'OPH' || m === 'OPT');
  const before = ['VIS', 'VIS-09', 'HX'];
  const cpCard = (s: SectionLayout) => (
    <SectionEditor
      key={s.key}
      visitId={visit.id}
      layout={s}
      options={lists.data!.options}
      fieldNames={Object.fromEntries(lists.data!.fields.map((f) => [f.fieldCode, f.field]))}
      saved={d.data!.observations.filter((o) => o.section === s.key)}
      meta={d.data!.sections.find((x) => x.section === s.key)}
      editable={canEdit(me, s.access) && visit.status !== VISIT_STATUS.cancelled}
      onSaved={refresh}
    />
  );
  const workupCard =
    eyeClinicWorkups(lists.data.modules) && assist.data && wl.data ? (
      <WorkupsCard
        key="E-DW"
        visitId={visit.id}
        assist={assist.data}
        defs={wl.data.workups}
        saved={d.data.observations.filter((o) => o.section === 'E-DW')}
        meta={d.data.sections.find((x) => x.section === 'E-DW')}
        observations={d.data.observations}
        editable={canEdit(me, SECTION.diagnosisRx) && visit.status !== VISIT_STATUS.cancelled}
        onSaved={refresh}
      />
    ) : null;
  const afterDx = (s: SectionLayout) => (s.key === 'DX' ? [cpCard(s), workupCard] : [cpCard(s)]);
  const layout = lists.data.layout;
  const eyeDefs = eyeClinic ? EYE_SECTIONS.filter((s) => canView(me, s.access)) : [];
  const rail = [
    ...layout.filter((s) => before.includes(s.key)).map((s) => ({ key: s.key, title: s.title })),
    ...eyeDefs.map((s) => ({ key: s.key, title: s.title })),
    ...layout.filter((s) => !before.includes(s.key)).flatMap((s) => (s.key === 'DX' && workupCard ? [{ key: s.key, title: s.title }, { key: 'E-DW', title: 'Workups' }] : [{ key: s.key, title: s.title }])),
    { key: 'CHARGES', title: 'Procedures for billing' },
  ];
  const done = new Set(d.data.sections.map((s) => s.section));
  /** Section list on the left; Alt + 1 to 9 jumps to a section (number shown beside it). */
  const railNav = (items: { key: string; title: string }[]) => (
    <nav className="rail">
      {items.map((r, i) => (
        <a key={r.key} href={`#${r.key}`} title={i < 9 ? `Alt + ${i + 1}` : undefined} onClick={(e) => (e.preventDefault(), document.getElementById(r.key)?.scrollIntoView({ behavior: 'smooth', block: 'start' }))}>
          <span className={`dot ${done.has(r.key) ? 'done' : ''}`} />
          {r.title}
          {i < 9 && <kbd className="alt-num">{i + 1}</kbd>}
        </a>
      ))}
    </nav>
  );

  const ctxValue = { age: ageOn(patient.dob, visit.visitDate), scales: wl.data?.scales ?? [], workups: wl.data?.workups ?? [], allergies: patient.allergies };
  const caseLists = { groups: lists.data.groups ?? [], ranges: lists.data.ranges ?? {}, quick: quick.data?.groups ?? [], canPin: canEdit(me, SECTION.examination), canArrange: [SECTION.registration, SECTION.visionRefraction, SECTION.examination, SECTION.diagnosisRx].some((x) => canEdit(me, x)), userId: me.id, modules: lists.data.modules, firsts: lists.data.firsts, topics: lists.data.topics ?? [] };
  const panel = assist.data ? (
    <AssistPanel visitId={visit.id} patientId={visit.patientId} data={assist.data} observations={d.data.observations} workups={wl.data?.workups ?? []} canDecide={canEdit(me, SECTION.diagnosisRx) && visit.status !== VISIT_STATUS.cancelled} onChanged={refresh} />
  ) : null;
  return (
    <ClinicalContext.Provider value={ctxValue}>
    <CaseToolsContext.Provider value={toolsBus}>
    <LockContext.Provider value={lock}>
    <VisitIdContext.Provider value={visit.id}>
    <CaseLists.Provider value={caseLists}>
    <VitalsContext.Provider value={{ patientId: patient.id, months: ageMonthsOn(patient.dob, visit.visitDate), sex: sexKey(patient.sex) }}>
    <div className={eyeClinic ? 'eye-visit' : ''}>
      <div className="card sticky visit-head">
        <div className="row between wrap">
          <div className="vh-id">
            <h2>
              <Link to={`/patients/${patient.id}`}>{patient.name}</Link> <span className="muted">{ageSex(patient)}</span>
            </h2>{' '}
            <span className="code">{patient.patientNo}</span> · visit {visit.visitDate} #{visit.queueNo} · {(visit.reasons || visit.reason) && <>{visit.reasons ? reasonText(visit.reasons.split(','), core.data?.visitReasons) : labelOf(visit.reason)} · </>}{labelOf(visit.status)}
            {d.data.doctorName && <> · {/^dr\b/i.test(d.data.doctorName) ? "" : "Dr "}{d.data.doctorName}</>}
            {visit.status !== VISIT_STATUS.cancelled && visit.visitDate === new Date().toLocaleDateString('en-CA') && (
              <> · Now at <VisitArea visitId={visit.id} canEdit={mayMove} /></>
            )}
          </div>
          <div className="row wrap">
            {mayMove && visit.status === VISIT_STATUS.waiting && <button onClick={() => status(VISIT_STATUS.engaged)}>{t('call')}</button>}
            {mayMove && visit.status === VISIT_STATUS.engaged && (
              <button onClick={() => (fu.data?.rules.box && fu.data.rules.onComplete ? setFuOpen('complete') : void status(VISIT_STATUS.completed))}>{t('complete')}</button>
            )}
            <FollowUpChip info={fu.data} onOpen={() => setFuOpen('edit')} />
            <button onClick={() => window.open(`/print/visit/${visit.id}`, '_blank')}>
              {t('print')} {t('caseP')}
            </button>
            {eyeClinic ? (
              <>
                <button onClick={() => window.open(`/print/eye-rx/${visit.id}?size=A4`, '_blank')}>{t('print')} eye prescription</button>
                <button
                  onClick={() => (glassesHeld.length ? setMsg(`Glasses Rx waits for the doctor: ${glassesHeld.join('; ')}`) : window.open(`/print/glasses/${visit.id}`, '_blank'))}
                  title={glassesHeld.length ? 'Waiting: confirm or dismiss the ADD suggestion first' : ''}
                  className={glassesHeld.length ? 'held' : ''}
                >
                  {t('print')} glasses Rx{glassesHeld.length ? ' (waiting)' : ''}
                </button>
              </>
            ) : (
              <button onClick={() => window.open(`/print/rx/${visit.id}?size=A5`, '_blank')}>
                {t('print')} {t('prescription')} A5
              </button>
            )}
            <button onClick={() => nav(`/visits/${visit.id}/estimate`)} title="Proposed surgery and its estimated costs, in the patient's language">
              Surgery estimate
            </button>
            {canEdit(me, SECTION.billing) && <button onClick={() => nav(`/billing/new?patient=${patient.id}&visit=${visit.id}`)}>{t('bill')}</button>}
          </div>
        </div>
        {msg && <p className="error">{msg}</p>}
        {fuOpen && fu.data && (
          <FollowUpBox
            info={fu.data}
            eyeClinic={!!eyeClinic}
            closing={fuOpen === 'complete'}
            onClose={() => setFuOpen(null)}
            onSaved={(close) => {
              if (close) {
                setFuOpen(null);
                if (fuOpen === 'complete') void status(VISIT_STATUS.completed);
              }
            }}
          />
        )}
        <LockBar />
        <div className="head-lines">
        <AlertBanner allergies={patient.allergies} riskNote={patient.riskNote} compact />
        <DuesLine patientId={patient.id} />
        <NotesLine patientId={patient.id} canEdit={canEdit(me, SECTION.registration) || canEdit(me, SECTION.queue) || canEdit(me, SECTION.examination) || canEdit(me, SECTION.diagnosisRx)} />
        <ReasonLine visitId={visit.id} canEdit={canEdit(me, SECTION.registration) || canEdit(me, SECTION.queue) || canEdit(me, SECTION.examination) || canEdit(me, SECTION.visionRefraction) || canEdit(me, SECTION.diagnosisRx)} />
        <OccupationLine patientId={patient.id} canEdit={canEdit(me, SECTION.registration) || canEdit(me, SECTION.examination) || canEdit(me, SECTION.visionRefraction) || canEdit(me, SECTION.diagnosisRx)} />
        <FlagsLine patientId={patient.id} visitId={visit.id} canEdit={canEdit(me, SECTION.registration) || canEdit(me, SECTION.queue) || canEdit(me, SECTION.examination) || canEdit(me, SECTION.visionRefraction) || canEdit(me, SECTION.diagnosisRx) || canEdit(me, SECTION.reports)} />
        {history.data && <HeaderStrip patientId={patient.id} h={history.data} canClear={canEdit(me, SECTION.diagnosisRx)} onChanged={() => history.refetch()} />}
        </div>
      </div>
      {eyeClinic ? (
        <div className="visit-split">
          {railNav(rail)}
          <div>
            {layout.filter((s) => before.includes(s.key)).map(cpCard)}
            <EyeCards visitId={visit.id} me={me} detail={d.data} cancelled={visit.status === VISIT_STATUS.cancelled} onSaved={refresh} defs={eyeDefs} />
            {layout.filter((s) => !before.includes(s.key)).flatMap(afterDx)}
            <ChargesCard visitId={visit.id} canEdit={[SECTION.visionRefraction, SECTION.examination, SECTION.diagnosisRx, SECTION.eyeExam, SECTION.eyeTests].some((x) => canEdit(me, x)) && visit.status !== VISIT_STATUS.cancelled} />
          </div>
          {panel}
        </div>
      ) : (
        <div className="visit-split">
          {railNav([...layout.map((s) => ({ key: s.key, title: s.title })), { key: 'CHARGES', title: 'Procedures for billing' }])}
          <div>
            {layout.map(cpCard)}
            <ChargesCard visitId={visit.id} canEdit={[SECTION.visionRefraction, SECTION.examination, SECTION.diagnosisRx, SECTION.eyeExam, SECTION.eyeTests].some((x) => canEdit(me, x)) && visit.status !== VISIT_STATUS.cancelled} />
          </div>
          {panel}
        </div>
      )}
    </div>
    </VitalsContext.Provider>
    </CaseLists.Provider>
    </VisitIdContext.Provider>
    </LockContext.Provider>
    </CaseToolsContext.Provider>
    </ClinicalContext.Provider>
  );
}

/** Workups belong to the eye modules (OPH masters). */
function eyeClinicWorkups(modules: string[] | undefined) {
  return !!modules?.includes('OPH');
}

/** The eye examination cards (M2), each guarded by its own tick box. */
function EyeCards({ visitId, me, detail, cancelled, onSaved, defs }: { visitId: string; me: SessionUser; detail: VisitDetail; cancelled: boolean; onSaved: () => void; defs: typeof EYE_SECTIONS }) {
  const lists = useEyeLists();
  if (!lists.data) return <div className="card muted">Loading eye lists…</div>;
  return (
    <>
      {defs.map((def) => {
        const p = {
          visitId,
          def,
          lists: lists.data!,
          saved: detail.observations.filter((o) => o.section === def.key),
          meta: detail.sections.find((s) => s.section === def.key),
          editable: canEdit(me, def.access) && !cancelled,
          onSaved,
        };
        switch (def.key) {
          case 'E-VA':
            return <VisionCard key={def.key} {...p} />;
          case 'E-RF':
            return <RefractionCard key={def.key} {...p} />;
          case 'E-K':
            return <KeratometryCard key={def.key} {...p} />;
          case 'E-IOP':
            return <IopCard key={def.key} {...p} />;
          case 'E-AS':
            return <SegmentCard key={def.key} kind="AS" {...p} />;
          case 'E-PS':
            return <SegmentCard key={def.key} kind="PS" {...p} />;
          case 'E-BIO':
            return <BiometryCard key={def.key} {...p} keratometry={detail.observations.filter((o) => o.section === 'E-K')} />;
          default:
            return null;
        }
      })}
    </>
  );
}

function SectionEditor(props: {
  visitId: string;
  layout: SectionLayout;
  options: Opt[];
  fieldNames: Record<string, string>;
  saved: Obs[];
  meta?: SectionRow;
  editable: boolean;
  onSaved: () => void;
}) {
  const { layout, options, fieldNames, saved, meta } = props;
  const lock = useContext(LockContext);
  const rules = useRules();
  // a locked visit opens for changes only after Edit with a reason (RUL-020)
  const editable = props.editable && (!lock.locked || !!lock.reason);
  const initial = useMemo(() => toEntries(layout, saved), [saved, layout]);
  const [entries, setEntries] = useState<Entry[]>(initial);
  const [dirty, setDirty] = useState(false);
  const [msg, setMsg] = useState('');
  // medicines: checks across the prescription (RUL-098 .. RUL-102) asked before saving
  const guard = useRef<null | (() => RxProblem[])>(null);
  const [warned, setWarned] = useState<RxProblem[] | null>(null);
  useEffect(() => {
    setEntries(initial);
    setDirty(false);
  }, [initial]);

  const opts = (field: string) => options.filter((o) => o.field === field);
  const { ranges: vitalRanges } = useContext(CaseLists);
  const update = (idx: number, values: Val[]) => {
    setEntries((all) => all.map((e, i) => (i === idx ? { ...e, values } : e)));
    setDirty(true);
  };
  const mainIdx = entries.findIndex((e) => e.group === 'main');

  const draft = useDraft(props.visitId, layout.key, entries, dirty, (e) => (setEntries(e), setDirty(true)));
  const save = async (anyway = false) => {
    setMsg('');
    const problems = guard.current?.() ?? [];
    if (problems.some((p) => p.level === 'stop')) return setMsg('Please fix the lines marked ✋ first.');
    const warns = problems.filter((p) => p.level === 'warn');
    if (warns.length && !anyway) return setWarned(warns);
    setWarned(null);
    try {
      const payload = entries.filter((e) => e.values.length).map((e) => ({ entryId: e.entryId, values: e.values }));
      const before = initial.filter((e) => e.values.length).map((e) => ({ entryId: e.entryId, values: e.values }));
      const url = `/api/visits/${props.visitId}/sections/${layout.key}`;
      const reason = lock.reason ?? undefined;
      await api(url, { method: 'PUT', body: { entries: payload, reason } });
      setDirty(false);
      setMsg(t('saved'));
      draft.clear();
      if (rules.on('RUL-018', true))
        offerUndo(`${layout.title} saved.`, async () => {
          await api(url, { method: 'PUT', body: { entries: before, reason: reason ?? (lock.locked ? 'Undo' : undefined) } });
          props.onSaved();
        });
      props.onSaved();
    } catch (e) {
      setMsg(errorText(e));
    }
  };

  const loadFrom = (incoming: ToolEntry[], mode: LoadMode) => {
    const loaded = toEntries(layout, entriesToObs(layout.key, incoming)).map((e) => ({ ...e, entryId: null }));
    setEntries((cur) => {
      if (mode === 'replace') return loaded;
      const out = cur.map((e) => ({ ...e }));
      const main = out.find((e) => e.group === 'main');
      const add = loaded.find((e) => e.group === 'main');
      if (main && add) {
        const have = new Set(main.values.map((v) => `${v.field}|${v.eye ?? ''}`));
        main.values = [...main.values, ...add.values.filter((v) => !have.has(`${v.field}|${v.eye ?? ''}`))];
      }
      return [...out, ...loaded.filter((e) => e.group !== 'main' && e.values.length)];
    });
    setDirty(true);
  };

  const prints = usePrints(props.visitId);
  const mark = prints.data?.prints[layout.key];
  const pState = printState(mark, meta?.updatedAt ?? meta?.performedAt);
  return (
    <div className={`card section ${pState === 'printed' ? 'printed' : pState === 'stale' ? 'printed-stale' : ''}`} id={layout.key}>
      <div className="row between">
        <h3>{layout.title}</h3>
        <span className="row tight" style={{ margin: 0 }}>
          <span className="muted small">
            {meta ? `${t('performedBy')}: ${meta.performedByName}, ${fmtDate(meta.performedAt)}${meta.updatedAt ? ` (changed ${fmtDate(meta.updatedAt)})` : ''}` : ''}
          </span>
          <SectionToolbar sectionKey={layout.key} title={layout.title} editable={editable} get={() => entries.map((e) => ({ values: e.values }))} load={loadFrom} />
          {meta && <SectionPrintButton visitId={props.visitId} what={layout.key} mark={mark} changedAt={meta.updatedAt ?? meta.performedAt} />}
        </span>
      </div>
      {editable && <DraftBar draft={draft} />}
      {layout.items.map((item, n) =>
        isRepeat(item) && item.display === 'family' ? (
          <div className="field-row" key={n}>
            <div className="field-label">{item.title}</div>
            <FamilyCard
              rows={entries.map((e, i) => ({ values: e.values, i, group: e.group })).filter((x) => x.group === n)}
              conditions={opts('HX-03')}
              relatives={opts('HX-04')}
              editable={editable}
              onChange={update}
              onAdd={(values) => (setEntries([...entries, { entryId: null, group: n, values }]), setDirty(true))}
              onRemove={(i) => (setEntries(entries.filter((_, j) => j !== i)), setDirty(true))}
            />
          </div>
        ) : isRepeat(item) && item.display === 'medicines' && rules.on('RUL-095', true) ? (
          <MedicineEditor
            key={n}
            title={item.title}
            rows={entries.map((e, i) => ({ e, i })).filter((x) => x.e.group === n)}
            notes={opts('RX-07')}
            editable={editable}
            guard={guard}
            visitId={props.visitId}
            dirty={dirty}
            onChange={update}
            onAdd={(values) => (setEntries((all) => [...all, { entryId: null, group: n, values }]), setDirty(true))}
            onRemove={(i) => (setEntries((all) => all.filter((_, j) => j !== i)), setDirty(true))}
            bunch={item.bunch ? (add, remove) => <Bunch group={item} rows={entries.map((e, i) => ({ e, i })).filter((x) => x.e.group === n)} onAdd={add} onRemove={remove} /> : undefined}
          />
        ) : isRepeat(item) ? (
          <RepeatEditor
            key={n}
            group={item}
            rows={entries.map((e, i) => ({ e, i })).filter((x) => x.e.group === n)}
            opts={opts}
            fieldNames={fieldNames}
            editable={editable}
            onChange={update}
            onAdd={(values) => (setEntries((all) => [...all, { entryId: null, group: n, values }]), setDirty(true))}
            onRemove={(i) => (setEntries((all) => all.filter((_, j) => j !== i)), setDirty(true))}
          />
        ) : item.field === 'VIS-09' ? (
          // vitals: one reading or several in the visit, each with its time and where it was taken (user 17 Dec 2026)
          <div className="field-row" key={n}>
            <div className="field-label">{item.label ?? fieldNames[item.field] ?? item.field}</div>
            <div className="vital-readings">
              {entries
                .map((e, i) => ({ e, i }))
                .filter((x) => x.e.group === 'main')
                .map(({ e, i }, k, all) => (
                  <div key={e.entryId ?? `new-${i}`} className={all.length > 1 ? 'vital-reading' : ''}>
                    <VitalsInput
                      opts={opts(item.field)}
                      mine={e.values}
                      editable={editable}
                      put={(v) => update(i, v)}
                      ranges={vitalRanges}
                      first={k === 0}
                      onRemove={k > 0 ? () => (setEntries((cur) => cur.filter((_, j) => j !== i)), setDirty(true)) : undefined}
                    />
                  </div>
                ))}
              {editable && (
                <button type="button" className="link" onClick={() => (setEntries((cur) => [...cur, { entryId: null, group: 'main', values: [] }]), setDirty(true))} title="Vitals taken again later (ward, pre-op, post-op ...)">
                  + Add another reading
                </button>
              )}
            </div>
          </div>
        ) : (
          <div className="field-row" key={n}>
            <div className="field-label">{item.label ?? fieldNames[item.field] ?? item.field}</div>
            <FieldInput use={item} values={entries[mainIdx]?.values ?? []} opts={opts(item.field)} editable={editable} onChange={(v) => update(mainIdx, v)} />
          </div>
        ),
      )}
      {editable && (
        <div className="row">
          <button className={dirty ? 'primary' : ''} disabled={!dirty} onClick={() => void save()}>
            {t('save')} {layout.title.toLowerCase()}
          </button>
          {msg && <span className="muted">{msg}</span>}
        </div>
      )}
      {editable && warned && (
        <div className="warn-box">
          <b>Please check before saving:</b>
          <ul>
            {warned.map((w, k) => (
              <li key={k}>
                Line {w.line + 1}: {w.text}
              </li>
            ))}
          </ul>
          <span className="row tight" style={{ margin: 0 }}>
            <button className="primary" autoFocus onClick={() => void save(true)}>
              Save anyway
            </button>
            <button onClick={() => setWarned(null)}>Go back and change</button>
          </span>
        </div>
      )}
    </div>
  );
}

const SHORTCUTS = 'Point + mouse wheel to choose · Tab / → next box · Shift+Tab / ← back · ↑ ↓ line above / below · ↓↓ (twice) new line · Enter pick / next · Ctrl+Del remove line';
const FOCUSABLE = 'input:not([disabled]):not([type=checkbox]), select:not([disabled]), textarea:not([disabled])';

/** Has this part of the row got a value? */
const partFilled = (p: FieldUse, values: Val[]) => values.some((v) => (p.kind === 'grade' ? /^GR-\d+$/.test(v.field) : v.field === p.field));

/**
 * Repeating lines (complaints, diagnoses, medicines). There is always one empty line at the bottom
 * ready to type in, so no "Add" click is needed; choosing a value moves to the next box, and the
 * last box of a line moves to the next line. Keyboard: Tab / arrows move box by box, ↑ ↓ line by
 * line, ↓ twice quickly jumps to the new line, Enter picks and moves on, Ctrl+Del removes a line.
 * Above it, the "bunch": the clinic's most used options as tick boxes (each user can switch it off).
 */
function RepeatEditor(props: {
  group: RepeatGroup;
  rows: { e: Entry; i: number }[];
  opts: (f: string) => Opt[];
  fieldNames: Record<string, string>;
  editable: boolean;
  onChange: (i: number, v: Val[]) => void;
  onAdd: (values: Val[]) => void;
  onRemove: (i: number) => void;
}) {
  const { rows, opts, fieldNames, editable } = props;
  const { modules } = useContext(CaseLists);
  const rules = useRules();
  // body site column (VIS-03): CORE clinics (RUL-092); eye clinics keep RE / LE / BE unless RUL-093
  const eyeOn = !!modules?.includes('OPH');
  const siteOn = rules.on('RUL-092', true) && (!eyeOn || rules.on('RUL-093'));
  const group = siteOn ? props.group : { ...props.group, parts: props.group.parts.filter((p) => !p.site) };
  const tableRef = useRef<HTMLTableElement>(null);
  const pending = useRef<{ row: number; col: number } | null>(null);
  const lastKey = useRef(0);
  const lastDown = useRef(0);
  const lines = editable ? [...rows.map((r) => ({ values: r.e.values, i: r.i as number | null })), { values: [] as Val[], i: null }] : rows.map((r) => ({ values: r.e.values, i: r.i as number | null }));

  // focus asked for by the last change, once the new line is on screen
  useEffect(() => {
    const want = pending.current;
    if (!want || !tableRef.current) return;
    pending.current = null;
    focusCell(want.row, want.col);
  });

  /** Focus the first box of a cell (or the next cell that has one). */
  function focusCell(row: number, col: number) {
    const t = tableRef.current;
    if (!t) return;
    for (let r = row, c = col; r < lines.length + 1; r++, c = 0) {
      for (; c < group.parts.length; c++) {
        const el = t.querySelector<HTMLElement>(`tr[data-row="${r}"] td[data-col="${c}"]`)?.querySelector<HTMLElement>(FOCUSABLE);
        if (el) return el.focus();
      }
    }
  }
  const boxes = () => Array.from(tableRef.current?.querySelectorAll<HTMLElement>(`tbody ${FOCUSABLE}`) ?? []);
  const where = (el: Element) => ({ row: Number(el.closest('tr')?.getAttribute('data-row')), col: Number(el.closest('td')?.getAttribute('data-col')) });

  const change = (pos: number, line: { values: Val[]; i: number | null }, col: number, values: Val[], fromKey: boolean) => {
    const p = group.parts[col]!;
    const filledNow = !partFilled(p, line.values) && partFilled(p, values);
    // a picked value moves on (a select changed by typing letters waits for Tab / Enter)
    if (filledNow && (p.kind === 'search' || (p.kind === 'one' && !fromKey))) pending.current = col + 1 < group.parts.length ? { row: pos, col: col + 1 } : { row: pos + 1, col: 0 };
    if (line.i == null) {
      if (values.length) props.onAdd(values);
    } else props.onChange(line.i, values);
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    lastKey.current = Date.now();
    if (e.defaultPrevented) return;
    const el = e.target as HTMLElement;
    if (!el.matches(FOCUSABLE)) return;
    const all = boxes();
    const k = all.indexOf(el);
    const at = where(el);
    const isText = el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement;
    const caretStart = isText ? (el as HTMLInputElement).selectionStart === 0 && (el as HTMLInputElement).selectionEnd === 0 : true;
    const caretEnd = isText ? (el as HTMLInputElement).selectionStart === (el as HTMLInputElement).value.length : true;
    const go = (to: HTMLElement | undefined) => {
      if (!to) return;
      e.preventDefault();
      to.focus();
    };
    const sameColIn = (row: number) => {
      const inRow = all.filter((x) => where(x).row === row);
      return inRow.find((x) => where(x).col >= at.col) ?? inRow.at(-1);
    };
    switch (e.key) {
      case 'ArrowRight':
        if (caretEnd) go(all[k + 1]);
        break;
      case 'ArrowLeft':
        if (caretStart) go(all[k - 1]);
        break;
      case 'ArrowDown': {
        const now = Date.now();
        if (now - lastDown.current < 450 && editable) {
          lastDown.current = 0;
          e.preventDefault();
          focusCell(lines.length - 1, 0);
          break;
        }
        lastDown.current = now;
        const to = sameColIn(at.row + 1);
        if (to) go(to);
        else e.preventDefault();
        break;
      }
      case 'ArrowUp':
        go(sameColIn(at.row - 1));
        if (el instanceof HTMLSelectElement) e.preventDefault();
        break;
      case 'Enter':
        if (el instanceof HTMLTextAreaElement) break;
        go(all[k + 1]);
        break;
      case 'Delete':
        if (e.ctrlKey && editable) {
          const line = lines[at.row];
          if (line?.i != null) {
            e.preventDefault();
            pending.current = { row: at.row, col: 0 };
            props.onRemove(line.i);
          }
        }
        break;
    }
  };

  return (
    <div className="repeat">
      <div className="field-label">{group.title}</div>
      {editable && group.bunch && <Bunch group={group} rows={rows} onAdd={props.onAdd} onRemove={props.onRemove} />}
      {editable && <div className="shortcuts">{SHORTCUTS}</div>}
      <table className="data small repeat-table" ref={tableRef} onKeyDown={onKeyDown}>
        <thead>
          <tr>
            {group.parts.map((p) => (
              <th key={p.field}>{p.label ?? fieldNames[p.field] ?? p.field}</th>
            ))}
            <th />
          </tr>
        </thead>
        <tbody>
          {lines.map((line, pos) => (
            <tr key={line.i ?? 'new'} data-row={pos} className={line.i == null ? 'new-line' : ''}>
              {group.parts.map((p, col) => (
                <td key={p.field} data-col={col}>
                  <FieldInput use={p} values={line.values} opts={opts(p.field)} editable={editable} onChange={(v) => change(pos, line, col, v, Date.now() - lastKey.current < 400 || changedByWheel())} compact />
                </td>
              ))}
              <td>
                {editable && line.i != null && (
                  <button className="link" tabIndex={-1} onClick={() => props.onRemove(line.i!)} title="Remove this line (Ctrl+Del)">
                    ✕
                  </button>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Per-user (on this PC) switch for the bunch; on by default. */
function useBunchSwitch(field: string): [boolean, (on: boolean) => void] {
  const { userId } = useContext(CaseLists);
  const key = `avc.bunch-off.${userId ?? 'all'}`;
  const read = () => {
    try {
      return !(JSON.parse(localStorage.getItem(key) ?? '[]') as string[]).includes(field);
    } catch {
      return true;
    }
  };
  const [on, setOn] = useState(read);
  const set = (v: boolean) => {
    try {
      const off = new Set(JSON.parse(localStorage.getItem(key) ?? '[]') as string[]);
      if (v) off.delete(field);
      else off.add(field);
      localStorage.setItem(key, JSON.stringify([...off]));
    } catch {
      /* private mode: the switch lasts for this screen only */
    }
    setOn(v);
  };
  return [on, set];
}

/** The clinic's most used options for the first field of a repeating list, as tick boxes. */
function Bunch({ group, rows, onAdd, onRemove }: { group: RepeatGroup; rows: { e: Entry; i: number }[]; onAdd: (values: Val[]) => void; onRemove: (i: number) => void }) {
  const field = group.parts[0]!.field;
  const { canArrange } = useContext(CaseLists);
  const [on, setOn] = useBunchSwitch(field);
  const q = useFrequent(field, 24, on);
  if (q.data) seedLabels(q.data.options);
  const rowOf = (code: string) => rows.find((r) => r.e.values.some((v) => v.field === field && v.code === code));
  return (
    <div className="bunch">
      <div className="row between tight" style={{ margin: 0 }}>
        <span className="muted small">{on ? `${group.bunch}: tick to add a line` : ''}</span>
        <label className="switch small" title="Show or hide the ready list (only for you)">
          <input type="checkbox" checked={on} onChange={(e) => setOn(e.target.checked)} /> bunch
        </label>
      </div>
      {on && q.data && (
        <OrderedChips
          field={field}
          items={q.data.options}
          canArrange={!!canArrange}
          isOn={(c) => !!rowOf(c)}
          onToggle={(c) => {
            const r = rowOf(c);
            if (r) onRemove(r.i);
            else onAdd([{ field, code: c }]);
          }}
        />
      )}
      {on && q.data && !q.data.options.length && <span className="muted small">Nothing used yet: type in the line below.</span>}
    </div>
  );
}

/** One field inside an entry. Reads and writes only that field's values in the entry. */
function FamilyCard(props: Omit<Parameters<typeof FamilyEditor>[0], 'order'>) {
  const { quick } = useContext(CaseLists);
  return <FamilyEditor {...props} order={quick.filter((g) => g.field === 'HX-03').flatMap((g) => g.options)} />;
}

/** A small number box: type it, or point and turn the wheel (1 a step, from 0 to 999). */
function NumWheel({ value, onChange, disabled }: { value: string; onChange: (v: string) => void; disabled?: boolean }) {
  const ref = useRef<HTMLInputElement>(null);
  const live = useRef({ value, onChange });
  live.current = { value, onChange };
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const wheel = (e: WheelEvent) => {
      if (el.disabled || e.deltaY === 0) return;
      e.preventDefault();
      el.focus({ preventScroll: true });
      const n = Math.min(999, Math.max(0, (Number(live.current.value) || 0) + (e.deltaY < 0 ? 1 : -1)));
      live.current.onChange(n ? String(n) : '');
    };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => el.removeEventListener('wheel', wheel);
  }, []);
  return (
    <input
      ref={ref}
      className="num since-num"
      disabled={disabled}
      inputMode="numeric"
      placeholder="no."
      value={value}
      onChange={(e) => onChange(e.target.value.replace(/[^\d]/g, '').slice(0, 3))}
    />
  );
}

export function FieldInput({ use, values, opts, editable, onChange, compact }: { use: FieldUse; values: Val[]; opts: Opt[]; editable: boolean; onChange: (v: Val[]) => void; compact?: boolean }) {
  const { groups: allGroups, ranges, quick, canPin, modules, firsts } = useContext(CaseLists);
  const rules = useRules();
  // specialty defaults: every option stays; the specialty's usual ones come first (a top group, or the top of a list)
  const first = firsts?.[use.field];
  const groups = first?.codes.length && allGroups.some((g) => g.field === use.field) ? [{ code: `first-${use.field}`, field: use.field, group: `Common in ${first.specialty.join(' / ')}`, many: allGroups.some((g) => g.field === use.field && g.many), options: first.codes }, ...allGroups] : allGroups;
  if (first?.codes.length) opts = [...first.codes.map((c) => opts.find((o) => o.code === c)).filter((o): o is Opt => !!o), ...opts.filter((o) => !first.codes.includes(o.code))];
  // Since as a number + unit (RUL-091); Off: one pick list as before
  if (use.kind === 'number-unit' && use.field === 'VIS-04' && !rules.on('RUL-091', true)) use = { ...use, kind: 'one' };
  const isGrade = use.kind === 'grade';
  const mine = values.filter((v) => (isGrade ? /^GR-\d+$/.test(v.field) : v.field === use.field));
  const others = values.filter((v) => !(isGrade ? /^GR-\d+$/.test(v.field) : v.field === use.field));
  const fieldGroups = groups.filter((g) => g.field === use.field);
  const put = (vals: Val[]) => onChange([...others, ...vals]);
  const eye = mine[0]?.eye ?? null;
  const eyeSel = use.eye && (!modules || modules.includes('OPH') || modules.includes('OPT')) ? (
    <select className={`eye ${eye ? '' : 'hinted'}`} disabled={!editable} value={eye ?? ''} onChange={(e) => put(mine.map((v) => ({ ...v, eye: e.target.value || null })))}>
      <option value="">eye</option>
      {EYES.map((x) => (
        <option key={x}>{x}</option>
      ))}
    </select>
  ) : null;

  if (use.kind === 'number-unit' && fieldGroups.length) {
    // number first, then the unit from grouped picks; a unit "without a number" (just now, since birth) clears it
    const v0 = mine[0];
    const noNumber = new Set(fieldGroups.filter((g) => /without/i.test(g.group)).flatMap((g) => g.options));
    const unitOpts = opts.filter((o) => fieldGroups.some((g) => g.options.includes(o.code)));
    const setVal = (num: string | null, code: string | null) => put(num || code ? [{ field: use.field, num: code && noNumber.has(code) ? null : num, code }] : []);
    return (
      <span className="row tight since">
        <NumWheel disabled={!editable || (!!v0?.code && noNumber.has(v0.code))} value={v0?.num ?? ''} onChange={(n) => setVal(n || null, v0?.code ?? null)} />
        <GroupedPick single hint={use.hint} opts={unitOpts} groups={fieldGroups} picked={v0?.code ? [v0.code] : []} disabled={!editable} onChange={(codes) => setVal(v0?.num ?? null, codes[0] ?? null)} />
      </span>
    );
  }
  if ((use.kind === 'one' || use.kind === 'many') && fieldGroups.length) {
    return (
      <span className="row tight">
        <GroupedPick hint={use.hint} opts={opts} groups={fieldGroups} picked={mine.map((v) => v.code!).filter(Boolean)} disabled={!editable} onChange={(codes) => put(codes.map((c) => ({ field: use.field, code: c, eye })))} />
        {eyeSel}
      </span>
    );
  }
  switch (use.kind) {
    case 'grade':
      return <GradePick values={values} editable={editable} onChange={put} />;
    case 'one':
      return (
        <span className="row tight">
          <select disabled={!editable} className={mine[0]?.code ? '' : 'hinted'} value={mine[0]?.code ?? ''} onChange={(e) => put(e.target.value ? [{ field: use.field, code: e.target.value, eye }] : [])}>
            <option value="">{use.hint ?? ''}</option>
            {opts.map((o) => (
              <option key={o.code} value={o.code}>
                {o.label}
              </option>
            ))}
            {mine[0]?.code && !opts.some((o) => o.code === mine[0]!.code) && <option value={mine[0].code}>{labelOf(mine[0].code)}</option>}
          </select>
          {eyeSel}
        </span>
      );
    case 'many': {
      const on = new Set(mine.map((v) => v.code));
      const short = quick.filter((g) => g.field === use.field);
      if (!compact && short.length)
        return <QuickTickPick field={use.field} opts={opts} groups={short} picked={mine.map((v) => v.code!).filter(Boolean)} editable={editable} canPin={canPin} onChange={(codes) => put(codes.map((c) => ({ field: use.field, code: c, eye })))} />;
      if (compact) {
        // Inside a table row a long tick list is too tall: show the picked items and a "+ add" list.
        return (
          <span className="chips">
            {mine.map((v) => (
              <span key={v.code ?? v.text} className="chip on">
                {labelOf(v.code)}
                {editable && (
                  <button className="link" onClick={() => put(mine.filter((x) => x.code !== v.code))} title="Remove">
                    ✕
                  </button>
                )}
              </span>
            ))}
            {editable && (
              <AddSelect options={opts.filter((o) => !on.has(o.code)).map((o) => ({ value: o.code, label: o.label }))} onAdd={(code) => put([...mine, { field: use.field, code, eye }])} />
            )}
          </span>
        );
      }
      return <ManyChips use={use} opts={opts} mine={mine} eye={eye} editable={editable} put={put} eyeSel={eyeSel} />;
    }
    case 'number-per-option':
    case 'text-per-option':
      if (use.field === 'VIS-09') return <VitalsInput opts={opts} mine={mine} editable={editable} put={put} ranges={ranges} />;
      return (
        <span className="chips">
          {opts.map((o) => {
            const v = mine.find((x) => x.code === o.code);
            const unit = /\(([^)]+)\)\s*$/.exec(o.label)?.[1] ?? null;
            const isNum = use.kind === 'number-per-option';
            return (
              <label key={o.code} className="param">
                {o.label}
                {isNum && ranges[o.code] ? (
                  <WheelInput
                    disabled={!editable}
                    ranges={ranges[o.code]!}
                    value={v?.num ?? ''}
                    onChange={(raw) => {
                      const val = raw.trim();
                      const rest = mine.filter((x) => x.code !== o.code);
                      put(val ? [...rest, { field: use.field, code: o.code, num: val, unit }] : rest);
                    }}
                  />
                ) : (
                  <input
                    disabled={!editable}
                    inputMode={isNum ? 'decimal' : undefined}
                    value={(isNum ? v?.num : v?.text) ?? ''}
                    onChange={(e) => {
                      const val = e.target.value.trim();
                      const rest = mine.filter((x) => x.code !== o.code);
                      put(val ? [...rest, { field: use.field, code: o.code, ...(isNum ? { num: val, unit } : { text: val }) }] : rest);
                    }}
                  />
                )}
              </label>
            );
          })}
        </span>
      );
    case 'number-unit':
      return (
        <span className="row tight">
          <input
            className="num"
            disabled={!editable}
            placeholder="e.g. 5"
            inputMode="decimal"
            value={mine[0]?.num ?? ''}
            onChange={(e) => put(e.target.value || mine[0]?.code ? [{ field: use.field, num: e.target.value || null, code: mine[0]?.code ?? null }] : [])}
          />
          <select disabled={!editable} value={mine[0]?.code ?? ''} onChange={(e) => put([{ field: use.field, num: mine[0]?.num ?? null, code: e.target.value || null }].filter((v) => v.num || v.code))}>
            <option value="" />
            {opts.map((o) => (
              <option key={o.code} value={o.code}>
                {o.label}
              </option>
            ))}
          </select>
        </span>
      );
    case 'text':
      return <textarea disabled={!editable} value={mine[0]?.text ?? ''} onChange={(e) => put(e.target.value ? [{ field: use.field, text: e.target.value }] : [])} />;
    case 'icd':
      return <IcdPick values={values} value={mine[0]?.text ?? null} editable={editable} onPick={(c) => put(c ? [{ field: use.field, text: c }] : [])} />;
    case 'search':
      return (
        <span className="row tight">
          <SearchPick field={use.field} value={mine[0] ?? null} editable={editable} hint={use.hint} onPick={(v) => put(v ? [{ ...v, eye }] : [])} />
          {eyeSel}
        </span>
      );
  }
}

/** A tick list of a field in the clinic's chosen order (most used first, or fixed by dragging). */
function ManyChips({ use, opts, mine, eye, editable, put, eyeSel }: { use: FieldUse; opts: Opt[]; mine: Val[]; eye: string | null; editable: boolean; put: (v: Val[]) => void; eyeSel: React.ReactNode }) {
  const { canArrange, topics } = useContext(CaseLists);
  const used = useFrequent(use.field, 60, opts.length > 3);
  const on = new Set(mine.map((v) => v.code));
  return (
    <span className="row tight" style={{ alignItems: 'flex-start' }}>
      <OrderedChips
        field={use.field}
        items={byUse(opts, used.data?.options)}
        topics={topics}
        complete
        canArrange={!!canArrange && editable && opts.length > 3}
        disabled={!editable}
        isOn={(c) => on.has(c)}
        onToggle={(c) => put(on.has(c) ? mine.filter((v) => v.code !== c) : [...mine, { field: use.field, code: c, eye }])}
      />
      {eyeSel}
    </span>
  );
}

/** Type to search a long master list; Enter on no match keeps the typed words as text. */
function SearchPick({ field, value, editable, hint, onPick }: { field: string; value: Val | null; editable: boolean; hint?: string; onPick: (v: Val | null) => void }) {
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const [hi, setHi] = useState(0);
  const changing = useRef(false);
  const res = useQuery({
    queryKey: ['opt-search', field, q],
    enabled: open && q.length >= 2,
    queryFn: () => api<{ options: Opt[] }>(`/api/lists/options?field=${field}&q=${encodeURIComponent(q)}&limit=15`),
  });
  if (res.data) seedLabels(res.data.options);
  if (value && !open) {
    return (
      <span className="picked">
        {value.code ? labelOf(value.code) : <em>{value.text}</em>}
        {editable && (
          <button className="link" tabIndex={-1} onClick={() => ((changing.current = true), onPick(null), setOpen(true))}>
            change
          </button>
        )}
      </span>
    );
  }
  if (!editable) return <span className="muted">—</span>;
  return (
    <span className="search-pick">
      <input
        value={q}
        autoFocus={changing.current}
        placeholder={hint ?? 'type to search'}
        onFocus={() => ((changing.current = false), setOpen(true))}
        onBlur={() => setOpen(false)}
        onChange={(e) => (setQ(e.target.value), setOpen(true), setHi(0))}
        onKeyDown={(e) => {
          const list = res.data?.options ?? [];
          const listOpen = open && q.length >= 2 && list.length > 0;
          if (listOpen && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
            // move in the list, not between boxes
            e.preventDefault();
            setHi((h) => Math.max(0, Math.min(list.length, h + (e.key === 'ArrowDown' ? 1 : -1))));
            return;
          }
          if (e.key === 'Escape') return setOpen(false);
          if (e.key === 'Enter') {
            if (!q.trim()) return; // empty box: Enter moves on
            e.preventDefault();
            const pick = list[hi];
            if (pick) onPick({ field, code: pick.code });
            else onPick({ field, text: q.trim() });
            setQ('');
            setOpen(false);
          }
        }}
      />
      {open && q.length >= 2 && (
        <ul className="dropdown">
          {res.data?.options.map((o, n) => (
            <li key={o.code} className={n === hi ? 'hi' : ''} onMouseDown={() => (onPick({ field, code: o.code }), setQ(''), setOpen(false))}>
              {o.label}
            </li>
          ))}
          {res.data && (
            <li className={`muted ${hi === res.data.options.length ? 'hi' : ''}`} onMouseDown={() => (onPick({ field, text: q.trim() }), setQ(''), setOpen(false))}>
              Use “{q.trim()}” as typed
            </li>
          )}
        </ul>
      )}
    </span>
  );
}

/**
 * ICD-10 code for a diagnosis line. When a diagnosis is picked and no code is set yet, the
 * code suggested from its words is filled in; the doctor can change or clear it.
 */
function IcdPick({ values, value, editable, onPick }: { values: Val[]; value: string | null; editable: boolean; onPick: (code: string | null) => void }) {
  const dx = values.find((v) => v.field === 'DX-01');
  const dxLabel = dx ? (dx.code ? labelOf(dx.code) : dx.text ?? '') : '';
  const icd = useIcd10();
  const suggestion = icd?.suggest(dxLabel) ?? null;
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const [cleared, setCleared] = useState(false);
  const lastAuto = useRef<string | null>(null);
  useEffect(() => {
    // Fill the suggestion while the field is empty, and follow a changed diagnosis
    // as long as the code shown is still the one we suggested (not a hand pick).
    if (!editable || cleared || !suggestion) return;
    if (!value || value === lastAuto.current) {
      lastAuto.current = suggestion;
      if (value !== suggestion) onPick(suggestion);
    }
  }, [dxLabel, icd]);
  if (value && !open)
    return (
      <span className="picked icd" title={icd?.title(value) ?? ''}>
        <span className="code">{value}</span> <span className="small">{icd?.title(value)}</span>
        {editable && (
          <button className="link" onClick={() => (setOpen(true), setCleared(true), onPick(null))}>
            change
          </button>
        )}
      </span>
    );
  if (!editable) return <span className="muted">—</span>;
  const hits = !icd ? [] : q.trim() ? icd.search(q) : suggestion ? icd.block(suggestion) : [];
  return (
    <span className="search-pick">
      <input value={q} placeholder="ICD-10 code or words" onFocus={() => setOpen(true)} onClick={() => setOpen(true)} onChange={(e) => (setQ(e.target.value), setOpen(true))} onBlur={() => setTimeout(() => setOpen(false), 150)} />
      {open && hits.length > 0 && (
        <ul className="dropdown">
          {hits.map((h) => (
            <li key={h.code} onMouseDown={() => (onPick(h.code), setQ(''), setOpen(false))}>
              <span className="code">{h.code}</span> {h.title}
            </li>
          ))}
        </ul>
      )}
    </span>
  );
}
