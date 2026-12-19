import { useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import type { CountryCode, SectionLayout } from '@avc/shared';
import { api } from './api';

export type Opt = { code: string; label: string; field?: string; module?: string };

export type FormOpt = { code: string; label: string; value: string };

export type PayerField = { code: string; key: string; label: string; kind: 'text' | 'date' | 'number' | 'list'; list: string | null; payers: string[]; required: boolean };

export type CoreLists = {
  referralTypes: Opt[];
  payerTypes: Opt[];
  appointmentStatuses: Opt[];
  visitReasons: Opt[];
  visitModes: Opt[];
  visitStatuses: Opt[];
  paymentMethods: Opt[];
  discountTypes: Opt[];
  billStatuses: Opt[];
  /** CORE "Form lists": value = what the record stores (M, A+, 10). */
  sexes: FormOpt[];
  bloodGroups: FormOpt[];
  appointmentLengths: FormOpt[];
  visitCancelReasons: FormOpt[];
  billCancelReasons: FormOpt[];
  familyRelations: FormOpt[];
  /** CORE "Country codes" (RUL-087). */
  countryCodes: CountryCode[];
  /** CORE "Payer details" boxes (RUL-089) and their pick lists by list code (INS, TPA, GVS, PHR). */
  payerFields: PayerField[];
  payerLists: Record<string, FormOpt[]>;
  doctors: { id: string; name: string; kind: string | null; specialty: string | null; departmentId: string | null }[];
  /** Organisation setup (Z1): CORE "Form lists" DRK, STD, DTL, MCL, SSN, SCP, BRM, CDP. */
  doctorKinds: FormOpt[];
  designations: FormOpt[];
  titles: FormOpt[];
  councils: FormOpt[];
  sessions: FormOpt[];
  sittingPatterns: FormOpt[];
  branchModes: FormOpt[];
  departmentStarters: FormOpt[];
};

export function useCoreLists() {
  return useQuery({ queryKey: ['lists', 'core'], queryFn: () => api<CoreLists>('/api/lists/core'), staleTime: 5 * 60_000 });
}

export type CasePaperLists = {
  layout: SectionLayout[];
  fields: { fieldCode: string; field: string; howRecorded: string | null; eye: string | null }[];
  options: Opt[];
  modules: string[];
  /** Option groups (CORE "Option groups"): severity | grade | course | location ... */
  groups?: { code: string; field: string; group: string; many: boolean; options: string[] }[];
  /** Vital ranges by option code (CORE "Value ranges"). */
  /** Specialty defaults (CORE "Specialty defaults"): options shown first for the specialties switched on. */
  firsts?: Record<string, { codes: string[]; specialty: string[] }>;
  /** Tick list topics (CORE "Tick list topics", RUL-106) */
  topics?: { code: string; field: string; topic: string; options: string[] }[];
  ranges?: Record<string, { from: number; to: number; step: number; unit: string | null; usual: string | null; normal: number | null; name: string }[]>;
};

export function useCasePaperLists() {
  return useQuery({ queryKey: ['lists', 'casepaper'], queryFn: () => api<CasePaperLists>('/api/lists/casepaper'), staleTime: 5 * 60_000 });
}

/** Labels for saved codes, including retired ones. Cached across screens. */
const labelCache = new Map<string, string>();
export function useLabels(codes: (string | null | undefined)[]) {
  const [, force] = useState(0);
  const need = [...new Set(codes.filter((c): c is string => !!c && !labelCache.has(c)))];
  const key = need.sort().join(',');
  useEffect(() => {
    if (!need.length) return;
    let live = true;
    api<{ labels: Record<string, string> }>('/api/lists/labels', { body: { codes: need } }).then((r) => {
      for (const c of need) labelCache.set(c, r.labels[c] ?? c);
      if (live) force((n) => n + 1);
    });
    return () => {
      live = false;
    };
  }, [key]);
  return (code: string | null | undefined) => (code ? labelCache.get(code) ?? code : '');
}

export function seedLabels(opts: Opt[]) {
  for (const o of opts) labelCache.set(o.code, o.label);
}

export function labelOf(code: string | null | undefined) {
  return code ? labelCache.get(code) ?? code : '';
}

/** The doctor to fill in when nobody picked one: the clinic's only doctor, else nobody. */
export function soleDoctor(lists: CoreLists | undefined): string {
  return lists?.doctors.length === 1 ? lists.doctors[0]!.id : '';
}

export type ScreenRule = { code: string; screen: string; section: string; field: string; rule: string; kind: 'switch' | 'number'; defaultValue: boolean | number; value: boolean | number };

/** Screen rules (CORE "Screen rules", Settings > Rules), with helpers that fall back to the default. */
export function useRules() {
  const q = useQuery({ queryKey: ['rules'], queryFn: () => api<{ rules: ScreenRule[] }>('/api/rules'), staleTime: 60_000 });
  const map = new Map((q.data?.rules ?? []).map((r) => [r.code, r.value]));
  return {
    ...q,
    on: (code: string, fallback = false) => {
      const v = map.get(code);
      return typeof v === 'boolean' ? v : fallback;
    },
    num: (code: string, fallback: number) => {
      const v = map.get(code);
      return typeof v === 'number' ? v : fallback;
    },
  };
}

export type Area = { code: string; key: string; name: string; module: string };

/** Patient areas (CORE "Patient areas", ARE codes) of the modules switched on, with the waiting limits (RUL-011/012). */
export function useAreas() {
  return useQuery({
    queryKey: ['areas'],
    staleTime: 60_000,
    queryFn: () => api<{ areas: Area[]; waitAmber: number; waitRed: number; expectedWait: boolean }>('/api/areas'),
  });
}
