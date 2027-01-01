import { useState, useEffect, useCallback } from 'react';
import type {
  GameSlug,
  LeaderboardEntry,
  MatchedTerm,
  PromptTranslationRecord,
  QualityTier,
  SwarmLane,
  SwarmPreset,
  SwarmSession,
  SwarmStatus,
} from '../shared/types.ts';
import {
  createSwarmSession,
  createTranslation,
  fetchAllTopScores,
  fetchHealth,
  fetchSwarms,
  fetchTranslations,
  updateSwarmSession,
} from './api.ts';
import { ShellNav, type AppView } from './components/ShellNav.tsx';
import { ArcadeHub3D } from './scenes/ArcadeHub3D.tsx';
import { GameStage } from './components/GameStage.tsx';
import { SwarmBoard } from './components/SwarmBoard.tsx';
import { PromptTranslator } from './components/PromptTranslator.tsx';

export function App() {
  const [activeView, setActiveView] = useState<AppView>('hub');
  const [dbStatus, setDbStatus] = useState<'ok' | 'degraded' | 'loading'>('loading');
  const [quality, setQuality] = useState<QualityTier>('high');
  const [muted, setMuted] = useState<boolean>(false);
  const [fps, setFps] = useState<number>(60);
  const [topScores, setTopScores] = useState<Partial<Record<GameSlug, LeaderboardEntry | null>>>({});
  const [swarms, setSwarms] = useState<SwarmSession[]>([]);
  const [swarmsLoading, setSwarmsLoading] = useState(false);
  const [swarmsError, setSwarmsError] = useState<string | null>(null);
  const [translations, setTranslations] = useState<PromptTranslationRecord[]>([]);
  const [transLoading, setTransLoading] = useState(false);
  const [transError, setTransError] = useState<string | null>(null);

  const refreshHubData = useCallback(async () => {
    const [healthRes, topRes, swarmRes, transRes] = await Promise.allSettled([
      fetchHealth(),
      fetchAllTopScores(),
      fetchSwarms(),
      fetchTranslations(),
    ]);
    if (healthRes.status === 'fulfilled' && healthRes.value.status === 'ok') {
      setDbStatus('ok');
    } else {
      setDbStatus('degraded');
    }
    if (topRes.status === 'fulfilled') setTopScores(topRes.value);
    if (swarmRes.status === 'fulfilled') setSwarms(swarmRes.value);
    if (transRes.status === 'fulfilled') setTranslations(transRes.value);
  }, []);

  useEffect(() => {
    void refreshHubData();
  }, [refreshHubData]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')
      ) {
        return;
      }
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === 'h' || e.key === 'H') setActiveView('hub');
      else if (e.key === 's' || e.key === 'S') setActiveView('swarm');
      else if (e.key === 't' || e.key === 'T') setActiveView('translator');
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const handleFpsChange = useCallback((nextFps: number) => {
    setFps((prev) => (Math.abs(prev - nextFps) >= 1 ? nextFps : prev));
  }, []);

  const handleCreateSwarm = async (input: { title: string; preset: SwarmPreset; idea: string }) => {
    setSwarmsLoading(true);
    setSwarmsError(null);
    try {
      const created = await createSwarmSession(input);
      setSwarms((prev) => [created, ...prev]);
    } catch (err) {
      setSwarmsError(err instanceof Error ? err.message : 'Failed to create swarm session');
      throw err;
    } finally {
      setSwarmsLoading(false);
    }
  };

  const handleUpdateSwarm = async (
    id: string,
    patch: { status?: SwarmStatus; lanes?: SwarmLane[] },
  ) => {
    setSwarmsError(null);
    try {
      const updated = await updateSwarmSession(id, patch);
      setSwarms((prev) => prev.map((s) => (s.id === id ? updated : s)));
    } catch (err) {
      setSwarmsError(err instanceof Error ? err.message : 'Failed to update swarm session');
    }
  };

  const handleTranslate = async (
    rawInput: string,
  ): Promise<{
    translation: PromptTranslationRecord;
    matchedTerms: MatchedTerm[];
    engine: string;
  } | null> => {
    setTransLoading(true);
    setTransError(null);
    try {
      const res = await createTranslation(rawInput);
      setTranslations((prev) => [res.translation, ...prev]);
      return res;
    } catch (err) {
      setTransError(err instanceof Error ? err.message : 'Translation failed');
      return null;
    } finally {
      setTransLoading(false);
    }
  };

  return (
    <div className="app-shell">
      <ShellNav
        activeView={activeView}
        onSelect={setActiveView}
        dbStatus={dbStatus}
        quality={quality}
        onToggleQuality={setQuality}
        muted={muted}
        onToggleMute={() => setMuted((m) => !m)}
        fps={fps}
      />

      <main className="workspace-main">
        {activeView === 'hub' && (
          <section className="view-panel" aria-label="3D Showcase Hub">
            <header className="page-header">
              <div>
                <p className="page-kicker">Full-3D WebGL2 Showcase · Zero Paid Assets</p>
                <h2 className="page-title">XQC 3D AI Arcade &amp; Swarm Studio</h2>
                <p className="page-subtitle">
                  Orbit the gallery and click any live rotating 3D pedestal—or use the dock below—to
                  launch all 5 full-3D games, the 4-lane Swarm Board, and the 3D Prompt Translator.
                </p>
              </div>
              <span className="game-badge">
                {quality.toUpperCase()} · {fps} FPS · {swarms.length} SWARMS · {translations.length} SPECS
              </span>
            </header>
            <ArcadeHub3D
              quality={quality}
              muted={muted}
              topScores={topScores}
              onSelect={setActiveView}
              onFpsChange={handleFpsChange}
            />
          </section>
        )}

        {activeView === 'swarm' && (
          <section className="view-panel" aria-label="3D Swarm Orchestrator Board">
            <header className="page-header">
              <div>
                <p className="page-kicker">Multi-Agent 3D Workflow · Persisted to D1</p>
                <h2 className="page-title">Agent Swarm Orchestrator</h2>
                <p className="page-subtitle">
                  Dispatch 3D game builds across parallel World/Map, Physics/Gameplay,
                  Shaders/Lighting, and QA/Disposal lanes under Swarm, Zerg, or Megacook presets.
                </p>
              </div>
            </header>
            <SwarmBoard
              sessions={swarms}
              loading={swarmsLoading}
              error={swarmsError}
              onCreate={handleCreateSwarm}
              onUpdate={handleUpdateSwarm}
            />
          </section>
        )}

        {activeView === 'translator' && (
          <section className="view-panel" aria-label="3D Prompt Translator">
            <header className="page-header">
              <div>
                <p className="page-kicker">Local 3D Engineering Lexicon · Zero External Keys</p>
                <h2 className="page-title">Casual-to-Technical 3D Prompt Translator</h2>
                <p className="page-subtitle">
                  Translate casual game directions into concrete Three.js / WebGL2 specs: global
                  illumination, PBR roughness/metalness, InstancedMesh, raycasting, WebGLRenderTarget,
                  coyote time, and hitstop.
                </p>
              </div>
            </header>
            <PromptTranslator
              history={translations}
              loading={transLoading}
              error={transError}
              onTranslate={handleTranslate}
            />
          </section>
        )}

        {activeView !== 'hub' && activeView !== 'swarm' && activeView !== 'translator' && (
          <GameStage
            slug={activeView}
            quality={quality}
            muted={muted}
            onFpsChange={handleFpsChange}
            onBack={() => setActiveView('hub')}
            onScoreSubmitted={() => void refreshHubData()}
          />
        )}
      </main>
    </div>
  );
}
