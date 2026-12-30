import { useState } from 'react';
import { Layers, Menu, X } from 'lucide-react';
import { TOOLS } from '../data/tools';

export default function Navbar({ activeToolId, onSelectTool, onGoHome }) {
  const [menuOpen, setMenuOpen] = useState(false);

  const handleSelect = (toolId) => {
    setMenuOpen(false);
    onSelectTool(toolId);
  };

  const handleHome = () => {
    setMenuOpen(false);
    onGoHome();
  };

  return (
    <header className="sticky top-0 z-40 border-b border-[#E2E8F0] bg-[#FFFFFF]/95 backdrop-blur-md">
      <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-4 px-4 sm:px-6 lg:px-8">
        <button
          type="button"
          onClick={handleHome}
          className="group flex shrink-0 items-center gap-2.5 rounded-lg py-1 pr-2 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#2563EB]/40"
        >
          <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#EFF6FF] text-[#2563EB] ring-1 ring-[#BFDBFE]/60 transition-transform duration-200 group-hover:scale-105">
            <Layers className="h-5 w-5" strokeWidth={2.2} />
          </span>
          <span className="text-lg font-bold tracking-tight text-[#0F172A]">
            File<span className="text-[#2563EB]">Fusion</span>
          </span>
        </button>

        {/* Desktop navigation */}
        <nav aria-label="Tools navigation" className="hidden items-center gap-1 md:flex">
          {TOOLS.map((tool) => {
            const isActive = activeToolId === tool.id;
            return (
              <button
                key={tool.id}
                type="button"
                onClick={() => handleSelect(tool.id)}
                style={
                  isActive
                    ? { backgroundColor: tool.iconBg, color: tool.accent }
                    : undefined
                }
                className={`whitespace-nowrap rounded-lg px-3 py-1.5 text-sm font-medium transition-colors duration-150 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#2563EB]/40 ${
                  isActive
                    ? 'shadow-sm ring-1 ring-inset ring-[#E2E8F0]'
                    : 'text-[#64748B] hover:bg-[#F8FAFC] hover:text-[#0F172A]'
                }`}
              >
                {tool.shortName}
              </button>
            );
          })}
        </nav>

        {/* Mobile hamburger toggle */}
        <button
          type="button"
          onClick={() => setMenuOpen((prev) => !prev)}
          aria-expanded={menuOpen}
          aria-label={menuOpen ? 'Close tools menu' : 'Open tools menu'}
          className="inline-flex h-10 w-10 items-center justify-center rounded-lg border border-[#E2E8F0] bg-[#FFFFFF] text-[#0F172A] transition-colors hover:bg-[#F8FAFC] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#2563EB]/40 md:hidden"
        >
          {menuOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
        </button>
      </div>

      {/* Mobile collapsible dropdown */}
      {menuOpen && (
        <nav
          aria-label="Mobile tools navigation"
          className="border-t border-[#E2E8F0] bg-[#FFFFFF] px-4 py-3 shadow-sm md:hidden"
        >
          <div className="mx-auto flex max-w-6xl flex-col gap-1.5">
            {TOOLS.map((tool) => {
              const Icon = tool.icon;
              const isActive = activeToolId === tool.id;
              return (
                <button
                  key={tool.id}
                  type="button"
                  onClick={() => handleSelect(tool.id)}
                  style={
                    isActive
                      ? { backgroundColor: tool.iconBg, color: tool.accent }
                      : undefined
                  }
                  className={`flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-sm font-medium transition-colors ${
                    isActive
                      ? 'ring-1 ring-inset ring-[#E2E8F0]'
                      : 'text-[#0F172A] hover:bg-[#F8FAFC]'
                  }`}
                >
                  <span
                    style={{ backgroundColor: tool.iconBg, color: tool.accent }}
                    className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg"
                  >
                    <Icon className="h-4 w-4" strokeWidth={2} />
                  </span>
                  <span>{tool.name}</span>
                </button>
              );
            })}
          </div>
        </nav>
      )}
    </header>
  );
}
