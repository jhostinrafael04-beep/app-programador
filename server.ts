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
  readDecryptedFile,
  readRawEnvelope,
  writeEncryptedFile,
  type PermissionMatrix,
  type SavedAgent,
  type SavedAutomation,
  type VaultConfig,
  type VaultFileName,
} from './server/cryptoVault.ts';
import { createSession, requireVaultSession, type AuthedRequest } from './server/auth.ts';
import {
  generateAppBlueprint,
  generateDocumentation,
  optimizeCode,
  runAgentTask,
  runAutomationStep,
  runCliAssistant,
  suggestArchitecture,
} from './server/gemini.ts';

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
    res.json({ ok: true, service: 'app-programacion', bridge: '.panal/' });
  });

  // Connect strictly via shared .panal/ folder (auto-initializes if Panalcore hasn't run yet)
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

  const requireScope = (scopeKey: keyof PermissionMatrix['scopes'], label: string) => {
    return (req: AuthedRequest, res: express.Response, next: express.NextFunction): void => {
      try {
        const session = req.vaultSession!;
        const matrix = readDecryptedFile<PermissionMatrix>('permisos.dat', session.masterKey);
        if (!matrix.scopes[scopeKey]) {
          res.status(403).json({
            error: `Acción bloqueada por Panalcore (.panal/permisos.dat): "${label}" está deshabilitado.`,
          });
          return;
        }
        next();
      } catch {
        res.status(500).json({ error: 'No se pudo verificar .panal/permisos.dat.' });
      }
    };
  };

  app.get('/api/vault/summary', requireVaultSession, (req: AuthedRequest, res) => {
    try {
      const session = req.vaultSession!;
      const identity = readDecryptedFile<{
        fullName: string;
        email: string;
        role: string;
        organization: string;
        keyVersion: number;
        mfaEnabled: boolean;
      }>('identidad.dat', session.masterKey);
      const permissions = readDecryptedFile<PermissionMatrix>('permisos.dat', session.masterKey);
      const config = readDecryptedFile<VaultConfig>('configuracion.dat', session.masterKey);
      const agentes = ensureAgentesFile(session.masterKey, session.salt);
      const files = getVaultFileSummaries(session.masterKey);

      res.json({
        user: {
          fullName: identity.fullName,
          email: identity.email,
          role: identity.role,
          organization: identity.organization,
          keyVersion: identity.keyVersion,
          mfaEnabled: identity.mfaEnabled,
        },
        permissions: permissions.scopes,
        files,
        config: { ...config, agents: agentes },
        expectedFiles: VAULT_FILES,
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Error leyendo puente .panal/.' });
    }
  });

  app.get('/api/vault/file/:name', requireVaultSession, (req: AuthedRequest, res) => {
    const fileName = req.params.name;
    if (!isValidVaultFile(fileName)) {
      res.status(400).json({ error: 'Archivo .dat inválido.' });
      return;
    }
    try {
      const session = req.vaultSession!;
      const envelope = readRawEnvelope(fileName as VaultFileName);
      const decrypted = readDecryptedFile(fileName as VaultFileName, session.masterKey);
      res.json({ name: fileName, envelope, decrypted });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Error descifrando archivo.' });
    }
  });

  app.post('/api/vault/messages', requireVaultSession, (req: AuthedRequest, res) => {
    try {
      const session = req.vaultSession!;
      const subject = typeof req.body?.subject === 'string' ? req.body.subject.trim().slice(0, 120) : '';
      const body = typeof req.body?.body === 'string' ? req.body.body.trim().slice(0, 20000) : '';
      if (!subject || !body) {
        res.status(400).json({ error: 'Asunto y contenido son obligatorios.' });
        return;
      }
      const msg = appendMessage(session.masterKey, session.salt, {
        sender: `app-programacion (${session.userName})`,
        channel: 'agente',
        subject,
        body,
      });
      appendHistory(session.masterKey, session.salt, {
        action: 'bridge.archived',
        actor: 'app-programacion',
        category: 'docs',
        detail: `Archivo cifrado enviado a .panal/mensajes.dat: "${subject}".`,
      });
      res.json(msg);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Error guardando en mensajes.dat.' });
    }
  });

  app.put('/api/vault/config', requireVaultSession, (req: AuthedRequest, res) => {
    try {
      const session = req.vaultSession!;
      const env = readRawEnvelope('configuracion.dat');
      const current = readDecryptedFile<VaultConfig>('configuracion.dat', session.masterKey);

      const updated: VaultConfig = {
        ...current,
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
      appendHistory(session.masterKey, session.salt, {
        action: 'bridge.config_synced',
        actor: 'app-programacion',
        category: 'agent',
        detail: 'Agentes y flujos sincronizados en .panal/agentes.dat y configuracion.dat.',
      });
      res.json(updated);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Error actualizando .panal/.' });
    }
  });

  // --- AI Engineering Endpoints (respecting Panalcore .panal/permisos.dat) ---
  app.post('/api/ai/generate-app', requireVaultSession, requireScope('agentExecution', 'Generar aplicación con IA'), async (req: AuthedRequest, res) => {
    try {
      const session = req.vaultSession!;
      const prompt = typeof req.body?.prompt === 'string' ? req.body.prompt.trim().slice(0, 4000) : '';
      const stack = typeof req.body?.stack === 'string' ? req.body.stack.trim().slice(0, 200) : 'TypeScript + React + Node.js';
      if (!prompt) {
        res.status(400).json({ error: 'Describe la aplicación que deseas generar.' });
        return;
      }
      const config = readDecryptedFile<VaultConfig>('configuracion.dat', session.masterKey);
      const result = await generateAppBlueprint(prompt, stack, config.thinkingLevel);
      appendHistory(session.masterKey, session.salt, {
        action: 'ai.generate_app',
        actor: 'app-programacion',
        category: 'code',
        detail: `Aplicación "${result.appName}" generada (${result.files.length} archivos).`,
      });
      res.json(result);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Error generando aplicación.' });
    }
  });

  app.post('/api/ai/optimize', requireVaultSession, requireScope('codeOptimization', 'Optimizar código en tiempo real'), async (req: AuthedRequest, res) => {
    try {
      const session = req.vaultSession!;
      const code = typeof req.body?.code === 'string' ? req.body.code.slice(0, 24000) : '';
      const language = typeof req.body?.language === 'string' ? req.body.language.slice(0, 40) : 'typescript';
      const focus = typeof req.body?.focus === 'string' ? req.body.focus.slice(0, 300) : '';
      if (!code.trim()) {
        res.status(400).json({ error: 'Proporciona código para optimizar.' });
        return;
      }
      const config = readDecryptedFile<VaultConfig>('configuracion.dat', session.masterKey);
      const result = await optimizeCode(code, language, focus, config.thinkingLevel);
      appendHistory(session.masterKey, session.salt, {
        action: 'ai.optimize_code',
        actor: 'app-programacion',
        category: 'code',
        detail: `Optimización ${language}: ${result.complexityBefore} → ${result.complexityAfter}.`,
      });
      res.json(result);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Error optimizando código.' });
    }
  });

  app.post('/api/ai/docs', requireVaultSession, requireScope('docGeneration', 'Generar documentación'), async (req: AuthedRequest, res) => {
    try {
      const session = req.vaultSession!;
      const code = typeof req.body?.code === 'string' ? req.body.code.slice(0, 24000) : '';
      const docType = typeof req.body?.docType === 'string' ? req.body.docType.slice(0, 120) : 'README + API Reference';
      const projectName = typeof req.body?.projectName === 'string' ? req.body.projectName.slice(0, 120) : 'modulo';
      if (!code.trim()) {
        res.status(400).json({ error: 'Agrega código o especificación.' });
        return;
      }
      const config = readDecryptedFile<VaultConfig>('configuracion.dat', session.masterKey);
      const markdown = await generateDocumentation(code, docType, projectName, config.thinkingLevel);
      appendHistory(session.masterKey, session.salt, {
        action: 'ai.generate_docs',
        actor: 'app-programacion',
        category: 'docs',
        detail: `Documentación "${docType}" generada para ${projectName}.`,
      });
      res.json({ markdown });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Error generando documentación.' });
    }
  });

  app.post('/api/ai/architecture', requireVaultSession, requireScope('agentExecution', 'Arquitectura de software'), async (req: AuthedRequest, res) => {
    try {
      const session = req.vaultSession!;
      const problem = typeof req.body?.problem === 'string' ? req.body.problem.trim().slice(0, 4000) : '';
      const constraints = typeof req.body?.constraints === 'string' ? req.body.constraints.trim().slice(0, 2000) : '';
      if (!problem) {
        res.status(400).json({ error: 'Describe el sistema o reto arquitectónico.' });
        return;
      }
      const config = readDecryptedFile<VaultConfig>('configuracion.dat', session.masterKey);
      const markdown = await suggestArchitecture(problem, constraints, config.thinkingLevel);
      appendHistory(session.masterKey, session.salt, {
        action: 'ai.architecture_advice',
        actor: 'app-programacion',
        category: 'architecture',
        detail: `Dictamen arquitectónico generado desde app-programacion.`,
      });
      res.json({ markdown });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Error analizando arquitectura.' });
    }
  });

  app.post('/api/ai/agent-run', requireVaultSession, requireScope('agentExecution', 'Ejecutar agentes'), async (req: AuthedRequest, res) => {
    try {
      const session = req.vaultSession!;
      const agentName = typeof req.body?.agentName === 'string' ? req.body.agentName.trim().slice(0, 100) : 'Agente';
      const systemPrompt = typeof req.body?.systemPrompt === 'string' ? req.body.systemPrompt.slice(0, 3000) : '';
      const goal = typeof req.body?.goal === 'string' ? req.body.goal.trim().slice(0, 4000) : '';
      const contextCode = typeof req.body?.contextCode === 'string' ? req.body.contextCode.slice(0, 16000) : undefined;
      const thinkingLevel = req.body?.thinkingLevel === 'low' || req.body?.thinkingLevel === 'high' ? req.body.thinkingLevel : 'medium';
      if (!goal) {
        res.status(400).json({ error: 'Define el objetivo para el agente.' });
        return;
      }
      const output = await runAgentTask({ agentName, systemPrompt, goal, contextCode, thinkingLevel });
      appendMessage(session.masterKey, session.salt, {
        sender: agentName,
        channel: 'agente',
        subject: `Ejecución desde app-programacion: ${goal.slice(0, 60)}`,
        body: output,
      });
      appendHistory(session.masterKey, session.salt, {
        action: 'ai.agent_run',
        actor: agentName,
        category: 'agent',
        detail: `Ejecutado en app-programacion; salida guardada en .panal/mensajes.dat.`,
      });
      res.json({ output });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Error ejecutando agente.' });
    }
  });

  app.post('/api/ai/automation-step', requireVaultSession, requireScope('automationRun', 'Ejecutar automatizaciones'), async (req: AuthedRequest, res) => {
    try {
      const session = req.vaultSession!;
      const workflowName = typeof req.body?.workflowName === 'string' ? req.body.workflowName.slice(0, 120) : 'Pipeline';
      const stepIndex = Number.isFinite(Number(req.body?.stepIndex)) ? Number(req.body.stepIndex) : 0;
      const stepInstruction = typeof req.body?.stepInstruction === 'string' ? req.body.stepInstruction.slice(0, 2000) : '';
      const inputContext = typeof req.body?.inputContext === 'string' ? req.body.inputContext.slice(0, 16000) : '';
      const previousOutputs = Array.isArray(req.body?.previousOutputs)
        ? (req.body.previousOutputs as unknown[]).filter((x): x is string => typeof x === 'string').slice(-5)
        : [];
      const output = await runAutomationStep({ workflowName, stepIndex, stepInstruction, inputContext, previousOutputs });
      appendHistory(session.masterKey, session.salt, {
        action: 'ai.automation_step',
        actor: 'app-programacion',
        category: 'automation',
        detail: `${workflowName} — paso ${stepIndex + 1} completado.`,
      });
      res.json({ output });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Error ejecutando paso.' });
    }
  });

  app.post('/api/ai/cli', requireVaultSession, async (req: AuthedRequest, res) => {
    try {
      const session = req.vaultSession!;
      const command = typeof req.body?.command === 'string' ? req.body.command.trim().slice(0, 1200) : '';
      const contextCode = typeof req.body?.contextCode === 'string' ? req.body.contextCode.slice(0, 12000) : undefined;
      if (!command) {
        res.status(400).json({ error: 'Comando vacío.' });
        return;
      }
      const output = await runCliAssistant(command, contextCode);
      appendHistory(session.masterKey, session.salt, {
        action: 'cli.assistant',
        actor: 'app-programacion',
        category: 'cli',
        detail: `CLI: ${command.slice(0, 80)}`,
      });
      res.json({ output });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Error en CLI.' });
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
    console.log(`app-programacion running on http://0.0.0.0:${PORT} (bridge: .panal/)`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start app-programacion:', err);
  process.exit(1);
});
