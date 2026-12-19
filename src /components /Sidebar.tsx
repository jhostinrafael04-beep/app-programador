import {
  Bot,
  Code2,
  FileText,
  Layers,
  Terminal,
  Workflow,
} from 'lucide-react';
import type { UserSummary } from '../types';

export type AppViewId = 'studio' | 'architect' | 'agents' | 'automation' | 'docs';

interface SidebarProps {
  activeView: AppViewId;
  onSelectView: (view: AppViewId) => void;
  user: UserSummary;
  agentCount: number;
  automationCount: number;
  terminalOpen: boolean;
  onToggleTerminal: () => void;
}

const MODULES: Array<{ id: AppViewId; label: string; icon: typeof Code2 }> = [
  { id: 'studio', label: 'Estudio de código', icon: Code2 },
  { id: 'architect', label: 'Arquitectura', icon: Layers },
  { id: 'agents', label: 'Agentes (.panal)', icon: Bot },
  { id: 'automation', label: 'Automatizaciones', icon: Workflow },
  { id: 'docs', label: 'Documentación', icon: FileText },
];

export function Sidebar({
  activeView,
  onSelectView,
  user,
  agentCount,
  automationCount,
  terminalOpen,
  onToggleTerminal,
}: SidebarProps) {
  return (
    <aside className="w-[248px] shrink-0 bg-[#0D131A] border-r border-white/8 flex flex-col justify-between h-full">
      <div className="p-4">
        <div className="flex items-center gap-2.5 px-2.5 py-2 mb-6">
          <svg width="24" height="24" viewBox="0 0 28 28" fill="none" aria-hidden="true">
            <rect
              x="3"
              y="3"
              width="22"
              height="22"
              rx="6"
              stroke="#38BDF8"
              strokeWidth="2"
              fill="rgba(56, 189, 248, 0.12)"
            />
            <path
              d="M11 10L7 14L11 18M17 10L21 14L17 18"
              stroke="#38BDF8"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
          <span className="font-display text-[17px] font-bold tracking-tight text-[#F8FAFC] whitespace-nowrap">
            app-programacion
          </span>
        </div>

        <nav className="space-y-1" aria-label="Herramientas de app-programacion">
          {MODULES.map(({ id, label, icon: Icon }) => {
            const active = activeView === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => onSelectView(id)}
                className={`w-full flex items-center gap-2.5 px-3 py-2.5 rounded-lg text-[13.5px] font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  active
                    ? 'bg-[#38BDF8]/15 text-[#BAE6FD]'
                    : 'text-[#94A3B8] hover:text-[#E6EDF3] hover:bg-white/[0.04]'
                }`}
              >
                <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-[#38BDF8]' : 'text-[#6E7681]'}`} />
                <span className="truncate">{label}</span>
              </button>
            );
          })}
        </nav>

        <div className="mt-5 pt-4 border-t border-white/8">
          <button
            type="button"
            onClick={onToggleTerminal}
            className={`w-full flex items-center justify-between px-3 py-2 rounded-lg text-[13.5px] font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              terminalOpen
                ? 'bg-white/[0.08] text-[#F8FAFC]'
                : 'text-[#94A3B8] hover:text-[#E6EDF3] hover:bg-white/[0.04]'
            }`}
          >
            <span className="flex items-center gap-2.5">
              <Terminal className="w-4 h-4 text-[#6E7681]" />
              <span>Terminal CLI</span>
            </span>
            <span className="font-mono text-[11px] text-[#6E7681]">Ctrl+J</span>
          </button>
        </div>
      </div>

      <div className="p-4 border-t border-white/8 shrink-0">
        <div className="px-2 space-y-1">
          <p className="text-xs text-[#8B949E]">
            Puente: <code className="font-mono text-[#FDE68A]">.panal/</code>
          </p>
          <p className="text-[13px] font-medium text-[#E6EDF3] truncate">{user.fullName}</p>
          <p className="text-[11px] text-[#6E7681] tabular-nums">
            {agentCount} agente(s) · {automationCount} flujo(s)
          </p>
        </div>
      </div>
    </aside>
  );
}
