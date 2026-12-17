import { useQueryClient } from '@tanstack/react-query';
import { api, errorText } from '../api';
import { say } from '../keys';
import { useRules } from '../lists';

/**
 * Mobile check (rule RUL-004): the patient gets a WhatsApp confirmation at registration; once they have it,
 * staff tick Verified. A changed number shows as not checked again. Hidden while the rule is off.
 */
export function MobileCheck({ patientId, mobile, verifiedNumber, canEdit, compact, onChanged }: { patientId: string; mobile: string | null; verifiedNumber: string | null | undefined; canEdit: boolean; compact?: boolean; onChanged?: () => void }) {
  const rules = useRules();
  const qc = useQueryClient();
  if (!rules.on('RUL-004') || !mobile) return null;
  const ok = !!verifiedNumber && verifiedNumber === mobile;
  const mark = async (verified: boolean) => {
    try {
      await api(`/api/patients/${patientId}/mobile-verified`, { body: { verified } });
      void qc.invalidateQueries({ queryKey: ['queue'] });
      void qc.invalidateQueries({ queryKey: ['patient', patientId] });
      onChanged?.();
    } catch (e) {
      say(errorText(e));
    }
  };
  const send = () => openFollowUpMessageRegister(patientId);
  if (compact)
    return ok ? (
      <span className="mob-ok" title="Mobile checked">✓ mobile</span>
    ) : (
      <span className="mob-check">
        <span className="tag warn">mobile not checked</span>
        {canEdit && (
          <>
            <button className="link small" onClick={send} title="Open WhatsApp with the registration message again">
              send
            </button>
            <button className="link small" onClick={() => mark(true)} title="The patient received the message">
              ✓ verified
            </button>
          </>
        )}
      </span>
    );
  return (
    <div className={ok ? 'ok small' : 'small'}>
      {ok ? (
        <>
          ✓ Mobile checked{' '}
          {canEdit && (
            <button className="link small" onClick={() => mark(false)}>
              undo
            </button>
          )}
        </>
      ) : (
        <>
          <span className="tag warn">Mobile not checked</span>{' '}
          {canEdit && (
            <>
              <button className="link small" onClick={send}>
                Send WhatsApp check
              </button>
              <label className="check inline-check">
                <input type="checkbox" checked={false} onChange={() => mark(true)} /> Verified (patient got the message)
              </label>
            </>
          )}
        </>
      )}
    </div>
  );
}

/** Open WhatsApp with the registration check message (MSG-03). */
export async function openFollowUpMessageRegister(patientId: string) {
  return openMessage(patientId, 'register');
}

async function openMessage(patientId: string, kind: 'register') {
  const m = await api<{ waNumber: string | null; text: string; patient: { name: string } }>(`/api/patients/${patientId}/message?kind=${kind}`);
  void navigator.clipboard?.writeText(m.text).catch(() => {});
  if (!m.waNumber) return say(`${m.patient.name} has no mobile number.`);
  window.open(`https://wa.me/${m.waNumber}?text=${encodeURIComponent(m.text)}`, '_blank', 'noopener');
  say(`WhatsApp opened for ${m.patient.name}: press Send. Tick Verified once the patient has it.`);
}
