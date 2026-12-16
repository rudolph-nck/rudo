// Intake filter: everything, only Service Desk (plus items made in the hub), or only Wrike.
import type { WorkItem } from '../model/types';

export type IntakeSource = 'all' | 'SD' | 'Wrike';
export const INTAKE_SOURCE_LABEL: Record<IntakeSource, string> = { all: 'All', SD: 'Service Desk', Wrike: 'Wrike' };

export const intakeSourceMatch = (v: IntakeSource, i: Pick<WorkItem, 'source'>) =>
  v === 'all' || (v === 'Wrike' ? i.source === 'Wrike' : i.source !== 'Wrike');

export function readIntakeSource(): IntakeSource {
  try {
    const v = localStorage.getItem('cwh.intake.src');
    return v === 'SD' || v === 'Wrike' ? v : 'all';
  } catch {
    return 'all';
  }
}

export function IntakeSourceSwitch({ value, onChange, count }: { value: IntakeSource; onChange: (v: IntakeSource) => void; count: (v: IntakeSource) => number }) {
  return (
    <div className="seg intake-src" role="radiogroup" aria-label="Where it came from" data-testid="intake-src">
      {(['all', 'SD', 'Wrike'] as IntakeSource[]).map((v) => (
        <button key={v} role="radio" aria-checked={value === v} onClick={() => onChange(v)}>
          {INTAKE_SOURCE_LABEL[v]} <span className="muted">{count(v)}</span>
        </button>
      ))}
    </div>
  );
}
