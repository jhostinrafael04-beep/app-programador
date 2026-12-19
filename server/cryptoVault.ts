import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import QRCode from 'qrcode';

export const VAULT_FILES = [
  'identidad.dat',
  'certificado.dat',
  'permisos.dat',
  'historial.dat',
  'agentes.dat',
  'mensajes.dat',
  'configuracion.dat',
] as const;

export type VaultFileName = (typeof VAULT_FILES)[number];

const DATA_ROOT = process.env.PANAL_DATA_DIR
  ? path.resolve(process.env.PANAL_DATA_DIR)
  : process.cwd();
const PANAL_DIR = path.resolve(DATA_ROOT, '.panal');
const SCRYPT_PARAMS = { N: 16384, r: 8, p: 1, keyLen: 32 };
const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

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

export interface IdentityData {
  id: string;
  fullName: string;
  email: string;
  role: 'architect' | 'admin';
  organization: string;
  createdAt: string;
  keyVersion: number;
  mfaEnabled: boolean;
  totpSecretBase32: string;
  recoveryCodeHashes: Array<{ salt: string; hash: string; used: boolean }>;
}

export interface CertificateData {
  serialNumber: string;
  issuer: string;
  subject: string;
  algorithm: string;
  fingerprintSha256: string;
  issuedAt: string;
  expiresAt: string;
  publicKeyPem: string;
  signatureHex: string;
  status: 'valid' | 'revoked';
}

export interface PermissionMatrix {
  role: string;
  updatedAt: string;
  scopes: {
    vaultRead: boolean;
    vaultWrite: boolean;
    keyRotation: boolean;
    agentExecution: boolean;
    automationRun: boolean;
    codeOptimization: boolean;
    docGeneration: boolean;
    exePackaging: boolean;
    exportBackup: boolean;
  };
  rules: Array<{ id: string; resource: string; access: 'allow' | 'deny'; note: string }>;
}

export interface HistoryEntry {
  id: string;
  timestamp: string;
  action: string;
  actor: string;
  category: 'security' | 'code' | 'agent' | 'automation' | 'architecture' | 'docs' | 'cli' | 'export';
  detail: string;
  prevHash: string;
  entryHash: string;
}

