package com.alefthau.pliego;

import android.content.Context;
import android.content.SharedPreferences;
import android.util.Base64;
import android.util.Log;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.File;
import java.io.FileOutputStream;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.HashSet;
import java.util.Iterator;
import java.util.Locale;
import java.util.Set;

/**
 * Copia local de los datos que pintan los widgets de la pantalla de inicio.
 *
 * La web envía un JSON pequeño con los libros en curso, el diario, las notas y
 * las valoraciones. Aquí se guarda tal cual en SharedPreferences (para que los
 * widgets lo lean sin abrir la app) y las portadas que llegan como data URL se
 * escriben como archivos PNG/JPG/WebP en el almacenamiento privado de la app.
 * Los widgets solo leen del almacenamiento privado: nada de red ni permisos
 * extra.
 */
final class WidgetStore {
    private static final String TAG = "PliegoWidgets";
    private static final String PREFS = "pliego_widgets";
    private static final String KEY_PAYLOAD = "payload";
    private static final String COVERS_DIR = "widgets/covers";
    private static final int MAX_TEXT_CHARS = 4000;

    private WidgetStore() {}

    /** Guarda el JSON que envía la web y actualiza las portadas en disco. */
    static synchronized void save(Context context, String rawJson) {
        if (rawJson == null || rawJson.trim().isEmpty()) return;
        Context app = context.getApplicationContext();
        try {
            JSONObject input = new JSONObject(rawJson);
            File dir = new File(app.getFilesDir(), COVERS_DIR);
            if (!dir.exists() && !dir.mkdirs()) {
                Log.w(TAG, "No se pudo crear la carpeta de portadas de los widgets");
            }
            Set<String> used = new HashSet<>();
            JSONObject out = new JSONObject();
            out.put("version", input.optInt("version", 1));
            out.put("updatedAt", input.optString("updatedAt", nowIso()));
            out.put("nowReading", normalizeList(input.optJSONArray("nowReading"), dir, used, true));
            out.put("diary", normalizeList(input.optJSONArray("diary"), dir, used, false));
            out.put("notes", normalizeList(input.optJSONArray("notes"), dir, used, false));
            out.put("topRated", normalizeList(input.optJSONArray("topRated"), dir, used, true));

            SharedPreferences prefs = app.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
            boolean written = prefs.edit().putString(KEY_PAYLOAD, out.toString()).commit();
            if (!written) {
                Log.w(TAG, "No se pudieron guardar los datos de los widgets");
            }
            cleanupCovers(dir, used);
        } catch (Exception e) {
            Log.w(TAG, "JSON de widgets no válido", e);
        }
    }

    /** Devuelve el último JSON guardado (objeto vacío si todavía no hay datos). */
    static synchronized JSONObject load(Context context) {
        Context app = context.getApplicationContext();
        SharedPreferences prefs = app.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        String raw = prefs.getString(KEY_PAYLOAD, "");
        if (raw == null || raw.isEmpty()) return new JSONObject();
        try {
            return new JSONObject(raw);
        } catch (Exception e) {
            Log.w(TAG, "Datos de widgets corruptos; se ignoran", e);
            return new JSONObject();
        }
    }

    static synchronized boolean hasData(Context context) {
        Context app = context.getApplicationContext();
        SharedPreferences prefs = app.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        String raw = prefs.getString(KEY_PAYLOAD, "");
        return raw != null && !raw.isEmpty();
    }

    private static JSONArray normalizeList(JSONArray source, File dir, Set<String> used, boolean withCover) {
        JSONArray result = new JSONArray();
        if (source == null) return result;
        for (int i = 0; i < source.length(); i++) {
            JSONObject item = source.optJSONObject(i);
            if (item == null) continue;
            try {
                JSONObject copy = copyPrimitives(item);
                if (withCover) {
                    String cover = item.optString("cover", "");
                    String coverPath = saveCover(dir, item.optString("id", "libro-" + i), cover, used);
                    if (coverPath != null) copy.put("coverPath", coverPath);
                }
                result.put(copy);
            } catch (Exception e) {
                Log.w(TAG, "Elemento de widget no válido; se omite", e);
            }
        }
        return result;
    }

    /** Copia los campos simples del elemento (texto, número, booleano) sin la portada. */
    private static JSONObject copyPrimitives(JSONObject item) throws Exception {
        JSONObject copy = new JSONObject();
        Iterator<String> keys = item.keys();
        while (keys.hasNext()) {
            String key = keys.next();
            if ("cover".equals(key) || "coverPath".equals(key)) continue;
            Object value = item.opt(key);
            if (value == null || value == JSONObject.NULL) continue;
            if (value instanceof String) {
                String text = (String) value;
                if (text.length() > MAX_TEXT_CHARS) text = text.substring(0, MAX_TEXT_CHARS);
                copy.put(key, text);
            } else if (value instanceof Number || value instanceof Boolean) {
                copy.put(key, value);
            }
        }
        return copy;
    }

    /** Escribe una portada data URL como archivo y devuelve su ruta absoluta. */
    private static String saveCover(File dir, String id, String dataUrl, Set<String> used) {
        if (dataUrl == null) return null;
        String trimmed = dataUrl.trim();
        if (!trimmed.startsWith("data:image/")) return null;
        int comma = trimmed.indexOf(',');
        if (comma < 0) return null;
        String header = trimmed.substring("data:image/".length(), comma).toLowerCase(Locale.ROOT);
        if (!header.contains("base64")) return null;
        String ext = ".jpg";
        if (header.contains("png")) ext = ".png";
        else if (header.contains("webp")) ext = ".webp";
        try {
            byte[] bytes = Base64.decode(trimmed.substring(comma + 1), Base64.DEFAULT);
            if (bytes == null || bytes.length == 0) return null;
            String safe = safeName(id);
            File target = new File(dir, safe + ext);
            File tmp = new File(dir, safe + ext + ".tmp");
            FileOutputStream out = new FileOutputStream(tmp);
            try {
                out.write(bytes);
                out.flush();
            } finally {
                out.close();
            }
            if (target.exists() && !target.delete()) {
                Log.w(TAG, "No se pudo reemplazar la portada " + target.getName());
            }
            if (!tmp.renameTo(target)) {
                if (!tmp.delete()) Log.w(TAG, "No se pudo borrar la portada temporal");
                return null;
            }
            used.add(target.getName());
            return target.getAbsolutePath();
        } catch (Exception e) {
            Log.w(TAG, "Portada no válida para el widget", e);
            return null;
        }
    }

    private static String safeName(String id) {
        String clean = id == null ? "" : id.replaceAll("[^A-Za-z0-9._-]", "_");
        if (clean.length() > 48) clean = clean.substring(0, 48);
        if (clean.isEmpty()) clean = "libro";
        return clean + "_" + Integer.toHexString((id == null ? "" : id).hashCode());
    }

    /** Borra las portadas que ya no usa ningún widget. */
    private static void cleanupCovers(File dir, Set<String> used) {
        File[] files = dir.listFiles();
        if (files == null) return;
        for (File file : files) {
            if (file.isFile() && !used.contains(file.getName())) {
                if (!file.delete()) Log.w(TAG, "No se pudo borrar la portada antigua " + file.getName());
            }
        }
    }

    private static String nowIso() {
        SimpleDateFormat format = new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US);
        format.setTimeZone(java.util.TimeZone.getTimeZone("UTC"));
        return format.format(new Date());
    }
}
