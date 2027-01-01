import { useState, type FormEvent } from 'react';
import type {
  SwarmLane,
  SwarmPreset,
  SwarmSession,
  SwarmStatus,
  SwarmTaskStatus,
} from '../../shared/types.ts';

export interface SwarmBoardProps {
  sessions: SwarmSession[];
  loading?: boolean;
  onCreate: (input: { title: string; preset: SwarmPreset; idea: string }) => Promise<void> | void;
  onUpdate: (
    id: string,
    patch: { status?: SwarmStatus; lanes?: SwarmLane[] },
  ) => Promise<void> | void;
  error?: string | null;
}

const PRESET_OPTIONS: Array<{ id: SwarmPreset; label: string; summary: string }> = [
  { id: 'swarm', label: 'Swarm', summary: 'Balanced 4-lane sprint' },
  { id: 'zerg', label: 'Zerg', summary: 'Fast rapid-prototype pace' },
  { id: 'megacook', label: 'Megacook', summary: 'Deep pass with red-team QA' },
];

const STATUS_OPTIONS: SwarmStatus[] = ['running', 'completed', 'archived'];

function nextTaskStatus(status: SwarmTaskStatus): SwarmTaskStatus {
  if (status === 'todo') return 'active';
  if (status === 'active') return 'done';
  return 'todo';
}

export function SwarmBoard({ sessions, loading = false, onCreate, onUpdate, error = null }: SwarmBoardProps) {
  const [title, setTitle] = useState('');
  const [preset, setPreset] = useState<SwarmPreset>('swarm');
  const [idea, setIdea] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [localError, setLocalError] = useState<string | null>(null);

  const activeSession =
    sessions.find((s) => s.id === selectedId) ?? sessions[0] ?? null;

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const cleanTitle = title.trim();
    const cleanIdea = idea.trim();
    if (cleanTitle.length < 3) {
      setLocalError('Title must be at least 3 characters.');
      return;
    }
    if (cleanIdea.length < 5) {
      setLocalError('Game idea must be at least 5 characters.');
      return;
    }
    setLocalError(null);
    try {
      await onCreate({ title: cleanTitle, preset, idea: cleanIdea });
      setTitle('');
      setIdea('');
    } catch {
      // Upstream error state renders in the alert banner
    }
  };

  const handleStatusChange = async (status: SwarmStatus) => {
    if (!activeSession || activeSession.status === status || loading) return;
    setLocalError(null);
    await onUpdate(activeSession.id, { status });
  };

  const handleCycleTask = async (laneKey: SwarmLane['key'], taskId: string) => {
    if (!activeSession || loading) return;
    const nextLanes: SwarmLane[] = activeSession.lanes.map((lane) => {
      if (lane.key !== laneKey) return lane;
      return {
        ...lane,
        tasks: lane.tasks.map((task) => {
          if (task.id !== taskId) return task;
          return { ...task, status: nextTaskStatus(task.status) };
        }),
      };
    });
    setLocalError(null);
    await onUpdate(activeSession.id, { lanes: nextLanes });
  };

  const displayError = localError ?? error;

  return (
    <section className="studio-panel" aria-label="3D Swarm Studio Dispatcher">
      <form className="studio-form" onSubmit={handleSubmit}>
        <div className="studio-grid">
          <label className="field-label">
            <span>Session Title</span>
            <input
              type="text"
              className="text-input"
              placeholder="Canyon Drift Expansion"
              value={title}
              maxLength={120}
              onChange={(e) => setTitle(e.target.value)}
              required
            />
          </label>

          <div className="field-label">
            <span>Execution Preset</span>
            <div className="preset-group" role="group" aria-label="Swarm preset">
              {PRESET_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  title={opt.summary}
                  className={`preset-btn ${preset === opt.id ? 'preset-btn-active' : ''}`}
                  onClick={() => setPreset(opt.id)}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>
        </div>

        <label className="field-label">
          <span>3D Game Idea</span>
          <textarea
            className="text-area"
            rows={2}
            placeholder="Describe the 3D scene, mechanics, shaders, and QA checks to dispatch across all 4 specialist lanes..."
            value={idea}
            maxLength={800}
            onChange={(e) => setIdea(e.target.value)}
            required
          />
        </label>

        {displayError && <p className="studio-error" role="alert">{displayError}</p>}

        <div>
          <button type="submit" className="arcade-btn arcade-btn-primary" disabled={loading}>
            {loading ? 'Dispatching...' : 'Dispatch Swarm'}
          </button>
        </div>
      </form>

      {sessions.length === 0 ? (
        <div className="empty-state">
          No swarm sessions yet. Dispatch a 3D build plan above to populate all 4 specialist lanes.
        </div>
      ) : (
        <>
          <div className="session-strip" role="tablist" aria-label="Saved swarm sessions">
            {sessions.map((session) => (
              <button
                key={session.id}
                type="button"
                role="tab"
                aria-selected={activeSession?.id === session.id}
                className={`session-pill ${activeSession?.id === session.id ? 'session-pill-active' : ''}`}
                onClick={() => setSelectedId(session.id)}
              >
                <span>{session.title}</span>
                <span className="session-meta">{`${session.preset} · ${session.status}`}</span>
              </button>
            ))}
          </div>

          {activeSession && (
            <>
              <div className="status-select-row">
                <span className="game-badge">{`${activeSession.title} · ${activeSession.preset.toUpperCase()}`}</span>
                <div className="preset-group" role="group" aria-label="Session status">
                  {STATUS_OPTIONS.map((status) => (
                    <button
                      key={status}
                      type="button"
                      disabled={loading}
                      className={`preset-btn ${activeSession.status === status ? 'preset-btn-active' : ''}`}
                      onClick={() => void handleStatusChange(status)}
                    >
                      {status}
                    </button>
                  ))}
                </div>
              </div>

              <div className="lanes-grid">
                {activeSession.lanes.map((lane) => {
                  const doneCount = lane.tasks.filter((t) => t.status === 'done').length;
                  return (
                    <div key={lane.key} className="lane-card">
                      <div className="lane-head">
                        <h4>{lane.label}</h4>
                        <span>{`${lane.agentRole} · ${doneCount}/${lane.tasks.length}`}</span>
                      </div>

                      <div className="game-root">
                        {lane.tasks.map((task) => {
                          const statusClass =
                            task.status === 'done'
                              ? 'task-status-done'
                              : task.status === 'active'
                                ? 'task-status-active'
                                : 'task-status-todo';
                          return (
                            <button
                              key={task.id}
                              type="button"
                              disabled={loading}
                              className="task-item"
                              title="Click to cycle status: todo -> active -> done -> todo"
                              onClick={() => void handleCycleTask(lane.key, task.id)}
                            >
                              <span className={`task-status-badge ${statusClass}`}>{`${task.status} · ${task.estimateMin}m`}</span>
                              <span>{task.title}</span>
                              <span className="controls-note mono">{task.owner}</span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
              </div>
            </>
          )}
        </>
      )}
    </section>
  );
}
