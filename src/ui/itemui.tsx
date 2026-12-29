// Hover tooltips and right-click menus for items, shared by every list in the app.
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type MouseEvent as ReactMouseEvent } from 'react';
import type { Sde } from '../lib/sde';
import { duration, isk, volume } from '../lib/format';
import { currentHub, getState, setState, updatePlan, useAppState, useMarketState } from '../lib/store';
import { KIND_LABEL, TypeIcon, useData } from './common';

export interface MenuAction {
  label: string;
  run: () => void;
}

interface UiState {
  tip: { id: number; x: number; y: number } | null;
  menu: { id: number; x: number; y: number; extra: MenuAction[] } | null;
}

let ui: UiState = { tip: null, menu: null };
const listeners = new Set<() => void>();
const set = (patch: Partial<UiState>) => {
  ui = { ...ui, ...patch };
  listeners.forEach((l) => l());
};
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

const TIP_DELAY = 450;
let tipTimer: ReturnType<typeof setTimeout> | undefined;
let pointer = { x: 0, y: 0 };

/** Spread onto any element that represents an item to give it a tooltip and a context menu. */
export function itemProps(id: number, extra?: () => MenuAction[]) {
  return {
    onContextMenu(e: ReactMouseEvent) {
      e.preventDefault();
      clearTimeout(tipTimer);
      set({ tip: null, menu: { id, x: e.clientX, y: e.clientY, extra: extra?.() ?? [] } });
    },
    onMouseEnter(e: ReactMouseEvent) {
      pointer = { x: e.clientX, y: e.clientY };
      clearTimeout(tipTimer);
      tipTimer = setTimeout(() => {
        if (!ui.menu) set({ tip: { id, ...pointer } });
      }, TIP_DELAY);
    },
    onMouseMove(e: ReactMouseEvent) {
      pointer = { x: e.clientX, y: e.clientY };
    },
    onMouseLeave() {
      clearTimeout(tipTimer);
      if (ui.tip) set({ tip: null });
    },
  };
}

/** Pick sensible blueprint defaults when the user chooses a new item to build. */
export function selectItem(typeId: number, sde: Sde) {
  const s = getState();
  const recipe = sde.recipes.get(typeId);
  const owned = recipe ? s.character?.blueprints[recipe.bpId] : undefined;
  const invented = recipe ? sde.invention.has(recipe.bpId) : false;
  updatePlan({
    typeId,
    runs: 1,
    me: owned?.me ?? (invented ? 2 : 10),
    te: owned?.te ?? (invented ? 4 : 20),
    decryptorId: null,
    includeInvention: invented && !owned,
  });
}

const TIER_LABEL: Record<number, string> = { 1: 'Tech I', 2: 'Tech II', 14: 'Tech III', 3: 'Storyline', 4: 'Faction', 5: 'Officer', 6: 'Deadspace', 52: 'Structure faction', 53: 'Structure Tech II', 54: 'Structure Tech I' };

/** Keep a floating box inside the viewport. */
function useClamp(x: number, y: number, offset: number) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: x + offset, top: y + offset });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const { width, height } = el.getBoundingClientRect();
    let left = x + offset;
    let top = y + offset;
    if (left + width > window.innerWidth - 6) left = Math.max(6, x - width - (offset ? offset : 0));
    if (top + height > window.innerHeight - 6) top = Math.max(6, y - height - (offset ? offset : 0));
    setPos({ left, top });
  }, [x, y, offset]);
  return { ref, style: pos };
}

