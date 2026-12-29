package com.alefthau.pliego;

import java.util.HashMap;
import java.util.Locale;
import java.util.Map;

/**
 * Pliego · rutas y tipos MIME de los archivos de la app web (assets/www).
 *
 * Sin dependencias de Android: se puede probar en un JVM de escritorio.
 * Convierte la ruta de una URL del origen virtual en la ruta relativa dentro
 * de assets/www y decide con qué tipo MIME se sirve cada archivo.
 */
public final class AssetMap {

    private static final Map<String, String> MIME = new HashMap<String, String>();

    static {
        MIME.put("html", "text/html");
        MIME.put("htm", "text/html");
        MIME.put("js", "text/javascript");
        MIME.put("mjs", "text/javascript");
        MIME.put("css", "text/css");
        MIME.put("json", "application/json");
        MIME.put("webmanifest", "application/manifest+json");
        MIME.put("xml", "application/xml");
        MIME.put("txt", "text/plain");
        MIME.put("md", "text/plain");
        MIME.put("csv", "text/csv");
        MIME.put("svg", "image/svg+xml");
        MIME.put("png", "image/png");
        MIME.put("jpg", "image/jpeg");
        MIME.put("jpeg", "image/jpeg");
        MIME.put("webp", "image/webp");
        MIME.put("gif", "image/gif");
        MIME.put("ico", "image/x-icon");
        MIME.put("woff2", "font/woff2");
        MIME.put("woff", "font/woff");
        MIME.put("ttf", "font/ttf");
        MIME.put("otf", "font/otf");
        MIME.put("wasm", "application/wasm");
        MIME.put("pdf", "application/pdf");
        MIME.put("epub", "application/epub+zip");
        MIME.put("mp3", "audio/mpeg");
        MIME.put("mp4", "video/mp4");
        MIME.put("ogg", "audio/ogg");
    }

    private AssetMap() {
    }

    /**
     * Normaliza la ruta de una URL (ya decodificada) a una ruta relativa dentro
     * de assets/www. "/" y "/carpeta/" se resuelven a index.html. Devuelve null
     * si la ruta intenta salir de la carpeta de assets.
     */
    public static String normalizePath(String raw) {
        String path = raw == null ? "" : raw;
        int query = path.indexOf('?');
        if (query >= 0) path = path.substring(0, query);
        int hash = path.indexOf('#');
        if (hash >= 0) path = path.substring(0, hash);
        while (path.startsWith("/")) path = path.substring(1);
        if (path.isEmpty()) path = "index.html";
        if (path.endsWith("/")) path = path + "index.html";
        String[] parts = path.split("/");
        StringBuilder out = new StringBuilder();
        for (String part : parts) {
            if (part.isEmpty() || part.equals(".")) continue;
            if (part.equals("..")) return null;
            if (part.indexOf('\\') >= 0 || part.indexOf('\0') >= 0) return null;
            if (out.length() > 0) out.append('/');
            out.append(part);
        }
        if (out.length() == 0) return null;
        return out.toString();
    }

    /** Tipo MIME según la extensión del archivo. */
    public static String mimeOf(String path) {
        String ext = "";
        int dot = path == null ? -1 : path.lastIndexOf('.');
        int slash = path == null ? -1 : path.lastIndexOf('/');
        if (dot > slash && dot < path.length() - 1) {
            ext = path.substring(dot + 1).toLowerCase(Locale.ROOT);
        }
        String mime = MIME.get(ext);
        return mime != null ? mime : "application/octet-stream";
    }

    /** Juego de caracteres para los tipos de texto; null para los binarios. */
    public static String charsetOf(String mime) {
        if (mime == null) return null;
        if (mime.startsWith("text/")) return "utf-8";
        if (mime.equals("application/json")) return "utf-8";
        if (mime.equals("application/manifest+json")) return "utf-8";
        if (mime.equals("application/xml")) return "utf-8";
        if (mime.equals("image/svg+xml")) return "utf-8";
        return null;
    }
}
