import { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  UploadCloud,
  File as FileIcon,
  X,
  Download,
  CheckCircle2,
  RotateCcw,
  AlertCircle,
  Loader2,
} from 'lucide-react';

const MAX_FILE_SIZE_MB = 20;
const MAX_FILE_SIZE_BYTES = MAX_FILE_SIZE_MB * 1024 * 1024;

const API_ENDPOINTS = {
  'word-to-pdf': { url: '/api/word-to-pdf', ext: 'pdf' },
  'pdf-to-word': { url: '/api/pdf-to-word', ext: 'docx' },
};

function formatBytes(bytes) {
  if (!bytes) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function extractFilenameFromDisposition(disposition, fallbackName) {
  if (!disposition) return fallbackName;

  const utf8Match = disposition.match(/filename\*\s*=\s*UTF-8''([^;]+)/i);
  if (utf8Match?.[1]) {
    try {
      return decodeURIComponent(utf8Match[1].trim().replace(/^"|"$/g, ''));
    } catch {
      return fallbackName;
    }
  }

  const asciiMatch = disposition.match(/filename\s*=\s*"?([^";]+)"?/i);
  return asciiMatch?.[1] ? asciiMatch[1].trim() : fallbackName;
}

function triggerBrowserDownload(url, filename) {
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
}

async function parseErrorMessage(response) {
  const fallback = `Conversion failed (HTTP ${response.status}). Please try again.`;
  const contentType = response.headers.get('content-type') || '';

  try {
    if (contentType.includes('application/json')) {
      const data = await response.json();
      if (typeof data?.detail === 'string' && data.detail.trim()) {
        return data.detail;
      }
      return fallback;
    }
    const text = (await response.text()).trim();
    return text ? text.slice(0, 300) : fallback;
  } catch {
    return fallback;
  }
}

