import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { Sde, Universe } from '../lib/sde';
import type { Env } from '../lib/industry';
import { activeSkills, useAppState } from '../lib/store';

export const DataCtx = createContext<{ sde: Sde; universe: Universe } | null>(null);

export function useData() {
  const d = useContext(DataCtx);
  if (!d) throw new Error('game data not loaded');
  return d;
}

/** Calculation environment built from the current settings. */
export function useEnv(): Env {
  const { sde, universe } = useData();
  const s = useAppState();
  const skills = activeSkills(s);
  return useMemo(
    () => ({
      sde,
      skills,
      defaultSkillLevel: s.character && s.useCharacterSkills ? 0 : s.defaultSkillLevel,
      facilities: s.facilities,
      security: (id: number | null) => (id === null ? undefined : universe.systems.get(id)?.security),
      implantTimePct: s.implantTimePct,
    }),
    [sde, universe, skills, s.character, s.useCharacterSkills, s.defaultSkillLevel, s.facilities, s.implantTimePct],
  );
}

// Meta group -> corner tag shown on item icons, as in the game's inventory.
const TIER: Record<number, string> = { 2: 't2', 53: 't2', 14: 't3', 3: 'faction', 4: 'faction', 52: 'faction', 54: 'faction', 6: 'deadspace', 5: 'officer' };

export function TypeIcon({ id, size = 20 }: { id: number; size?: number }) {
  const { sde } = useData();
  const [failed, setFailed] = useState(false);
  const isBp = sde.categoryName(id) === 'Blueprint';
  const tier = TIER[sde.types[id]?.mg ?? 0];
  return (
    <span className="icon" data-tier={tier} style={{ width: size, height: size }}>
      {failed ? (
        // Placeholder glyph when the image server has no render for this item.
        <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.2" aria-hidden="true">
          <path d="M8 1.5 13.6 4.75v6.5L8 14.5 2.4 11.25v-6.5z" />
        </svg>
      ) : (
        <img loading="lazy" alt="" src={`https://images.evetech.net/types/${id}/${isBp ? 'bp' : 'icon'}?size=${size > 32 ? 64 : 32}`} onError={() => setFailed(true)} />
      )}
    </span>
  );
}

/** Small drawn glyph + label for an industry activity. */
export function Activity({ kind, label = true }: { kind: 'man' | 'rx' | 'pi'; label?: boolean }) {
  return (
    <span className={`act ${kind}`} title={KIND_LABEL[kind]}>
      <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" aria-hidden="true">
        {kind === 'man' && (
          <>
            <path d="M8 1.5 13.6 4.75v6.5L8 14.5 2.4 11.25v-6.5z" />
            <circle cx="8" cy="8" r="2.3" />
          </>
        )}
        {kind === 'rx' && <path d="M6 1.8h4M6.8 1.8v4.4L2.9 13.2a.8.8 0 0 0 .7 1.2h8.8a.8.8 0 0 0 .7-1.2L9.2 6.2V1.8M4.8 10.4h6.4" />}
        {kind === 'pi' && (
          <>
            <circle cx="8" cy="8" r="4.2" />
            <path d="M1.6 10.6C3 8.4 6 6.2 9.4 4.9c2.4-.9 4.4-1 5 .1" />
          </>
        )}
      </svg>
      {label ? <span>{KIND_LABEL[kind]}</span> : <span style={{ position: 'absolute', width: 1, height: 1, overflow: 'hidden', clip: 'rect(0 0 0 0)' }}>{KIND_LABEL[kind]}</span>}
    </span>
  );
}

export function Chevron({ open }: { open: boolean }) {
  return (
    <svg width="9" height="9" viewBox="0 0 10 10" fill="currentColor" aria-hidden="true" style={{ transform: open ? 'rotate(90deg)' : undefined }}>
      <path d="M2.5 1 8 5 2.5 9z" />
    </svg>
  );
}

export function NumInput({
  value,
  onChange,
  min = 0,
  max = Number.MAX_SAFE_INTEGER,
  step = 1,
  width,
  disabled,
  label,
}: {
  value: number;
  onChange: (n: number) => void;
  min?: number;
  max?: number;
  step?: number;
  width?: number;
  disabled?: boolean;
  label?: string;
}) {
  const [text, setText] = useState(String(value));
  useEffect(() => setText(String(value)), [value]);
  const commit = (raw: string) => {
    const n = Number(raw);
    if (raw.trim() === '' || !Number.isFinite(n)) return setText(String(value));
    const clamped = Math.min(max, Math.max(min, n));
    setText(String(clamped));
    if (clamped !== value) onChange(clamped);
  };
  return (
    <input
      type="number"
      aria-label={label}
      value={text}
      min={min}
      max={max}
      step={step}
      disabled={disabled}
      style={width ? { width } : undefined}
      onChange={(e) => {
        setText(e.target.value);
        const n = Number(e.target.value);
        if (e.target.value !== '' && Number.isFinite(n) && n >= min && n <= max) onChange(n);
      }}
      onBlur={(e) => commit(e.target.value)}
    />
  );
}

