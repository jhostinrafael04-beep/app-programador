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
  FolderOpen,
  FolderPlus,
  Image as ImageIcon,
  Info,
  Loader2,
  Package,
  Play,
  Save,
  Sparkles,
  Wand2,
  Wrench,
  X,
  Zap,
} from 'lucide-react';
import {
  generateAppApi,
  getSessionToken,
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

interface ProgressState {
  step: number;
  total: number;
  percent: number;
  label: string;
  detail: string;
}

type ExeBuildResultWithIcon = WorkspaceExeBuildResult & { iconPath?: string };

const LANGUAGES = ['typescript', 'javascript', 'python', 'yaml', 'json', 'rust', 'go', 'sql', 'csharp', 'text'];

const APP_PRESETS = [
  {
    label: 'Guardián Python (.panal)',
    stack: 'Python + psutil + PyYAML + cryptography + pytest',
    prompt:
      'Guardián del sistema para Panalcore con monitoreo en segundo plano, icono en bandeja de sistema con pystray y Pillow, lectura/validación de configuración YAML, archivo de log y pruebas unitarias con pytest.',
    structure: [
      'Core/Guardian.py',
      'Core/identidad.py',
      'Core/Permisos.py',
      'monitor/cpu.py',
      'configuracion/Guardian.yml',
      'tests/test_guardian.py',
      'requirements.txt',
    ],
  },
  {
    label: 'API REST + Clean Arch',
    stack: 'TypeScript + Express + Zod',
    prompt:
      'API REST modular siguiendo Clean Architecture con validación estricta, manejo centralizado de errores, limitador de tasa y pruebas unitarias.',
    structure: [
      'src/index.ts',
      'src/routes/health.ts',
      'src/services/taskService.ts',
      'tests/health.test.ts',
      'package.json',
    ],
  },
  {
    label: 'Motor de colas resiliente',
    stack: 'TypeScript + Node.js',
    prompt:
      'Servicio de colas de tareas distribuidas con reintentos exponenciales, idempotencia, dead-letter queue y observabilidad estructurada.',
    structure: [
      'src/queue.ts',
      'src/worker.ts',
      'src/retryPolicy.ts',
      'tests/queue.test.ts',
      'package.json',
    ],
  },
  {
    label: 'CLI de automatización',
    stack: 'Python + pytest',
    prompt:
      'Herramienta CLI extensible con subcomandos, validación de argumentos, salida limpia y pruebas automáticas.',
    structure: [
      'main.py',
      'cli/commands.py',
      'cli/runner.py',
      'tests/test_cli.py',
      'requirements.txt',
    ],
  },
];

async function authedJsonPost<T>(url: string, body?: unknown): Promise<T> {
  const headers = new Headers();
  headers.set('Content-Type', 'application/json');
  const token = getSessionToken();
  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  }
  const res = await fetch(url, {
    method: 'POST',
    headers,
    body: JSON.stringify(body ?? {}),
  });
  if (!res.ok) {
    let message = `Error ${res.status}`;
    try {
      const payload = (await res.json()) as { error?: string };
      if (payload?.error) message = payload.error;
    } catch {
      // ignore non-json error body
    }
    throw new Error(message);
  }
  return res.json() as Promise<T>;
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

  // Local Workspace state
  const [workspaceDirInput, setWorkspaceDirInput] = useState('');
  const [workspace, setWorkspace] = useState<WorkspaceScanResult | null>(null);
  const [loadingWorkspace, setLoadingWorkspace] = useState(false);
  const [workspaceError, setWorkspaceError] = useState<string | null>(null);
  const [activeWorkspaceFile, setActiveWorkspaceFile] = useState<string | null>(null);
  const [fileFilter, setFileFilter] = useState('');
  const [dirty, setDirty] = useState(false);
  const [savingFile, setSavingFile] = useState(false);

  // Checks, Auto-fix loop, custom icon & Exe compilation
  const [runningCheckId, setRunningCheckId] = useState<string | null>(null);
  const [checkResult, setCheckResult] = useState<WorkspaceCheckResult | null>(null);
  const [autoFixing, setAutoFixing] = useState(false);
  const [autoFixStatus, setAutoFixStatus] = useState<string | null>(null);
  const [customIconPath, setCustomIconPath] = useState('');
  const [lastGenDescription, setLastGenDescription] = useState('');
  const [buildingExe, setBuildingExe] = useState(false);
  const [exeBuildResult, setExeBuildResult] = useState<ExeBuildResultWithIcon | null>(null);

  // Optimizer state
  const [focus, setFocus] = useState('Rendimiento algorítmico, seguridad y mantenibilidad');
  const [autoOptimize, setAutoOptimize] = useState(false);
  const [outputView, setOutputView] = useState<'code' | 'diff'>('code');
  const [showDiagnostics, setShowDiagnostics] = useState(true);
  const [optimizing, setOptimizing] = useState(false);
  const [optProgress, setOptProgress] = useState<ProgressState | null>(null);
  const [optElapsedSec, setOptElapsedSec] = useState(0);
  const [optResult, setOptResult] = useState<CodeOptimizationResult | null>(null);
  const [optError, setOptError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [archiving, setArchiving] = useState(false);
  const [archiveNotice, setArchiveNotice] = useState<string | null>(null);
  const lastAutoOptimizedRef = useRef<string>('');

  // Generator state
  const [targetGenDir, setTargetGenDir] = useState('');
  const [appPrompt, setAppPrompt] = useState('');
  const [stack, setStack] = useState('Python + psutil + PyYAML + cryptography + pytest');
  const [folderStructureText, setFolderStructureText] = useState('');
  const [generating, setGenerating] = useState(false);
  const [genProgress, setGenProgress] = useState<ProgressState | null>(null);
  const [genElapsedSec, setGenElapsedSec] = useState(0);
  const [generatedApp, setGeneratedApp] = useState<GeneratedAppResult | null>(null);
  const [genError, setGenError] = useState<string | null>(null);
  const [selectedFileIdx, setSelectedFileIdx] = useState(0);
  const [zipping, setZipping] = useState(false);

  // Elapsed timer during optimization
  useEffect(() => {
    if (!optimizing) {
      setOptElapsedSec(0);
      return;
    }
    const started = Date.now();
    const timer = window.setInterval(() => {
      setOptElapsedSec(Math.floor((Date.now() - started) / 1000));
    }, 500);
    return () => window.clearInterval(timer);
  }, [optimizing]);

  // Smooth step progression during optimization AI wait
  useEffect(() => {
    if (!optimizing) return;
    const t1 = window.setTimeout(() => {
      setOptProgress((prev) =>
        prev && prev.step < 2
          ? {
              step: 2,
              total: 3,
              percent: 58,
              label: 'Aplicando mejoras con IA',
              detail: `Refactorizando ${activeFileName || 'archivo activo'} según tus instrucciones...`,
            }
          : prev
      );
    }, 900);
    const t2 = window.setTimeout(() => {
      setOptProgress((prev) =>
        prev && prev.percent < 85
          ? {
              step: 2,
              total: 3,
              percent: 82,
              label: 'Validando código resultante',
              detail: 'Generando mejoras técnicas y comparativa línea por línea...',
            }
          : prev
      );
    }, 4500);
    return () => {
      window.clearTimeout(t1);
      window.clearTimeout(t2);
    };
  }, [optimizing, activeFileName]);

  // Elapsed timer during app generation
  useEffect(() => {
    if (!generating) {
      setGenElapsedSec(0);
      return;
    }
    const started = Date.now();
    const timer = window.setInterval(() => {
      setGenElapsedSec(Math.floor((Date.now() - started) / 1000));
    }, 500);
    return () => window.clearInterval(timer);
  }, [generating]);

  // Instant zero-latency local diagnostics while typing
  const safeActiveCode = typeof activeCode === 'string' ? activeCode : '';
  const metrics = useMemo(
    () => analyzeCodeLocally(safeActiveCode, activeLanguage),
    [safeActiveCode, activeLanguage]
  );

  const diffLines = useMemo(() => {
    if (!optResult) return [];
    return computeLineDiff(safeActiveCode, optResult.optimizedCode);
  }, [safeActiveCode, optResult]);

  const diffStats = useMemo(() => {
    let added = 0;
    let removed = 0;
    for (const line of diffLines) {
      if (line.kind === 'add') added += 1;
      if (line.kind === 'remove') removed += 1;
    }
    return { added, removed };
  }, [diffLines]);

  const filteredWorkspaceFiles = useMemo(() => {
    if (!workspace) return [];
    const q = fileFilter.trim().toLowerCase();
    if (!q) return workspace.files;
    return workspace.files.filter((f) => f.path.toLowerCase().includes(q));
  }, [workspace, fileFilter]);

  const loadFileFromWorkspace = useCallback(
    async (projectDir: string, filePath: string, languageHint?: string) => {
      const fileData = await readWorkspaceFileApi(projectDir, filePath);
      const nextContent = typeof fileData.content === 'string' ? fileData.content : '';
      const nextLang = (fileData.language || languageHint || 'text').toLowerCase();
      setActiveWorkspaceFile(fileData.path);
      onFileNameChange(fileData.path);
      onLanguageChange(nextLang);
      lastAutoOptimizedRef.current = nextContent;
      onCodeChange(nextContent);
      setDirty(false);
      setOptResult(null);
      setOptError(null);
    },
    [onCodeChange, onFileNameChange, onLanguageChange]
  );

  const handleLoadWorkspace = useCallback(
    async (dirToLoad: string) => {
      const cleaned = (dirToLoad || '').trim();
      if (!cleaned) {
        setWorkspaceError('Debes indicar o elegir la ruta de una carpeta de proyecto válida.');
        return;
      }
      setWorkspaceError(null);
      setCheckResult(null);
      setExeBuildResult(null);
      setAutoFixStatus(null);
      setLoadingWorkspace(true);
      try {
        const scan = await openWorkspaceApi(cleaned);
        const resolvedDir = scan.projectDir || scan.rootDir || cleaned;
        setWorkspace({ ...scan, projectDir: resolvedDir });
        setWorkspaceDirInput(resolvedDir);
        onActivity(`Proyecto "${scan.projectName || scan.name || resolvedDir}" abierto (${scan.files.length} archivos).`);

        if (scan.files.length > 0) {
          const preferred =
            scan.files.find((f) => /(guardian|main|app|index)\.(py|ts|tsx|js|jsx)$/i.test(f.path)) ||
            scan.files.find((f) => /\.(py|ts|tsx|js|jsx)$/i.test(f.path)) ||
            scan.files[0];
          await loadFileFromWorkspace(resolvedDir, preferred.path, preferred.language);
        } else {
          setActiveWorkspaceFile(null);
        }
      } catch (err) {
        setWorkspaceError(err instanceof Error ? err.message : 'No se pudo abrir la carpeta.');
      } finally {
        setLoadingWorkspace(false);
      }
    },
    [loadFileFromWorkspace, onActivity]
  );

  const handlePickFolder = async (loadIntoEditor: boolean) => {
    setWorkspaceError(null);
    try {
      const res = await pickWorkspaceFolderApi();
      if (res.cancelled || !res.projectDir) return;
      if (loadIntoEditor) {
        setWorkspaceDirInput(res.projectDir);
        await handleLoadWorkspace(res.projectDir);
      } else {
        setTargetGenDir(res.projectDir);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'No se pudo abrir el selector de carpetas.';
      if (loadIntoEditor) setWorkspaceError(msg);
      else setGenError(msg);
    }
  };

  const handlePickCustomIcon = async () => {
    setWorkspaceError(null);
    try {
      const res = await authedJsonPost<{ cancelled: boolean; iconPath?: string }>('/api/workspace/pick-icon');
      if (res.cancelled || !res.iconPath) return;
      setCustomIconPath(res.iconPath);
      onActivity(`Icono personalizado seleccionado: ${res.iconPath}`);
    } catch (err) {
      setWorkspaceError(err instanceof Error ? err.message : 'No se pudo abrir el selector de iconos.');
    }
  };

  const handleSaveWorkspaceFile = async () => {
    if (!workspace || !activeWorkspaceFile) return;
    setSavingFile(true);
    setWorkspaceError(null);
    try {
      await writeWorkspaceFileApi(workspace.projectDir, activeWorkspaceFile, safeActiveCode);
      setDirty(false);
      onActivity(`Guardado en disco: ${activeWorkspaceFile}`);
    } catch (err) {
      setWorkspaceError(err instanceof Error ? err.message : 'No se pudo guardar el archivo.');
    } finally {
      setSavingFile(false);
    }
  };

  const handleRunCheck = async (checkId: string) => {
    if (!workspace) return;
    if (dirty && activeWorkspaceFile) {
      await handleSaveWorkspaceFile();
    }
    setRunningCheckId(checkId);
    setWorkspaceError(null);
    try {
      const res = await runWorkspaceCheckApi(workspace.projectDir, checkId);
      setCheckResult(res);
      onActivity(`${res.command}: ${res.ok ? 'OK' : `Error (${res.exitCode})`}`);
    } catch (err) {
      setWorkspaceError(err instanceof Error ? err.message : 'No se pudo ejecutar la prueba.');
    } finally {
      setRunningCheckId(null);
    }
  };

  const handleAutoFixLoop = async () => {
    if (!workspace || workspace.checks.length === 0) return;
    const primaryCheck = workspace.checks[0];
    setAutoFixing(true);
    setWorkspaceError(null);
    setAutoFixStatus('Ejecutando pruebas iniciales...');

    try {
      if (dirty && activeWorkspaceFile) {
        await handleSaveWorkspaceFile();
      }

      for (let attempt = 1; attempt <= 3; attempt++) {
        setAutoFixStatus(`Intento ${attempt}/3: ejecutando ${primaryCheck.label}...`);
        const res = await runWorkspaceCheckApi(workspace.projectDir, primaryCheck.id);
        setCheckResult(res);

        if (res.ok) {
          setAutoFixStatus(`Pruebas en verde en el intento ${attempt}.`);
          onActivity(`Bucle automático completado: ${primaryCheck.label} pasó en intento ${attempt}.`);
          return;
        }

        const targetFile =
          activeWorkspaceFile ||
          workspace.files.find((f) => /\.(py|ts|tsx|js|jsx)$/i.test(f.path))?.path ||
          workspace.files[0]?.path;
        if (!targetFile) break;

        setAutoFixStatus(`Intento ${attempt}/3: corrigiendo ${targetFile} con IA...`);
        const fileData = await readWorkspaceFileApi(workspace.projectDir, targetFile);
        const fixPrompt = `Corrige el siguiente fallo detectado al ejecutar "${res.command}":\n\n${res.output.slice(0, 2500)}`;
        const fixed = await optimizeCodeApi(
          fileData.content,
          fileData.language || activeLanguage,
          fixPrompt
        );
        await writeWorkspaceFileApi(workspace.projectDir, targetFile, fixed.optimizedCode);

        if (targetFile === activeWorkspaceFile) {
          lastAutoOptimizedRef.current = fixed.optimizedCode;
          onCodeChange(fixed.optimizedCode);
          setDirty(false);
        }
        setOptResult(fixed);
      }

      const finalCheck = await runWorkspaceCheckApi(workspace.projectDir, primaryCheck.id);
      setCheckResult(finalCheck);
      setAutoFixStatus(
        finalCheck.ok
          ? 'Pruebas superadas tras las correcciones automáticas.'
          : 'Se completaron 3 intentos. Revisa la salida de la última prueba.'
      );
    } catch (err) {
      setWorkspaceError(err instanceof Error ? err.message : 'Error en bucle automático.');
      setAutoFixStatus(null);
    } finally {
      setAutoFixing(false);
    }
  };

  const handleBuildExe = async () => {
    if (!workspace) return;
    if (dirty && activeWorkspaceFile) {
      await handleSaveWorkspaceFile();
    }
    setBuildingExe(true);
    setWorkspaceError(null);
    setExeBuildResult(null);
    try {
      const res = await authedJsonPost<ExeBuildResultWithIcon>('/api/workspace/build-exe', {
        projectDir: workspace.projectDir,
        customIconPath: customIconPath.trim() || undefined,
        description: lastGenDescription.trim() || undefined,
      });
      setExeBuildResult(res);
      onActivity(
        res.ok
          ? `Compilación .exe completada${res.exePath ? `: ${res.exePath}` : '.'}${res.iconPath ? ` (icono: ${res.iconPath})` : ''}`
          : 'Falló la compilación a .exe.'
      );
    } catch (err) {
      setWorkspaceError(err instanceof Error ? err.message : 'Error compilando .exe.');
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
      setOptProgress({
        step: 1,
        total: 3,
        percent: 20,
        label: 'Preparando código fuente',
        detail: `Leyendo ${activeFileName || 'archivo activo'} (${activeLanguage})...`,
      });
      try {
        const result = await optimizeCodeApi(sourceCode, activeLanguage, focus);
        setOptProgress({
          step: 3,
          total: 3,
          percent: 100,
          label: 'Optimización lista',
          detail: `${result.complexityBefore} → ${result.complexityAfter} · Pulsa "Aplicar" para pasarla al editor.`,
        });
        setOptResult(result);
        lastAutoOptimizedRef.current = sourceCode;
        onActivity(`Optimización completada: ${result.complexityBefore} → ${result.complexityAfter}`);
      } catch (err) {
        setOptProgress(null);
        setOptError(err instanceof Error ? err.message : 'No se pudo optimizar el código.');
      } finally {
        setOptimizing(false);
      }
    },
    [activeFileName, activeLanguage, focus, onActivity]
  );

  // Debounced real-time optimization when toggle is enabled
  useEffect(() => {
    if (!autoOptimize || mode !== 'optimizer') return;
    if (!safeActiveCode.trim() || safeActiveCode === lastAutoOptimizedRef.current) return;
    const timer = window.setTimeout(() => {
      void runOptimization(safeActiveCode);
    }, 2200);
    return () => window.clearTimeout(timer);
  }, [safeActiveCode, autoOptimize, mode, runOptimization]);

  const handleApplyOptimized = () => {
    if (!optResult) return;
    lastAutoOptimizedRef.current = optResult.optimizedCode;
    onCodeChange(optResult.optimizedCode);
    if (workspace && activeWorkspaceFile) {
      setDirty(true);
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

  const handleGenerateApp = async () => {
    if (!appPrompt.trim()) {
      setGenError('Describe qué aplicación quieres construir.');
      return;
    }
    setGenError(null);
    setArchiveNotice(null);
    setGenerating(true);

    const parsedStructure = folderStructureText
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);

    const hasTargetDir = Boolean(targetGenDir.trim());
    const totalSteps = hasTargetDir ? 4 : 3;

    setGenProgress({
      step: 1,
      total: totalSteps,
      percent: 18,
      label: 'Preparando arquitectura',
      detail:
        parsedStructure.length > 0
          ? `Organizando estructura solicitada (${parsedStructure.length} rutas)...`
          : 'Analizando requisitos y dependencias del stack...',
    });

    const timerStep2 = window.setTimeout(() => {
      setGenProgress((prev) =>
        prev && prev.step < 2
          ? {
              step: 2,
              total: totalSteps,
              percent: 48,
              label: 'Generando código con Gemini',
              detail: 'Escribiendo módulos, pruebas unitarias y configuración...',
            }
          : prev
      );
    }, 1400);

    const timerStep3 = window.setTimeout(() => {
      setGenProgress((prev) =>
        prev && prev.percent < 76
          ? {
              step: 2,
              total: totalSteps,
              percent: 72,
              label: 'Validando archivos generados',
              detail: 'Revisando imports, punto de entrada y estructura final...',
            }
          : prev
      );
    }, 6500);

    try {
      const result = await generateAppApi(
        appPrompt.trim(),
        stack,
        parsedStructure.length > 0 ? parsedStructure : undefined
      );
      window.clearTimeout(timerStep2);
      window.clearTimeout(timerStep3);

      setGeneratedApp(result);
      setLastGenDescription(`${result.appName} ${appPrompt.trim()} ${result.summary}`);
      setSelectedFileIdx(0);

      if (hasTargetDir) {
        setGenProgress({
          step: 3,
          total: totalSteps,
          percent: 88,
          label: 'Guardando archivos en disco',
          detail: `Creando ${result.files.length} archivos en ${targetGenDir.trim()}...`,
        });

        const scan = await materializeProjectApi(
          targetGenDir.trim(),
          result.files.map((f) => ({ path: f.path, content: f.content }))
        );
        const resolvedDir = scan.projectDir || scan.rootDir || targetGenDir.trim();
        setWorkspace({ ...scan, projectDir: resolvedDir });
        setWorkspaceDirInput(resolvedDir);
        if (scan.files.length > 0) {
          const first = scan.files[0];
          await loadFileFromWorkspace(resolvedDir, first.path, first.language);
        }
        setGenProgress({
          step: 4,
          total: totalSteps,
          percent: 100,
          label: 'Proyecto creado y listo',
          detail: `${result.files.length} archivos guardados en ${resolvedDir}.`,
        });
        setArchiveNotice(`Proyecto "${result.appName}" creado en disco (${resolvedDir}).`);
        onActivity(`Proyecto "${result.appName}" generado y guardado en ${resolvedDir}.`);
      } else {
        setGenProgress({
          step: 3,
          total: totalSteps,
          percent: 100,
          label: 'Generación completada',
          detail: `${result.files.length} archivos generados listos para revisar o descargar.`,
        });
        onActivity(`Aplicación "${result.appName}" generada (${result.files.length} archivos).`);
      }
    } catch (err) {
      window.clearTimeout(timerStep2);
      window.clearTimeout(timerStep3);
      setGenProgress(null);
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
    onFileNameChange(file.path);
    onLanguageChange(file.language.toLowerCase());
    lastAutoOptimizedRef.current = file.content;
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
            Edición local en disco, pruebas automáticas con bucle de corrección y compilación directa a{' '}
            <code className="font-mono text-[#FDE68A]">.exe</code> con icono automático o personalizado.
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
          {/* Local Disk Workspace Bar */}
          <div className="rounded-xl bg-[#11161D] border border-white/10 p-4 space-y-3">
            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                onClick={() => void handlePickFolder(true)}
                disabled={loadingWorkspace}
                className="h-9 px-3.5 rounded-lg bg-[#38BDF8]/15 hover:bg-[#38BDF8]/25 border border-[#38BDF8]/35 text-xs font-semibold text-[#7DD3FC] inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
              >
                <FolderOpen className="w-3.5 h-3.5" />
                <span>Abrir carpeta</span>
              </button>
              <input
                type="text"
                value={workspaceDirInput}
                onChange={(e) => setWorkspaceDirInput(e.target.value)}
                placeholder="Pega la ruta de tu proyecto en Windows (ej. C:\Proyectos\MiApp)"
                className="flex-1 min-w-[240px] h-9 px-3 rounded-lg bg-[#0B0F14] border border-white/10 font-mono text-xs text-[#F8FAFC] placeholder:text-[#64748B] focus:outline-none focus:border-[#38BDF8]"
              />
              <button
                type="button"
                onClick={() => void handleLoadWorkspace(workspaceDirInput)}
                disabled={loadingWorkspace || !(workspaceDirInput || '').trim()}
                className="h-9 px-3.5 rounded-lg border border-white/12 hover:bg-white/[0.06] disabled:opacity-50 text-xs font-medium text-[#E6EDF3] cursor-pointer whitespace-nowrap"
              >
                {loadingWorkspace ? 'Cargando...' : 'Cargar ruta'}
              </button>
              {activeWorkspaceFile && (
                <button
                  type="button"
                  onClick={() => void handleSaveWorkspaceFile()}
                  disabled={savingFile || !dirty}
                  className={`h-9 px-3.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer ${
                    dirty
                      ? 'bg-[#3FB950] hover:bg-[#46C958] text-[#0A0E14]'
                      : 'bg-[#3FB950]/15 border border-[#3FB950]/30 text-[#7EE787]'
                  }`}
                >
                  <Save className="w-3.5 h-3.5" />
                  <span>{savingFile ? 'Guardando...' : dirty ? 'Guardar' : 'Guardado'}</span>
                </button>
              )}
            </div>

            {workspaceError && <p className="text-xs text-[#FFA198]">{workspaceError}</p>}

            {workspace && (
              <div className="space-y-3 pt-2 border-t border-white/8">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs text-[#CBD5E1]">
                    Proyecto: <strong className="text-[#F8FAFC]">{workspace.projectName || workspace.name}</strong> (
                    {workspace.files.length} archivos)
                  </span>
                  <input
                    type="text"
                    value={fileFilter}
                    onChange={(e) => setFileFilter(e.target.value)}
                    placeholder="Filtrar archivo..."
                    className="h-8 w-52 px-2.5 rounded-md bg-[#0B0F14] border border-white/10 text-xs text-[#E6EDF3] placeholder:text-[#64748B] focus:outline-none focus:border-[#38BDF8]"
                  />
                </div>

                <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
                  {filteredWorkspaceFiles.map((file) => {
                    const selected = file.path === activeWorkspaceFile;
                    return (
                      <button
                        key={file.path}
                        type="button"
                        onClick={() => void loadFileFromWorkspace(workspace.projectDir, file.path, file.language)}
                        className={`px-2.5 py-1.5 rounded-md font-mono text-[11.5px] whitespace-nowrap shrink-0 border transition-colors cursor-pointer ${
                          selected
                            ? 'bg-[#38BDF8]/18 border-[#38BDF8]/50 text-[#F8FAFC]'
                            : 'bg-[#0B0F14] border-white/8 text-[#94A3B8] hover:text-[#E6EDF3]'
                        }`}
                      >
                        {file.path}
                      </button>
                    );
                  })}
                </div>

                {/* Optional Custom Icon Picker Row */}
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void handlePickCustomIcon()}
                    className="h-8 px-3 rounded-lg bg-[#0B0F14] hover:bg-white/[0.06] border border-white/12 text-xs text-[#CBD5E1] inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                  >
                    <ImageIcon className="w-3.5 h-3.5 text-[#38BDF8]" />
                    <span>Buscar icono</span>
                  </button>
                  <input
                    type="text"
                    value={customIconPath}
                    onChange={(e) => setCustomIconPath(e.target.value)}
                    placeholder="Icono personalizado (.ico / .png) — déjalo vacío para generar icono automático según la app"
                    className="flex-1 min-w-[240px] h-8 px-2.5 rounded-md bg-[#0B0F14] border border-white/10 font-mono text-[11.5px] text-[#E6EDF3] placeholder:text-[#64748B] focus:outline-none focus:border-[#38BDF8]"
                  />
                  {customIconPath && (
                    <button
                      type="button"
                      onClick={() => setCustomIconPath('')}
                      title="Quitar icono personalizado (volver a automático)"
                      className="h-8 px-2 rounded-md border border-white/10 hover:bg-white/[0.06] text-[#94A3B8] hover:text-[#F8FAFC] cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <span className="text-xs text-[#8B949E]">&gt;_ Pruebas y compilación:</span>
                  {workspace.checks.map((chk) => (
                    <button
                      key={chk.id}
                      type="button"
                      onClick={() => void handleRunCheck(chk.id)}
                      disabled={Boolean(runningCheckId) || autoFixing}
                      className="h-8 px-3 rounded-lg bg-[#0B0F14] hover:bg-white/[0.06] border border-white/12 text-xs font-mono text-[#E6EDF3] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                    >
                      <Play className="w-3 h-3 text-[#3FB950]" />
                      <span>{runningCheckId === chk.id ? 'Ejecutando...' : chk.label}</span>
                    </button>
                  ))}

                  {workspace.checks.length > 0 && (
                    <button
                      type="button"
                      onClick={() => void handleAutoFixLoop()}
                      disabled={autoFixing || Boolean(runningCheckId)}
                      className="h-8 px-3.5 rounded-lg bg-[#F59E0B] hover:bg-[#FBBF24] disabled:opacity-55 text-[#0A0E14] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Zap className="w-3.5 h-3.5" />
                      <span>{autoFixing ? 'Probando y corrigiendo...' : 'Bucle automático (test + fix)'}</span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => void handleBuildExe()}
                    disabled={!workspace.canBuildExe || buildingExe}
                    title={workspace.exeHint}
                    className="h-8 px-3.5 rounded-lg bg-[#38BDF8]/15 hover:bg-[#38BDF8]/25 disabled:opacity-45 border border-[#38BDF8]/35 text-xs font-semibold text-[#7DD3FC] inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Package className="w-3.5 h-3.5" />
                    <span>{buildingExe ? 'Compilando .exe...' : 'Compilar .exe'}</span>
                  </button>

                  {autoFixStatus && (
                    <span className="text-xs text-[#FDE68A] ml-1">{autoFixStatus}</span>
                  )}
                </div>

                {checkResult && (
                  <div
                    className={`rounded-lg border p-3 text-xs font-mono space-y-2 ${
                      checkResult.ok
                        ? 'border-[#3FB950]/35 bg-[#3FB950]/8 text-[#7EE787]'
                        : 'border-[#F85149]/40 bg-[#F85149]/10 text-[#FFA198]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span>
                        {checkResult.ok ? '✓' : '✕'} {checkResult.command} · {checkResult.durationMs}ms
                      </span>
                      {!checkResult.ok && !autoFixing && (
                        <button
                          type="button"
                          onClick={() => {
                            setFocus(
                              `Corrige este fallo detectado por ${checkResult.command}:\n${checkResult.output.slice(0, 1200)}`
                            );
                            void runOptimization(safeActiveCode);
                          }}
                          className="px-2.5 py-1 rounded bg-[#F59E0B] text-[#0A0E14] font-sans font-semibold text-[11px] inline-flex items-center gap-1 cursor-pointer"
                        >
                          <Wrench className="w-3 h-3" />
                          <span>Corregir fallo en archivo activo</span>
                        </button>
                      )}
                    </div>
                    <pre className="max-h-40 overflow-auto whitespace-pre-wrap text-[11.5px] text-[#E6EDF3]">
                      {checkResult.output}
                    </pre>
                  </div>
                )}

                {exeBuildResult && (
                  <div
                    className={`rounded-lg border p-3 text-xs font-mono space-y-1.5 ${
                      exeBuildResult.ok
                        ? 'border-[#38BDF8]/40 bg-[#38BDF8]/10 text-[#7DD3FC]'
                        : 'border-[#F85149]/40 bg-[#F85149]/10 text-[#FFA198]'
                    }`}
                  >
                    <div className="font-semibold">
                      {exeBuildResult.ok
                        ? `✓ Ejecutable generado (${exeBuildResult.durationMs}ms)${exeBuildResult.exePath ? `: ${exeBuildResult.exePath}` : ''}`
                        : `✕ Error compilando .exe (${exeBuildResult.command})`}
                    </div>
                    {exeBuildResult.iconPath && (
                      <div className="text-[11px] text-[#7EE787]">
                        ✓ Icono incrustado: {exeBuildResult.iconPath}
                      </div>
                    )}
                    <pre className="max-h-40 overflow-auto whitespace-pre-wrap text-[11.5px] text-[#E6EDF3]">
                      {exeBuildResult.output}
                    </pre>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Optimizer Controls */}
          <div className="flex flex-wrap items-center gap-2.5 p-3 rounded-xl bg-[#11161D] border border-white/8">
            <input
              type="text"
              value={activeFileName}
              onChange={(e) => onFileNameChange(e.target.value)}
              aria-label="Nombre del archivo"
              className="w-48 h-9 px-3 rounded-lg bg-[#0B0F14] border border-white/10 font-mono text-xs text-[#F8FAFC] focus:outline-none focus:border-[#38BDF8]"
            />
            <select
              value={activeLanguage}
              onChange={(e) => onLanguageChange(e.target.value)}
              aria-label="Lenguaje"
              className="h-9 px-2.5 rounded-lg bg-[#0B0F14] border border-white/10 text-xs text-[#E6EDF3] focus:outline-none focus:border-[#38BDF8]"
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
              placeholder="Instrucción u objetivo de optimización o mejora..."
              className="flex-1 min-w-[220px] h-9 px-3 rounded-lg bg-[#0B0F14] border border-white/10 text-xs text-[#E6EDF3] placeholder:text-[#64748B] focus:outline-none focus:border-[#38BDF8]"
            />
            <label className="inline-flex items-center gap-2 px-3 h-9 rounded-lg border border-white/10 bg-[#0B0F14] text-xs text-[#CBD5E1] cursor-pointer select-none whitespace-nowrap">
              <input
                type="checkbox"
                checked={autoOptimize}
                onChange={(e) => setAutoOptimize(e.target.checked)}
                className="accent-[#38BDF8]"
              />
              <Zap className="w-3.5 h-3.5 text-[#E5A00D]" />
              <span>En vivo</span>
            </label>
            <button
              type="button"
              onClick={onSendToDocs}
              className="h-9 px-3.5 rounded-lg border border-white/10 text-xs font-medium text-[#CBD5E1] hover:text-[#F8FAFC] hover:bg-white/[0.05] inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <FileText className="w-3.5 h-3.5" />
              <span>Documentar</span>
            </button>
            <button
              type="button"
              onClick={() => void runOptimization(safeActiveCode)}
              disabled={optimizing || !safeActiveCode.trim()}
              className="h-9 px-4 rounded-lg bg-[#38BDF8] hover:bg-[#7DD3FC] disabled:opacity-55 text-[#0A0E14] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              {optimizing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Wand2 className="w-3.5 h-3.5" />}
              <span>{optimizing ? 'Optimizando...' : 'Optimizar ahora'}</span>
            </button>
          </div>

          {/* Live Progress Bar for Optimizer */}
          {optProgress && (optimizing || optProgress.percent === 100) && (
            <div className="rounded-xl bg-[#0D1117] border border-[#38BDF8]/30 p-3.5 space-y-2">
              <div className="flex items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-2 text-[#E6EDF3] font-medium">
                  {optimizing ? (
                    <Loader2 className="w-3.5 h-3.5 text-[#38BDF8] animate-spin shrink-0" />
                  ) : (
                    <CheckCircle2 className="w-3.5 h-3.5 text-[#3FB950] shrink-0" />
                  )}
                  <span>
                    Paso {optProgress.step}/{optProgress.total}: {optProgress.label}
                  </span>
                </div>
                <span className="font-mono text-[11px] text-[#7DD3FC] tabular-nums">
                  {optProgress.percent}%{optimizing ? ` · ${optElapsedSec}s` : ''}
                </span>
              </div>
              <div className="h-2 w-full rounded-full bg-white/8 overflow-hidden">
                <div
                  className={`h-full rounded-full transition-all duration-500 ${
                    optProgress.percent === 100 ? 'bg-[#3FB950]' : 'bg-[#38BDF8]'
                  }`}
                  style={{ width: `${optProgress.percent}%` }}
                />
              </div>
              <p className="text-[11.5px] text-[#94A3B8]">{optProgress.detail}</p>
            </div>
          )}

          {/* Live Static Metrics Strip */}
          <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 rounded-xl bg-[#0F141B] border border-white/8 text-xs">
            <div className="flex flex-wrap items-center gap-5">
              <span className="text-[#94A3B8]">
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

            {metrics.diagnostics.length > 0 ? (
              <button
                type="button"
                onClick={() => setShowDiagnostics((v) => !v)}
                className="inline-flex items-center gap-1.5 text-[#FDE68A] hover:underline cursor-pointer"
              >
                <AlertTriangle className="w-3.5 h-3.5" />
                <span>
                  {metrics.diagnostics.length} hallazgo(s) en vivo ({showDiagnostics ? 'ocultar' : 'ver'})
                </span>
              </button>
            ) : (
              <span className="text-[#3FB950]">Sin alertas locales</span>
            )}
          </div>

          {showDiagnostics && metrics.diagnostics.length > 0 && (
            <div className="rounded-xl bg-[#11161D] border border-white/8 p-3 grid grid-cols-1 md:grid-cols-2 gap-2">
              {metrics.diagnostics.map((d) => (
                <div
                  key={d.id}
                  className="flex items-start gap-2.5 px-3 py-2 rounded-lg bg-[#0B0F14] border border-white/6 text-xs"
                >
                  {d.severity === 'error' ? (
                    <AlertTriangle className="w-3.5 h-3.5 text-[#F85149] shrink-0 mt-0.5" />
                  ) : d.severity === 'warn' ? (
                    <AlertTriangle className="w-3.5 h-3.5 text-[#F59E0B] shrink-0 mt-0.5" />
                  ) : (
                    <Info className="w-3.5 h-3.5 text-[#38BDF8] shrink-0 mt-0.5" />
                  )}
                  <div className="min-w-0">
                    <span className="font-mono text-[#94A3B8] mr-1.5">
                      [{d.category}
                      {d.line ? `:L${d.line}` : ''}]
                    </span>
                    <span className="text-[#CBD5E1]">{d.message}</span>
                  </div>
                </div>
              ))}
            </div>
          )}

          {optError && (
            <div className="p-3.5 rounded-lg border border-[#F85149]/40 bg-[#F85149]/10 text-sm text-[#FFA198]">
              {optError}
            </div>
          )}

          {/* Dual Pane Editor + Result/Diff */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <div className="rounded-xl bg-[#0D1117] border border-white/10 overflow-hidden flex flex-col">
              <div className="flex items-center justify-between px-4 py-2.5 border-b border-white/8 bg-[#11161D]">
                <span className="font-mono text-xs text-[#94A3B8]">{activeFileName}</span>
                <span className="text-xs text-[#6E7681]">
                  {metrics.lines} líneas · {metrics.characters} caracteres
                </span>
              </div>
              <textarea
                value={safeActiveCode}
                onChange={(e) => {
                  onCodeChange(e.target.value);
                  if (workspace && activeWorkspaceFile) setDirty(true);
                }}
                spellCheck={false}
                className="w-full h-[400px] p-4 bg-transparent font-mono text-[13px] leading-relaxed text-[#E6EDF3] resize-none focus:outline-none"
              />
            </div>

            <div className="rounded-xl bg-[#0D1117] border border-white/10 overflow-hidden flex flex-col">
              <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 border-b border-white/8 bg-[#11161D]">
                <div className="flex items-center gap-3">
                  <span className="text-xs font-medium text-[#CBD5E1]">Resultado optimizado</span>
                  {optResult && (
                    <div className="inline-flex rounded-md bg-[#0B0F14] p-0.5 border border-white/10">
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
                    Pulsa <strong className="text-[#E6EDF3]">Optimizar ahora</strong> o activa{' '}
                    <strong className="text-[#E6EDF3]">En vivo</strong> para recibir refactorización, diff línea por línea y mejoras.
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
            {/* Destination Folder Row */}
            <div className="flex flex-wrap items-center gap-2.5 pb-3 border-b border-white/8">
              <button
                type="button"
                onClick={() => void handlePickFolder(false)}
                className="h-9 px-3.5 rounded-lg bg-[#38BDF8]/15 hover:bg-[#38BDF8]/25 border border-[#38BDF8]/35 text-xs font-semibold text-[#7DD3FC] inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
              >
                <FolderPlus className="w-3.5 h-3.5" />
                <span>Elegir carpeta</span>
              </button>
              <input
                type="text"
                value={targetGenDir}
                onChange={(e) => setTargetGenDir(e.target.value)}
                placeholder="Carpeta destino en disco (opcional, ej. C:\Proyectos\MiGuardian)"
                className="flex-1 min-w-[240px] h-9 px-3 rounded-lg bg-[#0B0F14] border border-white/10 font-mono text-xs text-[#F8FAFC] placeholder:text-[#64748B] focus:outline-none focus:border-[#38BDF8]"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs text-[#8B949E] mr-1">Plantillas rápidas:</span>
              {APP_PRESETS.map((p) => (
                <button
                  key={p.label}
                  type="button"
                  onClick={() => {
                    setAppPrompt(p.prompt);
                    setStack(p.stack);
                    setFolderStructureText(p.structure.join('\n'));
                  }}
                  className="px-3 py-1 rounded-md border border-white/10 text-xs text-[#CBD5E1] hover:bg-white/[0.06] cursor-pointer whitespace-nowrap"
                >
                  {p.label}
                </button>
              ))}
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
              <div className="lg:col-span-6 space-y-3">
                <div>
                  <label className="block text-xs font-medium text-[#CBD5E1] mb-1.5">
                    Describe la aplicación o módulo que deseas construir
                  </label>
                  <textarea
                    rows={5}
                    value={appPrompt}
                    onChange={(e) => setAppPrompt(e.target.value)}
                    placeholder="Ej: Guardián para Panalcore en segundo plano con icono junto al reloj, lectura de .panal y pruebas unitarias."
                    className="w-full p-3 rounded-lg bg-[#0B0F14] border border-white/12 text-sm text-[#F8FAFC] placeholder:text-[#64748B] focus:outline-none focus:border-[#38BDF8]"
                  />
                </div>
                <div className="flex flex-col sm:flex-row gap-3">
                  <div className="flex-1">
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
                  <div className="sm:self-end">
                    <button
                      type="button"
                      onClick={() => void handleGenerateApp()}
                      disabled={generating}
                      className="w-full sm:w-auto h-10 px-4 rounded-lg bg-[#38BDF8] hover:bg-[#7DD3FC] disabled:opacity-55 text-[#0A0E14] text-sm font-semibold inline-flex items-center justify-center gap-2 cursor-pointer whitespace-nowrap"
                    >
                      {generating ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />}
                      <span>
                        {generating
                          ? 'Generando...'
                          : targetGenDir.trim()
                            ? 'Generar y crear en disco'
                            : 'Generar aplicación'}
                      </span>
                    </button>
                  </div>
                </div>
              </div>

              {/* Optional Folder Structure Builder */}
              <div className="lg:col-span-6 flex flex-col">
                <label className="block text-xs font-medium text-[#CBD5E1] mb-1.5">
                  Estructura de carpetas (opcional · una ruta por línea)
                </label>
                <textarea
                  rows={7}
                  value={folderStructureText}
                  onChange={(e) => setFolderStructureText(e.target.value)}
                  placeholder={'Core/Guardian.py\nCore/identidad.py\nmonitor/cpu.py\ntests/test_guardian.py\nrequirements.txt'}
                  className="flex-1 p-3 rounded-lg bg-[#0B0F14] border border-white/12 font-mono text-xs leading-relaxed text-[#7EE787] placeholder:text-[#64748B] focus:outline-none focus:border-[#38BDF8]"
                />
              </div>
            </div>

            {/* Live Progress Bar for App Generator */}
            {genProgress && (generating || genProgress.percent === 100) && (
              <div className="rounded-xl bg-[#0D1117] border border-[#38BDF8]/30 p-3.5 space-y-2">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <div className="flex items-center gap-2 text-[#E6EDF3] font-medium">
                    {generating ? (
                      <Loader2 className="w-3.5 h-3.5 text-[#38BDF8] animate-spin shrink-0" />
                    ) : (
                      <CheckCircle2 className="w-3.5 h-3.5 text-[#3FB950] shrink-0" />
                    )}
                    <span>
                      Paso {genProgress.step}/{genProgress.total}: {genProgress.label}
                    </span>
                  </div>
                  <span className="font-mono text-[11px] text-[#7DD3FC] tabular-nums">
                    {genProgress.percent}%{generating ? ` · ${genElapsedSec}s` : ''}
                  </span>
                </div>
                <div className="h-2 w-full rounded-full bg-white/8 overflow-hidden">
                  <div
                    className={`h-full rounded-full transition-all duration-500 ${
                      genProgress.percent === 100 ? 'bg-[#3FB950]' : 'bg-[#38BDF8]'
                    }`}
                    style={{ width: `${genProgress.percent}%` }}
                  />
                </div>
                <p className="text-[11.5px] text-[#94A3B8]">{genProgress.detail}</p>
              </div>
            )}

            {genError && <p className="text-sm text-[#FFA198]">{genError}</p>}
          </div>

          {generatedApp ? (
            <div className="space-y-5">
              <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 pb-4 border-b border-white/8">
                <div>
                  <h2 className="font-display text-xl font-semibold text-[#F8FAFC]">{generatedApp.appName}</h2>
                  <p className="text-sm text-[#94A3B8] mt-1">{generatedApp.summary}</p>
                  <p className="text-xs text-[#6E7681] mt-1">{generatedApp.stack.join(' · ')}</p>
                </div>
                <div className="flex flex-wrap items-center gap-2 shrink-0">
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
                        <span className="font-mono text-xs text-[#F1F5F9]">{selectedGenFile.path}</span>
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
                Elige una carpeta destino o una plantilla, define opcionalmente tu estructura de carpetas y genera tu proyecto completo.
              </p>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
