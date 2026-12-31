package com.alefthau.pliego;

import android.content.Context;
import android.widget.RemoteViews;

import org.json.JSONArray;
import org.json.JSONObject;

/** Widget «Mejor valorados»: los libros con más estrellas. */
public class TopRatedWidget extends WidgetProvider {
    private static final int MAX_ROWS = 5;

    @Override
    protected int layoutRes() {
        return R.layout.widget_top_rated;
    }

    @Override
    protected RemoteViews buildViews(Context context, JSONObject data, int widgetId) {
        RemoteViews views = new RemoteViews(context.getPackageName(), R.layout.widget_top_rated);
        views.setOnClickPendingIntent(R.id.widget_header, openRoute(context, "/", widgetId * 100 + 99));
        JSONArray items = listOf(data, "topRated");
        views.removeAllViews(R.id.widget_rows);
        int shown = 0;
        for (int i = 0; i < items.length() && shown < MAX_ROWS; i++) {
            JSONObject item = items.optJSONObject(i);
            if (item == null) continue;
            String id = item.optString("id", "");
            if (id.isEmpty()) continue;
            RemoteViews row = new RemoteViews(context.getPackageName(), R.layout.widget_rated_row);
            row.setTextViewText(R.id.widget_row_title, titleOf(item, context.getString(R.string.widget_diary_untitled)));
            row.setTextViewText(R.id.widget_row_author, item.optString("author", ""));
            row.setTextViewText(R.id.widget_stars, stars(item.optInt("rating", 0)));
            bindCover(row, R.id.widget_cover, item.optString("coverPath", ""));
            row.setOnClickPendingIntent(
                    R.id.widget_row,
                    openRoute(context, routeOf(item, "/book/" + id), widgetId * 100 + shown)
            );
            views.addView(R.id.widget_rows, row);
            shown++;
        }
        bindEmpty(views, shown == 0);
        return views;
    }
}