export function Seg<T extends string | number>({ value, options, onChange, small }: { value: T; options: { value: T; label: string }[]; onChange: (v: T) => void; small?: boolean }) {
  return (
    <span className={`seg${small ? ' sm' : ''}`}>
      {options.map((o) => (
        <button key={String(o.value)} type="button" className={o.value === value ? 'on' : ''} onClick={() => onChange(o.value)}>
          {o.label}
        </button>
      ))}
    </span>
  );
}

export function Check({ checked, onChange, children, disabled }: { checked: boolean; onChange: (v: boolean) => void; children: ReactNode; disabled?: boolean }) {
  return (
    <label className="check">
      <input type="checkbox" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
      <span>{children}</span>
    </label>
  );
}

export function Autocomplete<T>({
  placeholder,
  search,
  render,
  onPick,
  itemKey,
  large,
  value,
  autoFocus,
}: {
  placeholder: string;
  search: (q: string) => T[];
  render: (item: T) => ReactNode;
  onPick: (item: T) => void;
  itemKey: (item: T) => string | number;
  large?: boolean;
  /** text shown when not editing */
  value?: string;
  autoFocus?: boolean;
}) {
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const [hi, setHi] = useState(0);
  const results = useMemo(() => (open && q ? search(q) : []), [open, q, search]);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const close = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, []);
  const pick = (item: T) => {
    onPick(item);
    setQ('');
    setOpen(false);
  };
  return (
    <div className={`ac${large ? ' search-lg' : ''}`} ref={ref}>
      <input
        type="search"
        placeholder={open || !value ? placeholder : value}
        value={open ? q : ''}
        autoFocus={autoFocus}
        onFocus={() => setOpen(true)}
        onChange={(e) => {
          setQ(e.target.value);
          setHi(0);
          setOpen(true);
        }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') {
            e.preventDefault();
            setHi((h) => Math.min(results.length - 1, h + 1));
          } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            setHi((h) => Math.max(0, h - 1));
          } else if (e.key === 'Enter' && results[hi]) {
            pick(results[hi]);
            (e.target as HTMLInputElement).blur();
          } else if (e.key === 'Escape') {
            setOpen(false);
            (e.target as HTMLInputElement).blur();
          }
        }}
      />
      {open && q && (
        <div className="ac-list" role="listbox">
          {results.length === 0 && <div className="ac-item muted">No matches</div>}
          {results.map((r, i) => (
            <div key={itemKey(r)} role="option" aria-selected={i === hi} className={`ac-item${i === hi ? ' hi' : ''}`} onMouseEnter={() => setHi(i)} onMouseDown={(e) => { e.preventDefault(); pick(r); }}>
              {render(r)}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export function SystemPicker({ systemId, onChange }: { systemId: number | null; onChange: (id: number) => void }) {
  const { universe } = useData();
  const current = systemId !== null ? universe.systems.get(systemId) : undefined;
  const search = useMemo(
    () => (q: string) => {
      const l = q.toLowerCase();
      const out = [];
      for (const s of universe.list) {
        if (s.name.toLowerCase().startsWith(l)) out.push(s);
        if (out.length >= 20) break;
      }
      return out;
    },
    [universe],
  );
  return (
    <Autocomplete
      placeholder="Search solar system…"
      value={current ? `${current.name}  (${current.security.toFixed(1)})` : undefined}
      search={search}
      itemKey={(s) => s.id}
      onPick={(s) => onChange(s.id)}
      render={(s) => (
        <>
          <span>{s.name}</span>
          <span className="sub">
            <SecLabel security={s.security} /> · {universe.regions[s.regionId]}
          </span>
        </>
      )}
    />
  );
}

// The game's security status colour scale, 0.0 to 1.0 in tenths (the two darkest reds lifted slightly for legibility).
const SEC_COLORS = ['#b0527f', '#b84040', '#cf2a30', '#d9531c', '#e3761a', '#f5ff83', '#71e754', '#60dba3', '#4ecef8', '#3a9aeb', '#4a8ef0'];

export function SecLabel({ security }: { security: number }) {
  // EVE rounds 0.0-0.05 up to 0.1 so that low-sec never displays as 0.0.
  const shown = security > 0 && security < 0.05 ? 0.1 : Math.round(Math.max(security, -1) * 10) / 10;
  return <span style={{ color: SEC_COLORS[Math.max(0, Math.round(shown * 10))], fontVariantNumeric: 'tabular-nums' }}>{shown.toFixed(1)}</span>;
}

export const KIND_LABEL = { man: 'Manufacturing', rx: 'Reaction', pi: 'Planetary' } as const;