export interface VaultMessage {
  id: string;
  timestamp: string;
  sender: string;
  channel: 'sistema' | 'agente' | 'usuario';
  subject: string;
  body: string;
  encryptedAtRest: true;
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

export function isValidVaultFile(name: string): name is VaultFileName {
  return (VAULT_FILES as readonly string[]).includes(name);
}

function resolveVaultFile(fileName: VaultFileName): string {
  if (!isValidVaultFile(fileName)) {
    throw new Error('Nombre de archivo de bóveda inválido');
  }
  const resolved = path.resolve(PANAL_DIR, fileName);
  if (!resolved.startsWith(PANAL_DIR + path.sep)) {
    throw new Error('Acceso fuera de .panal bloqueado');
  }
  return resolved;
}

export function ensurePanalDir(): void {
  if (!fs.existsSync(PANAL_DIR)) {
    fs.mkdirSync(PANAL_DIR, { recursive: true, mode: 0o700 });
  }
}

export function migrateLegacyVaultFiles(): void {
  if (!fs.existsSync(PANAL_DIR)) return;
  const legacyPairs: Array<[string, VaultFileName]> = [
    ['permiso.dat', 'permisos.dat'],
    ['configuración.dat', 'configuracion.dat'],
  ];
  for (const [oldName, newName] of legacyPairs) {
    const oldPath = path.resolve(PANAL_DIR, oldName);
    const newPath = resolveVaultFile(newName);
    if (fs.existsSync(oldPath) && !fs.existsSync(newPath)) {
      fs.renameSync(oldPath, newPath);
    }
  }
}

export function isVaultInitialized(): boolean {
  if (!fs.existsSync(PANAL_DIR)) return false;
  migrateLegacyVaultFiles();
  const coreFiles: VaultFileName[] = [
    'identidad.dat',
    'certificado.dat',
    'permisos.dat',
    'historial.dat',
    'mensajes.dat',
    'configuracion.dat',
  ];
  return coreFiles.every((file) => fs.existsSync(resolveVaultFile(file)));
}

export function ensureAgentesFile(masterKey: Buffer, salt: Buffer): SavedAgent[] {
  migrateLegacyVaultFiles();
  const agentesPath = resolveVaultFile('agentes.dat');
  if (fs.existsSync(agentesPath)) {
    return readDecryptedFile<SavedAgent[]>('agentes.dat', masterKey);
  }
  const configEnv = readRawEnvelope('configuracion.dat');
  const config = decryptEnvelope<VaultConfig>(configEnv, masterKey);
  const migratedAgents = Array.isArray(config.agents) ? config.agents : [];
  writeEncryptedFile('agentes.dat', migratedAgents, masterKey, salt, configEnv.keyVersion);
  return migratedAgents;
}

const LOCAL_KEY_FILE = path.resolve(DATA_ROOT, '.panal-runtime.key');

function getOrCreateLocalRuntimeKey(): { keyHex: string } {
  const envKey = process.env.PANAL_MASTER_KEY?.trim();
  if (envKey && envKey.length >= 16) {
    return { keyHex: envKey };
  }
  if (fs.existsSync(LOCAL_KEY_FILE)) {
    const existing = fs.readFileSync(LOCAL_KEY_FILE, 'utf8').trim();
    if (existing.length >= 32) {
      return { keyHex: existing };
    }
  }
  fs.mkdirSync(path.dirname(LOCAL_KEY_FILE), { recursive: true });
  const generated = crypto.randomBytes(32).toString('hex');
  fs.writeFileSync(LOCAL_KEY_FILE, generated, { encoding: 'utf8', mode: 0o600 });
  return { keyHex: generated };
}

export function ensureAutoWorkspaceVault(): {
  masterKey: Buffer;
  salt: Buffer;
  identity: IdentityData;
} {
  migrateLegacyVaultFiles();
  const { keyHex } = getOrCreateLocalRuntimeKey();

  if (!isVaultInitialized()) {
    const totpSecretBase32 = generateTotpSecret();
    const { masterKey, salt } = initializeVault({
      fullName: 'Arquitecto Panalcore',
      email: 'nucleo@panalcore.local',
      organization: 'Panalcore',
      masterPassword: keyHex,
      totpSecretBase32,
    });
    const identity = readDecryptedFile<IdentityData>('identidad.dat', masterKey);
    return { masterKey, salt, identity };
  }

  const rawIdentity = readRawEnvelope('identidad.dat');
  const salt = Buffer.from(rawIdentity.salt, 'base64');
  const masterKey = deriveKey(keyHex, salt);
  const identity = decryptEnvelope<IdentityData>(rawIdentity, masterKey);
  ensureAgentesFile(masterKey, salt);
  return { masterKey, salt, identity };
}

export function updateIdentityProfile(
  masterKey: Buffer,
  salt: Buffer,
  patch: { fullName?: string; email?: string; organization?: string }
): IdentityData {
  const raw = readRawEnvelope('identidad.dat');
  const current = decryptEnvelope<IdentityData>(raw, masterKey);
  const updated: IdentityData = {
    ...current,
    fullName: patch.fullName?.trim() || current.fullName,
    email: patch.email?.trim() || current.email,
    organization: patch.organization?.trim() || current.organization,
  };
  writeEncryptedFile('identidad.dat', updated, masterKey, salt, raw.keyVersion);
  return updated;
}

export function deriveKey(password: string, salt: Buffer): Buffer {
  return crypto.scryptSync(password, salt, SCRYPT_PARAMS.keyLen, {
    N: SCRYPT_PARAMS.N,
    r: SCRYPT_PARAMS.r,
    p: SCRYPT_PARAMS.p,
  });
}

function hashRecoveryCode(code: string, saltHex?: string): { salt: string; hash: string } {
  const normalized = code.trim().toUpperCase().replace(/[^A-F0-9]/g, '');
  const salt = saltHex ? Buffer.from(saltHex, 'hex') : crypto.randomBytes(16);
  const derived = crypto.scryptSync(normalized, salt, 32);
  return { salt: salt.toString('hex'), hash: derived.toString('hex') };
}

export function verifyRecoveryCode(
  inputCode: string,
  entries: Array<{ salt: string; hash: string; used: boolean }>
): number {
  const normalized = inputCode.trim().toUpperCase().replace(/[^A-F0-9]/g, '');
  if (normalized.length < 6) return -1;
  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i];
    if (entry.used) continue;
    const candidate = crypto.scryptSync(normalized, Buffer.from(entry.salt, 'hex'), 32);
    const stored = Buffer.from(entry.hash, 'hex');
    if (candidate.length === stored.length && crypto.timingSafeEqual(candidate, stored)) {
      return i;
    }
  }
  return -1;
}

