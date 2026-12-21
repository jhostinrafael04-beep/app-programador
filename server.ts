import 'dotenv/config';
import dotenv from 'dotenv';
import express from 'express';
import path from 'node:path';
import fs from 'node:fs';
import { execFile } from 'node:child_process';
import {
  VAULT_FILES,
  appendHistory,
  appendMessage,
  ensureAgentesFile,
  ensureAutoWorkspaceVault,
  generateTotpSetup,
  getVaultFileSummaries,
  initializeVault,
  isValidVaultFile,
  isVaultInitialized,
  readDecryptedFile,
  readRawEnvelope,
  rotateVaultKeys,
  unlockVault,
  updateIdentityProfile,
  verifyTotpCode,
  writeEncryptedFile,
  type IdentityData,
  type PermissionMatrix,
  type VaultConfig,
  type VaultFileName,
  type SavedAgent,
  type SavedAutomation,
} from './server/cryptoVault.ts';
import {
  checkUnlockRateLimit,
  createSession,
  destroySession,
  recordUnlockAttempt,
  requireVaultSession,
  updateSessionKeys,
  type AuthedRequest,
} from './server/auth.ts';
import {
  generateAppBlueprint,
  generateDocumentation,
  optimizeCode,
  runAgentTask,
  runAutomationStep,
  runCliAssistant,
  suggestArchitecture,
} from './server/gemini.ts';
import {
  buildWorkspaceExe,
  materializeWorkspace,
  readWorkspaceFile,
  runWorkspaceCheck,
  scanWorkspace,
  writeWorkspaceFile,
} from './server/workspace.ts';
import { verifyStrictStartup } from './server/companionGuard.ts';

if (!process.env.GEMINI_API_KEY && process.env.PANAL_DATA_DIR) {
  const dataEnvPath = path.join(process.env.PANAL_DATA_DIR, '.env');
  if (fs.existsSync(dataEnvPath)) {
    dotenv.config({ path: dataEnvPath });
  }
}

const PORT = Number(process.env.PORT || 3001);
const isProduction = process.env.NODE_ENV === 'production';

function pickProjectDir(body: Record<string, unknown> | undefined): string {
  if (!body || typeof body !== 'object') return '';
  const candidates = [
    body.projectDir,
    body.rootDir,
    body.dirPath,
    body.folderPath,
    body.targetDir,
    body.dir,
    body.path,
  ];
  for (const val of candidates) {
    if (typeof val === 'string') {
      const trimmed = val.trim();
      if (trimmed && trimmed !== 'undefined' && trimmed !== 'null') {
        return trimmed;
      }
    }
  }
  return '';
}

function pickRelativeFilePath(body: Record<string, unknown> | undefined): string {
  if (!body || typeof body !== 'object') return '';
  const candidates = [body.filePath, body.relativePath, body.file, body.path];
  for (const val of candidates) {
    if (typeof val === 'string') {
      const trimmed = val.trim();
      if (trimmed && trimmed !== 'undefined' && trimmed !== 'null') {
        return trimmed;
      }
    }
  }
  return '';
}

function pickFolderDialogWindows(): Promise<{ cancelled: boolean; projectDir?: string }> {
  return new Promise((resolve, reject) => {
    if (process.platform !== 'win32') {
      reject(new Error('El selector nativo solo está disponible en Windows; escribe la ruta manualmente.'));
      return;
    }
    const psScript = [
      'Add-Type -AssemblyName System.Windows.Forms;',
      '$dlg = New-Object System.Windows.Forms.FolderBrowserDialog;',
      '$dlg.Description = "Selecciona la carpeta del proyecto";',
      '$dlg.ShowNewFolderButton = $true;',
      'if ($dlg.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) {',
      '  [Console]::OutputEncoding = [System.Text.Encoding]::UTF8;',
      '  Write-Output $dlg.SelectedPath',
      '}',
    ].join(' ');
    execFile(
      'powershell.exe',
      ['-NoProfile', '-STA', '-Command', psScript],
      { windowsHide: true, timeout: 120_000 },
      (err, stdout) => {
        if (err) {
          reject(err);
          return;
        }
        const selected = stdout.trim();
        if (!selected) {
          resolve({ cancelled: true });
          return;
        }
        resolve({ cancelled: false, projectDir: selected });
      }
    );
  });
}

