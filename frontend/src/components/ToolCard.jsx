import { ArrowRight } from 'lucide-react';

export default function ToolCard({ tool, onSelect }) {
  const Icon = tool.icon;

  return (
    <button
      type="button"
      onClick={() => onSelect(tool.id)}
      style={{ '--card-accent': tool.accent, '--card-border-hover': tool.borderHover }}
      className="group relative flex h-full w-full flex-col rounded-2xl border border-[#E2E8F0] bg-[#FFFFFF] p-6 text-left shadow-card transition-all duration-200 hover:-translate-y-0.5 hover:border-[var(--card-border-hover)] hover:shadow-card-hover focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--card-accent)]/40 sm:p-7"
    >
      <div className="flex w-full items-start justify-between gap-4">
        <span
          style={{ backgroundColor: tool.iconBg, color: tool.accent }}
          className="flex h-12 w-12 items-center justify-center rounded-xl transition-transform duration-200 group-hover:scale-105"
        >
          <Icon className="h-6 w-6" strokeWidth={2} />
        </span>

        <span className="rounded-full border border-[#E2E8F0] bg-[#F8FAFC] px-2.5 py-1 text-xs font-medium text-[#64748B]">
          {tool.category}
        </span>
      </div>

      <h2 className="mt-5 text-lg font-semibold tracking-tight text-[#0F172A]">
        {tool.name}
      </h2>

      <p className="mt-2 flex-1 text-sm leading-relaxed text-[#64748B]">
        {tool.description}
      </p>

      <div className="mt-6 flex w-full items-center justify-between border-t border-[#E2E8F0] pt-4">
        <span className="text-xs font-medium text-[#64748B]">
          {tool.formatsLabel} → {tool.outputLabel}
        </span>

        <span
          style={{ color: tool.accent }}
          className="inline-flex items-center gap-1 text-sm font-semibold transition-transform duration-200 group-hover:translate-x-0.5"
        >
          Open
          <ArrowRight className="h-4 w-4" strokeWidth={2.2} />
        </span>
      </div>
    </button>
  );
}
