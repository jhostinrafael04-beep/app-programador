import { useState } from 'react';
import { Archive, Check, Copy, Download, FileText } from 'lucide-react';
import { generateDocsApi, postVaultMessageApi } from '../api';
import { MarkdownBlock } from './MarkdownBlock';

interface DocsViewProps {
  activeCode: string;
  activeFileName: string;
  onActivity: (msg: string) => void;
}

const DOC_TYPES = [
  'README completo + guía rápida',
  'Referencia técnica de API y contratos',
  'Architecture Decision Record (ADR)',
  'Documentación inline (TSDoc / JSDoc)',
];

export function DocsView({ activeCode, activeFileName, onActivity }: DocsViewProps) {
  const [projectName, setProjectName] = useState(activeFileName.replace(/\.[^.]+$/, '') || 'modulo-panal');
  const [docType, setDocType] = useState(DOC_TYPES[0]);
  const [sourceCode, setSourceCode] = useState(activeCode);
  const [loading, setLoading] = useState(false);
  const [markdown, setMarkdown] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [archiving, setArchiving] = useState(false);
  const [copied, setCopied] = useState(false);

  const handleGenerate = async () => {
    if (!sourceCode.trim()) {
      setError('Agrega código o descripción para generar la documentación.');
      return;
    }
    setError(null);
    setLoading(true);
    try {
      const res = await generateDocsApi(sourceCode, docType, projectName);
      setMarkdown(res.markdown);
      onActivity(`Documentación (${docType}) generada para "${projectName}".`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo generar la documentación.');
    } finally {
      setLoading(false);
    }
  };

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(markdown);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      // ignore
    }
  };

  const handleDownload = () => {
    const blob = new Blob([markdown], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${projectName || 'documentacion'}.md`;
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
      await postVaultMessageApi(`Docs (${docType}): ${projectName}`, markdown);
      setNotice('Documentación archivada y cifrada en .panal/mensajes.dat.');
      onActivity(`Documentación de "${projectName}" guardada en Panalcore (.panal/mensajes.dat).`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo archivar la documentación.');
    } finally {
      setArchiving(false);
    }
  };

  return (
    <div className="p-6 lg:p-8 space-y-6 max-w-[1320px]">
      <div className="pb-5 border-b border-white/8">
        <h1 className="font-display text-2xl font-semibold text-[#F8FAFC]">
          Generador de documentación
        </h1>
        <p className="text-sm text-[#94A3B8] mt-1">
          Produce README, especificaciones de API, registros ADR y diagramas claros listos para tu repositorio.
        </p>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
        <div className="rounded-xl bg-[#11161D] border border-white/10 p-5 space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-[#CBD5E1] mb-1.5">
                Nombre del módulo
              </label>
              <input
                type="text"
                value={projectName}
                onChange={(e) => setProjectName(e.target.value)}
                className="w-full h-9 px-3 rounded-lg bg-[#0B0F14] border border-white/12 text-xs text-[#F8FAFC] focus:outline-none focus:border-[#E5A00D]"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#CBD5E1] mb-1.5">
                Formato
              </label>
              <select
                value={docType}
                onChange={(e) => setDocType(e.target.value)}
                className="w-full h-9 px-3 rounded-lg bg-[#0B0F14] border border-white/12 text-xs text-[#E6EDF3] focus:outline-none focus:border-[#E5A00D]"
              >
                {DOC_TYPES.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="flex items-center justify-between">
            <span className="text-xs text-[#8B949E]">Código o especificación de entrada</span>
            <button
              type="button"
              onClick={() => setSourceCode(activeCode)}
              className="text-xs text-[#E5A00D] hover:text-[#FDE68A] cursor-pointer"
            >
              Sincronizar con editor
            </button>
          </div>

          <textarea
            rows={14}
            value={sourceCode}
            onChange={(e) => setSourceCode(e.target.value)}
            spellCheck={false}
            className="w-full p-3.5 rounded-lg bg-[#0B0F14] border border-white/12 font-mono text-xs leading-relaxed text-[#E6EDF3] focus:outline-none focus:border-[#E5A00D]"
          />

          {error && <p className="text-sm text-[#FFA198]">{error}</p>}

          <button
            type="button"
            onClick={handleGenerate}
            disabled={loading}
            className="w-full h-10 rounded-lg bg-[#D97706] hover:bg-[#E5A00D] disabled:opacity-55 text-[#0B0F14] text-sm font-semibold inline-flex items-center justify-center gap-2 cursor-pointer"
          >
            <FileText className="w-4 h-4" />
            <span>{loading ? 'Redactando documentación...' : 'Generar documentación Markdown'}</span>
          </button>
        </div>

        <div className="rounded-xl bg-[#0D1117] border border-white/10 p-5 flex flex-col min-h-[480px]">
          <div className="flex items-center justify-between pb-3 mb-4 border-b border-white/8">
            <span className="text-xs font-medium text-[#CBD5E1]">Vista previa</span>
            {markdown && (
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={handleArchive}
                  disabled={archiving}
                  className="inline-flex items-center gap-1 text-xs text-[#FDE68A] hover:text-[#E5A00D] disabled:opacity-50 cursor-pointer"
                >
                  <Archive className="w-3.5 h-3.5" />
                  <span>Archivar .panal</span>
                </button>
                <button
                  type="button"
                  onClick={handleCopy}
                  className="inline-flex items-center gap-1 text-xs text-[#94A3B8] hover:text-[#F8FAFC] cursor-pointer"
                >
                  {copied ? <Check className="w-3.5 h-3.5 text-[#3FB950]" /> : <Copy className="w-3.5 h-3.5" />}
                  <span>{copied ? 'Copiado' : 'Copiar'}</span>
                </button>
                <button
                  type="button"
                  onClick={handleDownload}
                  className="inline-flex items-center gap-1 text-xs font-medium text-[#38BDF8] hover:text-[#7DD3FC] cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Descargar .md</span>
                </button>
              </div>
            )}
          </div>

          {notice && (
            <div className="mb-3 p-2.5 rounded-lg border border-[#3FB950]/40 bg-[#3FB950]/10 text-xs text-[#7EE787]">
              {notice}
            </div>
          )}

          {markdown ? (
            <div className="flex-1 overflow-y-auto max-h-[540px] pr-1">
              <MarkdownBlock content={markdown} />
            </div>
          ) : (
            <div className="flex-1 flex flex-col items-center justify-center text-center p-8">
              <FileText className="w-8 h-8 text-[#475569] mb-3" />
              <p className="text-sm text-[#94A3B8]">
                Genera documentación técnica estructurada a partir del código de la izquierda.
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
