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
  FilePlus2,
  FileText,
  FolderArchive,
  FolderOpen,
  FolderPlus,
  Info,
  Loader2,
  Package,
  Play,
  Save,
  Sparkles,
  Wand2,
  Wrench,
  Zap,
} from 'lucide-react';
import {
  buildWorkspaceExeApi,
  generateAppApi,
  materializeProjectApi,
  openWorkspaceApi,
  optimizeCodeApi,
  pickWorkspaceFolderApi,
  postVaultMessageApi,
  readWorkspaceFileApi,
  runWorkspaceCheckApi,
  writeWorkspaceFileApi,
} from '../api';
import type {
  CodeOptimizationResult,
  GeneratedAppResult,
  GeneratedFile,
  WorkspaceCheckResult,
  WorkspaceExeBuildResult,
  WorkspaceScanResult,
} from '../types';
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

interface GenerationProgressState {
  percent: number;
  stage: string;
  detail: string;
  elapsedSec: number;
}

const LANGUAGES = ['typescript', 'javascript', 'python', 'rust', 'go', 'sql', 'csharp'];
const WORKSPACE_DIR_KEY = 'panal_workspace_dir';

const APP_PRESETS = [
  {
    label: 'Guardián Python (.panal)',
    stack: 'Python + psutil + PyYAML + cryptography + pytest',
    prompt:
      'Crea una aplicación guardián modular en Python con monitoreo de procesos y CPU, diagnóstico automático, lectura/escritura cifrada compatible con la carpeta .panal/, configuración YAML, logs rotativos y pruebas unitarias en pytest.',
    structure: [
      'Core/Guardian.py',
      'Core/Permisos.py',
      'monitor/cpu.py',
      'diagnostico/reparador.py',
      'Logs/.gitkeep',
      'configuracion/Guardian.yml',
      '.panal/.gitkeep',
      'tests/test_guardian.py',
      'requirements.txt',
      'pyproject.toml',
    ].join('\n'),
  },
  {
    label: 'API REST + Clean Arch',
    stack: 'TypeScript + Express + Zod',
    prompt:
      'API REST modular siguiendo Clean Architecture con validación estricta, manejo centralizado de errores, limitador de tasa y pruebas unitarias.',
    structure: '',
  },
  {
    label: 'CLI de automatización',
    stack: 'Node.js + TypeScript',
    prompt:
      'Herramienta CLI extensible con subcomandos, validación de argumentos, salida coloreada y pruebas de integración.',
    structure: '',
  },
];

function inferLanguageFromPath(filePath: string): string {
  const lower = filePath.toLowerCase();
  if (lower.endsWith('.py')) return 'python';
  if (lower.endsWith('.ts') || lower.endsWith('.tsx')) return 'typescript';
  if (lower.endsWith('.js') || lower.endsWith('.jsx') || lower.endsWith('.cjs') || lower.endsWith('.mjs')) return 'javascript';
  if (lower.endsWith('.rs')) return 'rust';
  if (lower.endsWith('.go')) return 'go';
  if (lower.endsWith('.sql')) return 'sql';
  if (lower.endsWith('.cs')) return 'csharp';
  return 'typescript';
}

