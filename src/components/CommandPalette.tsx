import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Bot,
  Code2,
  FileText,
  Layers,
  Package,
  Search,
  ShieldCheck,
  Terminal,
  Workflow,
} from 'lucide-react';
import type { DevViewId } from '../types';

export interface PaletteAction {
  id: string;
  label: string;
  group: string;
  hint?: string;
  icon: typeof Code2;
  run: () => void;
}

interface CommandPaletteProps {
  open: boolean;
  onClose: () => void;
  onNavigateDev: (view: DevViewId) => void;
  onOpenPanalcore?: () => void;
  onToggleTerminal: () => void;
  onQuickCli: (cmd: string) => void;
}

export function CommandPalette({
  open,
  onClose,
  onNavigateDev,
  onOpenPanalcore,
  onToggleTerminal,
  onQuickCli,
}: CommandPaletteProps) {
  const [query, setQuery] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);

  const actions = useMemo<PaletteAction[]>(
    () => [
      { id: 'nav-studio', label: 'Estudio de código y optimizador', group: 'app-programacion', icon: Code2, run: () => onNavigateDev('studio') },
      { id: 'nav-arch', label: 'Arquitectura de software', group: 'app-programacion', icon: Layers, run: () => onNavigateDev('architect') },
      { id: 'nav-agents', label: 'Agentes conectados (.panal/agentes.dat)', group: 'app-programacion', icon: Bot, run: () => onNavigateDev('dev-agents') },
      { id: 'nav-auto', label: 'Automatizaciones', group: 'app-programacion', icon: Workflow, run: () => onNavigateDev('automation') },
      { id: 'nav-docs', label: 'Documentación técnica', group: 'app-programacion', icon: FileText, run: () => onNavigateDev('docs') },
      ...(onOpenPanalcore
        ? [{ id: 'switch-core', label: 'Cambiar a Panalcore (núcleo .panal)', group: 'Ecosistema', icon: ShieldCheck, run: onOpenPanalcore }]
        : []),
      { id: 'cli-status', label: 'Ejecutar panal status (integridad GCM)', group: 'Comandos', hint: 'CLI', icon: Terminal, run: () => onQuickCli('panal status') },
      { id: 'cli-ls', label: 'Ejecutar panal ls (listar archivos .dat)', group: 'Comandos', hint: 'CLI', icon: Terminal, run: () => onQuickCli('panal ls') },
      { id: 'cli-toggle', label: 'Mostrar u ocultar Terminal CLI', group: 'Comandos', hint: 'Ctrl+J', icon: Terminal, run: onToggleTerminal },
    ],
    [onNavigateDev, onOpenPanalcore, onQuickCli, onToggleTerminal]
  );

  useEffect(() => {
    if (open) {
      setQuery('');
      setTimeout(() => inputRef.current?.focus(), 20);
    }
  }, [open]);

  if (!open) return null;

  const filtered = actions.filter((a) =>
    `${a.label} ${a.group}`.toLowerCase().includes(query.trim().toLowerCase())
  );

  return (
    <div
      className="fixed inset-0 z-50 bg-black/65 backdrop-blur-[2px] flex items-start justify-center pt-[12vh] px-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-[560px] rounded-xl bg-[#11161D] border border-white/12 shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-3 px-4 py-3.5 border-b border-white/8">
          <Search className="w-4 h-4 text-[#8B949E] shrink-0" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') onClose();
              if (e.key === 'Enter' && filtered.length > 0) {
                filtered[0].run();
                onClose();
              }
            }}
            placeholder="Buscar herramienta de app-programacion o comando..."
            className="flex-1 bg-transparent text-sm text-[#F8FAFC] placeholder:text-[#64748B] focus:outline-none"
          />
          <span className="font-mono text-[11px] text-[#6E7681]">Esc</span>
        </div>

        <div className="max-h-[380px] overflow-y-auto p-2">
          {filtered.length === 0 ? (
            <p className="py-8 text-center text-sm text-[#8B949E]">
              Sin coincidencias para "{query}".
            </p>
          ) : (
            filtered.map((item) => {
              const Icon = item.icon;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    item.run();
                    onClose();
                  }}
                  className="w-full flex items-center justify-between gap-3 px-3 py-2.5 rounded-lg text-left hover:bg-white/[0.06] transition-colors cursor-pointer"
                >
                  <span className="flex items-center gap-3 min-w-0">
                    <Icon className="w-4 h-4 text-[#94A3B8] shrink-0" />
                    <span className="text-[13.5px] text-[#E6EDF3] truncate">{item.label}</span>
                  </span>
                  <span className="text-[11px] text-[#6E7681] shrink-0">
                    {item.hint || item.group}
                  </span>
                </button>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
