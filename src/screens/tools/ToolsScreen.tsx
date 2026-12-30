import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowRight, FolderPlus, FolderSearch, PencilLine, ShieldCheck, Wrench } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { PageHeader } from '@/components/layout/PageHeader';
import { FolderImportDialog } from '@/components/feedback/FolderImportDialog';
import { ROUTES } from '@/navigation/routes';
import { supportsDeviceFolderReview } from '@/services/tools/deviceFolder';

/**
 * Pantalla «Herramientas»: tres utilidades locales para la biblioteca.
 * En escritorio se llega desde la barra lateral; en móvil desde la cabecera.
 */
export function ToolsScreen() {
  const navigate = useNavigate();
  const [folderOpen, setFolderOpen] = useState(false);
  // Revisar una carpeta del dispositivo solo existe en el APK Android y en la app de Windows.
  const canReviewFolder = supportsDeviceFolderReview();

  return (
    <div className="tools-screen" data-testid="tools-screen">
      <PageHeader
        eyebrow="Pliego"
        title="Herramientas"
        subtitle={
          canReviewFolder
            ? 'Cuatro utilidades para cuidar y retocar tu biblioteca sin salir de la app.'
            : 'Tres utilidades para cuidar y retocar tu biblioteca sin salir de la app.'
        }
      />

      <div className="tools-grid">
        <article className="tool-card" data-testid="tool-edit">
          <span className="tool-card__icon tool-card__icon--edit" aria-hidden="true">
            <PencilLine size={24} />
          </span>
          <h2 className="tool-card__title">Editar un libro</h2>
          <p className="tool-card__text">
            Abre un EPUB y trabaja sobre sus capítulos: borra párrafos, escribe texto nuevo, cambia el formato o inserta
            imágenes desde tu dispositivo.
          </p>
          <ul className="tool-card__list">
            <li>Capítulos según el orden real del libro</li>
            <li>Negrita, cursiva, títulos, listas y párrafos</li>
            <li>Se guarda como versión editada; el original queda intacto</li>
          </ul>
          <div className="tool-card__action">
            <Button variant="primary" icon={<PencilLine size={17} />} iconRight={<ArrowRight size={16} />} onClick={() => navigate(ROUTES.toolsEditor)}>
              Editar un libro
            </Button>
          </div>
        </article>

        <article className="tool-card" data-testid="tool-review">
          <span className="tool-card__icon tool-card__icon--review" aria-hidden="true">
            <ShieldCheck size={24} />
          </span>
          <h2 className="tool-card__title">Revisar la biblioteca</h2>
          <p className="tool-card__text">
            Busca duplicados, archivos vacíos, libros deteriorados y libros muy pequeños. Decide tú qué conservar y elimina
            en lote solo lo que marques.
          </p>
          <ul className="tool-card__list">
            <li>Duplicados con recomendación de cuál conservar</li>
            <li>Vacíos y deteriorados pre-marcados, desmarcables</li>
            <li>Borrado completo: archivo, portada, progreso y anotaciones</li>
          </ul>
          <div className="tool-card__action">
            <Button variant="primary" icon={<ShieldCheck size={17} />} iconRight={<ArrowRight size={16} />} onClick={() => navigate(ROUTES.toolsReview)}>
              Revisar la biblioteca
            </Button>
          </div>
        </article>

        <article className="tool-card" data-testid="tool-folder">
          <span className="tool-card__icon tool-card__icon--folder" aria-hidden="true">
            <FolderPlus size={24} />
          </span>
          <h2 className="tool-card__title">Añadir una carpeta</h2>
          <p className="tool-card__text">
            Elige una carpeta y Pliego recorre también sus subcarpetas. Importa los formatos admitidos con el mismo flujo
            de siempre y te dice qué entró, qué era duplicado y qué no se admite.
          </p>
          <ul className="tool-card__list">
            <li>EPUB, PDF, TXT, MD, FB2, CBZ, CBR, DOCX y RTF</li>
            <li>Detecta duplicados y archivos dañados</li>
            <li>Resumen con añadidos, duplicados, no admitidos y errores</li>
          </ul>
          <div className="tool-card__action">
            <Button variant="primary" icon={<FolderPlus size={17} />} iconRight={<ArrowRight size={16} />} onClick={() => setFolderOpen(true)}>
              Añadir una carpeta
            </Button>
          </div>
        </article>
        {canReviewFolder && (
          <article className="tool-card" data-testid="tool-device-folder">
            <span className="tool-card__icon tool-card__icon--device" aria-hidden="true">
              <FolderSearch size={24} />
            </span>
            <h2 className="tool-card__title">Revisar una carpeta</h2>
            <p className="tool-card__text">
              Elige una carpeta del dispositivo sin importarla a tu biblioteca: Pliego busca duplicados, archivos de 0 KB y
              dañados, y puede escribir en sus EPUB los metadatos que edites en la app.
            </p>
            <ul className="tool-card__list">
              <li>Duplicados, 0 KB y dañados con borrado en lote</li>
              <li>Revisa también subcarpetas, sin mover ni añadir nada</li>
              <li>Aplica los metadatos de Pliego a los EPUB de esa carpeta</li>
            </ul>
            <div className="tool-card__action">
              <Button
                variant="primary"
                icon={<FolderSearch size={17} />}
                iconRight={<ArrowRight size={16} />}
                onClick={() => navigate(ROUTES.toolsFolder)}
              >
                Revisar una carpeta
              </Button>
            </div>
          </article>
        )}
      </div>

      <div className="tools-foot">
        <span className="tools-foot__icon" aria-hidden="true">
          <Wrench size={16} />
        </span>
        <p>
          Todo se procesa en tu dispositivo: tus libros no salen de Pliego. Las herramientas actúan sobre la copia que Pliego
          guarda en su biblioteca; la de revisar una carpeta solo lee y escribe en la carpeta que elijas.
        </p>
      </div>

      <FolderImportDialog open={folderOpen} onClose={() => setFolderOpen(false)} />
    </div>
  );
}
