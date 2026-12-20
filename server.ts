import 'dotenv/config';
import express from 'express';
import path from 'node:path';
import fs from 'node:fs';
import {
  VAULT_FILES,
  appendHistory,
  appendMessage,
  ensureAgentesFile,
  ensureAutoWorkspaceVault,
  getVaultFileSummaries,
  isValidVaultFile,
  isVaultInitialized,
  readDecryptedFile,
  readRawEnvelope,
  rotateVaultKeys,
  writeEncryptedFile,
  type IdentityData,
  type PermissionMatrix,
  type SavedAgent,
  type SavedAutomation,
  type VaultConfig,
  type VaultFileName,
} from './server/cryptoVault.ts';
import {
  createSession,
  destroySession,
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
  readWorkspaceFile,
  runWorkspaceCheck,
  scanWorkspaceProject,
  writeGeneratedProjectToDisk,
  writeWorkspaceFile,
} from './server/workspace.ts';

const PORT = Number(process.env.PORT || 3001);
const isProduction = process.env.NODE_ENV === 'production';

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '2mb' }));

  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, service: 'app-programacion' });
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
      res.status(500).json({ error: err instanceof Error ? err.message : 'Error conectando con .panal/.' });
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

      res.json({ name: fileName, envelope, decrypted: safeData });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Error descifrando archivo.' });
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
        sender: 'app-programacion',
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

  app.post('/api/ai/generate-app', requireVaultSession, requireScope('codeOptimization', 'Optimizar código / generar apps'), async (req: AuthedRequest, res) => {
    try {
      const session = req.vaultSession!;
      const prompt = typeof req.body?.prompt === 'string' ? req.body.prompt.trim() : '';
      const stack = typeof req.body?.stack === 'string' ? req.body.stack.trim() : '';
      const folderStructure = typeof req.body?.folderStructure === 'string' ? req.body.folderStructure.trim() : '';
      if (!prompt) {
        res.status(400).json({ error: 'Describe la aplicación que deseas crear.' });
        return;
      }

      const result = await generateAppBlueprint(prompt, stack, folderStructure, 'high');
      appendHistory(session.masterKey, session.salt, {
        action: 'app.generated',
        actor: 'app-programacion',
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
        actor: 'app-programacion',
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
      const projectName = typeof req.body?.projectName === 'string' ? req.body.projectName : 'Proyecto';
      if (!code.trim()) {
        res.status(400).json({ error: 'Incluye código o especificación para documentar.' });
        return;
      }

      const markdown = await generateDocumentation(code, docType, projectName, 'medium');
      appendHistory(session.masterKey, session.salt, {
        action: 'docs.generated',
        actor: 'app-programacion',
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
        actor: 'app-programacion',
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
          actor: 'app-programacion',
          category: 'automation',
          detail: `Inicio de automatización "${workflowName}".`,
        });
      }

      res.json({ output });
    } catch (err) {
      res.status(502).json({ error: err instanceof Error ? err.message : 'Error ejecutando automatización.' });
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
        actor: 'app-programacion',
        category: 'cli',
        detail: command.slice(0, 140),
      });
      res.json({ output });
    } catch (err) {
      res.status(502).json({ error: err instanceof Error ? err.message : 'Error en consola inteligente.' });
    }
  });

  // --- Carpetas locales, materializar proyectos, pruebas reales y compilar .exe ---
  app.post('/api/workspace/open', requireVaultSession, (req: AuthedRequest, res) => {
    try {
      const session = req.vaultSession!;
      const rawPath =
        typeof req.body?.rootPath === 'string' && req.body.rootPath.trim()
          ? req.body.rootPath.trim()
          : process.cwd();
      const scanned = scanWorkspaceProject(rawPath);
      appendHistory(session.masterKey, session.salt, {
        action: 'workspace.opened',
        actor: 'app-programacion',
        category: 'code',
        detail: `Carpeta abierta: ${scanned.projectName} (${scanned.files.length} archivos).`,
      });
      res.json(scanned);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'No se pudo abrir la carpeta.' });
    }
  });

  app.post('/api/workspace/materialize', requireVaultSession, requireScope('vaultWrite', 'Crear proyecto en disco'), (req: AuthedRequest, res) => {
    try {
      const session = req.vaultSession!;
      const baseDir = typeof req.body?.baseDir === 'string' ? req.body.baseDir.trim() : '';
      const projectName = typeof req.body?.projectName === 'string' ? req.body.projectName.trim() : 'proyecto-panal';
      const files = Array.isArray(req.body?.files) ? req.body.files : [];
      if (!baseDir || files.length === 0) {
        res.status(400).json({ error: 'Indica la carpeta destino y los archivos a crear.' });
        return;
      }

      const scanned = writeGeneratedProjectToDisk(baseDir, projectName, files);
      appendHistory(session.masterKey, session.salt, {
        action: 'workspace.materialized',
        actor: 'app-programacion',
        category: 'code',
        detail: `Proyecto "${scanned.projectName}" creado en disco (${scanned.files.length} archivos).`,
      });
      res.json(scanned);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'No se pudo crear el proyecto en disco.' });
    }
  });

  app.get('/api/workspace/file', requireVaultSession, (req, res) => {
    try {
      const rootPath = typeof req.query.root === 'string' ? req.query.root : '';
      const filePath = typeof req.query.path === 'string' ? req.query.path : '';
      res.json(readWorkspaceFile(rootPath, filePath));
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'No se pudo leer el archivo.' });
    }
  });

  app.put('/api/workspace/file', requireVaultSession, requireScope('vaultWrite', 'Guardar archivo en disco'), (req: AuthedRequest, res) => {
    try {
      const session = req.vaultSession!;
      const rootPath = typeof req.body?.rootPath === 'string' ? req.body.rootPath : '';
      const filePath = typeof req.body?.path === 'string' ? req.body.path : '';
      const content = typeof req.body?.content === 'string' ? req.body.content : '';
      if (content.length > 500000) {
        res.status(400).json({ error: 'El archivo supera el tamaño permitido.' });
        return;
      }
      const saved = writeWorkspaceFile(rootPath, filePath, content);
      appendHistory(session.masterKey, session.salt, {
        action: 'workspace.file_saved',
        actor: 'app-programacion',
        category: 'code',
        detail: `Archivo guardado en disco: ${saved.path} (${saved.sizeBytes} B).`,
      });
      res.json(saved);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'No se pudo guardar el archivo.' });
    }
  });

  app.post('/api/workspace/run-check', requireVaultSession, requireScope('automationRun', 'Ejecutar pruebas locales'), async (req: AuthedRequest, res) => {
    try {
      const session = req.vaultSession!;
      const rootPath = typeof req.body?.rootPath === 'string' ? req.body.rootPath : '';
      const checkId = typeof req.body?.checkId === 'string' ? req.body.checkId : '';
      const result = await runWorkspaceCheck(rootPath, checkId);
      appendHistory(session.masterKey, session.salt, {
        action: 'workspace.check_run',
        actor: 'app-programacion',
        category: 'code',
        detail: `${result.commandText}: ${result.passed ? 'OK' : `FALLO (${result.exitCode})`} en ${result.durationMs}ms.`,
      });
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'No se pudo ejecutar la prueba.' });
    }
  });

  app.post('/api/workspace/build-exe', requireVaultSession, requireScope('exePackaging', 'Compilar proyecto a .exe'), async (req: AuthedRequest, res) => {
    try {
      const session = req.vaultSession!;
      const rootPath = typeof req.body?.rootPath === 'string' ? req.body.rootPath : '';
      const result = await buildWorkspaceExe(rootPath);
      appendHistory(session.masterKey, session.salt, {
        action: 'workspace.exe_built',
        actor: 'app-programacion',
        category: 'export',
        detail: `${result.commandText}: ${result.passed ? 'OK' : `FALLO (${result.exitCode})`}`,
      });
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'No se pudo compilar el .exe.' });
    }
  });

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
    console.log(`app-programacion running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start app-programacion server:', err);
  process.exit(1);
});