function Tooltip({ id, x, y }: { id: number; x: number; y: number }) {
  const { sde } = useData();
  const s = useAppState();
  const m = useMarketState();
  const { ref, style } = useClamp(x, y, 14);
  const t = sde.types[id];
  const recipe = sde.recipes.get(id);
  const h = m.hub[id];
  const avg = m.universe.get(id)?.[1];
  const tier = TIER_LABEL[t?.mg ?? 0];
  return (
    <div className="tip" role="tooltip" ref={ref} style={style}>
      <div className="tip-head">
        <TypeIcon id={id} size={32} />
        <div>
          <div className="tip-name">{sde.name(id)}</div>
          <div className="muted small">
            {[sde.groupName(id), sde.categoryName(id), tier].filter(Boolean).join(' · ')}
          </div>
        </div>
      </div>
      <dl className="kv small">
        <dt>{currentHub(s).name} sell</dt>
        <dd>{h ? `${isk(h[0] ?? undefined)} ISK` : t?.nm ? 'not on market' : '…'}</dd>
        <dt>{currentHub(s).name} buy</dt>
        <dd>{h ? `${isk(h[1] ?? undefined)} ISK` : t?.nm ? 'not on market' : '…'}</dd>
        {!!avg && (
          <>
            <dt>Universe average</dt>
            <dd>{isk(avg)} ISK</dd>
          </>
        )}
        <dt>Volume</dt>
        <dd>{volume(t?.v ?? 0).replace(/^0 /, '< 1 ')}</dd>
        <dt>Source</dt>
        <dd>{recipe ? `${KIND_LABEL[recipe.kind]} · ${recipe.outQty} per run · ${duration(recipe.time)} base` : 'Raw material'}</dd>
      </dl>
      <div className="tip-hint">Right-click for actions</div>
    </div>
  );
}

function Menu({ id, x, y, extra }: { id: number; x: number; y: number; extra: MenuAction[] }) {
  const { sde } = useData();
  const s = useAppState();
  const { ref, style } = useClamp(x, y, 0);
  const recipe = sde.recipes.get(id);
  const watched = s.watchlist.includes(id);
  const actions: (MenuAction | null)[] = [...extra, extra.length ? null : undefined].filter((a) => a !== undefined) as (MenuAction | null)[];
  if (recipe && recipe.kind !== 'pi' && id !== s.plan.typeId) {
    actions.push({
      label: 'Open in Build',
      run: () => {
        selectItem(id, sde);
        window.location.hash = '#build';
      },
    });
  }
  if (recipe?.kind === 'man') {
    actions.push({
      label: 'Show blueprint',
      run: () => {
        if (id !== s.plan.typeId) selectItem(id, sde);
        window.location.hash = '#blueprint';
      },
    });
  }
  if (!sde.types[id]?.nm) {
    actions.push({
      label: watched ? 'Remove from watchlist' : 'Add to watchlist',
      run: () => setState({ watchlist: watched ? s.watchlist.filter((w) => w !== id) : [...s.watchlist, id] }),
    });
  }
  actions.push({ label: 'Copy name', run: () => void navigator.clipboard?.writeText(sde.name(id)) });

  // Close on anything that is not a click inside the menu; arrow keys move between entries.
  useEffect(() => {
    const close = () => set({ menu: null });
    const onDown = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) close();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') return close();
      if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
      e.preventDefault();
      const items = [...(ref.current?.querySelectorAll('button') ?? [])];
      const i = items.indexOf(document.activeElement as HTMLButtonElement);
      items[(i + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length]?.focus();
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    window.addEventListener('blur', close);
    window.addEventListener('resize', close);
    document.addEventListener('scroll', close, true);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('blur', close);
      window.removeEventListener('resize', close);
      document.removeEventListener('scroll', close, true);
    };
  }, [ref]);

  return (
    <div className="menu" role="menu" aria-label={sde.name(id)} ref={ref} style={style} onContextMenu={(e) => e.preventDefault()}>
      <div className="menu-title">{sde.name(id)}</div>
      {actions.map((a, i) =>
        a === null ? (
          <div key={i} className="menu-sep" />
        ) : (
          <button
            key={a.label}
            role="menuitem"
            onClick={() => {
              set({ menu: null });
              a.run();
            }}
          >
            {a.label}
          </button>
        ),
      )}
    </div>
  );
}

/** Renders the active tooltip or menu; mount once near the root, inside the data provider. */
export function ItemLayer() {
  const state = useSyncExternalStore(subscribe, () => ui);
  return (
    <>
      {state.tip && !state.menu && <Tooltip key={state.tip.id} {...state.tip} />}
      {state.menu && <Menu key={`${state.menu.id}:${state.menu.x}:${state.menu.y}`} {...state.menu} />}
    </>
  );
}
