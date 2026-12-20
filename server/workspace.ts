import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';

export interface WorkspaceFileEntry {
  path: string;
  sizeBytes: number;
  language: string;
}

export interface WorkspaceCheckOption {
  id: string;
  label: string;
  commandText: string;
}

export interface WorkspaceScanResult {
  rootPath: string;
  projectName: string;
  files: WorkspaceFileEntry[];
  checks: WorkspaceCheckOption[];
}

export interface WorkspaceCheckResult {
  checkId: string;
  commandText: string;
  exitCode: number;
  passed: boolean;
  durationMs: number;
  output: string;
}

const IGNORED_DIRS = new Set([
  'node_modules',
  '.git',
  '.panal',
  'dist',
  'dist-exe',
  'dist-server',
  'build',
  '__pycache__',
  '.venv',
  'venv',
  '.pytest_cache',
  'target',
]);

const IGNORED_FILES = new Set(['.panal-runtime.key', 'bun.lock', 'package-lock.json']);
const MAX_SCAN_FILES = 300;
const MAX_FILE_READ_BYTES = 250 * 1024;

function detectLanguageFromPath(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  switch (ext) {
    case '.ts':
    case '.tsx':
      return 'typescript';
    case '.js':
    case '.jsx':
    case '.mjs':
    case '.cjs':
      return 'javascript';
    case '.py':
      return 'python';
    case '.rs':
      return 'rust';
    case '.go':
      return 'go';
    case '.sql':
      return 'sql';
    case '.cs':
      return 'csharp';
    case '.json':
      return 'json';
    case '.yml':
    case '.yaml':
      return 'yaml';
    case '.md':
      return 'markdown';
    case '.css':
      return 'css';
    case '.html':
      return 'html';
    default:
      return 'text';
  }
}

function isLikelyTextFile(filePath: string): boolean {
  const ext = path.extname(filePath).toLowerCase();
  const base = path.basename(filePath).toLowerCase();
  if (
    [
      '.ts',
      '.tsx',
      '.js',
      '.jsx',
      '.mjs',
      '.cjs',
      '.py',
      '.rs',
      '.go',
      '.sql',
      '.cs',
      '.json',
      '.yml',
      '.yaml',
      '.md',
      '.css',
      '.html',
      '.txt',
      '.toml',
      '.ini',
      '.ps1',
      '.sh',
      '.env.example',
    ].includes(ext)
  ) {
    return true;
  }
  return ['dockerfile', 'makefile', 'requirements.txt', '.gitignore', '.gitkeep'].includes(base);
}

export function resolveSafeWorkspaceRoot(rawPath: string): string {
  const candidate = path.resolve(rawPath.trim());
  if (!fs.existsSync(candidate) || !fs.statSync(candidate).isDirectory()) {
    throw new Error(`La carpeta no existe o no es un directorio válido: ${candidate}`);
  }
  return candidate;
}

export function resolveSafeProjectFile(rootPath: string, relativePath: string): string {
  const root = resolveSafeWorkspaceRoot(rootPath);
  const cleanRel = relativePath.replace(/\\/g, '/').replace(/^\/+/, '');
  if (!cleanRel || cleanRel.includes('..')) {
    throw new Error('Ruta de archivo no permitida.');
  }
  const segments = cleanRel.split('/');
  if (segments.some((s) => IGNORED_DIRS.has(s) || s === '.panal-runtime.key' || s.endsWith('.dat'))) {
    throw new Error('Acceso denegado a archivos protegidos o de sistema.');
  }
  const resolved = path.resolve(root, cleanRel);
  if (resolved !== root && !resolved.startsWith(root + path.sep)) {
    throw new Error('La ruta sale fuera de la carpeta del proyecto.');
  }
  return resolved;
}

