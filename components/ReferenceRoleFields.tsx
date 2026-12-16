import React from 'react';
import { REFERENCE_ROLES, normalizeReferenceRole } from '../supabase/functions/gemini-generate-image/referenceRoles';

export interface ReferenceRoleValue {
  role?: string | null;
  roleLabel?: string | null;
  roleNote?: string | null;
}

interface Props {
  index: number;
  value: ReferenceRoleValue;
  onChange: (patch: ReferenceRoleValue) => void;
  dark?: boolean;
}

/**
 * Per-reference "Use as" dropdown plus custom label/note fields.
 * "Style (default)" clears the role so the saved JSON stays exactly as before.
 */
const ReferenceRoleFields: React.FC<Props> = ({ index, value, onChange, dark }) => {
  const role = normalizeReferenceRole(value.role);
  const info = REFERENCE_ROLES.find(r => r.key === role);
  const labelCls = dark ? 'text-[10px] font-mono uppercase tracking-wider text-app-muted' : 'text-xs font-semibold text-slate-700';
  const inputCls = dark
    ? 'w-full bg-app-bg border border-app-border rounded-lg px-2 py-1.5 text-xs text-white outline-none focus:border-app-accent'
    : 'w-full border-2 border-slate-200 rounded-lg px-2 py-1.5 text-xs text-slate-900 outline-none focus:border-green-700';
  return (
    <div className="mt-2 space-y-1.5">
      <div className="flex items-center gap-2">
        <label className={`${labelCls} flex-shrink-0`} htmlFor={`ref-role-${index}`}>Ref {index + 1} Use as</label>
        <select
          id={`ref-role-${index}`}
          value={role}
          onChange={(e) => {
            const next = e.target.value;
            if (next === 'style') {
              onChange({ role: undefined, roleLabel: undefined, roleNote: undefined });
            } else {
              onChange({ role: next, ...(next !== 'custom' ? { roleLabel: undefined } : {}) });
            }
          }}
          className={inputCls}
        >
          {REFERENCE_ROLES.map(r => (
            <option key={r.key} value={r.key}>{r.label}</option>
          ))}
        </select>
      </div>
      {role !== 'style' && info && (
        <p className={dark ? 'text-[10px] text-app-muted' : 'text-[11px] text-slate-500'}>{info.hint} The face/identity ban stays on.</p>
      )}
      {role === 'custom' && (
        <input
          type="text"
          maxLength={80}
          placeholder="Custom role label, e.g. Mascot outfit"
          value={value.roleLabel ?? ''}
          onChange={(e) => onChange({ roleLabel: e.target.value || undefined })}
          className={inputCls}
        />
      )}
      {role !== 'style' && (
        <input
          type="text"
          maxLength={600}
          placeholder="Optional note for the AI, e.g. Use only for the chest emblem"
          value={value.roleNote ?? ''}
          onChange={(e) => onChange({ roleNote: e.target.value || undefined })}
          className={inputCls}
        />
      )}
    </div>
  );
};

export default ReferenceRoleFields;
