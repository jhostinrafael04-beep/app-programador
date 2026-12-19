import { useState, type ReactNode } from 'react';
import { Check, Copy } from 'lucide-react';

interface MarkdownBlockProps {
  content: string;
  className?: string;
}

function renderInline(text: string): ReactNode[] {
  const tokens: ReactNode[] = [];
  const regex = /(`[^`]+`|\*\*[^*]+\*\*|\*[^*]+\*)/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let key = 0;

  while ((match = regex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      tokens.push(text.slice(lastIndex, match.index));
    }
    const raw = match[0];
    if (raw.startsWith('`') && raw.endsWith('`')) {
      tokens.push(
        <code
          key={key++}
          className="font-mono text-[13px] px-1.5 py-0.5 rounded bg-[#1C2430] text-[#FDE68A] border border-white/8"
        >
          {raw.slice(1, -1)}
        </code>
      );
    } else if (raw.startsWith('**') && raw.endsWith('**')) {
      tokens.push(
        <strong key={key++} className="font-semibold text-[#F1F5F9]">
          {raw.slice(2, -2)}
        </strong>
      );
    } else if (raw.startsWith('*') && raw.endsWith('*')) {
      tokens.push(
        <em key={key++} className="italic text-[#CBD5E1]">
          {raw.slice(1, -1)}
        </em>
      );
    }
    lastIndex = regex.lastIndex;
  }

  if (lastIndex < text.length) {
    tokens.push(text.slice(lastIndex));
  }
  return tokens;
}

function CodeFence({ language, code }: { language: string; code: string }) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // clipboard unavailable
    }
  };

  return (
    <div className="my-4 rounded-lg border border-white/10 bg-[#0D1117] overflow-hidden">
      <div className="flex items-center justify-between px-4 py-2 border-b border-white/8 bg-[#131922]">
        <span className="font-mono text-xs text-[#8B949E]">
          {language || 'código'}
        </span>
        <button
          type="button"
          onClick={handleCopy}
          className="flex items-center gap-1.5 text-xs text-[#8B949E] hover:text-[#E6EDF3] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          {copied ? <Check className="w-3.5 h-3.5 text-[#3FB950]" /> : <Copy className="w-3.5 h-3.5" />}
          <span>{copied ? 'Copiado' : 'Copiar'}</span>
        </button>
      </div>
      <pre className="p-4 overflow-x-auto text-[13px] leading-relaxed font-mono text-[#E6EDF3]">
        <code>{code}</code>
      </pre>
    </div>
  );
}

export function MarkdownBlock({ content, className = '' }: MarkdownBlockProps) {
  const lines = content.split('\n');
  const elements: ReactNode[] = [];
  let i = 0;
  let key = 0;

  while (i < lines.length) {
    const line = lines[i];

    // Fenced code block
    if (line.trimStart().startsWith('```')) {
      const lang = line.trimStart().slice(3).trim();
      const codeLines: string[] = [];
      i++;
      while (i < lines.length && !lines[i].trimStart().startsWith('```')) {
        codeLines.push(lines[i]);
        i++;
      }
      i++; // skip closing fence
      elements.push(<CodeFence key={key++} language={lang} code={codeLines.join('\n')} />);
      continue;
    }

    // Markdown table
    if (line.includes('|') && i + 1 < lines.length && /^\s*\|?[\s:-]+\|/.test(lines[i + 1])) {
      const headerCells = line
        .split('|')
        .map((c) => c.trim())
        .filter((c) => c.length > 0);
      i += 2; // skip separator row
      const rows: string[][] = [];
      while (i < lines.length && lines[i].includes('|') && lines[i].trim() !== '') {
        const rowCells = lines[i]
          .split('|')
          .map((c) => c.trim())
          .filter((_, idx, arr) => {
            if (lines[i].trim().startsWith('|') && idx === 0 && arr[0] === '') return false;
            if (lines[i].trim().endsWith('|') && idx === arr.length - 1 && arr[arr.length - 1] === '') return false;
            return true;
          });
        if (rowCells.length > 0) rows.push(rowCells);
        i++;
      }
      elements.push(
        <div key={key++} className="my-4 overflow-x-auto rounded-lg border border-white/10">
          <table className="w-full text-left border-collapse text-sm">
            <thead className="bg-[#161D26] border-b border-white/10">
              <tr>
                {headerCells.map((h, idx) => (
                  <th key={idx} className="px-4 py-2.5 font-medium text-[#E6EDF3]">
                    {renderInline(h)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-white/8">
              {rows.map((r, rIdx) => (
                <tr key={rIdx} className="hover:bg-white/[0.02]">
                  {r.map((cell, cIdx) => (
                    <td key={cIdx} className="px-4 py-2.5 text-[#CBD5E1] align-top">
                      {renderInline(cell)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
      continue;
    }

    // Headings
    if (line.startsWith('### ')) {
      elements.push(
        <h4 key={key++} className="font-display text-base font-semibold text-[#F1F5F9] mt-5 mb-2">
          {renderInline(line.slice(4))}
        </h4>
      );
      i++;
      continue;
    }
    if (line.startsWith('## ')) {
      elements.push(
        <h3 key={key++} className="font-display text-lg font-semibold text-[#F8FAFC] mt-6 mb-2.5 pb-1.5 border-b border-white/8">
          {renderInline(line.slice(3))}
        </h3>
      );
      i++;
      continue;
    }
    if (line.startsWith('# ')) {
      elements.push(
        <h2 key={key++} className="font-display text-xl font-bold text-[#F8FAFC] mt-4 mb-3">
          {renderInline(line.slice(2))}
        </h2>
      );
      i++;
      continue;
    }

    // Unordered list
    if (/^\s*[-*]\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*[-*]\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*[-*]\s+/, ''));
        i++;
      }
      elements.push(
        <ul key={key++} className="my-2.5 space-y-1.5 pl-5 list-disc marker:text-[#D97706] text-[#CBD5E1] text-[14px] leading-relaxed">
          {items.map((item, idx) => (
            <li key={idx}>{renderInline(item)}</li>
          ))}
        </ul>
      );
      continue;
    }

    // Ordered list
    if (/^\s*\d+\.\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*\d+\.\s+/, ''));
        i++;
      }
      elements.push(
        <ol key={key++} className="my-2.5 space-y-1.5 pl-5 list-decimal marker:text-[#E5A00D] text-[#CBD5E1] text-[14px] leading-relaxed">
          {items.map((item, idx) => (
            <li key={idx}>{renderInline(item)}</li>
          ))}
        </ol>
      );
      continue;
    }

    // Empty line
    if (line.trim() === '') {
      i++;
      continue;
    }

    // Horizontal rule
    if (/^---+$/.test(line.trim())) {
      elements.push(<hr key={key++} className="my-5 border-white/10" />);
      i++;
      continue;
    }

    // Paragraph
    elements.push(
      <p key={key++} className="my-2 text-[14px] leading-relaxed text-[#CBD5E1]">
        {renderInline(line)}
      </p>
    );
    i++;
  }

  return <div className={`min-w-0 break-words ${className}`}>{elements}</div>;
}
