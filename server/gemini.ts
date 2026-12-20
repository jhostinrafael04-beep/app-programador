import { GoogleGenAI } from '@google/genai';

const FREE_TIER_MODELS = [
  'gemini-helium',
  'gemini-4-hydrogen',
  'gemini-3.5-flash-lite',
] as const;

type FreeTierModel = (typeof FREE_TIER_MODELS)[number];

function getClient(): GoogleGenAI {
  const rawKey = process.env.GEMINI_API_KEY ?? '';
  const apiKey = rawKey.trim().replace(/^["']|["']$/g, '');
  if (!apiKey) {
    throw new Error(
      'GEMINI_API_KEY no está configurada. Configúrala en %APPDATA%\\Panalcore\\.env o con setx GEMINI_API_KEY y reinicia app-programador.exe.'
    );
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function parseErrorDetails(err: unknown): {
  statusCode?: number;
  detailMessage: string;
  reason: string;
  rawMessage: string;
} {
  const rawMessage = err instanceof Error ? err.message : String(err);
  const anyErr = err as { statusCode?: number; status?: number; body?: string };
  const statusCode =
    typeof anyErr?.statusCode === 'number'
      ? anyErr.statusCode
      : typeof anyErr?.status === 'number'
        ? anyErr.status
        : undefined;

  let detailMessage = '';
  let reason = '';

  if (typeof anyErr?.body === 'string' && anyErr.body.trim()) {
    try {
      const parsed = JSON.parse(anyErr.body);
      const entry = Array.isArray(parsed) ? parsed[0] : parsed;
      if (entry?.error?.message) {
        detailMessage = String(entry.error.message);
      } else if (entry?.message) {
        detailMessage = String(entry.message);
      }
      const details = entry?.error?.details;
      if (Array.isArray(details)) {
        const info = details.find((d: { reason?: unknown }) => typeof d?.reason === 'string');
        if (info?.reason) {
          reason = String(info.reason);
        }
      }
    } catch {
      detailMessage = anyErr.body.trim().slice(0, 400);
    }
  }

  return { statusCode, detailMessage, reason, rawMessage };
}

function extractGeminiError(err: unknown): Error {
  const { statusCode, detailMessage, reason, rawMessage } = parseErrorDetails(err);

  if (reason === 'API_KEY_INVALID' || detailMessage.includes('API key not valid')) {
    return new Error(
      'La GEMINI_API_KEY no es válida. Verifica en Windows o %APPDATA%\\Panalcore\\.env que pegaste la clave correcta sin comillas ni espacios, y reinicia la aplicación.'
    );
  }

  if (detailMessage) {
    const codePrefix = statusCode ? `[${statusCode}] ` : '';
    return new Error(`${codePrefix}${detailMessage}`);
  }

  return new Error(rawMessage);
}

function isRetryableOrFallbackError(err: unknown): { retryable: boolean; fallbackImmediately: boolean } {
  const { statusCode, detailMessage, reason, rawMessage } = parseErrorDetails(err);
  const combined = `${detailMessage} ${rawMessage}`.toLowerCase();

  if (
    reason === 'API_KEY_INVALID' ||
    combined.includes('api key not valid') ||
    statusCode === 401 ||
    statusCode === 403
  ) {
    return { retryable: false, fallbackImmediately: false };
  }

  // Si un modelo específico no está disponible o devuelve 404, saltar de inmediato al siguiente
  if (statusCode === 404 || combined.includes('not found') || combined.includes('is not supported')) {
    return { retryable: true, fallbackImmediately: true };
  }

  // Saturación temporal, límite de cuota por minuto o cortes de red transitorios
  if (
    statusCode === 429 ||
    statusCode === 500 ||
    statusCode === 502 ||
    statusCode === 503 ||
    statusCode === 504 ||
    combined.includes('high demand') ||
    combined.includes('unavailable') ||
    combined.includes('resource_exhausted') ||
    combined.includes('overloaded') ||
    combined.includes('try again later') ||
    combined.includes('timeout') ||
    combined.includes('econnreset') ||
    combined.includes('etimedout') ||
    combined.includes('fetch failed')
  ) {
    return { retryable: true, fallbackImmediately: false };
  }

  return { retryable: false, fallbackImmediately: false };
}

async function executeWithFreeTierFallback<T>(
  runner: (ai: GoogleGenAI, model: FreeTierModel) => Promise<T>
): Promise<T> {
  const ai = getClient();
  const rounds = 2;
  let lastError: unknown;

  for (let round = 0; round < rounds; round++) {
    for (let idx = 0; idx < FREE_TIER_MODELS.length; idx++) {
      const model = FREE_TIER_MODELS[idx];
      try {
        return await runner(ai, model);
      } catch (err) {
        lastError = err;
        const { retryable, fallbackImmediately } = isRetryableOrFallbackError(err);
        if (!retryable) {
          throw extractGeminiError(err);
        }

        const isLastAttempt =
          round === rounds - 1 && idx === FREE_TIER_MODELS.length - 1;
        if (isLastAttempt) {
          break;
        }

        if (!fallbackImmediately) {
          const baseMs = round === 0 ? 900 + idx * 500 : 2200 + idx * 800;
          await delay(baseMs);
        }
      }
    }
  }

  const finalErr = extractGeminiError(lastError);
  throw new Error(
    `Todos los modelos gratuitos de respaldo (${FREE_TIER_MODELS.join(', ')}) están saturados temporalmente. Último detalle: ${finalErr.message}`
  );
}

async function runTextInteraction(params: {
  prompt: string;
  systemInstruction: string;
  thinkingLevel?: 'low' | 'medium' | 'high';
}): Promise<string> {
  return executeWithFreeTierFallback(async (ai, model) => {
    const interaction = await ai.interactions.create({
      model,
      input: params.prompt,
      system_instruction: params.systemInstruction,
      ...(model !== 'gemini-3.5-flash-lite'
        ? {
            generation_config: {
              thinking_level: params.thinkingLevel ?? 'medium',
            },
          }
        : {}),
      store: false,
    });

    if (!interaction.output_text) {
      throw new Error('El modelo no devolvió contenido de texto en esta interacción.');
    }
    return interaction.output_text;
  });
}

async function runJsonInteraction<T>(params: {
  prompt: string;
  systemInstruction: string;
  schema: Record<string, unknown>;
  thinkingLevel?: 'low' | 'medium' | 'high';
}): Promise<T> {
  return executeWithFreeTierFallback(async (ai, model) => {
    const interaction = await ai.interactions.create({
      model,
      input: params.prompt,
      system_instruction: params.systemInstruction,
      ...(model !== 'gemini-3.5-flash-lite'
        ? {
            generation_config: {
              thinking_level: params.thinkingLevel ?? 'medium',
            },
          }
        : {}),
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: params.schema,
      },
      store: false,
    });

    const rawText = interaction.output_text?.trim();
    if (!rawText) {
      throw new Error('No se recibió una respuesta JSON válida del modelo.');
    }
    const cleanJson = rawText
      .replace(/^```(?:json)?\s*/i, '')
      .replace(/\s*```$/i, '')
      .trim();
    return JSON.parse(cleanJson) as T;
  });
}

export interface GeneratedAppResult {
  appName: string;
  summary: string;
  stack: string[];
  architectureNotes: string[];
  files: Array<{
    path: string;
    language: string;
    description: string;
    content: string;
  }>;
}

export async function generateAppBlueprint(
  prompt: string,
  stackPreference: string,
  thinkingLevel: 'low' | 'medium' | 'high' = 'high',
  folderStructure?: string
): Promise<GeneratedAppResult> {
  const structureText = typeof folderStructure === 'string' ? folderStructure.trim() : '';
  const structurePrompt = structureText
    ? `\n\nEstructura de carpetas y archivos solicitada (respeta exactamente estas rutas y agrega los archivos necesarios para que compile y pase pruebas):\n${structureText}`
    : '';

  const systemInstruction = structureText
    ? 'Eres un ingeniero de software principal de nivel mundial. Responde siempre en español salvo nombres de código/identificadores. Genera hasta 20 archivos reales, limpios, completos, listos para producción y sin código de relleno, respetando la estructura de carpetas indicada e incluyendo archivos de dependencias y pruebas cuando corresponda.'
    : 'Eres un ingeniero de software principal de nivel mundial. Responde siempre en español salvo nombres de código/identificadores. Genera entre 4 y 8 archivos reales, limpios, tipados, listos para producción y sin código de relleno. Incluye buenas prácticas de seguridad y manejo de errores.';

  return runJsonInteraction<GeneratedAppResult>({
    prompt: `Diseña y genera una aplicación profesional completa basada en este objetivo:\n"${prompt}"\nStack preferido: ${stackPreference || 'TypeScript + React + Node.js'}.${structurePrompt}`,
    systemInstruction,
    thinkingLevel,
    schema: {
      type: 'object',
      properties: {
        appName: { type: 'string' },
        summary: { type: 'string' },
        stack: { type: 'array', items: { type: 'string' } },
        architectureNotes: { type: 'array', items: { type: 'string' } },
        files: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              path: { type: 'string' },
              language: { type: 'string' },
              description: { type: 'string' },
              content: { type: 'string' },
            },
            required: ['path', 'language', 'description', 'content'],
          },
        },
      },
      required: ['appName', 'summary', 'stack', 'architectureNotes', 'files'],
    },
  });
}

