import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { makeIcd10, type AssistAction, type Flag, type Icd10List, type Suggestion, type ValueSpec, type VisitPoints } from '@avc/shared';
import { api } from '../api';
import { seedLabels } from '../lists';
import { groupEntries } from '../eye/common';
import type { Obs, Val } from '../pages/Visit';

export function useIcd10() {
  const q = useQuery({ queryKey: ['lists', 'icd10'], queryFn: () => api<Icd10List>('/api/lists/icd10'), staleTime: 10 * 60_000 });
  return useMemo(() => (q.data ? makeIcd10(q.data) : null), [q.data]);
}

export type WorkupDef = { code: string; diagnosis: string; links: string | null; followUp: string | null; items: { code: string; type: 'S' | 'G' | 'I' | 'V'; text: string; spec: ValueSpec | null }[] };
export type ScaleDef = { field: string; scale: string; group: string; source: string | null; options: { code: string; label: string; criteria: string | null; next: string | null }[] };

export function useWorkupLists() {
  const q = useQuery({ queryKey: ['lists', 'workups'], queryFn: () => api<{ workups: WorkupDef[]; scales: ScaleDef[] }>('/api/lists/workups'), staleTime: 10 * 60_000 });
  if (q.data) seedLabels(q.data.scales.flatMap((s) => s.options.map((o) => ({ code: o.code, label: o.label }))));
  return q;
}

export type Decision = { key: string; decision: 'confirmed' | 'dismissed'; note: string | null; by: string; at: string };
export type AssistItem = Suggestion & { decision: Decision | null };
export type AssistData = { suggestions: AssistItem[]; workups: { code: string; why: 'diagnosis' | 'saved' | 'suggested'; dx?: string }[]; blockers: { close: string[]; glasses: string[] } };

export function useAssist(visitId: string | undefined) {
  return useQuery({ queryKey: ['assist', visitId], enabled: !!visitId, queryFn: () => api<AssistData>(`/api/visits/${visitId}/assist`) });
}

export type ActiveDx = { key: string; label: string; eye: string | null; icd: string | null; since: string; lastSeen: string; status: string | null; grade: { code: string; label: string; date: string } | null; gradeBefore: { label: string; date: string } | null };
export type HistoryFlag = Flag & { key: string; cleared: { note: string; by: string; at: string } | null };
export type History = {
  asOf: string | null;
  diagnoses: ActiveDx[];
  flags: HistoryFlag[];
  pending: string[];
  alerts: string[];
  lastVisit: { id: string; date: string; doctor: string | null; diagnoses: string[]; plan: string[] } | null;
  visits: { id: string; date: string; mode: string; reason: string | null; status: string; doctor: string | null; complaints: string[]; diagnoses: string[]; procedures: string[]; medicines: { text: string; eye: string | null }[]; billPaise: number | null }[];
  points: VisitPoints[];
  labels: Record<string, string>;
  status?: { diabetic: string | null; lastSurgery: { date: string; what: string } | null };
};

export function useHistory(patientId: string | undefined, visitId?: string) {
  return useQuery({
    queryKey: ['history', patientId, visitId ?? ''],
    enabled: !!patientId,
    queryFn: () => api<History>(`/api/patients/${patientId}/history${visitId ? `?visit=${visitId}` : ''}`),
  });
}

/**
 * Carry out what a suggestion offers, then record the doctor's answer. Each action writes the
 * section the doctor would have written by hand, so "performed by" and the activity log show it.
 */
export async function applyAction(visitId: string, observations: Obs[], a: AssistAction, patientId?: string) {
  const entriesOf = (section: string) => groupEntries(observations.filter((o) => o.section === section));
  const putSection = (section: string, entries: { entryId: string | null; values: Val[] }[]) =>
    api(`/api/visits/${visitId}/sections/${section}`, { method: 'PUT', body: { entries: entries.filter((e) => e.values.length) } });
  switch (a.kind) {
    case 'add-diagnosis': {
      const e = entriesOf('DX');
      // a suggested diagnosis goes in as Provisional (FC-36: never coded as confirmed by the software)
      const values: Val[] = [a.option ? { field: 'DX-01', code: a.option, eye: a.eye } : { field: 'DX-01', text: a.label, eye: a.eye }, { field: 'DX-02', code: 'DX-02-001' }];
      await putSection('DX', [...e, { entryId: null, values }]);
      return;
    }
    case 'set-add': {
      const e = entriesOf('E-RF');
      const i = e.findIndex((x) => x.values.some((v) => v.field === 'RF-01' && v.code === 'RF-01-004'));
      if (i < 0) throw new Error('There is no final glasses Rx row to put the ADD in');
      const row = e[i]!;
      let values = row.values.filter((v) => v.field !== 'RF-05');
      for (const [eye, add] of Object.entries(a.values)) if (add != null) values = [...values, { field: 'RF-05', eye, num: add.toFixed(2), unit: 'D' }];
      e[i] = { ...row, values };
      await putSection('E-RF', e);
      return;
    }
    case 'set-follow-up': {
      const e = entriesOf('ADV');
      const main = e[0] ?? { entryId: null, values: [] };
      const next = { ...main, values: [...main.values.filter((v) => v.field !== 'ADV-04'), { field: 'ADV-04', code: a.option }] };
      await putSection('ADV', [next, ...e.slice(1)]);
      return;
    }
    case 'add-advice': {
      const e = entriesOf('ADV');
      const main = e[0] ?? { entryId: null, values: [] };
      const note = main.values.find((v) => v.field === 'ADV-07')?.text ?? '';
      if (note.includes(a.text)) return;
      const next = { ...main, values: [...main.values.filter((v) => v.field !== 'ADV-07'), { field: 'ADV-07', text: note ? `${note}\n${a.text}` : a.text }] };
      await putSection('ADV', [next, ...e.slice(1)]);
      return;
    }
    case 'open-workup':
      return;
    case 'add-flag': {
      if (!patientId) throw new Error('Open the visit to flag the patient');
      await api(`/api/patients/${patientId}/flags`, { body: { code: a.code, note: a.note ?? null, visitId } });
      return;
    }
  }
}

export async function decide(visitId: string, key: string, decision: 'confirmed' | 'dismissed', note?: string | null) {
  await api(`/api/visits/${visitId}/assist/decide`, { body: { key, decision, note: note ?? null } });
}
