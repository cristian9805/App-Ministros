// La IA lee bien las palabras, pero calcula los espacios a ojo. Este módulo mide en los píxeles
// dónde empieza cada palabra y cada acorde, y reconstruye los renglones con esas columnas.

// El tono se guarda aparte y suele estar impreso con otra letra, así que no sirve para medir.
const keyLine = /^\s*(?:tono|tonalidad|key)\s*[:=]/iu;
const countGlyphs = (text) => Array.from(text.normalize('NFC')).length;

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)] ?? 0;
}

// Marca como tinta todo lo que contrasta con el fondo, sea claro u oscuro y de cualquier color.
function readInk({ pixels, width, height }) {
  const total = width * height;
  const background = [0, 1, 2].map((channel) => {
    const histogram = new Uint32Array(256);
    for (let index = channel; index < total * 4; index += 4) histogram[pixels[index]]++;
    return histogram.indexOf(Math.max(...histogram));
  });
  const contrast = new Uint8Array(total);
  const histogram = new Uint32Array(256);
  let marked = 0;
  for (let index = 0; index < total; index++) {
    const offset = index * 4;
    const difference = Math.max(Math.abs(pixels[offset] - background[0]),
      Math.abs(pixels[offset + 1] - background[1]), Math.abs(pixels[offset + 2] - background[2]));
    contrast[index] = difference;
    if (difference > 24) {
      histogram[difference]++;
      marked++;
    }
  }
  let strong = 255;
  for (let above = histogram[255]; strong > 24 && above < marked * 0.1;) above += histogram[--strong];
  const threshold = Math.max(24, strong * 0.35);
  const ink = contrast.map((value) => Number(value > threshold));

  // Los bordes y las líneas divisorias no son texto y unirían renglones o palabras.
  const clearLongRuns = (length, step, lines, lineStep, limit) => {
    for (let line = 0; line < lines; line++) {
      let run = 0;
      for (let position = 0; position <= length; position++) {
        const index = line * lineStep + position * step;
        if (position < length && ink[index]) {
          run++;
          continue;
        }
        if (run > limit) for (let back = 1; back <= run; back++) ink[index - back * step] = 0;
        run = 0;
      }
    }
  };
  clearLongRuns(height, width, width, 1, Math.max(80, height * 0.15));
  clearLongRuns(width, 1, height, width, Math.max(80, width * 0.15));
  return ink;
}

function findBands(ink, width, height, left, right) {
  const counts = new Uint32Array(height);
  for (let y = 0; y < height; y++) for (let x = left; x < right; x++) counts[y] += ink[y * width + x];
  const bands = [];
  for (let y = 0, top = -1; y <= height; y++) {
    if (y < height && counts[y]) {
      if (top < 0) top = y;
    } else if (top >= 0) {
      bands.push({ top, bottom: y });
      top = -1;
    }
  }
  return { counts, bands, typical: median(bands.map(({ top, bottom }) => bottom - top).filter((size) => size >= 6)) };
}

// El corrector de Word y los enlaces subrayan varias palabras y las unen. Ninguna letra tiene un trazo tan largo.
function clearUnderlines(ink, width, height, left, right) {
  const { typical } = findBands(ink, width, height, left, right);
  if (!typical) return;
  for (let y = 0; y < height; y++) {
    let run = 0;
    for (let x = left; x <= right; x++) {
      if (x < right && ink[y * width + x]) {
        run++;
        continue;
      }
      if (run > typical * 2.2) ink.fill(0, y * width + x - run, y * width + x);
      run = 0;
    }
  }
}

