export async function generateAppApi(
  prompt: string,
  stack: string,
  folderStructure?: string
): Promise<GeneratedAppResult> {
  return apiFetch('/api/ai/generate-app', {
    method: 'POST',
    body: JSON.stringify({ prompt, stack, folderStructure }),
  });
}
