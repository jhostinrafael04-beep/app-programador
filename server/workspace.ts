import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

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
  'dist',
  'dist-server',
  'dist-exe',
  'build',
  '.next',
  'target',
  '__pycache__',
  '.venv',
  'venv',
  '.panal',
]);

const TEXT_EXTENSIONS = new Map<string, string>([
  ['.ts', 'typescript'],
  ['.tsx', 'typescript'],
  ['.mts', 'typescript'],
  ['.cts', 'typescript'],
  ['.js', 'javascript'],
  ['.jsx', 'javascript'],
  ['.mjs', 'javascript'],
  ['.cjs', 'javascript'],
  ['.py', 'python'],
  ['.rs', 'rust'],
  ['.go', 'go'],
  ['.cs', 'csharp'],
  ['.sql', 'sql'],
  ['.json', 'json'],
  ['.md', 'markdown'],
  ['.yml', 'yaml'],
  ['.yaml', 'yaml'],
  ['.css', 'css'],
  ['.html', 'html'],
]);

const MAX_FILES = 300;
const MAX_FILE_READ_BYTES = 250 * 1024;

export function resolveSafeWorkspaceRoot(inputPath: string): string {
  const trimmed = inputPath.trim();
  if (!trimmed) {
    throw new Error('Especifica una carpeta de proyecto válida.');
  }
  const resolved = path.resolve(trimmed);
  if (!fs.existsSync(resolved)) {
    throw new Error(`La carpeta no existe: ${resolved}`);
  }
  const stat = fs.statSync(resolved);
  if (!stat.isDirectory()) {
    throw new Error('La ruta indicada no es una carpeta.');
  }
  return resolved;
}

export function resolveSafeProjectFile(rootPath: string, relativePath: string): string {
  const root = resolveSafeWorkspaceRoot(rootPath);
  const cleanRel = relativePath.trim().replace(/^[/\\]+/, '');
  if (!cleanRel) {
    throw new Error('Ruta de archivo inválida.');
  }
  const target = path.resolve(root, cleanRel);
  const rel = path.relative(root, target);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new Error('Acceso denegado fuera de la carpeta del proyecto.');
  }
  const parts = rel.split(path.sep);
  if (parts.some((p) => IGNORED_DIRS.has(p) || p === '.panal-runtime.key')) {
    throw new Error('Ese directorio o archivo está protegido y no se puede editar.');
  }
  return target;
}

export function detectLanguageFromPath(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  return TEXT_EXTENSIONS.get(ext) ?? 'typescript';
}

export function detectWorkspaceChecks(rootPath: string): WorkspaceCheckOption[] {
  const checks: WorkspaceCheckOption[] = [];
  const pkgPath = path.join(rootPath, 'package.json');

  if (fs.existsSync(pkgPath)) {
    try {
      const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8')) as {
        scripts?: Record<string, string>;
      };
      const scripts = pkg.scripts ?? {};
      if (scripts.test) {
        checks.push({ id: 'npm:test', label: 'npm test', commandText: 'npm test' });
      }
      if (scripts.lint) {
        checks.push({ id: 'npm:lint', label: 'npm run lint', commandText: 'npm run lint' });
      }
      if (scripts.typecheck) {
        checks.push({ id: 'npm:typecheck', label: 'npm run typecheck', commandText: 'npm run typecheck' });
      }
      if (scripts.build) {
        checks.push({ id: 'npm:build', label: 'npm run build', commandText: 'npm run build' });
      }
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
    fs.existsSync(path.join(rootPath, 'pyproject.toml')) ||
    fs.existsSync(path.join(rootPath, 'pytest.ini')) ||
    fs.existsSync(path.join(rootPath, 'requirements.txt'))
  ) {
    checks.push({ id: 'python:pytest', label: 'pytest', commandText: 'pytest' });
  }

  return checks;
}

export function scanWorkspaceProject(inputPath: string): WorkspaceScanResult {
  const rootPath = resolveSafeWorkspaceRoot(inputPath);
  const files: WorkspaceFileEntry[] = [];

  const walk = (dir: string, depth: number) => {
    if (depth > 6 || files.length >= MAX_FILES) return;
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
      if (files.length >= MAX_FILES) break;
      if (IGNORED_DIRS.has(entry.name) || entry.name === '.panal-runtime.key') continue;

      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full, depth + 1);
      } else if (entry.isFile()) {
        const ext = path.extname(entry.name).toLowerCase();
        if (!TEXT_EXTENSIONS.has(ext)) continue;
        try {
          const st = fs.statSync(full);
          if (st.size > MAX_FILE_READ_BYTES) continue;
          const rel = path.relative(rootPath, full).split(path.sep).join('/');
          files.push({
            path: rel,
            sizeBytes: st.size,
            language: TEXT_EXTENSIONS.get(ext) ?? 'typescript',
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
      exe = 'pytest';
      args = [];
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
