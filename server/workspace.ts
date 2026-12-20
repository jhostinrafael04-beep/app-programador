import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { resolveOrGenerateProjectIcon } from './iconGenerator.ts';
import type {
  WorkspaceCheckOption,
  WorkspaceCheckResult,
  WorkspaceExeBuildResult,
  WorkspaceFileEntry,
  WorkspaceScanResult,
} from '../src/types.ts';

export interface WorkspaceExeBuildResultWithIcon extends WorkspaceExeBuildResult {
  iconPath?: string;
}

const IGNORED_DIRS = new Set([
  'node_modules',
  '.git',
  'dist',
  'dist-server',
  'release',
  'build',
  '__pycache__',
  '.pytest_cache',
  '.venv',
  'venv',
  'env',
  '.mypy_cache',
  '.ruff_cache',
  '.panal',
]);

const MAX_FILES_SCAN = 250;
const MAX_TEXT_FILE_BYTES = 512 * 1024;

function stripAnsi(text: string): string {
  return text.replace(/\x1B\[[0-?]*[ -/]*[@-~]/g, '');
}

function normalizeRootDir(rawDir: string): string {
  const cleaned = typeof rawDir === 'string' ? rawDir.trim() : '';
  if (!cleaned || cleaned === 'undefined' || cleaned === 'null') {
    throw new Error('Debes indicar o elegir la ruta de una carpeta de proyecto válida.');
  }
  return path.resolve(cleaned);
}

function resolveSafePath(rootDir: string, relativePath: string): { safeRel: string; fullPath: string } {
  const cleaned = (relativePath || '')
    .replace(/\\/g, '/')
    .replace(/^\/+/, '')
    .trim();

  if (!cleaned || cleaned === 'undefined' || cleaned === 'null') {
    throw new Error('Ruta de archivo inválida.');
  }

  const fullPath = path.resolve(rootDir, cleaned);
  const relFromRoot = path.relative(rootDir, fullPath);

  if (relFromRoot.startsWith('..') || path.isAbsolute(relFromRoot)) {
    throw new Error('Acceso denegado: la ruta sale fuera de la carpeta del proyecto.');
  }

  return {
    safeRel: relFromRoot.replace(/\\/g, '/'),
    fullPath,
  };
}

function detectLanguage(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  const base = path.basename(filePath).toLowerCase();
  if (base === 'dockerfile') return 'dockerfile';
  switch (ext) {
    case '.py':
      return 'python';
    case '.ts':
    case '.tsx':
      return 'typescript';
    case '.js':
    case '.jsx':
    case '.mjs':
    case '.cjs':
      return 'javascript';
    case '.json':
      return 'json';
    case '.yml':
    case '.yaml':
      return 'yaml';
    case '.toml':
      return 'toml';
    case '.ini':
    case '.cfg':
      return 'ini';
    case '.md':
      return 'markdown';
    case '.html':
    case '.htm':
      return 'html';
    case '.css':
      return 'css';
    case '.sh':
    case '.bat':
    case '.ps1':
      return 'shell';
    default:
      return 'text';
  }
}

function collectFilesSync(rootDir: string): WorkspaceFileEntry[] {
  const entries: WorkspaceFileEntry[] = [];

  function walk(currentDir: string) {
    if (entries.length >= MAX_FILES_SCAN) return;
    const dirents = fs.readdirSync(currentDir, { withFileTypes: true });
    dirents.sort((a, b) => {
      if (a.isDirectory() && !b.isDirectory()) return -1;
      if (!a.isDirectory() && b.isDirectory()) return 1;
      return a.name.localeCompare(b.name);
    });

    for (const dirent of dirents) {
      if (entries.length >= MAX_FILES_SCAN) break;
      if (dirent.isDirectory()) {
        if (IGNORED_DIRS.has(dirent.name) || dirent.name.startsWith('.')) {
          continue;
        }
        walk(path.join(currentDir, dirent.name));
      } else if (dirent.isFile()) {
        const full = path.join(currentDir, dirent.name);
        const rel = path.relative(rootDir, full).replace(/\\/g, '/');
        const stat = fs.statSync(full);
        if (stat.size <= MAX_TEXT_FILE_BYTES) {
          entries.push({
            path: rel,
            name: path.posix.basename(rel),
            size: stat.size,
            language: detectLanguage(rel),
          } as WorkspaceFileEntry);
        }
      }
    }
  }

  walk(rootDir);
  return entries;
}

function inferProjectDescriptionSync(
  rootDir: string,
  files: WorkspaceFileEntry[],
  explicitDescription?: string,
  entryRelPath?: string
): string {
  const parts: string[] = [];
  if (explicitDescription?.trim()) {
    parts.push(explicitDescription.trim());
  }

  for (const docName of ['README.md', 'ARQUITECTURA.md', 'readme.md']) {
    const docPath = path.join(rootDir, docName);
    if (fs.existsSync(docPath)) {
      try {
        parts.push(fs.readFileSync(docPath, 'utf8').slice(0, 300));
        break;
      } catch {
        // ignore read error
      }
    }
  }

  if (entryRelPath) {
    const entryFull = path.join(rootDir, entryRelPath);
    if (fs.existsSync(entryFull)) {
      try {
        parts.push(fs.readFileSync(entryFull, 'utf8').slice(0, 300));
      } catch {
        // ignore read error
      }
    }
  }

  parts.push(
    files
      .slice(0, 20)
      .map((f) => f.path)
      .join(' ')
  );

  return parts.join(' ').slice(0, 500);
}

function runCommand(
  cmd: string,
  args: string[],
  cwd: string,
  timeoutMs = 180_000
): Promise<{ ok: boolean; exitCode: number; output: string; durationMs: number }> {
  const started = Date.now();
  return new Promise((resolve) => {
    const child = spawn(cmd, args, {
      cwd,
      shell: process.platform === 'win32',
      windowsHide: true,
      env: {
        ...process.env,
        NO_COLOR: '1',
        FORCE_COLOR: '0',
        TERM: 'dumb',
        PYTHONIOENCODING: 'utf-8',
      },
    });

    let stdout = '';
    let stderr = '';
    let settled = false;

    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        child.kill('SIGKILL');
        resolve({
          ok: false,
          exitCode: 124,
          output: stripAnsi(`${stdout}\n${stderr}\n[Tiempo límite excedido tras ${Math.round(timeoutMs / 1000)}s]`.trim()),
          durationMs: Date.now() - started,
        });
      }
    }, timeoutMs);

    child.stdout?.on('data', (chunk) => {
      stdout += chunk.toString();
    });
    child.stderr?.on('data', (chunk) => {
      stderr += chunk.toString();
    });

    child.on('error', (err) => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        resolve({
          ok: false,
          exitCode: 1,
          output: stripAnsi(`${stdout}\n${stderr}\n${err.message}`.trim()),
          durationMs: Date.now() - started,
        });
      }
    });

    child.on('close', (code) => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        const combined = stripAnsi([stdout.trim(), stderr.trim()].filter(Boolean).join('\n'));
        resolve({
          ok: code === 0,
          exitCode: typeof code === 'number' ? code : 1,
          output: combined || (code === 0 ? 'Ejecución completada sin errores.' : 'El proceso terminó con errores.'),
          durationMs: Date.now() - started,
        });
      }
    });
  });
}

