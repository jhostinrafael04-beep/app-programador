import { useState } from 'react';
import { Archive, Download, Layers } from 'lucide-react';
import { postVaultMessageApi, suggestArchitectureApi } from '../api';
import { MarkdownBlock } from './MarkdownBlock';

const PRESETS = [
  {
    label: 'SaaS multi-tenant escalable',
    problem: 'Plataforma SaaS multi-tenant con aislamiento estricto de datos, facturación por uso y auditoría inmutable.',
    constraints: '50,000 usuarios activos, latencia p99 < 180ms, cumplimiento de privacidad y despliegue continuo.',
  },
  {
    label: 'Motor de pagos en tiempo real',
    problem: 'Sistema transaccional de pagos y libro mayor de doble entrada con prevención de duplicados.',
    constraints: 'Consistencia fuerte, idempotencia total, tolerancia a caídas de proveedores externos.',
  },
  {
    label: 'Orquestador de agentes IA',
    problem: 'Plataforma que coordina múltiples agentes autónomos con memoria cifrada, límites de cuota y trazabilidad.',
    constraints: 'Ejecución asíncrona, aislamiento por sandbox, bajo costo de tokens y auditoría completa.',
  },
];

export function ArchitectView({ onActivity }: { onActivity: (msg: string) => void }) {
  const [problem, setProblem] = useState('');
  const [constraints, setConstraints] = useState('');
  const [loading, setLoading] = useState(false);
  const [markdown, setMarkdown] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [archiving, setArchiving] = useState(false);

  const handleAnalyze = async () => {
    if (!problem.trim()) {
      setError('Describe el problema o sistema a diseñar.');
      return;
    }
    setError(null);
    setLoading(true);
    try {
      const res = await suggestArchitectureApi(problem.trim(), constraints.trim());
      setMarkdown(res.markdown);
      onActivity('Dictamen de arquitectura generado y registrado en .panal/historial.dat.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo consultar al arquitecto.');
    } finally {
      setLoading(false);
    }
  };

  const downloadReport = () => {
    const blob = new Blob([markdown], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'arquitectura-panal.md';
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  const handleArchive = async () => {
    if (!markdown) return;
    setArchiving(true);
    setNotice(null);
    setError(null);
    try {
      await postVaultMessageApi(`Arquitectura: ${problem.trim().slice(0, 60)}`, markdown);
      setNotice('Propuesta archivada y cifrada en .panal/mensajes.dat.');
      onActivity('Propuesta de arquitectura guardada en Panalcore (.panal/mensajes.dat).');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo archivar en .panal/mensajes.dat.');
    } finally {
      setArchiving(false);
    }
  };

  return (
    <div className="p-6 lg:p-8 space-y-6 max-w-[1200px]">
      <div className="pb-5 border-b border-white/8">
        <h1 className="font-display text-2xl font-semibold text-[#F8FAFC]">
          Arquitectura de software
        </h1>
        <p className="text-sm text-[#94A3B8] mt-1">
          Obtén recomendaciones de nivel principal con patrones, diagramas, seguridad y matriz de trade-offs.
        </p>
      </div>

      <div className="rounded-xl bg-[#11161D] border border-white/10 p-5 space-y-4">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs text-[#8B949E] mr-1">Escenarios rápidos:</span>
          {PRESETS.map((p) => (
            <button
              key={p.label}
              type="button"
              onClick={() => {
                setProblem(p.problem);
                setConstraints(p.constraints);
              }}
              className="px-3 py-1 rounded-md border border-white/10 text-xs text-[#CBD5E1] hover:bg-white/[0.06] cursor-pointer whitespace-nowrap"
            >
              {p.label}
            </button>
          ))}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-medium text-[#CBD5E1] mb-1.5">
              Sistema o reto arquitectónico
            </label>
            <textarea
              rows={4}
              value={problem}
              onChange={(e) => setProblem(e.target.value)}
              placeholder="Ej: Necesito migrar un monolito de comercio electrónico a módulos desacoplados sin interrumpir operaciones."
              className="w-full p-3 rounded-lg bg-[#0B0F14] border border-white/12 text-sm text-[#F8FAFC] placeholder:text-[#64748B] focus:outline-none focus:border-[#E5A00D]"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-[#CBD5E1] mb-1.5">
              Restricciones, tráfico y seguridad
            </label>
            <textarea
              rows={4}
              value={constraints}
              onChange={(e) => setConstraints(e.target.value)}
              placeholder="Ej: Equipo de 4 ingenieros, presupuesto moderado, alta disponibilidad y cifrado en reposo."
              className="w-full p-3 rounded-lg bg-[#0B0F14] border border-white/12 text-sm text-[#F8FAFC] placeholder:text-[#64748B] focus:outline-none focus:border-[#E5A00D]"
            />
          </div>
        </div>

        <div className="flex items-center justify-between gap-4">
          {error ? <p className="text-sm text-[#FFA198]">{error}</p> : <span />}
          <button
            type="button"
            onClick={handleAnalyze}
            disabled={loading}
            className="h-10 px-5 rounded-lg bg-[#D97706] hover:bg-[#E5A00D] disabled:opacity-55 text-[#0B0F14] text-sm font-semibold inline-flex items-center gap-2 cursor-pointer whitespace-nowrap"
          >
            <Layers className="w-4 h-4" />
            <span>{loading ? 'Analizando arquitectura...' : 'Diseñar arquitectura'}</span>
          </button>
        </div>
      </div>

      {notice && (
        <div className="p-3 rounded-lg border border-[#3FB950]/40 bg-[#3FB950]/10 text-xs text-[#7EE787]">
          {notice}
        </div>
      )}

      {markdown ? (
        <div className="rounded-xl bg-[#0D1117] border border-white/10 p-6">
          <div className="flex flex-wrap items-center justify-between gap-3 pb-4 mb-4 border-b border-white/8">
            <h2 className="font-display text-lg font-semibold text-[#F8FAFC]">
              Propuesta técnica recomendada
            </h2>
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={handleArchive}
                disabled={archiving}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-[#FDE68A] hover:text-[#E5A00D] disabled:opacity-50 cursor-pointer"
              >
                <Archive className="w-3.5 h-3.5" />
                <span>Archivar en .panal</span>
              </button>
              <button
                type="button"
                onClick={downloadReport}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-[#38BDF8] hover:text-[#7DD3FC] cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Exportar Markdown</span>
              </button>
            </div>
          </div>
          <MarkdownBlock content={markdown} />
        </div>
      ) : (
        <div className="py-14 text-center rounded-xl border border-dashed border-white/12">
          <Layers className="w-8 h-8 text-[#475569] mx-auto mb-3" />
          <p className="text-sm text-[#94A3B8]">
            Define tu caso o elige un escenario rápido para generar una propuesta de arquitectura detallada.
          </p>
        </div>
      )}
    </div>
  );
}
