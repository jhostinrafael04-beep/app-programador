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
