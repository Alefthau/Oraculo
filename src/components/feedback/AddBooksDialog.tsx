import { BookPlus, FileText } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Dialog } from '@/components/ui/Dialog';
import { IMPORT_FORMATS_BY_PHASE } from '@/services/library/importFormats';
import { ROUTES } from '@/navigation/routes';

/**
 * «Añadir libros»: informa de los formatos y de la fase en la que se activa la
 * importación local. No abre un selector de archivos que aún no puede procesar.
 */
export function AddBooksDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const navigate = useNavigate();
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Añadir libros"
      description="Fase 2 · Importación local"
      icon={<BookPlus size={20} />}
      size="md"
      footer={
        <>
          <Button
            variant="ghost"
            icon={<FileText size={16} />}
            onClick={() => {
              onClose();
              navigate(ROUTES.sources);
            }}
          >
            Explorar fuentes
          </Button>
          <Button variant="primary" onClick={onClose}>
            Entendido
          </Button>
        </>
      }
    >
      <p className="pending__summary">
        La importación de archivos desde tu dispositivo llegará en la Fase 2. Folio leerá el archivo, extraerá la portada y
        los metadatos, detectará duplicados y lo añadirá a tu biblioteca. Estos son los formatos previstos:
      </p>
      <div className="format-groups">
        {IMPORT_FORMATS_BY_PHASE.map((group) => (
          <div key={group.phase} className="format-group">
            <div className="format-group__head">
              <span className="format-group__title">{group.phase === 2 ? 'Importación directa' : 'Conversión'}</span>
              <Badge tone="outline">Fase {group.phase}</Badge>
            </div>
            <ul className="format-list">
              {group.formats.map((format) => (
                <li key={format.format} className="format-list__item">
                  <span className="format-list__label">{format.label}</span>
                  <span className="format-list__ext">{format.extensions.join(' · ')}</span>
                  {format.note && <span className="format-list__note">{format.note}</span>}
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
      <p className="pending__note">
        <span>Mientras tanto puedes cargar la biblioteca de demostración desde Ajustes › Biblioteca.</span>
      </p>
    </Dialog>
  );
}
