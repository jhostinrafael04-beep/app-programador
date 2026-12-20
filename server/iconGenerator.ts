import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

function findPythonBin(): string {
  const candidates = process.platform === 'win32' ? ['python', 'py'] : ['python3', 'python'];
  for (const bin of candidates) {
    try {
      execFileSync(bin, ['--version'], { stdio: 'ignore', windowsHide: true, timeout: 4000 });
      return bin;
    } catch {
      // try next
    }
  }
  return process.platform === 'win32' ? 'python' : 'python3';
}

function ensurePillow(pythonBin: string): void {
  try {
    execFileSync(pythonBin, ['-c', 'import PIL'], { stdio: 'ignore', windowsHide: true, timeout: 6000 });
  } catch {
    execFileSync(pythonBin, ['-m', 'pip', 'install', '--quiet', 'pillow'], {
      stdio: 'ignore',
      windowsHide: true,
      timeout: 60_000,
    });
  }
}

export function resolveOrGenerateProjectIcon(opts: {
  projectDir: string;
  appName: string;
  description?: string;
  customIconPath?: string;
}): string | null {
  const assetsDir = path.join(opts.projectDir, 'assets');
  const outIco = path.join(assetsDir, 'app_icon.ico');
  const outPng = path.join(assetsDir, 'app_icon.png');
  const scriptPath = path.resolve(process.cwd(), 'scripts', 'generate_icon.py');

  try {
    fs.mkdirSync(assetsDir, { recursive: true });
    const pythonBin = findPythonBin();
    ensurePillow(pythonBin);

    const customPath = opts.customIconPath?.trim();
    const hasCustom = Boolean(customPath && fs.existsSync(customPath));

    if (!fs.existsSync(scriptPath)) {
      return hasCustom && customPath?.toLowerCase().endsWith('.ico') ? path.resolve(customPath) : null;
    }

    const args = [
      scriptPath,
      '--name',
      opts.appName || path.basename(opts.projectDir),
      '--desc',
      (opts.description || '').slice(0, 300),
      '--out',
      outIco,
      '--png',
      outPng,
    ];
    if (hasCustom && customPath) {
      args.push('--custom', path.resolve(customPath));
    }

    execFileSync(pythonBin, args, { windowsHide: true, timeout: 30_000 });
    return fs.existsSync(outIco) ? outIco : null;
  } catch {
    return null;
  }
}
