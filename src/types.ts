export type AppId = 'panalcore' | 'panaldev';

export type CoreViewId =
  | 'identidad'
  | 'certificado'
  | 'permisos'
  | 'historial'
  | 'agentes'
  | 'comunicaciones'
  | 'configuracion';

export type DevViewId =
  | 'studio'
  | 'architect'
  | 'dev-agents'
  | 'automation'
  | 'docs'
  | 'exe';

export type ViewId = CoreViewId | DevViewId;

export type PermissionScopes = Record<string, boolean>;

export type VaultFileName =
  | 'identidad.dat'
  | 'certificado.dat'
  | 'permisos.dat'
  | 'historial.dat'
  | 'agentes.dat'
  | 'mensajes.dat'
  | 'configuracion.dat';

export interface UserSummary {
  fullName: string;
  email: string;
  role: string;
  organization: string;
  keyVersion?: number;
  mfaEnabled?: boolean;
  remainingRecoveryCodes?: number;
}

export interface VaultFileSummary {
  name: VaultFileName;
  sizeBytes: number;
  algorithm: string;
  keyVersion: number;
  sha256: string;
  updatedAt: string;
  integrityVerified: boolean;
}

export interface SavedAgent {
  id: string;
  name: string;
  specialty: string;
  systemPrompt: string;
  thinkingLevel: 'low' | 'medium' | 'high';
  createdAt: string;
}

export interface SavedAutomation {
  id: string;
  name: string;
  description: string;
  steps: string[];
  lastRunAt?: string;
}

export interface VaultConfig {
  activeModel: string;
  thinkingLevel: 'low' | 'medium' | 'high';
  autoLockMinutes: number;
  language: 'es';
  editorTabSize: number;
  strictEncryptionAudit: boolean;
  agents: SavedAgent[];
  automations: SavedAutomation[];
  updatedAt: string;
}

export interface GeneratedFile {
  path: string;
  language: string;
  description: string;
  content: string;
}

export interface GeneratedAppResult {
  appName: string;
  summary: string;
  stack: string[];
  architectureNotes: string[];
  files: GeneratedFile[];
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

export interface CliEntry {
  id: string;
  kind: 'command' | 'output' | 'error' | 'info';
  text: string;
  timestamp: string;
}

export interface EncryptedEnvelope {
  magic: 'PANAL1';
  algorithm: 'AES-256-GCM';
  kdf: 'scrypt';
  keyVersion: number;
  salt: string;
  iv: string;
  authTag: string;
  ciphertext: string;
  sha256: string;
  updatedAt: string;
}

export interface VaultFileDetail {
  name: VaultFileName;
  envelope: EncryptedEnvelope;
  decrypted: unknown;
}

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
