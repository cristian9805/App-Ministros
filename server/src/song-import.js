// Importación de canciones desde Word, PDF o una imagen. Devuelve un borrador que la persona revisa y guarda.
// Word y PDF se leen con read-song-document.ps1. Las imágenes usan Gemini, si hay clave, y el OCR de Windows.
// Gemini aporta el texto y la imagen, la posición de los acordes: image-alignment.js la mide en los píxeles y,
// si no es posible, se toma del OCR.

import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseEnv, promisify } from 'node:util';
import { alignedHeader, alignImportedChords, imageColumnText, expandTabs, isChordRow, isTone, normalizeImportedRows, normalizeNoteNotation, normalizeSectionLabels, parseAlignedChart } from './chords.js';
import { recognizeGeminiImage } from './gemini-song-image.js';
import { alignScanToImage } from './image-alignment.js';

export const importLimit = 10 * 1024 * 1024;
export const sourceLimit = 48_000;
export const sourceLimitLabel = '48 000';
const execute = promisify(execFile);
const reader = fileURLToPath(new URL('../scripts/read-song-document.ps1', import.meta.url));
const keyLine = /^\s*(?:tono|tonalidad|key)\s*[:=]\s*((?:[A-G]|do|re|mi|fa|sol|la|si)\s*[#♯b♭]?)(?:\s*(menor|mayor|minor|major|[mM]))?\s*$/iu;
const metadataLine = /^\s*(t[ií]tulo|artista|int[eé]rprete|cantante|agrupaci[oó]n|grupo)\s*[:=]\s*(.+)$/iu;
const chartSection = /^\s*\[?(?:intro(?:ducci[oó]n|du[cç][aã]o)?|vers[oe]|estrof[ae]|(?:pr[eé] ?-? ?)?(?:coro|estribillo|refr[aá]n|refr[aã]o|chorus)|puente|ponte|interl[uú]dio|outro)\b[\s\]:()\dx×]*$/iu;
const introLine = /^\s*(?:intro(?:ducci[oó]n)?\s*:|\[intro\])/iu;
const pageControls = /^(?:principal(?: +m[aá]s)?|cifra club|la cuerda|lacuerda\.net|guardar|compartir|imprimir)$/iu;
// Los primeros bytes confirman el formato. La extensión del archivo no basta.
const readers = {
  docx: (file) => file.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 0x03, 0x04])),
  pdf: (file) => file.subarray(0, 1024).includes('%PDF-'),
  png: (file) => file.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])),
  jpg: (file) => file[0] === 255 && file[1] === 216 && file[2] === 255,
};

export function supportsSongDocument(format) {
  return Object.hasOwn(readers, format);
}

// Lee una línea como «Tono: Sol menor» o «Key: F#m».
function readKey(line) {
  const key = keyLine.exec(line);
  if (!key) return null;
  const note = normalizeNoteNotation(key[1].replace(/\s/gu, ''));
  const tone = note[0].toUpperCase() + note.slice(1).toLowerCase();
  if (!isTone(tone)) return null;
  return { tone, mode: key[2] === 'm' || /^(menor|minor)$/iu.test(key[2] ?? '') ? 'minor' : 'major' };
}

function cleanMetadata(value) {
  return typeof value === 'string' && !/[\r\n]/u.test(value) && value.trim().length <= 120 ? value.trim() : '';
}

export function makeImportDraft(text, metadata = {}, { repairOcr = false } = {}) {
  // El borrador separa título, artista y tono del contenido que conserva las columnas.
  const lines = text.split(/\r\n?|\n/u).map(expandTabs);
  const output = [];
  let key;
  let title = cleanMetadata(metadata.title);
  let artist = cleanMetadata(metadata.artist);
  for (const line of lines) {
    const printedKey = readKey(line);
    if (!key && printedKey) {
      key = printedKey;
      continue;
    }
    const label = metadataLine.exec(line);
    if (label && !output.some((value) => value.trim())) {
      const value = cleanMetadata(label[2]);
      if (/^t[ií]tulo$/iu.test(label[1])) title ||= value;
      else artist ||= value;
      continue;
    }
    output.push(line.trimEnd());
  }

  // Los nombres de sección cambian aquí y no en la lectura, porque la imagen se mide con las palabras impresas.
  const body = normalizeImportedRows(output, repairOcr).map(normalizeSectionLabels).join('\n').replace(/^\n+|\n+$/gu, '');
  const source = body ? alignedHeader + body : '';
  const chordCount = source ? parseAlignedChart(source).reduce((total, { notes }) => total + notes.length, 0) : 0;
  key ??= readKey(`Tono: ${cleanMetadata(metadata.key)}`);
  return { source, title, artist, tone: key?.tone ?? null, mode: key?.mode ?? 'major', chordCount };
}