export default function ToolWorkspace({ tool, onBack }) {
  const Icon = tool.icon;
  const inputRef = useRef(null);
  const timerRef = useRef(null);
  const downloadUrlRef = useRef(null);

  const [file, setFile] = useState(null);
  const [isDragging, setIsDragging] = useState(false);
  const [error, setError] = useState('');

  // idle | processing | done
  const [status, setStatus] = useState('idle');
  const [statusText, setStatusText] = useState('');
  const [progress, setProgress] = useState(0);
  const [result, setResult] = useState(null);

  useEffect(() => {
    downloadUrlRef.current = result?.downloadUrl || null;
  }, [result]);

  useEffect(() => {
    if (timerRef.current) clearInterval(timerRef.current);
    setFile(null);
    setIsDragging(false);
    setError('');
    setStatus('idle');
    setStatusText('');
    setProgress(0);
    setResult((prev) => {
      if (prev?.downloadUrl) URL.revokeObjectURL(prev.downloadUrl);
      return null;
    });
  }, [tool.id]);

  useEffect(() => {
    return () => {
      if (timerRef.current) clearInterval(timerRef.current);
      if (downloadUrlRef.current) URL.revokeObjectURL(downloadUrlRef.current);
    };
  }, []);

  const validateAndSetFile = (selectedFile) => {
    if (!selectedFile) return;
    const lowerName = selectedFile.name.toLowerCase();
    const matchesExt = tool.extensions.some((ext) => lowerName.endsWith(ext));

    if (!matchesExt) {
      setError(`Unsupported file type. Please upload ${tool.formatsLabel}.`);
      return;
    }
    if (selectedFile.size === 0) {
      setError('The selected file is empty. Please choose a valid file.');
      return;
    }
    if (selectedFile.size > MAX_FILE_SIZE_BYTES) {
      setError(`File is too large. Maximum allowed size is ${MAX_FILE_SIZE_MB} MB.`);
      return;
    }

    setError('');
    setStatus('idle');
    setStatusText('');
    setProgress(0);
    setResult((prev) => {
      if (prev?.downloadUrl) URL.revokeObjectURL(prev.downloadUrl);
      return null;
    });
    setFile(selectedFile);
  };

  const handleDrop = (e) => {
    e.preventDefault();
    setIsDragging(false);
    validateAndSetFile(e.dataTransfer.files?.[0]);
  };

  const handleClearFile = () => {
    if (timerRef.current) clearInterval(timerRef.current);
    setFile(null);
    setError('');
    setStatus('idle');
    setStatusText('');
    setProgress(0);
    setResult((prev) => {
      if (prev?.downloadUrl) URL.revokeObjectURL(prev.downloadUrl);
      return null;
    });
    if (inputRef.current) inputRef.current.value = '';
  };

  const handleProcess = async () => {
    const apiConfig = API_ENDPOINTS[tool.id];
    if (!file || !apiConfig) return;

    setError('');
    setStatus('processing');
    setProgress(15);
    setStatusText('Uploading file…');

    const startedAt = Date.now();
    timerRef.current = setInterval(() => {
      if (Date.now() - startedAt > 600) {
        setStatusText('Converting document…');
      }
      setProgress((prev) => (prev < 88 ? prev + 4 : prev));
    }, 280);

    try {
      const formData = new FormData();
      formData.append('file', file);

      const response = await fetch(apiConfig.url, {
        method: 'POST',
        body: formData,
      });

      if (!response.ok) {
        const message = await parseErrorMessage(response);
        throw new Error(message);
      }

      const blob = await response.blob();
      const baseName = file.name.replace(/\.[^.]+$/, '') || 'converted';
      const fallbackName = `${baseName}.${apiConfig.ext}`;
      const outputName = extractFilenameFromDisposition(
        response.headers.get('Content-Disposition'),
        fallbackName,
      );
      const downloadUrl = URL.createObjectURL(blob);

      clearInterval(timerRef.current);
      setProgress(100);
      setResult({
        downloadUrl,
        outputName,
        outputSize: blob.size,
      });
      setStatus('done');

      triggerBrowserDownload(downloadUrl, outputName);
    } catch (err) {
      clearInterval(timerRef.current);
      setStatus('idle');
      setStatusText('');
      setProgress(0);
      const isNetworkError =
        err instanceof TypeError && /fetch|network/i.test(err.message);
      setError(
        isNetworkError
          ? 'Could not reach the backend API. Make sure FastAPI is running on port 8000.'
          : err.message || 'Conversion failed. Please try again.',
      );
    }
  };

  return (
    <section className="view-enter mx-auto w-full max-w-2xl px-4 pb-16 pt-6 sm:px-6 sm:pt-8">
      <button
        type="button"
        onClick={onBack}
        className="group mb-5 inline-flex items-center gap-2 rounded-lg border border-[#E2E8F0] bg-[#FFFFFF] px-3.5 py-2 text-sm font-medium text-[#64748B] shadow-sm transition-colors hover:bg-[#F8FAFC] hover:text-[#0F172A] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#2563EB]/40 sm:mb-6"
      >
        <ArrowLeft className="h-4 w-4 transition-transform duration-150 group-hover:-translate-x-0.5" />
        Back to all tools
      </button>

      {/* Clean Tool Heading */}
      <div className="mb-5 flex flex-col gap-3 rounded-2xl border border-[#E2E8F0] bg-[#FFFFFF] p-5 shadow-card sm:mb-6 sm:flex-row sm:items-center sm:gap-4 sm:p-6">
        <span
          style={{ backgroundColor: tool.iconBg, color: tool.accent }}
          className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl sm:h-14 sm:w-14"
        >
          <Icon className="h-6 w-6 sm:h-7 sm:w-7" strokeWidth={2} />
        </span>
        <div className="min-w-0">
          <h1 className="text-xl font-bold tracking-tight text-[#0F172A] sm:text-2xl">
            {tool.name}
          </h1>
          <p className="mt-1 text-sm text-[#64748B]">{tool.description}</p>
        </div>
      </div>

      {/* Minimal Upload / Convert / Download Area */}
      <div className="space-y-4">
        {!file ? (
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragging(true);
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={handleDrop}
            onClick={() => inputRef.current?.click()}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                inputRef.current?.click();
              }
            }}
            style={
              isDragging
                ? { borderColor: tool.accent, backgroundColor: tool.iconBg }
                : undefined
            }
            className="flex min-h-[240px] cursor-pointer flex-col items-center justify-center rounded-2xl border-2 border-dashed border-[#E2E8F0] bg-[#FFFFFF] p-6 text-center shadow-card transition-all duration-150 hover:border-[#64748B]/40 hover:bg-[#F8FAFC] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#2563EB]/40 sm:min-h-[280px] sm:p-10"
          >
            <span
              style={{ backgroundColor: tool.iconBg, color: tool.accent }}
              className="mb-4 flex h-14 w-14 items-center justify-center rounded-2xl"
            >
              <UploadCloud className="h-7 w-7" strokeWidth={1.9} />
            </span>
            <p className="text-base font-semibold text-[#0F172A]">
              Drop your file here, or{' '}
              <span style={{ color: tool.accent }} className="underline underline-offset-2">
                browse
              </span>
            </p>
            <p className="mt-1.5 text-sm text-[#64748B]">
              {tool.formatsLabel} · Max {MAX_FILE_SIZE_MB} MB
            </p>
            <input
              ref={inputRef}
              type="file"
              accept={tool.accept}
              onChange={(e) => validateAndSetFile(e.target.files?.[0])}
              className="hidden"
            />
          </div>
        ) : (
          <div className="rounded-2xl border border-[#E2E8F0] bg-[#FFFFFF] p-5 shadow-card sm:p-6">
            <div className="flex items-start justify-between gap-3">
              <div className="flex min-w-0 items-center gap-3">
                <span
                  style={{ backgroundColor: tool.iconBg, color: tool.accent }}
                  className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl"
                >
                  <FileIcon className="h-5 w-5" />
                </span>
                <div className="min-w-0">
                  <p className="truncate text-sm font-semibold text-[#0F172A]">
                    {file.name}
                  </p>
                  <p className="text-xs text-[#64748B]">{formatBytes(file.size)}</p>
                </div>
              </div>

              {status !== 'processing' && (
                <button
                  type="button"
                  onClick={handleClearFile}
                  className="shrink-0 rounded-lg p-1.5 text-[#64748B] transition-colors hover:bg-[#F8FAFC] hover:text-[#0F172A]"
                  aria-label="Remove file"
                >
                  <X className="h-4 w-4" />
                </button>
              )}
            </div>

            {status === 'idle' && (
              <div className="mt-5 flex flex-col gap-2.5 sm:flex-row sm:items-center sm:gap-3">
                <button
                  type="button"
                  onClick={handleProcess}
                  style={{ backgroundColor: tool.accent }}
                  className="inline-flex w-full items-center justify-center gap-2 rounded-xl px-5 py-3 text-sm font-semibold text-[#FFFFFF] shadow-sm transition-opacity duration-150 hover:opacity-95 focus:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 sm:flex-1"
                >
                  {tool.actionLabel}
                </button>
                <button
                  type="button"
                  onClick={() => inputRef.current?.click()}
                  className="w-full rounded-xl border border-[#E2E8F0] bg-[#FFFFFF] px-4 py-3 text-sm font-medium text-[#64748B] transition-colors hover:bg-[#F8FAFC] hover:text-[#0F172A] sm:w-auto"
                >
                  Replace file
                </button>
                <input
                  ref={inputRef}
                  type="file"
                  accept={tool.accept}
                  onChange={(e) => validateAndSetFile(e.target.files?.[0])}
                  className="hidden"
                />
              </div>
            )}

            {status === 'processing' && (
              <div className="mt-5 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-4">
                <div className="mb-2 flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-2 text-sm font-medium text-[#0F172A]">
                    <Loader2
                      style={{ color: tool.accent }}
                      className="h-4 w-4 shrink-0 animate-spin"
                    />
                    {statusText || 'Uploading & converting…'}
                  </span>
                  <span className="shrink-0 text-xs font-semibold text-[#64748B]">
                    {progress}%
                  </span>
                </div>
                <div className="h-2 w-full overflow-hidden rounded-full bg-[#E2E8F0]">
                  <div
                    className="progress-animated h-full rounded-full transition-all duration-200"
                    style={{
                      width: `${progress}%`,
                      backgroundImage: `linear-gradient(90deg, ${tool.accent} 0%, ${tool.borderHover} 50%, ${tool.accent} 100%)`,
                    }}
                  />
                </div>
              </div>
            )}

            {status === 'done' && result && (
              <div className="mt-5 space-y-3 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-4">
                <div className="flex items-start gap-2.5">
                  <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-[#059669]" />
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-[#0F172A]">
                      Conversion complete — download started
                    </p>
                    <p className="truncate text-xs text-[#64748B]">
                      {result.outputName} · {formatBytes(result.outputSize)}
                    </p>
                  </div>
                </div>

                <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center">
                  <button
                    type="button"
                    onClick={() =>
                      triggerBrowserDownload(result.downloadUrl, result.outputName)
                    }
                    style={{ backgroundColor: tool.accent }}
                    className="inline-flex w-full items-center justify-center gap-2 rounded-xl px-5 py-2.5 text-sm font-semibold text-[#FFFFFF] shadow-sm transition-opacity hover:opacity-95 focus:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 sm:flex-1"
                  >
                    <Download className="h-4 w-4" />
                    Download Again
                  </button>
                  <button
                    type="button"
                    onClick={handleClearFile}
                    className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl border border-[#E2E8F0] bg-[#FFFFFF] px-4 py-2.5 text-sm font-medium text-[#64748B] transition-colors hover:text-[#0F172A] sm:w-auto"
                  >
                    <RotateCcw className="h-4 w-4" />
                    New file
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {error && (
          <div
            role="alert"
            className="flex items-start gap-2.5 rounded-xl border border-[#FECACA] bg-[#FEF2F2] px-4 py-3 text-sm text-[#DC2626]"
          >
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-[#DC2626]" />
            <span className="leading-relaxed">{error}</span>
          </div>
        )}
      </div>
    </section>
  );
}
