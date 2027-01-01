import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { MatchedTerm, PromptTranslationRecord } from '../../shared/types.ts';

export interface TranslatorResponse {
  translation: PromptTranslationRecord;
  matchedTerms: MatchedTerm[];
  engine: string;
}

export interface PromptTranslatorProps {
  history: PromptTranslationRecord[];
  loading?: boolean;
  onTranslate: (rawInput: string) => Promise<TranslatorResponse | null> | TranslatorResponse | null;
  error?: string | null;
}

const EXAMPLE_PROMPTS = [
  'Make the desert lighting look real with PBR asphalt materials and tons of instanced mesas without lag',
  'Build a live 3D security camera room with CRT scanlines and accurate click in 3D raycasting',
  'Give me a forgiving jump with heavy impact freeze, drift physics, and race against best 3D ghost',
];

export function PromptTranslator({
  history,
  loading = false,
  onTranslate,
  error = null,
}: PromptTranslatorProps) {
  const [rawInput, setRawInput] = useState(EXAMPLE_PROMPTS[0] ?? '');
  const [result, setResult] = useState<TranslatorResponse | null>(null);
  const [copied, setCopied] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const runTranslation = async (text: string) => {
    const cleaned = text.trim();
    if (cleaned.length < 3) {
      setLocalError('Enter at least 3 characters describing your 3D feature.');
      return;
    }
    setLocalError(null);
    const out = await onTranslate(cleaned);
    if (out) {
      setResult(out);
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    await runTranslation(rawInput);
  };

  const handleExampleClick = (prompt: string) => {
    setRawInput(prompt);
    void runTranslation(prompt);
  };

  const handleCopy = async () => {
    const spec = result?.translation.translated_spec;
    if (!spec) return;
    try {
      await navigator.clipboard.writeText(spec);
      setCopied(true);
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = window.setTimeout(() => {
        setCopied(false);
        copyTimerRef.current = null;
      }, 1800);
    } catch {
      setLocalError('Clipboard permission unavailable. Select the spec text manually.');
    }
  };

  const handleHistorySelect = (rec: PromptTranslationRecord) => {
    setRawInput(rec.raw_input);
    setResult({
      translation: rec,
      matchedTerms: [],
      engine: 'saved-d1',
    });
    setLocalError(null);
  };

  const displayError = localError ?? error;

  return (
    <section className="studio-panel" aria-label="Casual-to-Technical 3D Prompt Translator">
      <div className="translator-layout">
        <div className="game-root">
          <div className="translator-examples" role="group" aria-label="Quick 3D examples">
            {EXAMPLE_PROMPTS.map((example, i) => (
              <button
                key={example}
                type="button"
                className="example-chip"
                onClick={() => handleExampleClick(example)}
              >
                {i === 0
                  ? 'GI + PBR + InstancedMesh'
                  : i === 1
                    ? 'WebGLRenderTarget CCTV + Raycast'
                    : 'Coyote + Hitstop + Drift Ghost'}
              </button>
            ))}
          </div>

          <form className="studio-form" onSubmit={handleSubmit}>
            <label className="field-label">
              <span>Casual 3D Prompt</span>
              <textarea
                className="text-area"
                rows={3}
                value={rawInput}
                maxLength={1200}
                placeholder="Describe what you want in plain language..."
                onChange={(e) => setRawInput(e.target.value)}
                required
              />
            </label>
            {displayError && <p className="studio-error" role="alert">{displayError}</p>}
            <div>
              <button type="submit" className="arcade-btn arcade-btn-primary" disabled={loading}>
                {loading ? 'Translating...' : 'Translate to 3D Spec'}
              </button>
            </div>
          </form>

          {result && (
            <div className="game-root">
              <div className="spec-output">
                <div className="spec-header">
                  <span className="game-badge">{`SPEC · ${result.engine}`}</span>
                  <button type="button" className="arcade-btn" onClick={() => void handleCopy()}>
                    {copied ? 'Copied' : 'Copy Spec'}
                  </button>
                </div>
                <pre>{result.translation.translated_spec}</pre>
              </div>

              {result.translation.tags.length > 0 && (
                <div className="tag-row">
                  {result.translation.tags.map((tag) => (
                    <span key={tag} className="tag-pill">{tag}</span>
                  ))}
                </div>
              )}

              {result.matchedTerms.length > 0 && (
                <div className="term-list">
                  {result.matchedTerms.map((term) => (
                    <article key={term.tag} className="term-card">
                      <span className="game-badge">{term.tag}</span>
                      <strong>{`${term.casual} -> ${term.technical}`}</strong>
                      <p className="controls-note">{term.explanation}</p>
                    </article>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

        <aside className="side-card" aria-label="Saved translation history">
          <h3>{`Saved History (${history.length})`}</h3>
          {history.length === 0 ? (
            <div className="empty-state">No saved translations yet.</div>
          ) : (
            <div className="history-list">
              {history.map((rec) => (
                <button
                  key={rec.id}
                  type="button"
                  className="history-item"
                  onClick={() => handleHistorySelect(rec)}
                >
                  <span>{rec.raw_input}</span>
                  <div className="tag-row">
                    {rec.tags.slice(0, 4).map((tag) => (
                      <span key={tag} className="tag-pill">{tag}</span>
                    ))}
                  </div>
                </button>
              ))}
            </div>
          )}
        </aside>
      </div>
    </section>
  );
}
