import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ChevronRight, Trash2, X } from 'lucide-react';
import type { CliEntry } from '../types';

interface CommandTerminalProps {
  open: boolean;
  entries: CliEntry[];
  busy: boolean;
  onExecute: (command: string) => void;
  onClear: () => void;
  onClose: () => void;
}

const SUGGESTIONS = [
  'help',
  'panal status',
  'panal ls',
  'panal cat identidad.dat',
  'panal cat certificado.dat --raw',
  'panal opt',
  'panal doc',
  'panal exe',
];

export function CommandTerminal({
  open,
  entries,
  busy,
  onExecute,
  onClear,
  onClose,
}: CommandTerminalProps) {
  const [input, setInput] = useState('');
  const [history, setHistory] = useState<string[]>([]);
  const [historyIdx, setHistoryIdx] = useState(-1);
  const bottomRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open) {
      setTimeout(() => inputRef.current?.focus(), 40);
      bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [open, entries.length]);

  if (!open) return null;

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    const cmd = input.trim();
    if (!cmd || busy) return;
    setHistory((prev) => [cmd, ...prev.slice(0, 30)]);
    setHistoryIdx(-1);
    setInput('');
    onExecute(cmd);
  };

  return (
    <section
      aria-label="Interfaz de comandos Panal"
      className="h-[268px] shrink-0 bg-[#0A0E13] border-t border-white/10 flex flex-col"
    >
      <div className="flex items-center justify-between px-4 py-2 border-b border-white/8 bg-[#0F141B]">
        <div className="flex items-center gap-3 text-xs text-[#94A3B8] min-w-0">
          <span className="font-medium text-[#E6EDF3] whitespace-nowrap">Terminal app-programacion</span>
          <span aria-hidden="true">·</span>
          <span className="truncate font-mono text-[11px] text-[#6E7681]">
            help · panal status · panal ls · panal cat &lt;archivo.dat&gt; · panal opt · panal arch &lt;tema&gt;
          </span>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={onClear}
            title="Limpiar salida"
            className="p-1 rounded text-[#8B949E] hover:text-[#E6EDF3] hover:bg-white/5 cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={onClose}
            title="Ocultar terminal"
            className="p-1 rounded text-[#8B949E] hover:text-[#E6EDF3] hover:bg-white/5 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto px-4 py-3 font-mono text-[12.5px] leading-relaxed space-y-2">
        {entries.map((entry) => (
          <div key={entry.id} className="whitespace-pre-wrap break-words">
            {entry.kind === 'command' && (
              <div className="flex items-start gap-1.5 text-[#FDE68A]">
                <span className="text-[#38BDF8] shrink-0">panal-dev&gt;</span>
                <span>{entry.text}</span>
              </div>
            )}
            {entry.kind === 'output' && (
              <div className="text-[#CBD5E1] pl-2">{entry.text}</div>
            )}
            {entry.kind === 'info' && (
              <div className="text-[#94A3B8] pl-2">{entry.text}</div>
            )}
            {entry.kind === 'error' && (
              <div className="text-[#FFA198] pl-2">{entry.text}</div>
            )}
          </div>
        ))}
        {busy && (
          <div className="text-[#94A3B8] pl-2">Ejecutando comando...</div>
        )}
        <div ref={bottomRef} />
      </div>

      <div className="px-4 py-2 border-t border-white/8 bg-[#0D1117]">
        <form onSubmit={handleSubmit} className="flex items-center gap-2">
          <ChevronRight className="w-4 h-4 text-[#E5A00D] shrink-0" />
          <input
            ref={inputRef}
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'ArrowUp' && history.length > 0) {
                e.preventDefault();
                const next = Math.min(history.length - 1, historyIdx + 1);
                setHistoryIdx(next);
                setInput(history[next]);
              } else if (e.key === 'ArrowDown') {
                e.preventDefault();
                const next = Math.max(-1, historyIdx - 1);
                setHistoryIdx(next);
                setInput(next === -1 ? '' : history[next]);
              }
            }}
            placeholder="Escribe un comando (ej: panal status, panal arch microservicios, help)..."
            className="flex-1 bg-transparent font-mono text-[13px] text-[#F8FAFC] placeholder:text-[#64748B] focus:outline-none"
          />
          <button
            type="submit"
            disabled={busy || !input.trim()}
            className="px-3 py-1 rounded bg-[#D97706] hover:bg-[#E5A00D] disabled:opacity-40 text-[#0B0F14] text-xs font-semibold cursor-pointer whitespace-nowrap shrink-0"
          >
            Ejecutar
          </button>
        </form>
        <div className="mt-1.5 flex items-center gap-3 overflow-x-auto text-[11px] font-mono text-[#6E7681]">
          {SUGGESTIONS.map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => {
                setInput(s);
                inputRef.current?.focus();
              }}
              className="hover:text-[#FDE68A] whitespace-nowrap shrink-0 cursor-pointer"
            >
              {s}
            </button>
          ))}
        </div>
      </div>
    </section>
  );
}
