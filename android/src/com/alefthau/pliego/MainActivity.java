package com.alefthau.pliego;

import android.app.Activity;
import android.appwidget.AppWidgetManager;
import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.ComponentName;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Intent;
import android.content.pm.ApplicationInfo;
import android.content.res.Configuration;
import android.database.Cursor;
import android.graphics.Color;
import android.graphics.Insets;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.os.SystemClock;
import android.provider.DocumentsContract;
import android.provider.MediaStore;
import android.speech.tts.TextToSpeech;
import android.speech.tts.UtteranceProgressListener;
import android.util.Base64;
import android.util.Log;
import android.view.View;
import android.view.Window;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.view.WindowManager;
import android.webkit.ConsoleMessage;
import android.webkit.JavascriptInterface;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebChromeClient.FileChooserParams;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.Toast;

import org.json.JSONObject;
import org.json.JSONArray;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Pliego · contenedor Android.
 *
 * Carga la app web (carpeta assets/www, copia de dist/) dentro de un WebView
 * desde un origen HTTPS virtual (https://appassets.androidplatform.net/)
 * interceptando las peticiones en shouldInterceptRequest. Así IndexedDB,
 * Web Crypto y los blob: funcionan como en un origen seguro, sin red.
 *
 * Puente con la página (window.PliegoAndroid):
 *   saveFile(nombre, mime, base64)  guarda una exportación en Descargas/Pliego
 *   openExternal(url)               abre un enlace http(s)/mailto/tel fuera
 *   setTheme(tema)                  sincroniza las barras con el tema de la web
 *   pickFolder()                    abre el selector de carpetas del sistema
 *   writeFolderFile(token, idx, b64) escribe un archivo de la carpeta elegida
 *   deleteFolderFile(token, idx)    borra un archivo de la carpeta elegida
 *   ttsSpeak(texto, idioma, vel.)   lee en voz alta con el TextToSpeech del sistema
 *   ttsStop()                       detiene la lectura en voz alta
 *   setKeepScreenOn(activo)         mantiene la pantalla encendida mientras se lee
 *   updateWidgets(json)             copia los datos de los widgets y los repinta
 *   pinWidget(tipo)                 abre el diálogo del sistema para añadir un widget
 *   version()                       versión de la app (versionName)
 */
public class MainActivity extends Activity {

    private static final String TAG = "Pliego";

    /** Host virtual reservado por Android para servir assets locales por HTTPS. */
    private static final String HOST = "appassets.androidplatform.net";
    private static final String START_URL = "https://" + HOST + "/index.html";
    private static final String ASSET_ROOT = "www";

    private static final int REQ_FILE = 1001;
    private static final int REQ_FOLDER = 1002;
    private static final long DOUBLE_BACK_MS = 2000L;
    /** Extra con la ruta interna que abre un widget (por ejemplo /read/<libro>). */
    public static final String EXTRA_ROUTE = "pliego_route";

    // Colores de los tres temas de Pliego (src/styles/tokens.css, variable --bg).
    private static final int COLOR_LIGHT = 0xFFF3EEE4;
    private static final int COLOR_SEPIA = 0xFFEFE2CB;
    private static final int COLOR_DARK = 0xFF101413;

    private static final int EDGE_FLAGS =
            View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                    | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
                    | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION;

    /** Tipos MIME de las extensiones que aceptan los selectores de archivo de la web. */
    private static final Map<String, String> EXT_MIME = new HashMap<String, String>();

    static {
        EXT_MIME.put(".epub", "application/epub+zip");
        EXT_MIME.put(".pdf", "application/pdf");
        EXT_MIME.put(".json", "application/json");
        EXT_MIME.put(".csv", "text/csv");
        EXT_MIME.put(".txt", "text/plain");
        EXT_MIME.put(".md", "text/markdown");
        EXT_MIME.put(".markdown", "text/markdown");
        EXT_MIME.put(".fb2", "application/fb2+xml");
        EXT_MIME.put(".cbz", "application/vnd.comicbook+zip");
        EXT_MIME.put(".cbr", "application/vnd.comicbook-rar");
        EXT_MIME.put(".docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document");
        EXT_MIME.put(".rtf", "application/rtf");
        EXT_MIME.put(".png", "image/png");
        EXT_MIME.put(".jpg", "image/jpeg");
        EXT_MIME.put(".jpeg", "image/jpeg");
        EXT_MIME.put(".webp", "image/webp");
    }

    /** Un archivo encontrado al recorrer la carpeta elegida en el selector del sistema. */
    private static final class FolderFile {
        final String path;
        final String name;
        final String mime;
        final long size;
        final Uri uri;
        final String documentId;
        final String parentDocumentId;
        boolean deleted = false;
        FolderFile(String path, String name, String mime, long size, Uri uri, String documentId, String parentDocumentId) {
            this.path = path;
            this.name = name;
            this.mime = mime;
            this.size = size;
            this.uri = uri;
            this.documentId = documentId;
            this.parentDocumentId = parentDocumentId;
        }
    }
    /** Resultado de una elección de carpeta, accesible por token desde la web. */
    private static final class FolderSession {
        String rootName = "Carpeta";
        Uri treeUri;
        /** Verdadero si Android concedió permiso persistente de escritura. */
        boolean writable = false;
        final List<FolderFile> files = new ArrayList<FolderFile>();
        /** Progreso del recorrido en segundo plano (lo lee el hilo de interfaz). */
        volatile boolean cancelled = false;
        volatile int folderCount = 0;
        volatile int fileCount = 0;
        volatile int bookCount = 0;
        volatile long lastProgressAt = 0L;
    }

    private FrameLayout root;
    private WebView webView;
    private ValueCallback<Uri[]> fileCallback;
    private final Map<String, FolderSession> folderSessions = new ConcurrentHashMap<String, FolderSession>();
    private final Object folderLock = new Object();
    /** Recorre las carpetas fuera del hilo de interfaz para no colgar la app. */
    private final ExecutorService folderExecutor = Executors.newSingleThreadExecutor();
    private int folderTokenSeq = 0;
    private long lastBackPress = 0L;
    private String versionName = "0.18.0";
    /** Ruta pedida por un widget; se aplica cuando la página ya está cargada. */
    private String pendingRoute;
    private boolean pageLoaded = false;
    /** Motor de voz del sistema (gratuito, incluido en Android). */
    private TextToSpeech tts;
    private boolean ttsReady = false;
    private boolean ttsFailed = false;
    private String pendingTtsText;
    private String pendingTtsLang;
    private float pendingTtsRate = 1f;
    private int ttsSequence = 0;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        try {
            versionName = getPackageManager().getPackageInfo(getPackageName(), 0).versionName;
        } catch (Exception ignored) {
            // Se queda la versión de reserva.
        }

        prepareWindow();

        root = new FrameLayout(this);
        root.setLayoutParams(new FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT));
        webView = new WebView(this);
        root.addView(webView, new FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT));
        setContentView(root);

        // Borde a borde: el contenido se aparta de barras, recortes y teclado.
        root.setOnApplyWindowInsetsListener(new View.OnApplyWindowInsetsListener() {
            @Override
            public WindowInsets onApplyWindowInsets(View v, WindowInsets insets) {
                int left;
                int top;
                int right;
                int bottom;
                if (Build.VERSION.SDK_INT >= 30) {
                    int[] i = Api30.readInsets(insets);
                    left = i[0];
                    top = i[1];
                    right = i[2];
                    bottom = Math.max(i[3], i[4]);
                } else {
                    left = insets.getSystemWindowInsetLeft();
                    top = insets.getSystemWindowInsetTop();
                    right = insets.getSystemWindowInsetRight();
                    bottom = insets.getSystemWindowInsetBottom();
                }
                v.setPadding(left, top, right, bottom);
                return insets;
            }
        });

        // Tema inicial: el del sistema, hasta que la web diga el suyo.
        boolean night = (getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK)
                == Configuration.UI_MODE_NIGHT_YES;
        applyBackground(night ? COLOR_DARK : COLOR_LIGHT, night);

        if ((getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0) {
            WebView.setWebContentsDebuggingEnabled(true);
        }

        configureWebView();
        initTts();
        handleWidgetIntent(getIntent());

        if (savedInstanceState == null || webView.restoreState(savedInstanceState) == null) {
            pageLoaded = false;
            webView.loadUrl(START_URL);
        } else {
            pageLoaded = true;
            applyPendingRoute();
        }
    }

    /** Recoge la ruta que trae un toque en cualquiera de los widgets. */
    private void handleWidgetIntent(Intent intent) {
        if (intent == null) return;
        String route = intent.getStringExtra(EXTRA_ROUTE);
        if (route == null || route.trim().isEmpty()) {
            Uri data = intent.getData();
            if (data != null && "pliego".equals(data.getScheme()) && "open".equals(data.getHost())) {
                route = data.getPath();
            }
        }
        if (route == null || route.trim().isEmpty()) return;
        String clean = route.trim();
        if (!clean.startsWith("/")) clean = "/" + clean;
        pendingRoute = clean;
    }

    /** Navega a la ruta pendiente dentro del enrutador hash de la web. */
    private void applyPendingRoute() {
        if (!pageLoaded || pendingRoute == null || pendingRoute.isEmpty() || webView == null) return;
        String route = pendingRoute;
        pendingRoute = null;
        String js = "window.location.hash=" + JSONObject.quote("#" + route) + ";";
        webView.evaluateJavascript(js, null);
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        handleWidgetIntent(intent);
        applyPendingRoute();
    }

    /** Prepara la ventana: sin barra de título, transparente y de borde a borde. */
    private void prepareWindow() {
        Window window = getWindow();
        window.addFlags(WindowManager.LayoutParams.FLAG_DRAWS_SYSTEM_BAR_BACKGROUNDS);
        window.setStatusBarColor(Color.TRANSPARENT);
        window.setNavigationBarColor(Color.TRANSPARENT);
        if (Build.VERSION.SDK_INT >= 30) {
            window.setDecorFitsSystemWindows(false);
        }
        if (Build.VERSION.SDK_INT >= 29) {
            window.setStatusBarContrastEnforced(false);
            window.setNavigationBarContrastEnforced(false);
        }
    }

    private void configureWebView() {
        webView.setBackgroundColor(COLOR_LIGHT);
        webView.setOverScrollMode(View.OVER_SCROLL_NEVER);

        WebSettings s = webView.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(true); // necesario para leer los content:// del selector de archivos
        s.setJavaScriptCanOpenWindowsAutomatically(false);
        s.setSupportMultipleWindows(false);
        s.setMediaPlaybackRequiresUserGesture(true);
        s.setSupportZoom(false);
        s.setBuiltInZoomControls(false);
        s.setDisplayZoomControls(false);
        s.setTextZoom(100);
        s.setCacheMode(WebSettings.LOAD_DEFAULT);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        if (Build.VERSION.SDK_INT >= 26) {
            s.setSafeBrowsingEnabled(false); // todo se sirve desde el origen virtual local
        }
        s.setUserAgentString(s.getUserAgentString() + " PliegoAndroid/" + versionName);

        webView.setWebViewClient(new WebViewClient() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                return intercept(request);
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                super.onPageFinished(view, url);
                pageLoaded = true;
                view.evaluateJavascript(INJECT_JS, null);
                applyPendingRoute();
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri uri = request.getUrl();
                if (uri == null) return true;
                if (HOST.equals(uri.getHost())) return false;
                String scheme = uri.getScheme() == null ? "" : uri.getScheme().toLowerCase(Locale.ROOT);
                if (scheme.equals("http") || scheme.equals("https") || scheme.equals("mailto") || scheme.equals("tel")) {
                    openExternalUrl(uri.toString());
                }
                return true;
            }

            @Override
            public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
                Log.w(TAG, "El proceso de render del WebView ha terminado; se reinicia la actividad.");
                if (webView != null) {
                    root.removeView(webView);
                    webView.destroy();
                    webView = null;
                }
                recreate();
                return true;
            }
        });

        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
                return openFileChooser(callback, params);
            }

            @Override
            public boolean onConsoleMessage(ConsoleMessage message) {
                Log.d(TAG, "JS " + message.messageLevel() + ": " + message.message()
                        + " (" + message.sourceId() + ":" + message.lineNumber() + ")");
                return true;
            }
        });

        // Descargas http(s) sueltas: se abren en el navegador. Las exportaciones de la
        // app (blob:) se guardan con el puente PliegoAndroid.saveFile.
        webView.setDownloadListener(new android.webkit.DownloadListener() {
            @Override
            public void onDownloadStart(String url, String userAgent, String contentDisposition,
                                        String mimetype, long contentLength) {
                if (url != null && (url.startsWith("http://") || url.startsWith("https://"))) {
                    openExternalUrl(url);
                } else {
                    Log.w(TAG, "Descarga no soportada por el WebView: " + url);
                }
            }
        });

        webView.addJavascriptInterface(new Bridge(), "PliegoAndroid");
    }

    /* ---------- assets servidos como https://appassets.androidplatform.net ---------- */

    private WebResourceResponse intercept(WebResourceRequest request) {
        Uri uri = request.getUrl();
        if (uri == null || !HOST.equals(uri.getHost())) return null;
        String method = request.getMethod();
        if (method != null && !"GET".equals(method) && !"HEAD".equals(method)) {
            return error(405, "Method Not Allowed");
        }
        String rawPath = uri.getPath();
        if (rawPath != null && rawPath.startsWith(FOLDER_URL_PREFIX)) {
            return serveFolderFile(rawPath);
        }
        String path = AssetMap.normalizePath(uri.getPath());
        if (path == null) return error(404, "Not Found");
        try {
            InputStream in = getAssets().open(ASSET_ROOT + "/" + path);
            String mime = AssetMap.mimeOf(path);
            String charset = AssetMap.charsetOf(mime);
            Map<String, String> headers = new HashMap<String, String>();
            headers.put("Cache-Control", "no-cache");
            return new WebResourceResponse(mime, charset, 200, "OK", headers, in);
        } catch (IOException e) {
            Log.w(TAG, "404 " + path);
            return error(404, "Not Found");
        }
    }

    private static WebResourceResponse error(int code, String reason) {
        Map<String, String> headers = new HashMap<String, String>();
        headers.put("Cache-Control", "no-store");
        return new WebResourceResponse("text/plain", "utf-8", code, reason, headers,
                new java.io.ByteArrayInputStream(new byte[0]));
    }

    /* ---------- carpeta elegida con el selector del sistema ---------- */

    private static final String FOLDER_URL_PREFIX = "/__pliego_folder/";

    /** Sirve un archivo de la carpeta elegida leyéndolo con el ContentResolver. */
    private WebResourceResponse serveFolderFile(String rawPath) {
        String[] parts = rawPath.split("/");
        // ["", "__pliego_folder", "<token>", "<índice>"]
        if (parts.length != 4) return error(404, "Not Found");
        FolderSession session = folderSessions.get(parts[2]);
        if (session == null) return error(404, "Not Found");
        int index;
        try {
            index = Integer.parseInt(parts[3]);
        } catch (NumberFormatException e) {
            return error(404, "Not Found");
        }
        FolderFile file;
        synchronized (session.files) {
            if (index < 0 || index >= session.files.size()) return error(404, "Not Found");
            file = session.files.get(index);
        }
        if (file.deleted) return error(404, "Not Found");
        try {
            InputStream in = getContentResolver().openInputStream(file.uri);
            if (in == null) return error(404, "Not Found");
            String mime = AssetMap.mimeOf(file.name);
            if ("application/octet-stream".equals(mime) && file.mime != null && file.mime.contains("/")) {
                mime = file.mime;
            }
            String charset = AssetMap.charsetOf(mime);
            Map<String, String> headers = new HashMap<String, String>();
            headers.put("Cache-Control", "no-store");
            return new WebResourceResponse(mime, charset, 200, "OK", headers, in);
        } catch (Exception e) {
            Log.w(TAG, "No se pudo leer de la carpeta elegida: " + file.path, e);
            return error(404, "Not Found");
        }
    }

    /** Abre el selector de carpetas del sistema (ACTION_OPEN_DOCUMENT_TREE). */
    private void openFolderTree() {
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE);
        intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION
                | Intent.FLAG_GRANT_WRITE_URI_PERMISSION
                | Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION);
        try {
            startActivityForResult(intent, REQ_FOLDER);
        } catch (ActivityNotFoundException e) {
            Toast.makeText(this, "No hay un selector de carpetas disponible", Toast.LENGTH_SHORT).show();
            deliverFolderResult(folderErrorJson("No hay un selector de carpetas disponible en este dispositivo."));
        }
    }

    private void handleFolderResult(int resultCode, Intent data) {
        if (resultCode != RESULT_OK || data == null || data.getData() == null) {
            deliverFolderResult(null);
            return;
        }
        final Uri treeUri = data.getData();
        final FolderSession session = new FolderSession();
        session.rootName = folderRootName(treeUri);
        session.treeUri = treeUri;
        // Se conservan solo las últimas carpetas elegidas para no acumular memoria.
        final String token = "c" + (++folderTokenSeq) + "-" + SystemClock.elapsedRealtime();
        synchronized (folderLock) {
            if (folderSessions.size() >= 4) {
                for (FolderSession old : folderSessions.values()) old.cancelled = true;
                folderSessions.clear();
            }
            folderSessions.put(token, session);
        }
        // El recorrido se hace fuera del hilo de interfaz: una carpeta grande o
        // un proveedor lento (SD, Drive…) no bloquea la app ni la deja colgada.
        folderExecutor.execute(new Runnable() {
            @Override
            public void run() {
                try {
                    session.writable = keepReadWritePermission(treeUri);
                    publishFolderProgress(session, "", true);
                    String rootId = DocumentsContract.getTreeDocumentId(treeUri);
                    if (rootId == null || rootId.isEmpty()) {
                        throw new IOException("Android no ha devuelto el identificador de la carpeta.");
                    }
                    collectFolder(treeUri, rootId, "", session, 0);
                    if (session.cancelled) return;
                    publishFolderProgress(session, "", true);
                    deliverFolderResult(folderResultJson(session, token));
                } catch (Exception e) {
                    Log.w(TAG, "No se pudo recorrer la carpeta elegida", e);
                    if (session.cancelled) return;
                    String detail = e.getMessage();
                    if (detail == null || detail.trim().isEmpty()) detail = "comprueba que la carpeta se puede leer";
                    deliverFolderResult(folderErrorJson("No se pudo leer la carpeta elegida (" + detail + ")."));
                }
            }
        });
    }

    /** Extensiones de libro que Pliego importa (MOBI y AZW3 quedan fuera). */
    private static final String[] BOOK_EXTENSIONS = {
            ".epub", ".pdf", ".txt", ".md", ".markdown", ".fb2", ".cbz", ".cbr", ".docx", ".rtf"
    };

    private static boolean isBookName(String name) {
        String lower = name.toLowerCase(Locale.ROOT);
        int dot = lower.lastIndexOf('.');
        if (dot <= 0 || dot == lower.length() - 1) return false;
        String ext = lower.substring(dot);
        for (String candidate : BOOK_EXTENSIONS) {
            if (candidate.equals(ext)) return true;
        }
        return false;
    }

    /**
     * Recorre el árbol elegido con DocumentsContract (sin androidx) en el hilo
     * de fondo y avisa del progreso. La raíz se consulta con getTreeDocumentId,
     * que es el identificador válido para buildChildDocumentsUriUsingTree.
     */
    private void collectFolder(Uri treeUri, String dirId, String basePath, FolderSession session, int depth) throws IOException {
        if (session.cancelled || depth > 24) return;
        session.folderCount += 1;
        publishFolderProgress(session, basePath, false);
        Uri children = DocumentsContract.buildChildDocumentsUriUsingTree(treeUri, dirId);
        Cursor cursor = null;
        try {
            cursor = getContentResolver().query(
                    children,
                    new String[] {
                            DocumentsContract.Document.COLUMN_DOCUMENT_ID,
                            DocumentsContract.Document.COLUMN_DISPLAY_NAME,
                            DocumentsContract.Document.COLUMN_MIME_TYPE,
                            DocumentsContract.Document.COLUMN_SIZE
                    },
                    null, null, null);
            if (cursor == null) {
                if (depth == 0) throw new IOException("el proveedor de archivos no ha devuelto la carpeta");
                return;
            }
            while (cursor.moveToNext()) {
                if (session.cancelled) return;
                String id = cursor.getString(0);
                String name = cursor.getString(1);
                String mime = cursor.getString(2);
                long size = cursor.isNull(3) ? -1L : cursor.getLong(3);
                if (id == null || name == null || name.isEmpty()) continue;
                if (name.startsWith(".") || "__MACOSX".equals(name)) continue;
                Uri childUri = DocumentsContract.buildDocumentUriUsingTree(treeUri, id);
                String path = basePath.isEmpty() ? name : basePath + "/" + name;
                if (DocumentsContract.Document.MIME_TYPE_DIR.equals(mime)) {
                    collectFolder(treeUri, id, path, session, depth + 1);
                } else {
                    session.fileCount += 1;
                    if (isBookName(name)) session.bookCount += 1;
                    synchronized (session.files) {
                        session.files.add(new FolderFile(path, name, mime, size, childUri, id, dirId));
                    }
                    publishFolderProgress(session, path, false);
                }
            }
        } catch (Exception e) {
            if (depth == 0) {
                throw new IOException("no se ha podido leer la carpeta (" + e.getClass().getSimpleName() + ")", e);
            }
            Log.w(TAG, "No se pudo leer una subcarpeta de la carpeta elegida: " + basePath, e);
        } finally {
            if (cursor != null) {
                try {
                    cursor.close();
                } catch (Exception ignored) {
                    // Nada que hacer.
                }
            }
        }
    }

    /** JSON pequeño que la web recibe al terminar el recorrido; los archivos se piden por páginas. */
    private String folderResultJson(FolderSession session, String token) {
        try {
            JSONObject payload = new JSONObject();
            payload.put("name", session.rootName);
            payload.put("token", token);
            payload.put("writable", session.writable);
            payload.put("total", session.files.size());
            payload.put("books", session.bookCount);
            payload.put("folders", session.folderCount);
            return payload.toString();
        } catch (Exception e) {
            Log.w(TAG, "No se pudo preparar la carpeta elegida", e);
            return folderErrorJson("No se pudo preparar la carpeta elegida.");
        }
    }

    private static String folderErrorJson(String message) {
        try {
            JSONObject payload = new JSONObject();
            payload.put("error", message);
            return payload.toString();
        } catch (Exception e) {
            return "{\"error\":\"No se pudo leer la carpeta elegida.\"}";
        }
    }

    /** Entrega el progreso del recorrido a la web (con límite de frecuencia). */
    private void publishFolderProgress(FolderSession session, String path, boolean force) {
        long now = SystemClock.elapsedRealtime();
        if (!force && now - session.lastProgressAt < 120L) return;
        session.lastProgressAt = now;
        try {
            JSONObject payload = new JSONObject();
            payload.put("folders", session.folderCount);
            payload.put("files", session.fileCount);
            payload.put("books", session.bookCount);
            if (path != null && !path.isEmpty()) {
                payload.put("path", path.length() > 160 ? path.substring(0, 157) + "…" : path);
            }
            payload.put("done", force);
            deliverFolderProgress(payload.toString());
        } catch (Exception ignored) {
            // El progreso es informativo: si falla, el resultado final sigue llegando.
        }
    }

    private void deliverFolderProgress(final String json) {
        runOnUiThread(new Runnable() {
            @Override
            public void run() {
                if (webView == null) return;
                webView.evaluateJavascript(
                        "window.__pliegoFolderProgress && window.__pliegoFolderProgress(" + JSONObject.quote(json) + ");", null);
            }
        });
    }

    /** Nombre visible de la carpeta raíz elegida (último tramo de su id de documento). */
    private static String folderRootName(Uri treeUri) {
        String docId;
        try {
            docId = DocumentsContract.getTreeDocumentId(treeUri);
        } catch (Exception e) {
            return "Carpeta";
        }
        if (docId == null) return "Carpeta";
        int colon = docId.indexOf(':');
        String tail = colon >= 0 ? docId.substring(colon + 1) : docId;
        while (tail.endsWith("/")) tail = tail.substring(0, tail.length() - 1);
        int slash = tail.lastIndexOf('/');
        String name = slash >= 0 ? tail.substring(slash + 1) : tail;
        return name.isEmpty() ? "Carpeta" : name;
    }

    /** Entrega el resultado a la web en el hilo de interfaz (null si se cancela). */
    private void deliverFolderResult(final String json) {
        runOnUiThread(new Runnable() {
            @Override
            public void run() {
                if (webView == null) return;
                String arg = json == null ? "null" : JSONObject.quote(json);
                webView.evaluateJavascript(
                        "window.__pliegoFolderResult && window.__pliegoFolderResult(" + arg + ");", null);
            }
        });
    }

    /* ---------- selector de archivos (EPUB/PDF/glosario) ---------- */

    private boolean openFileChooser(ValueCallback<Uri[]> callback, FileChooserParams params) {
        if (fileCallback != null) {
            fileCallback.onReceiveValue(null);
        }
        fileCallback = callback;

        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        intent.setType("*/*");
        List<String> mimes = acceptMimeTypes(params);
        if (!mimes.isEmpty()) {
            // application/octet-stream deja elegir archivos cuyo proveedor no declara
            // bien el tipo (algunos EPUB llegan así); la web los valida igualmente.
            if (!mimes.contains("application/octet-stream")) mimes.add("application/octet-stream");
            intent.putExtra(Intent.EXTRA_MIME_TYPES, mimes.toArray(new String[0]));
        }
        if (params != null && params.getMode() == FileChooserParams.MODE_OPEN_MULTIPLE) {
            intent.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
        }
        try {
            startActivityForResult(intent, REQ_FILE);
            return true;
        } catch (ActivityNotFoundException e) {
            fileCallback = null;
            callback.onReceiveValue(null);
            Toast.makeText(this, "No hay un selector de archivos disponible", Toast.LENGTH_SHORT).show();
            return false;
        }
    }

    private static List<String> acceptMimeTypes(FileChooserParams params) {
        List<String> out = new ArrayList<String>();
        if (params == null) return out;
        String[] accepts = params.getAcceptTypes();
        if (accepts == null) return out;
        for (String group : accepts) {
            if (group == null) continue;
            for (String raw : group.split(",")) {
                String token = raw.trim().toLowerCase(Locale.ROOT);
                if (token.isEmpty()) continue;
                if (token.startsWith(".")) {
                    String mime = EXT_MIME.get(token);
                    if (mime != null && !out.contains(mime)) out.add(mime);
                } else if (token.contains("/")) {
                    String mime = token.split(";")[0].trim();
                    if (mime.equals("*/*")) return new ArrayList<String>();
                    if (!mime.isEmpty() && !out.contains(mime)) out.add(mime);
                }
            }
        }
        return out;
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        if (requestCode == REQ_FOLDER) {
            handleFolderResult(resultCode, data);
            return;
        }
        if (requestCode != REQ_FILE) {
            super.onActivityResult(requestCode, resultCode, data);
            return;
        }
        ValueCallback<Uri[]> callback = fileCallback;
        fileCallback = null;
        if (callback == null) return;
        Uri[] result = null;
        if (resultCode == RESULT_OK && data != null) {
            List<Uri> uris = new ArrayList<Uri>();
            ClipData clip = data.getClipData();
            if (clip != null) {
                for (int i = 0; i < clip.getItemCount(); i++) {
                    Uri uri = clip.getItemAt(i).getUri();
                    if (uri != null) {
                        keepReadPermission(uri);
                        uris.add(uri);
                    }
                }
            } else if (data.getData() != null) {
                keepReadPermission(data.getData());
                uris.add(data.getData());
            }
            if (!uris.isEmpty()) result = uris.toArray(new Uri[0]);
        }
        callback.onReceiveValue(result);
    }

    private void keepReadPermission(Uri uri) {
        try {
            getContentResolver().takePersistableUriPermission(uri, Intent.FLAG_GRANT_READ_URI_PERMISSION);
        } catch (Exception ignored) {
            // El permiso temporal de la actividad basta para leer el archivo al importarlo.
        }
    }

    /**
     * Intenta conservar permiso persistente de lectura y escritura sobre la
     * carpeta elegida. Devuelve verdadero si el sistema lo concede; si no, deja
     * al menos el permiso de lectura.
     */
    private boolean keepReadWritePermission(Uri uri) {
        try {
            getContentResolver().takePersistableUriPermission(
                    uri,
                    Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
            return true;
        } catch (Exception e) {
            keepReadPermission(uri);
            return false;
        }
    }

    /* ---------- escritura y borrado en la carpeta elegida (SAF) ---------- */

    private static String folderOpResult(boolean ok, String error, String backup) {
        try {
            JSONObject result = new JSONObject();
            result.put("ok", ok);
            if (error != null) result.put("error", error);
            if (backup != null) result.put("backup", backup);
            return result.toString();
        } catch (Exception e) {
            return ok ? "{\"ok\":true}" : "{\"ok\":false}";
        }
    }

    private static byte[] readAllBytes(InputStream in) throws IOException {
        if (in == null) return null;
        try {
            java.io.ByteArrayOutputStream buffer = new java.io.ByteArrayOutputStream();
            byte[] chunk = new byte[16384];
            int read;
            while ((read = in.read(chunk)) != -1) buffer.write(chunk, 0, read);
            return buffer.toByteArray();
        } finally {
            try {
                in.close();
            } catch (Exception ignored) {
                // Nada que hacer.
            }
        }
    }

    /** Busca un documento hijo por nombre visible dentro de un directorio del árbol elegido. */
    private Uri findChildByName(Uri treeUri, String parentDocumentId, String name) {
        Cursor cursor = null;
        try {
            Uri children = DocumentsContract.buildChildDocumentsUriUsingTree(treeUri, parentDocumentId);
            cursor = getContentResolver().query(
                    children,
                    new String[] {
                            DocumentsContract.Document.COLUMN_DOCUMENT_ID,
                            DocumentsContract.Document.COLUMN_DISPLAY_NAME
                    },
                    null, null, null);
            if (cursor == null) return null;
            while (cursor.moveToNext()) {
                String id = cursor.getString(0);
                String displayName = cursor.getString(1);
                if (id != null && name.equals(displayName)) {
                    return DocumentsContract.buildDocumentUriUsingTree(treeUri, id);
                }
            }
        } catch (Exception e) {
            Log.w(TAG, "No se pudo buscar en la carpeta elegida", e);
        } finally {
            if (cursor != null) {
                try {
                    cursor.close();
                } catch (Exception ignored) {
                    // Nada que hacer.
                }
            }
        }
        return null;
    }

    /**
     * Guarda una copia de seguridad `<nombre>.pliego-bak` junto al archivo
     * original (se reescribe si ya existía). Devuelve su ruta relativa o null.
     */
    private String writeBackup(FolderSession session, FolderFile file, byte[] bytes) {
        if (bytes == null || session.treeUri == null) return null;
        String backupName = file.name + ".pliego-bak";
        try {
            Uri target = findChildByName(session.treeUri, file.parentDocumentId, backupName);
            if (target == null) {
                Uri parentUri = DocumentsContract.buildDocumentUriUsingTree(session.treeUri, file.parentDocumentId);
                String mime = file.mime != null && file.mime.contains("/") ? file.mime : "application/octet-stream";
                target = DocumentsContract.createDocument(getContentResolver(), parentUri, mime, backupName);
            }
            if (target == null) return null;
            OutputStream out = getContentResolver().openOutputStream(target, "wt");
            if (out == null) return null;
            try {
                out.write(bytes);
                out.flush();
            } finally {
                out.close();
            }
            int slash = file.path.lastIndexOf('/');
            return slash >= 0 ? file.path.substring(0, slash + 1) + backupName : backupName;
        } catch (Exception e) {
            Log.w(TAG, "No se pudo guardar la copia de seguridad de " + file.path, e);
            return null;
        }
    }

    /** Escribe bytes en un documento del árbol elegido (truncando el contenido anterior). */
    private void writeDocument(Uri uri, byte[] bytes) throws IOException {
        OutputStream out = getContentResolver().openOutputStream(uri, "wt");
        if (out == null) out = getContentResolver().openOutputStream(uri, "w");
        if (out == null) throw new IOException("No se pudo abrir el archivo para escritura");
        try {
            out.write(bytes);
            out.flush();
        } finally {
            out.close();
        }
    }

    /**
     * Sustituye el contenido de un archivo de la carpeta elegida por los bytes
     * en base64. Antes guarda una copia `<nombre>.pliego-bak`; si la escritura
     * falla intenta restaurar el contenido original. Devuelve un JSON
     * {ok, error?, backup?}.
     */
    private String writeFolderFileNow(String token, int index, String base64) {
        FolderSession session = folderSessions.get(token);
        if (session == null) return folderOpResult(false, "La carpeta elegida ya no está disponible. Vuelve a elegirla.", null);
        if (index < 0 || index >= session.files.size()) return folderOpResult(false, "El archivo ya no está en la carpeta.", null);
        FolderFile file = session.files.get(index);
        if (file.deleted) return folderOpResult(false, "El archivo ya no está en la carpeta.", null);
        if (!session.writable) {
            return folderOpResult(false, "Android no ha dado permiso de escritura para esta carpeta.", null);
        }
        byte[] data;
        try {
            data = Base64.decode(base64, Base64.DEFAULT);
        } catch (Exception e) {
            return folderOpResult(false, "Los datos del archivo no son válidos.", null);
        }
        byte[] original = null;
        try {
            original = readAllBytes(getContentResolver().openInputStream(file.uri));
        } catch (Exception e) {
            Log.w(TAG, "No se pudo leer el original de " + file.path, e);
        }
        String backup = writeBackup(session, file, original);
        try {
            writeDocument(file.uri, data);
            return folderOpResult(true, null, backup);
        } catch (Exception e) {
            Log.w(TAG, "No se pudo escribir en " + file.path, e);
            if (original != null) {
                try {
                    writeDocument(file.uri, original);
                } catch (Exception ignored) {
                    // Si tampoco se puede restaurar, queda la copia .pliego-bak.
                }
            }
            String message = e.getMessage() != null ? e.getMessage() : "error desconocido";
            return folderOpResult(false, "No se pudo escribir en el archivo: " + message, backup);
        }
    }

    /** Borra un archivo de la carpeta elegida con DocumentsContract.deleteDocument. */
    private String deleteFolderFileNow(String token, int index) {
        FolderSession session = folderSessions.get(token);
        if (session == null) return folderOpResult(false, "La carpeta elegida ya no está disponible. Vuelve a elegirla.", null);
        if (index < 0 || index >= session.files.size()) return folderOpResult(false, "El archivo ya no está en la carpeta.", null);
        FolderFile file = session.files.get(index);
        if (file.deleted) return folderOpResult(true, null, null);
        if (!session.writable) {
            return folderOpResult(false, "Android no ha dado permiso para borrar en esta carpeta.", null);
        }
        try {
            if (!DocumentsContract.deleteDocument(getContentResolver(), file.uri)) {
                return folderOpResult(false, "Android no ha permitido borrar este archivo.", null);
            }
            file.deleted = true;
            return folderOpResult(true, null, null);
        } catch (Exception e) {
            Log.w(TAG, "No se pudo borrar " + file.path, e);
            return folderOpResult(false, "Android no ha permitido borrar este archivo.", null);
        }
    }

    /* ---------- enlaces externos ---------- */

    private boolean openExternalUrl(final String url) {
        if (url == null) return false;
        Uri uri = Uri.parse(url);
        String scheme = uri.getScheme() == null ? "" : uri.getScheme().toLowerCase(Locale.ROOT);
        if (!(scheme.equals("http") || scheme.equals("https") || scheme.equals("mailto") || scheme.equals("tel"))) {
            return false;
        }
        runOnUiThread(new Runnable() {
            @Override
            public void run() {
                try {
                    Intent intent = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
                    intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    startActivity(intent);
                } catch (Exception e) {
                    Log.w(TAG, "No se pudo abrir el enlace: " + url, e);
                }
            }
        });
        return true;
    }

    /* ---------- tema de las barras del sistema ---------- */

    private void applyBackground(int color, boolean dark) {
        if (root != null) root.setBackgroundColor(color);
        if (webView != null) webView.setBackgroundColor(color);
        Window window = getWindow();
        window.setStatusBarColor(Color.TRANSPARENT);
        window.setNavigationBarColor(Color.TRANSPARENT);
        if (Build.VERSION.SDK_INT >= 30) {
            Api30.setDarkBars(window, dark);
        } else {
            int flags = window.getDecorView().getSystemUiVisibility();
            flags &= ~(View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR | View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR);
            if (!dark) {
                flags |= View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR | View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;
            }
            flags |= EDGE_FLAGS;
            window.getDecorView().setSystemUiVisibility(flags);
        }
    }

    private void applyWebTheme(String theme) {
        if ("dark".equals(theme)) {
            applyBackground(COLOR_DARK, true);
        } else if ("sepia".equals(theme)) {
            applyBackground(COLOR_SEPIA, false);
        } else {
            applyBackground(COLOR_LIGHT, false);
        }
    }

    /**
     * Código inyectado al terminar de cargar la página: avisa del tema de la web
     * (para las barras del sistema) y desvía window.open al navegador externo.
     */
    private static final String INJECT_JS =
            "(function(){"
                    + "function report(){try{var t=document.documentElement.getAttribute('data-theme')||'light';"
                    + "if(window.PliegoAndroid&&PliegoAndroid.setTheme){PliegoAndroid.setTheme(t);}}catch(e){}}"
                    + "report();"
                    + "if(!window.__pliegoThemeWatch){window.__pliegoThemeWatch=true;"
                    + "try{new MutationObserver(report).observe(document.documentElement,{attributes:true,attributeFilter:['data-theme']});}catch(e){}}"
                    + "if(!window.__pliegoOpenWatch){window.__pliegoOpenWatch=true;var originalOpen=window.open;"
                    + "window.open=function(u){try{if(u&&window.PliegoAndroid&&PliegoAndroid.openExternal"
                    + "&&PliegoAndroid.openExternal(String(u))){return {};}}catch(e){}"
                    + "return originalOpen?originalOpen.apply(window,arguments):null;};}"
                    + "})();";

    /* ---------- botón atrás ---------- */

    @Override
    @SuppressWarnings("deprecation")
    public void onBackPressed() {
        if (webView != null && webView.canGoBack()) {
            webView.goBack();
            return;
        }
        long now = SystemClock.elapsedRealtime();
        if (lastBackPress != 0L && now - lastBackPress < DOUBLE_BACK_MS) {
            lastBackPress = 0L;
            super.onBackPressed();
            return;
        }
        lastBackPress = now;
        Toast.makeText(this, R.string.exit_hint, Toast.LENGTH_SHORT).show();
    }

    @Override
    protected void onSaveInstanceState(Bundle outState) {
        super.onSaveInstanceState(outState);
        if (webView != null) webView.saveState(outState);
    }

    @Override
    protected void onDestroy() {
        pendingTtsText = null;
        folderExecutor.shutdownNow();
        synchronized (folderLock) {
            for (FolderSession session : folderSessions.values()) session.cancelled = true;
            folderSessions.clear();
        }
        if (tts != null) {
            try {
                tts.stop();
                tts.shutdown();
            } catch (Exception e) {
                Log.w(TAG, "No se pudo cerrar la voz", e);
            }
            tts = null;
            ttsReady = false;
        }
        if (webView != null) {
            webView.setWebChromeClient(null);
            webView.destroy();
            webView = null;
        }
        super.onDestroy();
    }

    /* ---------- puente con la página (window.PliegoAndroid) ---------- */

    private final class Bridge {

        /** Guarda una exportación (Markdown, JSON, CSV…) en Descargas/Pliego. */
        @JavascriptInterface
        public String saveFile(String name, String mime, String base64) {
            String safe = safeName(name);
            String type = (mime == null || mime.trim().isEmpty()) ? "application/octet-stream" : mime.trim();
            try {
                byte[] bytes = Base64.decode(base64 == null ? "" : base64, Base64.DEFAULT);
                String where = writeDownload(safe, type, bytes);
                toast("Guardado en " + where);
                return "{\"ok\":true,\"name\":" + JSONObject.quote(safe) + "}";
            } catch (Exception e) {
                Log.w(TAG, "No se pudo guardar " + safe, e);
                toast("No se pudo guardar " + safe);
                return "{\"ok\":false,\"error\":" + JSONObject.quote(String.valueOf(e.getMessage())) + "}";
            }
        }

        /** Abre un enlace en el navegador del móvil. */
        @JavascriptInterface
        public boolean openExternal(String url) {
            return openExternalUrl(url);
        }

        /** La web avisa de su tema (light/dark/sepia) para ajustar las barras. */
        @JavascriptInterface
        public void setTheme(final String theme) {
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    applyWebTheme(theme);
                }
            });
        }

        /**
         * Abre el selector de carpetas del sistema. El resultado llega después a
         * window.__pliegoFolderResult(json) con el nombre, token y recuentos; la
         * lista de archivos se pide por páginas con listFolderPage. Durante el
         * recorrido se avisa en window.__pliegoFolderProgress(json).
         */
        @JavascriptInterface
        public boolean pickFolder() {
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    openFolderTree();
                }
            });
            return true;
        }

        /**
         * Devuelve una página de archivos de la carpeta elegida (hasta 200) para
         * no enviar un JSON enorme por el puente. Respuesta:
         * {"ok":true,"total":N,"offset":X,"entries":[{"path","name","url","size","mime"}]}.
         */
        @JavascriptInterface
        public String listFolderPage(String token, int offset, int count) {
            FolderSession session = token == null ? null : folderSessions.get(token);
            if (session == null) {
                try {
                    JSONObject error = new JSONObject();
                    error.put("ok", false);
                    error.put("error", "La carpeta elegida ya no está disponible. Vuelve a elegirla.");
                    return error.toString();
                } catch (Exception e) {
                    return "{\"ok\":false,\"error\":\"La carpeta elegida ya no está disponible.\"}";
                }
            }
            if (offset < 0) offset = 0;
            if (count <= 0) count = 80;
            if (count > 200) count = 200;
            try {
                JSONArray entries = new JSONArray();
                int end;
                int total;
                synchronized (session.files) {
                    total = session.files.size();
                    end = Math.min(total, offset + count);
                    for (int i = offset; i < end; i++) {
                        FolderFile f = session.files.get(i);
                        if (f.deleted) continue;
                        JSONObject item = new JSONObject();
                        item.put("path", f.path);
                        item.put("name", f.name);
                        item.put("url", FOLDER_URL_PREFIX + token + "/" + i);
                        if (f.size >= 0) item.put("size", f.size);
                        if (f.mime != null) item.put("mime", f.mime);
                        entries.put(item);
                    }
                }
                JSONObject payload = new JSONObject();
                payload.put("ok", true);
                payload.put("offset", offset);
                payload.put("total", total);
                payload.put("entries", entries);
                return payload.toString();
            } catch (Exception e) {
                Log.w(TAG, "No se pudo preparar una página de la carpeta elegida", e);
                return "{\"ok\":false,\"error\":\"No se pudo leer la lista de archivos de la carpeta.\"}";
            }
        }

        /**
         * Escribe un archivo de la carpeta elegida con el selector del sistema.
         * `base64` son los bytes nuevos. Devuelve un JSON {ok, error?, backup?}.
         */
        @JavascriptInterface
        public String writeFolderFile(final String token, final int index, final String base64) {
            return writeFolderFileNow(token, index, base64);
        }

        /**
         * Borra un archivo de la carpeta elegida. Devuelve un JSON {ok, error?}.
         */
        @JavascriptInterface
        public String deleteFolderFile(final String token, final int index) {
            return deleteFolderFileNow(token, index);
        }

        /** Versión de la app (versionName del APK). */
        @JavascriptInterface
        public String version() {
            return versionName;
        }

        /**
         * Lee un fragmento de texto con el motor de voz del sistema (TextToSpeech,
         * gratuito y ya incluido en Android). Devuelve false si no hay voz
         * disponible o el texto está vacío. El resultado llega a
         * window.__pliegoTtsEvent con {type: start|done|error, message}.
         */
        @JavascriptInterface
        public boolean ttsSpeak(final String text, final String lang, final float rate) {
            if (text == null) return false;
            final String clean = text.trim();
            if (clean.isEmpty()) return false;
            if (ttsFailed || tts == null) return false;
            if (!ttsReady) {
                // El motor aún se está iniciando: se guarda el último fragmento.
                pendingTtsText = clean;
                pendingTtsLang = lang;
                pendingTtsRate = rate;
                return true;
            }
            return speakNow(clean, lang, rate);
        }

        /** Detiene la lectura en voz alta en curso. */
        @JavascriptInterface
        public void ttsStop() {
            pendingTtsText = null;
            if (tts != null && ttsReady) {
                try {
                    tts.stop();
                } catch (Exception e) {
                    Log.w(TAG, "No se pudo detener la voz", e);
                }
            }
        }

        /** Mantiene la pantalla encendida mientras se lee (FLAG_KEEP_SCREEN_ON). */
        @JavascriptInterface
        public void setKeepScreenOn(final boolean on) {
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    if (webView != null) webView.setKeepScreenOn(on);
                }
            });
        }

        /**
         * Copia el JSON de los widgets (libros en curso, diario, notas y
         * valoraciones) al almacenamiento privado y repinta los que estén
         * colocados en la pantalla de inicio. Se llama desde la web al cambiar
         * los datos y al arrancar, sin que el usuario abra nada más.
         */
        @JavascriptInterface
        public boolean updateWidgets(final String json) {
            if (json == null || json.trim().isEmpty()) return false;
            try {
                WidgetStore.save(MainActivity.this, json);
                runOnUiThread(new Runnable() {
                    @Override
                    public void run() {
                        WidgetProvider.refreshAll(MainActivity.this);
                    }
                });
                return true;
            } catch (Exception e) {
                Log.w(TAG, "No se pudieron actualizar los widgets", e);
                return false;
            }
        }

        /**
         * Pide al sistema añadir uno de los widgets a la pantalla de inicio
         * (Android 8+). kind: nowReading | diary | notes | topRated.
         */
        @JavascriptInterface
        public boolean pinWidget(final String kind) {
            final Class<? extends WidgetProvider> provider = widgetProviderFor(kind);
            if (provider == null) return false;
            final AppWidgetManager manager = AppWidgetManager.getInstance(MainActivity.this);
            if (!manager.isRequestPinAppWidgetSupported()) return false;
            final ComponentName component = new ComponentName(MainActivity.this, provider);
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    try {
                        manager.requestPinAppWidget(component, null, null);
                    } catch (Exception e) {
                        Log.w(TAG, "No se pudo abrir el selector de widgets", e);
                    }
                }
            });
            return true;
        }
    }

    /** Relaciona el tipo que envía la web con su proveedor de widget. */
    private static Class<? extends WidgetProvider> widgetProviderFor(String kind) {
        if (kind == null) return null;
        if ("nowReading".equals(kind)) return NowReadingWidget.class;
        if ("diary".equals(kind)) return LatestDiaryWidget.class;
        if ("notes".equals(kind)) return LatestNotesWidget.class;
        if ("topRated".equals(kind)) return TopRatedWidget.class;
        return null;
    }

    /* ---------- lectura en voz alta (TextToSpeech) ---------- */

    private void initTts() {
        try {
            tts = new TextToSpeech(this, new TextToSpeech.OnInitListener() {
                @Override
                public void onInit(int status) {
                    if (status == TextToSpeech.SUCCESS && tts != null) {
                        ttsReady = true;
                        ttsFailed = false;
                        applyTtsListener();
                        if (pendingTtsText != null) {
                            String text = pendingTtsText;
                            String lang = pendingTtsLang;
                            float rate = pendingTtsRate;
                            pendingTtsText = null;
                            speakNow(text, lang, rate);
                        }
                    } else {
                        ttsReady = false;
                        ttsFailed = true;
                        pendingTtsText = null;
                        deliverTtsEvent("error", "No se pudo iniciar el motor de voz del dispositivo.");
                    }
                }
            });
        } catch (Exception e) {
            ttsFailed = true;
            Log.w(TAG, "No se pudo crear TextToSpeech", e);
        }
    }

    private void applyTtsListener() {
        if (tts == null) return;
        tts.setOnUtteranceProgressListener(new UtteranceProgressListener() {
            @Override
            public void onStart(String utteranceId) {
                deliverTtsEvent("start", null);
            }

            @Override
            public void onDone(String utteranceId) {
                deliverTtsEvent("done", null);
            }

            @Override
            public void onError(String utteranceId) {
                deliverTtsEvent("error", "La voz del dispositivo no pudo leer el texto.");
            }
        });
    }

    private boolean speakNow(final String text, final String lang, final float rate) {
        if (tts == null || !ttsReady) return false;
        try {
            float safeRate = Math.min(3f, Math.max(0.5f, rate));
            tts.setSpeechRate(safeRate);
            int availability = applyTtsLanguage(lang);
            if (availability == TextToSpeech.LANG_MISSING_DATA
                    || availability == TextToSpeech.LANG_NOT_SUPPORTED) {
                // Sin datos del idioma del libro: se prueba con el del sistema.
                int fallback = applyTtsLanguage(Locale.getDefault().toLanguageTag());
                if (fallback == TextToSpeech.LANG_MISSING_DATA
                        || fallback == TextToSpeech.LANG_NOT_SUPPORTED) {
                    deliverTtsEvent("error", "El dispositivo no tiene una voz instalada para este idioma.");
                    return false;
                }
            }
            String utteranceId = "pliego-" + (++ttsSequence);
            int result = tts.speak(text, TextToSpeech.QUEUE_FLUSH, null, utteranceId);
            if (result != TextToSpeech.SUCCESS) {
                deliverTtsEvent("error", "No se pudo iniciar la voz del dispositivo.");
                return false;
            }
            return true;
        } catch (Exception e) {
            Log.w(TAG, "TextToSpeech falló", e);
            deliverTtsEvent("error", "No se pudo iniciar la voz del dispositivo.");
            return false;
        }
    }

    /** Fija el idioma pedido (BCP 47 o etiqueta simple) si el motor lo admite. */
    private int applyTtsLanguage(String lang) {
        Locale locale = Locale.forLanguageTag(lang == null ? "" : lang.replace('_', '-'));
        if (locale.getLanguage() == null || locale.getLanguage().isEmpty()) {
            locale = Locale.getDefault();
        }
        int availability = tts.isLanguageAvailable(locale);
        if (availability >= TextToSpeech.LANG_AVAILABLE) {
            tts.setLanguage(locale);
        }
        return availability;
    }

    /** Avisa a la página del estado de la voz: start, done o error. */
    private void deliverTtsEvent(final String type, final String message) {
        final String json;
        try {
            JSONObject event = new JSONObject();
            event.put("type", type);
            if (message != null) event.put("message", message);
            json = event.toString();
        } catch (Exception e) {
            return;
        }
        runOnUiThread(new Runnable() {
            @Override
            public void run() {
                if (webView == null) return;
                webView.evaluateJavascript(
                        "window.__pliegoTtsEvent && window.__pliegoTtsEvent("
                                + JSONObject.quote(json) + ");",
                        null);
            }
        });
    }

    @Override
    protected void onPause() {
        // La voz no debe seguir sonando con la app en segundo plano.
        pendingTtsText = null;
        if (tts != null && ttsReady) {
            try {
                tts.stop();
            } catch (Exception e) {
                Log.w(TAG, "No se pudo detener la voz", e);
            }
        }
        super.onPause();
    }

    private void toast(final String message) {
        runOnUiThread(new Runnable() {
            @Override
            public void run() {
                Toast.makeText(MainActivity.this, message, Toast.LENGTH_SHORT).show();
            }
        });
    }

    /** Nombre de archivo seguro: sin rutas ni caracteres problemáticos. */
    private static String safeName(String raw) {
        String name = raw == null ? "" : raw.trim();
        int slash = Math.max(name.lastIndexOf('/'), name.lastIndexOf('\\'));
        if (slash >= 0) name = name.substring(slash + 1);
        name = name.replaceAll("[\\p{Cntrl}:*?\"<>|]", "_");
        if (name.isEmpty() || name.equals(".") || name.equals("..")) name = "pliego";
        if (name.length() > 120) name = name.substring(0, 120);
        return name;
    }

    /** Escribe el archivo en Descargas/Pliego (Android 10+) o en la carpeta de la app (8-9). */
    private String writeDownload(String name, String mime, byte[] bytes) throws IOException {
        if (Build.VERSION.SDK_INT >= 29) {
            return Api29.saveDownload(getContentResolver(), name, mime, bytes);
        }
        File base = getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS);
        if (base == null) base = getFilesDir();
        File dir = new File(base, "Pliego");
        if (!dir.exists() && !dir.mkdirs()) {
            throw new IOException("No se pudo crear la carpeta de descargas");
        }
        File target = new File(dir, name);
        FileOutputStream out = new FileOutputStream(target);
        try {
            out.write(bytes);
            out.flush();
        } finally {
            try {
                out.close();
            } catch (IOException ignored) {
                // Nada que hacer.
            }
        }
        return target.getAbsolutePath();
    }

    /** API 29+ (Android 10): MediaStore.Downloads, sin permisos de almacenamiento. */
    private static final class Api29 {
        static String saveDownload(ContentResolver resolver, String name, String mime, byte[] bytes) throws IOException {
            ContentValues values = new ContentValues();
            values.put(MediaStore.Downloads.DISPLAY_NAME, name);
            values.put(MediaStore.Downloads.MIME_TYPE, mime);
            values.put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/Pliego");
            values.put(MediaStore.Downloads.IS_PENDING, 1);
            Uri uri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
            if (uri == null) throw new IOException("No se pudo crear el archivo en Descargas");
            try {
                OutputStream out = resolver.openOutputStream(uri);
                if (out == null) throw new IOException("No se pudo abrir el archivo en Descargas");
                try {
                    out.write(bytes);
                    out.flush();
                } finally {
                    try {
                        out.close();
                    } catch (IOException ignored) {
                        // Nada que hacer.
                    }
                }
                ContentValues done = new ContentValues();
                done.put(MediaStore.Downloads.IS_PENDING, 0);
                resolver.update(uri, done, null, null);
            } catch (IOException e) {
                try {
                    resolver.delete(uri, null, null);
                } catch (Exception ignored) {
                    // Nada que hacer.
                }
                throw e;
            }
            return "Descargas/Pliego/" + name;
        }
    }

    /** API 30+ (Android 11): borde a borde e insets tipados. */
    private static final class Api30 {
        static void setDarkBars(Window window, boolean dark) {
            WindowInsetsController controller = window.getInsetsController();
            if (controller == null) return;
            int mask = WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS
                    | WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS;
            controller.setSystemBarsAppearance(dark ? 0 : mask, mask);
        }

        /** Devuelve {izquierda, arriba, derecha, abajo de barras, abajo del teclado}. */
        static int[] readInsets(WindowInsets insets) {
            Insets bars = insets.getInsets(
                    WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout());
            Insets ime = insets.getInsets(WindowInsets.Type.ime());
            return new int[] { bars.left, bars.top, bars.right, bars.bottom, ime.bottom };
        }
    }
}
