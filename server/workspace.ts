import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';

export interface WorkspaceFileEntry {
  path: string;
  size: number;
}

export interface WorkspaceCheckOption {
  id: string;
  label: string;
  command: string;
}

export interface WorkspaceScanResult {
  projectDir: string;
  projectName: string;
  files: WorkspaceFileEntry[];
  checks: WorkspaceCheckOption[];
  canBuildExe: boolean;
  exeHint: string;
}

export interface WorkspaceCheckResult {
  ok: boolean;
  checkId: string;
  command: string;
  exitCode: number;
  stdout: string;
  stderr: string;
  durationMs: number;
}

export interface WorkspaceExeBuildResult {
  ok: boolean;
  command: string;
  exitCode: number;
  stdout: string;
  stderr: string;
  durationMs: number;
  outputDir?: string;
  artifacts?: string[];
}

const IGNORED_DIRS = new Set([
  'node_modules',
  '.git',
  'dist',
  'dist-exe',
  'dist-server',
  'build',
  '__pycache__',
  '.pytest_cache',
  '.mypy_cache',
  '.venv',
  'venv',
  '.panal',
]);

const MAX_READ_BYTES = 512 * 1024;
const MAX_SCAN_FILES = 500;

function stripAnsi(text: string): string {
  return text.replace(/\x1b\[[0-9;]*m/g, '');
}

function normalizeRootDir(projectDir: string): string {
  const trimmed = projectDir.trim();
  if (!trimmed) {
    throw new Error('Debes indicar la ruta de la carpeta del proyecto.');
  }
  return path.resolve(trimmed);
}

function ensureExistingRootDir(projectDir: string): string {
  const root = normalizeRootDir(projectDir);
  if (!fs.existsSync(root) || !fs.statSync(root).isDirectory()) {
    throw new Error(`La carpeta no existe en disco: ${root}`);
  }
  return root;
}

function resolveSafePath(rootDir: string, relativePath: string): string {
  const cleanRel = relativePath.trim().replace(/\\/g, '/').replace(/^\/+/, '');
  if (!cleanRel || cleanRel.includes('\0')) {
    throw new Error('Ruta de archivo inválida.');
  }
  const resolved = path.resolve(rootDir, cleanRel);
  if (resolved !== rootDir && !resolved.startsWith(rootDir + path.sep)) {
    throw new Error('Acceso denegado fuera de la carpeta del proyecto.');
  }
  return resolved;
}

function collectFiles(rootDir: string): WorkspaceFileEntry[] {
  const entries: WorkspaceFileEntry[] = [];

  function walk(currentDir: string, relPrefix: string) {
    if (entries.length >= MAX_SCAN_FILES) return;
    let items: fs.Dirent[];
    try {
      items = fs.readdirSync(currentDir, { withFileTypes: true });
    } catch {
      return;
    }

    items.sort((a, b) => {
      if (a.isDirectory() && !b.isDirectory()) return -1;
      if (!a.isDirectory() && b.isDirectory()) return 1;
      return a.name.localeCompare(b.name);
    });

    for (const item of items) {
      if (entries.length >= MAX_SCAN_FILES) break;
      if (IGNORED_DIRS.has(item.name)) continue;

      const absPath = path.join(currentDir, item.name);
      const relPath = relPrefix ? `${relPrefix}/${item.name}` : item.name;

      if (item.isDirectory()) {
        walk(absPath, relPath);
      } else if (item.isFile()) {
        try {
          const stat = fs.statSync(absPath);
          entries.push({ path: relPath, size: stat.size });
        } catch {
          // omit unreadable file
        }
      }
    }
  }

  walk(rootDir, '');
  return entries;
}

function readPackageJson(rootDir: string): {
  scripts?: Record<string, string>;
  devDependencies?: Record<string, string>;
  dependencies?: Record<string, string>;
} | null {
  const pkgPath = path.join(rootDir, 'package.json');
  if (!fs.existsSync(pkgPath)) return null;
  try {
    return JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
  } catch {
    return null;
  }
}

function findPythonEntrypoint(rootDir: string, files: WorkspaceFileEntry[]): string | null {
  const priorityCandidates = [
    'Core/Guardian.py',
    'main.py',
    'app.py',
    'run.py',
    'guardian.py',
    '__main__.py',
  ];

  const fileSet = new Set(files.map((f) => f.path));
  for (const candidate of priorityCandidates) {
    if (fileSet.has(candidate)) {
      return candidate;
    }
  }

  const pyFiles = files
    .map((f) => f.path)
    .filter((p) => {
      if (!p.endsWith('.py')) return false;
      const lower = p.toLowerCase();
      const base = path.posix.basename(lower);
      if (lower.startsWith('tests/') || lower.includes('/tests/')) return false;
      if (base.startsWith('test_') || base.endsWith('_test.py')) return false;
      if (base === '__init__.py' || base === 'conftest.py' || base === 'setup.py') return false;
      if (base === '_pyinstaller_entry.py') return false;
      return true;
    });

  if (pyFiles.length === 0) return null;

  // 1. Preferir archivo con bloque if __name__ == "__main__"
  for (const rel of pyFiles) {
    try {
      const content = fs.readFileSync(path.join(rootDir, rel), 'utf8');
      if (/if\s+__name__\s*==\s*['"]__main__['"]/.test(content)) {
        return rel;
      }
    } catch {
      // ignore
    }
  }

  // 2. Preferir nombres típicos de entrada en cualquier subcarpeta (ej. panal_guardian/guardian.py)
  const preferredBasenames = ['main.py', 'guardian.py', 'app.py', 'cli.py', 'run.py', '__main__.py'];
  for (const name of preferredBasenames) {
    const match = pyFiles.find((p) => path.posix.basename(p).toLowerCase() === name);
    if (match) return match;
  }

  // 3. Cualquier .py que no sea solo config.py
  const nonConfig = pyFiles.find((p) => path.posix.basename(p).toLowerCase() !== 'config.py');
  return nonConfig ?? pyFiles[0];
}

function detectAvailableChecks(rootDir: string, files: WorkspaceFileEntry[]): WorkspaceCheckOption[] {
  const checks: WorkspaceCheckOption[] = [];
  const pkg = readPackageJson(rootDir);
  const scripts = pkg?.scripts ?? {};

  if (scripts.test) {
    checks.push({ id: 'npm:test', label: 'npm test', command: 'npm test' });
  }
  if (scripts.lint) {
    checks.push({ id: 'npm:lint', label: 'npm run lint', command: 'npm run lint' });
  }
  if (scripts.typecheck) {
    checks.push({ id: 'npm:typecheck', label: 'npm run typecheck', command: 'npm run typecheck' });
  }
  if (scripts.build) {
    checks.push({ id: 'npm:build', label: 'npm run build', command: 'npm run build' });
  }
  if (fs.existsSync(path.join(rootDir, 'tsconfig.json')) && !scripts.lint && !scripts.typecheck) {
    checks.push({ id: 'tsc', label: 'tsc --noEmit', command: 'npx tsc --noEmit' });
  }

  const hasPythonTests =
    fs.existsSync(path.join(rootDir, 'pytest.ini')) ||
    fs.existsSync(path.join(rootDir, 'pyproject.toml')) ||
    files.some((f) => f.path.endsWith('.py'));

  if (hasPythonTests) {
    const pyCmd = process.platform === 'win32' ? 'python' : 'python3';
    checks.push({ id: 'pytest', label: 'pytest', command: `${pyCmd} -m pytest` });
  }

  if (fs.existsSync(path.join(rootDir, 'Cargo.toml'))) {
    checks.push({ id: 'cargo:test', label: 'cargo test', command: 'cargo test' });
  }

  if (fs.existsSync(path.join(rootDir, 'go.mod'))) {
    checks.push({ id: 'go:test', label: 'go test ./...', command: 'go test ./...' });
  }

  return checks;
}

function getExeCapability(rootDir: string, files: WorkspaceFileEntry[]): { canBuildExe: boolean; exeHint: string } {
  if (fs.existsSync(path.join(rootDir, 'electron-builder.json'))) {
    return {
      canBuildExe: true,
      exeHint: 'Proyecto Electron detectado (electron-builder.json). Compilará instalador .exe con electron-builder.',
    };
  }

  const pyEntry = findPythonEntrypoint(rootDir, files);
  if (pyEntry) {
    return {
      canBuildExe: true,
      exeHint: `Entrada Python detectada (${pyEntry}). Compilará ejecutable .exe con PyInstaller --onefile.`,
    };
  }

  return {
    canBuildExe: false,
    exeHint: 'Agrega un archivo Python ejecutable (ej. main.py o panal_guardian/guardian.py) o electron-builder.json para compilar .exe.',
  };
}

function runCommand(
  cwd: string,
  exe: string,
  args: string[],
  timeoutMs = 120_000
): Promise<{ exitCode: number; stdout: string; stderr: string; durationMs: number }> {
  const startedAt = Date.now();
  return new Promise((resolve) => {
    const useShell = process.platform === 'win32' && exe.toLowerCase().endsWith('.cmd');
    const child = spawn(exe, args, {
      cwd,
      shell: useShell,
      windowsHide: true,
      env: {
        ...process.env,
        NO_COLOR: '1',
        FORCE_COLOR: '0',
        PYTHONIOENCODING: 'utf-8',
      },
    });

    let stdout = '';
    let stderr = '';
    let finished = false;
    const maxBuffer = 250_000;

    const timer = setTimeout(() => {
      if (!finished) {
        finished = true;
        child.kill('SIGTERM');
        resolve({
          exitCode: 124,
          stdout: stripAnsi(stdout),
          stderr: stripAnsi(`${stderr}\nTiempo límite excedido (${Math.round(timeoutMs / 1000)}s).`).trim(),
          durationMs: Date.now() - startedAt,
        });
      }
    }, timeoutMs);

    child.stdout?.on('data', (chunk: Buffer) => {
      if (stdout.length < maxBuffer) {
        stdout += chunk.toString('utf8');
      }
    });

    child.stderr?.on('data', (chunk: Buffer) => {
      if (stderr.length < maxBuffer) {
        stderr += chunk.toString('utf8');
      }
    });

    child.on('error', (err) => {
      if (!finished) {
        finished = true;
        clearTimeout(timer);
        resolve({
          exitCode: 1,
          stdout: stripAnsi(stdout),
          stderr: stripAnsi(err.message),
          durationMs: Date.now() - startedAt,
        });
      }
    });

    child.on('close', (code) => {
      if (!finished) {
        finished = true;
        clearTimeout(timer);
        resolve({
          exitCode: typeof code === 'number' ? code : 1,
          stdout: stripAnsi(stdout),
          stderr: stripAnsi(stderr),
          durationMs: Date.now() - startedAt,
        });
      }
    });
  });
}

export function scanWorkspaceProject(projectDir: string): WorkspaceScanResult {
  const root = ensureExistingRootDir(projectDir);
  const files = collectFiles(root);
  const checks = detectAvailableChecks(root, files);
  const { canBuildExe, exeHint } = getExeCapability(root, files);

  return {
    projectDir: root,
    projectName: path.basename(root),
    files,
    checks,
    canBuildExe,
    exeHint,
  };
}

export function readWorkspaceFile(projectDir: string, relativePath: string): { path: string; content: string } {
  const root = ensureExistingRootDir(projectDir);
  const absPath = resolveSafePath(root, relativePath);
  if (!fs.existsSync(absPath) || !fs.statSync(absPath).isFile()) {
    throw new Error(`El archivo no existe: ${relativePath}`);
  }
  const stat = fs.statSync(absPath);
  if (stat.size > MAX_READ_BYTES) {
    throw new Error(`El archivo supera el límite de lectura (${Math.round(MAX_READ_BYTES / 1024)} KB).`);
  }
  return {
    path: relativePath.replace(/\\/g, '/').replace(/^\/+/, ''),
    content: fs.readFileSync(absPath, 'utf8'),
  };
}

export function writeWorkspaceFile(
  projectDir: string,
  relativePath: string,
  content: string
): { path: string; size: number } {
  const root = ensureExistingRootDir(projectDir);
  const absPath = resolveSafePath(root, relativePath);
  fs.mkdirSync(path.dirname(absPath), { recursive: true });
  fs.writeFileSync(absPath, content, 'utf8');
  return {
    path: relativePath.replace(/\\/g, '/').replace(/^\/+/, ''),
    size: Buffer.byteLength(content, 'utf8'),
  };
}

export function writeGeneratedProjectToDisk(
  projectDir: string,
  files: Array<{ path: string; content: string }>
): { projectDir: string; writtenFiles: string[]; count: number } {
  const root = normalizeRootDir(projectDir);
  fs.mkdirSync(root, { recursive: true });

  const writtenFiles: string[] = [];
  for (const file of files) {
    const cleanRel = String(file.path || '').trim().replace(/\\/g, '/').replace(/^\/+/, '');
    if (!cleanRel) continue;
    const absPath = resolveSafePath(root, cleanRel);
    fs.mkdirSync(path.dirname(absPath), { recursive: true });
    fs.writeFileSync(absPath, String(file.content ?? ''), 'utf8');
    writtenFiles.push(cleanRel);
  }

  return {
    projectDir: root,
    writtenFiles,
    count: writtenFiles.length,
  };
}

export async function runWorkspaceCheck(
  projectDir: string,
  checkId: string
): Promise<WorkspaceCheckResult> {
  const root = ensureExistingRootDir(projectDir);
  const files = collectFiles(root);
  const available = detectAvailableChecks(root, files);
  const chosen = available.find((c) => c.id === checkId);

  if (!chosen) {
    throw new Error(`Prueba no disponible en este proyecto: ${checkId}`);
  }

  const npmCmd = process.platform === 'win32' ? 'npm.cmd' : 'npm';
  const npxCmd = process.platform === 'win32' ? 'npx.cmd' : 'npx';
  const pyCmd = process.platform === 'win32' ? 'python' : 'python3';

  let exe = '';
  let args: string[] = [];

  switch (checkId) {
    case 'npm:test':
      exe = npmCmd;
      args = ['test'];
      break;
    case 'npm:lint':
      exe = npmCmd;
      args = ['run', 'lint'];
      break;
    case 'npm:typecheck':
      exe = npmCmd;
      args = ['run', 'typecheck'];
      break;
    case 'npm:build':
      exe = npmCmd;
      args = ['run', 'build'];
      break;
    case 'tsc':
      exe = npxCmd;
      args = ['tsc', '--noEmit'];
      break;
    case 'pytest':
      exe = pyCmd;
      args = ['-m', 'pytest', '--color=no'];
      break;
    case 'cargo:test':
      exe = 'cargo';
      args = ['test'];
      break;
    case 'go:test':
      exe = 'go';
      args = ['test', './...'];
      break;
    default:
      throw new Error(`Comando de verificación no permitido: ${checkId}`);
  }

  const res = await runCommand(root, exe, args);
  return {
    ok: res.exitCode === 0,
    checkId,
    command: chosen.command,
    exitCode: res.exitCode,
    stdout: res.stdout,
    stderr: res.stderr,
    durationMs: res.durationMs,
  };
}

function listExeArtifacts(dirPath: string): string[] {
  if (!fs.existsSync(dirPath)) return [];
  try {
    return fs
      .readdirSync(dirPath)
      .filter((name) => name.toLowerCase().endsWith('.exe'))
      .map((name) => path.join(dirPath, name));
  } catch {
    return [];
  }
}

export async function buildWorkspaceExe(projectDir: string): Promise<WorkspaceExeBuildResult> {
  const root = ensureExistingRootDir(projectDir);
  const files = collectFiles(root);
  const startedAt = Date.now();

  if (fs.existsSync(path.join(root, 'electron-builder.json'))) {
    const npmCmd = process.platform === 'win32' ? 'npm.cmd' : 'npm';
    const npxCmd = process.platform === 'win32' ? 'npx.cmd' : 'npx';
    const pkg = readPackageJson(root);

    let combinedStdout = '';
    let combinedStderr = '';

    if (pkg?.scripts?.build) {
      const buildRes = await runCommand(root, npmCmd, ['run', 'build'], 180_000);
      combinedStdout += buildRes.stdout;
      combinedStderr += buildRes.stderr;
      if (buildRes.exitCode !== 0) {
        return {
          ok: false,
          command: 'npm run build',
          exitCode: buildRes.exitCode,
          stdout: combinedStdout,
          stderr: combinedStderr,
          durationMs: Date.now() - startedAt,
        };
      }
    }

    const ebArgs = ['electron-builder', '--win', '--x64', '--config', 'electron-builder.json', '--publish', 'never'];
    const ebRes = await runCommand(root, npxCmd, ebArgs, 300_000);
    combinedStdout = `${combinedStdout}\n${ebRes.stdout}`.trim();
    combinedStderr = `${combinedStderr}\n${ebRes.stderr}`.trim();

    const distExeDir = path.join(root, 'dist-exe');
    const distDir = path.join(root, 'dist');
    const artifacts = [...listExeArtifacts(distExeDir), ...listExeArtifacts(distDir)];

    return {
      ok: ebRes.exitCode === 0,
      command: `npx ${ebArgs.join(' ')}`,
      exitCode: ebRes.exitCode,
      stdout: combinedStdout,
      stderr: combinedStderr,
      durationMs: Date.now() - startedAt,
      outputDir: fs.existsSync(distExeDir) ? distExeDir : distDir,
      artifacts,
    };
  }

  const pyEntry = findPythonEntrypoint(root, files);
  if (!pyEntry) {
    throw new Error(
      'No se detectó ningún punto de entrada Python (ej. main.py, panal_guardian/guardian.py o Core/Guardian.py) ni electron-builder.json.'
    );
  }

  const pyCmd = process.platform === 'win32' ? 'python' : 'python3';
  const appSlug = path.basename(root).replace(/[^a-zA-Z0-9._-]/g, '_') || 'panal-app';
  const entrySegments = pyEntry.split('/');
  const packageFolder = entrySegments.length > 1 ? entrySegments[0] : '';

  let targetScript = pyEntry;
  let tempEntryPath = '';

  if (packageFolder) {
    try {
      const entrySource = fs.readFileSync(path.join(root, pyEntry), 'utf8');
      const hasRelativeImport = /^\s*from\s+\./m.test(entrySource);
      if (hasRelativeImport) {
        const moduleName = pyEntry.replace(/\.py$/i, '').replace(/\//g, '.');
        tempEntryPath = path.join(root, '_pyinstaller_entry.py');
        fs.writeFileSync(
          tempEntryPath,
          [
            'import runpy',
            `import ${moduleName}`,
            '',
            "if __name__ == '__main__':",
            `    runpy.run_module('${moduleName}', run_name='__main__')`,
            '',
          ].join('\n'),
          'utf8'
        );
        targetScript = '_pyinstaller_entry.py';
      }
    } catch {
      // fallback to direct script
    }
  }

  const pyArgs = [
    '-m',
    'PyInstaller',
    '--noconfirm',
    '--onefile',
    '--paths',
    '.',
    ...(packageFolder ? ['--collect-submodules', packageFolder] : []),
    '--name',
    appSlug,
    targetScript,
  ];

  try {
    const res = await runCommand(root, pyCmd, pyArgs, 300_000);
    const distDir = path.join(root, 'dist');
    const artifacts = listExeArtifacts(distDir);

    return {
      ok: res.exitCode === 0,
      command: `${pyCmd} ${pyArgs.join(' ')}`,
      exitCode: res.exitCode,
      stdout: res.stdout,
      stderr: res.stderr,
      durationMs: res.durationMs,
      outputDir: distDir,
      artifacts,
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
