import { useState } from 'react';
import { Bot, Check, Copy, Download, Play, Plus, Trash2 } from 'lucide-react';
import { runAgentApi, saveVaultConfigApi } from '../api';
import type { SavedAgent, VaultConfig } from '../types';
import { MarkdownBlock } from './MarkdownBlock';

const AGENT_TEMPLATES: Array<{
  label: string;
  name: string;
  specialty: string;
  thinkingLevel: 'low' | 'medium' | 'high';
  systemPrompt: string;
}> = [
  {
    label: 'Staff Architect',
    name: 'Arquitecto Principal',
    specialty: 'Sistemas distribuidos y escalabilidad',
    thinkingLevel: 'high',
    systemPrompt: 'Evalúa diseños de sistemas con rigor de Principal Engineer. Identifica cuellos de botella, trade-offs, patrones aplicables, tolerancia a fallos y evolución incremental.',
  },
  {
    label: 'Auditor OWASP',
    name: 'Auditor de Seguridad',
    specialty: 'Seguridad ofensiva y OWASP Top 10',
    thinkingLevel: 'high',
    systemPrompt: 'Revisa código y arquitectura en busca de inyecciones, XSS, CSRF, SSRF, fugas de secretos, escalada de privilegios y criptografía débil. Entrega severidad y parche exacto.',
  },
  {
    label: 'Rendimiento',
    name: 'Optimizador de Rendimiento',
    specialty: 'Complejidad algorítmica y concurrencia',
    thinkingLevel: 'medium',
    systemPrompt: 'Analiza latencia, uso de memoria, llamadas secuenciales innecesarias, consultas N+1 y contención de E/S. Propón mejoras medibles manteniendo claridad.',
  },
  {
    label: 'Ingeniero QA',
    name: 'Ingeniero QA Senior',
    specialty: 'Pruebas unitarias, integración y edge cases',
    thinkingLevel: 'medium',
    systemPrompt: 'Diseña suites completas de pruebas cubriendo caminos felices, casos límite, errores de red, concurrencia y regresiones. Entrega código de test listo para ejecutar.',
  },
  {
    label: 'Tech Writer',
    name: 'Documentador Técnico',
    specialty: 'ADRs, API specs y guías claras',
    thinkingLevel: 'low',
    systemPrompt: 'Convierte código complejo en documentación impecable: propósito, contratos de entrada/salida, manejo de errores, ejemplos y decisiones arquitectónicas.',
  },
];

interface AgentsViewProps {
  config: VaultConfig;
  activeCode: string;
  onConfigUpdated: (config: VaultConfig) => void;
  onActivity: (msg: string) => void;
}

