package com.alefthau.pliego;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.net.Uri;
import android.view.View;
import android.widget.RemoteViews;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.File;
import java.time.Instant;
import java.time.ZoneId;
import java.time.ZonedDateTime;
import java.time.format.DateTimeFormatter;
import java.util.Locale;

/**
 * Base de los widgets de Pliego en la pantalla de inicio.
 *
 * Todos leen el mismo JSON que guarda WidgetStore (sin abrir la app ni tocar
 * la red) y pintan sus filas con RemoteViews. Al tocar una fila se abre
 * MainActivity con una ruta interna (por ejemplo /read/<libro>) para seguir
 * leyendo donde se dejó.
 */
public abstract class WidgetProvider extends AppWidgetProvider {
    private static final int MAX_COVER_WIDTH = 240;
    private static final int MAX_COVER_HEIGHT = 360;

    protected abstract int layoutRes();

    protected abstract RemoteViews buildViews(Context context, JSONObject data, int widgetId);

    @Override
    public void onUpdate(Context context, AppWidgetManager appWidgetManager, int[] appWidgetIds) {
        if (appWidgetIds == null || appWidgetIds.length == 0) return;
        JSONObject data = WidgetStore.load(context);
        for (int widgetId : appWidgetIds) {
            appWidgetManager.updateAppWidget(widgetId, buildViews(context, data, widgetId));
        }
    }

    /** Reconoce los widgets colocados de un proveedor concreto y los repinta. */
    static void refresh(Context context, Class<? extends WidgetProvider> providerClass) {
        Context app = context.getApplicationContext();
        AppWidgetManager manager = AppWidgetManager.getInstance(app);
        int[] ids = manager.getAppWidgetIds(new ComponentName(app, providerClass));
        if (ids == null || ids.length == 0) return;
        WidgetProvider provider;
        try {
            provider = providerClass.getDeclaredConstructor().newInstance();
        } catch (Exception e) {
            return;
        }
        JSONObject data = WidgetStore.load(app);
        for (int widgetId : ids) {
            manager.updateAppWidget(widgetId, provider.buildViews(app, data, widgetId));
        }
    }

    /** Repinta los cuatro widgets que el usuario tenga colocados en la pantalla de inicio. */
    public static void refreshAll(Context context) {
        refresh(context, NowReadingWidget.class);
        refresh(context, LatestDiaryWidget.class);
        refresh(context, LatestNotesWidget.class);
        refresh(context, TopRatedWidget.class);
    }

    protected static void bindEmpty(RemoteViews views, boolean empty) {
        views.setViewVisibility(R.id.widget_empty, empty ? View.VISIBLE : View.GONE);
        views.setViewVisibility(R.id.widget_rows, empty ? View.GONE : View.VISIBLE);
    }

    protected static PendingIntent openRoute(Context context, String route, int requestCode) {
        Intent intent = new Intent(context, MainActivity.class);
        intent.setAction(Intent.ACTION_VIEW);
        intent.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        intent.putExtra(MainActivity.EXTRA_ROUTE, route);
        // El data URI hace único cada destino aunque dos filas compartan requestCode.
        intent.setData(Uri.parse("pliego://open" + route));
        return PendingIntent.getActivity(
                context,
                requestCode,
                intent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );
    }

    protected static String routeOf(JSONObject item, String fallback) {
        String route = item.optString("route", "");
        return route.isEmpty() ? fallback : route;
    }

    protected static int clamp(int value, int min, int max) {
        return Math.max(min, Math.min(max, value));
    }

    protected static void bindCover(RemoteViews views, int viewId, String coverPath) {
        Bitmap bitmap = decodeCover(coverPath);
        if (bitmap != null) {
            views.setImageViewBitmap(viewId, bitmap);
        } else {
            views.setImageViewResource(viewId, R.drawable.widget_cover_placeholder);
        }
    }

    private static Bitmap decodeCover(String path) {
        if (path == null || path.isEmpty()) return null;
        File file = new File(path);
        if (!file.exists() || !file.isFile()) return null;
        try {
            BitmapFactory.Options bounds = new BitmapFactory.Options();
            bounds.inJustDecodeBounds = true;
            BitmapFactory.decodeFile(path, bounds);
            int sample = 1;
            while (bounds.outWidth > 0 && bounds.outHeight > 0
                    && (bounds.outWidth / sample > MAX_COVER_WIDTH * 2
                    || bounds.outHeight / sample > MAX_COVER_HEIGHT * 2)) {
                sample *= 2;
            }
            BitmapFactory.Options options = new BitmapFactory.Options();
            options.inSampleSize = sample;
            return BitmapFactory.decodeFile(path, options);
        } catch (Exception e) {
            return null;
        }
    }

    protected static String formatDate(String iso) {
        if (iso == null || iso.isEmpty()) return "";
        try {
            Instant instant = Instant.parse(iso);
            ZonedDateTime local = instant.atZone(ZoneId.systemDefault());
            return DateTimeFormatter.ofPattern("d MMM yyyy", new Locale("es", "ES")).format(local);
        } catch (Exception e) {
            return "";
        }
    }

    /** Cinco caracteres de estrella, rellenos hasta la valoración (1 a 5). */
    protected static String stars(int rating) {
        int filled = clamp(rating, 0, 5);
        StringBuilder builder = new StringBuilder(5);
        for (int i = 0; i < 5; i++) {
            builder.append(i < filled ? '\u2605' : '\u2606');
        }
        return builder.toString();
    }

    protected static JSONArray listOf(JSONObject data, String key) {
        JSONArray list = data.optJSONArray(key);
        return list == null ? new JSONArray() : list;
    }

    protected static String titleOf(JSONObject item, String fallback) {
        String title = item.optString("title", "").trim();
        return title.isEmpty() ? fallback : title;
    }
}
