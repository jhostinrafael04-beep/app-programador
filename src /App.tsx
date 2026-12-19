import { useCallback, useEffect, useState } from 'react';
import { RefreshCw, Search, Terminal } from 'lucide-react';
import {
  fetchVaultFile,
  fetchVaultSummary,
  generateDocsApi,
  openWorkspaceSession,
  optimizeCodeApi,
  runCliAssistantApi,
  suggestArchitectureApi,
} from './api';
import { AgentsView } from './components/AgentsView';
import { ArchitectView } from './components/ArchitectView';
import { AutomationView } from './components/AutomationView';
import { CodeStudioView } from './components/CodeStudioView';
import { CommandPalette } from './components/CommandPalette';
import { CommandTerminal } from './components/CommandTerminal';
import { DocsView } from './components/DocsView';
import { Sidebar, type AppViewId } from './components/Sidebar';
import type { CliEntry, DevViewId, UserSummary, VaultConfig, VaultFileName } from './types';

const VIEW_LABELS: Record<AppViewId, string> = {
  studio: 'Estudio de código',
  architect: 'Arquitectura',
  agents: 'Agentes (.panal)',
  automation: 'Automatizaciones',
  docs: 'Documentación',
};

const VALID_DAT_FILES: VaultFileName[] = [
  'identidad.dat',
  'certificado.dat',
  'permisos.dat',
  'historial.dat',
  'agentes.dat',
  'mensajes.dat',
  'configuracion.dat',
];

const STARTER_CODE = `export async function fetchUsersWithRetry(ids: string[], apiUrl: string) {
  const results = [];
  for (let i = 0; i < ids.length; i++) {
    const res = await fetch(apiUrl + "/users/" + ids[i]);
    if (res.ok) {
      const data = await res.json();
      results.push(data);
    }
  }
  return results;
}`;

function makeCliEntry(kind: CliEntry['kind'], text: string): CliEntry {
  return {
    id: crypto.randomUUID(),
    kind,
    text,
    timestamp: new Date().toISOString(),
  };
}