export function detectWorkspaceChecks(rootPath: string): WorkspaceCheckOption[] {
  const checks: WorkspaceCheckOption[] = [];
  const pkgPath = path.join(rootPath, 'package.json');

  if (fs.existsSync(pkgPath)) {
    try {
      const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8')) as { scripts?: Record<string, string> };
      const scripts = pkg.scripts ?? {};
      if (scripts.test) checks.push({ id: 'npm:test', label: 'npm test', commandText: 'npm test' });
      if (scripts.lint) checks.push({ id: 'npm:lint', label: 'npm run lint', commandText: 'npm run lint' });
      if (scripts.typecheck) checks.push({ id: 'npm:typecheck', label: 'npm run typecheck', commandText: 'npm run typecheck' });
      if (scripts.build) checks.push({ id: 'npm:build', label: 'npm run build', commandText: 'npm run build' });
    } catch {
      // ignore invalid package.json
    }
  }

  if (fs.existsSync(path.join(rootPath, 'tsconfig.json'))) {
    checks.push({ id: 'npx:tsc', label: 'tsc --noEmit', commandText: 'npx tsc --noEmit' });
  }
  if (fs.existsSync(path.join(rootPath, 'Cargo.toml'))) {
    checks.push({ id: 'cargo:test', label: 'cargo test', commandText: 'cargo test' });
  }
  if (fs.existsSync(path.join(rootPath, 'go.mod'))) {
    checks.push({ id: 'go:test', label: 'go test ./...', commandText: 'go test ./...' });
  }
  if (
    fs.existsSync(path.join(rootPath, 'pytest.ini')) ||
    fs.existsSync(path.join(rootPath, 'pyproject.toml')) ||
    fs.existsSync(path.join(rootPath, 'tests'))
  ) {
    checks.push({ id: 'python:pytest', label: 'pytest', commandText: 'python -m pytest' });
  }

  return checks;
}

export function scanWorkspaceProject(rawPath: string): WorkspaceScanResult {
  const rootPath = resolveSafeWorkspaceRoot(rawPath);
  const files: WorkspaceFileEntry[] = [];

  const walk = (dir: string, depth: number) => {
    if (depth > 6 || files.length >= MAX_SCAN_FILES) return;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }

    entries.sort((a, b) => {
      if (a.isDirectory() !== b.isDirectory()) return a.isDirectory() ? -1 : 1;
      return a.name.localeCompare(b.name);
    });

    for (const entry of entries) {
      if (files.length >= MAX_SCAN_FILES) break;
      if (entry.isDirectory()) {
        if (IGNORED_DIRS.has(entry.name)) continue;
        walk(path.join(dir, entry.name), depth + 1);
      } else if (entry.isFile()) {
        if (IGNORED_FILES.has(entry.name) || entry.name.endsWith('.dat')) continue;
        const full = path.join(dir, entry.name);
        if (!isLikelyTextFile(full)) continue;
        try {
          const st = fs.statSync(full);
          if (st.size > MAX_FILE_READ_BYTES) continue;
          const rel = path.relative(rootPath, full).replace(/\\/g, '/');
          files.push({
            path: rel,
            sizeBytes: st.size,
            language: detectLanguageFromPath(full),
          });
        } catch {
          // ignore unreadable file
        }
      }
    }
  };

  walk(rootPath, 0);

  return {
    rootPath,
    projectName: path.basename(rootPath) || rootPath,
    files,
    checks: detectWorkspaceChecks(rootPath),
  };
}

export function readWorkspaceFile(rootPath: string, relativePath: string): {
  path: string;
  content: string;
  language: string;
} {
  const target = resolveSafeProjectFile(rootPath, relativePath);
  if (!fs.existsSync(target) || !fs.statSync(target).isFile()) {
    throw new Error(`El archivo no existe: ${relativePath}`);
  }
  const st = fs.statSync(target);
  if (st.size > MAX_FILE_READ_BYTES) {
    throw new Error('El archivo excede el tamaño máximo editable (250 KB).');
  }
  return {
    path: relativePath.replace(/\\/g, '/'),
    content: fs.readFileSync(target, 'utf8'),
    language: detectLanguageFromPath(target),
  };
}

export function writeWorkspaceFile(rootPath: string, relativePath: string, content: string): {
  path: string;
  sizeBytes: number;
} {
  const target = resolveSafeProjectFile(rootPath, relativePath);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, content, 'utf8');
  return {
    path: relativePath.replace(/\\/g, '/'),
    sizeBytes: Buffer.byteLength(content, 'utf8'),
  };
}