// Separa la tinta en renglones y guarda los tramos horizontales de cada uno.
function findRows(ink, width, height, left, right) {
  clearUnderlines(ink, width, height, left, right);
  const found = findBands(ink, width, height, left, right);
  const { counts, typical } = found;
  let { bands } = found;
  // Las tildes pueden quedar separadas de su renglón por un píxel en blanco.
  bands = bands.reduce((merged, band) => {
    const previous = merged.at(-1);
    const small = previous && Math.min(previous.bottom - previous.top, band.bottom - band.top) < typical * 0.4;
    if (small && band.top - previous.bottom <= typical * 0.15) previous.bottom = band.bottom;
    else merged.push({ ...band });
    return merged;
  }, []);
  // Con interlineado estrecho, un acento puede tocar el renglón anterior. Corta por donde hay menos tinta.
  const split = ({ top, bottom }) => {
    if (!typical || bottom - top < typical * 1.7) return [{ top, bottom }];
    let cut = top + Math.round(typical * 0.6);
    for (let y = cut; y <= bottom - typical * 0.6; y++) if (counts[y] < counts[cut]) cut = y;
    return [...split({ top, bottom: cut }), ...split({ top: cut, bottom })];
  };
  return bands.flatMap(split).filter(({ top, bottom }) => bottom - top >= Math.max(4, typical * 0.4)).map(({ top, bottom }) => {
    const runs = [];
    for (let x = left; x < right; x++) {
      let marked = false;
      for (let y = top; y < bottom && !marked; y++) marked = Boolean(ink[y * width + x]);
      if (!marked) continue;
      if (runs.length && runs.at(-1).end === x) runs.at(-1).end++;
      else runs.push({ start: x, end: x + 1 });
    }
    return { top, bottom, runs };
  }).filter(({ runs }) => runs.length);
}

// El texto indica cuántas palabras hay. Los huecos más anchos del renglón las separan.
function splitWords(runs, count) {
  if (runs.length < count) return null;
  const gaps = runs.slice(1).map((run, index) => ({ index: index + 1, size: run.start - runs[index].end }))
    .sort((a, b) => b.size - a.size);
  const inner = gaps[count - 1]?.size ?? 0;
  if (count > 1 && gaps[count - 2].size <= inner) return null;
  const cuts = [0, ...gaps.slice(0, count - 1).map(({ index }) => index).sort((a, b) => a - b), runs.length];
  const words = cuts.slice(1).map((end, index) => ({ start: runs[cuts[index]].start, end: runs[end - 1].end }));
  return { words, inner };
}

function compareRow(tokens, row, advance) {
  const split = splitWords(row.runs, tokens.length);
  if (!split) return null;
  const { words, inner } = split;
  const letters = tokens.reduce((total, { size }) => total + size, 0);
  const scale = advance ?? words.reduce((total, { start, end }) => total + end - start, 0) / letters;
  // Un hueco del ancho de dos letras dentro de una «palabra» indica que falta texto en ese renglón.
  if (advance && inner > advance * 1.6) return null;
  const error = words.reduce((total, { start, end }, index) =>
    total + Math.abs((end - start) / scale - tokens[index].size), 0) / letters;
  const score = 1 - error * 2.5;
  return score > 0 ? { words, score, scale } : null;
}

// Empareja renglones de texto y de la imagen en orden, y permite que sobren renglones en ambos lados.
function matchRows(texts, rows, advance) {
  const best = Array.from({ length: texts.length + 1 }, () => new Float64Array(rows.length + 1));
  const pairs = texts.map(({ tokens }) => rows.map((row) => compareRow(tokens, row, advance)));
  const value = (pair, tokens) => pair.score * (1 + Math.min(tokens.length, 8) / 8);
  for (let i = texts.length - 1; i >= 0; i--) {
    for (let j = rows.length - 1; j >= 0; j--) {
      const pair = pairs[i][j];
      best[i][j] = Math.max(best[i + 1][j], best[i][j + 1],
        pair ? value(pair, texts[i].tokens) + best[i + 1][j + 1] : 0);
    }
  }
  const matches = [];
  for (let i = 0, j = 0; i < texts.length && j < rows.length;) {
    const pair = pairs[i][j];
    if (pair && best[i][j] === value(pair, texts[i].tokens) + best[i + 1][j + 1]) {
      matches.push({ text: texts[i], row: j, ...pair });
      i++;
      j++;
    } else if (best[i][j] === best[i + 1][j]) i++;
    else j++;
  }
  return matches;
}

// Distancia de cada palabra a la columna más cercana, en fracciones de columna.
function offGrid({ text, words }, { advance, phase }) {
  return text.tokens.reduce((total, { size }, index) => {
    const column = (words[index].start + words[index].end) / 2 / advance - size / 2 - phase;
    return total + Math.abs(column - Math.round(column));
  }, 0) / text.tokens.length;
}

