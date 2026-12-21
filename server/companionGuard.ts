import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';

const DATA_ROOT = process.env.PANAL_DATA_DIR
  ? path.resolve(process.env.PANAL_DATA_DIR)
  : process.cwd();
const PANAL_DIR = path.resolve(DATA_ROOT, '.panal');
const NETWORK_KEY_FILE = path.resolve(PANAL_DIR, 'llave_red.dat');

const REG_ANCHOR_PATH = 'HKCU\\Software\\Panalcore\\SwarmAnchor';
const REG_ANCHOR_VALUE = 'AnchorData';

const SWARM_ROOT_SECRET =
  process.env.PANAL_CLUSTER_SECRET?.trim() ||
  'panalcore-swarm-2026-aes256-root-trust-v1';

const SCRYPT_PARAMS = { N: 16384, r: 8, p: 1, keyLen: 32 };

export interface CompanionRecord {
  id: string;
  name: string;
  exePath: string;
  sha256: string;
  required: boolean;
  addedAt: string;
}

export interface CompanionStatusItem extends CompanionRecord {
  exists: boolean;
  liveSha256: string | null;
  integrityOk: boolean;
  state: 'verificado' | 'modificado' | 'faltante' | 'pendiente';
}

interface CompanionNetworkPayload {
  magic: 'PANAL_NET1';
  version: number;
  clusterId: string;
  packageId?: string;
  singlePackageLock?: boolean;
  machineGuidHash: string;
  updatedAt: string;
  companions: CompanionRecord[];
}

interface SwarmAnchorRecord {
  magic: 'PANAL_ANCHOR1';
  packageId: string;
  machineGuidHash: string;
  singlePackageLock: true;
  updatedAt: string;
}

interface EncryptedNetworkEnvelope {
  magic: 'PANAL_NET1';
  algorithm: 'AES-256-GCM';
  kdf: 'scrypt';
  salt: string;
  iv: string;
  authTag: string;
  ciphertext: string;
  hmac: string;
  updatedAt: string;
}

export interface CompanionNetworkStatus {
  sealed: boolean;
  validForMachine: boolean;
  allCompanionsOk: boolean;
  machineFingerprint: string;
  keyFilePath: string;
  updatedAt: string | null;
  error: string | null;
  companions: CompanionStatusItem[];
}

function getAnchorFilePath(): string {
  if (process.platform === 'win32') {
    const localAppData = process.env.LOCALAPPDATA?.trim() || path.join(os.homedir(), 'AppData', 'Local');
    return path.resolve(localAppData, 'Panalcore', '.ancla_red.json');
  }
  return path.resolve(DATA_ROOT, '.panal-ancla', '.ancla_red.json');
}

function parseValidAnchor(rawJson: string): SwarmAnchorRecord | null {
  try {
    const parsed = JSON.parse(rawJson) as Partial<SwarmAnchorRecord>;
    if (
      parsed?.magic === 'PANAL_ANCHOR1' &&
      parsed.singlePackageLock === true &&
      typeof parsed.packageId === 'string' &&
      typeof parsed.machineGuidHash === 'string'
    ) {
      return parsed as SwarmAnchorRecord;
    }
    return null;
  } catch {
    return null;
  }
}

function readSwarmAnchor(): SwarmAnchorRecord | null {
  const anchorFile = getAnchorFilePath();
  if (fs.existsSync(anchorFile)) {
    try {
      const parsed = parseValidAnchor(fs.readFileSync(anchorFile, 'utf8'));
      if (parsed) return parsed;
    } catch {
      // fallback to registry
    }
  }

  if (process.platform === 'win32') {
    try {
      const out = execFileSync(
        'reg',
        ['query', REG_ANCHOR_PATH, '/v', REG_ANCHOR_VALUE],
        { encoding: 'utf8', windowsHide: true, timeout: 5000 }
      );
      const match = out.match(new RegExp(`${REG_ANCHOR_VALUE}\\s+REG_SZ\\s+([^\\r\\n]+)`, 'i'));
      if (match && match[1]?.trim()) {
        const decoded = Buffer.from(match[1].trim(), 'base64').toString('utf8');
        const parsed = parseValidAnchor(decoded);
        if (parsed) return parsed;
      }
    } catch {
      // registry key not present
    }
  }
  return null;
}