export interface CodeOptimizationResult {
  optimizedCode: string;
  summary: string;
  complexityBefore: string;
  complexityAfter: string;
  improvements: Array<{
    category: 'Rendimiento' | 'Seguridad' | 'Arquitectura' | 'Legibilidad';
    title: string;
    detail: string;
  }>;
}

export async function optimizeCode(
  code: string,
  language: string,
  focus: string,
  thinkingLevel: 'low' | 'medium' | 'high' = 'medium'
): Promise<CodeOptimizationResult> {
  return runJsonInteraction<CodeOptimizationResult>({
    prompt: `Optimiza este código (${language}). Prioridad: ${focus || 'equilibrio entre rendimiento, seguridad y claridad'}.\n\n\`\`\`${language}\n${code}\n\`\`\``,
    systemInstruction:
      'Eres un especialista en optimización de código y seguridad de aplicaciones. Devuelve código completo mejorado que preserve la funcionalidad original, sin omitir lógica, junto con un diagnóstico preciso en español de complejidad temporal/espacial y mejoras aplicadas.',
    thinkingLevel,
    schema: {
      type: 'object',
      properties: {
        optimizedCode: { type: 'string' },
        summary: { type: 'string' },
        complexityBefore: { type: 'string' },
        complexityAfter: { type: 'string' },
        improvements: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              category: { type: 'string', enum: ['Rendimiento', 'Seguridad', 'Arquitectura', 'Legibilidad'] },
              title: { type: 'string' },
              detail: { type: 'string' },
            },
            required: ['category', 'title', 'detail'],
          },
        },
      },
      required: ['optimizedCode', 'summary', 'complexityBefore', 'complexityAfter', 'improvements'],
    },
  });
}

