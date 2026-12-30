import { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  UploadCloud,
  Lock,
  Unlock,
  Download,
  RotateCcw,
  AlertCircle,
  Loader2,
  Image as ImageIcon,
  X,
  ArrowRight,
  Sparkles,
} from 'lucide-react';

const MAX_FILE_SIZE_MB = 20;
const MAX_FILE_SIZE_BYTES = MAX_FILE_SIZE_MB * 1024 * 1024;
const CANVAS_MAX_FILE_BYTES = 10 * 1024 * 1024; // Fall back to Pillow backend above 10 MB
const CANVAS_MAX_DIMENSION = 4096; // Fall back to Pillow backend above 4096 px
const MAX_INPUT_DIMENSION = 12000;

const PRESET_PERCENTAGES = [25, 50, 75, 100, 150, 200];

const FORMAT_OPTIONS = [
  { value: 'png', label: 'PNG', mime: 'image/png', ext: 'png' },
  { value: 'jpeg', label: 'JPG', mime: 'image/jpeg', ext: 'jpg' },
  { value: 'webp', label: 'WebP', mime: 'image/webp', ext: 'webp' },
];

const CHECKERBOARD_STYLE = {
  backgroundImage:
    'linear-gradient(45deg, #F1F5F9 25%, transparent 25%), linear-gradient(-45deg, #F1F5F9 25%, transparent 25%), linear-gradient(45deg, transparent 75%, #F1F5F9 75%), linear-gradient(-45deg, transparent 75%, #F1F5F9 75%)',
  backgroundSize: '18px 18px',
  backgroundPosition: '0 0, 0 9px, 9px -9px, -9px 0',
  backgroundColor: '#FFFFFF',
};

function formatBytes(bytes) {
  if (!bytes || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function getSizeDelta(originalBytes, outputBytes) {
  if (!originalBytes || !outputBytes) return null;
  const pct = Math.round(((outputBytes - originalBytes) / originalBytes) * 100);
  if (pct === 0) return { label: 'Same size', tone: 'neutral' };
  if (pct < 0) return { label: `${pct}% smaller`, tone: 'smaller' };
  return { label: `+${pct}% larger`, tone: 'larger' };
}

function detectInitialFormat(file) {
  const name = file.name.toLowerCase();
  if (name.endsWith('.jpg') || name.endsWith('.jpeg')) return 'jpeg';
  if (name.endsWith('.webp')) return 'webp';
  return 'png';
}

function clampDim(val) {
  const n = Math.round(Number(val));
  if (!Number.isFinite(n)) return 1;
  return Math.max(1, Math.min(MAX_INPUT_DIMENSION, n));
}

function buildOutputFilename(originalName, width, height, formatValue) {
  const baseName = originalName.replace(/\.[^.]+$/, '') || 'image';
  const ext = formatValue === 'jpeg' ? 'jpg' : formatValue;
  return `${baseName}-${width}x${height}.${ext}`;
}

function triggerDownload(url, filename) {
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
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

async function parseErrorMessage(response) {
  const fallback = `Resize failed (HTTP ${response.status}). Please try again.`;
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

async function renderViaCanvas(imgElement, width, height, formatValue, quality, resampling) {
  const formatMeta = FORMAT_OPTIONS.find((f) => f.value === formatValue) || FORMAT_OPTIONS[0];
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;

  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D context is unavailable.');

  if (formatValue === 'jpeg') {
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, width, height);
  }

  if (resampling === 'pixelated') {
    ctx.imageSmoothingEnabled = false;
  } else {
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = resampling === 'smooth' ? 'high' : 'medium';
  }

  ctx.drawImage(imgElement, 0, 0, width, height);

  const qualityArg = formatValue === 'png' ? undefined : quality / 100;
  const blob = await new Promise((resolve, reject) => {
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error('Failed to encode image on Canvas.'))),
      formatMeta.mime,
      qualityArg,
    );
  });

  return blob;
}