// Primer renglón de la canción en una captura: el del tono o el del compás que lo precede. 0 si no se reconoce.
export function imageChartStart(lines) {
  const start = lines.findIndex(readKey);
  // El tono impreso separa el encabezado de la página de la canción. Se conserva una
  // sección anterior a esa línea y no se recortan las imágenes sin un tono fiable.
  if (start <= 0 || start >= lines.length / 2) return 0;
  const preamble = lines.slice(0, start);
  if (preamble.some((line) => chartSection.test(line) || introLine.test(line))) return 0;
  const previous = preamble.findLastIndex((line) => line.trim());
  return previous >= 0 && /^\s*(?:comp[aá]s|time signature)\s*[:=]/iu.test(preamble[previous]) ? previous : start;
}

// Busca el título y el artista en los renglones anteriores a la canción.
export function imageHeader(lines) {
  const chartStart = imageChartStart(lines);
  const beginning = lines.findIndex((line) => line.trim());
  const intro = lines.findIndex((line) => introLine.test(line) || /^\s*intro(?:\s*\(x\d+\))?\s*$/iu.test(line));
  const headerEnd = lines.findIndex((line, index) => index === chartStart && chartStart > 0 || index === intro ||
    pageControls.test(line.trim()) && index > beginning);
  const metadata = {};
  if (headerEnd <= 0) return { metadata, start: chartStart };

  const header = lines.slice(0, headerEnd).map((line) => line.trim().replace(/\s{2,}/gu, ' '))
    .filter(Boolean);
  for (const text of header) {
    const label = metadataLine.exec(text);
    if (!label) continue;
    const field = /^t[ií]tulo$/iu.test(label[1]) ? 'title' : 'artist';
    metadata[field] ||= cleanMetadata(label[2]);
  }
  const name = (text) => text && /\p{L}{2}/u.test(text) &&
    !/^(?:comp[aá]s\s*:|subid[oa] por|publicidad|anuncio|precio|[\p{L} ]+\s+\[\d{4}\])/iu.test(text) &&
    !chartSection.test(text) && !readKey(text) && !metadataLine.test(text);
  const [first, second] = header.filter((text) => !/^\d+(?:[.,]\d+)?\s*\/\s*\d+(?:\s*\(\d+\))?$/u.test(text));
  const plausibleHeader = (chartStart > 0 || header.length <= 8) && !header.some((text) => chartSection.test(text)) &&
    !parseAlignedChart(alignedHeader + header.join('\n')).some(({ notes }) => notes.length);
  if (plausibleHeader) {
    if (name(first)) metadata.title ||= cleanMetadata(first);
    if (metadata.title && name(second) && second.toLowerCase() !== metadata.title.toLowerCase()) metadata.artist ||= cleanMetadata(second);
  }
  // Descarta el encabezado de la página si debajo hay un comienzo claro de la canción.
  return { metadata, start: chartStart || (plausibleHeader && metadata.title && intro === headerEnd ? intro : 0) };
}

