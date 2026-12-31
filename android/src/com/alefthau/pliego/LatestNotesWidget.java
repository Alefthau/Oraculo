package com.alefthau.pliego;

import android.content.Context;
import android.widget.RemoteViews;

import org.json.JSONArray;
import org.json.JSONObject;

/** Widget «Últimas notas»: anotaciones, subrayados y pasajes guardados. */
public class LatestNotesWidget extends WidgetProvider {
    private static final int MAX_ROWS = 4;

    @Override
    protected int layoutRes() {
        return R.layout.widget_notes;
    }

    @Override
    protected RemoteViews buildViews(Context context, JSONObject data, int widgetId) {
        RemoteViews views = new RemoteViews(context.getPackageName(), R.layout.widget_notes);
        views.setOnClickPendingIntent(R.id.widget_header, openRoute(context, "/", widgetId * 100 + 99));
        JSONArray items = listOf(data, "notes");
        views.removeAllViews(R.id.widget_rows);
        int shown = 0;
        for (int i = 0; i < items.length() && shown < MAX_ROWS; i++) {
            JSONObject item = items.optJSONObject(i);
            if (item == null) continue;
            String bookId = item.optString("bookId", "");
            if (bookId.isEmpty()) continue;
            RemoteViews row = new RemoteViews(context.getPackageName(), R.layout.widget_text_row);
            row.setTextViewText(R.id.widget_row_title, titleOf(item, context.getString(R.string.app_name)));
            row.setTextViewText(R.id.widget_row_meta, formatDate(item.optString("date", "")));
            row.setTextViewText(R.id.widget_row_text, item.optString("text", ""));
            row.setOnClickPendingIntent(
                    R.id.widget_row,
                    openRoute(context, routeOf(item, "/book/" + bookId), widgetId * 100 + shown)
            );
            views.addView(R.id.widget_rows, row);
            shown++;
        }
        bindEmpty(views, shown == 0);
        return views;
    }
}
