import { useState } from 'react';
import { Images, List } from 'lucide-react';
import { SegmentedControl } from '@/components/ui/Controls';
import type { PdfEngine } from '@/reader/pdf/PdfEngine';
import type { PdfOutlineEntry } from '@/reader/pdf/pdfOutline';
import { PdfOutlinePanel } from './PdfOutlinePanel';
import { PdfThumbnailsPanel } from './PdfThumbnailsPanel';
import type { PdfNavTab } from './pdfPanels';

export interface PdfNavigationPanelProps {
  engine: PdfEngine;
  outline: PdfOutlineEntry[];
  currentPage: number;
  pageCount: number;
  onSelectPage: (page: number) => void;
}

/** Navegación del PDF: índice interno del documento y miniaturas de páginas. */
export function PdfNavigationPanel({ engine, outline, currentPage, pageCount, onSelectPage }: PdfNavigationPanelProps) {
  const [tab, setTab] = useState<PdfNavTab>(outline.length > 0 ? 'outline' : 'thumbs');
  return (
    <div className="pdf-nav">
      <SegmentedControl<PdfNavTab>
        ariaLabel="Tipo de navegación"
        value={tab}
        onChange={setTab}
        options={[
          { value: 'outline', label: 'Índice', icon: <List size={15} /> },
          { value: 'thumbs', label: 'Miniaturas', icon: <Images size={15} /> },
        ]}
      />
      {tab === 'outline' ? (
        <PdfOutlinePanel
          entries={outline}
          currentPage={currentPage}
          onSelect={(entry) => {
            if (entry.page != null) onSelectPage(entry.page);
          }}
        />
      ) : (
        <PdfThumbnailsPanel engine={engine} pageCount={pageCount} currentPage={currentPage} onSelect={onSelectPage} />
      )}
    </div>
  );
}