export function writeGeneratedProjectToDisk(
  baseDir: string,
  projectName: string,
  files: Array<{ path: string; content: string }>
): WorkspaceScanResult {
  const safeBase = resolveSafeWorkspaceRoot(baseDir);
  const safeFolder =
    projectName
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'proyecto-panal';

  const projectRoot = path.resolve(safeBase, safeFolder);
  fs.mkdirSync(projectRoot, { recursive: true });

  for (const file of files) {
    const rawRel = String(file.path || '').replace(/\\/g, '/').replace(/^\/+/, '');
    if (!rawRel || rawRel.includes('..')) continue;

    const cleanRel = rawRel.replace(/\/+$/, '');
    const segments = cleanRel.split('/').filter(Boolean);
    if (
      segments.some(
        (s) => s === '.git' || s === 'node_modules' || s === '.panal-runtime.key' || s.endsWith('.dat')
      )
    ) {
      continue;
    }

    const fullDest = path.resolve(projectRoot, cleanRel);
    if (!fullDest.startsWith(projectRoot + path.sep)) continue;

    if (rawRel.endsWith('/')) {
      fs.mkdirSync(fullDest, { recursive: true });
      continue;
    }

    fs.mkdirSync(path.dirname(fullDest), { recursive: true });
    fs.writeFileSync(fullDest, String(file.content ?? ''), 'utf8');
  }

  return scanWorkspaceProject(projectRoot);
}

function resolveExecutable(cmd: string): string {
  if (process.platform === 'win32' && (cmd === 'npm' || cmd === 'npx')) {
    return `${cmd}.cmd`;
  }
  return cmd;
}