// Devuelve null si la lectura está vacía, es demasiado larga o perdió los saltos de línea.
export function makeGeminiDraft(scan) {
  const lines = scan.chart.split('\n');
  const left = lines.slice(imageChartStart(lines)).join('\n');
  // Las columnas ya separadas por el lector se guardan en orden de lectura.
  const text = scan.rightChart
    ? left.trimEnd() + '\n\n' + scan.rightChart.replace(/^(?:[^\S\n]*\n)+/u, '')
    : left;
  const draft = makeImportDraft(text, scan);
  if (!draft.source || draft.source.length > sourceLimit + alignedHeader.length) return null;

  // Solo cuentan los renglones con texto. Los datos y las líneas en blanco podrían ocultar una hoja sin saltos.
  const bodyRows = draft.source.slice(alignedHeader.length).split('\n').filter((line) => line.trim());
  return bodyRows.length === 1 && bodyRows[0].length > 120 ? null : draft;
}

function uncertain(draft) {
  return draft.source.includes('[?]') ? ' [?] indica un fragmento ilegible en la imagen.' : '';
}

// Lee la imagen una o dos veces y elige el mejor borrador. aligned indica si los acordes se midieron en la imagen.
export async function readGeminiDraft(file, format, apiKey, imagePixels) {
  // Ambos intentos comparten el presupuesto. Si el primero sirve, el segundo coteja ese borrador con la imagen.
  const budget = AbortSignal.timeout(50_000);
  const recognize = (preliminary) => recognizeGeminiImage(file, format, apiKey, preliminary,
    AbortSignal.any([budget, AbortSignal.timeout(35_000)])).catch(() => null);
  const measure = async (scan) => {
    const image = scan && await imagePixels;
    return image ? alignScanToImage(scan, image, isChordRow) : { scan, verified: false, aligned: 0 };
  };
  const { scan: first, ...firstMeasure } = await measure(await recognize());
  const initial = first && makeGeminiDraft(first);
  // Si cada palabra ocupa en la imagen el ancho esperado, no hace falta gastar tiempo en otra lectura.
  if (initial && firstMeasure.verified) {
    return { draft: initial, aligned: true, notice: 'Las posiciones de los acordes se midieron en la imagen.' + uncertain(initial) };
  }
  const { scan: second, ...secondMeasure } = await measure(await recognize(initial ? first : undefined));
  const reviewed = second && makeGeminiDraft(second);
  // Una revisión parcial no debe sustituir una lectura que reconoció más acordes.
  const lostColumn = initial && first.rightChart && !second?.rightChart;
  const accepted = reviewed && (!initial || (!lostColumn && reviewed.chordCount >= initial.chordCount));
  const draft = accepted ? reviewed : initial;
  if (!draft) return null;

  let notice = 'Gemini completó una lectura. Revisa los acordes en la vista previa.';
  if (accepted && initial) notice = 'Gemini comprobó la transcripción con una segunda lectura.';
  else if (reviewed && lostColumn) notice = 'Se conservó la primera lectura de Gemini para mantener el orden de las columnas.';
  else if (reviewed && initial) notice = 'Se conservó la primera lectura de Gemini porque la revisión detectó menos acordes. Comprueba su posición en la vista previa.';
  const aligned = (accepted ? secondMeasure : firstMeasure).aligned > 0;
  if (aligned) notice += ' Las posiciones de los acordes se midieron en la imagen.';
  return { draft, aligned, notice: notice + uncertain(draft) };
}

