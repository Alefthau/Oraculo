/**
 * Detección de codificación y decodificación de archivos de texto plano.
 *
 * Orden de comprobación:
 * 1. Marca de orden de bytes (BOM): UTF-8, UTF-16 LE o UTF-16 BE.
 * 2. Sin BOM: si hay muchos bytes nulos en posiciones pares (o impares),
 *    el archivo es UTF-16 LE (o BE) sin BOM, típico de Windows.
 * 3. UTF-8 estricto (`fatal`): si el archivo es UTF-8 válido, se usa.
 * 4. Si no, Windows-1252 (compatible con Latin-1 en el rango habitual).
 * 5. Último recurso: UTF-8 con reemplazo, para no perder el archivo.
 */

export type TextEncoding = 'utf-8' | 'utf-16le' | 'utf-16be' | 'windows-1252';

export interface DecodedText {
  /** Texto con saltos de línea normalizados a `\n` y sin BOM. */
  text: string;
  encoding: TextEncoding;
  hadBom: boolean;
}

export interface DetectedEncoding {
  encoding: TextEncoding;
  bomLength: number;
  hadBom: boolean;
}

const UTF8_BOM = [0xef, 0xbb, 0xbf];
const UTF16LE_BOM = [0xff, 0xfe];
const UTF16BE_BOM = [0xfe, 0xff];

function startsWith(bytes: Uint8Array, prefix: number[]): boolean {
  if (bytes.length < prefix.length) return false;
  for (let index = 0; index < prefix.length; index += 1) {
    if (bytes[index] !== prefix[index]) return false;
  }
  return true;
}

/** Heurística para UTF-16 sin BOM: los textos latinos tienen un byte nulo por cada carácter ASCII. */
function guessUtf16(bytes: Uint8Array, offset: number): 'utf-16le' | 'utf-16be' | null {
  const sampleLength = Math.min(bytes.length - offset, 4096);
  if (sampleLength < 8) return null;
  let zeroEven = 0;
  let zeroOdd = 0;
  let pairs = 0;
  for (let index = offset; index + 1 < offset + sampleLength; index += 2) {
    pairs += 1;
    if (bytes[index] === 0) zeroEven += 1;
    if (bytes[index + 1] === 0) zeroOdd += 1;
  }
  if (pairs === 0) return null;
  const evenRatio = zeroEven / pairs;
  const oddRatio = zeroOdd / pairs;
  // Texto ASCII/Latino en UTF-16 LE: byte alto (posición impar) a cero.
  if (oddRatio > 0.3 && evenRatio < 0.05) return 'utf-16le';
  if (evenRatio > 0.3 && oddRatio < 0.05) return 'utf-16be';
  return null;
}

/** Decide la codificación de un archivo de texto a partir de sus primeros bytes. */
export function detectTextEncoding(bytes: Uint8Array): DetectedEncoding {
  if (startsWith(bytes, UTF8_BOM)) return { encoding: 'utf-8', bomLength: 3, hadBom: true };
  if (startsWith(bytes, UTF16LE_BOM)) return { encoding: 'utf-16le', bomLength: 2, hadBom: true };
  if (startsWith(bytes, UTF16BE_BOM)) return { encoding: 'utf-16be', bomLength: 2, hadBom: true };

  const guessed = guessUtf16(bytes, 0);
  if (guessed) return { encoding: guessed, bomLength: 0, hadBom: false };

  try {
    new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    return { encoding: 'utf-8', bomLength: 0, hadBom: false };
  } catch {
    return { encoding: 'windows-1252', bomLength: 0, hadBom: false };
  }
}

/** Normaliza saltos de línea y quita marcas invisibles al principio. */
export function normalizeTextNewlines(text: string): string {
  return text
    .replace(/^\uFEFF/, '')
    .replace(/\r\n?/g, '\n')
    .replace(/\u0000/g, '');
}

/**
 * Decodifica un archivo de texto plano detectando su codificación.
 * Lanza un error solo si el navegador no puede decodificar con ninguna.
 */
export function decodeTextBuffer(buffer: ArrayBuffer | Uint8Array): DecodedText {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  const detected = detectTextEncoding(bytes);
  const body = bytes.subarray(detected.bomLength);
  let text: string;
  switch (detected.encoding) {
    case 'utf-16le':
      text = new TextDecoder('utf-16le').decode(body);
      break;
    case 'utf-16be':
      text = new TextDecoder('utf-16be').decode(body);
      break;
    case 'windows-1252':
      try {
        text = new TextDecoder('windows-1252').decode(body);
      } catch {
        text = new TextDecoder('utf-8').decode(body);
      }
      break;
    default:
      text = new TextDecoder('utf-8').decode(body);
  }
  return { text: normalizeTextNewlines(text), encoding: detected.encoding, hadBom: detected.hadBom };
}
