import { useEffect, useState } from 'react';
import { loadSde, loadUniverse, type Sde, type Universe } from './lib/sde';
import { completeLogin } from './lib/sso';
import { ensureUniverseData, getState, setState, syncCharacter, useAppState, useMarketState } from './lib/store';
import { ago } from './lib/format';
import { FACILITY_LABEL } from './lib/industry';
import { DataCtx } from './ui/common';
import { ItemLayer } from './ui/itemui';
import { BuildPage } from './ui/BuildPage';
import { BlueprintPage } from './ui/BlueprintPage';
import { MarketPage } from './ui/MarketPage';
import { SetupPage } from './ui/SetupPage';

const TABS = [
  { id: 'build', label: 'Build' },
  { id: 'blueprint', label: 'Blueprint' },
  { id: 'market', label: 'Market' },
  { id: 'setup', label: 'Character & facilities' },
] as const;
type TabId = (typeof TABS)[number]['id'];

const tabFromHash = (): TabId => TABS.find((t) => `#${t.id}` === window.location.hash)?.id ?? 'build';

export function App() {
  const [data, setData] = useState<{ sde: Sde; universe: Universe } | null>(null);
  const [fatal, setFatal] = useState<string | null>(null);
  const [loginError, setLoginError] = useState<string | null>(null);
  const [tab, setTab] = useState<TabId>(tabFromHash);
  const s = useAppState();
  const m = useMarketState();

  useEffect(() => {
    Promise.all([loadSde(), loadUniverse()])
      .then(([sde, universe]) => setData({ sde, universe }))
      .catch((e: Error) => setFatal(e.message));
    void ensureUniverseData();
    // Finish an EVE login redirect, then keep character data fresh.
    completeLogin()
      .then(async (tokens) => {
        if (tokens) {
          setState({ character: { tokens, skills: {}, totalSp: 0, blueprints: {} } });
          setTab('setup');
        }
        if (getState().character) await syncCharacter();
      })
      .catch((e: Error) => setLoginError(e.message));
    const onHash = () => setTab(tabFromHash());
    window.addEventListener('hashchange', onHash);
    // Re-read skills and location when coming back to the tab (e.g. after docking somewhere else).
    const onVisible = () => {
      const c = getState().character;
      if (document.visibilityState === 'visible' && c && Date.now() - (c.syncedAt ?? 0) > 60_000) void syncCharacter().catch(() => {});
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.removeEventListener('hashchange', onHash);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, []);

  useEffect(() => {
    if (window.location.hash !== `#${tab}`) window.history.replaceState({}, '', `#${tab}`);
  }, [tab]);

  const c = s.character;
  const manSystem = data && s.facilities.man.systemId !== null ? data.universe.systems.get(s.facilities.man.systemId) : undefined;
  return (
    <>
      <header className="topbar">
        <div className="brand">
          <svg width="18" height="18" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" aria-hidden="true">
            <path d="M8 1.2 13.9 4.6v6.8L8 14.8 2.1 11.4V4.6z" />
            <path d="M8 4.6 11 6.3v3.4L8 11.4 5 9.7V6.3z" />
          </svg>
          Industry Companion
        </div>
        <nav className="tabs">
          {TABS.map((t) => (
            <button key={t.id} className={`tab${tab === t.id ? ' active' : ''}`} onClick={() => setTab(t.id)}>
              {t.label}
            </button>
          ))}
        </nav>
        <div className="topbar-right">
          <span className="muted small" title={m.error ?? undefined}>
            <span className={`status-dot${m.loading > 0 ? ' loading' : m.error ? ' error' : ''}`} />
            {m.loading > 0 ? 'Updating prices…' : m.error ? 'Market data unavailable' : `Prices ${ago(m.universeTs)}`}
          </span>
          {c ? (
            <button className="char-chip" onClick={() => setTab('setup')}>
              <img src={`https://images.evetech.net/characters/${c.tokens.characterId}/portrait?size=64`} alt="" />
              <span>{c.tokens.characterName}</span>
            </button>
          ) : (
            <button className="btn sm" onClick={() => setTab('setup')}>
              Log in with EVE
            </button>
          )}
        </div>
      </header>
      <main>
        {fatal && <div className="notice error">{fatal}</div>}
        {loginError && <div className="notice error">EVE login: {loginError}</div>}
        {m.error && <div className="notice error">{m.error} Prices shown may be stale or missing.</div>}
        {!data && !fatal && <div className="card empty">Loading game data…</div>}
        {data && (
          <DataCtx.Provider value={data}>
            {tab === 'build' && <BuildPage />}
            {tab === 'blueprint' && <BlueprintPage />}
            {tab === 'market' && <MarketPage />}
            {tab === 'setup' && <SetupPage />}
            <ItemLayer />
          </DataCtx.Provider>
        )}
      </main>
      {!data && <footer className="footer" />}
      {data && (
        <footer className="footer">
          <span>
            Skills: {c && s.useCharacterSkills ? c.tokens.characterName : `manual, default level ${s.defaultSkillLevel}`} · Building in {s.facilities.man.name || FACILITY_LABEL[s.facilities.man.kind]}
            {manSystem ? `, ${manSystem.name}` : ''}
          </span>
          <span style={{ marginLeft: 'auto' }}>Game data {data.sde.version} · EVE Online and all related assets are property of CCP hf.; not affiliated with or endorsed by CCP.</span>
        </footer>
      )}
    </>
  );
}