// Punto de entrada de la importación. Usa una carpeta temporal que se borra siempre al terminar.
export async function readSongDocument(file, format) {
  if (process.platform !== 'win32') throw new Error('La importación de archivos requiere el servidor Ministros en Windows.');
  if (!supportsSongDocument(format) || !readers[format](file)) {
    throw new Error('El contenido del archivo no coincide con su formato.');
  }
  const temporary = await mkdtemp(join(tmpdir(), 'ministros-import-'));
  // Un directorio exclusivo evita mezclar archivos de solicitudes simultáneas.
  const path = join(temporary, `cancion.${format}`);
  const pixelsPath = join(temporary, 'pixeles.bin');
  const stop = new AbortController();
  const running = [];
  try {
    await writeFile(path, file, { flag: 'wx' });
    const powershell = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    const image = format === 'png' || format === 'jpg';
    const runReader = (options) => {
      const child = execute(powershell, [
        '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', reader, '-Path', path, '-Format', format,
        ...options,
      ], { windowsHide: true, timeout: 45_000, maxBuffer: image ? 4_000_000 : 512_000, signal: stop.signal });
      running.push(child);
      return child;
    };
    const readPixels = async () => {
      const { stdout } = await runReader(['-PixelsPath', pixelsPath]);
      const [width, height] = stdout.trim().split(' ').map(Number);
      return { width, height, pixels: await readFile(pixelsPath) };
    };
    const read = async () => {
      const { stdout } = await runReader(image ? ['-Geometry'] : []);
      return image ? imageColumnText(JSON.parse(stdout.replace(/^\uFEFF/u, '')).rows) : stdout;
    };
    try {
      let draft;
      let importNotice;
      let imageReading;
      // Gemini solo recibe imágenes. Word, PDF y el respaldo de imágenes usan el lector local.
      if (image) {
        const apiKey = await geminiKey();
        if (apiKey) {
          // El OCR local conserva posiciones en píxeles y puede trabajar mientras responde Gemini.
          imageReading = read();
          imageReading.catch(() => {});
          const result = await readGeminiDraft(file, format, apiKey, readPixels().catch(() => null));
          draft = result?.draft;
          if (draft) {
            importNotice = result.notice;
          }
          // El OCR solo hace falta si no se pudo medir la imagen o faltan el título o el artista.
          if (draft && (!result.aligned || !draft.title || !draft.artist)) {
            const text = await imageReading.catch(() => '');
            const lines = text.split(/\r\n?|\n/u);
            const { metadata, start } = imageHeader(lines);
            draft.title ||= metadata.title ?? '';
            draft.artist ||= metadata.artist ?? '';
            const local = makeImportDraft(lines.slice(start).join('\n'), metadata, { repairOcr: true });
            if (!result.aligned && local.chordCount) {
              const aligned = alignImportedChords(draft.source, local.source, { preserveImageColumns: true });
              if (aligned !== draft.source && aligned.length <= sourceLimit + alignedHeader.length) {
                draft.source = aligned;
                importNotice += ' Se ajustaron posiciones de acordes con el OCR de la imagen.';
              }
            }
          }
          if (!draft) importNotice = 'Gemini no completó la lectura. Se usó el lector de Windows.';
        } else {
          importNotice = 'Gemini no está configurado. Se usó el lector de Windows.';
        }
      }
      if (!draft) {
        const text = await (imageReading ?? read());
        const lines = image ? text.split(/\r\n?|\n/u) : null;
        const header = lines ? imageHeader(lines) : null;
        draft = header
          ? makeImportDraft(lines.slice(header.start).join('\n'), header.metadata, { repairOcr: true })
          : makeImportDraft(text);
      }
      if (!draft.source) throw new Error('No se encontró texto legible en este archivo.');
      const length = draft.source.length - alignedHeader.length;
      if (length > sourceLimit) {
        throw new Error(`El texto extraído tiene ${length} caracteres. El máximo es de ${sourceLimitLabel} caracteres por canción.`);
      }
      return importNotice ? { ...draft, importNotice } : draft;
    } catch (error) {
      if (!error.code) throw error;
      if (error.killed) throw new Error('El archivo tardó demasiado en procesarse. Prueba con menos páginas o una imagen más pequeña.');
      const detail = error.stderr?.trim() ?? '';
      if (/^(Instala un idioma|El PDF admite)/u.test(detail)) throw new Error(detail);
      throw new Error('No se pudo leer el archivo. Comprueba que abra correctamente y que no tenga contraseña.');
    }
  } finally {
    // Cierra los lectores pendientes antes de borrar los archivos que usan.
    stop.abort();
    await Promise.allSettled(running);
    await rm(temporary, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
}

// La variable de entorno tiene prioridad sobre server/.env. El archivo se lee en cada importación.
async function geminiKey() {
  const serverKey = process.env.GEMINI_API_KEY?.trim();
  if (serverKey) return serverKey;
  const config = await readFile(new URL('../.env', import.meta.url), 'utf8').catch((error) => {
    if (error.code === 'ENOENT') return '';
    throw error;
  });
  return parseEnv(config).GEMINI_API_KEY?.trim();
}
