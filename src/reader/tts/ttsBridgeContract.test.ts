import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Contrato entre la web y los contenedores nativos para la lectura en voz alta
 * y la pantalla encendida: lo que la web llama en window.PliegoAndroid /
 * window.PliegoDesktop tiene que existir de verdad en MainActivity.java, en el
 * preload de Electron y en su proceso principal.
 */
function source(relative: string): string {
  return readFileSync(resolve(process.cwd(), relative), 'utf8');
}

const java = source('android/src/com/alefthau/pliego/MainActivity.java');
const manifest = source('android/AndroidManifest.xml');
const electronMain = source('windows/electron/main.cjs');
const electronPreload = source('windows/electron/preload.cjs');
const env = source('src/utils/env.ts');

/** Bloque de código de un método del puente con su anotación @JavascriptInterface. */
function javaBridgeMethod(name: string): string {
  const start = java.indexOf(`public ${name}`);
  expect(start, `MainActivity.java no declara ${name}`).toBeGreaterThan(-1);
  const next = java.indexOf('@JavascriptInterface', start + 1);
  return java.slice(start, next === -1 ? java.length : next);
}

describe('puente Android (MainActivity.java)', () => {
  it('ttsSpeak(texto, idioma, velocidad) existe, es del puente y devuelve boolean', () => {
    const method = javaBridgeMethod('boolean ttsSpeak(');
    expect(java.slice(java.indexOf('@JavascriptInterface', java.indexOf('boolean ttsSpeak(') - 200), java.indexOf('boolean ttsSpeak('))).toContain('@JavascriptInterface');
    expect(method).toContain('String text');
    expect(method).toContain('String lang');
    expect(method).toContain('float rate');
    expect(method).toContain('return speakNow(clean, lang, rate);');
    expect(java).toContain('tts.speak(text, TextToSpeech.QUEUE_FLUSH, null, utteranceId)');
  });

  it('ttsStop() existe, es del puente y detiene el TextToSpeech', () => {
    const method = javaBridgeMethod('void ttsStop(');
    expect(method).toContain('tts.stop()');
    expect(java.indexOf('@JavascriptInterface', java.indexOf('void ttsStop(') - 200)).toBeGreaterThan(-1);
  });

  it('setKeepScreenOn(activo) existe y mantiene encendida la pantalla del WebView', () => {
    const method = javaBridgeMethod('void setKeepScreenOn(');
    expect(method).toContain('boolean on');
    expect(method).toContain('webView.setKeepScreenOn(on)');
  });

  it('crea el TextToSpeech del sistema y escucha el progreso de cada frase', () => {
    expect(java).toContain('import android.speech.tts.TextToSpeech;');
    expect(java).toContain('import android.speech.tts.UtteranceProgressListener;');
    expect(java).toContain('new TextToSpeech(this');
    expect(java).toContain('new UtteranceProgressListener()');
    expect(java).toContain('public void onStart(String utteranceId)');
    expect(java).toContain('public void onDone(String utteranceId)');
    expect(java).toContain('public void onError(String utteranceId)');
    expect(java).toContain('tts.shutdown()');
    expect(java).toContain('tts.stop()');
  });

  it('devuelve los eventos de voz a la página con el formato que espera speechEngine.ts', () => {
    expect(java).toContain('window.__pliegoTtsEvent && window.__pliegoTtsEvent(');
    expect(java).toContain('deliverTtsEvent("start", null)');
    expect(java).toContain('deliverTtsEvent("done", null)');
    expect(java).toContain('deliverTtsEvent("error"');
    expect(java).toContain('event.put("type", type)');
    expect(java).toContain('event.put("message", message)');
    expect(java).toContain('JSONObject.quote(json)');
  });

  it('el manifiesto declara el servicio de voz para Android 11+', () => {
    expect(manifest).toContain('<queries>');
    expect(manifest).toContain('android.intent.action.TTS_SERVICE');
  });
});

describe('puente de escritorio (Electron)', () => {
  it('el preload expone setKeepScreenOn y lo envía al proceso principal', () => {
    expect(electronPreload).toContain("ipcRenderer.send('pliego:keep-screen-on', Boolean(on))");
    expect(electronPreload).toContain('setKeepScreenOn:');
    expect(electronPreload).toMatch(/setKeepScreenOn: \(on\) =>/);
  });

  it('el proceso principal usa powerSaveBlocker para no apagar la pantalla', () => {
    expect(electronMain).toContain('powerSaveBlocker');
    expect(electronMain).toContain("ipcMain.on('pliego:keep-screen-on'");
    expect(electronMain).toContain("powerSaveBlocker.start('prevent-display-sleep')");
    expect(electronMain).toContain('powerSaveBlocker.stop(');
    expect(electronMain).toContain('powerSaveBlocker.isStarted(');
  });

  it('suelta el bloqueo al cerrar la ventana o la app', () => {
    const closedBlock = electronMain.slice(electronMain.indexOf("win.on('closed'"), electronMain.indexOf("win.on('closed'") + 260);
    expect(closedBlock).toContain('setKeepScreenOn(false)');
    const quitBlock = electronMain.slice(electronMain.indexOf("app.on('before-quit'"), electronMain.indexOf("app.on('before-quit'") + 260);
    expect(quitBlock).toContain('setKeepScreenOn(false)');
  });
});

describe('tipos del puente que usa la web', () => {
  it('env.ts declara las funciones opcionales que llaman TTS y pantalla encendida', () => {
    expect(env).toContain('ttsSpeak?: (text: string, lang: string, rate: number) => boolean;');
    expect(env).toContain('ttsStop?: () => void;');
    expect(env).toMatch(/PliegoAndroidBridge[\s\S]*setKeepScreenOn\?: \(on: boolean\) => void;/);
    expect(env).toMatch(/PliegoDesktopBridge[\s\S]*setKeepScreenOn\?: \(on: boolean\) => void;/);
  });
});
