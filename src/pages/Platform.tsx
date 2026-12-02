/** #/plataforma — o produto: escolhe o contrato e o motor, roda a escada e emite o laudo. */
import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { structuredPatch } from 'diff';
import {
  applyReview,
  getCompiler,
  listScenarios,
  renderReportHtml,
  runPipeline,
  type AkribeEvent,
  type EngineKind,
  type Report,
  type Stage,
  type Verdict,
} from '../ui/core';
import { AttackPanel } from '../ui/components/AttackPanel';
import { EngineBadge, Seal } from '../ui/components/Badges';
import { CodeEditor, type LineMark } from '../ui/components/CodeEditor';
import { DiffViewer } from '../ui/components/DiffViewer';
import { ExplanationCard, FindingCard, Rich } from '../ui/components/FindingCards';
import { Icon } from '../ui/components/Icon';
import { Ladder, type PanelId } from '../ui/components/Ladder';
import { OraclesTable } from '../ui/components/OraclesTable';
import { ReviewForm } from '../ui/components/ReviewForm';
import { useHeaderSlot } from '../ui/headerSlot';
import { downloadText, engineLabel, fmtDateTime, ORACLE_LABEL, ORACLES, SEVERITY_LABEL, STAGE_LABEL, VERDICT_LABEL } from '../ui/labels';
import { setQuery, type Route } from '../ui/router';
import { initialRunState, runReducer } from '../ui/runState';

const MAX_IT = 3;
const CUSTOM = 'custom';
const CUSTOM_TEMPLATE = `// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

// Cole aqui o seu contrato Solidity (0.8.x).
// Sem cenário de ataque pré-montado, a reverificação usa compilação e redetecção;
// a cobertura de exploit/regressão fica parcial e o laudo diz isso.
contract MeuContrato {
    mapping(address => uint256) public saldos;

    function depositar() external payable {
        saldos[msg.sender] += msg.value;
    }
}
`;

/** Motores disponíveis no app: ambos rodam no navegador, sem chave nem servidor. */
type EngineChoice = Extract<EngineKind, 'demo' | 'offline'>;

const ss = {
  get(k: string) {
    try {
      return sessionStorage.getItem(k);
    } catch {
      return null;
    }
  },
  set(k: string, v: string | null) {
    try {
      if (v == null || v === '') sessionStorage.removeItem(k);
      else sessionStorage.setItem(k, v);
    } catch {
      /* armazenamento indisponível: segue só em memória */
    }
  },
};

function sleep(ms: number, signal: AbortSignal) {
  return new Promise<void>((res) => {
    if (ms <= 0 || signal.aborted) return res();
    const t = setTimeout(res, ms);
    signal.addEventListener('abort', () => (clearTimeout(t), res()), { once: true });
  });
}

function paceFor(ev: AkribeEvent, presentation: boolean): number {
  if (presentation) {
    if (ev.type === 'log') return 450;
    if (ev.type === 'exploit_run') return 2400;
    if (ev.type === 'run_finished') return 0;
    return 800;
  }
  switch (ev.type) {
    case 'run_started':
      return 150;
    case 'stage_started':
      return 260;
    case 'finding':
    case 'explanation':
      return 280;
    case 'patch':
      return 380;
    case 'oracle_result':
      return 300;
    case 'exploit_run':
      return 1900;
    case 'stage_finished':
      return 150;
    case 'log':
      return 60;
    default:
      return 0;
  }
}

/** Rótulo curto do cenário para o seletor (o nome completo fica no title e no painel). */
function shortTitle(t: string) {
  return t.length > 12 ? t.split(' ')[0] : t;
}

function isTyping(el: Element | null) {
  if (!el) return false;
  const tag = el.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || (el as HTMLElement).isContentEditable;
}