function searchGrid(matches, initial) {
  const samples = matches.flatMap(({ text, words }) => text.tokens.map(({ size }, index) =>
    ({ center: (words[index].start + words[index].end) / 2, size })));
  let grid = { fit: 0, samples: samples.length };
  for (let advance = initial * 0.85; advance <= initial * 1.25; advance += initial * 0.0005) {
    let cosine = 0;
    let sine = 0;
    for (const { center, size } of samples) {
      const angle = 2 * Math.PI * (center / advance - size / 2);
      cosine += Math.cos(angle);
      sine += Math.sin(angle);
    }
    const fit = Math.hypot(cosine, sine) / samples.length;
    if (fit > grid.fit) grid = { fit, advance, phase: Math.atan2(sine, cosine) / (2 * Math.PI), samples: samples.length };
  }
  return grid;
}

// En letra de ancho fijo, el centro de cada palabra cae sobre la misma cuadrícula en toda la hoja.
// Un documento puede mezclar esa letra con otra en títulos o indicaciones, que se dejan fuera del cálculo.
function fitGrid(matches, initial) {
  const first = searchGrid(matches, initial);
  if (first.fit < 0.5) return null;
  const regular = matches.filter((match) => offGrid(match, first) < 0.2);
  if (regular.length < matches.length * 0.6) return null;
  const grid = searchGrid(regular, initial);
  return grid.samples >= 8 && grid.fit >= 0.85 ? grid : null;
}

function writeRow(tokens, columns) {
  let line = '';
  for (const [index, { text }] of tokens.entries()) {
    line = line.padEnd(Math.max(columns[index], line.length + Number(index > 0))) + text;
  }
  return line;
}

// Los renglones con letra de ancho fijo usan las columnas de la cuadrícula. En letra proporcional no hay
// cuadrícula y cada acorde se coloca sobre la letra que tiene debajo.
function placeRows(matches, advance, grid, isChordRow) {
  const gridColumns = ({ text, words }) => text.tokens.map(({ size }, index) =>
    Math.round((words[index].start + words[index].end) / 2 / advance - size / 2 - grid.phase));
  const regular = matches.map((match) => Boolean(grid) && offGrid(match, grid) < 0.2);
  const first = Math.min(...matches.flatMap((match, index) => regular[index] ? gridColumns(match)[0] : []));
  const origin = grid ? (first + grid.phase) * advance : Math.min(...matches.map(({ words }) => words[0].start));
  const column = (x) => Math.max(0, Math.round((x - origin) / advance));
  const placed = matches.map((match, index) => {
    if (regular[index]) return { ...match, regular: true, columns: gridColumns(match).map((value) => value - first) };
    if (isChordRow(match.text.line)) {
      // Conserva los espacios de una progresión escrita con otra letra más angosta o más ancha.
      const [{ start: left }] = match.words;
      const letters = match.text.tokens.reduce((total, { size }) => total + size, 0);
      const scale = match.words.reduce((total, { start, end }) => total + end - start, 0) / letters;
      return { ...match, columns: match.words.map(({ start }) => column(left) + Math.round((start - left) / scale)) };
    }
    let next = column(match.words[0].start);
    const columns = match.text.tokens.map(({ size }) => {
      const start = next;
      next += size + 1;
      return start;
    });
    return { ...match, columns };
  });
  return placed.map((match, index) => {
    if (match.regular || !isChordRow(match.text.line)) return match;
    const lyric = placed[index + 1];
    const above = lyric && lyric.row === match.row + 1 && lyric.text.index === match.text.index + 1;
    if (!above || isChordRow(lyric.text.line)) return match;
    const points = lyric.words.flatMap(({ start, end }, word) =>
      [[start, lyric.columns[word]], [end, lyric.columns[word] + lyric.text.tokens[word].size]]);
    const columns = match.words.map(({ start }) => {
      const next = points.findIndex(([x]) => x > start);
      if (next === 0) return Math.max(0, Math.round(points[0][1] - (points[0][0] - start) / advance));
      if (next < 0) return Math.round(points.at(-1)[1] + (start - points.at(-1)[0]) / advance);
      const [[x, from], [end, to]] = [points[next - 1], points[next]];
      const position = from + (start - x) / (end - x) * (to - from);
      // Dentro de una palabra señala la letra que empieza bajo el acorde.
      return next % 2 ? Math.min(to - 1, Math.floor(position + 0.25)) : Math.round(position);
    });
    return { ...match, columns };
  });
}