export default function App() {
  const [bootLoading, setBootLoading] = useState(true);
  const [bootError, setBootError] = useState<string | null>(null);
  const [user, setUser] = useState<UserSummary | null>(null);
  const [config, setConfig] = useState<VaultConfig | null>(null);
  const [permissions, setPermissions] = useState<Record<string, boolean>>({});
  const [activeView, setActiveView] = useState<AppViewId>('studio');

  const [activeCode, setActiveCode] = useState(STARTER_CODE);
  const [activeLanguage, setActiveLanguage] = useState('typescript');
  const [activeFileName, setActiveFileName] = useState('usuarios.service.ts');

  const [paletteOpen, setPaletteOpen] = useState(false);
  const [terminalOpen, setTerminalOpen] = useState(false);
  const [cliBusy, setCliBusy] = useState(false);
  const [cliEntries, setCliEntries] = useState<CliEntry[]>([
    makeCliEntry('info', 'app-programacion CLI conectado a Panalcore vía .panal/. Escribe "help".'),
  ]);

  const loadVaultState = useCallback(async () => {
    const summary = await fetchVaultSummary();
    setUser(summary.user);
    setConfig(summary.config);
    setPermissions(summary.permissions ?? {});
  }, []);

  const bootstrap = useCallback(async () => {
    setBootLoading(true);
    setBootError(null);
    try {
      const session = await openWorkspaceSession();
      setUser(session.user);
      await loadVaultState();
    } catch (err) {
      setBootError(err instanceof Error ? err.message : 'No se pudo conectar con la carpeta .panal/.');
    } finally {
      setBootLoading(false);
    }
  }, [loadVaultState]);

  useEffect(() => {
    void bootstrap();
  }, [bootstrap]);

  useEffect(() => {
    if (!user) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen((v) => !v);
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'j') {
        e.preventDefault();
        setTerminalOpen((v) => !v);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [user]);

  const appendCli = useCallback((kind: CliEntry['kind'], text: string) => {
    setCliEntries((prev) => [...prev.slice(-80), makeCliEntry(kind, text)]);
  }, []);

  const executeCliCommand = useCallback(
    async (rawCmd: string) => {
      const cmd = rawCmd.trim();
      if (!cmd) return;
      setTerminalOpen(true);
      appendCli('command', cmd);

      const lower = cmd.toLowerCase();
      if (lower === 'clear') {
        setCliEntries([makeCliEntry('info', 'Salida limpiada.')]);
        return;
      }

      if (lower === 'help') {
        appendCli(
          'output',
          [
            'Comandos de app-programacion (puente .panal/ ↔ Panalcore):',
            '  panal status               Estado de conexión con los 7 archivos .dat',
            '  panal ls                   Lista archivos cifrados en .panal/',
            '  panal cat <archivo.dat>    Inspecciona archivo (--raw para sobre AES-256-GCM)',
            '  panal opt                  Optimiza el código del editor activo',
            '  panal doc                  Genera documentación Markdown',
            '  panal arch <problema>      Sugiere arquitectura de software',
            '  clear                      Limpia la terminal',
          ].join('\n')
        );
        return;
      }

      setCliBusy(true);
      try {
        if (lower === 'panal status') {
          const summary = await fetchVaultSummary();
          const okCount = summary.files.filter((f) => f.integrityVerified).length;
          appendCli(
            'output',
            [
              `app-programacion ↔ .panal/ ↔ Panalcore`,
              `Identidad: ${summary.user.fullName} (${summary.user.email})`,
              `Archivos íntegros: ${okCount}/${summary.files.length}`,
            ].join('\n')
          );
          return;
        }
        if (lower === 'panal ls') {
          const summary = await fetchVaultSummary();
          appendCli(
            'output',
            summary.files
              .map(
                (f) =>
                  `${f.integrityVerified ? '[OK]' : '[ERR]'}  .panal/${f.name.padEnd(20)} ${String(f.sizeBytes).padStart(6)} B  sha256:${f.sha256.slice(0, 12)}`
              )
              .join('\n')
          );
          return;
        }
        if (lower.startsWith('panal cat ')) {
          const rest = cmd.slice('panal cat '.length).trim();
          const showRaw = rest.includes('--raw');
          const fileName = rest.replace('--raw', '').trim() as VaultFileName;
          if (!VALID_DAT_FILES.includes(fileName)) {
            appendCli('error', `Usa uno de: ${VALID_DAT_FILES.join(', ')}`);
            return;
          }
          const detail = await fetchVaultFile(fileName);
          appendCli('output', JSON.stringify(showRaw ? detail.envelope : detail.decrypted, null, 2));
          return;
        }
        if (lower === 'panal opt') {
          const res = await optimizeCodeApi(activeCode, activeLanguage, 'rendimiento y seguridad');
          setActiveCode(res.optimizedCode);
          appendCli('output', `Optimizado en ${activeFileName}: ${res.complexityBefore} → ${res.complexityAfter}\n${res.summary}`);
          return;
        }
        if (lower === 'panal doc') {
          const res = await generateDocsApi(activeCode, 'README + API Reference', activeFileName);
          appendCli('output', res.markdown);
          return;
        }
        if (lower.startsWith('panal arch ')) {
          const res = await suggestArchitectureApi(cmd.slice('panal arch '.length).trim(), 'Escalable y seguro');
          appendCli('output', res.markdown);
          return;
        }
        const aiRes = await runCliAssistantApi(cmd, activeCode);
        appendCli('output', aiRes.output);
      } catch (err) {
        appendCli('error', err instanceof Error ? err.message : 'Error ejecutando comando.');
      } finally {
        setCliBusy(false);
      }
    },
    [activeCode, activeLanguage, activeFileName, appendCli]
  );

  const mapPaletteNav = (view: DevViewId) => {
    if (view === 'dev-agents') setActiveView('agents');
    else if (view === 'exe') setActiveView('studio');
    else setActiveView(view);
  };

  if (bootLoading) {
    return (
      <div className="min-h-screen bg-[#0A0E14] flex items-center justify-center text-sm text-[#94A3B8]">
        Conectando app-programacion con .panal/...
      </div>
    );
  }

  if (bootError || !user || !config) {
    return (
      <div className="min-h-screen bg-[#0A0E14] flex flex-col items-center justify-center gap-4 px-6 text-center">
        <p className="text-sm text-[#FFA198] max-w-md">{bootError || 'Sin conexión con .panal/.'}</p>
        <button
          type="button"
          onClick={() => void bootstrap()}
          className="h-9 px-4 rounded-lg bg-[#38BDF8] text-[#0A0E14] text-xs font-semibold cursor-pointer"
        >
          Reintentar conexión
        </button>
      </div>
    );
  }

  const deniedPermissions = Object.entries(permissions).filter(([, allowed]) => !allowed).length;

  return (
    <div className="h-screen w-screen overflow-hidden bg-[#0A0E14] text-[#E6EDF3] flex">
      <Sidebar
        activeView={activeView}
        onSelectView={setActiveView}
        user={user}
        agentCount={config.agents.length}
        automationCount={config.automations.length}
        terminalOpen={terminalOpen}
        onToggleTerminal={() => setTerminalOpen((v) => !v)}
      />

      <div className="flex-1 min-w-0 flex flex-col h-full">
        <header className="h-14 shrink-0 px-6 border-b border-white/8 bg-[#0D131A] flex items-center justify-between gap-6">
          <div className="flex items-center gap-2 text-sm min-w-0">
            <span className="text-[#8B949E] whitespace-nowrap">app-programacion</span>
            <span className="text-[#475569]" aria-hidden="true">/</span>
            <span className="font-medium text-[#F8FAFC] truncate">{VIEW_LABELS[activeView]}</span>
            {deniedPermissions > 0 && (
              <span className="hidden md:inline text-xs text-[#F59E0B] ml-2">
                · {deniedPermissions} permiso(s) bloqueado(s) en Panalcore
              </span>
            )}
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => void loadVaultState()}
              title="Sincronizar con .panal/"
              className="h-8 w-8 rounded-lg border border-white/10 hover:bg-white/[0.05] text-[#CBD5E1] inline-flex items-center justify-center cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setPaletteOpen(true)}
              className="h-8 px-3 rounded-lg border border-white/10 bg-[#131922] hover:bg-[#1A222E] text-xs text-[#CBD5E1] inline-flex items-center gap-2 whitespace-nowrap cursor-pointer"
            >
              <Search className="w-3.5 h-3.5 text-[#8B949E]" />
              <span>Comandos</span>
              <span className="font-mono text-[10.5px] text-[#6E7681]">Ctrl+K</span>
            </button>
            <button
              type="button"
              onClick={() => setTerminalOpen((v) => !v)}
              className="h-8 px-3 rounded-lg border border-white/10 hover:bg-white/[0.05] text-xs text-[#CBD5E1] inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
            >
              <Terminal className="w-3.5 h-3.5" />
              <span>CLI</span>
            </button>
            <span className="hidden sm:inline text-xs font-mono text-[#FDE68A] pl-1">
              .panal/ conectado
            </span>
          </div>
        </header>

        <main className="flex-1 overflow-y-auto min-h-0">
          {activeView === 'studio' && (
            <CodeStudioView
              activeCode={activeCode}
              activeLanguage={activeLanguage}
              activeFileName={activeFileName}
              onCodeChange={setActiveCode}
              onLanguageChange={setActiveLanguage}
              onFileNameChange={setActiveFileName}
              onSendToDocs={() => setActiveView('docs')}
              onActivity={(msg) => appendCli('info', msg)}
            />
          )}
          {activeView === 'architect' && (
            <ArchitectView onActivity={(msg) => appendCli('info', msg)} />
          )}
          {activeView === 'agents' && (
            <AgentsView
              config={config}
              activeCode={activeCode}
              onConfigUpdated={setConfig}
              onActivity={(msg) => appendCli('info', msg)}
            />
          )}
          {activeView === 'automation' && (
            <AutomationView
              config={config}
              activeCode={activeCode}
              onConfigUpdated={setConfig}
              onActivity={(msg) => appendCli('info', msg)}
            />
          )}
          {activeView === 'docs' && (
            <DocsView
              activeCode={activeCode}
              activeFileName={activeFileName}
              onActivity={(msg) => appendCli('info', msg)}
            />
          )}
        </main>

        <CommandTerminal
          open={terminalOpen}
          entries={cliEntries}
          busy={cliBusy}
          onExecute={executeCliCommand}
          onClear={() => setCliEntries([makeCliEntry('info', 'Salida limpiada.')])}
          onClose={() => setTerminalOpen(false)}
        />
      </div>

      <CommandPalette
        open={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        onNavigateDev={mapPaletteNav}
        onToggleTerminal={() => setTerminalOpen((v) => !v)}
        onQuickCli={executeCliCommand}
      />
    </div>
  );
}
