import { useState } from 'react';
import type { FormOpt } from '../lists';

/**
 * Cancelling a visit or a bill: an inline box in place of a browser pop-up. Pick a reason from the
 * masters list (VCX visit, BCX bill) with one click, add a note if needed, confirm. Esc closes it.
 * Nothing is deleted: the record stays with the reason.
 */
export function CancelBox({
  title,
  reasons,
  onConfirm,
  onClose,
}: {
  title: string;
  reasons: FormOpt[];
  onConfirm: (reason: string) => void | Promise<void>;
  onClose: () => void;
}) {
  const [pick, setPick] = useState<FormOpt | null>(null);
  const [note, setNote] = useState('');
  const needsNote = !pick || /other|write a note/i.test(pick.label);
  const text = pick ? (note.trim() ? `${pick.label}: ${note.trim()}` : pick.label) : note.trim();
  const ready = pick ? !needsNote || note.trim().length >= 3 : note.trim().length >= 3;
  return (
    <div
      className="cancel-box"
      role="dialog"
      aria-label={title}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.stopPropagation();
          onClose();
        }
      }}
    >
      <div className="row between">
        <strong>{title}</strong>
        <button type="button" className="link" onClick={onClose} title="Close (Esc)">
          Keep it
        </button>
      </div>
      <div className="chips">
        {reasons.map((r, i) => (
          <button
            type="button"
            key={r.code}
            autoFocus={i === 0}
            className={`chip ${pick?.code === r.code ? 'on' : ''}`}
            onClick={() => setPick(pick?.code === r.code ? null : r)}
          >
            {r.label}
          </button>
        ))}
      </div>
      <div className="row wrap" data-own-enter>
        <input
          className="grow"
          placeholder={needsNote ? 'Note (needed)' : 'Note (if any)'}
          value={note}
          onChange={(e) => setNote(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && ready) {
              e.preventDefault();
              void onConfirm(text);
            }
          }}
        />
        <button type="button" className="danger" disabled={!ready} onClick={() => onConfirm(text)}>
          Cancel it
        </button>
      </div>
    </div>
  );
}