export default function PixelResizerWorkspace({ tool, onBack }) {
  const Icon = tool.icon;
  const inputRef = useRef(null);
  const originalUrlRef = useRef(null);
  const previewUrlRef = useRef(null);
  const sourceImgRef = useRef(null);
  const renderIdRef = useRef(0);

  const [file, setFile] = useState(null);
  const [originalUrl, setOriginalUrl] = useState(null);
  const [originalDims, setOriginalDims] = useState(null);
  const [isDragging, setIsDragging] = useState(false);
  const [error, setError] = useState('');

  // Controls
  const [width, setWidth] = useState(0);
  const [height, setHeight] = useState(0);
  const [lockAspect, setLockAspect] = useState(true);
  const [outputFormat, setOutputFormat] = useState('png');
  const [quality, setQuality] = useState(90);
  const [resampling, setResampling] = useState('smooth');

  // Live preview output state
  const [previewBlob, setPreviewBlob] = useState(null);
  const [previewUrl, setPreviewUrl] = useState(null);
  const [previewDims, setPreviewDims] = useState(null);
  const [isUpdatingPreview, setIsUpdatingPreview] = useState(false);
  const [isDownloading, setIsDownloading] = useState(false);
  const [engineUsed, setEngineUsed] = useState('canvas'); // 'canvas' | 'pillow'

  // Cleanup object URLs on unmount
  useEffect(() => {
    return () => {
      if (originalUrlRef.current) URL.revokeObjectURL(originalUrlRef.current);
      if (previewUrlRef.current) URL.revokeObjectURL(previewUrlRef.current);
    };
  }, []);

  const clearPreviewOutput = () => {
    if (previewUrlRef.current) {
      URL.revokeObjectURL(previewUrlRef.current);
      previewUrlRef.current = null;
    }
    setPreviewUrl(null);
    setPreviewBlob(null);
    setPreviewDims(null);
  };

  const resetAll = () => {
    renderIdRef.current += 1;
    if (originalUrlRef.current) {
      URL.revokeObjectURL(originalUrlRef.current);
      originalUrlRef.current = null;
    }
    clearPreviewOutput();
    sourceImgRef.current = null;
    setFile(null);
    setOriginalUrl(null);
    setOriginalDims(null);
    setWidth(0);
    setHeight(0);
    setLockAspect(true);
    setOutputFormat('png');
    setQuality(90);
    setResampling('smooth');
    setError('');
    setIsUpdatingPreview(false);
    setIsDownloading(false);
    setEngineUsed('canvas');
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
      setError(`File is too large. Maximum allowed size is ${MAX_FILE_SIZE_MB} MB.`);
      return;
    }

    setError('');
    clearPreviewOutput();
    if (originalUrlRef.current) {
      URL.revokeObjectURL(originalUrlRef.current);
      originalUrlRef.current = null;
    }

    const nextUrl = URL.createObjectURL(selectedFile);
    originalUrlRef.current = nextUrl;

    const img = new Image();
    img.onload = () => {
      sourceImgRef.current = img;
      const dims = { width: img.naturalWidth, height: img.naturalHeight };
      setFile(selectedFile);
      setOriginalUrl(nextUrl);
      setOriginalDims(dims);
      setWidth(dims.width);
      setHeight(dims.height);
      setLockAspect(true);
      setOutputFormat(detectInitialFormat(selectedFile));
      setQuality(90);
      setEngineUsed(
        selectedFile.size > CANVAS_MAX_FILE_BYTES ||
          dims.width > CANVAS_MAX_DIMENSION ||
          dims.height > CANVAS_MAX_DIMENSION
          ? 'pillow'
          : 'canvas',
      );
    };
    img.onerror = () => {
      URL.revokeObjectURL(nextUrl);
      originalUrlRef.current = null;
      setError('Could not read this image file. Please try a different PNG, JPG, or WebP.');
    };
    img.src = nextUrl;
  };

  const shouldUseBackend = Boolean(
    file &&
      originalDims &&
      (file.size > CANVAS_MAX_FILE_BYTES ||
        width > CANVAS_MAX_DIMENSION ||
        height > CANVAS_MAX_DIMENSION ||
        originalDims.width > CANVAS_MAX_DIMENSION ||
        originalDims.height > CANVAS_MAX_DIMENSION),
  );

  // Live Canvas preview (debounced so typing and slider drags stay smooth)
  useEffect(() => {
    if (!file || !originalDims || !sourceImgRef.current) return;
    const validW = Number(width) >= 1 && Number(width) <= MAX_INPUT_DIMENSION;
    const validH = Number(height) >= 1 && Number(height) <= MAX_INPUT_DIMENSION;
    if (!validW || !validH) return;

    if (shouldUseBackend) {
      setEngineUsed('pillow');
      setIsUpdatingPreview(false);
      clearPreviewOutput();
      return;
    }

    const myId = ++renderIdRef.current;
    setIsUpdatingPreview(true);
    setEngineUsed('canvas');

    const handle = setTimeout(async () => {
      try {
        const targetW = clampDim(width);
        const targetH = clampDim(height);
        const blob = await renderViaCanvas(
          sourceImgRef.current,
          targetW,
          targetH,
          outputFormat,
          quality,
          resampling,
        );
        if (renderIdRef.current !== myId) return;

        const nextPreviewUrl = URL.createObjectURL(blob);
        if (previewUrlRef.current) URL.revokeObjectURL(previewUrlRef.current);
        previewUrlRef.current = nextPreviewUrl;

        setPreviewBlob(blob);
        setPreviewUrl(nextPreviewUrl);
        setPreviewDims({ width: targetW, height: targetH });
        setError('');
      } catch {
        if (renderIdRef.current !== myId) return;
        // Signal fallback to Pillow backend on download.
        setEngineUsed('pillow');
        clearPreviewOutput();
      } finally {
        if (renderIdRef.current === myId) setIsUpdatingPreview(false);
      }
    }, 140);

    return () => clearTimeout(handle);
  }, [file, originalDims, width, height, outputFormat, quality, resampling, shouldUseBackend]);

  const handleWidthChange = (raw) => {
    if (raw === '') {
      setWidth('');
      return;
    }
    const nextW = Math.max(1, Math.min(MAX_INPUT_DIMENSION, Math.round(Number(raw) || 0)));
    setWidth(nextW);
    if (lockAspect && originalDims) {
      const aspect = originalDims.width / originalDims.height;
      setHeight(clampDim(nextW / aspect));
    }
  };

  const handleHeightChange = (raw) => {
    if (raw === '') {
      setHeight('');
      return;
    }
    const nextH = Math.max(1, Math.min(MAX_INPUT_DIMENSION, Math.round(Number(raw) || 0)));
    setHeight(nextH);
    if (lockAspect && originalDims) {
      const aspect = originalDims.width / originalDims.height;
      setWidth(clampDim(nextH * aspect));
    }
  };

  const applyPreset = (pct) => {
    if (!originalDims) return;
    setWidth(clampDim((originalDims.width * pct) / 100));
    setHeight(clampDim((originalDims.height * pct) / 100));
  };

  const activePreset = (() => {
    if (!originalDims || !width || !height) return null;
    const wPct = Math.round((Number(width) / originalDims.width) * 100);
    const hPct = Math.round((Number(height) / originalDims.height) * 100);
    return PRESET_PERCENTAGES.find(
      (p) => Math.abs(wPct - p) <= 1 && Math.abs(hPct - p) <= 1,
    ) ?? null;
  })();

  const handleToggleLock = () => {
    const nextLocked = !lockAspect;
    setLockAspect(nextLocked);
    if (nextLocked && originalDims && width) {
      const aspect = originalDims.width / originalDims.height;
      setHeight(clampDim(Number(width) / aspect));
    }
  };

  const handleDownload = async () => {
    if (!file || !originalDims) return;
    const targetW = clampDim(width || originalDims.width);
    const targetH = clampDim(height || originalDims.height);
    const fallbackName = buildOutputFilename(file.name, targetW, targetH, outputFormat);

    setError('');

    // Fast path: download the already-rendered Canvas blob
    if (
      engineUsed === 'canvas' &&
      !shouldUseBackend &&
      previewBlob &&
      previewUrl &&
      previewDims?.width === targetW &&
      previewDims?.height === targetH
    ) {
      triggerDownload(previewUrl, fallbackName);
      return;
    }

    // Try direct Canvas encode first if allowed
    if (!shouldUseBackend && sourceImgRef.current) {
      setIsDownloading(true);
      try {
        const blob = await renderViaCanvas(
          sourceImgRef.current,
          targetW,
          targetH,
          outputFormat,
          quality,
          resampling,
        );
        const url = URL.createObjectURL(blob);
        triggerDownload(url, fallbackName);
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        setIsDownloading(false);
        return;
      } catch {
        // Fall through to Pillow backend fallback
      }
    }

    // Server-side Pillow fallback (POST /api/resize-image)
    setIsDownloading(true);
    setEngineUsed('pillow');
    try {
      const formData = new FormData();
      formData.append('file', file);
      formData.append('width', String(targetW));
      formData.append('height', String(targetH));
      formData.append('output_format', outputFormat);
      formData.append('quality', String(quality));
      formData.append('resampling', resampling);

      const response = await fetch('/api/resize-image', {
        method: 'POST',
        body: formData,
      });

      if (!response.ok) {
        const msg = await parseErrorMessage(response);
        throw new Error(msg);
      }

      const blob = await response.blob();
      const outputName = extractFilenameFromDisposition(
        response.headers.get('Content-Disposition'),
        fallbackName,
      );
      const nextUrl = URL.createObjectURL(blob);

      if (previewUrlRef.current) URL.revokeObjectURL(previewUrlRef.current);
      previewUrlRef.current = nextUrl;
      setPreviewBlob(blob);
      setPreviewUrl(nextUrl);
      setPreviewDims({ width: targetW, height: targetH });

      triggerDownload(nextUrl, outputName);
    } catch (err) {
      const isNetworkError =
        err instanceof TypeError && /fetch|network/i.test(err.message);
      setError(
        isNetworkError
          ? 'Could not reach the backend API for large-image resizing. Make sure FastAPI is running on port 8000.'
          : err.message || 'Could not resize this image. Please try again.',
      );
    } finally {
      setIsDownloading(false);
    }
  };

  const displayTargetW = width ? clampDim(width) : originalDims?.width || 0;
  const displayTargetH = height ? clampDim(height) : originalDims?.height || 0;
  const sizeDelta = file && previewBlob ? getSizeDelta(file.size, previewBlob.size) : null;
  const isResizingAction =
    originalDims && displayTargetW && displayTargetH
      ? displayTargetW * displayTargetH < originalDims.width * originalDims.height
        ? 'Reducing'
        : displayTargetW * displayTargetH > originalDims.width * originalDims.height
          ? 'Increasing'
          : 'Original size'
      : '';

  return (
    <section className="view-enter mx-auto w-full max-w-6xl px-4 pb-16 pt-8 sm:px-6 lg:px-8">
      <button
        type="button"
        onClick={onBack}
        className="group mb-6 inline-flex items-center gap-2 rounded-lg border border-[#E2E8F0] bg-[#FFFFFF] px-3.5 py-2 text-sm font-medium text-[#64748B] shadow-sm transition-colors hover:border-[#CBD5E1] hover:text-[#0F172A] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#2563EB]/40"
      >
        <ArrowLeft className="h-4 w-4 transition-transform duration-150 group-hover:-translate-x-0.5" />
        Back to all tools
      </button>

      {/* Tool Header */}
      <div className="mb-6 flex flex-col gap-4 rounded-2xl border border-[#E2E8F0] bg-[#FFFFFF] p-6 shadow-card sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-start gap-4 sm:items-center">
          <span
            style={{ backgroundColor: tool.iconBg, color: tool.accent }}
            className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl"
          >
            <Icon className="h-7 w-7" strokeWidth={2} />
          </span>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-2xl font-bold tracking-tight text-[#0F172A]">
                {tool.name}
              </h1>
              <span className="rounded-full border border-[#FED7AA] bg-[#FFF7ED] px-2.5 py-0.5 text-xs font-semibold text-[#EA580C]">
                PNG, JPG, WebP
              </span>
            </div>
            <p className="mt-1 text-sm text-[#64748B]">{tool.description}</p>
          </div>
        </div>

        {file && (
          <button
            type="button"
            onClick={resetAll}
            className="inline-flex shrink-0 items-center gap-1.5 self-start rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 text-xs font-medium text-[#64748B] transition-colors hover:border-[#CBD5E1] hover:text-[#0F172A] sm:self-center"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Choose another image
          </button>
        )}
      </div>

      {/* Upload State */}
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
                ? { borderColor: '#EA580C', backgroundColor: '#FFF7ED' }
                : undefined
            }
            className="flex min-h-[240px] cursor-pointer flex-col items-center justify-center rounded-2xl border-2 border-dashed border-[#E2E8F0] bg-[#FFFFFF] p-6 text-center shadow-card transition-all duration-150 hover:border-[#FDBA74] hover:bg-[#FFF7ED]/40 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#EA580C]/40 sm:min-h-[300px] sm:p-10"
          >
            <span className="mb-4 flex h-16 w-16 items-center justify-center rounded-2xl bg-[#FFF7ED] text-[#EA580C]">
              <UploadCloud className="h-8 w-8" strokeWidth={1.9} />
            </span>
            <p className="text-lg font-semibold text-[#0F172A]">
              Drop your image here, or{' '}
              <span className="text-[#EA580C] underline underline-offset-2">browse</span>
            </p>
            <p className="mt-1.5 text-sm text-[#64748B]">
              Supports PNG, JPG/JPEG, and WebP · Up to {MAX_FILE_SIZE_MB} MB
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
              <span>{error}</span>
            </div>
          )}
        </div>
      ) : (
        /* Active Editor Grid */
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          {/* Left: File Info + Side-by-Side Live Preview + Primary Download */}
          <div className="space-y-5 lg:col-span-8">
            {/* Original File Summary Bar */}
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#E2E8F0] bg-[#FFFFFF] px-5 py-3.5 shadow-card">
              <div className="flex min-w-0 items-center gap-3">
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#FFF7ED] text-[#EA580C]">
                  <ImageIcon className="h-5 w-5" />
                </span>
                <div className="min-w-0">
                  <p className="truncate text-sm font-semibold text-[#0F172A]">
                    {file.name}
                  </p>
                  <p className="text-xs text-[#64748B]">
                    Original:{' '}
                    <span className="font-semibold text-[#0F172A]">
                      {originalDims.width} × {originalDims.height} px
                    </span>
                    {' · '}
                    <span className="font-semibold text-[#0F172A]">
                      {formatBytes(file.size)}
                    </span>
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2">
                <span className="inline-flex items-center gap-1.5 rounded-full border border-[#FED7AA] bg-[#FFF7ED] px-2.5 py-1 text-xs font-medium text-[#EA580C]">
                  <Sparkles className="h-3 w-3" />
                  {engineUsed === 'pillow' ? 'Pillow server fallback' : 'Instant browser Canvas'}
                </span>
                <button
                  type="button"
                  onClick={resetAll}
                  className="rounded-lg p-1.5 text-[#64748B] transition-colors hover:bg-[#F8FAFC] hover:text-[#0F172A]"
                  aria-label="Remove image"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            {/* Side-by-Side Live Preview */}
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              {/* Original Card */}
              <div className="flex flex-col overflow-hidden rounded-2xl border border-[#E2E8F0] bg-[#FFFFFF] shadow-card">
                <div className="flex items-center justify-between border-b border-[#E2E8F0] px-4 py-2.5">
                  <span className="text-xs font-semibold uppercase tracking-wider text-[#64748B]">
                    Original
                  </span>
                  <span className="text-xs font-medium text-[#0F172A]">
                    {originalDims.width} × {originalDims.height} px
                  </span>
                </div>
                <div
                  style={CHECKERBOARD_STYLE}
                  className="flex h-52 items-center justify-center p-4 sm:h-64"
                >
                  <img
                    src={originalUrl}
                    alt="Original upload"
                    className="max-h-full max-w-full rounded object-contain shadow-sm"
                  />
                </div>
                <div className="flex items-center justify-between border-t border-[#E2E8F0] bg-[#F8FAFC] px-4 py-2.5 text-xs text-[#64748B]">
                  <span>Original size</span>
                  <span className="font-semibold text-[#0F172A]">
                    {formatBytes(file.size)}
                  </span>
                </div>
              </div>

              {/* Resized Live Preview Card */}
              <div className="flex flex-col overflow-hidden rounded-2xl border border-[#FED7AA] bg-[#FFFFFF] shadow-card">
                <div className="flex items-center justify-between border-b border-[#FED7AA]/70 bg-[#FFF7ED]/50 px-4 py-2.5">
                  <span className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-[#EA580C]">
                    Resized Preview
                    {isUpdatingPreview && (
                      <Loader2 className="h-3 w-3 animate-spin text-[#EA580C]" />
                    )}
                  </span>
                  <span className="text-xs font-semibold text-[#0F172A]">
                    {displayTargetW} × {displayTargetH} px
                  </span>
                </div>
                <div
                  style={CHECKERBOARD_STYLE}
                  className="relative flex h-52 items-center justify-center p-4 sm:h-64"
                >
                  <img
                    src={previewUrl || originalUrl}
                    alt="Resized preview"
                    className={`max-h-full max-w-full rounded object-contain shadow-sm transition-opacity duration-150 ${
                      isUpdatingPreview ? 'opacity-70' : 'opacity-100'
                    }`}
                  />
                </div>
                <div className="flex items-center justify-between gap-2 border-t border-[#FED7AA]/70 bg-[#FFF7ED]/40 px-4 py-2.5 text-xs">
                  <span className="text-[#64748B]">
                    Est. {outputFormat === 'jpeg' ? 'JPG' : outputFormat.toUpperCase()} size
                  </span>
                  <div className="flex items-center gap-2">
                    {previewBlob ? (
                      <>
                        <span className="font-semibold text-[#0F172A]">
                          {formatBytes(previewBlob.size)}
                        </span>
                        {sizeDelta && (
                          <span
                            className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                              sizeDelta.tone === 'smaller'
                                ? 'bg-[#ECFDF5] text-[#059669]'
                                : sizeDelta.tone === 'larger'
                                  ? 'bg-[#FFF7ED] text-[#EA580C]'
                                  : 'bg-[#F1F5F9] text-[#64748B]'
                            }`}
                          >
                            {sizeDelta.label}
                          </span>
                        )}
                      </>
                    ) : shouldUseBackend ? (
                      <span className="font-medium text-[#64748B]">
                        Calculated by Pillow on download
                      </span>
                    ) : (
                      <span className="text-[#64748B]">Calculating…</span>
                    )}
                  </div>
                </div>
              </div>
            </div>

            {/* Download Action Bar */}
            <div className="flex flex-col gap-3 rounded-2xl border border-[#E2E8F0] bg-[#FFFFFF] p-4 shadow-card sm:flex-row sm:items-center sm:justify-between">
              <div className="flex flex-wrap items-center gap-2 text-xs text-[#64748B]">
                <span className="font-medium text-[#0F172A]">
                  {originalDims.width} × {originalDims.height}
                </span>
                <ArrowRight className="h-3.5 w-3.5 text-[#EA580C]" />
                <span className="font-semibold text-[#EA580C]">
                  {displayTargetW} × {displayTargetH} px
                </span>
                {isResizingAction && (
                  <span className="rounded-full border border-[#E2E8F0] bg-[#F8FAFC] px-2 py-0.5 font-medium text-[#64748B]">
                    {isResizingAction}
                  </span>
                )}
              </div>

              <button
                type="button"
                disabled={isDownloading || !displayTargetW || !displayTargetH}
                onClick={handleDownload}
                className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-[#2563EB] px-6 py-3 text-sm font-semibold text-[#FFFFFF] shadow-sm transition-colors hover:bg-[#1D4ED8] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#2563EB]/40 focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-60 sm:w-auto"
              >
                {isDownloading ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Resizing…
                  </>
                ) : (
                  <>
                    <Download className="h-4 w-4" />
                    Download Resized Image
                  </>
                )}
              </button>
            </div>

            {error && (
              <div
                role="alert"
                className="flex items-start gap-2.5 rounded-xl border border-[#FECACA] bg-[#FEF2F2] px-4 py-3 text-sm text-[#DC2626]"
              >
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-[#DC2626]" />
                <span>{error}</span>
              </div>
            )}
          </div>

          {/* Right: Controls Panel Card (#FFFFFF, border #E2E8F0) */}
          <aside className="lg:col-span-4">
            <div className="space-y-5 rounded-2xl border border-[#E2E8F0] bg-[#FFFFFF] p-6 shadow-card">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-semibold text-[#0F172A]">
                  Resize Settings
                </h2>
                <button
                  type="button"
                  onClick={() => applyPreset(100)}
                  className="text-xs font-medium text-[#EA580C] hover:underline"
                >
                  Reset 100%
                </button>
              </div>

              {/* Width & Height Inputs */}
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label
                    htmlFor="resize-width"
                    className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-[#64748B]"
                  >
                    Width (px)
                  </label>
                  <input
                    id="resize-width"
                    type="number"
                    min="1"
                    max={MAX_INPUT_DIMENSION}
                    value={width}
                    onChange={(e) => handleWidthChange(e.target.value)}
                    className="w-full rounded-lg border border-[#E2E8F0] bg-[#FFFFFF] px-3 py-2 text-sm font-semibold text-[#0F172A] transition-colors focus:border-[#EA580C] focus:outline-none focus:ring-2 focus:ring-[#EA580C]/20"
                  />
                </div>
                <div>
                  <label
                    htmlFor="resize-height"
                    className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-[#64748B]"
                  >
                    Height (px)
                  </label>
                  <input
                    id="resize-height"
                    type="number"
                    min="1"
                    max={MAX_INPUT_DIMENSION}
                    value={height}
                    onChange={(e) => handleHeightChange(e.target.value)}
                    className="w-full rounded-lg border border-[#E2E8F0] bg-[#FFFFFF] px-3 py-2 text-sm font-semibold text-[#0F172A] transition-colors focus:border-[#EA580C] focus:outline-none focus:ring-2 focus:ring-[#EA580C]/20"
                  />
                </div>
              </div>

              {/* Lock Aspect Ratio Toggle (enabled by default) */}
              <label className="flex cursor-pointer items-center justify-between gap-3 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3.5 py-2.5">
                <div className="flex items-center gap-2.5">
                  <span
                    className={`flex h-7 w-7 items-center justify-center rounded-lg ${
                      lockAspect
                        ? 'bg-[#FFF7ED] text-[#EA580C]'
                        : 'bg-[#FFFFFF] text-[#64748B] ring-1 ring-[#E2E8F0]'
                    }`}
                  >
                    {lockAspect ? (
                      <Lock className="h-3.5 w-3.5" />
                    ) : (
                      <Unlock className="h-3.5 w-3.5" />
                    )}
                  </span>
                  <span className="text-sm font-medium text-[#0F172A]">
                    Lock Aspect Ratio
                  </span>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={lockAspect}
                  onClick={handleToggleLock}
                  className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors duration-150 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#EA580C]/40 ${
                    lockAspect ? 'bg-[#EA580C]' : 'bg-[#CBD5E1]'
                  }`}
                >
                  <span
                    className={`inline-block h-4 w-4 transform rounded-full bg-[#FFFFFF] shadow-sm transition-transform duration-150 ${
                      lockAspect ? 'translate-x-6' : 'translate-x-1'
                    }`}
                  />
                </button>
              </label>

              {/* Quick Percentage Preset Pills */}
              <div>
                <label className="mb-2 block text-xs font-semibold uppercase tracking-wider text-[#64748B]">
                  Quick Presets
                </label>
                <div className="grid grid-cols-3 gap-2">
                  {PRESET_PERCENTAGES.map((pct) => {
                    const isActive = activePreset === pct;
                    return (
                      <button
                        key={pct}
                        type="button"
                        onClick={() => applyPreset(pct)}
                        className={`rounded-lg border px-3 py-1.5 text-sm font-medium transition-colors ${
                          isActive
                            ? 'border-[#EA580C] bg-[#FFF7ED] text-[#EA580C] shadow-sm'
                            : 'border-[#E2E8F0] bg-[#FFFFFF] text-[#64748B] hover:border-[#CBD5E1] hover:text-[#0F172A]'
                        }`}
                      >
                        {pct}%
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Output Format Selector */}
              <div>
                <label className="mb-2 block text-xs font-semibold uppercase tracking-wider text-[#64748B]">
                  Output Format
                </label>
                <div className="grid grid-cols-3 gap-2">
                  {FORMAT_OPTIONS.map((fmt) => {
                    const isActive = outputFormat === fmt.value;
                    return (
                      <button
                        key={fmt.value}
                        type="button"
                        onClick={() => setOutputFormat(fmt.value)}
                        className={`rounded-lg border px-3 py-2 text-sm font-medium transition-colors ${
                          isActive
                            ? 'border-[#EA580C] bg-[#FFF7ED] text-[#EA580C] shadow-sm'
                            : 'border-[#E2E8F0] bg-[#FFFFFF] text-[#64748B] hover:border-[#CBD5E1] hover:text-[#0F172A]'
                        }`}
                      >
                        {fmt.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Quality Slider (10% to 100%) for JPG / WebP */}
              {outputFormat !== 'png' ? (
                <div>
                  <div className="mb-2 flex items-center justify-between">
                    <label
                      htmlFor="quality-slider"
                      className="text-xs font-semibold uppercase tracking-wider text-[#64748B]"
                    >
                      Quality
                    </label>
                    <span className="rounded-md bg-[#FFF7ED] px-2 py-0.5 text-xs font-semibold text-[#EA580C]">
                      {quality}%
                    </span>
                  </div>
                  <input
                    id="quality-slider"
                    type="range"
                    min="10"
                    max="100"
                    step="5"
                    value={quality}
                    onChange={(e) => setQuality(Number(e.target.value))}
                    style={{ '--slider-accent': '#EA580C' }}
                    className="ff-slider w-full"
                  />
                  <div className="mt-1 flex justify-between text-[11px] text-[#64748B]">
                    <span>Smaller (10%)</span>
                    <span>Best (100%)</span>
                  </div>
                </div>
              ) : (
                <p className="rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 text-xs text-[#64748B]">
                  PNG uses lossless compression — switch to JPG or WebP to adjust the quality slider.
                </p>
              )}

              {/* Resampling Mode */}
              <div>
                <label
                  htmlFor="resampling-mode"
                  className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-[#64748B]"
                >
                  Scaling Method
                </label>
                <select
                  id="resampling-mode"
                  value={resampling}
                  onChange={(e) => setResampling(e.target.value)}
                  className="w-full rounded-lg border border-[#E2E8F0] bg-[#FFFFFF] px-3 py-2 text-sm font-medium text-[#0F172A] focus:border-[#EA580C] focus:outline-none focus:ring-2 focus:ring-[#EA580C]/20"
                >
                  <option value="smooth">Smooth (Best for Photos)</option>
                  <option value="crisp">Crisp (Graphics &amp; Text)</option>
                  <option value="pixelated">Nearest Neighbor (Pixel Art)</option>
                </select>
              </div>
            </div>
          </aside>
        </div>
      )}
    </section>
  );
}
