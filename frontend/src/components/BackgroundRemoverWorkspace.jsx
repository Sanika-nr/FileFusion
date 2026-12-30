import { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  UploadCloud,
  Image as ImageIcon,
  X,
  Download,
  RotateCcw,
  AlertCircle,
  Loader2,
  Sparkles,
  CheckCircle2,
} from 'lucide-react';

const MAX_FILE_SIZE_MB = 15;
const MAX_FILE_SIZE_BYTES = MAX_FILE_SIZE_MB * 1024 * 1024;
const REQUEST_TIMEOUT_MS = 180_000;

const CHECKERBOARD_STYLE = {
  backgroundImage:
    'linear-gradient(45deg, #F1F5F9 25%, transparent 25%), linear-gradient(-45deg, #F1F5F9 25%, transparent 25%), linear-gradient(45deg, transparent 75%, #F1F5F9 75%), linear-gradient(-45deg, transparent 75%, #F1F5F9 75%)',
  backgroundSize: '20px 20px',
  backgroundPosition: '0 0, 0 10px, 10px -10px, -10px 0',
  backgroundColor: '#FFFFFF',
};

function formatBytes(bytes) {
  if (!bytes || bytes <= 0) return '0 B';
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

function triggerDownload(url, filename) {
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
}

async function parseErrorMessage(response) {
  if (response.status === 507) {
    return 'The server ran out of memory processing this image. Try reducing its pixel dimensions first with Pixel Reducer & Increaser, then retry.';
  }
  if (response.status === 504) {
    return 'Background removal timed out. Try a smaller image or wait for the first-time AI model download to finish and retry.';
  }
  const fallback = `Background removal failed (HTTP ${response.status}). Please try again.`;
  const contentType = response.headers.get('content-type') || '';
  try {
    if (contentType.includes('application/json')) {
      const data = await response.json();
      if (typeof data?.detail === 'string' && data.detail.trim()) return data.detail;
      return fallback;
    }
    const text = (await response.text()).trim();
    return text ? text.slice(0, 300) : fallback;
  } catch {
    return fallback;
  }
}

export default function BackgroundRemoverWorkspace({ tool, onBack }) {
  const Icon = tool.icon;
  const inputRef = useRef(null);
  const originalUrlRef = useRef(null);
  const resultUrlRef = useRef(null);
  const abortRef = useRef(null);
  const progressTimerRef = useRef(null);

  const [file, setFile] = useState(null);
  const [originalUrl, setOriginalUrl] = useState(null);
  const [imageDims, setImageDims] = useState(null);
  const [isDragging, setIsDragging] = useState(false);
  const [error, setError] = useState('');

  // idle | processing | done
  const [status, setStatus] = useState('idle');
  const [progress, setProgress] = useState(0);
  const [resultUrl, setResultUrl] = useState(null);
  const [resultName, setResultName] = useState('');
  const [resultSize, setResultSize] = useState(0);

  useEffect(() => {
    return () => {
      if (abortRef.current) abortRef.current.abort();
      if (progressTimerRef.current) clearInterval(progressTimerRef.current);
      if (originalUrlRef.current) URL.revokeObjectURL(originalUrlRef.current);
      if (resultUrlRef.current) URL.revokeObjectURL(resultUrlRef.current);
    };
  }, []);

  const clearTimersAndAbort = () => {
    if (abortRef.current) {
      abortRef.current.abort();
      abortRef.current = null;
    }
    if (progressTimerRef.current) {
      clearInterval(progressTimerRef.current);
      progressTimerRef.current = null;
    }
  };

  const resetAll = () => {
    clearTimersAndAbort();
    if (originalUrlRef.current) {
      URL.revokeObjectURL(originalUrlRef.current);
      originalUrlRef.current = null;
    }
    if (resultUrlRef.current) {
      URL.revokeObjectURL(resultUrlRef.current);
      resultUrlRef.current = null;
    }
    setFile(null);
    setOriginalUrl(null);
    setImageDims(null);
    setResultUrl(null);
    setResultName('');
    setResultSize(0);
    setStatus('idle');
    setProgress(0);
    setError('');
    if (inputRef.current) inputRef.current.value = '';
  };

  const handleFileSelect = (selectedFile) => {
    if (!selectedFile) return;
    const lowerName = selectedFile.name.toLowerCase();
    const validExt = tool.extensions.some((ext) => lowerName.endsWith(ext));

    if (!validExt) {
      setError('Unsupported file type. Please upload a PNG, JPG/JPEG, or WebP image.');
      return;
    }
    if (selectedFile.size === 0) {
      setError('The selected image file is empty. Please choose another file.');
      return;
    }
    if (selectedFile.size > MAX_FILE_SIZE_BYTES) {
      setError(
        `File is too large. Maximum allowed size for Background Remover is ${MAX_FILE_SIZE_MB} MB.`,
      );
      return;
    }

    clearTimersAndAbort();
    if (originalUrlRef.current) URL.revokeObjectURL(originalUrlRef.current);
    if (resultUrlRef.current) {
      URL.revokeObjectURL(resultUrlRef.current);
      resultUrlRef.current = null;
    }

    const nextUrl = URL.createObjectURL(selectedFile);
    originalUrlRef.current = nextUrl;

    setError('');
    setFile(selectedFile);
    setOriginalUrl(nextUrl);
    setResultUrl(null);
    setResultName('');
    setResultSize(0);
    setStatus('idle');
    setProgress(0);

    const img = new Image();
    img.onload = () => setImageDims({ width: img.naturalWidth, height: img.naturalHeight });
    img.onerror = () => setImageDims(null);
    img.src = nextUrl;
  };

  const handleRemoveBackground = async () => {
    if (!file) return;
    clearTimersAndAbort();
    setError('');
    setStatus('processing');
    setProgress(8);

    const controller = new AbortController();
    abortRef.current = controller;
    const timeoutId = setTimeout(() => controller.abort('timeout'), REQUEST_TIMEOUT_MS);

    progressTimerRef.current = setInterval(() => {
      setProgress((prev) => (prev < 90 ? prev + (prev < 45 ? 4 : 1) : prev));
    }, 700);

    try {
      const formData = new FormData();
      formData.append('file', file);

      const response = await fetch('/api/remove-background', {
        method: 'POST',
        body: formData,
        signal: controller.signal,
      });

      clearTimeout(timeoutId);

      if (!response.ok) {
        const message = await parseErrorMessage(response);
        throw new Error(message);
      }

      const blob = await response.blob();
      const baseName = file.name.replace(/\.[^.]+$/, '') || 'image';
      const fallbackName = `${baseName}-no-bg.png`;
      const outputName = extractFilenameFromDisposition(
        response.headers.get('Content-Disposition'),
        fallbackName,
      );

      if (resultUrlRef.current) URL.revokeObjectURL(resultUrlRef.current);
      const nextResultUrl = URL.createObjectURL(blob);
      resultUrlRef.current = nextResultUrl;

      clearTimersAndAbort();
      setProgress(100);
      setResultUrl(nextResultUrl);
      setResultName(outputName);
      setResultSize(blob.size);
      setStatus('done');
    } catch (err) {
      clearTimeout(timeoutId);
      clearTimersAndAbort();
      setStatus('idle');
      setProgress(0);

      if (err?.name === 'AbortError' || controller.signal.reason === 'timeout') {
        setError(
          'Request timed out while removing the background. If this is the first run, the AI model may still be downloading — please try again, or try a smaller image.',
        );
        return;
      }

      const isNetworkError =
        err instanceof TypeError && /fetch|network/i.test(err.message);
      setError(
        isNetworkError
          ? 'Could not reach the backend API. Make sure FastAPI is running on port 8000.'
          : err.message || 'Could not remove background from this image. Please try again.',
      );
    }
  };

  const handleDownload = () => {
    if (!resultUrl || !resultName) return;
    triggerDownload(resultUrl, resultName);
  };

  return (
    <section className="view-enter mx-auto w-full max-w-5xl px-4 pb-16 pt-6 sm:px-6 sm:pt-8 lg:px-8">
      <button
        type="button"
        onClick={onBack}
        className="group mb-5 inline-flex items-center gap-2 rounded-lg border border-[#E2E8F0] bg-[#FFFFFF] px-3.5 py-2 text-sm font-medium text-[#64748B] shadow-sm transition-colors hover:bg-[#F8FAFC] hover:text-[#0F172A] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#059669]/40 sm:mb-6"
      >
        <ArrowLeft className="h-4 w-4 transition-transform duration-150 group-hover:-translate-x-0.5" />
        Back to all tools
      </button>

      {/* Clean Tool Heading (no technical badge) */}
      <div className="mb-5 flex flex-col gap-3 rounded-2xl border border-[#E2E8F0] bg-[#FFFFFF] p-5 shadow-card sm:mb-6 sm:flex-row sm:items-center sm:justify-between sm:p-6">
        <div className="flex items-start gap-3 sm:items-center sm:gap-4">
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

        {file && status !== 'processing' && (
          <button
            type="button"
            onClick={resetAll}
            className="inline-flex w-full shrink-0 items-center justify-center gap-1.5 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 text-xs font-medium text-[#64748B] transition-colors hover:text-[#0F172A] sm:w-auto"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Process another image
          </button>
        )}
      </div>

      {/* Upload Dropzone */}
      {!file ? (
        <div className="space-y-4">
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragging(true);
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setIsDragging(false);
              handleFileSelect(e.dataTransfer.files?.[0]);
            }}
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
                ? { borderColor: '#059669', backgroundColor: '#ECFDF5' }
                : undefined
            }
            className="flex min-h-[240px] cursor-pointer flex-col items-center justify-center rounded-2xl border-2 border-dashed border-[#E2E8F0] bg-[#FFFFFF] p-6 text-center shadow-card transition-all duration-150 hover:border-[#6EE7B7] hover:bg-[#ECFDF5]/40 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#059669]/40 sm:min-h-[300px] sm:p-10"
          >
            <span className="mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-[#ECFDF5] text-[#059669] sm:h-16 sm:w-16">
              <UploadCloud className="h-7 w-7 sm:h-8 sm:w-8" strokeWidth={1.9} />
            </span>
            <p className="text-base font-semibold text-[#0F172A] sm:text-lg">
              Drop your image here, or{' '}
              <span className="text-[#059669] underline underline-offset-2">browse</span>
            </p>
            <p className="mt-1.5 text-sm text-[#64748B]">
              PNG, JPG/JPEG, and WebP · Max {MAX_FILE_SIZE_MB} MB
            </p>
            <input
              ref={inputRef}
              type="file"
              accept=".png,.jpg,.jpeg,.webp,image/png,image/jpeg,image/webp"
              onChange={(e) => handleFileSelect(e.target.files?.[0])}
              className="hidden"
            />
          </div>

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
      ) : (
        <div className="space-y-4 sm:space-y-5">
          {/* File Info Strip (no technical badge) */}
          <div className="flex items-center justify-between gap-3 rounded-2xl border border-[#E2E8F0] bg-[#FFFFFF] px-4 py-3.5 shadow-card sm:px-5">
            <div className="flex min-w-0 items-center gap-3">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#ECFDF5] text-[#059669]">
                <ImageIcon className="h-5 w-5" />
              </span>
              <div className="min-w-0">
                <p className="truncate text-sm font-semibold text-[#0F172A]">{file.name}</p>
                <p className="text-xs text-[#64748B]">
                  {formatBytes(file.size)}
                  {imageDims ? ` · ${imageDims.width} × ${imageDims.height} px` : ''}
                </p>
              </div>
            </div>

            {status !== 'processing' && (
              <button
                type="button"
                onClick={resetAll}
                className="shrink-0 rounded-lg p-1.5 text-[#64748B] transition-colors hover:bg-[#F8FAFC] hover:text-[#0F172A]"
                aria-label="Remove image"
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </div>

          {/* Idle / Processing Preview & Action */}
          {status !== 'done' && (
            <div className="rounded-2xl border border-[#E2E8F0] bg-[#FFFFFF] p-4 shadow-card sm:p-6">
              <div
                style={CHECKERBOARD_STYLE}
                className="flex min-h-[220px] items-center justify-center overflow-hidden rounded-xl border border-[#E2E8F0] p-4 sm:min-h-[260px]"
              >
                <img
                  src={originalUrl}
                  alt="Uploaded preview"
                  className={`max-h-72 w-auto max-w-full rounded-lg object-contain shadow-sm transition-opacity duration-200 sm:max-h-80 ${
                    status === 'processing' ? 'opacity-65' : 'opacity-100'
                  }`}
                />
              </div>

              {status === 'idle' && (
                <div className="mt-4 flex flex-col gap-2.5 sm:mt-5 sm:flex-row sm:items-center sm:gap-3">
                  <button
                    type="button"
                    onClick={handleRemoveBackground}
                    className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-[#059669] px-6 py-3 text-sm font-semibold text-[#FFFFFF] shadow-sm transition-colors hover:bg-[#047857] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#059669]/40 focus-visible:ring-offset-2 sm:w-auto"
                  >
                    <Sparkles className="h-4 w-4" />
                    Remove Background
                  </button>
                  <button
                    type="button"
                    onClick={() => inputRef.current?.click()}
                    className="w-full rounded-xl border border-[#E2E8F0] bg-[#FFFFFF] px-4 py-3 text-sm font-medium text-[#64748B] transition-colors hover:bg-[#F8FAFC] hover:text-[#0F172A] sm:w-auto"
                  >
                    Replace image
                  </button>
                  <input
                    ref={inputRef}
                    type="file"
                    accept=".png,.jpg,.jpeg,.webp,image/png,image/jpeg,image/webp"
                    onChange={(e) => handleFileSelect(e.target.files?.[0])}
                    className="hidden"
                  />
                </div>
              )}

              {status === 'processing' && (
                <div className="mt-4 rounded-xl border border-[#A7F3D0] bg-[#ECFDF5]/60 p-4 sm:mt-5">
                  <div className="mb-2 flex items-start justify-between gap-3">
                    <span className="inline-flex items-start gap-2 text-sm font-medium text-[#065F46]">
                      <Loader2 className="mt-0.5 h-4 w-4 shrink-0 animate-spin text-[#059669]" />
                      <span>
                        Removing background with AI… first run may take a few seconds while the model loads
                      </span>
                    </span>
                    <span className="shrink-0 text-xs font-semibold text-[#059669]">
                      {progress}%
                    </span>
                  </div>
                  <div className="h-2 w-full overflow-hidden rounded-full bg-[#D1FAE5]">
                    <div
                      className="progress-animated h-full rounded-full transition-all duration-300"
                      style={{
                        width: `${progress}%`,
                        backgroundImage:
                          'linear-gradient(90deg, #059669 0%, #6EE7B7 50%, #059669 100%)',
                      }}
                    />
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Before vs After Preview when Complete */}
          {status === 'done' && resultUrl && (
            <div className="space-y-4 sm:space-y-5">
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                {/* Before Card */}
                <div className="flex flex-col overflow-hidden rounded-2xl border border-[#E2E8F0] bg-[#FFFFFF] shadow-card">
                  <div className="flex items-center justify-between border-b border-[#E2E8F0] px-4 py-2.5">
                    <span className="text-xs font-semibold uppercase tracking-wider text-[#64748B]">
                      Before (Original)
                    </span>
                    <span className="text-xs font-medium text-[#0F172A]">
                      {formatBytes(file.size)}
                    </span>
                  </div>
                  <div className="flex h-60 items-center justify-center bg-[#F8FAFC] p-4 sm:h-72">
                    <img
                      src={originalUrl}
                      alt="Original before background removal"
                      className="max-h-full max-w-full rounded-lg object-contain shadow-sm"
                    />
                  </div>
                </div>

                {/* After Card (Transparent PNG over light checkerboard) */}
                <div className="flex flex-col overflow-hidden rounded-2xl border border-[#A7F3D0] bg-[#FFFFFF] shadow-card">
                  <div className="flex items-center justify-between border-b border-[#A7F3D0]/80 bg-[#ECFDF5]/60 px-4 py-2.5">
                    <span className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-[#059669]">
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      After (Transparent PNG)
                    </span>
                    <span className="text-xs font-semibold text-[#0F172A]">
                      {formatBytes(resultSize)}
                    </span>
                  </div>
                  <div
                    style={CHECKERBOARD_STYLE}
                    className="flex h-60 items-center justify-center p-4 sm:h-72"
                  >
                    <img
                      src={resultUrl}
                      alt="Processed transparent PNG"
                      className="max-h-full max-w-full rounded-lg object-contain"
                    />
                  </div>
                </div>
              </div>

              {/* Download & Reset Bar */}
              <div className="flex flex-col gap-3 rounded-2xl border border-[#E2E8F0] bg-[#FFFFFF] p-4 shadow-card sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0">
                  <p className="truncate text-sm font-semibold text-[#0F172A]">
                    {resultName}
                  </p>
                  <p className="text-xs text-[#64748B]">
                    Transparent PNG · {formatBytes(resultSize)}
                    {imageDims ? ` · ${imageDims.width} × ${imageDims.height} px` : ''}
                  </p>
                </div>

                <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:gap-2.5">
                  <button
                    type="button"
                    onClick={handleDownload}
                    className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-[#059669] px-5 py-2.5 text-sm font-semibold text-[#FFFFFF] shadow-sm transition-colors hover:bg-[#047857] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#059669]/40 focus-visible:ring-offset-2 sm:w-auto"
                  >
                    <Download className="h-4 w-4" />
                    Download Transparent PNG
                  </button>
                  <button
                    type="button"
                    onClick={resetAll}
                    className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl border border-[#E2E8F0] bg-[#FFFFFF] px-4 py-2.5 text-sm font-medium text-[#64748B] transition-colors hover:text-[#0F172A] sm:w-auto"
                  >
                    <RotateCcw className="h-4 w-4" />
                    Process another image
                  </button>
                </div>
              </div>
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
      )}
    </section>
  );
}