export function AgentsView({
  config,
  activeCode,
  onConfigUpdated,
  onActivity,
}: AgentsViewProps) {
  const [selectedId, setSelectedId] = useState<string>(config.agents[0]?.id ?? '');
  const [goal, setGoal] = useState('');
  const [includeEditorCode, setIncludeEditorCode] = useState(true);
  const [running, setRunning] = useState(false);
  const [output, setOutput] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState('');
  const [newSpecialty, setNewSpecialty] = useState('');
  const [newPrompt, setNewPrompt] = useState('');
  const [newThinking, setNewThinking] = useState<'low' | 'medium' | 'high'>('medium');

  const selectedAgent = config.agents.find((a) => a.id === selectedId) ?? config.agents[0];

  const handleCreateAgent = async () => {
    if (!newName.trim() || !newPrompt.trim()) {
      setError('Define nombre e instrucciones de sistema para el nuevo agente.');
      return;
    }
    setError(null);
    const created: SavedAgent = {
      id: crypto.randomUUID(),
      name: newName.trim(),
      specialty: newSpecialty.trim() || 'Ingeniería de software',
      systemPrompt: newPrompt.trim(),
      thinkingLevel: newThinking,
      createdAt: new Date().toISOString(),
    };
    const nextAgents = [...config.agents, created];
    try {
      const updated = await saveVaultConfigApi({ agents: nextAgents });
      onConfigUpdated(updated);
      setSelectedId(created.id);
      setNewName('');
      setNewSpecialty('');
      setNewPrompt('');
      setCreating(false);
      onActivity(`Agente "${created.name}" guardado cifrado en .panal/agentes.dat.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error guardando el agente.');
    }
  };

  const handleDeleteAgent = async (id: string) => {
    if (config.agents.length <= 1) return;
    const nextAgents = config.agents.filter((a) => a.id !== id);
    try {
      const updated = await saveVaultConfigApi({ agents: nextAgents });
      onConfigUpdated(updated);
      setSelectedId(nextAgents[0].id);
      onActivity('Agente eliminado de .panal/agentes.dat.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo eliminar el agente.');
    }
  };

  const handleRunAgent = async () => {
    if (!selectedAgent) return;
    if (!goal.trim()) {
      setError('Escribe el objetivo que debe resolver el agente.');
      return;
    }
    setError(null);
    setRunning(true);
    try {
      const res = await runAgentApi({
        agentName: selectedAgent.name,
        systemPrompt: selectedAgent.systemPrompt,
        goal: goal.trim(),
        contextCode: includeEditorCode ? activeCode : undefined,
        thinkingLevel: selectedAgent.thinkingLevel,
      });
      setOutput(res.output);
      onActivity(`Agente "${selectedAgent.name}" ejecutado; respuesta cifrada en .panal/mensajes.dat.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error ejecutando el agente.');
    } finally {
      setRunning(false);
    }
  };

  return (
    <div className="p-6 lg:p-8 space-y-6 max-w-[1320px]">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-5 border-b border-white/8">
        <div>
          <h1 className="font-display text-2xl font-semibold text-[#F8FAFC]">
            Agentes (app-programacion)
          </h1>
          <p className="text-sm text-[#94A3B8] mt-1">
            Ejecuta los agentes registrados en Panalcore (<code className="font-mono text-[#FDE68A]">.panal/agentes.dat</code>) y archiva sus salidas en <code className="font-mono text-[#FDE68A]">mensajes.dat</code>.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setCreating((v) => !v)}
          className="h-9 px-4 rounded-lg border border-white/12 text-xs font-medium text-[#E6EDF3] hover:bg-white/[0.06] inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
        >
          <Plus className="w-3.5 h-3.5" />
          <span>{creating ? 'Cerrar formulario' : 'Nuevo agente'}</span>
        </button>
      </div>

      {creating && (
        <div className="rounded-xl bg-[#11161D] border border-white/10 p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-display text-base font-semibold text-[#F8FAFC]">
              Definir agente personalizado
            </h2>
            <div className="flex flex-wrap items-center gap-1.5">
              {AGENT_TEMPLATES.map((tpl) => (
                <button
                  key={tpl.label}
                  type="button"
                  onClick={() => {
                    setNewName(tpl.name);
                    setNewSpecialty(tpl.specialty);
                    setNewThinking(tpl.thinkingLevel);
                    setNewPrompt(tpl.systemPrompt);
                  }}
                  className="px-2.5 py-1 rounded-md border border-white/10 text-[11px] text-[#CBD5E1] hover:bg-white/[0.06] cursor-pointer whitespace-nowrap"
                >
                  + {tpl.label}
                </button>
              ))}
            </div>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <input
              type="text"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="Nombre (ej. Ingeniero DevSecOps)"
              className="h-10 px-3 rounded-lg bg-[#0B0F14] border border-white/12 text-sm text-[#F8FAFC] placeholder:text-[#64748B] focus:outline-none focus:border-[#E5A00D]"
            />
            <input
              type="text"
              value={newSpecialty}
              onChange={(e) => setNewSpecialty(e.target.value)}
              placeholder="Especialidad (ej. Kubernetes y CI/CD)"
              className="h-10 px-3 rounded-lg bg-[#0B0F14] border border-white/12 text-sm text-[#F8FAFC] placeholder:text-[#64748B] focus:outline-none focus:border-[#E5A00D]"
            />
            <select
              value={newThinking}
              onChange={(e) => setNewThinking(e.target.value as 'low' | 'medium' | 'high')}
              className="h-10 px-3 rounded-lg bg-[#0B0F14] border border-white/12 text-sm text-[#E6EDF3] focus:outline-none focus:border-[#E5A00D]"
            >
              <option value="low">Razonamiento rápido (low)</option>
              <option value="medium">Razonamiento equilibrado (medium)</option>
              <option value="high">Razonamiento profundo (high)</option>
            </select>
          </div>
          <textarea
            rows={3}
            value={newPrompt}
            onChange={(e) => setNewPrompt(e.target.value)}
            placeholder="Instrucciones de sistema: define criterios técnicos, formato de respuesta y nivel de rigor."
            className="w-full p-3 rounded-lg bg-[#0B0F14] border border-white/12 text-sm text-[#F8FAFC] placeholder:text-[#64748B] focus:outline-none focus:border-[#E5A00D]"
          />
          <div className="flex justify-end">
            <button
              type="button"
              onClick={handleCreateAgent}
              className="h-9 px-4 rounded-lg bg-[#D97706] hover:bg-[#E5A00D] text-[#0B0F14] text-xs font-semibold cursor-pointer"
            >
              Guardar en bóveda .panal
            </button>
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-4 space-y-2.5">
          {config.agents.map((agent) => {
            const active = selectedAgent?.id === agent.id;
            return (
              <div
                key={agent.id}
                onClick={() => setSelectedId(agent.id)}
                className={`p-4 rounded-xl border transition-colors cursor-pointer ${
                  active
                    ? 'bg-[#D97706]/12 border-[#D97706]/40'
                    : 'bg-[#11161D] border-white/8 hover:bg-white/[0.04]'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <h3 className="font-display text-sm font-semibold text-[#F8FAFC] truncate">
                      {agent.name}
                    </h3>
                    <p className="text-xs text-[#8B949E] mt-0.5">
                      {agent.specialty} · Nivel {agent.thinkingLevel}
                    </p>
                  </div>
                  {config.agents.length > 1 && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleDeleteAgent(agent.id);
                      }}
                      title="Eliminar agente"
                      className="text-[#6E7681] hover:text-[#F85149] cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
                <p className="text-xs text-[#94A3B8] mt-2 line-clamp-2">{agent.systemPrompt}</p>
              </div>
            );
          })}
        </div>

        <div className="lg:col-span-8 space-y-5">
          <div className="rounded-xl bg-[#11161D] border border-white/10 p-5 space-y-4">
            <div className="flex items-center justify-between">
              <span className="text-sm font-medium text-[#F8FAFC]">
                Ejecutar: {selectedAgent?.name}
              </span>
              <label className="inline-flex items-center gap-2 text-xs text-[#94A3B8] cursor-pointer">
                <input
                  type="checkbox"
                  checked={includeEditorCode}
                  onChange={(e) => setIncludeEditorCode(e.target.checked)}
                  className="accent-[#D97706]"
                />
                <span>Adjuntar código del editor</span>
              </label>
            </div>

            <textarea
              rows={3}
              value={goal}
              onChange={(e) => setGoal(e.target.value)}
              placeholder="Ej: Revisa posibles condiciones de carrera, propone mejoras concretas y entrega el código corregido."
              className="w-full p-3 rounded-lg bg-[#0B0F14] border border-white/12 text-sm text-[#F8FAFC] placeholder:text-[#64748B] focus:outline-none focus:border-[#E5A00D]"
            />

            {error && <p className="text-sm text-[#FFA198]">{error}</p>}

            <div className="flex justify-end">
              <button
                type="button"
                onClick={handleRunAgent}
                disabled={running || !selectedAgent}
                className="h-10 px-5 rounded-lg bg-[#D97706] hover:bg-[#E5A00D] disabled:opacity-55 text-[#0B0F14] text-sm font-semibold inline-flex items-center gap-2 cursor-pointer"
              >
                <Play className="w-4 h-4" />
                <span>{running ? 'Ejecutando agente...' : 'Ejecutar agente'}</span>
              </button>
            </div>
          </div>

          {output ? (
            <div className="rounded-xl bg-[#0D1117] border border-white/10 p-6 space-y-4">
              <div className="flex items-center justify-between pb-3 border-b border-white/8">
                <span className="text-xs font-medium text-[#3FB950]">
                  Respuesta archivada automáticamente en .panal/mensajes.dat
                </span>
                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={async () => {
                      try {
                        await navigator.clipboard.writeText(output);
                        setCopied(true);
                        setTimeout(() => setCopied(false), 1600);
                      } catch {
                        // ignore
                      }
                    }}
                    className="inline-flex items-center gap-1 text-xs text-[#94A3B8] hover:text-[#F8FAFC] cursor-pointer"
                  >
                    {copied ? <Check className="w-3.5 h-3.5 text-[#3FB950]" /> : <Copy className="w-3.5 h-3.5" />}
                    <span>{copied ? 'Copiado' : 'Copiar'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const blob = new Blob([output], { type: 'text/markdown;charset=utf-8' });
                      const url = URL.createObjectURL(blob);
                      const a = document.createElement('a');
                      a.href = url;
                      a.download = `${(selectedAgent?.name || 'agente').toLowerCase().replace(/\s+/g, '-')}.md`;
                      document.body.appendChild(a);
                      a.click();
                      a.remove();
                      URL.revokeObjectURL(url);
                    }}
                    className="inline-flex items-center gap-1 text-xs font-medium text-[#38BDF8] hover:text-[#7DD3FC] cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Descargar .md</span>
                  </button>
                </div>
              </div>
              <MarkdownBlock content={output} />
            </div>
          ) : (
            <div className="py-12 text-center rounded-xl border border-dashed border-white/12">
              <Bot className="w-8 h-8 text-[#475569] mx-auto mb-3" />
              <p className="text-sm text-[#94A3B8]">
                La salida del agente aparecerá aquí y también se archivará cifrada en <code className="font-mono text-[#FDE68A]">.panal/mensajes.dat</code>.
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