export function getHardwareMachineGuid(): string {
  if (process.platform === 'win32') {
    try {
      const out = execFileSync(
        'reg',
        ['query', 'HKLM\\SOFTWARE\\Microsoft\\Cryptography', '/v', 'MachineGuid'],
        { encoding: 'utf8', windowsHide: true, timeout: 5000 }
      );
      const match = out.match(/MachineGuid\s+REG_SZ\s+([^\r\n]+)/i);
      if (match && match[1]?.trim()) {
        return match[1].trim().toLowerCase();
      }
    } catch {
      // fallback below
    }
  } else {
    try {
      if (fs.existsSync('/etc/machine-id')) {
        const id = fs.readFileSync('/etc/machine-id', 'utf8').trim();
        if (id) return id.toLowerCase();
      }
    } catch {
      // fallback below
    }
  }
  return `${os.hostname()}-${os.platform()}-${os.arch()}`.toLowerCase();
}

export function getMachineFingerprint(): string {
  return crypto.createHash('sha256').update(getHardwareMachineGuid(), 'utf8').digest('hex');
}

function deriveSwarmKey(salt: Buffer): Buffer {
  const material = `${SWARM_ROOT_SECRET}:${getHardwareMachineGuid()}`;
  return crypto.scryptSync(material, salt, SCRYPT_PARAMS.keyLen, {
    N: SCRYPT_PARAMS.N,
    r: SCRYPT_PARAMS.r,
    p: SCRYPT_PARAMS.p,
  });
}

function computeEnvelopeHmac(key: Buffer, iv: Buffer, authTag: Buffer, ciphertext: Buffer): string {
  return crypto.createHmac('sha256', key).update(iv).update(authTag).update(ciphertext).digest('hex');
}

export function computeFileSha256(filePath: string): string {
  const hash = crypto.createHash('sha256');
  const buf = fs.readFileSync(filePath);
  hash.update(buf);
  return hash.digest('hex');
}

function decryptCompanionNetwork(): {
  payload: CompanionNetworkPayload | null;
  error: string | null;
} {
  if (!fs.existsSync(NETWORK_KEY_FILE)) {
    return { payload: null, error: 'Aún no se ha sellado .panal/llave_red.dat en este equipo.' };
  }

  let envelope: EncryptedNetworkEnvelope;
  try {
    envelope = JSON.parse(fs.readFileSync(NETWORK_KEY_FILE, 'utf8')) as EncryptedNetworkEnvelope;
  } catch {
    return { payload: null, error: 'El archivo .panal/llave_red.dat está dañado o ilegible.' };
  }

  if (envelope.magic !== 'PANAL_NET1' || !envelope.salt || !envelope.iv || !envelope.authTag || !envelope.ciphertext) {
    return { payload: null, error: 'Formato inválido en .panal/llave_red.dat.' };
  }

  const salt = Buffer.from(envelope.salt, 'base64');
  const iv = Buffer.from(envelope.iv, 'base64');
  const authTag = Buffer.from(envelope.authTag, 'base64');
  const ciphertext = Buffer.from(envelope.ciphertext, 'base64');
  const key = deriveSwarmKey(salt);

  try {
    if (envelope.hmac) {
      const expectedHmac = computeEnvelopeHmac(key, iv, authTag, ciphertext);
      const a = Buffer.from(expectedHmac, 'hex');
      const b = Buffer.from(envelope.hmac, 'hex');
      if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
        return {
          payload: null,
          error: 'Llave rechazada: este computador no coincide o .panal/llave_red.dat fue alterado.',
        };
      }
    }

    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(authTag);
    const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
    const payload = JSON.parse(decrypted) as CompanionNetworkPayload;

    if (payload.machineGuidHash !== getMachineFingerprint()) {
      return {
        payload: null,
        error: 'Equipo no autorizado: esta llave pertenece a otro computador.',
      };
    }

    return { payload, error: null };
  } catch {
    return {
      payload: null,
      error: 'No se pudo descifrar .panal/llave_red.dat: este computador no está autorizado.',
    };
  } finally {
    key.fill(0);
  }
}

