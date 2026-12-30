import { Route, Routes } from 'react-router-dom';
import { LibraryScreen } from '@/screens/library/LibraryScreen';
import { SearchScreen } from '@/screens/search/SearchScreen';
import { BookDetailScreen } from '@/screens/book/BookDetailScreen';
import { CollectionsScreen } from '@/screens/collections/CollectionsScreen';
import { CollectionDetailScreen } from '@/screens/collections/CollectionDetailScreen';
import { DiaryScreen } from '@/screens/diary/DiaryScreen';
import { DiaryEntryScreen } from '@/screens/diary/DiaryEntryScreen';
import { SeriesScreen } from '@/screens/series/SeriesScreen';
import { SourcesScreen } from '@/screens/sources/SourcesScreen';
import { OpdsBrowserScreen } from '@/screens/sources/OpdsBrowserScreen';
import { CloudBrowserScreen } from '@/screens/sources/CloudBrowserScreen';
import { SharedLibraryScreen } from '@/screens/shared/SharedLibraryScreen';
import { OpenCatalogScreen } from '@/screens/shared/OpenCatalogScreen';
import { TranslationsScreen } from '@/screens/translations/TranslationsScreen';
import { SettingsScreen } from '@/screens/settings/SettingsScreen';
import { ToolsScreen } from '@/screens/tools/ToolsScreen';
import { EpubEditorScreen } from '@/screens/tools/EpubEditorScreen';
import { LibraryReviewScreen } from '@/screens/tools/LibraryReviewScreen';
import { FolderReviewScreen } from '@/screens/tools/FolderReviewScreen';
import { NotFoundScreen } from '@/screens/not-found/NotFoundScreen';
import { ReaderScreen } from '@/screens/reader/ReaderScreen';
import { AppShell } from './AppShell';
import { ROUTE_PATTERNS, ROUTES } from './routes';

/** Tabla de rutas. Con HashRouter todas las direcciones viven tras «#». */
export function AppRoutes() {
  return (
    <Routes>
      {/* El lector ocupa toda la ventana: vive fuera de la estructura común. */}
      <Route path={ROUTE_PATTERNS.reader} element={<ReaderScreen />} />
      <Route element={<AppShell />}>
        <Route path={ROUTES.library} element={<LibraryScreen />} />
        <Route path={ROUTES.search} element={<SearchScreen />} />
        <Route path={ROUTE_PATTERNS.book} element={<BookDetailScreen />} />
        <Route path={ROUTES.collections} element={<CollectionsScreen />} />
        <Route path={ROUTE_PATTERNS.collection} element={<CollectionDetailScreen />} />
        <Route path={ROUTES.diary} element={<DiaryScreen />} />
        <Route path={ROUTE_PATTERNS.diaryEntry} element={<DiaryEntryScreen />} />
        <Route path={ROUTE_PATTERNS.series} element={<SeriesScreen />} />
        <Route path={ROUTES.sources} element={<SourcesScreen />} />
        <Route path={ROUTE_PATTERNS.sourceBrowser} element={<OpdsBrowserScreen />} />
        <Route path={ROUTE_PATTERNS.cloudBrowser} element={<CloudBrowserScreen />} />
        <Route path={ROUTES.sharedLibrary} element={<SharedLibraryScreen />} />
        <Route path={ROUTES.openCatalog} element={<OpenCatalogScreen />} />
        <Route path={ROUTES.translations} element={<TranslationsScreen />} />
        <Route path={ROUTES.tools} element={<ToolsScreen />} />
        <Route path={ROUTES.toolsEditor} element={<EpubEditorScreen />} />
        <Route path={ROUTE_PATTERNS.toolsEditorBook} element={<EpubEditorScreen />} />
        <Route path={ROUTES.toolsReview} element={<LibraryReviewScreen />} />
        <Route path={ROUTES.toolsFolder} element={<FolderReviewScreen />} />
        <Route path={ROUTES.settings} element={<SettingsScreen />} />
        <Route path={ROUTE_PATTERNS.settingsSection} element={<SettingsScreen />} />
        <Route path="*" element={<NotFoundScreen />} />
      </Route>
    </Routes>
  );
}