function sha256Hex(value: string | Buffer): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

export function encryptEnvelope(
  data: unknown,
  masterKey: Buffer,
  salt: Buffer,
  keyVersion: number
): EncryptedEnvelope {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', masterKey, iv);
  const plaintext = Buffer.from(JSON.stringify(data, null, 2), 'utf8');
  const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const authTag = cipher.getAuthTag();
  const ciphertextB64 = encrypted.toString('base64');

  return {
    magic: 'PANAL1',
    algorithm: 'AES-256-GCM',
    kdf: 'scrypt',
    keyVersion,
    salt: salt.toString('base64'),
    iv: iv.toString('base64'),
    authTag: authTag.toString('base64'),
    ciphertext: ciphertextB64,
    sha256: sha256Hex(encrypted),
    updatedAt: new Date().toISOString(),
  };
}

export function decryptEnvelope<T>(envelope: EncryptedEnvelope, masterKey: Buffer): T {
  if (envelope.magic !== 'PANAL1' || envelope.algorithm !== 'AES-256-GCM') {
    throw new Error('Formato de sobre cifrado inválido');
  }
  const iv = Buffer.from(envelope.iv, 'base64');
  const authTag = Buffer.from(envelope.authTag, 'base64');
  const ciphertext = Buffer.from(envelope.ciphertext, 'base64');

  const computedHash = sha256Hex(ciphertext);
  if (computedHash !== envelope.sha256) {
    throw new Error('Integridad SHA-256 comprometida');
  }

  const decipher = crypto.createDecipheriv('aes-256-gcm', masterKey, iv);
  decipher.setAuthTag(authTag);
  const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  return JSON.parse(decrypted.toString('utf8')) as T;
}

export function readRawEnvelope(fileName: VaultFileName): EncryptedEnvelope {
  const filePath = resolveVaultFile(fileName);
  const raw = fs.readFileSync(filePath, 'utf8');
  return JSON.parse(raw) as EncryptedEnvelope;
}

export function writeEncryptedFile(
  fileName: VaultFileName,
  data: unknown,
  masterKey: Buffer,
  salt: Buffer,
  keyVersion: number
): EncryptedEnvelope {
  ensurePanalDir();
  const filePath = resolveVaultFile(fileName);
  const envelope = encryptEnvelope(data, masterKey, salt, keyVersion);
  fs.writeFileSync(filePath, JSON.stringify(envelope, null, 2), { encoding: 'utf8', mode: 0o600 });
  return envelope;
}

export function readDecryptedFile<T>(fileName: VaultFileName, masterKey: Buffer): T {
  const envelope = readRawEnvelope(fileName);
  return decryptEnvelope<T>(envelope, masterKey);
}

// --- RFC 6238 TOTP (Google Authenticator / Authy compatible) ---

function base32Encode(buffer: Buffer): string {
  let bits = 0;
  let value = 0;
  let output = '';
  for (let i = 0; i < buffer.length; i++) {
    value = (value << 8) | buffer[i];
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) {
    output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  }
  return output;
}

