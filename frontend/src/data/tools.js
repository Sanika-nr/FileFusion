import { FileText, FileType2, Scissors, Maximize2 } from 'lucide-react';

export const TOOLS = [
  {
    id: 'word-to-pdf',
    name: 'Word to PDF',
    shortName: 'Word to PDF',
    category: 'Document',
    description:
      'Convert DOC and DOCX files into crisp, print-ready PDF documents while keeping fonts and layout intact.',
    accent: '#2563EB',
    iconBg: '#EFF6FF',
    borderHover: '#BFDBFE',
    accept:
      '.doc,.docx,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    extensions: ['.doc', '.docx'],
    formatsLabel: 'DOC, DOCX',
    outputLabel: 'PDF',
    icon: FileText,
    actionLabel: 'Convert to PDF',
  },
  {
    id: 'pdf-to-word',
    name: 'PDF to Word',
    shortName: 'PDF to Word',
    category: 'Document',
    description:
      'Turn static PDF files into clean, editable Word documents ready for quick revisions and collaboration.',
    accent: '#7C3AED',
    iconBg: '#F5F3FF',
    borderHover: '#DDD6FE',
    accept: '.pdf,application/pdf',
    extensions: ['.pdf'],
    formatsLabel: 'PDF',
    outputLabel: 'DOCX',
    icon: FileType2,
    actionLabel: 'Convert to Word',
  },
  {
    id: 'background-remover',
    name: 'Background Remover',
    shortName: 'Background Remover',
    category: 'Image',
    description:
      'Cleanly isolate subjects from photos and export transparent PNGs.',
    accent: '#059669',
    iconBg: '#ECFDF5',
    borderHover: '#A7F3D0',
    accept: '.png,.jpg,.jpeg,.webp,image/png,image/jpeg,image/webp',
    extensions: ['.png', '.jpg', '.jpeg', '.webp'],
    formatsLabel: 'PNG, JPG, WEBP',
    outputLabel: 'PNG',
    icon: Scissors,
    actionLabel: 'Remove Background',
  },
  {
    id: 'pixel-resizer',
    name: 'Pixel Reducer & Increaser',
    shortName: 'Pixel Resizer',
    category: 'Image',
    description:
      'Downscale oversized images or upscale dimensions cleanly by percentage or exact pixel width and height.',
    accent: '#EA580C',
    iconBg: '#FFF7ED',
    borderHover: '#FED7AA',
    accept: '.png,.jpg,.jpeg,.webp,image/png,image/jpeg,image/webp',
    extensions: ['.png', '.jpg', '.jpeg', '.webp'],
    formatsLabel: 'PNG, JPG, WEBP',
    outputLabel: 'PNG / JPG / WEBP',
    icon: Maximize2,
    actionLabel: 'Resize Image',
  },
];

export const getToolById = (id) => TOOLS.find((tool) => tool.id === id) || null;
