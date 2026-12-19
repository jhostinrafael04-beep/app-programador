import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import JSZip from 'jszip';
import {
  AlertTriangle,
  Archive,
  ArrowRight,
  Check,
  CheckCircle2,
  Copy,
  Download,
  FileCode2,
  FileText,
  FolderArchive,
  Info,
  Sparkles,
  Wand2,
  Zap,
} from 'lucide-react';
import { generateAppApi, optimizeCodeApi, postVaultMessageApi } from '../api';
import type { CodeOptimizationResult, GeneratedAppResult, GeneratedFile } from '../types';
import { analyzeCodeLocally, computeLineDiff } from '../utils/codeDiagnostics';

interface CodeStudioViewProps {
  activeCode: string;
  activeLanguage: string;
  activeFileName: string;
  onCodeChange: (code: string) => void;
  onLanguageChange: (lang: string) => void;
  onFileNameChange: (name: string) => void;
  onSendToDocs: () => void;
  onActivity: (msg: string) => void;
}

const LANGUAGES = ['typescript', 'javascript', 'python', 'rust', 'go', 'sql', 'csharp'];

const APP_PRESETS = [
  {
    label: 'API REST + Clean Arch',
    stack: 'TypeScript + Express + Zod',
    prompt: 'API REST modular siguiendo Clean Architecture con validación estricta, manejo centralizado de errores, limitador de tasa y pruebas unitarias.',
  },
  {
    label: 'Motor de colas resiliente',
    stack: 'TypeScript + Node.js',
    prompt: 'Servicio de colas de tareas distribuidas con reintentos exponenciales, idempotencia, dead-letter queue y observabilidad estructurada.',
  },
  {
    label: 'CLI de automatización',
    stack: 'Node.js + TypeScript',
    prompt: 'Herramienta CLI extensible con subcomandos, validación de argumentos, salida coloreada y pruebas de integración.',
  },
  {
    label: 'Dashboard analítico',
    stack: 'React + TypeScript + Tailwind',
    prompt: 'Interfaz de monitoreo de servicios con métricas en tiempo real, filtros combinados, alertas configurables y manejo de estados de error.',
  },
];