async function resolvePythonExecutable(cwd: string): Promise<string> {
  const candidates = process.platform === 'win32' ? ['python', 'py', 'python3'] : ['python3', 'python'];
  for (const cmd of candidates) {
    const res = await runCommand(cmd, ['--version'], cwd, 8_000);
    if (res.ok) return cmd;
  }
  return 'python';
}

interface PythonEntrypointInfo {
  relPath: string;
  fullPath: string;
  packageDir?: string;
  moduleName?: string;
  usesRelativeImports: boolean;
}

function findPythonEntrypointSync(rootDir: string, files: WorkspaceFileEntry[]): PythonEntrypointInfo | null {
  const pyFiles = files.filter((f) => {
    if (!f.path.toLowerCase().endsWith('.py')) return false;
    const lower = f.path.toLowerCase();
    const base = path.posix.basename(lower);
    if (
      lower.startsWith('tests/') ||
      lower.includes('/tests/') ||
      base.startsWith('test_') ||
      base.endsWith('_test.py') ||
      base === 'conftest.py'
    ) {
      return false;
    }
    return true;
  });

  if (pyFiles.length === 0) return null;

  let best: { file: WorkspaceFileEntry; score: number; content: string } | null = null;

  for (const file of pyFiles) {
    const full = path.join(rootDir, file.path);
    let content = '';
    try {
      content = fs.readFileSync(full, 'utf8');
    } catch {
      continue;
    }

    const lowerPath = file.path.toLowerCase();
    const base = path.posix.basename(lowerPath);
    const depth = file.path.split('/').length;
    let score = 0;

    if (/if\s+__name__\s*==\s*['"]__main__['"]/.test(content)) score += 100;
    if (base === 'guardian.py') score += 60;
    else if (base === 'main.py') score += 55;
    else if (base === 'app.py') score += 50;
    else if (base === 'run.py') score += 45;
    else if (base === 'cli.py') score += 40;
    else if (base === '__main__.py') score += 35;

    if (depth === 1) score += 20;
    else if (depth === 2) score += 12;

    if (lowerPath.startsWith('core/') || lowerPath.startsWith('panal_guardian/') || lowerPath.startsWith('src/')) {
      score += 10;
    }

    if (!best || score > best.score) {
      best = { file, score, content };
    }
  }

  if (!best) return null;

  const rel = best.file.path;
  const parts = rel.split('/');
  const packageDir = parts.length > 1 ? parts[0] : undefined;
  const moduleName = rel.replace(/\.py$/i, '').replace(/\//g, '.');
  const usesRelativeImports = /^\s*from\s+\./m.test(best.content);

  return {
    relPath: rel,
    fullPath: path.join(rootDir, rel),
    packageDir,
    moduleName,
    usesRelativeImports,
  };
}

function detectChecks(rootDir: string, files: WorkspaceFileEntry[]): WorkspaceCheckOption[] {
  const checks: WorkspaceCheckOption[] = [];
  const hasPkgJson = fs.existsSync(path.join(rootDir, 'package.json'));
  const hasPy = files.some((f) => f.language === 'python');

  if (hasPkgJson) {
    try {
      const pkg = JSON.parse(fs.readFileSync(path.join(rootDir, 'package.json'), 'utf8'));
      const scripts = pkg?.scripts || {};
      if (scripts.test && !String(scripts.test).includes('no test specified')) {
        checks.push({ id: 'npm-test', label: 'npm test', command: 'npm test' });
      }
      if (scripts.build) {
        checks.push({ id: 'npm-build', label: 'npm run build', command: 'npm run build' });
      }
      if (scripts.lint) {
        checks.push({ id: 'npm-lint', label: 'npm run lint', command: 'npm run lint' });
      }
    } catch {
      // ignore invalid package.json
    }
  }

  if (hasPy) {
    checks.push({ id: 'pytest', label: 'pytest', command: 'python -m pytest' });
    checks.push({ id: 'py-compile', label: 'Sintaxis Python', command: 'python -m py_compile' });
  }

  return checks;
}

function inspectExeCapabilitySync(
  rootDir: string,
  files: WorkspaceFileEntry[]
): { canBuildExe: boolean; exeHint: string } {
  const hasElectronBuilder = fs.existsSync(path.join(rootDir, 'electron-builder.json'));
  if (hasElectronBuilder) {
    return {
      canBuildExe: true,
      exeHint: 'Proyecto Electron detectado: listo para compilar instalador/ejecutable Windows (.exe) con icono propio.',
    };
  }

  const pyEntry = findPythonEntrypointSync(rootDir, files);
  if (pyEntry) {
    return {
      canBuildExe: true,
      exeHint: `Entrada Python detectada (${pyEntry.relPath}): compilará en modo silencioso (--noconsole) con icono automático o personalizado.`,
    };
  }

  return {
    canBuildExe: false,
    exeHint: 'No se detectó punto de entrada Python (.py ejecutable) ni electron-builder.json para compilar .exe.',
  };
}

export function scanWorkspaceProject(projectDir: string): WorkspaceScanResult {
  const rootDir = normalizeRootDir(projectDir);
  if (!fs.existsSync(rootDir)) {
    throw new Error(`La carpeta no existe en disco: ${rootDir}`);
  }
  const stat = fs.statSync(rootDir);
  if (!stat.isDirectory()) {
    throw new Error(`La ruta no es una carpeta: ${rootDir}`);
  }

  const files = collectFilesSync(rootDir);
  const checks = detectChecks(rootDir, files);
  const { canBuildExe, exeHint } = inspectExeCapabilitySync(rootDir, files);
  const name = path.basename(rootDir) || rootDir;

  return {
    rootDir,
    projectDir: rootDir,
    name,
    projectName: name,
    files,
    checks,
    canBuildExe,
    exeHint,
  } as WorkspaceScanResult;
}

export const scanWorkspace = scanWorkspaceProject;

export function writeGeneratedProjectToDisk(
  projectDirOrOpts:
    | string
    | {
        rootDir?: string;
        projectDir?: string;
        targetDir?: string;
        files?: Array<{ path: string; content: string }>;
      },
  maybeFilesOrFolder?: Array<{ path: string; content: string }> | string,
  maybeFilesThird?: Array<{ path: string; content: string }>
): WorkspaceScanResult {
  let rawDir = '';
  let files: Array<{ path: string; content: string }> = [];

  if (typeof projectDirOrOpts === 'string') {
    if (typeof maybeFilesOrFolder === 'string') {
      rawDir = path.join(projectDirOrOpts, maybeFilesOrFolder);
      files = maybeFilesThird || [];
    } else {
      rawDir = projectDirOrOpts;
      files = maybeFilesOrFolder || [];
    }
  } else {
    rawDir = projectDirOrOpts?.rootDir || projectDirOrOpts?.projectDir || projectDirOrOpts?.targetDir || '';
    files = projectDirOrOpts?.files || (Array.isArray(maybeFilesOrFolder) ? maybeFilesOrFolder : []) || [];
  }

  const rootDir = normalizeRootDir(rawDir);
  fs.mkdirSync(rootDir, { recursive: true });

  for (const file of files) {
    const { fullPath } = resolveSafePath(rootDir, file.path);
    fs.mkdirSync(path.dirname(fullPath), { recursive: true });
    fs.writeFileSync(fullPath, file.content ?? '', 'utf8');
  }

  return scanWorkspaceProject(rootDir);
}

export const materializeWorkspace = writeGeneratedProjectToDisk;

export function readWorkspaceFile(
  projectDir: string,
  relativePath: string
): { path: string; name: string; content: string; language: string } {
  const rootDir = normalizeRootDir(projectDir);
  const { safeRel, fullPath } = resolveSafePath(rootDir, relativePath);
  const content = fs.readFileSync(fullPath, 'utf8');
  return {
    path: safeRel,
    name: path.posix.basename(safeRel),
    content: content ?? '',
    language: detectLanguage(safeRel),
  };
}

export function writeWorkspaceFile(
  projectDir: string,
  relativePath: string,
  content: string
): { path: string; saved: boolean } {
  const rootDir = normalizeRootDir(projectDir);
  const { safeRel, fullPath } = resolveSafePath(rootDir, relativePath);
  fs.mkdirSync(path.dirname(fullPath), { recursive: true });
  fs.writeFileSync(fullPath, content ?? '', 'utf8');
  return { path: safeRel, saved: true };
}

export async function runWorkspaceCheck(
  projectDir: string,
  checkId: string
): Promise<WorkspaceCheckResult> {
  const rootDir = normalizeRootDir(projectDir);

  if (checkId === 'npm-test') {
    const res = await runCommand('npm', ['test'], rootDir);
    return { ...res, command: 'npm test' };
  }
  if (checkId === 'npm-build') {
    const res = await runCommand('npm', ['run', 'build'], rootDir);
    return { ...res, command: 'npm run build' };
  }
  if (checkId === 'npm-lint') {
    const res = await runCommand('npm', ['run', 'lint'], rootDir);
    return { ...res, command: 'npm run lint' };
  }
  if (checkId === 'pytest') {
    const pyCmd = await resolvePythonExecutable(rootDir);
    const res = await runCommand(pyCmd, ['-m', 'pytest'], rootDir);
    return { ...res, command: `${pyCmd} -m pytest` };
  }
  if (checkId === 'py-compile') {
    const files = collectFilesSync(rootDir);
    const pyFiles = files.filter((f) => f.language === 'python').map((f) => f.path);
    if (pyFiles.length === 0) {
      return {
        ok: false,
        exitCode: 1,
        command: 'python -m py_compile',
        output: 'No se encontraron archivos .py para validar.',
        durationMs: 0,
      };
    }
    const pyCmd = await resolvePythonExecutable(rootDir);
    const res = await runCommand(pyCmd, ['-m', 'py_compile', ...pyFiles], rootDir);
    return { ...res, command: `${pyCmd} -m py_compile (${pyFiles.length} archivos)` };
  }

  throw new Error(`Comprobación no soportada: ${checkId}`);
}

export async function buildWorkspaceExe(
  projectDir: string,
  options?: { customIconPath?: string; description?: string }
): Promise<WorkspaceExeBuildResultWithIcon> {
  const rootDir = normalizeRootDir(projectDir);
  const files = collectFilesSync(rootDir);
  const projectName = path.basename(rootDir) || 'app';

  const hasElectronBuilder = fs.existsSync(path.join(rootDir, 'electron-builder.json'));
  if (hasElectronBuilder) {
    let appliedIconPath: string | undefined;
    const existingBuildIco = path.join(rootDir, 'build', 'icon.ico');
    const shouldGenerateIcon = Boolean(options?.customIconPath?.trim()) || !fs.existsSync(existingBuildIco);

    if (shouldGenerateIcon) {
      const description = inferProjectDescriptionSync(rootDir, files, options?.description);
      const generatedIco = resolveOrGenerateProjectIcon({
        projectDir: rootDir,
        appName: projectName,
        description,
        customIconPath: options?.customIconPath,
      });
      if (generatedIco && fs.existsSync(generatedIco)) {
        const buildDir = path.join(rootDir, 'build');
        fs.mkdirSync(buildDir, { recursive: true });
        fs.copyFileSync(generatedIco, existingBuildIco);
        const generatedPng = path.join(rootDir, 'assets', 'app_icon.png');
        if (fs.existsSync(generatedPng)) {
          fs.copyFileSync(generatedPng, path.join(buildDir, 'icon.png'));
        }
        appliedIconPath = 'build/icon.ico';
      }
    }

    const buildRes = await runCommand('npm', ['run', 'build'], rootDir, 300_000);
    if (!buildRes.ok) {
      return {
        ok: false,
        command: 'npm run build',
        output: buildRes.output,
        durationMs: buildRes.durationMs,
        iconPath: appliedIconPath,
      };
    }
    const pkgRes = await runCommand('npx', ['electron-builder', '--win'], rootDir, 360_000);
    return {
      ok: pkgRes.ok,
      command: 'npx electron-builder --win',
      output: `${buildRes.output}\n${pkgRes.output}`.trim(),
      exePath: path.join(rootDir, 'release'),
      iconPath: appliedIconPath,
      durationMs: buildRes.durationMs + pkgRes.durationMs,
    };
  }

  const pyEntry = findPythonEntrypointSync(rootDir, files);
  if (!pyEntry) {
    return {
      ok: false,
      command: 'pyinstaller',
      output: 'No se detectó punto de entrada Python (.py ejecutable) ni electron-builder.json para compilar .exe.',
      durationMs: 0,
    };
  }

  const rawSlug = projectName.replace(/[^a-zA-Z0-9_-]+/g, '_') || 'app';
  const appSlug = rawSlug.replace(/^_+|_+$/g, '') || 'app';
  const pyCmd = await resolvePythonExecutable(rootDir);

  // Cerrar instancia previa en segundo plano si existe para evitar bloqueo de dist/*.exe en Windows
  if (process.platform === 'win32') {
    await runCommand('taskkill', ['/F', '/IM', `${appSlug}.exe`], rootDir, 8_000);
  }

  // Generar icono automático o convertir el icono personalizado elegido por el usuario
  const inferredDescription = inferProjectDescriptionSync(
    rootDir,
    files,
    options?.description,
    pyEntry.relPath
  );
  const generatedIconFull = resolveOrGenerateProjectIcon({
    projectDir: rootDir,
    appName: projectName,
    description: inferredDescription,
    customIconPath: options?.customIconPath,
  });
  const iconRelPath =
    generatedIconFull && fs.existsSync(generatedIconFull)
      ? path.relative(rootDir, generatedIconFull).replace(/\\/g, '/')
      : undefined;

  // Detectar carpetas con módulos Python locales para empaquetar todos los submódulos
  const localPackages = new Set<string>();
  for (const f of files) {
    if (f.language === 'python' && f.path.includes('/')) {
      const topDir = f.path.split('/')[0];
      if (topDir && !topDir.toLowerCase().startsWith('test')) {
        localPackages.add(topDir);
      }
    }
  }
  if (pyEntry.packageDir) {
    localPackages.add(pyEntry.packageDir);
  }

  // Incluir carpetas de configuración y assets (incluyendo el icono recién generado)
  const dataDirs = new Set<string>();
  for (const candidate of ['configuracion', 'config', 'assets', 'data']) {
    const candidatePath = path.join(rootDir, candidate);
    if (fs.existsSync(candidatePath) && fs.statSync(candidatePath).isDirectory()) {
      dataDirs.add(candidate);
    }
  }

  const pyArgs: string[] = [
    '-m',
    'PyInstaller',
    '--noconfirm',
    '--onefile',
    '--noconsole',
    '--paths',
    '.',
    '--name',
    appSlug,
  ];

  if (iconRelPath) {
    pyArgs.push('--icon', iconRelPath);
  }

  for (const pkg of localPackages) {
    pyArgs.push('--collect-submodules', pkg);
  }

  for (const dirName of dataDirs) {
    pyArgs.push('--add-data', `${dirName}${path.delimiter}${dirName}`);
  }

  let tempEntryPath: string | null = null;
  let targetScript = pyEntry.relPath;

  try {
    if (pyEntry.usesRelativeImports && pyEntry.moduleName) {
      tempEntryPath = path.join(rootDir, '_pyinstaller_entry.py');
      const staticImports = Array.from(localPackages)
        .map((pkg) => `    import ${pkg}`)
        .join('\n');
      const wrapperCode = [
        'import runpy',
        'if False:',
        staticImports || '    pass',
        `runpy.run_module(${JSON.stringify(pyEntry.moduleName)}, run_name="__main__")`,
        '',
      ].join('\n');
      fs.writeFileSync(tempEntryPath, wrapperCode, 'utf8');
      targetScript = '_pyinstaller_entry.py';
    }

    pyArgs.push(targetScript);
    const res = await runCommand(pyCmd, pyArgs, rootDir, 360_000);
    const expectedExe = path.join(rootDir, 'dist', process.platform === 'win32' ? `${appSlug}.exe` : appSlug);

    return {
      ok: res.ok,
      command: `${pyCmd} ${pyArgs.join(' ')}`,
      output: res.output,
      exePath: res.ok && fs.existsSync(expectedExe) ? expectedExe : undefined,
      iconPath: iconRelPath,
      durationMs: res.durationMs,
    };
  } finally {
    if (tempEntryPath && fs.existsSync(tempEntryPath)) {
      try {
        fs.unlinkSync(tempEntryPath);
      } catch {
        // ignore cleanup error
      }
    }
  }
}
