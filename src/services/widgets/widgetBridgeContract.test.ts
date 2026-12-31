import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Contrato entre la web y el APK Android para los widgets de la pantalla de
 * inicio: el puente que llama la web tiene que existir en MainActivity.java,
 * los cuatro receptores en el manifiesto y sus recursos en android/res.
 */
function source(relative: string): string {
  return readFileSync(resolve(process.cwd(), relative), 'utf8');
}
function exists(relative: string): boolean {
  return existsSync(resolve(process.cwd(), relative));
}

const java = source('android/src/com/alefthau/pliego/MainActivity.java');
const manifest = source('android/AndroidManifest.xml');
const env = source('src/utils/env.ts');

describe('puente Android de widgets (MainActivity.java)', () => {
  it('updateWidgets(json) existe, guarda los datos y repinta los widgets', () => {
    const start = java.indexOf('public boolean updateWidgets(');
    expect(start).toBeGreaterThan(-1);
    expect(java.slice(start - 200, start)).toContain('@JavascriptInterface');
    const block = java.slice(start, java.indexOf('public boolean pinWidget('));
    expect(block).toContain('WidgetStore.save(MainActivity.this, json)');
    expect(block).toContain('WidgetProvider.refreshAll(MainActivity.this)');
  });

  it('pinWidget(tipo) pide al sistema añadir el widget y conoce los cuatro tipos', () => {
    const start = java.indexOf('public boolean pinWidget(');
    expect(start).toBeGreaterThan(-1);
    expect(java.slice(start - 200, start)).toContain('@JavascriptInterface');
    const block = java.slice(start, java.indexOf('private static Class<? extends WidgetProvider> widgetProviderFor'));
    expect(block).toContain('manager.isRequestPinAppWidgetSupported()');
    expect(block).toContain('manager.requestPinAppWidget(component, null, null)');
    const mapper = java.slice(java.indexOf('private static Class<? extends WidgetProvider> widgetProviderFor'));
    for (const kind of ['nowReading', 'diary', 'notes', 'topRated']) {
      expect(mapper).toContain(`"${kind}"`);
    }
    expect(mapper).toContain('NowReadingWidget.class');
    expect(mapper).toContain('LatestDiaryWidget.class');
    expect(mapper).toContain('LatestNotesWidget.class');
    expect(mapper).toContain('TopRatedWidget.class');
  });

  it('al tocar un widget abre la ruta interna (por ejemplo /read/<libro>)', () => {
    expect(java).toContain('public static final String EXTRA_ROUTE = "pliego_route"');
    expect(java).toContain('window.location.hash=');
    expect(java).toContain('protected void onNewIntent(Intent intent)');
    expect(java).toContain('handleWidgetIntent(intent)');
    expect(java).toContain('applyPendingRoute()');
    const nowReading = source('android/src/com/alefthau/pliego/NowReadingWidget.java');
    expect(nowReading).toContain('"/read/"');
    expect(nowReading).toContain('openRoute(context, routeOf(item,');
    expect(nowReading).toContain('R.id.widget_progress');
    expect(nowReading).toContain('bindCover(');
  });

  it('los datos se guardan en SharedPreferences y las portadas en archivos privados', () => {
    const store = source('android/src/com/alefthau/pliego/WidgetStore.java');
    expect(store).toContain('getSharedPreferences(PREFS, Context.MODE_PRIVATE)');
    expect(store).toContain('widgets/covers');
    expect(store).toContain('Base64.decode(');
    expect(store).toContain('FileOutputStream');
    expect(store).toContain('cleanupCovers');
    const provider = source('android/src/com/alefthau/pliego/WidgetProvider.java');
    expect(provider).toContain('extends AppWidgetProvider');
    expect(provider).toContain('PendingIntent.FLAG_IMMUTABLE');
    expect(provider).toContain('refreshAll(Context context)');
    expect(provider).toContain('BitmapFactory.decodeFile');
    expect(provider).toContain('\\u2605');
  });

  it('el manifiesto declara los cuatro receptores APPWIDGET_UPDATE con su proveedor', () => {
    const receivers = ['NowReadingWidget', 'LatestDiaryWidget', 'LatestNotesWidget', 'TopRatedWidget'];
    for (const name of receivers) {
      expect(manifest).toContain(`android:name=".${name}"`);
    }
    expect(manifest.match(/android\.appwidget\.action\.APPWIDGET_UPDATE/g)?.length).toBe(4);
    expect(manifest.match(/android:name="android\.appwidget\.provider"/g)?.length).toBe(4);
    expect(manifest).toContain('@xml/widget_now_reading_info');
    expect(manifest).toContain('@xml/widget_diary_info');
    expect(manifest).toContain('@xml/widget_notes_info');
    expect(manifest).toContain('@xml/widget_top_rated_info');
  });

  it('los recursos de los widgets existen y mantienen el diseño de Pliego', () => {
    for (const file of [
      'android/res/layout/widget_now_reading.xml',
      'android/res/layout/widget_now_reading_row.xml',
      'android/res/layout/widget_diary.xml',
      'android/res/layout/widget_notes.xml',
      'android/res/layout/widget_top_rated.xml',
      'android/res/layout/widget_text_row.xml',
      'android/res/layout/widget_rated_row.xml',
      'android/res/xml/widget_now_reading_info.xml',
      'android/res/xml/widget_diary_info.xml',
      'android/res/xml/widget_notes_info.xml',
      'android/res/xml/widget_top_rated_info.xml',
      'android/res/drawable/widget_bg.xml',
      'android/res/drawable/widget_progress.xml',
      'android/src/com/alefthau/pliego/WidgetStore.java',
      'android/src/com/alefthau/pliego/WidgetProvider.java',
      'android/src/com/alefthau/pliego/NowReadingWidget.java',
      'android/src/com/alefthau/pliego/LatestDiaryWidget.java',
      'android/src/com/alefthau/pliego/LatestNotesWidget.java',
      'android/src/com/alefthau/pliego/TopRatedWidget.java',
    ]) {
      expect(exists(file), `falta ${file}`).toBe(true);
    }
    const colors = source('android/res/values/colors.xml');
    expect(colors).toContain('<color name="widget_paper">#F4EFE6</color>');
    expect(colors).toContain('<color name="widget_accent">#1E5B54</color>');
    const strings = source('android/res/values/strings.xml');
    for (const label of ['Leyendo ahora', 'Último diario', 'Últimas notas', 'Mejor valorados']) {
      expect(strings).toContain(label);
    }
    for (const file of ['widget_now_reading_info.xml', 'widget_diary_info.xml', 'widget_notes_info.xml', 'widget_top_rated_info.xml']) {
      const info = source(`android/res/xml/${file}`);
      expect(info).toContain('android:updatePeriodMillis="0"');
      expect(info).toContain('android:resizeMode="horizontal|vertical"');
      expect(info).toContain('android:widgetCategory="home_screen"');
    }
  });
});

describe('tipos del puente que usa la web', () => {
  it('env.ts declara updateWidgets y pinWidget como funciones opcionales', () => {
    expect(env).toContain('updateWidgets?: (json: string) => boolean;');
    expect(env).toContain('pinWidget?: (kind: string) => boolean;');
  });
});