export function PlatformPage({ route }: { route: Route }) {
  const scenarios = useMemo(() => listScenarios(), []);
  const presentation = route.query.get('apresentacao') === '1';
  const initialScenario = route.query.get('cenario');
  const [scenarioId, setScenarioId] = useState<string>(() => (initialScenario && (scenarios.some((s) => s.id === initialScenario) || initialScenario === CUSTOM) ? initialScenario : scenarios[0]?.id ?? CUSTOM));
  const scenario = scenarios.find((s) => s.id === scenarioId);
  const [source, setSource] = useState<string>(() => scenario?.source ?? CUSTOM_TEMPLATE);
  const [customSource, setCustomSource] = useState(CUSTOM_TEMPLATE);
  const filename = scenario?.filename ?? 'MeuContrato.sol';

  const [engine, setEngine] = useState<EngineChoice>(() => (ss.get('akribe.engine') === 'offline' ? 'offline' : 'demo'));

  const [run, dispatch] = useReducer(runReducer, undefined, initialRunState);
  const [running, setRunning] = useState(false);
  const [paused, setPaused] = useState(false);
  const [runSource, setRunSource] = useState<string | null>(null);
  const [runFilename, setRunFilename] = useState<string>(filename);
  const [active, setActive] = useState<PanelId>('detect');
  const [follow, setFollow] = useState(true);
  const [selectedFinding, setSelectedFinding] = useState<string | null>(null);
  const [scrollTo, setScrollTo] = useState<{ line: number; nonce: number } | null>(null);
  const [editorView, setEditorView] = useState<'original' | 'patched'>('original');
  const [patchView, setPatchView] = useState<number | null>(null);
  const [preview, setPreview] = useState<string | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const pauseRef = useRef<{ paused: boolean; resume: (() => void) | null }>({ paused: false, resume: null });
  const presentationRef = useRef(presentation);
  presentationRef.current = presentation;
  const followRef = useRef(follow);
  followRef.current = follow;
  const headerSlot = useHeaderSlot();

  useEffect(() => ss.set('akribe.engine', engine), [engine]);
  useEffect(() => {
    document.title = 'Plataforma — Akribe';
  }, []);
  // Motor "demonstração guiada" depende dos candidatos de um cenário.
  useEffect(() => {
    if (scenarioId === CUSTOM && engine === 'demo') setEngine('offline');
  }, [scenarioId, engine]);
  useEffect(() => () => abortRef.current?.abort(), []);

  const reportNow: Report | null = run.report;
  const stale = !running && runSource != null && run.phase !== 'idle' && source !== runSource;

  const selectScenario = (id: string) => {
    if (running) return;
    if (scenarioId === CUSTOM) setCustomSource(source);
    setScenarioId(id);
    const sc = scenarios.find((s) => s.id === id);
    setSource(sc ? sc.source : customSource);
    dispatch({ type: 'reset' });
    setRunSource(null);
    setSelectedFinding(null);
    setEditorView('original');
    setActive('detect');
    setQuery({ cenario: id === scenarios[0]?.id ? null : id });
  };

  const waitIfPaused = (signal: AbortSignal) =>
    pauseRef.current.paused
      ? new Promise<void>((res) => {
          pauseRef.current.resume = res;
          signal.addEventListener('abort', () => res(), { once: true });
        })
      : Promise.resolve();

  const togglePause = useCallback(() => {
    const p = pauseRef.current;
    p.paused = !p.paused;
    setPaused(p.paused);
    if (!p.paused && p.resume) {
      const r = p.resume;
      p.resume = null;
      r();
    }
  }, []);

  const stop = () => {
    abortRef.current?.abort();
    if (pauseRef.current.paused) togglePause();
  };

  const canRun = !running && (engine !== 'demo' || !!scenario);

  const start = useCallback(async () => {
    if (!canRun) return;
    const ac = new AbortController();
    abortRef.current = ac;
    pauseRef.current = { paused: false, resume: null };
    setPaused(false);
    setSelectedFinding(null);
    setEditorView('original');
    setPatchView(null);
    setFollow(true);
    setActive('detect');
    dispatch({ type: 'reset' });
    setRunSource(source);
    setRunFilename(filename);
    setRunning(true);
    if (presentationRef.current) {
      // Na apresentação, a escada e o painel ocupam a tela: rola os controles para fora.
      requestAnimationFrame(() => {
        const el = document.querySelector('.pf-ladder');
        if (el) window.scrollTo({ top: el.getBoundingClientRect().top + window.scrollY - 72, behavior: 'smooth' });
      });
    }
    let gen: AsyncGenerator<AkribeEvent>;
    try {
      gen = runPipeline({
        source,
        filename,
        scenarioId: scenario ? scenario.id : null,
        engine,
        compiler: getCompiler(),
        maxIterations: MAX_IT,
        signal: ac.signal,
      });
      for await (const ev of gen) {
        if (ac.signal.aborted) break;
        dispatch({ type: 'event', event: ev });
        if (followRef.current) {
          if (ev.type === 'stage_started') setActive(ev.stage);
          if (ev.type === 'exploit_run') setActive('reverify');
          if (ev.type === 'finding') {
            setSelectedFinding(ev.finding.id);
            setScrollTo({ line: ev.finding.lineStart, nonce: Date.now() });
          }
          if (ev.type === 'run_finished' && ev.verdict === 'reverified' && ev.report.patch) setEditorView('patched');
        }
        await sleep(paceFor(ev, presentationRef.current), ac.signal);
        await waitIfPaused(ac.signal);
      }
      if (ac.signal.aborted) dispatch({ type: 'aborted' });
    } catch (e) {
      if (ac.signal.aborted) dispatch({ type: 'aborted' });
      else dispatch({ type: 'failed', message: e instanceof Error ? e.message : String(e) });
    } finally {
      setRunning(false);
      pauseRef.current = { paused: false, resume: null };
      setPaused(false);
    }
  }, [canRun, engine, source, filename, scenario]);

  // Atalhos do modo apresentação: Enter = analisar, Espaço = pausar/continuar.
  useEffect(() => {
    if (!presentation) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.altKey || e.ctrlKey || e.metaKey) return;
      const typing = isTyping(document.activeElement);
      if (e.key === ' ' || e.code === 'Space') {
        if (typing || !running) return;
        e.preventDefault();
        togglePause();
      } else if (e.key === 'Enter') {
        if (typing || running) return;
        if ((document.activeElement as HTMLElement | null)?.closest('button, a')) return;
        e.preventDefault();
        void start();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [presentation, running, start, togglePause]);

  const doReview = (r: { auditor: string; decision: 'approved' | 'rejected'; notes?: string }) => {
    if (!reportNow) return;
    dispatch({ type: 'review', report: applyReview(reportNow, r) });
  };

  const downloadLaudoHtml = () => {
    if (!reportNow) return;
    const base = reportNow.contract.filename.replace(/\.sol$/i, '');
    downloadText(`laudo-akribe-${base}-${reportNow.runId}.html`, renderReportHtml(reportNow), 'text/html');
  };
  const downloadLaudoJson = () => {
    if (!reportNow) return;
    const base = reportNow.contract.filename.replace(/\.sol$/i, '');
    downloadText(`laudo-akribe-${base}-${reportNow.runId}.json`, JSON.stringify(reportNow, null, 2));
  };

  // ----- dados derivados -----
  const findingsById = useMemo(() => new Map(run.findings.map((f) => [f.id, f])), [run.findings]);
  const findingMarks: LineMark[] = useMemo(
    () =>
      run.findings.map((f) => ({
        start: f.lineStart,
        end: Math.max(f.lineStart, f.lineEnd),
        tone: f.severity === 'critical' || f.severity === 'high' ? 'red' : f.severity === 'medium' ? 'amber' : 'navy',
        active: f.id === selectedFinding,
      })),
    [run.findings, selectedFinding],
  );
  const originalExploit = run.exploits.find((x) => x.result.target === 'original')?.result ?? null;
  const patchedExploits = run.exploits.filter((x) => x.result.target === 'patched').sort((a, b) => a.iteration - b.iteration);
  const lastPatchedExploit = patchedExploits[patchedExploits.length - 1] ?? null;
  const acceptedIt = run.verdict === 'reverified' ? run.report?.patch?.iteration ?? run.iteration : null;
  const patchesSorted = [...run.patches].sort((a, b) => a.iteration - b.iteration);
  const shownPatch = patchesSorted.find((p) => p.iteration === patchView) ?? (acceptedIt ? patchesSorted.find((p) => p.iteration === acceptedIt) : undefined) ?? patchesSorted[patchesSorted.length - 1] ?? null;
  const editorPatch = acceptedIt ? patchesSorted.find((p) => p.iteration === acceptedIt) ?? shownPatch : shownPatch;
  const originalForDiff = run.report?.contract.sourceOriginal ?? runSource;
  /** Linhas alteradas pela correção (no arquivo corrigido), destacadas em verde-água no editor. */
  const patchedMarks: LineMark[] = useMemo(() => {
    if (!editorPatch || originalForDiff == null) return [];
    const out: LineMark[] = [];
    for (const h of structuredPatch('a', 'b', originalForDiff, editorPatch.source, '', '', { context: 0 }).hunks) {
      let n = h.newStart;
      for (const line of h.lines) {
        if (line[0] === '+') {
          const last = out[out.length - 1];
          if (last && last.end === n - 1) last.end = n;
          else out.push({ start: n, end: n, tone: 'teal' });
          n++;
        } else if (line[0] === ' ') n++;
      }
    }
    return out;
  }, [editorPatch, originalForDiff]);
  const marks = editorView === 'patched' ? patchedMarks : findingMarks;
  const firstPatchedLine = patchedMarks[0]?.start ?? null;
  useEffect(() => {
    if (editorView === 'patched' && firstPatchedLine) setScrollTo({ line: firstPatchedLine, nonce: Date.now() });
  }, [editorView, firstPatchedLine]);

  const meta = useMemo(() => {
    const m: Partial<Record<PanelId, string>> = {};
    if (run.findings.length) {
      const crit = run.findings.filter((f) => f.severity === 'critical').length;
      m.detect = `${run.findings.length} ${run.findings.length === 1 ? 'achado' : 'achados'}${crit ? ` · ${crit} ${crit === 1 ? 'crítico' : 'críticos'}` : ''}`;
    } else if (run.stages.detect.status === 'ok') m.detect = 'nenhum achado';
    const nEx = Object.keys(run.explanations).length;
    if (nEx) m.explain = `${nEx} ${nEx === 1 ? 'explicação' : 'explicações'}`;
    if (run.patches.length) m.repair = `${run.patches.length} ${run.patches.length === 1 ? 'tentativa' : 'tentativas'}`;
    const lastIt = run.iteration;
    if (lastIt) {
      const rs = run.oracles.filter((o) => o.iteration === lastIt);
      if (rs.length) {
        const pass = rs.filter((o) => o.status === 'pass').length;
        const fail = rs.find((o) => o.status === 'fail');
        m.reverify = `${pass}/${ORACLES.length} oráculos${fail ? ` · ${ORACLE_LABEL[fail.oracle].toLowerCase()} falhou` : ''}`;
      }
    }
    if (run.verdict) m.laudo = run.verdict === 'reverified' ? `iteração ${acceptedIt} aceita` : 'sem selo';
    return m;
  }, [run, acceptedIt]);

  const badgeEngine: EngineKind | null = run.phase !== 'idle' ? run.engine : engine;
  const badge = (
    <span className="header-badge">
      <EngineBadge engine={badgeEngine} model={null} prefix={run.phase === 'idle' ? 'Motor:' : undefined} />
    </span>
  );

  const engineOptions: Array<{ id: EngineChoice; label: string; disabled?: boolean }> = [
    { id: 'demo', label: 'Simulação', disabled: !scenario },
    { id: 'offline', label: 'Análise local' },
  ];

  const togglePresentation = () => setQuery({ apresentacao: presentation ? null : '1' });

  const selectFinding = (id: string) => {
    const f = findingsById.get(id);
    setSelectedFinding(id);
    setEditorView('original');
    if (f) setScrollTo({ line: f.lineStart, nonce: Date.now() });
  };

  const onSelectPanel = (p: PanelId) => {
    setActive(p);
    if (running) setFollow(false);
    // O editor acompanha o contexto: achados/explicação no original; correção no código corrigido.
    if (p === 'detect' || p === 'explain') setEditorView('original');
    else if (p === 'repair' && editorPatch) setEditorView('patched');
  };

  return (
    <div className={`platform${presentation ? ' is-presenting' : ''}`}>
      {headerSlot ? createPortal(badge, headerSlot) : null}
      <div className="container-wide pf-wrap">
        {/* ---------- Controles ---------- */}
        <section className="card pf-controls" aria-label="Configuração da análise">
          <div className="pf-controls-row">
            <label className="field pf-engine">
              <span>Motor</span>
              <select className="select" value={engine} onChange={(e) => setEngine(e.target.value as EngineChoice)} disabled={running}>
                {engineOptions.map((o) => (
                  <option key={o.id} value={o.id} disabled={o.disabled}>
                    {o.label}
                  </option>
                ))}
              </select>
            </label>
            <div className="pf-actions">
              <label className="switch" title="Fontes maiores, cadência de ~800 ms, Espaço pausa e Enter analisa">
                <input type="checkbox" checked={presentation} onChange={togglePresentation} />
                <span className="track" />
                <span>Modo apresentação</span>
              </label>
              {running ? (
                <>
                  <button type="button" className="btn" onClick={togglePause} aria-pressed={paused}>
                    <Icon name={paused ? 'play' : 'pause'} size={16} /> {paused ? 'Continuar' : 'Pausar'}
                  </button>
                  <button type="button" className="btn btn-danger" onClick={stop}>
                    <Icon name="stop" size={15} /> Parar
                  </button>
                </>
              ) : (
                <button type="button" className="btn btn-primary btn-lg pf-run" onClick={() => void start()} disabled={!canRun}>
                  <Icon name="play" size={16} /> Analisar
                </button>
              )}
            </div>
          </div>
          <div className="pf-engine-note small">
            {engine === 'demo' ? (
              <>
                <Icon name="flask" size={15} />
                <span>Mostra correções ruins sendo barradas até a certa passar.</span>
              </>
            ) : (
              <>
                <Icon name="shield" size={15} />
                <span>Detector e correções automáticas, rodando no seu navegador.</span>
              </>
            )}
            {presentation ? (
              <span className="kbd-hint">
                <kbd>Enter</kbd> analisar · <kbd>Espaço</kbd> pausar/continuar
              </span>
            ) : null}
          </div>
        </section>

        {/* ---------- Escada ---------- */}
        <section className="pf-ladder" aria-label="Progresso da execução">
          <Ladder run={run} meta={meta} active={active} onSelect={onSelectPanel} maxIterations={MAX_IT} />
          {paused ? (
            <div className="paused-pill" role="status">
              <Icon name="pause" size={14} /> Pausado — {presentation ? 'Espaço' : 'Continuar'} para seguir
            </div>
          ) : null}
        </section>

        {/* ---------- Grade principal ---------- */}
        <div className="pf-grid">
          <section className="card pf-editor-card" aria-label="Contrato">
            <div className="card-head pf-editor-head">
              <div className="seg scenario-seg" role="group" aria-label="Cenário">
                {scenarios.map((s) => (
                  <button key={s.id} type="button" aria-pressed={scenarioId === s.id} onClick={() => selectScenario(s.id)} disabled={running} title={`${s.title} — ${s.vulnerabilityClass} (${s.swcId})`}>
                    {shortTitle(s.title)}
                  </button>
                ))}
                <button type="button" aria-pressed={scenarioId === CUSTOM} onClick={() => selectScenario(CUSTOM)} disabled={running}>
                  Meu contrato
                </button>
              </div>
            </div>
            <div className="pf-editor-sub">
              <span className="mono small file-name">
                <Icon name="file" size={14} /> {editorView === 'patched' ? `${runFilename} (corrigido)` : filename}
              </span>
              {scenario ? <span className="chip chip-outline mono">{scenario.swcId}</span> : null}
              {stale ? <span className="chip chip-amber">código alterado desde a análise</span> : null}
              {editorPatch ? (
                <div className="seg seg-sm" role="group" aria-label="Versão exibida" style={{ marginLeft: 'auto' }}>
                  <button type="button" aria-pressed={editorView === 'original'} onClick={() => setEditorView('original')}>
                    Original
                  </button>
                  <button type="button" aria-pressed={editorView === 'patched'} onClick={() => setEditorView('patched')}>
                    Corrigido
                  </button>
                </div>
              ) : null}
            </div>
            <CodeEditor
              value={editorView === 'patched' && editorPatch ? editorPatch.source : source}
              onChange={editorView === 'patched' ? undefined : setSource}
              readOnly={running || editorView === 'patched'}
              marks={marks}
              scrollToLine={scrollTo}
              ariaLabel={`Código de ${filename}`}
            />
            <div className="pf-editor-foot tiny muted">
              <span>{(editorView === 'patched' && editorPatch ? editorPatch.source : source).split('\n').length} linhas · Solidity 0.8.26</span>
              {scenario && source !== scenario.source && editorView === 'original' && !running ? (
                <button type="button" className="linklike" onClick={() => setSource(scenario.source)}>
                  Restaurar original do cenário
                </button>
              ) : null}
            </div>
          </section>

          <section className="pf-panel" id="stage-panel" role="tabpanel" aria-labelledby={`tab-${active}`}>
            {run.phase === 'error' ? (
              <div className="notice notice-red" style={{ marginBottom: 16 }}>
                <Icon name="alert" size={18} />
                <div>
                  <strong>A execução falhou.</strong> {run.error}
                </div>
              </div>
            ) : null}
            {run.phase === 'aborted' ? (
              <div className="notice notice-amber" style={{ marginBottom: 16 }}>
                <Icon name="stop" size={16} /> Execução interrompida. Os resultados abaixo são parciais.
              </div>
            ) : null}

            {run.phase === 'idle' ? (
              <IdlePanel scenarioTitle={scenario?.title} vuln={scenario ? `${scenario.vulnerabilityClass} · ${scenario.swcId}` : null} canRun={canRun} onRun={() => void start()} />
            ) : (
              <>
                <div className="panel-title">
                  <h2>{active === 'laudo' ? 'Laudo de Reverificação' : STAGE_LABEL[active as Stage]}</h2>
                  {running && !follow ? (
                    <button type="button" className="btn btn-sm" onClick={() => setFollow(true)}>
                      <Icon name="arrow-right" size={14} /> Seguir a execução
                    </button>
                  ) : null}
                </div>

                {active === 'detect' ? (
                  <div className="stack">
                    {run.findings.length === 0 ? (
                      <EmptyState running={run.stages.detect.status === 'running'} text={run.stages.detect.status === 'ok' ? 'Nenhuma vulnerabilidade conhecida encontrada pelos detectores.' : 'Procurando vulnerabilidades…'} />
                    ) : (
                      <div className="findings">
                        {run.findings.map((f) => (
                          <FindingCard key={f.id} finding={f} selected={selectedFinding === f.id} highlighted={editorView === 'original'} onSelect={() => selectFinding(f.id)} />
                        ))}
                      </div>
                    )}
                    <StageLogs logs={run.logs.filter((l) => l.stage === 'detect')} />
                  </div>
                ) : null}

                {active === 'explain' ? (
                  <div className="stack">
                    {Object.keys(run.explanations).length === 0 ? (
                      <EmptyState running={run.stages.explain.status === 'running'} text={run.stages.explain.status === 'idle' ? 'A explicação começa após a detecção.' : 'Gerando explicação…'} />
                    ) : (
                      Object.entries(run.explanations).map(([fid, ex]) => <ExplanationCard key={fid} finding={findingsById.get(fid)} explanation={ex} />)
                    )}
                  </div>
                ) : null}

                {active === 'repair' ? (
                  <div className="stack">
                    {!shownPatch ? (
                      <EmptyState running={run.stages.repair.status === 'running'} text={run.stages.repair.status === 'idle' ? 'A correção começa após a explicação.' : 'Gerando correção…'} />
                    ) : (
                      <>
                        <div className="patch-bar">
                          {patchesSorted.length > 1 ? (
                            <div className="seg" role="group" aria-label="Iteração">
                              {patchesSorted.map((p) => (
                                <button key={p.iteration} type="button" aria-pressed={shownPatch.iteration === p.iteration} onClick={() => setPatchView(p.iteration)}>
                                  Iteração {p.iteration}
                                  {acceptedIt === p.iteration ? ' ✓' : ''}
                                </button>
                              ))}
                            </div>
                          ) : (
                            <span className="chip">Iteração {shownPatch.iteration}</span>
                          )}
                          <span className={`chip ${shownPatch.generator === 'llm' ? 'chip-teal' : shownPatch.generator === 'candidate' ? 'chip-amber' : 'chip-gray'}`}>
                            {shownPatch.generator === 'llm' ? 'gerado pela IA' : shownPatch.generator === 'candidate' ? 'proposta simulada da IA' : 'correção automática'}
                          </span>
                        </div>
                        <p className="rationale">
                          <Rich text={shownPatch.rationale} />
                        </p>
                        <DiffViewer original={originalForDiff} patched={shownPatch.source} diffText={shownPatch.diff} filename={runFilename} />
                      </>
                    )}
                  </div>
                ) : null}

                {active === 'reverify' ? (
                  <div className="stack">
                    {run.verdict ? <VerdictBanner verdict={run.verdict} onLaudo={() => setActive('laudo')} /> : null}
                    <AttackPanel
                      original={originalExploit}
                      patched={lastPatchedExploit}
                      waitingText={run.report && !run.report.coverage.exploitHarness ? 'Sem cenário de ataque para este contrato: a cobertura de exploit é parcial.' : undefined}
                    />
                    <OraclesTable oracles={run.oracles} patches={patchesSorted} scenario={scenarios.find((s) => s.id === run.scenarioId)} reverifyRunning={run.stages.reverify.status === 'running'} accepted={acceptedIt} maxIterations={MAX_IT} />
                  </div>
                ) : null}

                {active === 'laudo' ? (
                  <LaudoPanel
                    report={reportNow}
                    running={running}
                    onReview={doReview}
                    onHtml={downloadLaudoHtml}
                    onJson={downloadLaudoJson}
                    onPreview={() => reportNow && setPreview(renderReportHtml(reportNow))}
                  />
                ) : null}

                {run.logs.length ? (
                  <details className="run-log">
                    <summary>
                      Registro da execução <span className="muted">({run.logs.length})</span>
                    </summary>
                    <StageLogs logs={run.logs} />
                  </details>
                ) : null}

                {active !== 'laudo' && run.phase === 'done' ? (
                  <div className="next-step">
                    <span className="small muted">Execução concluída{run.events.length ? ` · ${run.events.length} eventos` : ''}.</span>
                    <button type="button" className="btn btn-sm btn-primary" onClick={() => setActive('laudo')}>
                      <Icon name="file" size={15} /> Revisão humana e laudo
                    </button>
                  </div>
                ) : null}
              </>
            )}
          </section>
        </div>
      </div>

      {preview ? (
        <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Pré-visualização do laudo" onClick={(e) => e.target === e.currentTarget && setPreview(null)} onKeyDown={(e) => e.key === 'Escape' && setPreview(null)}>
          <div className="modal">
            <div className="card-head">
              <Icon name="file" size={18} />
              <h3>Laudo de Reverificação (HTML autocontido)</h3>
              <span className="spacer" />
              <button type="button" className="btn btn-sm" onClick={downloadLaudoHtml}>
                <Icon name="download" size={15} /> Baixar
              </button>
              <button type="button" className="btn btn-sm btn-ghost" onClick={() => setPreview(null)} autoFocus>
                <Icon name="x" size={15} /> Fechar
              </button>
            </div>
            <iframe title="Laudo de Reverificação" srcDoc={preview} sandbox="allow-same-origin" />
          </div>
        </div>
      ) : null}
    </div>
  );
}

function EmptyState({ running, text }: { running: boolean; text: string }) {
  return (
    <div className="empty">
      {running ? <span className="spinner" /> : <Icon name="info" size={18} />}
      <span>{text}</span>
    </div>
  );
}

function StageLogs({ logs }: { logs: Array<{ level: string; message: string }> }) {
  if (!logs.length) return null;
  return (
    <ul className="logs" aria-label="Registro">
      {logs.map((l, i) => (
        <li key={i} className={`log-${l.level}`}>
          <Icon name={l.level === 'warn' ? 'alert' : l.level === 'error' ? 'x' : 'info'} size={14} />
          <span>{l.message}</span>
        </li>
      ))}
    </ul>
  );
}

function VerdictBanner({ verdict, onLaudo }: { verdict: Verdict; onLaudo: () => void }) {
  const ok = verdict === 'reverified';
  return (
    <div className={`verdict-banner ${ok ? 'vb-ok' : verdict === 'not_reverified' ? 'vb-fail' : 'vb-warn'}`}>
      <Seal verdict={verdict} size="lg" />
      <button type="button" className="btn btn-sm vb-btn" onClick={onLaudo}>
        Revisão humana e laudo <Icon name="arrow-right" size={14} />
      </button>
    </div>
  );
}

function IdlePanel({ scenarioTitle, vuln, canRun, onRun }: { scenarioTitle?: string; vuln: string | null; canRun: boolean; onRun: () => void }) {
  return (
    <div className="idle">
      <div className="card card-pad idle-scenario">
        <h2>{scenarioTitle ?? 'Seu contrato'}</h2>
        {vuln ? <span className="chip chip-red" style={{ marginBottom: 12 }}>{vuln}</span> : <p>Cole o código no editor.</p>}
        <button type="button" className="btn btn-primary btn-lg" onClick={onRun} disabled={!canRun}>
          <Icon name="play" size={16} /> Analisar
        </button>
      </div>
    </div>
  );
}

function LaudoPanel({
  report,
  running,
  onReview,
  onHtml,
  onJson,
  onPreview,
}: {
  report: Report | null;
  running: boolean;
  onReview: (r: { auditor: string; decision: 'approved' | 'rejected'; notes?: string }) => void;
  onHtml: () => void;
  onJson: () => void;
  onPreview: () => void;
}) {
  if (!report) {
    return <EmptyState running={running} text={running ? 'O laudo é emitido ao fim da execução.' : 'Rode uma análise para emitir o laudo.'} />;
  }
  const hr = report.humanReview;
  const sev = report.findings.reduce<Record<string, number>>((acc, f) => ((acc[f.severity] = (acc[f.severity] ?? 0) + 1), acc), {});
  return (
    <div className="stack">
      <div className="card card-pad laudo-top">
        <Seal verdict={report.verdict} review={hr.status} />
        <div className="laudo-actions">
          <button type="button" className="btn btn-primary" onClick={onHtml}>
            <Icon name="download" size={16} /> Baixar laudo (HTML)
          </button>
          <button type="button" className="btn" onClick={onJson}>
            <Icon name="download" size={16} /> Laudo (JSON)
          </button>
          <button type="button" className="btn" onClick={onPreview}>
            <Icon name="eye" size={16} /> Visualizar
          </button>
        </div>
      </div>
      <div className="laudo-grid">
        <section className="card">
          <div className="card-head">
            <Icon name="user" size={18} />
            <h3>Revisão humana</h3>
            <span className={`chip spacer ${hr.status === 'approved' ? 'chip-teal' : hr.status === 'rejected' ? 'chip-red' : 'chip-amber'}`}>
              {hr.status === 'approved' ? 'aprovado' : hr.status === 'rejected' ? 'rejeitado' : 'pendente'}
            </span>
          </div>
          <div className="card-body">
            <ReviewForm report={report} onSubmit={onReview} />
          </div>
        </section>
        <section className="card">
          <div className="card-head">
            <Icon name="file" size={18} />
            <h3>Resumo do laudo</h3>
          </div>
          <dl className="kv">
            <dt>Contrato</dt>
            <dd className="mono">{report.contract.filename}</dd>
            <dt>Veredito</dt>
            <dd>{VERDICT_LABEL[report.verdict]}</dd>
            <dt>Motor</dt>
            <dd>{engineLabel(report.engine, report.model)}</dd>
            <dt>Achados</dt>
            <dd>
              {report.findings.length === 0
                ? 'nenhum'
                : Object.entries(sev)
                    .map(([k, v]) => `${v} ${SEVERITY_LABEL[k as keyof typeof SEVERITY_LABEL].toLowerCase()}`)
                    .join(', ')}
            </dd>
            <dt>Iterações</dt>
            <dd>{report.iterations}</dd>
            <dt>Cobertura</dt>
            <dd>
              {report.coverage.exploitHarness && report.coverage.regressionHarness ? 'completa (exploit + regressão)' : `parcial (${[!report.coverage.exploitHarness && 'sem exploit', !report.coverage.regressionHarness && 'sem regressão'].filter(Boolean).join(', ')})`}
            </dd>
            <dt>SHA-256 original</dt>
            <dd className="mono hash" title={report.contract.sha256Original}>
              {report.contract.sha256Original}
            </dd>
            <dt>SHA-256 corrigido</dt>
            <dd className="mono hash" title={report.contract.sha256Patched ?? ''}>
              {report.contract.sha256Patched ?? '—'}
            </dd>
            <dt>Emitido em</dt>
            <dd>{fmtDateTime(report.createdAt)}</dd>
            <dt>Ferramenta</dt>
            <dd>
              {report.tool.name} {report.tool.version}
            </dd>
          </dl>
        </section>
      </div>
    </div>
  );
}
