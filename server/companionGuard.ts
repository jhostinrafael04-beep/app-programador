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

export interface CompanionNetworkPayload {
  magic: 'PANAL_NET1';
  version: number;
  clusterId: string;
  machineGuidHash: string;
  updatedAt: string;
  companions: CompanionRecord[];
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

const DEFAULT_COMPANIONS: Array<{ id: string; name: string; required: boolean }> = [
  { id: 'panalcore', name: 'Panalcore', required: true },
  { id: 'app-programacion', name: 'app-programacion', required: true },
  { id: 'guardian', name: 'Guardian', required: true },
];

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
  return crypto
    .createHmac('sha256', key)
    .update(iv)
    .update(authTag)
    .update(ciphertext)
    .digest('hex');
}

export function computeFileSha256(filePath: string): string {
  const hash = crypto.createHash('sha256');
  const buf = fs.readFileSync(filePath);
  hash.update(buf);
  return hash.digest('hex');
}

function sealPayload(payload: CompanionNetworkPayload): void {
  if (!fs.existsSync(PANAL_DIR)) {
    fs.mkdirSync(PANAL_DIR, { recursive: true, mode: 0o700 });
  }
  const salt = crypto.randomBytes(16);
  const iv = crypto.randomBytes(12);
  const key = deriveSwarmKey(salt);

  try {
    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
    const plaintext = Buffer.from(JSON.stringify(payload), 'utf8');
    const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
    const authTag = cipher.getAuthTag();
    const hmac = computeEnvelopeHmac(key, iv, authTag, ciphertext);

    const envelope: EncryptedNetworkEnvelope = {
      magic: 'PANAL_NET1',
      algorithm: 'AES-256-GCM',
      kdf: 'scrypt',
      salt: salt.toString('base64'),
      iv: iv.toString('base64'),
      authTag: authTag.toString('base64'),
      ciphertext: ciphertext.toString('base64'),
      hmac,
      updatedAt: payload.updatedAt,
    };

    const tmpPath = `${NETWORK_KEY_FILE}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(envelope, null, 2), { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(tmpPath, NETWORK_KEY_FILE);
  } finally {
    key.fill(0);
  }
}

export function decryptCompanionNetwork(): {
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

    const currentMachineHash = getMachineFingerprint();
    if (payload.machineGuidHash !== currentMachineHash) {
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

export function getCompanionNetworkStatus(): CompanionNetworkStatus {
  const machineFingerprint = getMachineFingerprint();
  const sealed = fs.existsSync(NETWORK_KEY_FILE);

  if (!sealed) {
    return {
      sealed: false,
      validForMachine: true,
      allCompanionsOk: false,
      machineFingerprint,
      keyFilePath: NETWORK_KEY_FILE,
      updatedAt: null,
      error: null,
      companions: DEFAULT_COMPANIONS.map((c) => ({
        ...c,
        exePath: '',
        sha256: '',
        addedAt: '',
        exists: false,
        liveSha256: null,
        integrityOk: false,
        state: 'pendiente',
      })),
    };
  }

  const { payload, error } = decryptCompanionNetwork();
  if (!payload) {
    return {
      sealed: true,
      validForMachine: false,
      allCompanionsOk: false,
      machineFingerprint,
      keyFilePath: NETWORK_KEY_FILE,
      updatedAt: null,
      error: error || 'Error verificando llave de compañeros.',
      companions: [],
    };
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

    return {
      ...comp,
      exists,
      liveSha256,
      integrityOk,
      state,
    };
  });

  const allCompanionsOk =
    companions.length > 0 &&
    companions.every((c) => !c.required || c.state === 'verificado');

  return {
    sealed: true,
    validForMachine: true,
    allCompanionsOk,
    machineFingerprint,
    keyFilePath: NETWORK_KEY_FILE,
    updatedAt: payload.updatedAt,
    error: null,
    companions,
  };
}

export function refreshCompanionHash(companionId: string, exePath: string): CompanionNetworkStatus | null {
  if (!fs.existsSync(NETWORK_KEY_FILE)) return null;
  const { payload } = decryptCompanionNetwork();
  if (!payload) return null;

  const resolved = path.resolve(exePath);
  if (!fs.existsSync(resolved)) return null;

  const target = payload.companions.find((c) => c.id === companionId);
  if (!target) return null;

  target.exePath = resolved;
  target.sha256 = computeFileSha256(resolved);
  payload.updatedAt = new Date().toISOString();
  sealPayload(payload);
  return getCompanionNetworkStatus();
}

export function verifyStrictStartup(
  currentAgentId: string,
  currentExePath?: string
): { ok: boolean; reason?: string; status: CompanionNetworkStatus } {
  const status = getCompanionNetworkStatus();
  if (!status.sealed) {
    return {
      ok: false,
      reason: 'Acceso bloqueado: falta la llave cifrada .panal/llave_red.dat. Séllala primero desde Panalcore → Certificado.',
      status,
    };
  }
  if (!status.validForMachine) {
    return {
      ok: false,
      reason: status.error || 'Acceso bloqueado: este computador no coincide con la llave cifrada.',
      status,
    };
  }

  const missing = status.companions.filter((c) => c.required && c.state === 'faltante');
  if (missing.length > 0) {
    return {
      ok: false,
      reason: `Acceso bloqueado: faltan los compañeros obligatorios: ${missing.map((m) => m.name).join(', ')}.`,
      status,
    };
  }

  const tampered = status.companions.filter((c) => c.state === 'modificado');
  if (tampered.length > 0) {
    return {
      ok: false,
      reason: `Alerta de integridad: se detectó modificación no autorizada en: ${tampered.map((t) => t.name).join(', ')}.`,
      status,
    };
  }

  const selfEntry = status.companions.find((c) => c.id === currentAgentId);
  if (!selfEntry) {
    return {
      ok: false,
      reason: `Agente no autorizado: "${currentAgentId}" no está firmado en .panal/llave_red.dat.`,
      status,
    };
  }

  if (currentExePath && fs.existsSync(currentExePath)) {
    const runningHash = computeFileSha256(currentExePath);
    if (runningHash !== selfEntry.sha256) {
      return {
        ok: false,
        reason: `Ejecutable alterado o clonado: la firma de "${selfEntry.name}" no coincide con .panal/llave_red.dat.`,
        status,
      };
    }
  }

  return { ok: true, status };
}
