export interface DiagnosticItem {
  id: string;
  severity: 'error' | 'warn' | 'info';
  category: 'Seguridad' | 'Rendimiento' | 'Tipos' | 'Arquitectura';
  message: string;
  line?: number;
}

export interface LiveCodeMetrics {
  lines: number;
  characters: number;
  complexity: number;
  maxNesting: number;
  score: number;
  diagnostics: DiagnosticItem[];
}

export function analyzeCodeLocally(code: string, language: string): LiveCodeMetrics {
  const linesArr = code.split('\n');
  const lines = linesArr.length;
  const characters = code.length;
  const diagnostics: DiagnosticItem[] = [];

  // Estimate cyclomatic complexity via decision keywords & logical operators
  const branchMatches = code.match(/\b(if|else\s+if|for|while|case|catch|switch)\b|&&|\|\||\?(?!\.)/g);
  const complexity = 1 + (branchMatches ? branchMatches.length : 0);

  // Estimate maximum brace nesting depth
  let depth = 0;
  let maxNesting = 0;
  for (const ch of code) {
    if (ch === '{') {
      depth += 1;
      if (depth > maxNesting) maxNesting = depth;
    } else if (ch === '}' && depth > 0) {
      depth -= 1;
    }
  }

  // Per-line checks for real-time actionable feedback
  let inLoop = false;
  let loopBraceDepth = 0;
  let currentDepth = 0;

  linesArr.forEach((rawLine, idx) => {
    const lineNum = idx + 1;
    const line = rawLine.trim();
    if (!line || line.startsWith('//') || line.startsWith('*') || line.startsWith('#')) {
      return;
    }

    if (/\b(for|while)\s*\(/.test(line)) {
      inLoop = true;
      loopBraceDepth = currentDepth;
    }

    if (inLoop && /\bawait\b/.test(line)) {
      diagnostics.push({
        id: `loop-await-${lineNum}`,
        severity: 'warn',
        category: 'Rendimiento',
        line: lineNum,
        message: 'await secuencial dentro de un bucle; considera Promise.all o concurrencia controlada.',
      });
    }

    if (/\beval\s*\(|new\s+Function\s*\(/.test(line)) {
      diagnostics.push({
        id: `eval-${lineNum}`,
        severity: 'error',
        category: 'Seguridad',
        line: lineNum,
        message: 'Ejecución dinámica de código (eval / Function) detectada.',
      });
    }

    if (/dangerouslySetInnerHTML|\.innerHTML\s*=/.test(line)) {
      diagnostics.push({
        id: `xss-${lineNum}`,
        severity: 'error',
        category: 'Seguridad',
        line: lineNum,
        message: 'Posible riesgo XSS al inyectar HTML sin sanitizar.',
      });
    }

    if (/(api[_-]?key|secret|password|token)\s*[:=]\s*['"][^'"]{8,}['"]/i.test(line)) {
      diagnostics.push({
        id: `secret-${lineNum}`,
        severity: 'error',
        category: 'Seguridad',
        line: lineNum,
        message: 'Posible secreto o credencial escrita directamente en el código.',
      });
    }

    if (/SELECT\s+.*(\+\s*|\$\{)/i.test(line)) {
      diagnostics.push({
        id: `sqli-${lineNum}`,
        severity: 'error',
        category: 'Seguridad',
        line: lineNum,
        message: 'Concatenación en consulta SQL; usa consultas parametrizadas.',
      });
    }

    if (
      (language === 'typescript' || language === 'tsx') &&
      /:\s*any\b|\bas\s+any\b/.test(line)
    ) {
      diagnostics.push({
        id: `any-${lineNum}`,
        severity: 'warn',
        category: 'Tipos',
        line: lineNum,
        message: 'Uso de tipo "any"; prefiere tipos explícitos o "unknown".',
      });
    }

    if (/\bconsole\.log\s*\(/.test(line)) {
      diagnostics.push({
        id: `log-${lineNum}`,
        severity: 'info',
        category: 'Arquitectura',
        line: lineNum,
        message: 'console.log detectado; usa un logger estructurado en producción.',
      });
    }

    for (const ch of rawLine) {
      if (ch === '{') currentDepth += 1;
      if (ch === '}' && currentDepth > 0) {
        currentDepth -= 1;
        if (inLoop && currentDepth <= loopBraceDepth) {
          inLoop = false;
        }
      }
    }
  });

  if (/\bfetch\s*\(/.test(code) && !/\btry\s*\{|\.catch\s*\(/.test(code)) {
    diagnostics.push({
      id: 'missing-fetch-err',
      severity: 'warn',
      category: 'Arquitectura',
      message: 'Llamada a fetch sin manejo explícito de errores (try/catch o .catch).',
    });
  }

  if (maxNesting >= 5) {
    diagnostics.push({
      id: 'high-nesting',
      severity: 'warn',
      category: 'Arquitectura',
      message: `Anidamiento profundo (${maxNesting} niveles); aplica retornos tempranos o extrae funciones.`,
    });
  }

  if (complexity >= 14) {
    diagnostics.push({
      id: 'high-complexity',
      severity: 'warn',
      category: 'Rendimiento',
      message: `Complejidad ciclomática estimada alta (${complexity}); divide la lógica en módulos cohesivos.`,
    });
  }

  let penalty = 0;
  for (const d of diagnostics) {
    if (d.severity === 'error') penalty += 18;
    else if (d.severity === 'warn') penalty += 8;
    else penalty += 2;
  }
  const score = Math.max(15, Math.min(100, 100 - penalty));

  return {
    lines,
    characters,
    complexity,
    maxNesting,
    score,
    diagnostics: diagnostics.slice(0, 12),
  };
}

export interface DiffLine {
  kind: 'same' | 'add' | 'remove';
  text: string;
  oldNum?: number;
  newNum?: number;
}

// Lightweight LCS line diff bounded safely for responsive browser rendering
export function computeLineDiff(before: string, after: string): DiffLine[] {
  const a = before.split('\n');
  const b = after.split('\n');
  if (a.length * b.length > 160000) {
    return [
      ...a.map((text, i) => ({ kind: 'remove' as const, text, oldNum: i + 1 })),
      ...b.map((text, i) => ({ kind: 'add' as const, text, newNum: i + 1 })),
    ];
  }

  const m = a.length;
  const n = b.length;
  const dp: Uint16Array[] = Array.from({ length: m + 1 }, () => new Uint16Array(n + 1));

  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      if (a[i] === b[j]) {
        dp[i][j] = dp[i + 1][j + 1] + 1;
      } else {
        dp[i][j] = dp[i + 1][j] >= dp[i][j + 1] ? dp[i + 1][j] : dp[i][j + 1];
      }
    }
  }

  const result: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (a[i] === b[j]) {
      result.push({ kind: 'same', text: a[i], oldNum: i + 1, newNum: j + 1 });
      i += 1;
      j += 1;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      result.push({ kind: 'remove', text: a[i], oldNum: i + 1 });
      i += 1;
    } else {
      result.push({ kind: 'add', text: b[j], newNum: j + 1 });
      j += 1;
    }
  }
  while (i < m) {
    result.push({ kind: 'remove', text: a[i], oldNum: i + 1 });
    i += 1;
  }
  while (j < n) {
    result.push({ kind: 'add', text: b[j], newNum: j + 1 });
    j += 1;
  }
  return result;
}
