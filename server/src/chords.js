// Lectura, transposición y distribución de las letras con acordes. Una canción se guarda en uno de dos formatos:
// - Con el encabezado «#!columnas», el texto conserva sus espacios y los acordes van en filas sobre la letra.
// - Sin él, cada acorde va entre corchetes delante de su sílaba, como «[Am]Santo».
// Una nota ocupa la columna start y length caracteres. chord es el acorde en cifrado, sin transponer.

import { instrumentWords as instruments, sectionNames } from '../../shared/section-names.js';
import { replaceWrittenPad, songPad, writtenPad } from '../../shared/song-pad.js';

// Tonos que se aceptan al guardar. sharps, majorKeys y minorKeys dan el nombre de cada semitono.
const toneNames = ['C', 'C#', 'Db', 'D', 'D#', 'Eb', 'E', 'F', 'F#', 'Gb', 'G', 'G#', 'Ab', 'A', 'A#', 'Bb', 'B'];
const sharps = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const majorKeys = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
const minorKeys = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'G#', 'A', 'Bb', 'B'];
const natural = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
// Una barra seguida de un número separa tensiones, como en «E7(4/9)» y «A6/9». Seguida de una nota, indica el bajo.
const chordPattern = /^([A-G](?:#|b)?)((?:[0-9a-zA-Z+#b°ºøΔ(),-]|\/(?=(?:[#b+-]|maj|add|sus|omit|no|M)?\d))*)(?:\/([A-G](?:#|b)?))?$/u;
const qualityPattern = /^(?:(?:maj|min|dim|aug|sus|add|omit|no|m|M|°|º|ø|Δ|[0-9+#b(),/-]))*$/u;
// Tensiones entre paréntesis pegadas al acorde: «(4/9)», «(5-)», «(add9)», «(maj7)». «(x2)» es una repetición.
const tensions = /[^\s()]+(?:\((?:maj|min|dim|aug|sus|add|omit|no|m|M|[0-9+#b\u266f\u266d,/-])*\d[+#b\u266f\u266d-]?\)[^\s()]*)*/gu;
const spanishNotes = { do: 'C', re: 'D', mi: 'E', fa: 'F', sol: 'G', la: 'A', si: 'B' };
const sectionPatterns = sectionNames.map(({ words, name }) => ({ name, exact: new RegExp('^(?:' + words + ')$', 'iu') }));
const sectionWords = '(?:' + sectionNames.map(({ words }) => words).join('|') + ')';
const sectionLabel = sectionWords + '(?:\\s+\\d+)?';
// Tras el nombre puede haber un número o una repetición, como «Coro 2:» o «Coro (x2)».
const sectionEnd = '(?:[\\s\\d:.,()x×-]*)';
const bracketedLabel = new RegExp('(^\\s*|\\s{3,})([[({]\\s*)(' + sectionWords + ')(' + sectionEnd + '[\\])}]:?)(\\s*)', 'giu');
const bareLabel = new RegExp('^(\\s*)()(' + sectionWords + ')(' + sectionEnd + ')()$', 'iu');
const progressionLabel = new RegExp('^(\\s*)()(' + sectionWords + ')((?:\\s+\\d+(?=[\\s:]))?:?)(\\s+)(?=\\S)', 'iu');
const sectionName = new RegExp('^\\s*' + sectionLabel + '\\s*:?\\s*$', 'iu');
// Admite una aclaración, como «Intro (Final)».
const namedPrefix = new RegExp('^\\s*' + sectionLabel + '(?:\\s*\\(' + sectionLabel + '\\))?(?:\\s*:\\s*|\\s+)', 'iu');
const parenthesizedPrefix = new RegExp('^\\s*\\(' + sectionLabel + '\\)\\s*:?\\s*', 'iu');
const repeatPrefix = /^\s*\/+\s*(?:[x\u00d7]\d+|\d+[x\u00d7])\s+/iu;
// Una indicación al final de una progresión, como «Em7 C D segunda vuelta», no es letra.
const trailingCue = /\s\(?(?:(?:primera|segunda|tercera|cuarta|[uú]ltima|\d+(?:ra|da|ta|[aª])?)\s+(?:vuelta|vez)|\d+\s+(?:vueltas|veces)|bis)\)?\s*$/iu;
// Quien escribe la hoja puede usar cualquier etiqueta, incluso con erratas: «GUITARRA Am-G», «INTRUMENTAL C G Am».
// Entre sus palabras puede haber un enlace corto, como en «Solo de Guitarra 2: A# C/E».
const freeLabel = /^\s*\(?\p{L}{3,}(?:\s+(?:(?:de|del|en|con|y|la|el)\s+){0,2}\p{L}{3,}){0,2}(?:\s+\d+)?\)?(?:\s*:\s*|\s+)(?=[A-G(])/u;
const instrumentLabel = new RegExp('^\\s*\\(?' + instruments + '\\b', 'iu');
// El nombre también puede ir al final: «(C# D# Fm Cm) Instrumental».
const trailingLabel = new RegExp('(?<=[\\s)])[(\\[]?(?:' + sectionLabel + '|' + instruments + ')[)\\]]?\\s*:?\\s*$', 'iu');
// Una explicación larga termina en dos puntos: «(Figura del teclado antes del coro: F# A E)».
const describedLabel = /^[^:]*\p{L}{3}[^:]*:\s*(?=[A-G])/u;
const medleyHeading = /^\s*\[\s*canci[oó]n\s*([1-9]\d*)\s*(:?)\s*\]\s*(:?)\s*(\S.*?)\s*$/iu;
const bracedSection = /^\s*\{([^{}]+)\}\s*$/u;
export const alignedHeader = '#!columnas\n';

// El selector ofrece una opción por semitono. La validación también admite bemoles guardados.
export const tones = sharps.map((id) => ({ id, label: id }));

export function expandTabs(line) {
  let result = '';
  for (const character of line) {
    // El espacio de ancho cero pegado desde otro editor no ocupa una columna.
    if (character === '\u200b') continue;
    result += character === '\t' ? ' '.repeat(8 - result.length % 8) : character;
  }
  return result;
}

export function isTone(value) {
  return toneNames.includes(value);
}

// Número de semitonos desde C, de 0 a 11.
function semitone(note) {
  const accidental = note.endsWith('#') ? 1 : note.endsWith('b') ? -1 : 0;
  return (natural[note[0]] + accidental + 12) % 12;
}

// Separa la raíz, el tipo y el bajo. Devuelve null si el texto no es un acorde.
function parseChord(text) {
  const chord = chordPattern.exec(text.replaceAll('♯', '#').replaceAll('♭', 'b'));
  return chord && qualityPattern.test(chord[2]) ? chord : null;
}

function isChord(text) {
  return text === 'N.C.' || Boolean(parseChord(text));
}

// Convierte «Sol#m» en «G#m» y unifica los signos de sostenido y bemol.
export function normalizeNoteNotation(token) {
  return token.replaceAll('♯', '#').replaceAll('♭', 'b')
    .replace(/(^|\/)(do|re|mi|fa|sol|la|si)/giu, (_, separator, note) => separator + spanishNotes[note.toLowerCase()]);
}

// «La la la» o «mi sol» también son letra. Una fila de acordes en español usa columnas separadas,
// mayúsculas o signos como m, 7 y #. Una letra separa sus palabras con un espacio o una coma.
function isSungSyllables(words) {
  if (words.length < 2 || !words.every(({ bare }) => /^(?:do|re|mi|fa|sol|la|si|[A-G])$/iu.test(bare))) return false;
  // «La...la...la» se canta igual que «La la la»: los puntos pegados no separan columnas.
  if (words.some(({ start, dotted }, index) => index > 0 && !dotted && start - words[index - 1].start - words[index - 1].bare.length > 2)) return false;
  const names = words.map(({ bare }) => bare.toLowerCase());
  return words.some(({ bare }) => /^(?:do|re|mi|fa|sol|la|si)$/u.test(bare)) ||
    (words.length > 2 && names[0].length > 1 && names.every((name) => name === names[0]));
}

// «1 [A-E-G, C-D]» es una serie de notas. «[Am]» marca un solo acorde y «[Coro]» es una etiqueta.
function openNoteBrackets(line) {
  const opened = line.replace(/\[([^[\]]+)\]/gu, (group, inner) =>
    /^\s*[A-G]/u.test(inner) && !isChord(normalizeNoteNotation(inner.trim())) && alignedRow(inner).length > 1 ? ` ${inner} ` : group);
  return opened === line ? line : opened.replace(/^\s*\d+[.):]?\s/u, (number) => ' '.repeat(number.length));
}

function wordCue(text) {
  // «(PIANO)» al final es una indicación. «(Am G)» y «(Sol)» son acordes.
  const cue = /\s\(([^()]*\p{L}{3}[^()]*)\)\s*$/u.exec(text);
  return cue && !cue[1].trim().split(/[\s-]+/u).some((word) => isChord(normalizeNoteNotation(word))) ? cue : null;
}

// Unifica el nombre de la sección en una línea importada, pegada o escrita: «[Estribillo]» pasa a «[Coro]» y «PRE CORO» a «Pre-Coro».
// Lo que sigue en la misma línea conserva su columna, y la letra que menciona esas palabras no cambia.
export function normalizeSectionLabels(line) {
  // Un acorde entre corchetes ya va pegado a su sílaba y no depende de la columna.
  const inline = Array.from(line.matchAll(/\[([^[\]]+)\]/gu)).some(([, value]) => isChord(normalizeNoteNotation(value.trim())));
  const rename = (label, indent, open, words, end, gap, offset, whole) => {
    const { name } = sectionPatterns.find(({ exact }) => exact.test(words));
    // Una repetición como «(x2)» no ocupa una columna de la letra ni de los acordes.
    const followed = /[^\s\d().:x×]/iu.test(whole.slice(offset + label.length));
    const space = followed && gap && !inline ? ' '.repeat(Math.max(1, gap.length + words.length - name.length)) : gap;
    return indent + open + name + end + space;
  };
  let result = line.replace(bracketedLabel, rename);
  result = bareLabel.test(result) ? result.replace(bareLabel, rename)
    : isChordRow(result) ? result.replace(progressionLabel, rename) : result;
  // «(Repetir estribillo)» y «Último estribillo» son indicaciones, no letra.
  const cue = /^\s*(?:\([^()]*\)|\[[^[\]]*\]|\S+(?:\s+\S+){0,2})\s*$/u.test(result);
  if (!cue) return result;
  result = result.replace(/(?<!\p{L})(pr[eé] ?-? ?)?(?:estribillo|refr[aã]o)(?!\p{L})/giu, (_, pre) => pre ? 'Pre-Coro' : 'Coro');
  // «Ponte» también es una palabra de la letra, como en «Ponte de pie». Dentro de una indicación solo cambia entre corchetes.
  return result.replace(/\[[^[\]]*\]/gu, (label) => label.replace(/(?<!\p{L})ponte(?!\p{L})/giu, 'Puente'));
}

// Separador de un popurrí. Los dos puntos son opcionales: «[Canción 1]: Título», «[Canción 1:] Título» o «[Canción 1] Título».
function readMedleyHeading(line) {
  const match = medleyHeading.exec(line);
  if (!match) return null;
  const [, number, innerColon, colon, title] = match;
  // Sin dos puntos, «[Canción 1] G D Em» sigue siendo una fila de acordes con su etiqueta.
  return innerColon || colon || !isChordRow(title) ? { number, title } : null;
}

// Notas de una fila de acordes. Un arreglo vacío indica que la línea es letra o un título.
function alignedRow(printed, repairOcr = false) {
  const line = openNoteBrackets(printed);
  const notes = readProgression(line, repairOcr);
  if (notes.length) return notes;
  const short = freeLabel.exec(line)?.[0];
  const label = short ?? describedLabel.exec(line)?.[0];
  if (!label) return [];
  // Sin una etiqueta conocida hacen falta más acordes, escritos en cifrado, para no confundir una letra.
  const found = readProgression(line, repairOcr, label.length);
  const minimum = short?.includes(':') || instrumentLabel.test(label) ? 2 : 3;
  return found.length >= minimum && found.every(({ start }) => /[A-G]/u.test(line[start])) ? found : [];
}

// Lee los acordes que siguen a una repetición o etiqueta. Basta una palabra que no sea acorde para descartar la fila.
function readProgression(line, repairOcr, labelLength = 0) {
  const repeatLength = repeatPrefix.exec(line)?.[0].length ?? 0;
  const progression = line.slice(repeatLength);
  const bracketed = /^\s*\[([^[\]]*\p{L}[^[\]]*)\]\s*:?\s*/u.exec(progression);
  // Una etiqueta entre corchetes puede preceder a los acordes, pero [Am] es un acorde.
  const prefix = bracketed && !isChord(normalizeNoteNotation(bracketed[1].trim()))
    ? bracketed[0]
    : (namedPrefix.exec(progression) ?? parenthesizedPrefix.exec(progression))?.[0] ?? '';
  const offset = labelLength || repeatLength + prefix.length;
  const notes = [];
  const words = [];
  // Los separadores se ocultan solo para reconocer los acordes. Las posiciones y el texto no cambian.
  // Los puntos marcan duración y pueden unir dos acordes, como en «F....F/E» y «Dm.E». «N.C.» conserva los suyos.
  const named = trailingLabel.exec(line.slice(offset));
  const cue = trailingCue.exec(line.slice(offset)) ?? wordCue(line.slice(offset)) ?? named;
  const tokens = line.slice(offset, cue ? offset + cue.index : undefined)
    .replace(/\/+(?:[xX\u00d7]\d+|\d+[xX\u00d7])(?=\s|[),.;:]|$)|-{2,}|-+(?=[A-G\s]|$)|(?<!\([0-9+#b,/-]*)-+(?=\))|[\u2013\u2014]|\.{2,}|\u2026|(?<!\S)\d+ +[xX\u00d7](?=\s*$)|(?<!N)\.(?=\p{L})/gu,
      (separator) => ' '.repeat(separator.length))
    .matchAll(tensions);
  for (const token of tokens) {
    if (/^(?:[x×]\d+|\d+[x×]|[|/:%.,;()]+|-|\[\?\])$/iu.test(token[0])) continue;
    const notation = token[0];
    // La puntuación sigue en la fila impresa, pero no forma parte del acorde.
    const bare = notation === 'N.C.' ? notation : notation.replace(/[.,;:]+$/u, '');
    let chord = normalizeNoteNotation(bare);
    if (repairOcr && !isChord(chord)) {
      // El OCR de Windows puede confundir una barra con I o | y un sostenido con *.
      chord = chord.replace(/^([A-G][#b]?(?:m|maj7|m7|7)?)[I|/]([A-G])([#*])$/u, '$1/$2#');
    }
    if (!isChord(chord)) return [];
    notes.push({ start: offset + token.index, length: bare.length, chord });
    const previous = words.at(-1);
    const between = previous && line.slice(offset + previous.start + previous.bare.length, offset + token.index);
    words.push({ start: token.index, bare, dotted: /^[.\u2026]+$/u.test(between ?? '') });
  }
  // «A última vez» puede ser letra. Dos acordes o más confirman la progresión.
  if (cue && notes.length < 2) return [];
  // «A mi solo» es letra. Con el nombre al final, los acordes deben estar en cifrado.
  if (cue && cue === named && words.some(({ bare }) => !/^[A-G]/u.test(bare))) return [];
  // Una etiqueta como «Intro:» confirma que lo que sigue es una progresión.
  return offset === 0 && isSungSyllables(words) ? [] : notes;
}

function normalizeAlignedLine(line, repairOcr = false) {
  const notes = alignedRow(line, repairOcr);
  if (!notes.length) {
    return line.replace(/\[([^[\]]+)\]/gu, (marker, value) => {
      const chord = normalizeNoteNotation(value.trim());
      return isChord(chord) ? `[${chord}]` : marker;
    });
  }
  let result = '';
  let offset = 0;
  for (const { start, length, chord } of notes) {
    result += line.slice(offset, start) + chord.padEnd(length);
    offset = start + length;
  }
  return (result + line.slice(offset)).trimEnd();
}

function alignedLines(source) {
  return source.slice(alignedHeader.length).split(/\r?\n/u).map(expandTabs);
}

// Columna donde empieza la segunda mitad de una hoja a dos columnas, o null si hay una sola.
function columnBoundary(lines) {
  // Una separación repetida sugiere una segunda columna solo si parte renglones completos.
  const candidates = new Map();
  for (const line of lines) {
    const possible = new Set();
    for (const gap of line.matchAll(/ {7,}(?=\S)/gu)) {
      const start = gap.index + gap[0].length;
      if (gap.index === 0) continue;
      // El OCR puede desplazar cada renglón unos espacios a izquierda o derecha.
      for (let boundary = start; boundary >= Math.max(24, start - 3); boundary--) possible.add(boundary);
    }
    for (const boundary of possible) candidates.set(boundary, (candidates.get(boundary) ?? 0) + 1);
  }

  const isText = (value) => /\p{L}{2} +\p{L}{2}/u.test(value) && !alignedRow(value).length;
  const isBoundary = (boundary) => {
    let pairedText = 0;
    for (const line of lines) {
      const left = line.slice(0, boundary);
      const right = line.slice(boundary);
      if (!left.trim() || !right.trim()) continue;
      if (!left.endsWith('   ')) return false;
      if (isText(left) && isText(right)) pairedText++;
    }
    return pairedText >= 2;
  };
  for (const [boundary, count] of [...candidates].sort((a, b) => b[1] - a[1])) {
    if (count < 4) break;
    if (isBoundary(boundary)) return boundary;
  }
  return null;
}

// Devuelve una lista de filas por cada línea original para que las dos columnas sigan emparejadas.
function repairTrailingChords(lines) {
  // Repara una separación anómala entre una letra y un acorde que pertenece a la línea siguiente.
  const rows = lines.map((line) => [line]);
  const isLyric = (line) => /^\s*\p{L}/u.test(line) && /\p{L}{2} +\p{L}{2}/u.test(line) && !alignedRow(line).length;
  for (let index = 1; index < lines.length - 1; index++) {
    const previous = alignedRow(lines[index - 1]);
    if (!previous.length) continue;
    const misplaced = /^(.+?\S) {12,}(\S+)\s*$/u.exec(lines[index]);
    if (!misplaced || !isLyric(misplaced[1]) || alignedRow(misplaced[2]).length !== 1) continue;

    const next = lines[index + 1].trim() ? index + 1 : index + 2;
    if (next >= lines.length || !isLyric(lines[next])) continue;
    const chord = ' '.repeat(previous[0].start) + misplaced[2];
    rows[index] = [misplaced[1]];
    if (next === index + 1) rows[next].unshift(chord);
    else rows[index + 1] = [chord];
  }
  return rows;
}

function prepareAlignedColumns(lines) {
  // Cada encabezado del popurrí inicia una sección vertical a todo lo ancho.
  const boundary = lines.some((line) => readMedleyHeading(line)) ? null : columnBoundary(lines);
  if (boundary === null) return { boundary, left: repairTrailingChords(lines) };
  return {
    boundary,
    left: repairTrailingChords(lines.map((line) => line.slice(0, boundary).trimEnd())),
    right: repairTrailingChords(lines.map((line) => line.slice(boundary))),
  };
}

// Une las filas de ambas columnas. Alinea por abajo las líneas que se dividieron.
function pairColumns(left, right, merge) {
  return left.flatMap((first, row) => {
    const second = right[row];
    const count = Math.max(first.length, second.length);
    return Array.from({ length: count }, (_, index) =>
      merge(first[first.length - count + index], second[second.length - count + index]));
  });
}

// Pasa los acordes importados a cifrado sin mover sus columnas.
export function normalizeImportedRows(lines, repairOcr) {
  const { boundary, left, right } = prepareAlignedColumns(lines);
  if (boundary === null) return left.flat().map((line) => normalizeAlignedLine(line, repairOcr));
  return pairColumns(left, right, (first, second) => {
    const leftLine = normalizeAlignedLine(first ?? '', repairOcr);
    const rightLine = normalizeAlignedLine(second ?? '', repairOcr);
    return rightLine ? leftLine.padEnd(boundary) + rightLine : leftLine;
  });
}

// Quita la sangría muy amplia de un bloque, que en el teléfono dejaría la letra fuera de la pantalla.
function removeWideMargins(lines) {
  const result = [...lines];
  for (let start = 0; start < lines.length;) {
    let end = start;
    let margin = Infinity;
    let nonempty = 0;
    while (end < lines.length) {
      const line = lines[end];
      if (line.trim()) {
        const indent = line.length - line.trimStart().length;
        if (indent < 24) break;
        margin = Math.min(margin, indent);
        nonempty++;
      }
      end++;
    }
    if (nonempty >= 2) {
      for (let index = start; index < end; index++) result[index] = lines[index].slice(margin);
    }
    start = Math.max(start + 1, end);
  }
  return result;
}

// Convierte cada línea en texto, notas y, si corresponde, título de sección o canción de un popurrí.
function parseAlignedRows(lines) {
  // Un acorde entre corchetes se proyecta en una fila separada, encima de la letra.
  const rows = [];
  for (const line of lines) {
    const medley = readMedleyHeading(line);
    if (medley) {
      const { number, title } = medley;
      rows.push({ text: title, notes: [], heading: true, songPart: { number, title } });
      continue;
    }
    const heading = bracedSection.exec(line);
    if (heading) {
      rows.push({ text: heading[1].trim(), notes: [], heading: true });
      continue;
    }
    const markers = Array.from(line.matchAll(/\[([^[\]]+)\]/gu));
    const notes = [];
    let text = '';
    let offset = 0;
    for (const marker of markers) {
      const chord = normalizeNoteNotation(marker[1].trim());
      if (!isChord(chord)) continue;
      text += line.slice(offset, marker.index);
      notes.push({ start: text.length, length: 0, chord, original: marker[1].trim() });
      offset = marker.index + marker[0].length;
    }
    if (notes.length) {
      rows.push({ text: '', notes }, { text: text + line.slice(offset), notes: [] });
      continue;
    }
    rows.push({ text: line, notes: alignedRow(line), heading: sectionName.test(line) });
  }
  return rows;
}

export function parseAlignedChart(source) {
  const { left, right } = prepareAlignedColumns(alignedLines(source));
  return [...parseAlignedRows(left.flat()), ...parseAlignedRows(right?.flat() ?? [])];
}

// Vuelve a buscar acordes en el texto del editor y unifica los nombres de sección. Si hay acordes, usa el formato de columnas.
export function rescanSongSource(source, { preserveInline = false } = {}) {
  const aligned = source.startsWith(alignedHeader);
  const lines = (aligned ? source.slice(alignedHeader.length) : source).split(/\r\n?|\n/u)
    .map((line) => normalizeSectionLabels(expandTabs(line)));
  const plain = () => source.split(/(\r\n?|\n)/u).map(normalizeSectionLabels).join('');
  if (preserveInline) {
    // Las filas añadidas activan el formato de columnas. Los acordes entre corchetes se conservan.
    return aligned || lines.some((line) => alignedRow(line).length) ? alignedHeader + lines.join('\n') : plain();
  }
  let hasChords = false;
  const rescanned = lines.flatMap((line) => {
    const [chordRow, lyricRow] = parseAlignedRows([line]);
    hasChords ||= chordRow.notes.length > 0;
    if (!lyricRow?.text.trim()) return [line];

    // Conserva los anclajes de corchetes. Si no hay espacio entre acordes, los deja en línea.
    let chordLine = '';
    for (const { start, chord } of chordRow.notes) {
      if (chordLine && start <= chordLine.length) return [line];
      chordLine = chordLine.padEnd(start) + chord;
    }
    return [chordLine, lyricRow.text];
  });
  return aligned || hasChords ? alignedHeader + rescanned.join('\n') : plain();
}

// La línea solo contiene acordes, sin etiquetas ni separadores.
function isPlainChordLine(text, notes) {
  if (!notes.length || notes.some(({ length }) => !length)) return false;
  let rest = text;
  for (const { start, length } of [...notes].reverse()) rest = rest.slice(0, start) + rest.slice(start + length);
  return !rest.trim();
}

export function isChordRow(line) {
  return alignedRow(line).length > 0;
}

// Filas de acordes que se pueden mover a mano en el editor, con la línea de letra que les corresponde.
export function editableChordRows(source) {
  if (!source.startsWith(alignedHeader)) return [];
  const lines = source.slice(alignedHeader.length).split(/\r?\n/u);
  return lines.flatMap((line, index) => {
    const notes = alignedRow(line);
    if (!isPlainChordLine(line, notes) || line.includes('\t')) return [];
    let lyricIndex = index + 1;
    while (lyricIndex < lines.length && !lines[lyricIndex].trim()) lyricIndex++;
    const lyric = lines[lyricIndex];
    if (!lyric || lyric.includes('\t') || !/\p{L}/u.test(lyric) ||
        readMedleyHeading(lyric) || bracedSection.test(lyric) || sectionName.test(lyric) || alignedRow(lyric).length) return [];
    return [{ index, lyricIndex, notes }];
  });
}

// Usa la misma escala horizontal para letra y acordes de toda la imagen.
export function imageColumnText(rows) {
  if (!Array.isArray(rows)) return '';
  const valid = (word) => typeof word.text === 'string' && word.text.length > 0 &&
    Number.isFinite(word.x) && Number.isFinite(word.width) && word.width > 0;
  const words = rows.flatMap((row) => (row.words ?? []).filter(valid));
  if (!words.length) return rows.map((row) => row.text ?? '').join('\n');
  const long = words.filter((word) => word.text.length >= 4);
  const widths = (long.length ? long : words).map((word) => word.width / word.text.length).sort((a, b) => a - b);
  const initial = Math.max(1, widths[Math.floor(widths.length / 2)]);
  // Los rectángulos OCR excluyen parte del espacio lateral de las letras.
  // Las distancias entre comienzos de palabras permiten estimar mejor la columna.
  const steps = [];
  for (const row of rows) {
    const ordered = [...(row.words ?? [])].filter(valid).sort((a, b) => a.x - b.x);
    for (let i = 1; i < ordered.length; i++) {
      const previous = ordered[i - 1];
      if (previous.text.length < 3 || ordered[i].text.length < 3) continue;
      const distance = ordered[i].x - previous.x;
      const count = Math.round(distance / initial);
      const gap = count - previous.text.length;
      const step = distance / count;
      if (gap >= 1 && gap <= 4 && step >= initial * 0.85 && step <= initial * 1.2) steps.push(step);
    }
  }
  steps.sort((a, b) => a - b);
  const middle = Math.floor(steps.length / 2);
  const advance = steps.length < 2 ? initial : steps.length % 2
    ? steps[middle] : (steps[middle - 1] + steps[middle]) / 2;
  const origin = words.reduce((minimum, word) => Math.min(minimum, word.x), Infinity);
  return rows.map((row) => {
    let line = '';
    for (const word of [...(row.words ?? [])].filter(valid).sort((a, b) => a.x - b.x)) {
      const column = Math.min(500, Math.round((word.x - origin) / advance));
      line = line.padEnd(Math.max(column, line.length + Number(Boolean(line)))) + word.text;
    }
    return line || row.text || '';
  }).join('\n');
}

// Mueve los acordes de source a las posiciones medidas en reference, que es otra lectura de la misma imagen.
// Empareja las filas por su letra: primero idéntica y después parecida. Las dudosas no se tocan.
// preserveImageColumns recupera también los espacios de la letra cuando las palabras coinciden una a una.
export function alignImportedChords(source, reference, { preserveImageColumns = false } = {}) {
  const lyricGlyphs = (text) => Array.from(text.matchAll(/[\p{L}\p{N}]/gu), (match) => ({
    column: match.index,
    key: match[0].toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace('1', 'l'),
  }));
  // Reúne cada fila de acordes con la letra que tiene debajo.
  const findPairs = (rows) => {
    const pairs = new Map();
    const all = [];
    rows.forEach(({ text, notes }, index) => {
      // Solo se desplazan filas de acordes sueltos. Se conservan las etiquetas y separadores musicales.
      if (!isPlainChordLine(text, notes)) return;
      let lyricIndex = index + 1;
      while (rows[lyricIndex] && !rows[lyricIndex].text.trim() && !rows[lyricIndex].notes.length) lyricIndex++;
      const lyric = rows[lyricIndex];
      if (!lyric || lyric.heading || lyric.notes.length || !/\p{L}{3}/u.test(lyric.text)) return;
      // Un espacio espurio dentro de una palabra no cambia qué letra sirve de referencia.
      const glyphs = lyricGlyphs(lyric.text);
      const key = glyphs.map((glyph) => glyph.key).join('');
      const matches = pairs.get(key) ?? [];
      const pair = { index, notes, glyphs, key, lyricIndex, lyricText: lyric.text,
        sequence: notes.map(({ chord }) => chord).join(' ') };
      matches.push(pair);
      pairs.set(key, matches);
      all.push(pair);
    });
    return { pairs, all };
  };

  const lines = alignedLines(source);
  const wanted = findPairs(lines.map((text) => ({ text, notes: alignedRow(text), heading: sectionName.test(text) })));
  const measured = findPairs(parseAlignedChart(reference));
  const paired = new Map();
  const used = new Set();
  for (const [key, targets] of wanted.pairs) {
    const matches = measured.pairs.get(key);
    if (!matches) continue;
    for (const target of targets) {
      const identical = matches.filter(({ sequence }) => sequence === target.sequence);
      const repeated = targets.filter(({ sequence }) => sequence === target.sequence);
      // Las repeticiones se cotejan en orden. La coincidencia parcial exige una letra única.
      const match = identical.length === repeated.length ? identical[repeated.indexOf(target)]
        : targets.length === 1 && matches.length === 1 ? matches[0] : undefined;
      if (!match || used.has(match) || target.glyphs.length !== match.glyphs.length) continue;
      paired.set(target, { match, referenceToTarget: match.glyphs.map((_, index) => index) });
      used.add(match);
    }
  }

  // Si OCR y Gemini discrepan en alguna letra, empareja solo líneas claramente similares y sin ambigüedad.
  const fuzzyCandidates = [];
  // Distancia de edición entre dos letras. También relaciona cada carácter de la referencia con el del destino.
  const compareGlyphs = (target, match) => {
    const left = target.key;
    const right = match.key;
    if (Math.min(left.length, right.length) < 8 || Math.max(left.length, right.length) > 500) return null;
    const rows = Array.from({ length: left.length + 1 }, () => new Uint16Array(right.length + 1));
    for (let i = 0; i <= left.length; i++) rows[i][0] = i;
    for (let j = 0; j <= right.length; j++) rows[0][j] = j;
    for (let i = 1; i <= left.length; i++) {
      for (let j = 1; j <= right.length; j++) {
        rows[i][j] = Math.min(rows[i - 1][j] + 1, rows[i][j - 1] + 1,
          rows[i - 1][j - 1] + Number(left[i - 1] !== right[j - 1]));
      }
    }
    const distance = rows[left.length][right.length];
    const similarity = 1 - distance / Math.max(left.length, right.length);
    if (similarity < 0.78) return null;

    const referenceToTarget = Array(right.length);
    let i = left.length;
    let j = right.length;
    while (i && j) {
      const diagonal = rows[i - 1][j - 1] + Number(left[i - 1] !== right[j - 1]);
      if (rows[i][j] === diagonal) {
        referenceToTarget[j - 1] = i - 1;
        i--;
        j--;
      } else if (rows[i][j] === rows[i][j - 1] + 1) {
        j--;
      } else {
        i--;
      }
    }
    for (let index = 0; index < referenceToTarget.length; index++) {
      if (referenceToTarget[index] !== undefined) continue;
      const before = referenceToTarget.findLastIndex((value) => value !== undefined && value < index);
      const after = referenceToTarget.findIndex((value, candidate) => candidate > index && value !== undefined);
      referenceToTarget[index] = before < 0 ? referenceToTarget[after] ?? 0
        : after < 0 ? referenceToTarget[before]
          : referenceToTarget[before] + Math.round((referenceToTarget[after] - referenceToTarget[before]) *
            (index - before) / (after - before));
    }
    return { similarity, referenceToTarget };
  };
  const sharesUniqueChord = (target, match) => target.notes.some(({ chord }) =>
    target.notes.filter((note) => note.chord === chord).length === 1 &&
    match.notes.filter((note) => note.chord === chord).length === 1);
  for (const target of wanted.all) {
    if (paired.has(target)) continue;
    const nearby = measured.all.filter((match) => !used.has(match) && Math.abs(target.index - match.index) <= 30 &&
      (target.sequence === match.sequence || sharesUniqueChord(target, match)))
      .sort((a, b) => Math.abs(target.index - a.index) - Math.abs(target.index - b.index) ||
        Math.abs(target.key.length - a.key.length) - Math.abs(target.key.length - b.key.length))
      .slice(0, 8);
    for (const match of nearby) {
      const comparison = compareGlyphs(target, match);
      if (comparison) fuzzyCandidates.push({ target, match, ...comparison });
    }
  }
  // Conserva la mejor pareja solo si supera con claridad a la segunda.
  const uniqueBest = (edges, key) => {
    const grouped = new Map();
    for (const edge of edges) {
      const group = grouped.get(edge[key]) ?? [];
      group.push(edge);
      grouped.set(edge[key], group);
    }
    const best = new Map();
    for (const [item, group] of grouped) {
      group.sort((a, b) => b.similarity - a.similarity);
      if (group.length === 1 || group[0].similarity - group[1].similarity > 0.02) best.set(item, group[0]);
    }
    return best;
  };
  const bestTarget = uniqueBest(fuzzyCandidates, 'target');
  const bestMatch = uniqueBest(fuzzyCandidates, 'match');
  for (const [target, edge] of bestTarget) {
    if (bestMatch.get(edge.match) === edge) {
      paired.set(target, edge);
      used.add(edge.match);
    }
  }

  for (const [target, { match, referenceToTarget }] of paired) {
      if (preserveImageColumns) {
        // La lectura textual puede perder la sangría. Recupera los espacios de la imagen
        // junto con las posiciones de acordes cuando las palabras corresponden una a una.
        const targetWords = [...target.lyricText.matchAll(/\S+/gu)];
        const imageWords = [...match.lyricText.matchAll(/\S+/gu)];
        const comparable = (word) => word.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
        const sameWord = (targetWord, imageWord) => comparable(targetWord) === comparable(imageWord) ||
          comparable(targetWord) === comparable(imageWord.replace(/[I1]/gu, 'l'));
        if (target.sequence !== match.sequence || targetWords.length !== imageWords.length ||
          targetWords.some((word, index) => word[0].length !== imageWords[index][0].length ||
            !sameWord(word[0], imageWords[index][0])) ||
          match.notes.some((note, index) => index > 0 &&
            match.notes[index - 1].start + target.notes[index - 1].length >= note.start)) continue;
        let lyric = '';
        let end = 0;
        imageWords.forEach((word, index) => {
          lyric += match.lyricText.slice(end, word.index) + targetWords[index][0];
          end = word.index + word[0].length;
        });
        lyric += match.lyricText.slice(end);
        let chordRow = '';
        target.notes.forEach(({ start, length }, index) => {
          chordRow = chordRow.padEnd(match.notes[index].start) + lines[target.index].slice(start, start + length);
        });
        lines[target.index] = chordRow;
        lines[target.lyricIndex] = lyric;
        continue;
      }
      const { notes, glyphs: anchors } = match;
      const projected = target.notes.map((note, index) => {
        let reference = notes[index];
        if (match.sequence !== target.sequence) {
          const sameChord = notes.filter(({ chord }) => chord === note.chord);
          if (sameChord.length !== 1 || target.notes.filter(({ chord }) => chord === note.chord).length !== 1) return note.start;
          reference = sameChord[0];
        }
        const referenceAnchor = Math.max(0, anchors.findLastIndex(({ column }) => column <= reference.start));
        const anchor = target.glyphs[referenceToTarget[referenceAnchor]];
        return Math.max(0, anchor.column + reference.start - anchors[referenceAnchor].column);
      });
      const separates = (start, length, nextStart) => start + length < nextStart;
      const fits = projected.every((start, index) => index === 0 ||
        separates(projected[index - 1], target.notes[index - 1].length, start));
      const starts = fits ? projected : target.notes.map(({ start }) => start);
      if (!fits) {
        // Se aplica un movimiento aislado solo si deja intacto el espacio de los acordes vecinos.
        target.notes.forEach(({ length }, index) => {
          const start = projected[index];
          if (index > 0 && !separates(starts[index - 1], target.notes[index - 1].length, start)) return;
          if (index + 1 < starts.length && !separates(start, length, starts[index + 1])) return;
          starts[index] = start;
        });
      }
      let row = '';
      target.notes.forEach(({ start, length }, index) => {
        row = row.padEnd(starts[index]) + lines[target.index].slice(start, start + length);
      });
      lines[target.index] = row;
  }
  return alignedHeader + lines.join('\n');
}

// Lee el formato con corchetes por secciones. Lanza un error con el número de línea si un corchete está mal.
export function parseChart(source) {
  const result = [];
  let section;
  for (const [index, rawLine] of source.split(/\r?\n/).entries()) {
    const line = rawLine.replace(/\s+$/u, '');
    if (!line.trim()) continue;
    const medley = readMedleyHeading(line);
    if (medley) {
      const { number, title } = medley;
      section = { name: title, lines: [], songPart: { number, title } };
      result.push(section);
      continue;
    }
    const heading = bracedSection.exec(line);
    if (heading) {
      section = { name: heading[1].trim(), lines: [] };
      result.push(section);
      continue;
    }
    if (!section) {
      section = { name: '', lines: [] };
      result.push(section);
    }
    // Cada marcador queda unido al fragmento siguiente para mantener su posición al transponer.
    const segments = [];
    let offset = 0;
    let currentChord = '';
    for (const marker of line.matchAll(/\[([^[\]]*)\]/gu)) {
      const lyric = line.slice(offset, marker.index);
      const chord = marker[1].trim();
      if (/[[\]]/u.test(lyric) || !isChord(chord)) {
        throw new Error(`Revisa el acorde entre corchetes en la línea ${index + 1}.`);
      }
      if (lyric || currentChord) segments.push({ lyric, chord: currentChord });
      currentChord = chord;
      offset = marker.index + marker[0].length;
    }
    const lyric = line.slice(offset);
    if (/[[\]]/u.test(lyric)) throw new Error(`Cierra los corchetes en la línea ${index + 1}.`);
    if (lyric || currentChord) segments.push({ lyric, chord: currentChord });
    section.lines.push(segments);
  }
  return result.filter(({ lines, songPart }) => lines.length || songPart);
}

// Tono que resulta de subir o bajar los semitonos indicados.
export function transposeTone(tone, steps, mode) {
  // El módulo mantiene los desplazamientos hacia arriba y hacia abajo dentro de una octava.
  const distance = (steps % 12 + 12) % 12;
  if (distance === 0) return tone;
  const keys = mode === 'minor' ? minorKeys : majorKeys;
  return keys[(semitone(tone) + distance) % 12];
}

// Prepara la canción para la pantalla. targetTone es el tono que suena y shapeTone, el que se toca con el capo.
// Devuelve layout y, si hace falta, mobileLayout con una sola columna; o sections en el formato con corchetes.
export function arrangeSong(song, targetTone = song.tone, capo = song.capo ?? 0, shapeTone = transposeTone(targetTone, -capo, song.mode)) {
  // La partitura se transpone a la forma que se toca.
  const difference = (semitone(shapeTone) - semitone(song.tone) + 12) % 12;
  const suffix = song.mode === 'minor' ? 'm' : '';
  // El pad acompaña al tono que suena, no a la forma que se toca con el capo.
  const pad = sharps[(semitone(songPad(song)) + semitone(targetTone) - semitone(song.tone) + 12) % 12];
  const written = writtenPad(song.source);
  // Un renglón como «PAD en Ab» queda como se escribió mientras indique la nota que suena.
  const showPad = (text) => written && semitone(written) !== semitone(pad) ? replaceWrittenPad(text, pad) : text;

  function transpose(note) {
    // Presenta los bemoles como sostenidos aunque el tono y el capo no desplacen la canción.
    if (difference === 0 && !note.endsWith('b')) return note;
    return sharps[(semitone(note) + difference) % 12];
  }

  function transposeChord(chord, original = chord) {
    const parsed = parseChord(chord);
    if (!parsed) return original;
    const [, root, quality, bass] = parsed;
    return transpose(root) + quality + (bass ? '/' + transpose(bass) : '');
  }

  const details = {
    id: song.id,
    title: song.title,
    artist: song.artist ?? '',
    externalUrl: song.externalUrl ?? '',
    originalTone: song.tone,
    originalCapo: song.capo ?? 0,
    capo,
    tone: targetTone,
    shapeTone,
    mode: song.mode,
    // Las etiquetas visibles usan sostenidos junto con el sufijo de modo.
    toneLabel: sharps[semitone(targetTone)] + suffix,
    shapeToneLabel: sharps[semitone(shapeTone)] + suffix,
    padLabel: pad,
  };
  if (song.source.startsWith(alignedHeader)) {
    // Un acorde transpuesto puede cambiar de largo. Los espacios se ajustan para que los siguientes no se muevan.
    const arrangeRow = ({ text: line, notes, heading, songPart }) => {
      const text = notes.length ? line : showPad(line);
      const parts = [];
      let offset = 0;
      let columns = 0;
      for (const { start, length, chord, original } of notes) {
        const gap = text.slice(offset, start);
        const separator = gap.trimEnd();
        if (separator) {
          parts.push({ text: separator });
          columns += separator.length;
        }
        const padding = Math.max(gap.length > separator.length ? 1 : 0, start - columns);
        if (padding) parts.push({ text: ' '.repeat(padding) });
        columns += padding;
        const value = transposeChord(chord, normalizeNoteNotation(original ?? text.slice(start, start + length)));
        parts.push({ text: value, chord: true });
        columns += value.length;
        offset = start + length;
      }
      const tail = text.slice(offset);
      const tailPadding = tail ? Math.max(0, offset - columns) : 0;
      if (tailPadding) parts.push({ text: ' '.repeat(tailPadding) });
      if (tail) parts.push({ text: tail });
      return { parts, columns: columns + tailPadding + tail.length, heading, ...(songPart && { songPart }) };
    };

    const { boundary, left, right } = prepareAlignedColumns(alignedLines(song.source));
    if (boundary === null) {
      const lines = left.flat();
      const layout = parseAlignedRows(lines).map(arrangeRow);
      const mobileLines = removeWideMargins(lines);
      const mobileLayout = mobileLines.some((line, index) => line !== lines[index])
        ? parseAlignedRows(mobileLines).map(arrangeRow) : undefined;
      return { ...details, layout, mobileLayout };
    }

    // Mantiene alineadas las dos columnas aunque un acorde transpuesto ocupe más.
    const arrangedLeft = left.map((lines) => parseAlignedRows(lines).map(arrangeRow));
    const arrangedRight = right.map((lines) => parseAlignedRows(lines).map(arrangeRow));
    const layout = pairColumns(arrangedLeft, arrangedRight, (first, second) => {
      if (!second?.columns) return first ?? second;
      const leftWidth = Math.max(boundary, (first?.columns ?? 0) + 1);
      const padding = { text: ' '.repeat(leftWidth - (first?.columns ?? 0)) };
      return { parts: [...(first?.parts ?? []), padding, ...second.parts], columns: leftWidth + second.columns };
    });
    const compact = (column) => {
      const rows = column.flat();
      const start = rows.findIndex((row) => row.columns > 0);
      return start < 0 ? [] : rows.slice(start, rows.findLastIndex((row) => row.columns > 0) + 1);
    };
    const mobileLayout = [...compact(arrangedLeft), { parts: [], columns: 0 }, ...compact(arrangedRight)];
    return { ...details, layout, mobileLayout };
  }

  return {
    ...details,
    sections: parseChart(song.source).map(({ name, lines, songPart }) => ({
      name,
      ...(songPart && { songPart }),
      lines: lines.map((line) => line.map(({ lyric, chord }) => ({ lyric: line.length > 1 || chord ? lyric : showPad(lyric), chord: transposeChord(chord) }))),
    })),
  };
}
