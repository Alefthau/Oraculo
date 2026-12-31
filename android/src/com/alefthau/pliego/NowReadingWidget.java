package com.alefthau.pliego;

import android.content.Context;
import android.widget.RemoteViews;

import org.json.JSONArray;
import org.json.JSONObject;

/** Widget «Leyendo ahora»: portada, título, autor y progreso del libro en curso. */
public class NowReadingWidget extends WidgetProvider {
    private static final int MAX_ROWS = 3;

    @Override
    protected int layoutRes() {
        return R.layout.widget_now_reading;
    }

    @Override
    protected RemoteViews buildViews(Context context, JSONObject data, int widgetId) {
        RemoteViews views = new RemoteViews(context.getPackageName(), R.layout.widget_now_reading);
        views.setOnClickPendingIntent(R.id.widget_header, openRoute(context, "/", widgetId * 100 + 99));
        JSONArray items = listOf(data, "nowReading");
        views.removeAllViews(R.id.widget_rows);
        int shown = 0;
        for (int i = 0; i < items.length() && shown < MAX_ROWS; i++) {
            JSONObject item = items.optJSONObject(i);
            if (item == null) continue;
            String id = item.optString("id", "");
            if (id.isEmpty()) continue;
            RemoteViews row = new RemoteViews(context.getPackageName(), R.layout.widget_now_reading_row);
            row.setTextViewText(R.id.widget_row_title, titleOf(item, context.getString(R.string.widget_diary_untitled)));
            row.setTextViewText(R.id.widget_row_author, item.optString("author", ""));
            int progress = clamp(item.optInt("progress", 0), 0, 100);
            row.setProgressBar(R.id.widget_progress, 100, progress, false);
            row.setTextViewText(R.id.widget_row_progress, progress + " % leído");
            bindCover(row, R.id.widget_cover, item.optString("coverPath", ""));
            row.setOnClickPendingIntent(
                    R.id.widget_row,
                    openRoute(context, routeOf(item, "/read/" + id), widgetId * 100 + shown)
            );
            views.addView(R.id.widget_rows, row);
            shown++;
        }
        bindEmpty(views, shown == 0);
        return views;
    }
}