function pickIconDialogWindows(): Promise<{ cancelled: boolean; iconPath?: string }> {
  return new Promise((resolve, reject) => {
    if (process.platform !== 'win32') {
      reject(new Error('El selector nativo solo está disponible en Windows; escribe la ruta del icono manualmente.'));
      return;
    }
    const psScript = [
      'Add-Type -AssemblyName System.Windows.Forms;',
      '$dlg = New-Object System.Windows.Forms.OpenFileDialog;',
      '$dlg.Filter = "Iconos e imágenes (*.ico;*.png;*.jpg;*.jpeg)|*.ico;*.png;*.jpg;*.jpeg|Todos (*.*)|*.*";',
      '$dlg.Title = "Selecciona el icono personalizado para la aplicación";',
      'if ($dlg.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) {',
      '  [Console]::OutputEncoding = [System.Text.Encoding]::UTF8;',
      '  Write-Output $dlg.FileName',
      '}',
    ].join(' ');
    execFile(
      'powershell.exe',
      ['-NoProfile', '-STA', '-Command', psScript],
      { windowsHide: true, timeout: 120_000 },
      (err, stdout) => {
        if (err) {
          reject(err);
          return;
        }
        const selected = stdout.trim();
        if (!selected) {
          resolve({ cancelled: true });
          return;
        }
        resolve({ cancelled: false, iconPath: selected });
      }
    );
  });
}

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '4mb' }));
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });

  app.get('/api/health', (_req, res) => {
    if (process.env.PANAL_STRICT_COMPANIONS === '1') {
      const check = verifyStrictStartup('app-programacion', process.env.PANAL_EXEC_PATH || undefined);
      if (!check.ok) {
        res.status(403).json({
          ok: false,
          service: 'app-programador',
          blocked: true,
          error: check.reason || 'Acceso bloqueado: faltan compañeros autorizados o el equipo no coincide.',
        });
        return;
      }
    }
    res.json({ ok: true, service: 'app-programador' });
  });

  app.get('/api/vault/status', (_req, res) => {
    res.json({
      initialized: isVaultInitialized(),
      expectedFiles: VAULT_FILES,
      algorithm: 'AES-256-GCM',
      mfa: 'TOTP (RFC 6238)',
    });
  });

  app.post('/api/vault/session', (_req, res) => {
    try {
      const { masterKey, salt, identity } = ensureAutoWorkspaceVault();
      const session = createSession({
        masterKey,
        salt,
        userName: identity.fullName,
        email: identity.email,
        role: identity.role,
      });
      masterKey.fill(0);
      salt.fill(0);
      res.json({
        token: session.token,
        user: {
          fullName: identity.fullName,
          email: identity.email,
          role: identity.role,
          organization: identity.organization,
          keyVersion: identity.keyVersion,
          mfaEnabled: identity.mfaEnabled,
        },
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Error abriendo el núcleo Panalcore.' });
    }
  });

  app.put('/api/vault/identity', requireVaultSession, (req: AuthedRequest, res) => {
    try {
      const session = req.vaultSession!;
      const fullName = typeof req.body?.fullName === 'string' ? req.body.fullName.trim().slice(0, 100) : undefined;
      const email = typeof req.body?.email === 'string' ? req.body.email.trim().slice(0, 120) : undefined;
      const organization = typeof req.body?.organization === 'string' ? req.body.organization.trim().slice(0, 100) : undefined;
      const updated = updateIdentityProfile(session.masterKey, session.salt, { fullName, email, organization });
      session.userName = updated.fullName;
      session.email = updated.email;
      appendHistory(session.masterKey, session.salt, {
        action: 'identity.updated',
        actor: updated.fullName,
        category: 'security',
        detail: 'Perfil de identidad actualizado y recifrado en .panal/identidad.dat.',
      });
      res.json({
        fullName: updated.fullName,
        email: updated.email,
        organization: updated.organization,
        role: updated.role,
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Error actualizando identidad.dat.' });
    }
  });

  app.post('/api/vault/setup/totp', async (req, res) => {
    try {
      if (isVaultInitialized()) {
        res.status(409).json({ error: 'La bóveda .panal ya está inicializada.' });
        return;
      }
      const email =
        typeof req.body?.email === 'string' && req.body.email.trim()
          ? req.body.email.trim().slice(0, 120)
          : 'arquitecto@panal.local';
      const setup = await generateTotpSetup(email);
      res.json(setup);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Error generando MFA TOTP.' });
    }
  });

  app.post('/api/vault/setup', (req, res) => {
    try {
      if (isVaultInitialized()) {
        res.status(409).json({ error: 'La bóveda .panal ya está inicializada.' });
        return;
      }
      const fullName = typeof req.body?.fullName === 'string' ? req.body.fullName.trim() : '';
      const email = typeof req.body?.email === 'string' ? req.body.email.trim() : '';
      const organization = typeof req.body?.organization === 'string' ? req.body.organization.trim() : 'Panalcore';
      const masterPassword = typeof req.body?.masterPassword === 'string' ? req.body.masterPassword : '';
      const totpSecretBase32 = typeof req.body?.totpSecretBase32 === 'string' ? req.body.totpSecretBase32.trim() : '';
      const totpCode = typeof req.body?.totpCode === 'string' ? req.body.totpCode.trim() : '';
      if (fullName.length < 2) {
        res.status(400).json({ error: 'Ingresa tu nombre completo (mínimo 2 caracteres).' });
        return;
      }
      if (!email.includes('@')) {
        res.status(400).json({ error: 'Ingresa un correo electrónico válido.' });
        return;
      }
      if (masterPassword.length < 10) {
        res.status(400).json({ error: 'La contraseña maestra debe tener al menos 10 caracteres.' });
        return;
      }
      if (!totpSecretBase32 || !verifyTotpCode(totpSecretBase32, totpCode)) {
        res.status(400).json({ error: 'El código de 6 dígitos de autenticación multifactor (MFA) no es válido.' });
        return;
      }
      const { recoveryCodes, masterKey, salt } = initializeVault({
        fullName,
        email,
        organization,
        masterPassword,
        totpSecretBase32,
      });
      const session = createSession({
        masterKey,
        salt,
        userName: fullName,
        email,
        role: 'architect',
      });
      masterKey.fill(0);
      salt.fill(0);
      res.status(201).json({
        token: session.token,
        user: { fullName, email, role: 'architect', organization },
        recoveryCodes,
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Error inicializando la bóveda .panal.' });
    }
  });

  app.post('/api/vault/unlock', (req, res) => {
    const clientKey = req.ip || 'local';
    const limit = checkUnlockRateLimit(clientKey);
    if (!limit.allowed) {
      res.status(429).json({
        error: `Demasiados intentos fallidos. Espera ${limit.retryAfterSec} segundos antes de reintentar.`,
      });
      return;
    }
    try {
      const masterPassword = typeof req.body?.masterPassword === 'string' ? req.body.masterPassword : '';
      const mfaCode = typeof req.body?.mfaCode === 'string' ? req.body.mfaCode.trim() : '';
      if (!masterPassword || !mfaCode) {
        res.status(400).json({ error: 'Se requiere contraseña maestra y código MFA de 6 dígitos.' });
        return;
      }
      const { masterKey, salt, identity, usedRecoveryCode } = unlockVault({ masterPassword, mfaCode });
      recordUnlockAttempt(clientKey, true);
      ensureAgentesFile(masterKey, salt);
      appendHistory(masterKey, salt, {
        action: usedRecoveryCode ? 'vault.unlocked_recovery' : 'vault.unlocked_mfa',
        actor: identity.fullName,
        category: 'security',
        detail: usedRecoveryCode
          ? 'Acceso autorizado usando un código de recuperación MFA de un solo uso.'
          : 'Acceso autorizado con contraseña maestra y verificación TOTP MFA.',
      });
      const session = createSession({
        masterKey,
        salt,
        userName: identity.fullName,
        email: identity.email,
        role: identity.role,
      });
      masterKey.fill(0);
      salt.fill(0);
      res.json({
        token: session.token,
        usedRecoveryCode,
        user: {
          fullName: identity.fullName,
          email: identity.email,
          role: identity.role,
          organization: identity.organization,
        },
      });
    } catch (err) {
      recordUnlockAttempt(clientKey, false);
      res.status(401).json({
        error: err instanceof Error ? err.message : 'Credenciales o código MFA inválidos.',
      });
    }
  });

  app.post('/api/vault/lock', (req, res) => {
    const header = req.headers.authorization;
    if (header && header.startsWith('Bearer ')) {
      destroySession(header.slice('Bearer '.length).trim());
    }
    res.json({ locked: true });
  });

  app.get('/api/vault/summary', requireVaultSession, (req: AuthedRequest, res) => {
    try {
      const session = req.vaultSession!;
      const agents = ensureAgentesFile(session.masterKey, session.salt);
      const files = getVaultFileSummaries(session.masterKey);
      const identity = readDecryptedFile<IdentityData>('identidad.dat', session.masterKey);
      const permissions = readDecryptedFile<PermissionMatrix>('permisos.dat', session.masterKey);
      const config = readDecryptedFile<VaultConfig>('configuracion.dat', session.masterKey);
      config.agents = agents;
      const remainingRecoveryCodes = identity.recoveryCodeHashes.filter((c) => !c.used).length;
      res.json({
        user: {
          fullName: identity.fullName,
          email: identity.email,
          role: identity.role,
          organization: identity.organization,
          keyVersion: identity.keyVersion,
          mfaEnabled: identity.mfaEnabled,
          remainingRecoveryCodes,
        },
        permissions: permissions.scopes,
        files,
        config,
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Error leyendo la bóveda .panal.' });
    }
  });

  app.get('/api/vault/file/:name', requireVaultSession, (req: AuthedRequest, res) => {
    try {
      const rawName = decodeURIComponent(String(req.params.name || ''));
      if (!isValidVaultFile(rawName)) {
        res.status(400).json({ error: 'Archivo no válido dentro de .panal.' });
        return;
      }
      const fileName: VaultFileName = rawName;
      const session = req.vaultSession!;
      if (fileName === 'agentes.dat') {
        ensureAgentesFile(session.masterKey, session.salt);
      }
      const envelope = readRawEnvelope(fileName);
      const data = readDecryptedFile<unknown>(fileName, session.masterKey);
      let safeData = data;
      if (fileName === 'identidad.dat' && data && typeof data === 'object') {
        const id = data as IdentityData;
        safeData = {
          id: id.id,
          fullName: id.fullName,
          email: id.email,
          role: id.role,
          organization: id.organization,
          createdAt: id.createdAt,
          keyVersion: id.keyVersion,
          mfaEnabled: id.mfaEnabled,
          totpSecretMasked: '••••••••••••' + id.totpSecretBase32.slice(-4),
          recoveryCodesRemaining: id.recoveryCodeHashes.filter((c) => !c.used).length,
          recoveryCodesTotal: id.recoveryCodeHashes.length,
        };
      }
      res.json({
        name: fileName,
        envelope,
        decrypted: safeData,
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Error descifrando archivo.' });
    }
  });

  app.put('/api/vault/permissions', requireVaultSession, (req: AuthedRequest, res) => {
    try {
      const session = req.vaultSession!;
      const current = readDecryptedFile<PermissionMatrix>('permisos.dat', session.masterKey);
      const incoming = req.body?.scopes;
      if (!incoming || typeof incoming !== 'object') {
        res.status(400).json({ error: 'Matriz de permisos inválida.' });
        return;
      }
      const updated: PermissionMatrix = {
        ...current,
        updatedAt: new Date().toISOString(),
        scopes: {
          vaultRead: Boolean(incoming.vaultRead ?? current.scopes.vaultRead),
          vaultWrite: Boolean(incoming.vaultWrite ?? current.scopes.vaultWrite),
          keyRotation: Boolean(incoming.keyRotation ?? current.scopes.keyRotation),
          agentExecution: Boolean(incoming.agentExecution ?? current.scopes.agentExecution),
          automationRun: Boolean(incoming.automationRun ?? current.scopes.automationRun),
          codeOptimization: Boolean(incoming.codeOptimization ?? current.scopes.codeOptimization),
          docGeneration: Boolean(incoming.docGeneration ?? current.scopes.docGeneration),
          exePackaging: Boolean(incoming.exePackaging ?? current.scopes.exePackaging),
          exportBackup: Boolean(incoming.exportBackup ?? current.scopes.exportBackup),
        },
      };
      const env = readRawEnvelope('permisos.dat');
      writeEncryptedFile('permisos.dat', updated, session.masterKey, session.salt, env.keyVersion);
      appendHistory(session.masterKey, session.salt, {
        action: 'permissions.updated',
        actor: session.userName,
        category: 'security',
        detail: 'Se actualizaron los permisos granulares en .panal/permisos.dat.',
      });
      res.json(updated);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Error actualizando permisos.' });
    }
  });

  app.post('/api/vault/messages', requireVaultSession, (req: AuthedRequest, res) => {
    try {
      const session = req.vaultSession!;
      const subject = typeof req.body?.subject === 'string' ? req.body.subject.trim() : '';
      const body = typeof req.body?.body === 'string' ? req.body.body.trim() : '';
      if (!subject || !body) {
        res.status(400).json({ error: 'Asunto y mensaje son obligatorios.' });
        return;
      }
      const message = appendMessage(session.masterKey, session.salt, {
        sender: session.userName,
        channel: 'usuario',
        subject: subject.slice(0, 140),
        body: body.slice(0, 4000),
      });
      res.status(201).json(message);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Error guardando mensaje cifrado.' });
    }
  });

  app.put('/api/vault/config', requireVaultSession, (req: AuthedRequest, res) => {
    try {
      const session = req.vaultSession!;
      const current = readDecryptedFile<VaultConfig>('configuracion.dat', session.masterKey);
      const env = readRawEnvelope('configuracion.dat');
      const allowedThinking = ['low', 'medium', 'high'];
      const nextThinking = allowedThinking.includes(req.body?.thinkingLevel)
        ? req.body.thinkingLevel
        : current.thinkingLevel;
      const updated: VaultConfig = {
        ...current,
        thinkingLevel: nextThinking,
        autoLockMinutes: Number.isFinite(Number(req.body?.autoLockMinutes))
          ? Math.max(5, Math.min(240, Number(req.body.autoLockMinutes)))
          : current.autoLockMinutes,
        editorTabSize: Number.isFinite(Number(req.body?.editorTabSize))
          ? Math.max(2, Math.min(8, Number(req.body.editorTabSize)))
          : current.editorTabSize,
        agents: Array.isArray(req.body?.agents) ? (req.body.agents as SavedAgent[]).slice(0, 200) : current.agents,
        automations: Array.isArray(req.body?.automations)
          ? (req.body.automations as SavedAutomation[]).slice(0, 200)
          : current.automations,
        updatedAt: new Date().toISOString(),
      };
      writeEncryptedFile('configuracion.dat', updated, session.masterKey, session.salt, env.keyVersion);
      if (Array.isArray(req.body?.agents)) {
        writeEncryptedFile('agentes.dat', updated.agents, session.masterKey, session.salt, env.keyVersion);
      }
      res.json(updated);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Error guardando configuracion.dat.' });
    }
  });

  app.post('/api/vault/rotate-keys', requireVaultSession, (req: AuthedRequest, res) => {
    try {
      const session = req.vaultSession!;
      const currentPassword = typeof req.body?.currentPassword === 'string' ? req.body.currentPassword : '';
      const newPassword = typeof req.body?.newPassword === 'string' ? req.body.newPassword : '';
      if (!currentPassword || newPassword.length < 10) {
        res.status(400).json({ error: 'La nueva contraseña maestra debe tener al menos 10 caracteres.' });
        return;
      }
      const { newMasterKey, newSalt, newKeyVersion } = rotateVaultKeys(
        session.masterKey,
        currentPassword,
        newPassword,
        session.userName
      );
      updateSessionKeys(session.token, newMasterKey, newSalt);
      newMasterKey.fill(0);
      newSalt.fill(0);
      res.json({ ok: true, keyVersion: newKeyVersion });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Error rotando claves AES-256.' });
    }
  });

  function requireScope(scope: keyof PermissionMatrix['scopes'], label: string) {
    return (req: AuthedRequest, res: express.Response, next: express.NextFunction) => {
      try {
        const session = req.vaultSession!;
        const perms = readDecryptedFile<PermissionMatrix>('permisos.dat', session.masterKey);
        if (!perms.scopes[scope]) {
          res.status(403).json({
            error: `Permiso "${label}" desactivado en Panalcore (.panal/permisos.dat). Actívalo desde Panalcore → Permisos.`,
          });
          return;
        }
        next();
      } catch (err) {
        res.status(500).json({ error: err instanceof Error ? err.message : 'Error verificando permisos.' });
      }
    };
  }

  // --- Workspace Local Disk Routes ---
  app.post('/api/workspace/pick-folder', requireVaultSession, async (_req: AuthedRequest, res) => {
    try {
      const result = await pickFolderDialogWindows();
      res.json(result);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Error abriendo selector de carpetas.' });
    }
  });

  app.post('/api/workspace/pick-icon', requireVaultSession, async (_req: AuthedRequest, res) => {
    try {
      const result = await pickIconDialogWindows();
      res.json(result);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Error abriendo selector de iconos.' });
    }
  });

  app.post('/api/workspace/open', requireVaultSession, async (req: AuthedRequest, res) => {
    try {
      const projectDir = pickProjectDir(req.body);
      if (!projectDir) {
        res.status(400).json({ error: 'Debes indicar o elegir la ruta de una carpeta de proyecto válida.' });
        return;
      }
      const result = await scanWorkspace(projectDir);
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'No se pudo abrir la carpeta.' });
    }
  });

  app.post('/api/workspace/materialize', requireVaultSession, async (req: AuthedRequest, res) => {
    try {
      const projectDir = pickProjectDir(req.body);
      const files = Array.isArray(req.body?.files) ? req.body.files : [];
      if (!projectDir || files.length === 0) {
        res.status(400).json({ error: 'Indica una carpeta válida y los archivos a generar.' });
        return;
      }
      const result = await materializeWorkspace(projectDir, files);
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'No se pudieron crear los archivos en disco.' });
    }
  });

  app.post('/api/workspace/file/read', requireVaultSession, async (req: AuthedRequest, res) => {
    try {
      const projectDir = pickProjectDir(req.body);
      const filePath = pickRelativeFilePath(req.body);
      if (!projectDir || !filePath) {
        res.status(400).json({ error: 'Falta projectDir o filePath.' });
        return;
      }
      const result = await readWorkspaceFile(projectDir, filePath);
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'No se pudo leer el archivo.' });
    }
  });

  app.put('/api/workspace/file', requireVaultSession, async (req: AuthedRequest, res) => {
    try {
      const projectDir = pickProjectDir(req.body);
      const filePath = pickRelativeFilePath(req.body);
      const content = typeof req.body?.content === 'string' ? req.body.content : '';
      if (!projectDir || !filePath) {
        res.status(400).json({ error: 'Falta projectDir o filePath.' });
        return;
      }
      const result = await writeWorkspaceFile(projectDir, filePath, content);
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'No se pudo guardar el archivo.' });
    }
  });

  app.post('/api/workspace/file', requireVaultSession, async (req: AuthedRequest, res) => {
    try {
      const projectDir = pickProjectDir(req.body);
      const filePath = pickRelativeFilePath(req.body);
      const content = typeof req.body?.content === 'string' ? req.body.content : '';
      if (!projectDir || !filePath) {
        res.status(400).json({ error: 'Falta projectDir o filePath.' });
        return;
      }
      const result = await writeWorkspaceFile(projectDir, filePath, content);
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'No se pudo guardar el archivo.' });
    }
  });

  app.post('/api/workspace/run-check', requireVaultSession, async (req: AuthedRequest, res) => {
    try {
      const projectDir = pickProjectDir(req.body);
      const checkId = typeof req.body?.checkId === 'string' ? req.body.checkId.trim() : '';
      if (!projectDir || !checkId) {
        res.status(400).json({ error: 'Falta projectDir o checkId.' });
        return;
      }
      const result = await runWorkspaceCheck(projectDir, checkId);
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Error ejecutando verificación.' });
    }
  });

  app.post('/api/workspace/build-exe', requireVaultSession, requireScope('exePackaging', 'Empaquetar para Windows (.exe)'), async (req: AuthedRequest, res) => {
    try {
      const session = req.vaultSession!;
      const projectDir = pickProjectDir(req.body);
      const customIconPath = typeof req.body?.customIconPath === 'string' ? req.body.customIconPath.trim() : undefined;
      const description = typeof req.body?.description === 'string' ? req.body.description.trim() : undefined;
      if (!projectDir) {
        res.status(400).json({ error: 'Indica una carpeta de proyecto válida para compilar.' });
        return;
      }
      const result = await buildWorkspaceExe(projectDir, { customIconPath, description });
      appendHistory(session.masterKey, session.salt, {
        action: 'workspace.exe_built',
        actor: session.userName,
        category: 'export',
        detail: result.ok
          ? `Ejecutable compilado desde ${projectDir}${result.exePath ? ` → ${result.exePath}` : ''}${result.iconPath ? ` (icono: ${result.iconPath})` : ''}.`
          : `Fallo compilando .exe en ${projectDir}.`,
      });
      res.json(result);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Error compilando ejecutable .exe.' });
    }
  });

  // --- AI Engineering Routes ---
  app.post('/api/ai/generate-app', requireVaultSession, requireScope('codeOptimization', 'Optimizar código / generar apps'), async (req: AuthedRequest, res) => {
    try {
      const session = req.vaultSession!;
      const prompt = typeof req.body?.prompt === 'string' ? req.body.prompt.trim() : '';
      const stack = typeof req.body?.stack === 'string' ? req.body.stack.trim() : '';
      const folderStructure = Array.isArray(req.body?.folderStructure)
        ? req.body.folderStructure.map((item: unknown) => String(item).trim()).filter(Boolean).slice(0, 20)
        : undefined;
      if (!prompt) {
        res.status(400).json({ error: 'Describe la aplicación que deseas crear.' });
        return;
      }
      const result = await generateAppBlueprint(prompt, stack, 'high', folderStructure);
      appendHistory(session.masterKey, session.salt, {
        action: 'app.generated',
        actor: session.userName,
        category: 'code',
        detail: `Aplicación "${result.appName}" generada con ${result.files.length} archivos.`,
      });
      res.json(result);
    } catch (err) {
      res.status(502).json({ error: err instanceof Error ? err.message : 'Error generando aplicación.' });
    }
  });

  app.post('/api/ai/optimize', requireVaultSession, requireScope('codeOptimization', 'Optimizar código'), async (req: AuthedRequest, res) => {
    try {
      const session = req.vaultSession!;
      const code = typeof req.body?.code === 'string' ? req.body.code : '';
      const language = typeof req.body?.language === 'string' ? req.body.language : 'typescript';
      const focus = typeof req.body?.focus === 'string' ? req.body.focus : '';
      if (!code.trim()) {
        res.status(400).json({ error: 'Proporciona código para optimizar.' });
        return;
      }
      const result = await optimizeCode(code, language, focus, 'medium');
      appendHistory(session.masterKey, session.salt, {
        action: 'code.optimized',
        actor: session.userName,
        category: 'code',
        detail: `Optimización en ${language}: ${result.complexityBefore} → ${result.complexityAfter}.`,
      });
      res.json(result);
    } catch (err) {
      res.status(502).json({ error: err instanceof Error ? err.message : 'Error optimizando código.' });
    }
  });

  app.post('/api/ai/docs', requireVaultSession, requireScope('docGeneration', 'Generar documentación'), async (req: AuthedRequest, res) => {
    try {
      const session = req.vaultSession!;
      const code = typeof req.body?.code === 'string' ? req.body.code : '';
      const docType = typeof req.body?.docType === 'string' ? req.body.docType : 'README + API Reference';
      const projectName = typeof req.body?.projectName === 'string' ? req.body.projectName : 'Panal Module';
      if (!code.trim()) {
        res.status(400).json({ error: 'Incluye código o especificación para documentar.' });
        return;
      }
      const markdown = await generateDocumentation(code, docType, projectName, 'medium');
      appendHistory(session.masterKey, session.salt, {
        action: 'docs.generated',
        actor: session.userName,
        category: 'docs',
        detail: `Documentación (${docType}) generada para "${projectName}".`,
      });
      res.json({ markdown });
    } catch (err) {
      res.status(502).json({ error: err instanceof Error ? err.message : 'Error generando documentación.' });
    }
  });

  app.post('/api/ai/architecture', requireVaultSession, async (req: AuthedRequest, res) => {
    try {
      const session = req.vaultSession!;
      const problem = typeof req.body?.problem === 'string' ? req.body.problem.trim() : '';
      const constraints = typeof req.body?.constraints === 'string' ? req.body.constraints.trim() : '';
      if (!problem) {
        res.status(400).json({ error: 'Describe el sistema o reto arquitectónico.' });
        return;
      }
      const markdown = await suggestArchitecture(problem, constraints, 'high');
      appendHistory(session.masterKey, session.salt, {
        action: 'architecture.advised',
        actor: session.userName,
        category: 'architecture',
        detail: `Consultoría de arquitectura generada: "${problem.slice(0, 90)}".`,
      });
      res.json({ markdown });
    } catch (err) {
      res.status(502).json({ error: err instanceof Error ? err.message : 'Error consultando arquitectura.' });
    }
  });

  app.post('/api/ai/agent-run', requireVaultSession, requireScope('agentExecution', 'Ejecutar agentes'), async (req: AuthedRequest, res) => {
    try {
      const session = req.vaultSession!;
      const agentName = typeof req.body?.agentName === 'string' ? req.body.agentName.trim() : 'Agente';
      const systemPrompt = typeof req.body?.systemPrompt === 'string' ? req.body.systemPrompt.trim() : '';
      const goal = typeof req.body?.goal === 'string' ? req.body.goal.trim() : '';
      const contextCode = typeof req.body?.contextCode === 'string' ? req.body.contextCode : undefined;
      const thinkingLevel = ['low', 'medium', 'high'].includes(req.body?.thinkingLevel)
        ? req.body.thinkingLevel
        : 'medium';
      if (!goal) {
        res.status(400).json({ error: 'Define el objetivo que debe ejecutar el agente.' });
        return;
      }
      const output = await runAgentTask({ agentName, systemPrompt, goal, contextCode, thinkingLevel });
      appendMessage(session.masterKey, session.salt, {
        sender: agentName,
        channel: 'agente',
        subject: goal.slice(0, 110),
        body: output.slice(0, 3500),
      });
      appendHistory(session.masterKey, session.salt, {
        action: 'agent.executed',
        actor: agentName,
        category: 'agent',
        detail: `Objetivo ejecutado: "${goal.slice(0, 90)}".`,
      });
      res.json({ output });
    } catch (err) {
      res.status(502).json({ error: err instanceof Error ? err.message : 'Error ejecutando agente.' });
    }
  });

  app.post('/api/ai/automation-step', requireVaultSession, requireScope('automationRun', 'Ejecutar automatizaciones'), async (req: AuthedRequest, res) => {
    try {
      const session = req.vaultSession!;
      const workflowName = typeof req.body?.workflowName === 'string' ? req.body.workflowName : 'Workflow';
      const stepIndex = Number(req.body?.stepIndex ?? 0);
      const stepInstruction = typeof req.body?.stepInstruction === 'string' ? req.body.stepInstruction : '';
      const inputContext = typeof req.body?.inputContext === 'string' ? req.body.inputContext : '';
      const previousOutputs = Array.isArray(req.body?.previousOutputs)
        ? req.body.previousOutputs.map(String)
        : [];
      if (!stepInstruction.trim()) {
        res.status(400).json({ error: 'Instrucción de paso vacía.' });
        return;
      }
      const output = await runAutomationStep({
        workflowName,
        stepIndex,
        stepInstruction,
        inputContext,
        previousOutputs,
      });
      if (stepIndex === 0) {
        appendHistory(session.masterKey, session.salt, {
          action: 'automation.started',
          actor: session.userName,
          category: 'automation',
          detail: `Inicio de automatización "${workflowName}".`,
        });
      }
      res.json({ output });
    } catch (err) {
      res.status(502).json({ error: err instanceof Error ? err.message : 'Error ejecutando paso de automatización.' });
    }
  });

  app.post('/api/ai/cli', requireVaultSession, async (req: AuthedRequest, res) => {
    try {
      const session = req.vaultSession!;
      const command = typeof req.body?.command === 'string' ? req.body.command.trim() : '';
      const contextCode = typeof req.body?.contextCode === 'string' ? req.body.contextCode : undefined;
      if (!command) {
        res.status(400).json({ error: 'Comando vacío.' });
        return;
      }
      const output = await runCliAssistant(command, contextCode);
      appendHistory(session.masterKey, session.salt, {
        action: 'cli.executed',
        actor: session.userName,
        category: 'cli',
        detail: command.slice(0, 140),
      });
      res.json({ output });
    } catch (err) {
      res.status(502).json({ error: err instanceof Error ? err.message : 'Error en consola inteligente.' });
    }
  });

  // --- Vite / Static Frontend Serving ---
  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = process.env.PANAL_DIST_DIR
      ? path.resolve(process.env.PANAL_DIST_DIR)
      : path.resolve(process.cwd(), 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`app-programador running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start app-programador server:', err);
  process.exit(1);
});