export async function generateDocumentation(
  code: string,
  docType: string,
  projectName: string,
  thinkingLevel: 'low' | 'medium' | 'high' = 'medium'
): Promise<string> {
  return runTextInteraction({
    prompt: `Genera documentación técnica en formato Markdown (${docType || 'README + Referencia de API'}) para el proyecto "${projectName || 'Panal Module'}".\n\nCódigo fuente:\n\`\`\`\n${code}\n\`\`\``,
    systemInstruction:
      'Eres un arquitecto y technical writer senior. Redacta documentación clara, rigurosa y útil en español con secciones estructuradas, contratos de entrada/salida, manejo de errores, guía rápida de uso y diagrama de arquitectura en bloque Mermaid cuando aporte claridad.',
    thinkingLevel,
  });
}

export async function suggestArchitecture(
  problem: string,
  constraints: string,
  thinkingLevel: 'low' | 'medium' | 'high' = 'high'
): Promise<string> {
  return runTextInteraction({
    prompt: `Analiza y diseña la arquitectura recomendada para este problema:\n"${problem}"\n\nRestricciones y escala esperada:\n"${constraints || 'Alta confiabilidad, mantenimiento sencillo, seguridad desde el diseño.'}"`,
    systemInstruction:
      'Eres un Staff/Principal Software Architect. Responde en español con criterio técnico realista (sin buzzwords vacíos). Estructura la respuesta en: 1) Arquitectura recomendada y motivo, 2) Componentes y flujo de datos (con diagrama Mermaid), 3) Patrones de diseño clave, 4) Seguridad y observabilidad, 5) Matriz de trade-offs (alternativas descartadas), 6) Plan incremental de implementación.',
    thinkingLevel,
  });
}

export async function runAgentTask(params: {
  agentName: string;
  systemPrompt: string;
  goal: string;
  contextCode?: string;
  thinkingLevel?: 'low' | 'medium' | 'high';
}): Promise<string> {
  const fullPrompt = params.contextCode
    ? `Objetivo:\n${params.goal}\n\nContexto de código:\n\`\`\`\n${params.contextCode}\n\`\`\``
    : `Objetivo:\n${params.goal}`;

  return runTextInteraction({
    prompt: fullPrompt,
    systemInstruction: `Eres el agente autónomo "${params.agentName}" dentro del ecosistema Panalcore. ${params.systemPrompt} Responde en español de forma accionable, concreta y verificable.`,
    thinkingLevel: params.thinkingLevel ?? 'medium',
  });
}

export async function runAutomationStep(params: {
  workflowName: string;
  stepIndex: number;
  stepInstruction: string;
  inputContext: string;
  previousOutputs: string[];
}): Promise<string> {
  const prevSummary =
    params.previousOutputs.length > 0
      ? params.previousOutputs.map((out, i) => `### Resultado Paso ${i + 1}\n${out}`).join('\n\n')
      : 'Ninguno (primer paso).';

  return runTextInteraction({
    prompt: `Workflow: ${params.workflowName}\nPaso ${params.stepIndex + 1}: ${params.stepInstruction}\n\nEntrada base:\n${params.inputContext}\n\nContexto acumulado:\n${prevSummary}`,
    systemInstruction:
      'Ejecutas un paso dentro de un pipeline de automatización de ingeniería. Entrega una salida limpia, estructurada en Markdown y en español, lista para alimentar el siguiente paso del flujo.',
    thinkingLevel: 'medium',
  });
}

export async function runCliAssistant(
  command: string,
  contextCode?: string
): Promise<string> {
  const prompt = contextCode
    ? `Comando/consulta en terminal Panalcore: ${command}\n\nArchivo activo en editor:\n\`\`\`\n${contextCode.slice(0, 6000)}\n\`\`\``
    : `Comando/consulta en terminal Panalcore: ${command}`;

  return runTextInteraction({
    prompt,
    systemInstruction:
      'Eres el motor de consola de Panalcore. Responde en español de forma concisa, precisa y técnica, apta para mostrarse en una terminal de desarrollador.',
    thinkingLevel: 'low',
  });
}