export function runWorkspaceCheck(rootPath: string, checkId: string): Promise<WorkspaceCheckResult> {
  const root = resolveSafeWorkspaceRoot(rootPath);
  const available = detectWorkspaceChecks(root);
  const chosen = available.find((c) => c.id === checkId);
  if (!chosen) {
    return Promise.reject(new Error(`La verificación "${checkId}" no está disponible en este proyecto.`));
  }

  let exe = '';
  let args: string[] = [];
  switch (checkId) {
    case 'npm:test':
      exe = resolveExecutable('npm');
      args = ['test'];
      break;
    case 'npm:lint':
      exe = resolveExecutable('npm');
      args = ['run', 'lint'];
      break;
    case 'npm:typecheck':
      exe = resolveExecutable('npm');
      args = ['run', 'typecheck'];
      break;
    case 'npm:build':
      exe = resolveExecutable('npm');
      args = ['run', 'build'];
      break;
    case 'npx:tsc':
      exe = resolveExecutable('npx');
      args = ['tsc', '--noEmit'];
      break;
    case 'cargo:test':
      exe = 'cargo';
      args = ['test'];
      break;
    case 'go:test':
      exe = 'go';
      args = ['test', './...'];
      break;
    case 'python:pytest':
      exe = process.platform === 'win32' ? 'python' : 'python3';
      args = ['-m', 'pytest'];
      break;
    default:
      return Promise.reject(new Error('Comando de verificación no permitido.'));
  }

  return new Promise((resolve) => {
    const start = Date.now();
    let output = '';
    const MAX_OUT = 24000;
    const append = (chunk: Buffer) => {
      if (output.length < MAX_OUT) {
        output += chunk.toString('utf8').slice(0, MAX_OUT - output.length);
      }
    };

    const child = spawn(exe, args, {
      cwd: root,
      shell: process.platform === 'win32' && exe.endsWith('.cmd'),
      env: { ...process.env, CI: 'true', FORCE_COLOR: '0' },
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    const timer = setTimeout(() => {
      try {
        child.kill();
      } catch {
        // ignore
      }
      append(Buffer.from('\n[Tiempo límite de 60s alcanzado]\n'));
    }, 60000);

    child.stdout?.on('data', append);
    child.stderr?.on('data', append);

    child.on('error', (err) => {
      clearTimeout(timer);
      resolve({
        checkId,
        commandText: chosen.commandText,
        exitCode: 1,
        passed: false,
        durationMs: Date.now() - start,
        output: `No se pudo ejecutar "${chosen.commandText}": ${err.message}`,
      });
    });

    child.on('close', (code) => {
      clearTimeout(timer);
      const exitCode = typeof code === 'number' ? code : 1;
      resolve({
        checkId,
        commandText: chosen.commandText,
        exitCode,
        passed: exitCode === 0,
        durationMs: Date.now() - start,
        output: output.trim() || (exitCode === 0 ? 'Completado sin errores.' : 'El proceso finalizó con error.'),
      });
    });
  });
}

function findPythonEntrypoint(root: string): string | null {
  const candidates = ['Core/Guardian.py', 'core/guardian.py', 'main.py', 'app.py', 'run.py'];
  for (const rel of candidates) {
    if (fs.existsSync(path.join(root, rel))) return rel;
  }
  return null;
}

export function buildWorkspaceExe(rootPath: string): Promise<WorkspaceCheckResult> {
  const root = resolveSafeWorkspaceRoot(rootPath);
  const projectName =
    (path.basename(root) || 'App')
      .replace(/[^a-zA-Z0-9_-]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'App';

  const pyEntry = findPythonEntrypoint(root);
  const hasElectron = fs.existsSync(path.join(root, 'electron-builder.json'));

  let exe = '';
  let args: string[] = [];
  let commandText = '';

  if (pyEntry) {
    exe = process.platform === 'win32' ? 'python' : 'python3';
    args = ['-m', 'PyInstaller', '--onefile', '--noconfirm', '--paths', '.', '--name', projectName, pyEntry];
    commandText = `python -m PyInstaller --onefile --name ${projectName} ${pyEntry}`;
  } else if (hasElectron) {
    exe = resolveExecutable('npx');
    args = ['electron-builder', '--win', '--x64', '--config', 'electron-builder.json', '--publish', 'never'];
    commandText = 'npx electron-builder --win --x64';
  } else {
    return Promise.reject(
      new Error('No se detectó punto de entrada Python (ej. Core/Guardian.py o main.py) ni electron-builder.json para compilar .exe.')
    );
  }

  return new Promise((resolve) => {
    const start = Date.now();
    let output = '';
    const MAX_OUT = 24000;
    const append = (chunk: Buffer) => {
      if (output.length < MAX_OUT) {
        output += chunk.toString('utf8').slice(0, MAX_OUT - output.length);
      }
    };

    const child = spawn(exe, args, {
      cwd: root,
      shell: process.platform === 'win32' && exe.endsWith('.cmd'),
      env: { ...process.env, CI: 'true', FORCE_COLOR: '0' },
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    const timer = setTimeout(() => {
      try {
        child.kill();
      } catch {
        // ignore
      }
      append(Buffer.from('\n[Tiempo límite de 180s alcanzado]\n'));
    }, 180000);

    child.stdout?.on('data', append);
    child.stderr?.on('data', append);

    child.on('error', (err) => {
      clearTimeout(timer);
      resolve({
        checkId: 'exe:build',
        commandText,
        exitCode: 1,
        passed: false,
        durationMs: Date.now() - start,
        output: `Error ejecutando compilador (.exe): ${err.message}`,
      });
    });

    child.on('close', (code) => {
      clearTimeout(timer);
      const exitCode = typeof code === 'number' ? code : 1;
      const outFile = pyEntry ? path.join(root, 'dist', `${projectName}.exe`) : path.join(root, 'dist-exe');
      resolve({
        checkId: 'exe:build',
        commandText,
        exitCode,
        passed: exitCode === 0,
        durationMs: Date.now() - start,
        output:
          exitCode === 0
            ? `EXE compilado correctamente en: ${outFile}\n\n${output.trim()}`
            : output.trim() || 'Falló la compilación del .exe (asegúrate de tener Python y "pip install pyinstaller" en tu PC).',
      });
    });
  });
}
