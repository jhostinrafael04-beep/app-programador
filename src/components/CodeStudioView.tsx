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
  Info,
  Package,
  Play,
  Save,
  Sparkles,
  Terminal,
  Wand2,
  XCircle,
  Zap,
} from 'lucide-react';
import {
  buildWorkspaceExeApi,
  generateAppApi,
  materializeProjectApi,
  openWorkspaceFolderApi,
  optimizeCodeApi,
  postVaultMessageApi,
  readWorkspaceFileApi,
  runWorkspaceCheckApi,
  saveWorkspaceFileApi,
} from '../api';
import type {
  CodeOptimizationResult,
  GeneratedAppResult,
  GeneratedFile,
  WorkspaceCheckOption,
  WorkspaceCheckResult,
  WorkspaceFileEntry,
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

type DesktopBridge = Window & {
  panalDesktop?: {
    selectFolder?: () => Promise<string | null>;
  };
};

const LANGUAGES = ['typescript', 'javascript', 'python', 'rust', 'go', 'sql', 'csharp'];

const APP_PRESETS = [
  {
    label: 'Guardián Python (.panal)',
    stack: 'Python + psutil + PyYAML + cryptography + pytest',
    prompt:
      'Crea una aplicación guardián con el objetivo de vigilar, diagnosticar y proteger el sistema, conectada a Panalcore mediante la carpeta .panal/ y con autodiagnóstico en pytest.',
    structure:
      'Core/Guardian.py\nCore/Permisos.py\nCore/identidad.py\nmonitor/cpu.py\nmonitor/ram.py\nmonitor/disco.py\nmonitor/temperatura.py\nmonitor/red.py\ndiagnostico/procesos.py\ndiagnostico/Servicios.py\ndiagnostico/errores.py\ndiagnostico/rendimiento.py\nLogs/.gitkeep\nconfiguracion/Guardian.yml\n.panal/.gitkeep\ntests/test_guardian.py\nrequirements.txt\npyproject.toml',
  },
  {
    label: 'API REST + Clean Arch',
    stack: 'TypeScript + Express + Zod',
    prompt:
      'API REST modular siguiendo Clean Architecture con validación estricta, manejo centralizado de errores, limitador de tasa y pruebas unitarias.',
    structure:
      'src/domain/entities.ts\nsrc/usecases/createItem.ts\nsrc/http/routes.ts\nsrc/server.ts\ntests/routes.test.ts\npackage.json',
  },
  {
    label: 'CLI de automatización',
    stack: 'Node.js + TypeScript',
    prompt:
      'Herramienta CLI extensible con subcomandos, validación de argumentos, salida coloreada y pruebas de integración.',
    structure: 'src/cli.ts\nsrc/commands/run.ts\nsrc/utils/logger.ts\ntests/cli.test.ts\npackage.json',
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

  // Workspace local, pruebas y compilación .exe
  const [workspaceRoot, setWorkspaceRoot] = useState<string | null>(null);
  const [workspaceName, setWorkspaceName] = useState<string>('');
  const [workspacePathInput, setWorkspacePathInput] = useState('');
  const [workspaceFiles, setWorkspaceFiles] = useState<WorkspaceFileEntry[]>([]);
  const [workspaceChecks, setWorkspaceChecks] = useState<WorkspaceCheckOption[]>([]);
  const [selectedWorkspaceFile, setSelectedWorkspaceFile] = useState<string | null>(null);
  const [diskSnapshot, setDiskSnapshot] = useState<string | null>(null);
  const [fileFilter, setFileFilter] = useState('');
  const [workspaceBusy, setWorkspaceBusy] = useState(false);
  const [savingDisk, setSavingDisk] = useState(false);
  const [runningCheckId, setRunningCheckId] = useState<string | null>(null);
  const [selectedCheckId, setSelectedCheckId] = useState<string>('');
  const [checkResult, setCheckResult] = useState<WorkspaceCheckResult | null>(null);
  const [workspaceError, setWorkspaceError] = useState<string | null>(null);
  const [buildingExe, setBuildingExe] = useState(false);

  // Bucle automático test + fix
  const [autoFixingLoop, setAutoFixingLoop] = useState(false);
  const [loopStatus, setLoopStatus] = useState<string | null>(null);

  // Optimizador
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

  // Generador + Carpeta destino arriba + Estructura derecha
  const [appPrompt, setAppPrompt] = useState('');
  const [stack, setStack] = useState('TypeScript + React + Node.js');
  const [folderStructure, setFolderStructure] = useState('');
  const [targetFolder, setTargetFolder] = useState('Core');
  const [newEntryName, setNewEntryName] = useState('');
  const [targetParentDir, setTargetParentDir] = useState('');
  const [materializing, setMaterializing] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [generatedApp, setGeneratedApp] = useState<GeneratedAppResult | null>(null);
  const [genError, setGenError] = useState<string | null>(null);
  const [selectedFileIdx, setSelectedFileIdx] = useState(0);
  const [zipping, setZipping] = useState(false);

  const isDirty = Boolean(
    workspaceRoot && selectedWorkspaceFile && diskSnapshot !== null && activeCode !== diskSnapshot
  );

  const filteredWorkspaceFiles = useMemo(() => {
    const q = fileFilter.trim().toLowerCase();
    if (!q) return workspaceFiles;
    return workspaceFiles.filter((f) => f.path.toLowerCase().includes(q));
  }, [workspaceFiles, fileFilter]);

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

  const loadFileFromDisk = useCallback(
    async (root: string, filePath: string) => {
      setWorkspaceError(null);
      try {
        const file = await readWorkspaceFileApi(root, filePath);
        setSelectedWorkspaceFile(file.path);
        setDiskSnapshot(file.content);
        lastAutoOptimizedRef.current = file.content;
        onFileNameChange(file.path);
        onLanguageChange(file.language);
        onCodeChange(file.content);
        setOptResult(null);
      } catch (err) {
        setWorkspaceError(err instanceof Error ? err.message : 'No se pudo leer el archivo.');
      }
    },
    [onCodeChange, onFileNameChange, onLanguageChange]
  );

  const applyScannedWorkspace = useCallback(
    async (scan: {
      rootPath: string;
      projectName: string;
      files: WorkspaceFileEntry[];
      checks: WorkspaceCheckOption[];
    }) => {
      setWorkspaceRoot(scan.rootPath);
      setWorkspaceName(scan.projectName);
      setWorkspacePathInput(scan.rootPath);
      setWorkspaceFiles(scan.files);
      setWorkspaceChecks(scan.checks);
      setSelectedCheckId(scan.checks[0]?.id ?? '');
      if (scan.files.length > 0) {
        await loadFileFromDisk(scan.rootPath, scan.files[0].path);
      } else {
        setSelectedWorkspaceFile(null);
        setDiskSnapshot(null);
      }
    },
    [loadFileFromDisk]
  );

  const openProjectFolder = useCallback(
    async (customPath?: string) => {
      setWorkspaceBusy(true);
      setWorkspaceError(null);
      setCheckResult(null);
      setLoopStatus(null);
      try {
        const scan = await openWorkspaceFolderApi(customPath);
        await applyScannedWorkspace(scan);
        onActivity(`Carpeta abierta: ${scan.projectName} (${scan.files.length} archivos).`);
      } catch (err) {
        setWorkspaceError(err instanceof Error ? err.message : 'No se pudo abrir la carpeta.');
      } finally {
        setWorkspaceBusy(false);
      }
    },
    [applyScannedWorkspace, onActivity]
  );

  const selectFolderNative = async (): Promise<string | null> => {
    const bridge = (window as DesktopBridge).panalDesktop;
    if (bridge?.selectFolder) {
      return bridge.selectFolder();
    }
    return null;
  };

  const handleBrowseNativeFolder = async () => {
    setWorkspaceError(null);
    const chosen = await selectFolderNative();
    if (chosen) {
      await openProjectFolder(chosen);
      return;
    }
    await openProjectFolder(workspacePathInput.trim() || undefined);
  };

  const handlePickTargetParentDir = async () => {
    const chosen = await selectFolderNative();
    if (chosen) setTargetParentDir(chosen);
  };

  const handleSaveToDisk = async () => {
    if (!workspaceRoot || !selectedWorkspaceFile) return;
    setSavingDisk(true);
    setWorkspaceError(null);
    setArchiveNotice(null);
    try {
      const saved = await saveWorkspaceFileApi(workspaceRoot, selectedWorkspaceFile, activeCode);
      setDiskSnapshot(activeCode);
      setArchiveNotice(`Guardado en disco: ${saved.path} (${saved.sizeBytes} bytes).`);
      onActivity(`Archivo guardado en disco: ${saved.path}`);
    } catch (err) {
      setWorkspaceError(err instanceof Error ? err.message : 'No se pudo guardar el archivo en disco.');
    } finally {
      setSavingDisk(false);
    }
  };

  const handleRunLocalCheck = async (checkId: string) => {
    if (!workspaceRoot || !checkId) return;
    setSelectedCheckId(checkId);
    setRunningCheckId(checkId);
    setWorkspaceError(null);
    setLoopStatus(null);
    try {
      const res = await runWorkspaceCheckApi(workspaceRoot, checkId);
      setCheckResult(res);
      onActivity(`${res.commandText}: ${res.passed ? 'OK' : `Fallo (${res.exitCode})`} (${res.durationMs}ms).`);
    } catch (err) {
      setWorkspaceError(err instanceof Error ? err.message : 'No se pudo ejecutar la prueba local.');
    } finally {
      setRunningCheckId(null);
    }
  };

  const handleAutoTestFixLoop = async (checkId: string, maxAttempts = 3) => {
    if (!workspaceRoot || !selectedWorkspaceFile || !checkId) return;
    setAutoFixingLoop(true);
    setWorkspaceError(null);
    let currentCode = activeCode;

    try {
      for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        setLoopStatus(`Intento ${attempt}/${maxAttempts}: ejecutando prueba...`);
        const res = await runWorkspaceCheckApi(workspaceRoot, checkId);
        setCheckResult(res);

        if (res.passed) {
          setLoopStatus(`Pruebas en verde en el intento ${attempt}.`);
          onActivity(`Bucle automático OK: ${res.commandText}`);
          return;
        }

        if (attempt === maxAttempts) {
          setLoopStatus(`Finalizó tras ${maxAttempts} intentos; revisa el último error.`);
          return;
        }

        setLoopStatus(`Intento ${attempt}/${maxAttempts}: corrigiendo ${selectedWorkspaceFile} con IA...`);
        const fixRes = await optimizeCodeApi(
          currentCode,
          activeLanguage,
          `Corrige el fallo en ${selectedWorkspaceFile} para pasar esta prueba:\n${res.output.slice(0, 3500)}`
        );

        currentCode = fixRes.optimizedCode;
        lastAutoOptimizedRef.current = currentCode;
        onCodeChange(currentCode);
        setOptResult(fixRes);

        setLoopStatus(`Intento ${attempt}/${maxAttempts}: guardando cambio en disco...`);
        await saveWorkspaceFileApi(workspaceRoot, selectedWorkspaceFile, currentCode);
        setDiskSnapshot(currentCode);
      }
    } catch (err) {
      setWorkspaceError(err instanceof Error ? err.message : 'Error en el bucle automático.');
    } finally {
      setAutoFixingLoop(false);
    }
  };

  const handleBuildProjectExe = async () => {
    if (!workspaceRoot) return;
    setBuildingExe(true);
    setWorkspaceError(null);
    try {
      const res = await buildWorkspaceExeApi(workspaceRoot);
      setCheckResult(res);
      onActivity(res.passed ? `EXE compilado en ${workspaceName}.` : 'Error compilando .exe.');
    } catch (err) {
      setWorkspaceError(err instanceof Error ? err.message : 'No se pudo compilar el .exe.');
    } finally {
      setBuildingExe(false);
    }
  };

  const runOptimization = useCallback(
    async (sourceCode: string, customFocus?: string) => {
      if (!sourceCode.trim()) return;
      setOptError(null);
      setArchiveNotice(null);
      setOptimizing(true);
      try {
        const result = await optimizeCodeApi(sourceCode, activeLanguage, customFocus ?? focus);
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

  const addStructureEntry = (isFolder: boolean) => {
    const clean = newEntryName.trim().replace(/^\/+|\/+$/g, '');
    if (!clean) return;
    const folderPrefix = targetFolder.trim().replace(/^\/+|\/+$/g, '');
    const entry = isFolder ? `${clean}/` : folderPrefix ? `${folderPrefix}/${clean}` : clean;
    setFolderStructure((prev) => (prev.trim() ? `${prev.trim()}\n${entry}` : entry));
    if (isFolder) setTargetFolder(clean);
    setNewEntryName('');
  };

  const materializeToFolder = useCallback(
    async (app: GeneratedAppResult, baseDir: string) => {
      setMaterializing(true);
      setGenError(null);
      try {
        const scan = await materializeProjectApi(
          baseDir,
          app.appName,
          app.files.map((f) => ({ path: f.path, content: f.content }))
        );
        setCheckResult(null);
        setLoopStatus(null);
        await applyScannedWorkspace(scan);
        setMode('optimizer');
        setArchiveNotice(
          `Proyecto creado automáticamente en ${scan.rootPath}. Ya puedes correr las pruebas, el bucle automático y compilar .exe.`
        );
        onActivity(`Proyecto "${scan.projectName}" creado en disco.`);
      } catch (err) {
        setGenError(err instanceof Error ? err.message : 'No se pudo crear la carpeta del proyecto.');
      } finally {
        setMaterializing(false);
      }
    },
    [applyScannedWorkspace, onActivity]
  );

  const handleGenerateApp = async () => {
    if (!appPrompt.trim()) {
      setGenError('Describe qué aplicación quieres construir.');
      return;
    }
    setGenError(null);
    setArchiveNotice(null);
    setGenerating(true);
    try {
      const result = await generateAppApi(appPrompt.trim(), stack, folderStructure);
      setGeneratedApp(result);
      setSelectedFileIdx(0);
      onActivity(`Aplicación "${result.appName}" generada (${result.files.length} archivos).`);

      if (targetParentDir.trim()) {
        await materializeToFolder(result, targetParentDir.trim());
      }
    } catch (err) {
      setGenError(err instanceof Error ? err.message : 'No se pudo generar la aplicación.');
    } finally {
      setGenerating(false);
    }
  };

  const handleCreateProjectInFolder = async () => {
    if (!generatedApp) return;
    if (!targetParentDir.trim()) {
      setGenError('Elige primero en qué carpeta de tu PC crear el proyecto.');
      return;
    }
    await materializeToFolder(generatedApp, targetParentDir.trim());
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
            '## Stack',
            ...generatedApp.stack.map((s) => `- ${s}`),
            '',
            '## Notas de arquitectura',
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
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-5 border-b border-white/8">
        <div>
          <h1 className="font-display text-2xl font-semibold text-[#F8FAFC] text-balance">
            Estudio de código
          </h1>
          <p className="text-sm text-[#94A3B8] mt-1">
            Crea proyectos en carpetas locales, edita archivo por archivo, ejecuta pruebas en bucle y compila a{' '}
            <code className="font-mono text-[#BAE6FD]">.exe</code> conectado a{' '}
            <code className="font-mono text-[#FDE68A]">.panal/</code>.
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
            Editor y pruebas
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
          <div className="rounded-xl border border-white/10 bg-[#11161D] p-4 space-y-3">
            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                onClick={handleBrowseNativeFolder}
                disabled={workspaceBusy}
                className="h-9 px-3.5 rounded-lg bg-[#38BDF8]/15 hover:bg-[#38BDF8]/25 border border-[#38BDF8]/35 text-xs font-semibold text-[#BAE6FD] inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
              >
                <FolderOpen className="w-3.5 h-3.5" />
                <span>{workspaceBusy ? 'Abriendo...' : 'Abrir carpeta'}</span>
              </button>
              <input
                type="text"
                value={workspacePathInput}
                onChange={(e) => setWorkspacePathInput(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && void openProjectFolder(workspacePathInput.trim() || undefined)}
                placeholder="Ruta local de tu proyecto (vacío = carpeta actual)..."
                className="flex-1 min-w-[220px] h-9 px-3 rounded-lg bg-[#0B0F14] border border-white/10 font-mono text-xs text-[#E6EDF3] placeholder:text-[#64748B] focus:outline-none focus:border-[#38BDF8]"
              />
              <button
                type="button"
                onClick={() => void openProjectFolder(workspacePathInput.trim() || undefined)}
                disabled={workspaceBusy}
                className="h-9 px-3 rounded-lg border border-white/12 text-xs text-[#CBD5E1] hover:bg-white/[0.06] cursor-pointer whitespace-nowrap"
              >
                Cargar ruta
              </button>
              {workspaceRoot && selectedWorkspaceFile && (
                <button
                  type="button"
                  onClick={handleSaveToDisk}
                  disabled={savingDisk || !isDirty}
                  className="h-9 px-3.5 rounded-lg bg-[#3FB950] hover:bg-[#56D364] disabled:opacity-45 text-[#0A0E14] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                >
                  <Save className="w-3.5 h-3.5" />
                  <span>{savingDisk ? 'Guardando...' : isDirty ? 'Guardar en disco' : 'Guardado'}</span>
                </button>
              )}
            </div>

            {workspaceRoot && (
              <div className="pt-2 border-t border-white/8 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-xs text-[#CBD5E1]">
                    Proyecto: <strong className="text-[#F8FAFC]">{workspaceName}</strong>{' '}
                    <span className="font-mono text-[#8B949E]">({workspaceFiles.length} archivos)</span>
                  </div>
                  <input
                    type="text"
                    value={fileFilter}
                    onChange={(e) => setFileFilter(e.target.value)}
                    placeholder="Filtrar archivo..."
                    className="h-7 px-2.5 rounded bg-[#0B0F14] border border-white/10 text-xs text-[#E6EDF3] w-48 focus:outline-none focus:border-[#38BDF8]"
                  />
                </div>

                <div className="flex gap-1.5 overflow-x-auto pb-1">
                  {filteredWorkspaceFiles.slice(0, 50).map((f) => {
                    const active = f.path === selectedWorkspaceFile;
                    return (
                      <button
                        key={f.path}
                        type="button"
                        onClick={() => void loadFileFromDisk(workspaceRoot, f.path)}
                        className={`px-2.5 py-1 rounded-md font-mono text-[11px] whitespace-nowrap border cursor-pointer transition-colors ${
                          active
                            ? 'bg-[#38BDF8]/18 border-[#38BDF8]/50 text-[#F8FAFC]'
                            : 'bg-[#0B0F14] border-white/10 text-[#94A3B8] hover:text-[#E6EDF3]'
                        }`}
                      >
                        {f.path}
                      </button>
                    );
                  })}
                </div>

                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <span className="text-xs text-[#8B949E] inline-flex items-center gap-1">
                    <Terminal className="w-3.5 h-3.5" />
                    Pruebas y compilación:
                  </span>
                  {workspaceChecks.map((chk) => (
                    <button
                      key={chk.id}
                      type="button"
                      disabled={runningCheckId !== null || autoFixingLoop || buildingExe}
                      onClick={() => void handleRunLocalCheck(chk.id)}
                      className="h-7 px-2.5 rounded-md border border-white/12 bg-[#0B0F14] hover:bg-white/[0.06] disabled:opacity-50 text-[11px] font-mono text-[#E6EDF3] inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Play className="w-3 h-3 text-[#3FB950]" />
                      <span>{runningCheckId === chk.id ? 'Ejecutando...' : chk.label}</span>
                    </button>
                  ))}
                  {workspaceChecks.length > 0 && (
                    <button
                      type="button"
                      disabled={
                        autoFixingLoop ||
                        buildingExe ||
                        runningCheckId !== null ||
                        !selectedWorkspaceFile
                      }
                      onClick={() =>
                        void handleAutoTestFixLoop(selectedCheckId || workspaceChecks[0].id)
                      }
                      className="h-7 px-3 rounded-md bg-[#D97706] hover:bg-[#E5A00D] disabled:opacity-50 text-[#0B0F14] text-[11px] font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Zap className="w-3 h-3" />
                      <span>{autoFixingLoop ? 'Probando y corrigiendo...' : 'Bucle automático (test + fix)'}</span>
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={buildingExe || autoFixingLoop || runningCheckId !== null}
                    onClick={handleBuildProjectExe}
                    className="h-7 px-3 rounded-md border border-[#38BDF8]/40 bg-[#38BDF8]/15 hover:bg-[#38BDF8]/25 disabled:opacity-50 text-[#BAE6FD] text-[11px] font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Package className="w-3 h-3" />
                    <span>{buildingExe ? 'Compilando .exe...' : 'Compilar .exe'}</span>
                  </button>
                  {loopStatus && <span className="text-xs text-[#FDE68A]">{loopStatus}</span>}
                </div>

                {checkResult && (
                  <div
                    className={`rounded-lg border p-3 space-y-2 ${
                      checkResult.passed
                        ? 'border-[#3FB950]/35 bg-[#3FB950]/8'
                        : 'border-[#F85149]/35 bg-[#F85149]/8'
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <div className="flex items-center gap-2 font-mono">
                        {checkResult.passed ? (
                          <CheckCircle2 className="w-4 h-4 text-[#3FB950]" />
                        ) : (
                          <XCircle className="w-4 h-4 text-[#F85149]" />
                        )}
                        <span className="text-[#F8FAFC]">{checkResult.commandText}</span>
                        <span className="text-[#8B949E]">· {checkResult.durationMs}ms</span>
                      </div>
                      {!checkResult.passed && selectedWorkspaceFile && checkResult.checkId !== 'exe:build' && (
                        <button
                          type="button"
                          onClick={() =>
                            void runOptimization(
                              activeCode,
                              `Corrige este fallo detectado al ejecutar ${checkResult.commandText}:\n${checkResult.output.slice(0, 2500)}`
                            )
                          }
                          disabled={optimizing}
                          className="h-7 px-2.5 rounded bg-[#D97706] hover:bg-[#E5A00D] text-[#0B0F14] text-[11px] font-semibold cursor-pointer"
                        >
                          Corregir fallo en archivo activo
                        </button>
                      )}
                    </div>
                    <pre className="max-h-44 overflow-auto text-[11.5px] font-mono text-[#CBD5E1] whitespace-pre-wrap">
                      {checkResult.output}
                    </pre>
                  </div>
                )}
              </div>
            )}

            {workspaceError && <p className="text-xs text-[#FFA198]">{workspaceError}</p>}
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <input
              type="text"
              value={activeFileName}
              onChange={(e) => onFileNameChange(e.target.value)}
              aria-label="Nombre de archivo"
              className="h-9 px-3 rounded-lg bg-[#11161D] border border-white/10 font-mono text-xs text-[#F8FAFC] w-48 focus:outline-none focus:border-[#38BDF8]"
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
                <span className="font-mono text-xs text-[#CBD5E1]">
                  {activeFileName}
                  {isDirty ? ' *' : ''}
                </span>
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
                    Pulsa <strong className="text-[#E6EDF3]">Optimizar ahora</strong> o activa{' '}
                    <strong className="text-[#E6EDF3]">En vivo</strong> para refactorizar, o abre tu proyecto arriba para ejecutar pruebas en bucle.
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
                    setFolderStructure(p.structure);
                  }}
                  className="px-3 py-1 rounded-md border border-white/10 text-xs text-[#CBD5E1] hover:bg-white/[0.06] cursor-pointer whitespace-nowrap"
                >
                  {p.label}
                </button>
              ))}
            </div>

            {/* BARRA SUPERIOR: Carpeta destino en tu PC antes de generar */}
            <div className="rounded-lg bg-[#0B0F14] border border-white/10 p-3 flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                onClick={handlePickTargetParentDir}
                className="h-9 px-3.5 rounded-lg bg-[#38BDF8]/15 hover:bg-[#38BDF8]/25 border border-[#38BDF8]/35 text-xs font-semibold text-[#BAE6FD] inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
              >
                <FolderOpen className="w-3.5 h-3.5" />
                <span>Elegir carpeta</span>
              </button>
              <input
                type="text"
                value={targetParentDir}
                onChange={(e) => setTargetParentDir(e.target.value)}
                placeholder="Dónde guardar el proyecto en tu PC (ej: C:\Proyectos). Si la llenas, se guarda solo al terminar."
                className="flex-1 min-w-[240px] h-9 px-3 rounded-lg bg-[#11161D] border border-white/10 font-mono text-xs text-[#E6EDF3] placeholder:text-[#64748B] focus:outline-none focus:border-[#38BDF8]"
              />
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
              {/* LADO IZQUIERDO: Idea y stack */}
              <div className="lg:col-span-7 flex flex-col justify-between gap-3">
                <div>
                  <label className="block text-xs font-medium text-[#CBD5E1] mb-1.5">
                    Describe la aplicación o módulo que deseas construir
                  </label>
                  <textarea
                    rows={6}
                    value={appPrompt}
                    onChange={(e) => setAppPrompt(e.target.value)}
                    placeholder="Ej: Crea una aplicación guardián con el objetivo de vigilar, diagnosticar y proteger..."
                    className="w-full p-3 rounded-lg bg-[#0B0F14] border border-white/12 text-sm text-[#F8FAFC] placeholder:text-[#64748B] focus:outline-none focus:border-[#38BDF8]"
                  />
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
                  <div className="sm:col-span-2">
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
                    disabled={generating || materializing}
                    className="h-10 rounded-lg bg-[#38BDF8] hover:bg-[#7DD3FC] disabled:opacity-55 text-[#0A0E14] text-sm font-semibold inline-flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <Sparkles className="w-4 h-4" />
                    <span>
                      {materializing
                        ? 'Guardando en disco...'
                        : generating
                          ? 'Generando...'
                          : targetParentDir.trim()
                            ? 'Generar y crear en disco'
                            : 'Generar aplicación'}
                    </span>
                  </button>
                </div>
              </div>

              {/* COSTADO DERECHO: Estructura de carpetas */}
              <div className="lg:col-span-5 rounded-lg bg-[#0B0F14] border border-white/12 p-3 flex flex-col gap-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-[#F8FAFC]">
                    Estructura de carpetas (opcional)
                  </span>
                  <button
                    type="button"
                    onClick={() => setFolderStructure('')}
                    className="text-[11px] text-[#8B949E] hover:text-[#F8FAFC] cursor-pointer"
                  >
                    Limpiar
                  </button>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <input
                    type="text"
                    value={targetFolder}
                    onChange={(e) => setTargetFolder(e.target.value)}
                    placeholder="Carpeta destino (ej: Core)"
                    className="h-8 px-2.5 rounded bg-[#11161D] border border-white/10 text-xs text-[#E6EDF3] font-mono focus:outline-none focus:border-[#38BDF8]"
                  />
                  <input
                    type="text"
                    value={newEntryName}
                    onChange={(e) => setNewEntryName(e.target.value)}
                    onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), addStructureEntry(false))}
                    placeholder="Archivo o carpeta..."
                    className="h-8 px-2.5 rounded bg-[#11161D] border border-white/10 text-xs text-[#E6EDF3] font-mono focus:outline-none focus:border-[#38BDF8]"
                  />
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => addStructureEntry(true)}
                    className="h-7 px-2.5 rounded border border-white/12 bg-white/[0.04] hover:bg-white/[0.08] text-[11px] text-[#CBD5E1] cursor-pointer"
                  >
                    + Carpeta
                  </button>
                  <button
                    type="button"
                    onClick={() => addStructureEntry(false)}
                    className="h-7 px-2.5 rounded border border-[#38BDF8]/35 bg-[#38BDF8]/12 hover:bg-[#38BDF8]/20 text-[11px] text-[#BAE6FD] cursor-pointer"
                  >
                    + Archivo en carpeta
                  </button>
                </div>

                <textarea
                  rows={5}
                  value={folderStructure}
                  onChange={(e) => setFolderStructure(e.target.value)}
                  placeholder={'Core/Guardian.py\nCore/Permisos.py\nmonitor/cpu.py\nconfiguracion/Guardian.yml'}
                  className="w-full flex-1 p-2.5 rounded bg-[#11161D] border border-white/10 font-mono text-xs text-[#7EE787] placeholder:text-[#475569] focus:outline-none focus:border-[#38BDF8]"
                />
              </div>
            </div>
            {genError && <p className="text-sm text-[#FFA198]">{genError}</p>}
          </div>

          {generatedApp ? (
            <div className="space-y-5">
              <div className="flex flex-col xl:flex-row xl:items-end justify-between gap-4 pb-4 border-b border-white/8">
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
                    onClick={handleCreateProjectInFolder}
                    disabled={materializing}
                    className="h-9 px-4 rounded-lg bg-[#3FB950] hover:bg-[#56D364] disabled:opacity-55 text-[#0A0E14] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <FolderOpen className="w-3.5 h-3.5" />
                    <span>{materializing ? 'Creando...' : 'Crear en carpeta y probar'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleArchiveGeneratedApp}
                    disabled={archiving}
                    className="h-9 px-3.5 rounded-lg border border-[#D97706]/40 bg-[#D97706]/12 hover:bg-[#D97706]/20 text-xs font-medium text-[#FDE68A] inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Archive className="w-3.5 h-3.5" />
                    <span>Archivar .panal</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleDownloadProjectZip}
                    disabled={zipping}
                    className="h-9 px-3.5 rounded-lg bg-[#38BDF8] hover:bg-[#7DD3FC] text-[#0A0E14] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <FolderArchive className="w-3.5 h-3.5" />
                    <span>{zipping ? 'Empaquetando...' : 'Descargar (.zip)'}</span>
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
                Elige arriba la carpeta de tu PC, describe tu app a la izquierda, arma las subcarpetas a la derecha y pulsa{' '}
                <strong className="text-[#E6EDF3]">Generar y crear en disco</strong>.
              </p>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
