package com.alefthau.pliego;

import android.content.Context;
import android.widget.RemoteViews;

import org.json.JSONArray;
import org.json.JSONObject;

/** Widget «Último diario»: las últimas entradas, en texto plano. */
public class LatestDiaryWidget extends WidgetProvider {
    private static final int MAX_ROWS = 3;

    @Override
    protected int layoutRes() {
        return R.layout.widget_diary;
    }

    @Override
    protected RemoteViews buildViews(Context context, JSONObject data, int widgetId) {
        RemoteViews views = new RemoteViews(context.getPackageName(), R.layout.widget_diary);
        views.setOnClickPendingIntent(R.id.widget_header, openRoute(context, "/diario", widgetId * 100 + 99));
        JSONArray items = listOf(data, "diary");
        views.removeAllViews(R.id.widget_rows);
        int shown = 0;
        for (int i = 0; i < items.length() && shown < MAX_ROWS; i++) {
            JSONObject item = items.optJSONObject(i);
            if (item == null) continue;
            String id = item.optString("id", "");
            if (id.isEmpty()) continue;
            RemoteViews row = new RemoteViews(context.getPackageName(), R.layout.widget_text_row);
            row.setTextViewText(R.id.widget_row_title, titleOf(item, context.getString(R.string.widget_diary_untitled)));
            row.setTextViewText(R.id.widget_row_meta, formatDate(item.optString("date", "")));
            row.setTextViewText(R.id.widget_row_text, item.optString("excerpt", ""));
            row.setOnClickPendingIntent(
                    R.id.widget_row,
                    openRoute(context, routeOf(item, "/diario/" + id), widgetId * 100 + shown)
            );
            views.addView(R.id.widget_rows, row);
            shown++;
        }
        bindEmpty(views, shown == 0);
        return views;
    }
}