function getInitialWorkspaceDir(): string {
  if (typeof window === 'undefined') return '';
  const stored = window.localStorage.getItem(WORKSPACE_DIR_KEY) ?? '';
  if (!stored || stored === 'undefined' || stored === 'null') return '';
  return stored;
}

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

  // Local workspace state
  const [projectDir, setProjectDir] = useState<string>(getInitialWorkspaceDir);
  const [workspace, setWorkspace] = useState<WorkspaceScanResult | null>(null);
  const [activeWorkspaceFile, setActiveWorkspaceFile] = useState<string | null>(null);
  const [fileFilter, setFileFilter] = useState('');
  const [workspaceDirty, setWorkspaceDirty] = useState(false);
  const [workspaceLoading, setWorkspaceLoading] = useState(false);
  const [savingFile, setSavingFile] = useState(false);
  const [workspaceError, setWorkspaceError] = useState<string | null>(null);

  // Check runner, auto-loop & .exe builder
  const [runningCheckId, setRunningCheckId] = useState<string | null>(null);
  const [checkResult, setCheckResult] = useState<WorkspaceCheckResult | null>(null);
  const [autoFixing, setAutoFixing] = useState(false);
  const [autoLoopStatus, setAutoLoopStatus] = useState<string | null>(null);
  const [buildingExe, setBuildingExe] = useState(false);
  const [exeResult, setExeResult] = useState<WorkspaceExeBuildResult | null>(null);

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

  // Generator state + folder structure builder + progress bar
  const [appPrompt, setAppPrompt] = useState('');
  const [stack, setStack] = useState('TypeScript + React + Node.js');
  const [folderStructure, setFolderStructure] = useState('');
  const [builderFolder, setBuilderFolder] = useState('Core');
  const [builderItem, setBuilderItem] = useState('');
  const [generating, setGenerating] = useState(false);
  const [genProgress, setGenProgress] = useState<GenerationProgressState | null>(null);
  const [generatedApp, setGeneratedApp] = useState<GeneratedAppResult | null>(null);
  const [genError, setGenError] = useState<string | null>(null);
  const [selectedFileIdx, setSelectedFileIdx] = useState(0);
  const [zipping, setZipping] = useState(false);
  const genTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (genTimerRef.current !== null) {
        window.clearInterval(genTimerRef.current);
      }
    };
  }, []);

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

  const persistDir = useCallback((dir: string) => {
    const clean = dir.trim();
    if (clean && clean !== 'undefined' && clean !== 'null') {
      window.localStorage.setItem(WORKSPACE_DIR_KEY, clean);
    }
  }, []);

  const openFileFromWorkspace = useCallback(
    async (dir: string, relPath: string) => {
      const data = await readWorkspaceFileApi(dir, relPath);
      setActiveWorkspaceFile(data.path);
      onFileNameChange(data.path);
      onLanguageChange(inferLanguageFromPath(data.path));
      onCodeChange(data.content);
      setWorkspaceDirty(false);
      setOptResult(null);
    },
    [onCodeChange, onFileNameChange, onLanguageChange]
  );

  const loadWorkspace = useCallback(
    async (targetDir: string) => {
      const cleanDir = targetDir.trim();
      if (!cleanDir || cleanDir === 'undefined' || cleanDir === 'null') {
        setWorkspaceError('Indica o selecciona una ruta de carpeta válida.');
        return null;
      }

      setWorkspaceError(null);
      setWorkspaceLoading(true);
      setCheckResult(null);
      setExeResult(null);
      setAutoLoopStatus(null);
      try {
        const scan = await openWorkspaceApi(cleanDir);
        setProjectDir(scan.projectDir);
        persistDir(scan.projectDir);
        setWorkspace(scan);
        if (scan.files.length > 0) {
          const preferred =
            scan.files.find((f) => !f.path.includes('package-lock') && !f.path.endsWith('.gitkeep')) ??
            scan.files[0];
          await openFileFromWorkspace(scan.projectDir, preferred.path);
        } else {
          setActiveWorkspaceFile(null);
        }
        onActivity(`Proyecto abierto: ${scan.projectName} (${scan.files.length} archivos).`);
        return scan;
      } catch (err) {
        setWorkspaceError(err instanceof Error ? err.message : 'No se pudo cargar la carpeta del proyecto.');
        return null;
      } finally {
        setWorkspaceLoading(false);
      }
    },
    [onActivity, openFileFromWorkspace, persistDir]
  );

  const handlePickFolder = async (autoScan: boolean) => {
    setWorkspaceError(null);
    setGenError(null);
    try {
      const picked = await pickWorkspaceFolderApi();
      if (picked.canceled || !picked.projectDir.trim()) return;
      const cleanDir = picked.projectDir.trim();
      setProjectDir(cleanDir);
      persistDir(cleanDir);
      if (autoScan) {
        await loadWorkspace(cleanDir);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'No se pudo abrir el selector de carpetas.';
      setWorkspaceError(msg);
      setGenError(msg);
    }
  };

  const handleSaveWorkspaceFile = useCallback(async () => {
    const cleanDir = (workspace?.projectDir || projectDir).trim();
    if (!cleanDir || !activeWorkspaceFile) return;
    setSavingFile(true);
    setWorkspaceError(null);
    try {
      await writeWorkspaceFileApi(cleanDir, activeWorkspaceFile, activeCode);
      setWorkspaceDirty(false);
      onActivity(`Guardado en disco: ${activeWorkspaceFile}`);
    } catch (err) {
      setWorkspaceError(err instanceof Error ? err.message : 'No se pudo guardar el archivo.');
    } finally {
      setSavingFile(false);
    }
  }, [activeCode, activeWorkspaceFile, onActivity, projectDir, workspace?.projectDir]);

  const handleRunCheck = async (checkId: string) => {
    const cleanDir = (workspace?.projectDir || projectDir).trim();
    if (!cleanDir) return;
    setRunningCheckId(checkId);
    setWorkspaceError(null);
    setExeResult(null);
    try {
      if (workspaceDirty && activeWorkspaceFile) {
        await writeWorkspaceFileApi(cleanDir, activeWorkspaceFile, activeCode);
        setWorkspaceDirty(false);
      }
      const res = await runWorkspaceCheckApi(cleanDir, checkId);
      setCheckResult(res);
      onActivity(`${res.command}: ${res.ok ? 'OK' : `error ${res.exitCode}`}`);
    } catch (err) {
      setWorkspaceError(err instanceof Error ? err.message : 'Error ejecutando la prueba.');
    } finally {
      setRunningCheckId(null);
    }
  };

  const handleAutoTestAndFixLoop = async () => {
    const activeScan = workspace;
    const cleanDir = (activeScan?.projectDir || projectDir).trim();
    if (!activeScan || !cleanDir || activeScan.checks.length === 0) return;

    const primaryCheck =
      activeScan.checks.find((c) => c.id === 'pytest') ??
      activeScan.checks.find((c) => c.id === 'npm:test') ??
      activeScan.checks.find((c) => c.id === 'npm:typecheck') ??
      activeScan.checks.find((c) => c.id === 'tsc') ??
      activeScan.checks[0];

    setAutoFixing(true);
    setWorkspaceError(null);
    setExeResult(null);

    try {
      if (workspaceDirty && activeWorkspaceFile) {
        await writeWorkspaceFileApi(cleanDir, activeWorkspaceFile, activeCode);
        setWorkspaceDirty(false);
      }

      const maxAttempts = 3;
      for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        setAutoLoopStatus(`Intento ${attempt}/${maxAttempts}: ejecutando ${primaryCheck.label}...`);
        const res = await runWorkspaceCheckApi(cleanDir, primaryCheck.id);
        setCheckResult(res);

        if (res.ok) {
          setAutoLoopStatus(`Pruebas en verde en el intento ${attempt}.`);
          onActivity(`Bucle automático completado en ${attempt} intento(s).`);
          return;
        }

        if (attempt === maxAttempts) {
          setAutoLoopStatus('Se alcanzó el límite de 3 intentos. Revisa el detalle del último fallo.');
          return;
        }

        const errorLog = `${res.stdout}\n${res.stderr}`.trim().slice(0, 4000);
        const mentionedFile =
          activeScan.files.find((f) => errorLog.includes(f.path))?.path ??
          activeWorkspaceFile ??
          activeScan.files[0]?.path;

        if (!mentionedFile) {
          setAutoLoopStatus('No se identificó un archivo para corregir.');
          return;
        }

        setAutoLoopStatus(`Intento ${attempt}/${maxAttempts}: corrigiendo ${mentionedFile} con IA...`);
        const fileData = await readWorkspaceFileApi(cleanDir, mentionedFile);
        const lang = inferLanguageFromPath(mentionedFile);
        const opt = await optimizeCodeApi(
          fileData.content,
          lang,
          `Corrige el fallo detectado al ejecutar "${primaryCheck.command}". Mantén el código completo funcional:\n\n${errorLog}`
        );

        await writeWorkspaceFileApi(cleanDir, mentionedFile, opt.optimizedCode);
        if (mentionedFile === activeWorkspaceFile) {
          onCodeChange(opt.optimizedCode);
          setWorkspaceDirty(false);
        }
      }
    } catch (err) {
      setWorkspaceError(err instanceof Error ? err.message : 'Error en el bucle de pruebas y corrección.');
      setAutoLoopStatus(null);
    } finally {
      setAutoFixing(false);
    }
  };

  const handleBuildExe = async () => {
    const cleanDir = (workspace?.projectDir || projectDir).trim();
    if (!cleanDir) return;
    setBuildingExe(true);
    setWorkspaceError(null);
    try {
      if (workspaceDirty && activeWorkspaceFile) {
        await writeWorkspaceFileApi(cleanDir, activeWorkspaceFile, activeCode);
        setWorkspaceDirty(false);
      }
      const res = await buildWorkspaceExeApi(cleanDir);
      setExeResult(res);
      onActivity(res.ok ? 'Ejecutable .exe compilado correctamente.' : `Error compilando .exe (${res.exitCode}).`);
    } catch (err) {
      setWorkspaceError(err instanceof Error ? err.message : 'No se pudo compilar el ejecutable .exe.');
    } finally {
      setBuildingExe(false);
    }
  };

  const runOptimization = useCallback(
    async (sourceCode: string) => {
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
    },
    [activeLanguage, focus, onActivity]
  );

  useEffect(() => {
    if (!autoOptimize || mode !== 'optimizer') return;
    if (!activeCode.trim() || activeCode === lastAutoOptimizedRef.current) return;
    const timer = window.setTimeout(() => {
      void runOptimization(activeCode);
    }, 2200);
    return () => window.clearTimeout(timer);
  }, [activeCode, autoOptimize, mode, runOptimization]);

  const handleApplyOptimized = async () => {
    if (!optResult) return;
    lastAutoOptimizedRef.current = optResult.optimizedCode;
    onCodeChange(optResult.optimizedCode);
    const cleanDir = (workspace?.projectDir || projectDir).trim();
    if (cleanDir && activeWorkspaceFile) {
      await writeWorkspaceFileApi(cleanDir, activeWorkspaceFile, optResult.optimizedCode);
      setWorkspaceDirty(false);
    }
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

  const appendStructureEntry = (asFileInFolder: boolean) => {
    const folder = builderFolder.trim().replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
    const item = builderItem.trim().replace(/\\/g, '/').replace(/^\/+/, '');
    const entry = asFileInFolder
      ? folder && item
        ? `${folder}/${item}`
        : item || (folder ? `${folder}/.gitkeep` : '')
      : folder
        ? `${folder}/.gitkeep`
        : '';

    if (!entry) return;
    setFolderStructure((prev) => {
      const lines = prev
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean);
      if (!lines.includes(entry)) {
        lines.push(entry);
      }
      return lines.join('\n');
    });
    if (asFileInFolder) setBuilderItem('');
  };

  const clearGenTimer = () => {
    if (genTimerRef.current !== null) {
      window.clearInterval(genTimerRef.current);
      genTimerRef.current = null;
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

    const startedAt = Date.now();
    const cleanDir = projectDir.trim();

    setGenProgress({
      percent: 10,
      stage: 'Paso 1/4 · Preparando arquitectura',
      detail: 'Analizando objetivo, stack tecnológico y estructura de carpetas...',
      elapsedSec: 0,
    });

    clearGenTimer();
    genTimerRef.current = window.setInterval(() => {
      const elapsedMs = Date.now() - startedAt;
      const elapsedSec = Math.floor(elapsedMs / 1000);
      const percent = Math.min(82, 16 + Math.round(66 * (1 - Math.exp(-elapsedMs / 15000))));

      let detail = 'Analizando requerimientos y diseño del proyecto...';
      if (elapsedMs >= 4000 && elapsedMs < 13000) {
        detail = 'Diseñando módulos, dependencias y estructura de carpetas...';
      } else if (elapsedMs >= 13000 && elapsedMs < 26000) {
        detail = 'Escribiendo código fuente completo y pruebas automáticas...';
      } else if (elapsedMs >= 26000) {
        detail = 'Validando archivos finales con IA (o cambiando a modelo de respaldo si hay saturación)...';
      }

      setGenProgress({
        percent,
        stage: 'Paso 2/4 · Generando aplicación con IA',
        detail,
        elapsedSec,
      });
    }, 350);

    try {
      const result = await generateAppApi(appPrompt.trim(), stack, folderStructure.trim() || undefined);
      clearGenTimer();
      setGeneratedApp(result);
      setSelectedFileIdx(0);

      if (cleanDir) {
        setGenProgress({
          percent: 88,
          stage: 'Paso 3/4 · Escribiendo proyecto en disco',
          detail: `Creando ${result.files.length} archivos en ${cleanDir}...`,
          elapsedSec: Math.floor((Date.now() - startedAt) / 1000),
        });

        const materialized = await materializeProjectApi(cleanDir, result.files);
        setWorkspace(materialized.scan);
        setProjectDir(materialized.projectDir);
        persistDir(materialized.projectDir);
        if (materialized.scan.files.length > 0) {
          const first =
            materialized.scan.files.find((f) => !f.path.endsWith('.gitkeep')) ??
            materialized.scan.files[0];
          await openFileFromWorkspace(materialized.projectDir, first.path);
        }

        setGenProgress({
          percent: 100,
          stage: 'Paso 4/4 · Completado',
          detail: `${materialized.count} archivos listos en disco.`,
          elapsedSec: Math.floor((Date.now() - startedAt) / 1000),
        });

        setArchiveNotice(
          `Proyecto "${result.appName}" generado y guardado (${materialized.count} archivos) en ${materialized.projectDir}.`
        );
        onActivity(`Proyecto "${result.appName}" creado en disco (${materialized.count} archivos).`);
      } else {
        setGenProgress({
          percent: 100,
          stage: 'Completado',
          detail: `${result.files.length} archivos generados correctamente.`,
          elapsedSec: Math.floor((Date.now() - startedAt) / 1000),
        });
        onActivity(`Aplicación "${result.appName}" generada (${result.files.length} archivos).`);
      }

      window.setTimeout(() => {
        setGenProgress(null);
      }, 900);
    } catch (err) {
      clearGenTimer();
      setGenProgress(null);
      setGenError(err instanceof Error ? err.message : 'No se pudo generar la aplicación.');
    } finally {
      setGenerating(false);
    }
  };

  const handleMaterializeExisting = async () => {
    if (!generatedApp) return;
    let cleanDir = projectDir.trim();
    if (!cleanDir) {
      const picked = await pickWorkspaceFolderApi();
      if (picked.canceled || !picked.projectDir.trim()) return;
      cleanDir = picked.projectDir.trim();
      setProjectDir(cleanDir);
      persistDir(cleanDir);
    }

    setGenError(null);
    try {
      const materialized = await materializeProjectApi(cleanDir, generatedApp.files);
      setWorkspace(materialized.scan);
      if (materialized.scan.files.length > 0) {
        await openFileFromWorkspace(materialized.projectDir, materialized.scan.files[0].path);
      }
      setArchiveNotice(`${materialized.count} archivos creados en disco en ${materialized.projectDir}.`);
      setMode('optimizer');
    } catch (err) {
      setGenError(err instanceof Error ? err.message : 'No se pudieron crear los archivos en disco.');
    }
  };

  const handleDownloadProjectZip = async () => {
    if (!generatedApp) return;
    setZipping(true);
    try {
      const zip = new JSZip();
      const folderName =
        generatedApp.appName
          .toLowerCase()
          .replace(/[^a-z0-9-_]+/g, '-')
          .replace(/^-|-$/g, '') || 'panal-app';
      const root = zip.folder(folderName);
      if (root) {
        for (const file of generatedApp.files) {
          root.file(file.path.replace(/^\/+/, ''), file.content);
        }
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
      ].join('\n');
      await postVaultMessageApi(`Blueprint: ${generatedApp.appName}`, body);
      setArchiveNotice('Blueprint archivado y cifrado en .panal/mensajes.dat.');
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

  const filteredWorkspaceFiles = useMemo(() => {
    if (!workspace) return [];
    const q = fileFilter.trim().toLowerCase();
    if (!q) return workspace.files;
    return workspace.files.filter((f) => f.path.toLowerCase().includes(q));
  }, [fileFilter, workspace]);

  const selectedGenFile = generatedApp?.files[selectedFileIdx] ?? null;
  const scoreColor =
    metrics.score >= 85
      ? 'text-[#3FB950]'
      : metrics.score >= 65
        ? 'text-[#F59E0B]'
        : 'text-[#F85149]';

  return (
    <div className="p-6 lg:p-8 space-y-6 max-w-[1460px]">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-5 border-b border-white/8">
        <div>
          <h1 className="font-display text-2xl font-semibold text-[#F8FAFC] text-balance">
            Estudio de código
          </h1>
          <p className="text-sm text-[#94A3B8] mt-1">
            Edición local en disco, pruebas automáticas con bucle de corrección y compilación directa a <code className="font-mono text-[#FDE68A]">.exe</code>.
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
          <div className="rounded-xl bg-[#11161D] border border-white/10 p-4 space-y-3">
            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                onClick={() => void handlePickFolder(true)}
                disabled={workspaceLoading}
                className="h-9 px-3.5 rounded-lg bg-[#38BDF8]/15 hover:bg-[#38BDF8]/25 border border-[#38BDF8]/35 text-xs font-semibold text-[#BAE6FD] inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
              >
                <FolderOpen className="w-3.5 h-3.5" />
                <span>Abrir carpeta</span>
              </button>
              <input
                type="text"
                value={projectDir}
                onChange={(e) => setProjectDir(e.target.value)}
                placeholder="Pega la ruta de tu proyecto en Windows (ej. C:\Proyectos\MiApp)"
                className="flex-1 min-w-[240px] h-9 px-3 rounded-lg bg-[#0B0F14] border border-white/10 font-mono text-xs text-[#F8FAFC] placeholder:text-[#64748B] focus:outline-none focus:border-[#38BDF8]"
              />
              <button
                type="button"
                onClick={() => void loadWorkspace(projectDir)}
                disabled={workspaceLoading || !projectDir.trim()}
                className="h-9 px-3.5 rounded-lg border border-white/12 hover:bg-white/[0.06] disabled:opacity-50 text-xs font-medium text-[#E6EDF3] whitespace-nowrap cursor-pointer"
              >
                {workspaceLoading ? 'Cargando...' : 'Cargar ruta'}
              </button>
              {activeWorkspaceFile && (
                <button
                  type="button"
                  onClick={() => void handleSaveWorkspaceFile()}
                  disabled={savingFile || !workspaceDirty}
                  className={`h-9 px-3.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer ${
                    workspaceDirty
                      ? 'bg-[#3FB950] hover:bg-[#56D364] text-[#0A0E14]'
                      : 'bg-[#3FB950]/15 border border-[#3FB950]/35 text-[#7EE787]'
                  }`}
                >
                  <Save className="w-3.5 h-3.5" />
                  <span>{savingFile ? 'Guardando...' : workspaceDirty ? 'Guardar' : 'Guardado'}</span>
                </button>
              )}
            </div>

            {workspaceError && (
              <p className="text-xs text-[#FFA198]">{workspaceError}</p>
            )}

            {workspace && (
              <div className="space-y-3 pt-2 border-t border-white/8">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs text-[#CBD5E1]">
                    Proyecto: <strong className="text-[#F8FAFC]">{workspace.projectName}</strong> ({workspace.files.length} archivos)
                  </span>
                  <input
                    type="text"
                    value={fileFilter}
                    onChange={(e) => setFileFilter(e.target.value)}
                    placeholder="Filtrar archivo..."
                    className="h-7 px-2.5 rounded-md bg-[#0B0F14] border border-white/10 text-xs text-[#E6EDF3] placeholder:text-[#64748B] w-44 focus:outline-none focus:border-[#38BDF8]"
                  />
                </div>

                <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
                  {filteredWorkspaceFiles.slice(0, 60).map((file) => (
                    <button
                      key={file.path}
                      type="button"
                      onClick={() => void openFileFromWorkspace(workspace.projectDir, file.path)}
                      className={`px-2.5 py-1 rounded-md font-mono text-[11px] whitespace-nowrap border cursor-pointer transition-colors ${
                        activeWorkspaceFile === file.path
                          ? 'bg-[#38BDF8]/18 border-[#38BDF8]/50 text-[#F8FAFC]'
                          : 'bg-[#0B0F14] border-white/8 text-[#94A3B8] hover:text-[#E6EDF3]'
                      }`}
                    >
                      {file.path}
                    </button>
                  ))}
                </div>

                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <span className="text-xs text-[#8B949E]">&gt;_ Pruebas y compilación:</span>
                  {workspace.checks.map((chk) => (
                    <button
                      key={chk.id}
                      type="button"
                      onClick={() => void handleRunCheck(chk.id)}
                      disabled={Boolean(runningCheckId) || autoFixing || buildingExe}
                      className="h-8 px-3 rounded-lg bg-[#0B0F14] hover:bg-white/[0.06] border border-white/12 text-xs font-mono text-[#7EE787] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                    >
                      {runningCheckId === chk.id ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Play className="w-3 h-3" />
                      )}
                      <span>{chk.label}</span>
                    </button>
                  ))}

                  {workspace.checks.length > 0 && (
                    <button
                      type="button"
                      onClick={() => void handleAutoTestAndFixLoop()}
                      disabled={autoFixing || Boolean(runningCheckId) || buildingExe}
                      className="h-8 px-3.5 rounded-lg bg-[#D97706] hover:bg-[#E5A00D] disabled:opacity-55 text-[#0A0E14] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      {autoFixing ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Zap className="w-3.5 h-3.5" />
                      )}
                      <span>{autoFixing ? 'Probando y corrigiendo...' : 'Bucle automático (test + fix)'}</span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => void handleBuildExe()}
                    disabled={buildingExe || autoFixing}
                    className="h-8 px-3.5 rounded-lg bg-[#38BDF8]/15 hover:bg-[#38BDF8]/25 border border-[#38BDF8]/40 disabled:opacity-55 text-[#BAE6FD] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    {buildingExe ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Package className="w-3.5 h-3.5" />
                    )}
                    <span>{buildingExe ? 'Compilando .exe...' : 'Compilar .exe'}</span>
                  </button>

                  {autoLoopStatus && (
                    <span className="text-xs text-[#FDE68A]">{autoLoopStatus}</span>
                  )}
                </div>

                {checkResult && (
                  <div
                    className={`rounded-lg border p-3 text-xs font-mono space-y-2 ${
                      checkResult.ok
                        ? 'border-[#3FB950]/40 bg-[#3FB950]/10 text-[#7EE787]'
                        : 'border-[#F85149]/40 bg-[#F85149]/10 text-[#FFA198]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span>
                        {checkResult.ok ? '✓' : '✕'} {checkResult.command} · {checkResult.durationMs}ms
                      </span>
                      {!checkResult.ok && activeWorkspaceFile && (
                        <button
                          type="button"
                          onClick={() => void runOptimization(activeCode)}
                          className="px-2.5 py-1 rounded bg-[#D97706] text-[#0A0E14] font-sans font-semibold cursor-pointer"
                        >
                          Corregir fallo en archivo activo
                        </button>
                      )}
                    </div>
                    {(checkResult.stdout || checkResult.stderr) && (
                      <pre className="whitespace-pre-wrap text-[11px] text-[#E6EDF3] max-h-44 overflow-auto">
                        {[checkResult.stdout, checkResult.stderr].filter(Boolean).join('\n')}
                      </pre>
                    )}
                  </div>
                )}

                {exeResult && (
                  <div
                    className={`rounded-lg border p-3 text-xs font-mono space-y-2 ${
                      exeResult.ok
                        ? 'border-[#3FB950]/40 bg-[#3FB950]/10 text-[#7EE787]'
                        : 'border-[#F85149]/40 bg-[#F85149]/10 text-[#FFA198]'
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span>
                        {exeResult.ok ? '✓ Ejecutable .exe listo' : `✕ Error compilando .exe (código ${exeResult.exitCode})`} · {exeResult.durationMs}ms
                      </span>
                      {exeResult.outputDir && (
                        <span className="text-[#E6EDF3]">{exeResult.outputDir}</span>
                      )}
                    </div>
                    {exeResult.artifacts && exeResult.artifacts.length > 0 && (
                      <div className="text-[#BAE6FD]">
                        Archivos generados: {exeResult.artifacts.join(' · ')}
                      </div>
                    )}
                    {(exeResult.stdout || exeResult.stderr) && (
                      <pre className="whitespace-pre-wrap text-[11px] text-[#E6EDF3] max-h-44 overflow-auto">
                        {[exeResult.stdout, exeResult.stderr].filter(Boolean).join('\n')}
                      </pre>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <input
              type="text"
              value={activeFileName}
              onChange={(e) => onFileNameChange(e.target.value)}
              aria-label="Nombre de archivo"
              className="h-9 px-3 rounded-lg bg-[#11161D] border border-white/10 font-mono text-xs text-[#F8FAFC] w-52 focus:outline-none focus:border-[#38BDF8]"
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
                onChange={(e) => {
                  onCodeChange(e.target.value);
                  if (activeWorkspaceFile) setWorkspaceDirty(true);
                }}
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
                      onClick={() => void copyText(optResult.optimizedCode)}
                      className="inline-flex items-center gap-1 text-xs text-[#94A3B8] hover:text-[#F8FAFC] cursor-pointer"
                    >
                      {copied ? <Check className="w-3.5 h-3.5 text-[#3FB950]" /> : <Copy className="w-3.5 h-3.5" />}
                      <span>{copied ? 'Copiado' : 'Copiar'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleArchiveOptimization()}
                      disabled={archiving}
                      className="inline-flex items-center gap-1 text-xs text-[#FDE68A] hover:text-[#E5A00D] disabled:opacity-50 cursor-pointer"
                    >
                      <Archive className="w-3.5 h-3.5" />
                      <span>Archivar .panal</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleApplyOptimized()}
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
                    Pulsa <strong className="text-[#E6EDF3]">Optimizar ahora</strong> o abre una carpeta para editar, probar y compilar en <strong className="text-[#E6EDF3]">.exe</strong>.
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
            <div className="flex flex-wrap items-center gap-2.5 pb-3 border-b border-white/8">
              <button
                type="button"
                onClick={() => void handlePickFolder(false)}
                disabled={generating}
                className="h-9 px-3.5 rounded-lg bg-[#38BDF8]/15 hover:bg-[#38BDF8]/25 border border-[#38BDF8]/35 disabled:opacity-50 text-xs font-semibold text-[#BAE6FD] inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
              >
                <FolderOpen className="w-3.5 h-3.5" />
                <span>Elegir carpeta</span>
              </button>
              <input
                type="text"
                value={projectDir}
                onChange={(e) => {
                  setProjectDir(e.target.value);
                  persistDir(e.target.value);
                }}
                disabled={generating}
                placeholder="Carpeta de destino donde se crearán los archivos automáticamente (ej. C:\Proyectos\MiGuardian)"
                className="flex-1 min-w-[240px] h-9 px-3 rounded-lg bg-[#0B0F14] border border-white/12 font-mono text-xs text-[#F8FAFC] placeholder:text-[#64748B] focus:outline-none focus:border-[#38BDF8] disabled:opacity-60"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs text-[#8B949E] mr-1">Plantillas rápidas:</span>
              {APP_PRESETS.map((p) => (
                <button
                  key={p.label}
                  type="button"
                  disabled={generating}
                  onClick={() => {
                    setAppPrompt(p.prompt);
                    setStack(p.stack);
                    if (p.structure) setFolderStructure(p.structure);
                  }}
                  className="px-3 py-1 rounded-md border border-white/10 text-xs text-[#CBD5E1] hover:bg-white/[0.06] disabled:opacity-50 cursor-pointer whitespace-nowrap"
                >
                  {p.label}
                </button>
              ))}
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
              <div className="lg:col-span-7 flex flex-col justify-between gap-3">
                <div>
                  <label className="block text-xs font-medium text-[#CBD5E1] mb-1.5">
                    Describe la aplicación o módulo que deseas construir
                  </label>
                  <textarea
                    rows={5}
                    value={appPrompt}
                    onChange={(e) => setAppPrompt(e.target.value)}
                    disabled={generating}
                    placeholder="Ej: Crea una aplicación guardián con el objetivo de vigilar, diagnosticar y proteger..."
                    className="w-full p-3 rounded-lg bg-[#0B0F14] border border-white/12 text-sm text-[#F8FAFC] placeholder:text-[#64748B] focus:outline-none focus:border-[#38BDF8] disabled:opacity-60"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end">
                  <div className="sm:col-span-8">
                    <label className="block text-xs font-medium text-[#CBD5E1] mb-1.5">
                      Stack tecnológico
                    </label>
                    <input
                      type="text"
                      value={stack}
                      onChange={(e) => setStack(e.target.value)}
                      disabled={generating}
                      className="w-full h-10 px-3 rounded-lg bg-[#0B0F14] border border-white/12 text-xs text-[#E6EDF3] focus:outline-none focus:border-[#38BDF8] disabled:opacity-60"
                    />
                  </div>
                  <div className="sm:col-span-4">
                    <button
                      type="button"
                      onClick={() => void handleGenerateApp()}
                      disabled={generating}
                      className="w-full h-10 px-3 rounded-lg bg-[#38BDF8] hover:bg-[#7DD3FC] disabled:opacity-65 text-[#0A0E14] text-xs font-semibold inline-flex items-center justify-center gap-2 cursor-pointer"
                    >
                      {generating ? (
                        <Loader2 className="w-4 h-4 shrink-0 animate-spin" />
                      ) : (
                        <Sparkles className="w-4 h-4 shrink-0" />
                      )}
                      <span>
                        {generating
                          ? 'Generando...'
                          : projectDir.trim()
                            ? 'Generar y crear en disco'
                            : 'Generar aplicación'}
                      </span>
                    </button>
                  </div>
                </div>
              </div>

              <div className="lg:col-span-5 rounded-lg bg-[#0B0F14] border border-white/10 p-3.5 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-[#E6EDF3]">
                    Estructura de carpetas (opcional)
                  </span>
                  <button
                    type="button"
                    disabled={generating}
                    onClick={() => setFolderStructure('')}
                    className="text-[11px] text-[#8B949E] hover:text-[#F8FAFC] disabled:opacity-50 cursor-pointer"
                  >
                    Limpiar
                  </button>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <input
                    type="text"
                    value={builderFolder}
                    onChange={(e) => setBuilderFolder(e.target.value)}
                    disabled={generating}
                    placeholder="Carpeta (ej. Core)"
                    className="h-8 px-2.5 rounded bg-[#11161D] border border-white/10 font-mono text-xs text-[#F8FAFC] focus:outline-none focus:border-[#38BDF8] disabled:opacity-60"
                  />
                  <input
                    type="text"
                    value={builderItem}
                    onChange={(e) => setBuilderItem(e.target.value)}
                    disabled={generating}
                    placeholder="Archivo (ej. Guardian.py)"
                    className="h-8 px-2.5 rounded bg-[#11161D] border border-white/10 font-mono text-xs text-[#F8FAFC] focus:outline-none focus:border-[#38BDF8] disabled:opacity-60"
                  />
                </div>

                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={generating}
                    onClick={() => appendStructureEntry(false)}
                    className="h-7 px-2.5 rounded border border-white/12 hover:bg-white/[0.06] disabled:opacity-50 text-[11px] text-[#CBD5E1] inline-flex items-center gap-1 cursor-pointer"
                  >
                    <FolderPlus className="w-3 h-3" />
                    <span>+ Carpeta</span>
                  </button>
                  <button
                    type="button"
                    disabled={generating}
                    onClick={() => appendStructureEntry(true)}
                    className="h-7 px-2.5 rounded border border-[#38BDF8]/35 bg-[#38BDF8]/12 hover:bg-[#38BDF8]/20 disabled:opacity-50 text-[11px] text-[#BAE6FD] inline-flex items-center gap-1 cursor-pointer"
                  >
                    <FilePlus2 className="w-3 h-3" />
                    <span>+ Archivo en carpeta</span>
                  </button>
                </div>

                <textarea
                  rows={4}
                  value={folderStructure}
                  onChange={(e) => setFolderStructure(e.target.value)}
                  disabled={generating}
                  placeholder={'Core/Guardian.py\nCore/Permisos.py\nmonitor/cpu.py\nconfiguracion/Guardian.yml'}
                  spellCheck={false}
                  className="w-full p-2.5 rounded bg-[#11161D] border border-white/10 font-mono text-[11px] leading-relaxed text-[#7EE787] placeholder:text-[#475569] focus:outline-none focus:border-[#38BDF8] disabled:opacity-60"
                />
              </div>
            </div>

            {genProgress && (
              <div className="rounded-lg bg-[#0B0F14] border border-[#38BDF8]/30 p-3.5 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="flex items-center gap-2 font-medium text-[#BAE6FD]">
                    {genProgress.percent < 100 ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin text-[#38BDF8]" />
                    ) : (
                      <CheckCircle2 className="w-3.5 h-3.5 text-[#3FB950]" />
                    )}
                    <span>{genProgress.stage}</span>
                  </div>
                  <div className="flex items-center gap-3 font-mono text-[11px] text-[#94A3B8] tabular-nums">
                    <span>{genProgress.elapsedSec}s</span>
                    <span className="text-[#38BDF8] font-semibold">{genProgress.percent}%</span>
                  </div>
                </div>
                <div className="w-full h-2 rounded-full bg-white/8 overflow-hidden">
                  <div
                    className={`h-full rounded-full transition-all duration-300 ${
                      genProgress.percent >= 100 ? 'bg-[#3FB950]' : 'bg-[#38BDF8]'
                    }`}
                    style={{ width: `${genProgress.percent}%` }}
                  />
                </div>
                <p className="text-xs text-[#94A3B8]">{genProgress.detail}</p>
              </div>
            )}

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
                    onClick={() => void handleMaterializeExisting()}
                    className="h-9 px-3.5 rounded-lg bg-[#3FB950] hover:bg-[#56D364] text-[#0A0E14] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Wrench className="w-3.5 h-3.5" />
                    <span>Crear / actualizar en disco</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleArchiveGeneratedApp()}
                    disabled={archiving}
                    className="h-9 px-3.5 rounded-lg border border-[#D97706]/40 bg-[#D97706]/12 hover:bg-[#D97706]/20 text-xs font-medium text-[#FDE68A] inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Archive className="w-3.5 h-3.5" />
                    <span>Archivar en .panal</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleDownloadProjectZip()}
                    disabled={zipping}
                    className="h-9 px-4 rounded-lg border border-white/12 hover:bg-white/[0.06] text-[#CBD5E1] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <FolderArchive className="w-3.5 h-3.5" />
                    <span>{zipping ? 'Empaquetando...' : 'ZIP'}</span>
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
                Elige la carpeta destino, define opcionalmente tu estructura a la derecha y pulsa <strong className="text-[#E6EDF3]">Generar y crear en disco</strong>.
              </p>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