export function verifyStrictStartup(
  currentAgentId: string,
  currentExePath?: string
): { ok: boolean; reason?: string; status: CompanionNetworkStatus } {
  const machineFingerprint = getMachineFingerprint();
  const anchor = readSwarmAnchor();

  const fail = (reason: string, sealed = fs.existsSync(NETWORK_KEY_FILE), validForMachine = false) => ({
    ok: false,
    reason,
    status: {
      sealed,
      validForMachine,
      allCompanionsOk: false,
      machineFingerprint,
      keyFilePath: NETWORK_KEY_FILE,
      updatedAt: null,
      error: reason,
      companions: [],
    } satisfies CompanionNetworkStatus,
  });

  if (anchor && anchor.machineGuidHash !== machineFingerprint) {
    return fail('Acceso bloqueado: el ancla de paquete único no coincide con este computador.');
  }

  if (!fs.existsSync(NETWORK_KEY_FILE)) {
    return fail(
      anchor
        ? 'Acceso bloqueado: se eliminó .panal/llave_red.dat de un paquete único sellado.'
        : 'Acceso bloqueado: no existe la llave cifrada .panal/llave_red.dat. Sella la red desde Panalcore → Certificado.',
      false,
      !anchor
    );
  }

  const { payload, error } = decryptCompanionNetwork();
  if (!payload) {
    return fail(error || 'Acceso bloqueado: este computador no coincide con la llave cifrada.', true, false);
  }

  if (anchor && payload.packageId !== anchor.packageId) {
    return fail('Acceso bloqueado: .panal/llave_red.dat no coincide con el paquete único sellado en este equipo.', true, false);
  }

  const companions: CompanionStatusItem[] = payload.companions.map((comp) => {
    const exists = Boolean(comp.exePath) && fs.existsSync(comp.exePath);
    let liveSha256: string | null = null;
    if (exists) {
      try {
        liveSha256 = computeFileSha256(comp.exePath);
      } catch {
        liveSha256 = null;
      }
    }
    const integrityOk = Boolean(exists && liveSha256 && comp.sha256 && liveSha256 === comp.sha256);
    const state: CompanionStatusItem['state'] = !exists
      ? 'faltante'
      : integrityOk
        ? 'verificado'
        : 'modificado';
    return { ...comp, exists, liveSha256, integrityOk, state };
  });

  const missing = companions.filter((c) => c.required && c.state === 'faltante');
  if (missing.length > 0) {
    return {
      ok: false,
      reason: `Acceso bloqueado: faltan los compañeros obligatorios: ${missing.map((m) => m.name).join(', ')}.`,
      status: {
        sealed: true,
        validForMachine: true,
        allCompanionsOk: false,
        machineFingerprint,
        keyFilePath: NETWORK_KEY_FILE,
        updatedAt: payload.updatedAt,
        error: null,
        companions,
      },
    };
  }

  const tampered = companions.filter((c) => c.required && c.state === 'modificado');
  if (tampered.length > 0) {
    return {
      ok: false,
      reason: `Alerta de integridad: se detectó modificación no autorizada en: ${tampered.map((t) => t.name).join(', ')}.`,
      status: {
        sealed: true,
        validForMachine: true,
        allCompanionsOk: false,
        machineFingerprint,
        keyFilePath: NETWORK_KEY_FILE,
        updatedAt: payload.updatedAt,
        error: null,
        companions,
      },
    };
  }

  const selfEntry = companions.find((c) => c.id === currentAgentId);
  if (!selfEntry) {
    return fail(`Agente no autorizado: "${currentAgentId}" no está firmado en .panal/llave_red.dat.`, true, true);
  }

  if (currentExePath && fs.existsSync(currentExePath)) {
    const runningHash = computeFileSha256(currentExePath);
    if (runningHash !== selfEntry.sha256) {
      return fail(
        `Ejecutable alterado o clonado: la firma de "${selfEntry.name}" no coincide con .panal/llave_red.dat.`,
        true,
        true
      );
    }
  }

  return {
    ok: true,
    status: {
      sealed: true,
      validForMachine: true,
      allCompanionsOk: true,
      machineFingerprint,
      keyFilePath: NETWORK_KEY_FILE,
      updatedAt: payload.updatedAt,
      error: null,
      companions,
    },
  };
}
