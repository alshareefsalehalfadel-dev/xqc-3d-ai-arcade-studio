import {
  Box,
  CircleDot,
  Crosshair,
  Gauge,
  MonitorCheck,
  Shield,
  Terminal,
  Volume2,
  VolumeX,
  Workflow,
} from 'lucide-react';
import type { GameSlug, QualityTier } from '../../shared/types.ts';
import { GAME_REGISTRY } from '../games/registry.ts';

export type AppView = 'hub' | 'swarm' | 'translator' | GameSlug;

interface ShellNavProps {
  activeView: AppView;
  onSelect: (view: AppView) => void;
  dbStatus: 'ok' | 'degraded' | 'loading';
  quality: QualityTier;
  onToggleQuality: (q: QualityTier) => void;
  muted: boolean;
  onToggleMute: () => void;
  fps: number;
}

function gameIcon(slug: GameSlug) {
  switch (slug) {
    case 'western-rob-run':
      return <Crosshair size={15} aria-hidden="true" />;
    case 'pong-master':
      return <CircleDot size={15} aria-hidden="true" />;
    case 'hank-cctv':
      return <MonitorCheck size={15} aria-hidden="true" />;
    case 'asmon-td':
      return <Shield size={15} aria-hidden="true" />;
    case 'ridge-rush':
      return <Gauge size={15} aria-hidden="true" />;
  }
}

export function ShellNav({
  activeView,
  onSelect,
  dbStatus,
  quality,
  onToggleQuality,
  muted,
  onToggleMute,
  fps,
}: ShellNavProps) {
  const statusLabel =
    dbStatus === 'ok' ? 'D1 Online' : dbStatus === 'loading' ? 'Connecting' : 'D1 Degraded';
  const dotClass =
    dbStatus === 'ok'
      ? 'status-dot'
      : dbStatus === 'loading'
        ? 'status-dot status-dot-warn'
        : 'status-dot status-dot-err';

  return (
    <>
      <aside className="shell-rail" aria-label="Primary navigation">
        <div className="brand-mark">
          <span className="brand-kicker">Three.js · WebGL2</span>
          <h1 className="brand-title">XQC 3D Arcade</h1>
        </div>

        <nav className="rail-group" aria-label="Launcher">
          <div className="rail-section-label">Showcase</div>
          <button
            type="button"
            className={`nav-item ${activeView === 'hub' ? 'nav-item-active' : ''}`}
            onClick={() => onSelect('hub')}
          >
            <Box size={15} aria-hidden="true" />
            <span>3D Hub Gallery</span>
            <span className="nav-item-key">H</span>
          </button>
        </nav>

        <nav className="rail-group" aria-label="3D Games">
          <div className="rail-section-label">Full-3D Suite</div>
          {GAME_REGISTRY.map((g, idx) => (
            <button
              key={g.slug}
              type="button"
              className={`nav-item ${activeView === g.slug ? 'nav-item-active' : ''}`}
              onClick={() => onSelect(g.slug)}
            >
              {gameIcon(g.slug)}
              <span>{g.title}</span>
              <span className="nav-item-key">{idx + 1}</span>
            </button>
          ))}
        </nav>

        <nav className="rail-group" aria-label="Studio">
          <div className="rail-section-label">Swarm Studio</div>
          <button
            type="button"
            className={`nav-item ${activeView === 'swarm' ? 'nav-item-active' : ''}`}
            onClick={() => onSelect('swarm')}
          >
            <Workflow size={15} aria-hidden="true" />
            <span>Swarm Board</span>
            <span className="nav-item-key">S</span>
          </button>
          <button
            type="button"
            className={`nav-item ${activeView === 'translator' ? 'nav-item-active' : ''}`}
            onClick={() => onSelect('translator')}
          >
            <Terminal size={15} aria-hidden="true" />
            <span>3D Translator</span>
            <span className="nav-item-key">T</span>
          </button>
        </nav>

        <div className="rail-controls">
          <div className="rail-section-label">Render &amp; Audio</div>
          <div className="rail-toggle-row">
            <button
              type="button"
              className={`mini-toggle ${quality === 'high' ? 'mini-toggle-active' : ''}`}
              onClick={() => onToggleQuality('high')}
            >
              High
            </button>
            <button
              type="button"
              className={`mini-toggle ${quality === 'balanced' ? 'mini-toggle-active' : ''}`}
              onClick={() => onToggleQuality('balanced')}
            >
              Balanced
            </button>
          </div>
          <button type="button" className="mini-toggle" onClick={onToggleMute}>
            {muted ? <VolumeX size={13} aria-hidden="true" /> : <Volume2 size={13} aria-hidden="true" />}
            <span>{muted ? 'SFX Muted' : 'SFX Active'}</span>
          </button>

          <div className="rail-footer">
            <div className="status-dot-row">
              <span className="status-left">
                <span className={dotClass} aria-hidden="true" />
                <span>{statusLabel}</span>
              </span>
              <span className="mono">{fps} FPS</span>
            </div>
            <span>Procedural PBR · Zero GLB</span>
          </div>
        </div>
      </aside>

      <nav className="mobile-nav" aria-label="Mobile navigation">
        <button
          type="button"
          className={`mobile-nav-btn ${activeView === 'hub' ? 'mobile-nav-btn-active' : ''}`}
          onClick={() => onSelect('hub')}
        >
          <Box size={18} aria-hidden="true" />
          <span>3D Hub</span>
        </button>
        <button
          type="button"
          className={`mobile-nav-btn ${
            activeView !== 'hub' && activeView !== 'swarm' && activeView !== 'translator'
              ? 'mobile-nav-btn-active'
              : ''
          }`}
          onClick={() => onSelect('western-rob-run')}
        >
          <Crosshair size={18} aria-hidden="true" />
          <span>Play 3D</span>
        </button>
        <button
          type="button"
          className={`mobile-nav-btn ${activeView === 'swarm' ? 'mobile-nav-btn-active' : ''}`}
          onClick={() => onSelect('swarm')}
        >
          <Workflow size={18} aria-hidden="true" />
          <span>Swarm</span>
        </button>
        <button
          type="button"
          className={`mobile-nav-btn ${activeView === 'translator' ? 'mobile-nav-btn-active' : ''}`}
          onClick={() => onSelect('translator')}
        >
          <Terminal size={18} aria-hidden="true" />
          <span>Prompt</span>
        </button>
      </nav>
    </>
  );
}
