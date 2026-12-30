import { useState } from 'react';
import Navbar from './components/Navbar';
import ToolCard from './components/ToolCard';
import ToolWorkspace from './components/ToolWorkspace';
import PixelResizerWorkspace from './components/PixelResizerWorkspace';
import BackgroundRemoverWorkspace from './components/BackgroundRemoverWorkspace';
import { TOOLS, getToolById } from './data/tools';

export default function App() {
  const [activeToolId, setActiveToolId] = useState(null);
  const activeTool = getToolById(activeToolId);

  const handleSelectTool = (toolId) => {
    setActiveToolId(toolId);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleGoHome = () => {
    setActiveToolId(null);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  return (
    <div className="flex min-h-screen flex-col overflow-x-hidden bg-[#F8FAFC] text-[#0F172A]">
      <Navbar
        activeToolId={activeToolId}
        onSelectTool={handleSelectTool}
        onGoHome={handleGoHome}
      />

      <main className="flex-1">
        {activeTool ? (
          activeTool.id === 'pixel-resizer' ? (
            <PixelResizerWorkspace tool={activeTool} onBack={handleGoHome} />
          ) : activeTool.id === 'background-remover' ? (
            <BackgroundRemoverWorkspace tool={activeTool} onBack={handleGoHome} />
          ) : (
            <ToolWorkspace tool={activeTool} onBack={handleGoHome} />
          )
        ) : (
          <div className="view-enter mx-auto max-w-5xl px-4 pb-16 pt-10 sm:px-6 sm:pt-16 lg:px-8">
            {/* Minimal Hero Section */}
            <section className="mx-auto max-w-2xl text-center">
              <div className="mb-4 inline-flex max-w-full items-center rounded-full border border-[#BFDBFE]/70 bg-[#EFF6FF] px-3.5 py-1.5 text-xs font-semibold leading-snug text-[#2563EB] sm:text-sm">
                Convert, resize &amp; remove backgrounds — in one click.
              </div>
              <h1 className="text-2xl font-bold tracking-tight text-[#0F172A] sm:text-4xl lg:text-[2.75rem] lg:leading-[1.15]">
                All your document &amp; image conversions in one clean workspace
              </h1>
              <p className="mt-3 text-sm text-[#64748B] sm:mt-4 sm:text-base">
                Fast, clutter-free tools for documents and images — no sign-in required.
              </p>
            </section>

            {/* 2x2 Responsive Grid */}
            <section
              aria-label="Available tools"
              className="mt-8 grid grid-cols-1 gap-4 sm:mt-12 sm:gap-6 md:grid-cols-2"
            >
              {TOOLS.map((tool) => (
                <ToolCard key={tool.id} tool={tool} onSelect={handleSelectTool} />
              ))}
            </section>
          </div>
        )}
      </main>
    </div>
  );
}
