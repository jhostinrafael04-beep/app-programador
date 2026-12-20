import type {
  CodeOptimizationResult,
  GeneratedAppResult,
  UserSummary,
  VaultConfig,
  VaultFileDetail,
  VaultFileName,
  VaultFileSummary,
  WorkspaceCheckResult,
  WorkspaceExeBuildResult,
  WorkspaceScanResult,
} from './types';

// Bearer token lives strictly in memory (never written to localStorage or sessionStorage)
let sessionToken: string | null = null;

export function setSessionToken(token: string | null): void {
  sessionToken = token;
}

export function getSessionToken(): string | null {
  return sessionToken;
}

async function apiFetch<T>(url: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (!headers.has('Content-Type') && init.body) {
    headers.set('Content-Type', 'application/json');
  }
  if (sessionToken) {
    headers.set('Authorization', `Bearer ${sessionToken}`);
  }

  const res = await fetch(url, { ...init, headers });
  if (!res.ok) {
    let message = `Error ${res.status}`;
    try {
      const payload = (await res.json()) as { error?: string };
      if (payload?.error) message = payload.error;
    } catch {
      // ignore non-json error body
    }
    throw new Error(message);
  }
  return res.json() as Promise<T>;
}

export async function getVaultStatus(): Promise<{
  initialized: boolean;
  expectedFiles: VaultFileName[];
  algorithm: string;
  mfa: string;
}> {
  return apiFetch('/api/vault/status');
}

export async function createTotpSetup(email: string): Promise<{
  secretBase32: string;
  otpauthUri: string;
  qrSvg: string;
}> {
  return apiFetch('/api/vault/setup/totp', {
    method: 'POST',
    body: JSON.stringify({ email }),
  });
}

export async function setupVault(payload: {
  fullName: string;
  email: string;
  organization: string;
  masterPassword: string;
  totpSecretBase32: string;
  totpCode: string;
}): Promise<{
  token: string;
  user: UserSummary;
  recoveryCodes: string[];
}> {
  const data = await apiFetch<{ token: string; user: UserSummary; recoveryCodes: string[] }>(
    '/api/vault/setup',
    {
      method: 'POST',
      body: JSON.stringify(payload),
    }
  );
  setSessionToken(data.token);
  return data;
}

export async function unlockVaultApi(payload: {
  masterPassword: string;
  mfaCode: string;
}): Promise<{
  token: string;
  usedRecoveryCode: boolean;
  user: UserSummary;
}> {
  const data = await apiFetch<{ token: string; usedRecoveryCode: boolean; user: UserSummary }>(
    '/api/vault/unlock',
    {
      method: 'POST',
      body: JSON.stringify(payload),
    }
  );
  setSessionToken(data.token);
  return data;
}

export async function openWorkspaceSession(): Promise<{
  token: string;
  user: UserSummary;
}> {
  const data = await apiFetch<{ token: string; user: UserSummary }>('/api/vault/session', {
    method: 'POST',
  });
  setSessionToken(data.token);
  return data;
}

export async function updateIdentityApi(patch: {
  fullName?: string;
  email?: string;
  organization?: string;
}): Promise<{
  fullName: string;
  email: string;
  organization: string;
  role: string;
}> {
  return apiFetch('/api/vault/identity', {
    method: 'PUT',
    body: JSON.stringify(patch),
  });
}

export async function lockVaultApi(): Promise<void> {
  try {
    await apiFetch('/api/vault/lock', { method: 'POST' });
  } finally {
    setSessionToken(null);
  }
}

export async function fetchVaultSummary(): Promise<{
  user: UserSummary;
  permissions: Record<string, boolean>;
  files: VaultFileSummary[];
  config: VaultConfig;
}> {
  return apiFetch('/api/vault/summary');
}

export async function fetchVaultFile(name: VaultFileName): Promise<VaultFileDetail> {
  return apiFetch(`/api/vault/file/${encodeURIComponent(name)}`);
}

export async function updatePermissionsApi(scopes: Record<string, boolean>): Promise<unknown> {
  return apiFetch('/api/vault/permissions', {
    method: 'PUT',
    body: JSON.stringify({ scopes }),
  });
}

export async function postVaultMessageApi(subject: string, body: string): Promise<unknown> {
  return apiFetch('/api/vault/messages', {
    method: 'POST',
    body: JSON.stringify({ subject, body }),
  });
}

export async function saveVaultConfigApi(patch: Partial<VaultConfig>): Promise<VaultConfig> {
  return apiFetch('/api/vault/config', {
    method: 'PUT',
    body: JSON.stringify(patch),
  });
}