function alignColumn(lines, rows, isChordRow) {
  const texts = lines.flatMap((line, index) => {
    const tokens = Array.from(line.matchAll(/\S+/gu), ([text]) => ({ text, size: countGlyphs(text) }));
    return tokens.length && !keyLine.test(line) ? [{ index, line, tokens }] : [];
  });
  const unchanged = { lines, verified: false, aligned: 0 };
  if (!texts.length || !rows.length || texts.length * rows.length > 250_000) return unchanged;

  const similar = matchRows(texts, rows);
  const scales = similar.filter(({ text }) => text.tokens.length > 1).map(({ scale }) => scale);
  if (!scales.length) return unchanged;
  let advance = median(scales);
  let matches = matchRows(texts, rows, advance);
  if (!matches.length) return unchanged;
  let grid = fitGrid(matches, advance);
  if (grid) {
    // La medida exacta permite volver a emparejar con menos margen de error.
    advance = grid.advance;
    matches = matchRows(texts, rows, advance);
  }
  // En letra proporcional el ancho de cada palabra varía demasiado para exigir una medida común.
  if (matches.length < similar.length) matches = similar;
  grid = grid && fitGrid(matches, advance);
  // Pocas coincidencias indican una foto inclinada o un texto que no corresponde a la imagen.
  if (matches.length < Math.max(2, texts.length * 0.85)) return unchanged;

  const placed = placeRows(matches, advance, grid, isChordRow);
  const result = [...lines];
  for (const { text, columns } of placed) result[text.index] = writeRow(text.tokens, columns);
  // Si el ancho de cada palabra coincide y no sobran renglones, la lectura está completa.
  const exact = placed.every(({ text, words, regular }) => regular && text.tokens.every(({ size }, index) => {
    const measured = (words[index].end - words[index].start) / advance;
    return measured > size - 1 && measured < size + 0.4;
  }));
  const complete = matches.length === texts.length &&
    matches.every(({ row }, index) => !index || row === matches[index - 1].row + 1);
  return { lines: result, verified: exact && complete, aligned: matches.length };
}

// Busca la franja vertical en blanco que separa dos columnas de música.
function findGutter(ink, width, height) {
  let best = { size: 0 };
  let start = -1;
  const limit = Math.max(2, height * 0.02);
  for (let x = Math.floor(width * 0.2); x <= width * 0.8; x++) {
    let count = 0;
    for (let y = 0; y < height; y++) count += ink[y * width + x];
    if (count <= limit) {
      if (start < 0) start = x;
      if (x - start > best.size) best = { size: x - start, middle: Math.round((x + start) / 2) };
    } else start = -1;
  }
  return best.size >= width * 0.015 ? best.middle : null;
}

export function alignScanToImage(scan, image, isChordRow) {
  const { width, height, pixels } = image;
  const unchanged = { scan, verified: false, aligned: 0 };
  if (!(width > 0 && height > 0) || pixels.length < width * height * 4) return unchanged;
  const ink = readInk(image);
  const middle = scan.rightChart ? findGutter(ink, width, height) : width;
  if (middle === null) return unchanged;

  const read = (chart, left, right) =>
    alignColumn(chart.split('\n'), findRows(ink, width, height, left, right), isChordRow);
  const first = read(scan.chart, 0, middle);
  const second = scan.rightChart ? read(scan.rightChart, middle, width) : null;
  return {
    scan: { ...scan, chart: first.lines.join('\n'), ...(second && { rightChart: second.lines.join('\n') }) },
    verified: first.verified && (second?.verified ?? true),
    aligned: first.aligned + (second?.aligned ?? 0),
  };
}