function base32Decode(input: string): Buffer {
  const clean = input.toUpperCase().replace(/[^A-Z2-7]/g, '');
  let bits = 0;
  let value = 0;
  const output: number[] = [];
  for (let i = 0; i < clean.length; i++) {
    const idx = BASE32_ALPHABET.indexOf(clean[i]);
    if (idx === -1) continue;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      output.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(output);
}

export function generateTotpSecret(): string {
  return base32Encode(crypto.randomBytes(20));
}

export function computeTotpCode(secretBase32: string, stepOffset = 0): string {
  const key = base32Decode(secretBase32);
  const counter = Math.floor(Date.now() / 1000 / 30) + stepOffset;
  const counterBuf = Buffer.alloc(8);
  counterBuf.writeUInt32BE(Math.floor(counter / 0x100000000), 0);
  counterBuf.writeUInt32BE(counter >>> 0, 4);

  const hmac = crypto.createHmac('sha1', key).update(counterBuf).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const code =
    ((hmac[offset] & 0x7f) << 24) |
    ((hmac[offset + 1] & 0xff) << 16) |
    ((hmac[offset + 2] & 0xff) << 8) |
    (hmac[offset + 3] & 0xff);
  return String(code % 1_000_000).padStart(6, '0');
}

export function verifyTotpCode(secretBase32: string, token: string): boolean {
  const cleaned = token.replace(/\s+/g, '');
  if (!/^\d{6}$/.test(cleaned)) return false;
  for (let window = -1; window <= 1; window++) {
    const expected = computeTotpCode(secretBase32, window);
    const a = Buffer.from(cleaned);
    const b = Buffer.from(expected);
    if (a.length === b.length && crypto.timingSafeEqual(a, b)) {
      return true;
    }
  }
  return false;
}

export async function generateTotpSetup(email: string, secretBase32?: string): Promise<{
  secretBase32: string;
  otpauthUri: string;
  qrSvg: string;
}> {
  const secret = secretBase32 || generateTotpSecret();
  const issuer = 'Panalcore';
  const label = encodeURIComponent(`${issuer}:${email}`);
  const otpauthUri = `otpauth://totp/${label}?secret=${secret}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=6&period=30`;
  const qrSvg = await QRCode.toString(otpauthUri, {
    type: 'svg',
    margin: 1,
    width: 184,
    color: {
      dark: '#11161D',
      light: '#F8FAFC',
    },
  });
  return { secretBase32: secret, otpauthUri, qrSvg };
}

export function generateRecoveryCodes(count = 6): string[] {
  return Array.from({ length: count }, () =>
    crypto.randomBytes(4).toString('hex').toUpperCase().replace(/(.{4})(.{4})/, '$1-$2')
  );
}

function generateCertificate(fullName: string, email: string, organization: string): CertificateData {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  const publicKeyPem = publicKey.export({ type: 'spki', format: 'pem' }).toString();
  const issuedAt = new Date();
  const expiresAt = new Date(issuedAt.getTime() + 365 * 24 * 60 * 60 * 1000);
  const serialNumber = crypto.randomBytes(12).toString('hex').toUpperCase();
  const payload = `${serialNumber}|${fullName}|${email}|${organization}|${issuedAt.toISOString()}|${expiresAt.toISOString()}`;
  const signatureHex = crypto.sign(null, Buffer.from(payload, 'utf8'), privateKey).toString('hex');

  return {
    serialNumber,
    issuer: 'CN=Panalcore Local CA, O=Panalcore Vault',
    subject: `CN=${fullName}, E=${email}, O=${organization}`,
    algorithm: 'Ed25519 + SHA-256',
    fingerprintSha256: sha256Hex(publicKeyPem),
    issuedAt: issuedAt.toISOString(),
    expiresAt: expiresAt.toISOString(),
    publicKeyPem,
    signatureHex,
    status: 'valid',
  };
}

function buildChainedEntry(
  prevHash: string,
  entry: Omit<HistoryEntry, 'id' | 'timestamp' | 'prevHash' | 'entryHash'>
): HistoryEntry {
  const id = crypto.randomUUID();
  const timestamp = new Date().toISOString();
  const entryHash = sha256Hex(`${prevHash}|${id}|${timestamp}|${entry.action}|${entry.actor}|${entry.detail}`);
  return { id, timestamp, prevHash, entryHash, ...entry };
}

export function initializeVault(params: {
  fullName: string;
  email: string;
  organization: string;
  masterPassword: string;
  totpSecretBase32: string;
}): { recoveryCodes: string[]; masterKey: Buffer; salt: Buffer } {
  if (isVaultInitialized()) {
    throw new Error('La bóveda .panal ya está inicializada');
  }
  const salt = crypto.randomBytes(32);
  const masterKey = deriveKey(params.masterPassword, salt);
  const recoveryCodes = generateRecoveryCodes(6);
  const recoveryCodeHashes = recoveryCodes.map((code) => ({
    ...hashRecoveryCode(code),
    used: false,
  }));

  const keyVersion = 1;
  const now = new Date().toISOString();

  const identity: IdentityData = {
    id: crypto.randomUUID(),
    fullName: params.fullName.trim(),
    email: params.email.trim(),
    role: 'architect',
    organization: params.organization.trim() || 'Panalcore',
    createdAt: now,
    keyVersion,
    mfaEnabled: true,
    totpSecretBase32: params.totpSecretBase32,
    recoveryCodeHashes,
  };

  const certificate = generateCertificate(identity.fullName, identity.email, identity.organization);

  const permissions: PermissionMatrix = {
    role: 'Arquitecto Principal',
    updatedAt: now,
    scopes: {
      vaultRead: true,
      vaultWrite: true,
      keyRotation: true,
      agentExecution: true,
      automationRun: true,
      codeOptimization: true,
      docGeneration: true,
      exePackaging: true,
      exportBackup: true,
    },
    rules: [
      { id: 'r-1', resource: '.panal/*.dat', access: 'allow', note: 'Lectura/escritura autenticada con AES-256-GCM y MFA.' },
      { id: 'r-2', resource: 'agentes/runtime', access: 'allow', note: 'Ejecución de agentes especializados mediante Gemini API en servidor.' },
      { id: 'r-3', resource: 'export/windows-exe', access: 'allow', note: 'Generación del paquete de compilación Electron para Windows.' },
      { id: 'r-4', resource: 'claves/externas', access: 'deny', note: 'Prohibido exponer claves privadas o API keys al cliente navegador.' },
    ],
  };

  const genesis = buildChainedEntry('GENESIS', {
    action: 'vault.initialized',
    actor: identity.fullName,
    category: 'security',
    detail: 'Núcleo Panalcore (.panal) inicializado con 7 archivos .dat cifrados en AES-256-GCM y MFA TOTP.',
  });

  const messages: VaultMessage[] = [
    {
      id: crypto.randomUUID(),
      timestamp: now,
      sender: 'Núcleo Panalcore',
      channel: 'sistema',
      subject: 'Ecosistema Panalcore inicializado',
      body: 'Los siete archivos del núcleo (identidad.dat, certificado.dat, permisos.dat, historial.dat, agentes.dat, mensajes.dat y configuracion.dat) están cifrados con AES-256-GCM y verificados con etiquetas de autenticación.',
      encryptedAtRest: true,
    },
  ];

  const defaultAgents: SavedAgent[] = [
    {
      id: crypto.randomUUID(),
      name: 'Auditor de Arquitectura',
      specialty: 'Sistemas distribuidos y patrones',
      systemPrompt: 'Eres un arquitecto de software principal. Evalúa cohesión, acoplamiento, escalabilidad, tolerancia a fallos y propone diagramas claros en texto y mejoras concretas.',
      thinkingLevel: 'high',
      createdAt: now,
    },
    {
      id: crypto.randomUUID(),
      name: 'Optimizador de Rendimiento',
      specialty: 'Complejidad algorítmica y memoria',
      systemPrompt: 'Analiza el código para reducir complejidad temporal/espacial, eliminar cuellos de botella, mejorar concurrencia y asegurar mantenibilidad sin sobreingeniería.',
      thinkingLevel: 'medium',
      createdAt: now,
    },
    {
      id: crypto.randomUUID(),
      name: 'Revisor de Seguridad',
      specialty: 'Hardening y OWASP',
      systemPrompt: 'Audita código en busca de inyecciones, gestión insegura de secretos, fallos de control de acceso y validaciones faltantes. Entrega parches precisos y explicaciones claras.',
      thinkingLevel: 'high',
      createdAt: now,
    },
  ];

  const defaultAutomations: SavedAutomation[] = [
    {
      id: crypto.randomUUID(),
      name: 'Pipeline Calidad de Producción',
      description: 'Audita arquitectura, optimiza rendimiento y genera documentación técnica del código activo.',
      steps: [
        'Detectar riesgos de diseño, acoplamiento y manejo de errores en el código proporcionado.',
        'Reescribir una versión optimizada manteniendo la misma API pública.',
        'Generar documentación Markdown con uso, contrato de funciones y notas de mantenimiento.',
      ],
    },
    {
      id: crypto.randomUUID(),
      name: 'Revisión Pre-Release Segura',
      description: 'Valida controles de seguridad, genera casos de prueba críticos y redacta checklist de despliegue.',
      steps: [
        'Revisar validación de entradas, manejo de errores y límites de confianza.',
        'Proponer pruebas unitarias y de integración para los casos límite críticos.',
        'Generar un resumen ejecutivo de cambios y checklist de release.',
      ],
    },
  ];

  const config: VaultConfig = {
    activeModel: 'gemini-helium',
    thinkingLevel: 'medium',
    autoLockMinutes: 30,
    language: 'es',
    editorTabSize: 2,
    strictEncryptionAudit: true,
    agents: defaultAgents,
    automations: defaultAutomations,
    updatedAt: now,
  };

  writeEncryptedFile('identidad.dat', identity, masterKey, salt, keyVersion);
  writeEncryptedFile('certificado.dat', certificate, masterKey, salt, keyVersion);
  writeEncryptedFile('permisos.dat', permissions, masterKey, salt, keyVersion);
  writeEncryptedFile('historial.dat', [genesis], masterKey, salt, keyVersion);
  writeEncryptedFile('agentes.dat', defaultAgents, masterKey, salt, keyVersion);
  writeEncryptedFile('mensajes.dat', messages, masterKey, salt, keyVersion);
  writeEncryptedFile('configuracion.dat', config, masterKey, salt, keyVersion);

  return { recoveryCodes, masterKey, salt };
}

export function unlockVault(params: {
  masterPassword: string;
  mfaCode: string;
}): { masterKey: Buffer; salt: Buffer; identity: IdentityData; usedRecoveryCode: boolean } {
  if (!isVaultInitialized()) {
    throw new Error('La bóveda .panal aún no ha sido inicializada');
  }

  const rawIdentity = readRawEnvelope('identidad.dat');
  const salt = Buffer.from(rawIdentity.salt, 'base64');
  const masterKey = deriveKey(params.masterPassword, salt);

  let identity: IdentityData;
  try {
    identity = decryptEnvelope<IdentityData>(rawIdentity, masterKey);
  } catch {
    masterKey.fill(0);
    throw new Error('Contraseña maestra incorrecta o integridad de identidad.dat alterada');
  }

  let usedRecoveryCode = false;
  const totpOk = verifyTotpCode(identity.totpSecretBase32, params.mfaCode);
  if (!totpOk) {
    const recoveryIdx = verifyRecoveryCode(params.mfaCode, identity.recoveryCodeHashes);
    if (recoveryIdx === -1) {
      masterKey.fill(0);
      throw new Error('Código de autenticación multifactor (MFA) o recuperación inválido');
    }
    identity.recoveryCodeHashes[recoveryIdx].used = true;
    usedRecoveryCode = true;
    writeEncryptedFile('identidad.dat', identity, masterKey, salt, identity.keyVersion);
  }

  return { masterKey, salt, identity, usedRecoveryCode };
}

export function appendHistory(
  masterKey: Buffer,
  salt: Buffer,
  entry: Omit<HistoryEntry, 'id' | 'timestamp' | 'prevHash' | 'entryHash'>
): HistoryEntry {
  const raw = readRawEnvelope('historial.dat');
  const history = decryptEnvelope<HistoryEntry[]>(raw, masterKey);
  const prevHash = history.length > 0 ? history[0].entryHash : 'GENESIS';
  const next = buildChainedEntry(prevHash, entry);
  const updated = [next, ...history].slice(0, 250);
  writeEncryptedFile('historial.dat', updated, masterKey, salt, raw.keyVersion);
  return next;
}

export function appendMessage(
  masterKey: Buffer,
  salt: Buffer,
  msg: Omit<VaultMessage, 'id' | 'timestamp' | 'encryptedAtRest'>
): VaultMessage {
  const raw = readRawEnvelope('mensajes.dat');
  const messages = decryptEnvelope<VaultMessage[]>(raw, masterKey);
  const next: VaultMessage = {
    id: crypto.randomUUID(),
    timestamp: new Date().toISOString(),
    encryptedAtRest: true,
    ...msg,
  };
  const updated = [next, ...messages].slice(0, 200);
  writeEncryptedFile('mensajes.dat', updated, masterKey, salt, raw.keyVersion);
  return next;
}

export function getVaultFileSummaries(masterKey: Buffer): Array<{
  name: VaultFileName;
  sizeBytes: number;
  algorithm: string;
  keyVersion: number;
  sha256: string;
  updatedAt: string;
  integrityVerified: boolean;
}> {
  return VAULT_FILES.map((name) => {
    const filePath = resolveVaultFile(name);
    const stat = fs.statSync(filePath);
    const env = readRawEnvelope(name);
    let integrityVerified = false;
    try {
      decryptEnvelope(env, masterKey);
      integrityVerified = true;
    } catch {
      integrityVerified = false;
    }
    return {
      name,
      sizeBytes: stat.size,
      algorithm: env.algorithm,
      keyVersion: env.keyVersion,
      sha256: env.sha256,
      updatedAt: env.updatedAt,
      integrityVerified,
    };
  });
}

export function rotateVaultKeys(
  currentMasterKey: Buffer,
  currentPassword: string,
  newPassword: string,
  actor: string
): { newMasterKey: Buffer; newSalt: Buffer; newKeyVersion: number } {
  const identityRaw = readRawEnvelope('identidad.dat');
  const oldSalt = Buffer.from(identityRaw.salt, 'base64');
  const verifyOldKey = deriveKey(currentPassword, oldSalt);
  if (!crypto.timingSafeEqual(verifyOldKey, currentMasterKey)) {
    verifyOldKey.fill(0);
    throw new Error('La contraseña actual no coincide');
  }
  verifyOldKey.fill(0);

  const decryptedMap = new Map<VaultFileName, unknown>();
  for (const fileName of VAULT_FILES) {
    decryptedMap.set(fileName, readDecryptedFile(fileName, currentMasterKey));
  }

  const newKeyVersion = identityRaw.keyVersion + 1;
  const newSalt = crypto.randomBytes(32);
  const newMasterKey = deriveKey(newPassword, newSalt);

  const identity = decryptedMap.get('identidad.dat') as IdentityData;
  identity.keyVersion = newKeyVersion;

  for (const fileName of VAULT_FILES) {
    writeEncryptedFile(fileName, decryptedMap.get(fileName), newMasterKey, newSalt, newKeyVersion);
  }

  appendHistory(newMasterKey, newSalt, {
    action: 'vault.key_rotated',
    actor,
    category: 'security',
    detail: `Rotación completa de claves AES-256-GCM en los 7 archivos .dat (versión de clave ${newKeyVersion}).`,
  });

  return { newMasterKey, newSalt, newKeyVersion };
}

export function getPanalDirectoryPath(): string {
  return PANAL_DIR;
}