export function CodeStudioView({
  activeCode,
  activeLanguage,
  activeFileName,
  onCodeChange,
  onLanguageChange,
  onFileNameChange,
  onSendToDocs,
  onActivity,
}: CodeStudioViewProps) {
  const [mode, setMode] = useState<'optimizer' | 'generator'>('optimizer');

  // Optimizer state
  const [focus, setFocus] = useState('Rendimiento algorítmico, seguridad y mantenibilidad');
  const [autoOptimize, setAutoOptimize] = useState(false);
  const [outputView, setOutputView] = useState<'code' | 'diff'>('code');
  const [showDiagnostics, setShowDiagnostics] = useState(true);
  const [optimizing, setOptimizing] = useState(false);
  const [optResult, setOptResult] = useState<CodeOptimizationResult | null>(null);
  const [optError, setOptError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [archiving, setArchiving] = useState(false);
  const [archiveNotice, setArchiveNotice] = useState<string | null>(null);
  const lastAutoOptimizedRef = useRef<string>('');

  // Generator state
  const [appPrompt, setAppPrompt] = useState('');
  const [stack, setStack] = useState('TypeScript + React + Node.js');
  const [generating, setGenerating] = useState(false);
  const [generatedApp, setGeneratedApp] = useState<GeneratedAppResult | null>(null);
  const [genError, setGenError] = useState<string | null>(null);
  const [selectedFileIdx, setSelectedFileIdx] = useState(0);
  const [zipping, setZipping] = useState(false);

  // Instant zero-latency local diagnostics while typing
  const metrics = useMemo(
    () => analyzeCodeLocally(activeCode, activeLanguage),
    [activeCode, activeLanguage]
  );

  const diffLines = useMemo(() => {
    if (!optResult) return [];
    return computeLineDiff(activeCode, optResult.optimizedCode);
  }, [activeCode, optResult]);

  const diffStats = useMemo(() => {
    let added = 0;
    let removed = 0;
    for (const line of diffLines) {
      if (line.kind === 'add') added += 1;
      if (line.kind === 'remove') removed += 1;
    }
    return { added, removed };
  }, [diffLines]);

  const runOptimization = useCallback(async (sourceCode: string) => {
    if (!sourceCode.trim()) return;
    setOptError(null);
    setArchiveNotice(null);
    setOptimizing(true);
    try {
      const result = await optimizeCodeApi(sourceCode, activeLanguage, focus);
      setOptResult(result);
      lastAutoOptimizedRef.current = sourceCode;
      onActivity(`Optimización completada: ${result.complexityBefore} → ${result.complexityAfter}`);
    } catch (err) {
      setOptError(err instanceof Error ? err.message : 'No se pudo optimizar el código.');
    } finally {
      setOptimizing(false);
    }
  }, [activeLanguage, focus, onActivity]);

  // Debounced real-time optimization when toggle is enabled
  useEffect(() => {
    if (!autoOptimize || mode !== 'optimizer') return;
    if (!activeCode.trim() || activeCode === lastAutoOptimizedRef.current) return;
    const timer = window.setTimeout(() => {
      void runOptimization(activeCode);
    }, 2200);
    return () => window.clearTimeout(timer);
  }, [activeCode, autoOptimize, mode, runOptimization]);

  const handleApplyOptimized = () => {
    if (!optResult) return;
    lastAutoOptimizedRef.current = optResult.optimizedCode;
    onCodeChange(optResult.optimizedCode);
    onActivity('Código optimizado aplicado al editor activo.');
  };

  const handleArchiveOptimization = async () => {
    if (!optResult) return;
    setArchiving(true);
    setArchiveNotice(null);
    setOptError(null);
    try {
      const summaryBody = [
        `Archivo: ${activeFileName} (${activeLanguage})`,
        `Complejidad: ${optResult.complexityBefore} → ${optResult.complexityAfter}`,
        `Resumen: ${optResult.summary}`,
        '',
        'Mejoras aplicadas:',
        ...optResult.improvements.map((i) => `- [${i.category}] ${i.title}: ${i.detail}`),
      ].join('\n');
      await postVaultMessageApi(`Optimización: ${activeFileName}`, summaryBody);
      setArchiveNotice('Informe guardado y cifrado en .panal/mensajes.dat.');
      onActivity(`Informe de optimización de ${activeFileName} archivado en Panalcore.`);
    } catch (err) {
      setOptError(err instanceof Error ? err.message : 'No se pudo archivar en .panal/mensajes.dat.');
    } finally {
      setArchiving(false);
    }
  };

  const handleGenerateApp = async () => {
    if (!appPrompt.trim()) {
      setGenError('Describe qué aplicación quieres construir.');
      return;
    }
    setGenError(null);
    setArchiveNotice(null);
    setGenerating(true);
    try {
      const result = await generateAppApi(appPrompt.trim(), stack);
      setGeneratedApp(result);
      setSelectedFileIdx(0);
      onActivity(`Aplicación "${result.appName}" generada (${result.files.length} archivos).`);
    } catch (err) {
      setGenError(err instanceof Error ? err.message : 'No se pudo generar la aplicación.');
    } finally {
      setGenerating(false);
    }
  };

  const handleDownloadProjectZip = async () => {
    if (!generatedApp) return;
    setZipping(true);
    try {
      const zip = new JSZip();
      const folderName = generatedApp.appName
        .toLowerCase()
        .replace(/[^a-z0-9-_]+/g, '-')
        .replace(/^-|-$/g, '') || 'panal-app';
      const root = zip.folder(folderName);
      if (root) {
        for (const file of generatedApp.files) {
          root.file(file.path.replace(/^\/+/, ''), file.content);
        }
        root.file(
          'ARQUITECTURA.md',
          [
            `# ${generatedApp.appName}`,
            '',
            generatedApp.summary,
            '',
            `## Stack`,
            ...generatedApp.stack.map((s) => `- ${s}`),
            '',
            `## Notas de arquitectura`,
            ...generatedApp.architectureNotes.map((n) => `- ${n}`),
          ].join('\n')
        );
      }
      const blob = await zip.generateAsync({ type: 'blob' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${folderName}.zip`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      onActivity(`Proyecto "${generatedApp.appName}" exportado en ${folderName}.zip.`);
    } catch (err) {
      setGenError(err instanceof Error ? err.message : 'Error generando el archivo ZIP.');
    } finally {
      setZipping(false);
    }
  };

  const handleArchiveGeneratedApp = async () => {
    if (!generatedApp) return;
    setArchiving(true);
    setGenError(null);
    setArchiveNotice(null);
    try {
      const body = [
        `Proyecto: ${generatedApp.appName}`,
        `Stack: ${generatedApp.stack.join(', ')}`,
        `Resumen: ${generatedApp.summary}`,
        '',
        'Archivos generados:',
        ...generatedApp.files.map((f) => `- ${f.path}: ${f.description}`),
        '',
        'Notas de arquitectura:',
        ...generatedApp.architectureNotes.map((n) => `- ${n}`),
      ].join('\n');
      await postVaultMessageApi(`Blueprint: ${generatedApp.appName}`, body);
      setArchiveNotice('Blueprint archivado y cifrado en .panal/mensajes.dat.');
      onActivity(`Blueprint "${generatedApp.appName}" archivado en Panalcore.`);
    } catch (err) {
      setGenError(err instanceof Error ? err.message : 'No se pudo archivar el blueprint.');
    } finally {
      setArchiving(false);
    }
  };

  const loadGeneratedIntoEditor = (file: GeneratedFile) => {
    onFileNameChange(file.path.split('/').pop() || file.path);
    onLanguageChange(file.language.toLowerCase());
    onCodeChange(file.content);
    setMode('optimizer');
  };

  const downloadFile = (name: string, content: string) => {
    const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  const copyText = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      // ignore
    }
  };

  const selectedGenFile = generatedApp?.files[selectedFileIdx] ?? null;
  const scoreColor =
    metrics.score >= 85
      ? 'text-[#3FB950]'
      : metrics.score >= 65
        ? 'text-[#F59E0B]'
        : 'text-[#F85149]';

  return (
    <div className="p-6 lg:p-8 space-y-6 max-w-[1460px]">
      {/* Mode Switch Toolbar */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-5 border-b border-white/8">
        <div>
          <h1 className="font-display text-2xl font-semibold text-[#F8FAFC] text-balance">
            Estudio de código
          </h1>
          <p className="text-sm text-[#94A3B8] mt-1">
            Diagnóstico en vivo, optimización con diff visual y generador de aplicaciones descargables en ZIP, conectado a <code className="font-mono text-[#FDE68A]">.panal/</code>.
          </p>
        </div>
        <div className="inline-flex items-center p-1 rounded-lg bg-[#11161D] border border-white/8 shrink-0">
          <button
            type="button"
            onClick={() => {
              setMode('optimizer');
              setArchiveNotice(null);
            }}
            className={`px-3.5 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
              mode === 'optimizer'
                ? 'bg-[#38BDF8] text-[#0A0E14] font-semibold'
                : 'text-[#94A3B8] hover:text-[#F8FAFC]'
            }`}
          >
            Editor y optimizador
          </button>
          <button
            type="button"
            onClick={() => {
              setMode('generator');
              setArchiveNotice(null);
            }}
            className={`px-3.5 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
              mode === 'generator'
                ? 'bg-[#38BDF8] text-[#0A0E14] font-semibold'
                : 'text-[#94A3B8] hover:text-[#F8FAFC]'
            }`}
          >
            Crear aplicación
          </button>
        </div>
      </div>

      {archiveNotice && (
        <div className="p-3 rounded-lg border border-[#3FB950]/40 bg-[#3FB950]/10 text-xs text-[#7EE787] flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{archiveNotice}</span>
        </div>
      )}

      {mode === 'optimizer' ? (
        <div className="space-y-4">
          {/* Controls bar */}
          <div className="flex flex-wrap items-center gap-2.5">
            <input
              type="text"
              value={activeFileName}
              onChange={(e) => onFileNameChange(e.target.value)}
              aria-label="Nombre de archivo"
              className="h-9 px-3 rounded-lg bg-[#11161D] border border-white/10 font-mono text-xs text-[#F8FAFC] w-44 focus:outline-none focus:border-[#38BDF8]"
            />
            <select
              value={activeLanguage}
              onChange={(e) => onLanguageChange(e.target.value)}
              aria-label="Lenguaje de programación"
              className="h-9 px-3 rounded-lg bg-[#11161D] border border-white/10 text-xs text-[#E6EDF3] focus:outline-none focus:border-[#38BDF8]"
            >
              {LANGUAGES.map((lang) => (
                <option key={lang} value={lang}>
                  {lang}
                </option>
              ))}
            </select>
            <input
              type="text"
              value={focus}
              onChange={(e) => setFocus(e.target.value)}
              placeholder="Prioridad de optimización..."
              className="flex-1 min-w-[200px] h-9 px-3 rounded-lg bg-[#11161D] border border-white/10 text-xs text-[#E6EDF3] placeholder:text-[#64748B] focus:outline-none focus:border-[#38BDF8]"
            />
            <label className="h-9 px-3 rounded-lg border border-white/10 bg-[#11161D] inline-flex items-center gap-2 text-xs text-[#CBD5E1] cursor-pointer whitespace-nowrap select-none">
              <input
                type="checkbox"
                checked={autoOptimize}
                onChange={(e) => setAutoOptimize(e.target.checked)}
                className="accent-[#38BDF8]"
              />
              <Zap className={`w-3.5 h-3.5 ${autoOptimize ? 'text-[#38BDF8]' : 'text-[#6E7681]'}`} />
              <span>En vivo</span>
            </label>
            <button
              type="button"
              onClick={onSendToDocs}
              className="h-9 px-3 rounded-lg border border-white/12 text-xs font-medium text-[#CBD5E1] hover:bg-white/[0.05] inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
            >
              <FileText className="w-3.5 h-3.5" />
              <span>Documentar</span>
            </button>
            <button
              type="button"
              onClick={() => void runOptimization(activeCode)}
              disabled={optimizing}
              className="h-9 px-4 rounded-lg bg-[#38BDF8] hover:bg-[#7DD3FC] disabled:opacity-55 text-[#0A0E14] text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
            >
              <Wand2 className="w-3.5 h-3.5" />
              <span>{optimizing ? 'Optimizando...' : 'Optimizar ahora'}</span>
            </button>
          </div>

          {/* Live local telemetry strip */}
          <div className="rounded-lg border border-white/8 bg-[#0F151D] px-4 py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="flex flex-wrap items-center gap-5 tabular-nums">
              <span>
                Salud estática:{' '}
                <strong className={`font-mono ${scoreColor}`}>{metrics.score}/100</strong>
              </span>
              <span className="text-[#94A3B8]">
                Complejidad: <strong className="font-mono text-[#E6EDF3]">{metrics.complexity}</strong>
              </span>
              <span className="text-[#94A3B8]">
                Anidamiento: <strong className="font-mono text-[#E6EDF3]">{metrics.maxNesting}</strong>
              </span>
              <span className="text-[#94A3B8]">
                Líneas: <strong className="font-mono text-[#E6EDF3]">{metrics.lines}</strong>
              </span>
            </div>
            <button
              type="button"
              onClick={() => setShowDiagnostics((v) => !v)}
              className="text-xs text-[#94A3B8] hover:text-[#F8FAFC] cursor-pointer whitespace-nowrap"
            >
              {metrics.diagnostics.length === 0
                ? 'Sin alertas locales'
                : `${metrics.diagnostics.length} alerta(s) · ${showDiagnostics ? 'Ocultar' : 'Ver'}`}
            </button>
          </div>

          {showDiagnostics && metrics.diagnostics.length > 0 && (
            <div className="rounded-lg border border-white/8 bg-[#0D1117] divide-y divide-white/6">
              {metrics.diagnostics.map((d) => (
                <div key={d.id} className="px-4 py-2 flex items-start gap-2.5 text-xs">
                  {d.severity === 'error' ? (
                    <AlertTriangle className="w-3.5 h-3.5 text-[#F85149] shrink-0 mt-0.5" />
                  ) : d.severity === 'warn' ? (
                    <AlertTriangle className="w-3.5 h-3.5 text-[#F59E0B] shrink-0 mt-0.5" />
                  ) : (
                    <Info className="w-3.5 h-3.5 text-[#38BDF8] shrink-0 mt-0.5" />
                  )}
                  <span className="font-mono text-[#8B949E] shrink-0 w-16">
                    {d.line ? `L${d.line}` : 'Global'}
                  </span>
                  <span className="text-[#CBD5E1] font-medium shrink-0 w-24">{d.category}</span>
                  <span className="text-[#94A3B8]">{d.message}</span>
                </div>
              ))}
            </div>
          )}

          {optError && (
            <div className="p-3.5 rounded-lg border border-[#F85149]/40 bg-[#F85149]/10 text-sm text-[#FFA198]">
              {optError}
            </div>
          )}

          {/* Split Editor */}
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-5">
            <div className="rounded-xl bg-[#0D1117] border border-white/10 flex flex-col min-h-[430px]">
              <div className="flex items-center justify-between px-4 py-2.5 border-b border-white/8 bg-[#11161D] rounded-t-xl">
                <span className="font-mono text-xs text-[#CBD5E1]">{activeFileName}</span>
                <span className="text-xs text-[#8B949E] tabular-nums">
                  {metrics.lines} líneas · {metrics.characters} caracteres
                </span>
              </div>
              <textarea
                value={activeCode}
                onChange={(e) => onCodeChange(e.target.value)}
                spellCheck={false}
                className="flex-1 w-full p-4 bg-transparent font-mono text-[13px] leading-relaxed text-[#E6EDF3] resize-none focus:outline-none min-h-[380px]"
              />
            </div>

            <div className="rounded-xl bg-[#0D1117] border border-white/10 flex flex-col min-h-[430px]">
              <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2 border-b border-white/8 bg-[#11161D] rounded-t-xl">
                <div className="flex items-center gap-3">
                  <span className="text-xs font-medium text-[#CBD5E1]">Resultado optimizado</span>
                  {optResult && (
                    <div className="inline-flex rounded bg-[#0A0E14] p-0.5 border border-white/8">
                      <button
                        type="button"
                        onClick={() => setOutputView('code')}
                        className={`px-2 py-0.5 rounded text-[11px] cursor-pointer ${
                          outputView === 'code'
                            ? 'bg-white/12 text-[#F8FAFC]'
                            : 'text-[#8B949E] hover:text-[#CBD5E1]'
                        }`}
                      >
                        Código
                      </button>
                      <button
                        type="button"
                        onClick={() => setOutputView('diff')}
                        className={`px-2 py-0.5 rounded text-[11px] cursor-pointer ${
                          outputView === 'diff'
                            ? 'bg-white/12 text-[#F8FAFC]'
                            : 'text-[#8B949E] hover:text-[#CBD5E1]'
                        }`}
                      >
                        Diff (+{diffStats.added}/-{diffStats.removed})
                      </button>
                    </div>
                  )}
                </div>

                {optResult ? (
                  <div className="flex items-center gap-3">
                    <button
                      type="button"
                      onClick={() => copyText(optResult.optimizedCode)}
                      className="inline-flex items-center gap-1 text-xs text-[#94A3B8] hover:text-[#F8FAFC] cursor-pointer"
                    >
                      {copied ? <Check className="w-3.5 h-3.5 text-[#3FB950]" /> : <Copy className="w-3.5 h-3.5" />}
                      <span>{copied ? 'Copiado' : 'Copiar'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleArchiveOptimization}
                      disabled={archiving}
                      className="inline-flex items-center gap-1 text-xs text-[#FDE68A] hover:text-[#E5A00D] disabled:opacity-50 cursor-pointer"
                    >
                      <Archive className="w-3.5 h-3.5" />
                      <span>Archivar .panal</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleApplyOptimized}
                      className="text-xs font-semibold text-[#38BDF8] hover:text-[#7DD3FC] cursor-pointer"
                    >
                      Aplicar
                    </button>
                  </div>
                ) : (
                  <span className="text-xs text-[#6E7681]">
                    {autoOptimize ? 'Modo en vivo activo' : 'Esperando análisis'}
                  </span>
                )}
              </div>

              {optResult ? (
                outputView === 'code' ? (
                  <pre className="flex-1 p-4 overflow-auto font-mono text-[13px] leading-relaxed text-[#E6EDF3] max-h-[400px]">
                    <code>{optResult.optimizedCode}</code>
                  </pre>
                ) : (
                  <div className="flex-1 overflow-auto font-mono text-[12px] leading-6 max-h-[400px] py-1">
                    {diffLines.map((line, idx) => (
                      <div
                        key={idx}
                        className={`px-3 flex gap-3 whitespace-pre ${
                          line.kind === 'add'
                            ? 'bg-[#3FB950]/12 text-[#7EE787]'
                            : line.kind === 'remove'
                              ? 'bg-[#F85149]/12 text-[#FFA198]'
                              : 'text-[#8B949E]'
                        }`}
                      >
                        <span className="w-6 text-right select-none opacity-60 shrink-0 tabular-nums">
                          {line.oldNum ?? ''}
                        </span>
                        <span className="w-6 text-right select-none opacity-60 shrink-0 tabular-nums">
                          {line.newNum ?? ''}
                        </span>
                        <span className="w-3 select-none shrink-0">
                          {line.kind === 'add' ? '+' : line.kind === 'remove' ? '-' : ' '}
                        </span>
                        <span>{line.text || ' '}</span>
                      </div>
                    ))}
                  </div>
                )
              ) : (
                <div className="flex-1 flex flex-col items-center justify-center p-8 text-center">
                  <Wand2 className="w-8 h-8 text-[#475569] mb-3" />
                  <p className="text-sm text-[#94A3B8] max-w-xs">
                    Pulsa <strong className="text-[#E6EDF3]">Optimizar ahora</strong> o activa <strong className="text-[#E6EDF3]">En vivo</strong> para recibir refactorización, diff línea por línea y mejoras de seguridad.
                  </p>
                </div>
              )}
            </div>
          </div>

          {optResult && (
            <div className="pt-5 border-t border-white/8 space-y-4">
              <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
                <p className="text-sm text-[#CBD5E1] max-w-3xl">{optResult.summary}</p>
                <div className="flex items-center gap-2 text-xs font-mono shrink-0 text-[#94A3B8]">
                  <span>Antes: {optResult.complexityBefore}</span>
                  <ArrowRight className="w-3.5 h-3.5 text-[#38BDF8]" />
                  <span className="text-[#3FB950]">Después: {optResult.complexityAfter}</span>
                </div>
              </div>

              <div className="overflow-x-auto rounded-lg border border-white/10">
                <table className="w-full text-left border-collapse text-sm">
                  <thead className="bg-[#11161D] border-b border-white/8 text-xs text-[#8B949E]">
                    <tr>
                      <th className="px-4 py-2.5 font-medium w-36">Categoría</th>
                      <th className="px-4 py-2.5 font-medium w-64">Mejora</th>
                      <th className="px-4 py-2.5 font-medium">Impacto técnico</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/8">
                    {optResult.improvements.map((imp, idx) => (
                      <tr key={idx} className="hover:bg-white/[0.02]">
                        <td className="px-4 py-2.5 text-xs font-medium text-[#38BDF8]">{imp.category}</td>
                        <td className="px-4 py-2.5 text-[#F1F5F9] font-medium">{imp.title}</td>
                        <td className="px-4 py-2.5 text-[#94A3B8]">{imp.detail}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      ) : (
        <div className="space-y-6">
          <div className="rounded-xl bg-[#11161D] border border-white/10 p-5 space-y-4">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs text-[#8B949E] mr-1">Plantillas rápidas:</span>
              {APP_PRESETS.map((p) => (
                <button
                  key={p.label}
                  type="button"
                  onClick={() => {
                    setAppPrompt(p.prompt);
                    setStack(p.stack);
                  }}
                  className="px-3 py-1 rounded-md border border-white/10 text-xs text-[#CBD5E1] hover:bg-white/[0.06] cursor-pointer whitespace-nowrap"
                >
                  {p.label}
                </button>
              ))}
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-4 gap-4">
              <div className="lg:col-span-3">
                <label className="block text-xs font-medium text-[#CBD5E1] mb-1.5">
                  Describe la aplicación o módulo que deseas construir
                </label>
                <textarea
                  rows={3}
                  value={appPrompt}
                  onChange={(e) => setAppPrompt(e.target.value)}
                  placeholder="Ej: Un servicio de colas de tareas distribuidas con reintentos exponenciales, idempotencia, API REST tipada y pruebas unitarias."
                  className="w-full p-3 rounded-lg bg-[#0B0F14] border border-white/12 text-sm text-[#F8FAFC] placeholder:text-[#64748B] focus:outline-none focus:border-[#38BDF8]"
                />
              </div>
              <div className="flex flex-col justify-between gap-3">
                <div>
                  <label className="block text-xs font-medium text-[#CBD5E1] mb-1.5">
                    Stack tecnológico
                  </label>
                  <input
                    type="text"
                    value={stack}
                    onChange={(e) => setStack(e.target.value)}
                    className="w-full h-10 px-3 rounded-lg bg-[#0B0F14] border border-white/12 text-xs text-[#E6EDF3] focus:outline-none focus:border-[#38BDF8]"
                  />
                </div>
                <button
                  type="button"
                  onClick={handleGenerateApp}
                  disabled={generating}
                  className="h-10 rounded-lg bg-[#38BDF8] hover:bg-[#7DD3FC] disabled:opacity-55 text-[#0A0E14] text-sm font-semibold inline-flex items-center justify-center gap-2 cursor-pointer"
                >
                  <Sparkles className="w-4 h-4" />
                  <span>{generating ? 'Generando...' : 'Generar aplicación'}</span>
                </button>
              </div>
            </div>
            {genError && <p className="text-sm text-[#FFA198]">{genError}</p>}
          </div>

          {generatedApp ? (
            <div className="space-y-5">
              <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 pb-4 border-b border-white/8">
                <div>
                  <h2 className="font-display text-xl font-semibold text-[#F8FAFC]">
                    {generatedApp.appName}
                  </h2>
                  <p className="text-sm text-[#94A3B8] mt-1">{generatedApp.summary}</p>
                  <p className="text-xs text-[#6E7681] mt-1">{generatedApp.stack.join(' · ')}</p>
                </div>
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={handleArchiveGeneratedApp}
                    disabled={archiving}
                    className="h-9 px-3.5 rounded-lg border border-[#D97706]/40 bg-[#D97706]/12 hover:bg-[#D97706]/20 text-xs font-medium text-[#FDE68A] inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Archive className="w-3.5 h-3.5" />
                    <span>Archivar en .panal</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleDownloadProjectZip}
                    disabled={zipping}
                    className="h-9 px-4 rounded-lg bg-[#38BDF8] hover:bg-[#7DD3FC] text-[#0A0E14] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <FolderArchive className="w-3.5 h-3.5" />
                    <span>{zipping ? 'Empaquetando...' : 'Descargar proyecto (.zip)'}</span>
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
                <div className="lg:col-span-4 space-y-2">
                  <p className="text-xs font-medium text-[#8B949E] px-1">
                    Archivos generados ({generatedApp.files.length})
                  </p>
                  {generatedApp.files.map((file, idx) => (
                    <button
                      key={file.path}
                      type="button"
                      onClick={() => setSelectedFileIdx(idx)}
                      className={`w-full text-left p-3 rounded-lg border transition-colors cursor-pointer ${
                        idx === selectedFileIdx
                          ? 'bg-[#38BDF8]/12 border-[#38BDF8]/40 text-[#F8FAFC]'
                          : 'bg-[#11161D] border-white/8 text-[#CBD5E1] hover:bg-white/[0.04]'
                      }`}
                    >
                      <div className="flex items-center gap-2 font-mono text-xs mb-1">
                        <FileCode2 className="w-3.5 h-3.5 text-[#38BDF8] shrink-0" />
                        <span className="truncate">{file.path}</span>
                      </div>
                      <p className="text-xs text-[#8B949E] line-clamp-2">{file.description}</p>
                    </button>
                  ))}

                  <div className="pt-4 mt-4 border-t border-white/8">
                    <p className="text-xs font-medium text-[#8B949E] mb-2">Notas de arquitectura</p>
                    <ul className="space-y-1.5 text-xs text-[#94A3B8] list-disc pl-4">
                      {generatedApp.architectureNotes.map((note, idx) => (
                        <li key={idx}>{note}</li>
                      ))}
                    </ul>
                  </div>
                </div>

                <div className="lg:col-span-8 rounded-xl bg-[#0D1117] border border-white/10 overflow-hidden flex flex-col">
                  {selectedGenFile && (
                    <>
                      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 border-b border-white/8 bg-[#11161D]">
                        <span className="font-mono text-xs text-[#F1F5F9]">
                          {selectedGenFile.path}
                        </span>
                        <div className="flex items-center gap-3">
                          <button
                            type="button"
                            onClick={() => loadGeneratedIntoEditor(selectedGenFile)}
                            className="text-xs font-medium text-[#38BDF8] hover:text-[#7DD3FC] cursor-pointer"
                          >
                            Abrir en editor
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              downloadFile(
                                selectedGenFile.path.split('/').pop() || 'archivo.txt',
                                selectedGenFile.content
                              )
                            }
                            className="inline-flex items-center gap-1 text-xs text-[#CBD5E1] hover:text-[#F8FAFC] cursor-pointer"
                          >
                            <Download className="w-3.5 h-3.5" />
                            <span>Descargar</span>
                          </button>
                        </div>
                      </div>
                      <pre className="p-4 overflow-auto font-mono text-[13px] leading-relaxed text-[#E6EDF3] max-h-[520px]">
                        <code>{selectedGenFile.content}</code>
                      </pre>
                    </>
                  )}
                </div>
              </div>
            </div>
          ) : (
            <div className="py-16 text-center rounded-xl border border-dashed border-white/12">
              <FileCode2 className="w-8 h-8 text-[#475569] mx-auto mb-3" />
              <p className="text-sm text-[#94A3B8]">
                Elige una plantilla o describe tu sistema para generar la estructura completa y descargarla en ZIP.
              </p>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
