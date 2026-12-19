import { useEffect, useRef, useSyncExternalStore } from 'react';
import { api } from './api';

/**
 * F1 to F12 (user request, Dec 2026): each user picks what each key does (My function keys); the clinic
 * defaults and the list of actions are in CORE "Function keys" (FNK codes). A key works on every screen.
 * A screen that can do the action itself (the bill saves and takes payment on F5) says so with
 * useKeyAction; otherwise the key opens the right screen for the selected patient.
 */

export type KeyAction =
  | 'appointment'
  | 'new-patient'
  | 'bill'
  | 'bill-add'
  | 'paid-save-message'
  | 'queue'
  | 'case-paper'
  | 'find-patient'
  | 'message'
  | 'print'
  | 'home'
  | 'switch-user'
  | 'follow-up';

/** Short names for the hint line (the full wording is in the masters). */
export const SHORT: Record<string, string> = {
  appointment: 'Appointment',
  'new-patient': 'New patient',
  bill: 'Bill',
  'bill-add': 'Add to bill',
  'paid-save-message': 'Paid · save · message',
  queue: 'Queue',
  'case-paper': 'Case paper',
  'find-patient': 'Find patient',
  message: 'WhatsApp',
  print: 'Print',
  home: 'Home',
  'switch-user': 'Switch user',
  'follow-up': 'Follow-up',
};

export const F_KEYS = ['F1', 'F2', 'F3', 'F4', 'F5', 'F6', 'F7', 'F8', 'F9', 'F10', 'F11', 'F12'];

export type KeysReply = { actions: { code: string; action: string; label: string; defaultKey: string }[]; defaults: Record<string, string>; keys: Record<string, string>; own: boolean; alt: Record<string, string> };

// ---------------------------------------------------------------- the selected patient
export type Selected = { patientId: string; name: string; visitId?: string | null; billId?: string | null } | null;
let selected: Selected = null;
const listeners = new Set<() => void>();
export function setSelected(s: Selected) {
  if (s?.patientId === selected?.patientId && s?.visitId === selected?.visitId && s?.billId === selected?.billId && s?.name === selected?.name) return;
  selected = s;
  listeners.forEach((l) => l());
}
export const getSelected = () => selected;
export function useSelected() {
  return useSyncExternalStore(
    (l) => (listeners.add(l), () => listeners.delete(l)),
    () => selected,
  );
}
/** A screen showing one patient makes them the selected patient. */
export function useSelectPatient(s: Selected) {
  useEffect(() => {
    if (s) setSelected(s);
  }, [s?.patientId, s?.visitId, s?.billId, s?.name]);
}

// ---------------------------------------------------------------- actions a screen does itself
const handlers = new Map<string, () => void | Promise<void>>();
export function useKeyAction(action: KeyAction, fn: () => void | Promise<void>, enabled = true) {
  const ref = useRef(fn);
  ref.current = fn;
  useEffect(() => {
    if (!enabled) return;
    const h = () => ref.current();
    handlers.set(action, h);
    // opened by a key from another screen: finish the action now that this screen is here
    if (takePending(action)) setTimeout(h, 150);
    return () => {
      if (handlers.get(action) === h) handlers.delete(action);
    };
  }, [action, enabled]);
}
export function screenHandles(action: string) {
  return handlers.get(action);
}

/** An action to finish once the next screen is open (F4 from the queue: open the bill, then the add list). */
let pending: string | null = null;
export const setPending = (a: string | null) => (pending = a);
export function takePending(a: string) {
  if (pending !== a) return false;
  pending = null;
  return true;
}

// ---------------------------------------------------------------- short notes at the bottom of the screen
type Note = { text: string; at: number } | null;
let note: Note = null;
const noteListeners = new Set<() => void>();
export function say(text: string) {
  note = { text, at: Date.now() };
  noteListeners.forEach((l) => l());
  setTimeout(() => {
    if (note && Date.now() - note.at >= 5900) {
      note = null;
      noteListeners.forEach((l) => l());
    }
  }, 6000);
}
export function useNote() {
  return useSyncExternalStore(
    (l) => (noteListeners.add(l), () => noteListeners.delete(l)),
    () => note,
  );
}

// ---------------------------------------------------------------- follow-up message on WhatsApp
type Msg = { patient: { name: string; mobile: string | null }; waNumber: string | null; text: string; dueDate: string | null; time?: string | null };

/**
 * Open the patient's WhatsApp chat with the follow-up message typed in (CORE "Message templates").
 * Staff press Send in WhatsApp; the software sends nothing by itself. Needs WhatsApp on this PC or phone
 * (it uses the internet, not the clinic server). The text is also copied, to paste anywhere.
 */
export async function openFollowUpMessage(patientId: string, visitId?: string | null, step = 0) {
  const m = await api<Msg>(`/api/patients/${patientId}/message${visitId ? `?visit=${visitId}${step ? `&step=${step}` : ''}` : ''}`);
  void navigator.clipboard?.writeText(m.text).catch(() => {});
  if (!m.waNumber) {
    say(`${m.patient.name} has no mobile number. The message is copied: paste it where you need it.`);
    return m;
  }
  window.open(`https://wa.me/${m.waNumber}?text=${encodeURIComponent(m.text)}`, '_blank', 'noopener');
  say(`WhatsApp opened for ${m.patient.name}${m.dueDate ? ` (follow-up ${m.dueDate}${m.time ? ` ${m.time}` : ''})` : ''}. Press Send in WhatsApp.`);
  return m;
}