export async function rotateVaultKeysApi(currentPassword: string, newPassword: string): Promise<{
  ok: boolean;
  keyVersion: number;
}> {
  return apiFetch('/api/vault/rotate-keys', {
    method: 'POST',
    body: JSON.stringify({ currentPassword, newPassword }),
  });
}

export async function generateAppApi(
  prompt: string,
  stack: string,
  folderStructure?: string[]
): Promise<GeneratedAppResult> {
  return apiFetch('/api/ai/generate-app', {
    method: 'POST',
    body: JSON.stringify({ prompt, stack, folderStructure }),
  });
}

export async function optimizeCodeApi(
  code: string,
  language: string,
  focus: string
): Promise<CodeOptimizationResult> {
  return apiFetch('/api/ai/optimize', {
    method: 'POST',
    body: JSON.stringify({ code, language, focus }),
  });
}

export async function generateDocsApi(
  code: string,
  docType: string,
  projectName: string
): Promise<{ markdown: string }> {
  return apiFetch('/api/ai/docs', {
    method: 'POST',
    body: JSON.stringify({ code, docType, projectName }),
  });
}

export async function suggestArchitectureApi(
  problem: string,
  constraints: string
): Promise<{ markdown: string }> {
  return apiFetch('/api/ai/architecture', {
    method: 'POST',
    body: JSON.stringify({ problem, constraints }),
  });
}

export async function runAgentApi(payload: {
  agentName: string;
  systemPrompt: string;
  goal: string;
  contextCode?: string;
  thinkingLevel?: 'low' | 'medium' | 'high';
}): Promise<{ output: string }> {
  return apiFetch('/api/ai/agent-run', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function runAutomationStepApi(payload: {
  workflowName: string;
  stepIndex: number;
  stepInstruction: string;
  inputContext: string;
  previousOutputs: string[];
}): Promise<{ output: string }> {
  return apiFetch('/api/ai/automation-step', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function runCliAssistantApi(command: string, contextCode?: string): Promise<{ output: string }> {
  return apiFetch('/api/ai/cli', {
    method: 'POST',
    body: JSON.stringify({ command, contextCode }),
  });
}

export async function pickWorkspaceFolderApi(): Promise<{
  cancelled: boolean;
  projectDir?: string;
}> {
  return apiFetch('/api/workspace/pick-folder', {
    method: 'POST',
  });
}

export async function openWorkspaceApi(projectDir: string): Promise<WorkspaceScanResult> {
  return apiFetch('/api/workspace/open', {
    method: 'POST',
    body: JSON.stringify({ projectDir }),
  });
}

export async function materializeProjectApi(
  projectDir: string,
  files: Array<{ path: string; content: string }>
): Promise<WorkspaceScanResult> {
  return apiFetch('/api/workspace/materialize', {
    method: 'POST',
    body: JSON.stringify({ projectDir, files }),
  });
}

export async function readWorkspaceFileApi(
  projectDir: string,
  filePath: string
): Promise<{ path: string; content: string; language?: string }> {
  return apiFetch('/api/workspace/file/read', {
    method: 'POST',
    body: JSON.stringify({ projectDir, filePath }),
  });
}

export async function writeWorkspaceFileApi(
  projectDir: string,
  filePath: string,
  content: string
): Promise<{ path: string; saved: boolean }> {
  return apiFetch('/api/workspace/file', {
    method: 'PUT',
    body: JSON.stringify({ projectDir, filePath, content }),
  });
}

export async function runWorkspaceCheckApi(
  projectDir: string,
  checkId: string
): Promise<WorkspaceCheckResult> {
  return apiFetch('/api/workspace/run-check', {
    method: 'POST',
    body: JSON.stringify({ projectDir, checkId }),
  });
}

export async function buildWorkspaceExeApi(projectDir: string): Promise<WorkspaceExeBuildResult> {
  return apiFetch('/api/workspace/build-exe', {
    method: 'POST',
    body: JSON.stringify({ projectDir }),
  });
}

export async function downloadAuthenticatedZip(endpoint: string, fallbackFilename: string): Promise<void> {
  const headers = new Headers();
  if (sessionToken) {
    headers.set('Authorization', `Bearer ${sessionToken}`);
  }
  const res = await fetch(endpoint, { headers });
  if (!res.ok) {
    let message = `Error ${res.status}`;
    try {
      const payload = (await res.json()) as { error?: string };
      if (payload?.error) message = payload.error;
    } catch {
      // ignore
    }
    throw new Error(message);
  }
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fallbackFilename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
