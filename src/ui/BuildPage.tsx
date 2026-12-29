import { useEffect, useMemo, useState } from 'react';
import { searchProducts } from '../lib/sde';
import { buildPlan, defaultBpEfficiency, planTypeIds, type Job, type Plan } from '../lib/planner';
import { costPlan, type PlanCost } from '../lib/costing';
import { inventionFor } from '../lib/invention';
import { duration, int, isk, pct, volume } from '../lib/format';
import { currentHub, ensureHubPrices, marketView, updateOptions, updatePlan, useAppState, useMarketState } from '../lib/store';
import { itemProps, selectItem } from './itemui';
import { Activity, Autocomplete, Check, Chevron, KIND_LABEL, NumInput, TypeIcon, useData, useEnv } from './common';

const SUGGESTIONS = ['Rifter', 'Wolf', 'Ishtar', 'Capital Armor Plates', 'Nanite Repair Paste', 'Raitaru'];

export function BuildPage() {
  const { sde } = useData();
  const env = useEnv();
  const s = useAppState();
  const m = useMarketState();
  const { plan: ps } = s;
  const hub = currentHub(s);
  const search = useMemo(() => (q: string) => searchProducts(sde, q), [sde]);

  const recipe = ps.typeId ? sde.recipes.get(ps.typeId) : undefined;
  const invented = !!recipe && recipe.kind === 'man' && sde.invention.has(recipe.bpId);
  const useInvention = invented && ps.includeInvention;
  const decryptor = useInvention ? sde.decryptors.find((d) => d.id === ps.decryptorId) : undefined;
  const me = useInvention ? 2 + (decryptor?.me ?? 0) : ps.me;
  const te = useInvention ? 4 + (decryptor?.te ?? 0) : ps.te;

  const plan = useMemo(
    () => (ps.typeId ? buildPlan(env, { typeId: ps.typeId, runs: ps.runs, me, te, options: ps.options }) : null),
    [env, ps.typeId, ps.runs, me, te, ps.options],
  );
  const market = useMemo(() => marketView(m), [m]);
  const invention = useMemo(
    () => (useInvention && recipe ? inventionFor(env, market, s.trade, recipe.bpId, ps.decryptorId) : null),
    [useInvention, recipe, env, market, s.trade, ps.decryptorId],
  );
  const cost = useMemo(
    () => (plan ? costPlan(env, plan, market, s.trade, invention ? invention.costPerRun * ps.runs : 0) : null),
    [env, plan, market, s.trade, invention, ps.runs],
  );

  const priceIds = useMemo(() => {
    if (!plan) return [];
    const ids = new Set(planTypeIds(plan));
    if (recipe) for (const src of sde.invention.get(recipe.bpId) ?? []) for (const [id] of src.act.m ?? []) ids.add(id);
    if (invented) for (const d of sde.decryptors) ids.add(d.id);
    return [...ids].filter((id) => !sde.types[id]?.nm);
  }, [plan, recipe, invented, sde]);
  const idsKey = priceIds.join(',');
  useEffect(() => {
    if (priceIds.length) void ensureHubPrices(hub, priceIds);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [idsKey, hub.stationId]);

  return (
    <div className="build">
      <Autocomplete
        large
        autoFocus={!ps.typeId}
        placeholder="Search for something to build — ship, module, component, reaction…"
        search={search}
        itemKey={(p) => p.id}
        onPick={(p) => selectItem(p.id, sde)}
        render={(p) => (
          <>
            <TypeIcon id={p.id} />
            <span>{p.name}</span>
            <span className="sub">
              {p.group} · {p.kind === 'rx' ? 'Reaction' : p.category}
            </span>
          </>
        )}
      />

      {!plan || !cost || !recipe ? (
        <div className="card empty">
          <h2>What are you building?</h2>
          <div>Pick any of the {int(sde.products.length)} buildable items to see its full bill of materials, live prices and job times.</div>
          <div className="chips">
            {SUGGESTIONS.map((name) => {
              const p = sde.products.find((x) => x.name === name);
              return p ? (
                <button key={name} className="btn" onClick={() => selectItem(p.id, sde)}>
                  {name}
                </button>
              ) : null;
            })}
          </div>
        </div>
      ) : (
        <>
          <div className="card">
            <div className="card-body hero" {...itemProps(plan.rootId)}>
              <TypeIcon id={plan.rootId} size={44} />
              <div style={{ marginRight: 'auto' }}>
                <h1>{sde.name(plan.rootId)}</h1>
                <div className="muted">
                  {sde.groupName(plan.rootId)} · {KIND_LABEL[recipe.kind]} · {int(recipe.outQty)} per run
                  {s.character?.blueprints[recipe.bpId] && <span className="badge good" style={{ marginLeft: 8 }}>You own this blueprint</span>}
                </div>
              </div>
              <div className="row end">
                <label className="field">
                  <span>Runs</span>
                  <NumInput value={ps.runs} min={1} max={1_000_000} width={90} onChange={(runs) => updatePlan({ runs })} />
                </label>
                {recipe.kind === 'man' && (
                  <>
                    <label className="field">
                      <span>ME %</span>
                      <NumInput value={me} min={0} max={10} width={64} disabled={useInvention} onChange={(v) => updatePlan({ me: v })} />
                    </label>
                    <label className="field">
                      <span>TE %</span>
                      <NumInput value={te} min={0} max={20} step={2} width={64} disabled={useInvention} onChange={(v) => updatePlan({ te: v })} />
                    </label>
                  </>
                )}
              </div>
            </div>
            <div className="card-body row" style={{ borderTop: '1px solid var(--line-soft)', gap: 18, paddingTop: 6, paddingBottom: 6 }}>
              <Check checked={ps.options.buildComponents} onChange={(v) => updateOptions({ buildComponents: v, buy: {} })}>
                Build components
              </Check>
              <Check checked={ps.options.runReactions} onChange={(v) => updateOptions({ runReactions: v, buy: {} })}>
                Run reactions
              </Check>
              <Check checked={ps.options.expandPlanetary} onChange={(v) => updateOptions({ expandPlanetary: v, buy: {} })}>
                Planetary production down to P0
              </Check>
              {invented && (
                <Check checked={ps.includeInvention} onChange={(v) => updatePlan({ includeInvention: v })}>
                  Invent the blueprint copy
                </Check>
              )}
              {useInvention && (
                <label className="row" style={{ gap: 6 }}>
                  <span className="muted">Decryptor</span>
                  <select value={ps.decryptorId ?? ''} onChange={(e) => updatePlan({ decryptorId: e.target.value ? Number(e.target.value) : null })}>
                    <option value="">None</option>
                    {sde.decryptors.map((d) => (
                      <option key={d.id} value={d.id}>
                        {sde.name(d.id)}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              <span className="muted small" style={{ marginLeft: 'auto' }}>
                Components at ME <NumInput label="Component ME" value={ps.options.componentMe} min={0} max={10} width={52} onChange={(v) => updateOptions({ componentMe: v })} /> TE{' '}
                <NumInput label="Component TE" value={ps.options.componentTe} min={0} max={20} step={2} width={52} onChange={(v) => updateOptions({ componentTe: v })} />
              </span>
            </div>
          </div>

          <Summary plan={plan} cost={cost} inventionCost={invention ? invention.costPerRun * ps.runs : 0} hubName={hub.name} />

          {cost.missingPrices.length > 0 && m.loading === 0 && (
            <div className="notice">
              No market price found for {cost.missingPrices.slice(0, 4).map((id) => sde.name(id)).join(', ')}
              {cost.missingPrices.length > 4 ? ` and ${cost.missingPrices.length - 4} more` : ''}. They are counted as 0 ISK, so totals are understated.
            </div>
          )}
          {[...plan.jobs.values()].some((j) => j.missingSkills.length > 0) && (
            <div className="notice">
              {s.character && s.useCharacterSkills ? 'Your character is' : 'Your skill settings are'} missing skills for some jobs:{' '}
              {[...new Map([...plan.jobs.values()].flatMap((j) => j.missingSkills).map(([id, l]) => [id, l] as const)).entries()]
                .slice(0, 6)
                .map(([id, l]) => `${sde.name(id)} ${l}`)
                .join(', ')}
              .
            </div>
          )}

          <div className="build-panels">
            <div className="card fill">
              <div className="card-head">
                <h2>Build tree</h2>
                <span className="muted small">quantity each parent job consumes · click Build / Buy to switch</span>
              </div>
              <Tree plan={plan} cost={cost} />
            </div>
            <ShoppingList plan={plan} cost={cost} />
            <JobsTable plan={plan} cost={cost} />

          </div>
        </>
      )}
    </div>
  );
}

function Summary({ plan, cost, inventionCost, hubName }: { plan: Plan; cost: PlanCost; inventionCost: number; hubName: string }) {
  const s = useAppState();
  const longest = Math.max(...[...plan.jobs.values()].map((j) => j.timeSec));
  return (
    <div className="stats">
      <div className="stat">
        <div className="label">Total cost</div>
        <div className="value">{isk(cost.total)}<span className="unit">ISK</span></div>
        <div className="sub">{isk(cost.unitCost)} per unit</div>
      </div>
      <div className="stat">
        <div className="label">Materials</div>
        <div className="value">{isk(cost.materials)}<span className="unit">ISK</span></div>
        <div className="sub">
          {plan.raw.size} items · {volume(cost.volume)}
        </div>
      </div>
      <div className="stat">
        <div className="label">Job fees</div>
        <div className="value">{isk(cost.fees)}<span className="unit">ISK</span></div>
        <div className="sub">{inventionCost > 0 ? `+ ${isk(inventionCost)} ISK invention` : `${plan.jobs.size} job${plan.jobs.size === 1 ? '' : 's'}`}</div>
      </div>
      <div className="stat">
        <div className="label">Sale value · {hubName} · after fees</div>
        <div className="value">{isk(cost.revenueNet)}<span className="unit">ISK</span></div>
        <div className="sub">
          {int(cost.productQty)} × {isk(cost.revenueGross / cost.productQty)} {s.trade.productSide === 'sell' ? 'sell' : 'buy'} price
        </div>
      </div>
      <div className="stat">
        <div className="label">Profit</div>
        <div className={`value ${cost.profit >= 0 ? 'pos' : 'neg'}`}>{isk(cost.profit)}<span className="unit">ISK</span></div>
        <div className="sub">
          {pct(cost.margin)} margin · {isk(cost.iskPerHour, true)} ISK/h
        </div>
      </div>
      <div className="stat">
        <div className="label">Total job time</div>
        <div className="value">{duration(plan.totalTimeSec)}</div>
        <div className="sub">longest single job {duration(longest)}</div>
      </div>
    </div>
  );
}

function Tree({ plan, cost }: { plan: Plan; cost: PlanCost }) {
  const [open, setOpen] = useState<Record<string, boolean>>({});
  // Reset expansion when a different item is selected.
  useEffect(() => setOpen({}), [plan.rootId]);
  const root = plan.jobs.get(plan.rootId)!;
  return (
    <div className="table-wrap">
      <TreeNode plan={plan} cost={cost} typeId={plan.rootId} qty={root.produced} depth={0} path="r" open={open} setOpen={setOpen} />
    </div>
  );
}

function TreeNode(props: { plan: Plan; cost: PlanCost; typeId: number; qty: number; depth: number; path: string; open: Record<string, boolean>; setOpen: (f: (o: Record<string, boolean>) => Record<string, boolean>) => void }) {
  const { plan, cost, typeId, qty, depth, path, open, setOpen } = props;
  const { sde } = useData();
  const s = useAppState();
  const job = plan.jobs.get(typeId);
  const buildable = sde.recipes.has(typeId);
  const isOpen = open[path] ?? depth < 1;
  const unit = job ? cost.jobs.get(typeId)!.unitCost : cost.raw.get(typeId)?.unit;
  const recipe = sde.recipes.get(typeId);
  const canToggle = depth > 0 && buildable && !!recipe && (recipe.kind !== 'pi' || s.plan.options.expandPlanetary);
  return (
    <>
      <div
        className="tree-row"
        style={{ paddingLeft: 4 + depth * 16 }}
        {...itemProps(typeId, () => {
          const extra = [];
          if (job) extra.push({ label: isOpen ? 'Collapse' : 'Expand', run: () => setOpen((o) => ({ ...o, [path]: !isOpen })) });
          if (canToggle) extra.push({ label: job ? 'Buy from market instead' : 'Build it yourself', run: () => updateOptions({ buy: { ...s.plan.options.buy, [typeId]: !!job } }) });
          return extra;
        })}
      >
        {job ? (
          <button className="chev" aria-label={isOpen ? 'Collapse' : 'Expand'} onClick={() => setOpen((o) => ({ ...o, [path]: !isOpen }))}>
            <Chevron open={isOpen} />
          </button>
        ) : (
          <span className="chev" />
        )}
        <TypeIcon id={typeId} />
        <span className="name" title={sde.name(typeId)}>
          {sde.name(typeId)}
        </span>
        {job && <Activity kind={job.kind} label={false} />}
        {job && depth > 0 && job.consumers > 1 && (
          <span className="badge" title={`Used by ${job.consumers} jobs; built together in one batch of ${int(job.runs)} runs`}>
            shared
          </span>
        )}
        <span className="num qty">{int(qty)}</span>
        <span className="num cost" title="Cost of this quantity">
          {unit !== undefined ? isk(unit * qty) : '—'}
        </span>
        <span className="tree-actions">
          {canToggle && (
            <button
              className={`mode ${job ? 'is-build' : 'is-buy'}`}
              title={job ? 'Building this yourself — click to buy it from the market instead' : 'Buying this from the market — click to build it yourself'}
              onClick={() => updateOptions({ buy: { ...s.plan.options.buy, [typeId]: !!job } })}
            >
              {job ? 'BUILD' : 'BUY'}
            </button>
          )}
        </span>
      </div>
      {job &&
        isOpen &&
        job.mats.map(([matId, matQty]) => {
          // For a shared intermediate show this parent's share of the batch inputs.
          const share = depth === 0 || job.consumers <= 1 ? 1 : Math.min(1, qty / job.needed);
          return <TreeNode key={matId} {...props} typeId={matId} qty={Math.ceil(matQty * share)} depth={depth + 1} path={`${path}/${matId}`} />;
        })}
    </>
  );
}

function ShoppingList({ plan, cost }: { plan: Plan; cost: PlanCost }) {
  const { sde } = useData();
  const m = useMarketState();
  const s = useAppState();
  const [copied, setCopied] = useState(false);
  const rows = [...cost.raw.entries()].sort((a, b) => b[1].total - a[1].total);
  const max = rows[0]?.[1].total || 1;
  const copy = async () => {
    // EVE's Multibuy window accepts "Name<tab>Quantity" lines.
    await navigator.clipboard.writeText(rows.map(([id, r]) => `${sde.name(id)}\t${r.qty}`).join('\n'));
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };
  return (
    <div className="card fill">
      <div className="card-head">
        <h2>Shopping list</h2>
        <span className="muted small">{s.trade.materialSide === 'sell' ? 'at sell-order prices' : 'at buy-order prices'}</span>
        <span className="spacer" />
        <button className="btn sm" onClick={() => void ensureHubPrices(currentHub(s), planTypeIds(plan).filter((id) => !sde.types[id]?.nm), true)} disabled={m.loading > 0}>
          {m.loading > 0 ? 'Updating…' : 'Refresh prices'}
        </button>
        <button className="btn sm" onClick={() => void copy()}>
          {copied ? 'Copied' : 'Copy for Multibuy'}
        </button>
      </div>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Material</th>
              <th className="num">Quantity</th>
              <th className="num">Unit price</th>
              <th className="num">Total</th>
              <th style={{ width: 70 }} />
            </tr>
          </thead>
          <tbody>
            {rows.map(([id, r]) => (
              <tr key={id} {...itemProps(id, () => (plan.buildable.has(id) ? [{ label: 'Build it yourself', run: () => updateOptions({ buy: { ...s.plan.options.buy, [id]: false } }) }] : []))}>
                <td>
                  <div className="cell-item">
                    <TypeIcon id={id} />
                    <span className="name">{sde.name(id)}</span>
                    {plan.buildable.has(id) && (
                      <button className="btn sm ghost" title="Build this instead of buying it" onClick={() => updateOptions({ buy: { ...s.plan.options.buy, [id]: false } })}>
                        build
                      </button>
                    )}
                  </div>
                </td>
                <td className="num">{int(r.qty)}</td>
                <td className="num">{r.unit === undefined ? <span className="neg">no price</span> : isk(r.unit)}</td>
                <td className="num">{isk(r.total)}</td>
                <td>
                  <div className="bar">
                    <i style={{ width: `${(r.total / max) * 100}%` }} />
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <td>
                {rows.length} materials · {volume(cost.volume)}
              </td>
              <td />
              <td />
              <td className="num">{isk(cost.materials)} ISK</td>
              <td />
            </tr>
          </tfoot>
        </table>
      </div>
    </div>
  );
}

function JobsTable({ plan, cost }: { plan: Plan; cost: PlanCost }) {
  const { sde } = useData();
  const env = useEnv();
  const s = useAppState();
  const setBp = (job: Job, patch: { me?: number; te?: number }) => {
    const cur = s.plan.options.bp[job.typeId] ?? defaultBpEfficiency(env, job.recipe, s.plan.options);
    updateOptions({ bp: { ...s.plan.options.bp, [job.typeId]: { ...cur, ...patch } } });
  };
  return (
    <div className="card fill jobs">
      <div className="card-head">
        <h2>Industry jobs</h2>
        <span className="muted small">
          {plan.jobs.size} job{plan.jobs.size === 1 ? '' : 's'} · times use your skills and facilities
        </span>
      </div>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Product</th>
              <th>Activity</th>
              <th className="num">Runs</th>
              <th className="num">ME</th>
              <th className="num">TE</th>
              <th className="num">Output</th>
              <th className="num">Time</th>
              <th className="num">Job fee</th>
              <th className="num">Build / unit</th>
              <th className="num">Market / unit</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {plan.order.map((id) => {
              const job = plan.jobs.get(id)!;
              const c = cost.jobs.get(id)!;
              const isRoot = id === plan.rootId;
              const saving = c.unitMarket !== undefined ? c.unitMarket - c.unitCost : undefined;
              return (
                <tr key={id} {...itemProps(id, () => (isRoot ? [] : [{ label: 'Buy from market instead', run: () => updateOptions({ buy: { ...s.plan.options.buy, [id]: true } }) }]))}>
                  <td>
                    <div className="cell-item">
                      <TypeIcon id={id} />
                      <span className="name">{sde.name(id)}</span>
                      {job.missingSkills.length > 0 && (
                        <span className="badge bad" title={job.missingSkills.map(([sid, l]) => `${sde.name(sid)} ${l}`).join(', ')}>
                          skills
                        </span>
                      )}
                    </div>
                  </td>
                  <td>
                    <Activity kind={job.kind} />
                  </td>
                  <td className="num">{int(job.runs)}</td>
                  <td className="num">
                    {job.kind !== 'man' ? <span className="faint">—</span> : isRoot ? job.me : <NumInput label="ME" value={job.me} min={0} max={10} onChange={(v) => setBp(job, { me: v })} />}
                  </td>
                  <td className="num">
                    {job.kind !== 'man' ? <span className="faint">—</span> : isRoot ? job.te : <NumInput label="TE" value={job.te} min={0} max={20} step={2} onChange={(v) => setBp(job, { te: v })} />}
                  </td>
                  <td className="num">
                    {int(job.produced)}
                    {job.surplus > 0 && <span className="muted small"> (+{int(job.surplus)} spare)</span>}
                  </td>
                  <td className="num">{duration(job.timeSec)}</td>
                  <td className="num">{job.kind === 'pi' ? <span className="faint">—</span> : isk(c.fee)}</td>
                  <td className="num">{isk(c.unitCost)}</td>
                  <td className="num">{isk(c.unitMarket)}</td>
                  <td>
                    {!isRoot && saving !== undefined && (
                      <span className={`badge ${saving >= 0 ? 'good' : 'warn'}`} title={saving >= 0 ? 'Building is cheaper than buying' : 'Buying is cheaper than building'}>
                        {saving >= 0 ? `build saves ${pct(saving / c.unitMarket!, 0)}` : `buy saves ${pct(-saving / c.unitCost, 0)}`}
                      </span>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
          <tfoot>
            <tr>
              <td colSpan={6}>Total</td>
              <td className="num">{duration(plan.totalTimeSec)}</td>
              <td className="num">{isk(cost.fees)} ISK</td>
              <td colSpan={3} />
            </tr>
          </tfoot>
        </table>
      </div>
    </div>
  );
}
