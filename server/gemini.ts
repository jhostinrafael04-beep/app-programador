import { GoogleGenAI } from '@google/genai';

const MODEL_NAME = 'gemini-helium';

function getClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY no está configurada en el servidor (Settings > Secrets).');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

async function runTextInteraction(params: {
  prompt: string;
  systemInstruction: string;
  thinkingLevel?: 'low' | 'medium' | 'high';
}): Promise<string> {
  const ai = getClient();
  const interaction = await ai.interactions.create({
    model: MODEL_NAME,
    input: params.prompt,
    system_instruction: params.systemInstruction,
    generation_config: {
      thinking_level: params.thinkingLevel ?? 'medium',
    },
    store: false,
  });

  if (!interaction.output_text) {
    throw new Error('El modelo no devolvió contenido de texto en esta interacción.');
  }
  return interaction.output_text;
}

async function runJsonInteraction<T>(params: {
  prompt: string;
  systemInstruction: string;
  schema: Record<string, unknown>;
  thinkingLevel?: 'low' | 'medium' | 'high';
}): Promise<T> {
  const ai = getClient();
  const interaction = await ai.interactions.create({
    model: MODEL_NAME,
    input: params.prompt,
    system_instruction: params.systemInstruction,
    generation_config: {
      thinking_level: params.thinkingLevel ?? 'medium',
    },
    response_format: {
      type: 'text',
      mime_type: 'application/json',
      schema: params.schema,
    },
    store: false,
  });

  const text = interaction.output_text?.trim();
  if (!text) {
    throw new Error('No se recibió una respuesta JSON válida del modelo.');
  }
  return JSON.parse(text) as T;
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
  folderStructure?: string,
  thinkingLevel: 'low' | 'medium' | 'high' = 'high'
): Promise<GeneratedAppResult> {
  const structureBlock = folderStructure?.trim()
    ? `\n\nESTRUCTURA DE CARPETAS Y ARCHIVOS OBLIGATORIA (respeta exactamente estas rutas y nombres):\n${folderStructure.trim()}`
    : '';

  return runJsonInteraction<GeneratedAppResult>({
    prompt: `Diseña y genera una aplicación profesional completa basada en este objetivo:\n"${prompt}"\nStack preferido: ${stackPreference || 'TypeScript + React + Node.js'}.${structureBlock}`,
    systemInstruction:
      'Eres un ingeniero de software principal de nivel mundial. Responde siempre en español salvo nombres de código/identificadores. Si el usuario definió una estructura de carpetas y archivos, genera TODOS los archivos solicitados en esas rutas exactas (hasta 20 archivos) con código real, limpio, conectado entre módulos, pruebas unitarias y manejo de errores. Si no definió estructura, genera entre 4 y 8 archivos reales listos para producción.',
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
