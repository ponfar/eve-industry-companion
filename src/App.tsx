import { useEffect, useState } from 'react';
import { loadSde, loadUniverse, type Sde, type Universe } from './lib/sde';
import { completeLogin } from './lib/sso';
import { ensureUniverseData, getState, setState, syncCharacter, useAppState, useMarketState } from './lib/store';
import { ago } from './lib/format';
import { DataCtx } from './ui/common';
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
  return (
    <>
      <header className="topbar">
        <div className="brand">
          <span className="brand-mark">⬡</span>
          EVE Industry Companion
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
        {!c && tab === 'build' && data && (
          <div className="notice info">
            Using manual skill levels (currently all level {s.defaultSkillLevel}) and the facilities set under <a href="#setup">Character &amp; facilities</a>. Log in with EVE there to use your real skills and docked location.
          </div>
        )}
        {!data && !fatal && <div className="card empty">Loading game data…</div>}
        {data && (
          <DataCtx.Provider value={data}>
            {tab === 'build' && <BuildPage />}
            {tab === 'blueprint' && <BlueprintPage />}
            {tab === 'market' && <MarketPage />}
            {tab === 'setup' && <SetupPage />}
          </DataCtx.Provider>
        )}
      </main>
      {data && (
        <footer className="footer">
          Game data: {data.sde.version} · Prices and cost indices live from EVE's ESI API · EVE Online and all related assets are property of CCP hf. This tool is not affiliated with or endorsed by CCP.
        </footer>
      )}
    </>
  );
}
