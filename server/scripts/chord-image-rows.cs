// Reconoce acordes impresos en color, como los de Cifra Club. Lo compila read-song-document.ps1 con Add-Type.
// Los pixeles llegan en orden azul, verde, rojo y alfa. Las posiciones se devuelven en pares de inicio y fin.

using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Imaging;
using System.IO;

public static class ChordImageRows
{
    // Dibujo de un acorde reducido a una cuadrícula de 32 × 24, con su proporción de ancho y alto.
    private sealed class Pattern
    {
        public string Label;
        public bool[] Shape;
        public double Ratio;
    }

    private static readonly Lazy<List<Pattern>> Patterns = new Lazy<List<Pattern>>(MakePatterns);

    // Rojo, naranja o azul bien definidos. Descarta el negro y el gris de la letra.
    private static bool IsColored(byte[] pixels, int offset)
    {
        int blue = pixels[offset];
        int green = pixels[offset + 1];
        int red = pixels[offset + 2];
        return red >= green + 45 && red >= blue + 35 ||
            blue >= green + 35 && blue >= red + 45;
    }

    // Franjas horizontales con color. Une las que están a tres pixeles o menos, como un sostenido y su nota.
    public static int[] Find(byte[] pixels, int width, int height)
    {
        var rows = new List<int>();
        int first = -1;
        for (int y = 0; y <= height; y++)
        {
            int count = 0;
            if (y < height)
                for (int x = 0; x < width; x++)
                    if (IsColored(pixels, (y * width + x) * 4)) count++;

            if (count >= 2)
            {
                if (first < 0) first = y;
            }
            else if (first >= 0)
            {
                if (y - first >= 5)
                {
                    if (rows.Count > 0 && first - rows[rows.Count - 1] <= 3)
                        rows[rows.Count - 1] = y;
                    else
                    {
                        rows.Add(first);
                        rows.Add(y);
                    }
                }
                first = -1;
            }
        }
        return rows.ToArray();
    }

    // Separa una franja en palabras donde hay un hueco de al menos media altura.
    public static int[] FindWords(byte[] pixels, int width, int top, int bottom)
    {
        var words = new List<int>();
        int gap = Math.Max(3, (bottom - top) / 2);
        for (int x = 0; x < width; x++)
        {
            bool ink = false;
            for (int y = top; y < bottom && !ink; y++)
                ink = IsColored(pixels, (y * width + x) * 4);
            if (!ink) continue;
            if (words.Count > 0 && x - words[words.Count - 1] <= gap)
                words[words.Count - 1] = x + 1;
            else
            {
                words.Add(x);
                words.Add(x + 1);
            }
        }
        return words.ToArray();
    }

    // Recorta el espacio vacío alrededor del dibujo y lo lleva a la cuadrícula. Null si no hay tinta.
    private static Pattern Describe(string label, int width, int height, Func<int, int, bool> ink)
    {
        int left = width, right = 0, top = height, bottom = 0;
        for (int y = 0; y < height; y++)
            for (int x = 0; x < width; x++)
                if (ink(x, y))
                {
                    left = Math.Min(left, x);
                    right = Math.Max(right, x + 1);
                    top = Math.Min(top, y);
                    bottom = Math.Max(bottom, y + 1);
                }
        if (left >= right || top >= bottom) return null;

        var shape = new bool[32 * 24];
        for (int y = 0; y < 24; y++)
            for (int x = 0; x < 32; x++)
                shape[y * 32 + x] = ink(left + (2 * x + 1) * (right - left) / 64,
                    top + (2 * y + 1) * (bottom - top) / 48);
        return new Pattern { Label = label, Shape = shape, Ratio = (double)(right - left) / (bottom - top) };
    }

    // Dibuja los acordes más comunes con varias letras y tamaños para compararlos con la imagen.
    private static List<Pattern> MakePatterns()
    {
        var result = new List<Pattern>();
        string[] notes = { "A", "Ab", "A#", "B", "Bb", "C", "C#", "D", "Db", "D#", "E", "Eb", "F", "F#", "G", "Gb", "G#" };
        string[] qualities = { "", "m", "7", "m7", "sus2", "sus4", "maj7", "add9" };
        using (var bitmap = new Bitmap(128, 40))
        using (var graphics = Graphics.FromImage(bitmap))
        {
            graphics.TextRenderingHint = System.Drawing.Text.TextRenderingHint.AntiAliasGridFit;
            foreach (string family in new[] { "Courier New", "Consolas", "Arial", "Times New Roman" })
                foreach (FontStyle style in new[] { FontStyle.Bold, FontStyle.Regular })
                    foreach (int size in new[] { 19, 23, 26 })
                    using (var font = new Font(family, size, style, GraphicsUnit.Pixel))
                        foreach (string note in notes)
                            foreach (string quality in qualities)
                            {
                                string label = note + quality;
                                graphics.Clear(Color.White);
                                graphics.DrawString(label, font, Brushes.Black, 0, 0);
                                Pattern pattern = Describe(label, bitmap.Width, bitmap.Height,
                                    (x, y) => bitmap.GetPixel(x, y).R < 135);
                                if (pattern != null) result.Add(pattern);
                            }
        }
        return result;
    }

    // Devuelve el acorde más parecido solo si coincide en un 60 % y supera con claridad al segundo.
    public static string Match(byte[] pixels, int width, int top, int bottom, int left, int right)
    {
        Pattern word = Describe(null, right - left, bottom - top,
            (x, y) => IsColored(pixels, ((top + y) * width + left + x) * 4));
        if (word == null) return null;
        var scores = new Dictionary<string, double>();
        foreach (Pattern pattern in Patterns.Value)
        {
            double difference = Math.Abs(Math.Log(pattern.Ratio / word.Ratio));
            if (difference > .3) continue;
            int overlap = 0, union = 0;
            for (int i = 0; i < word.Shape.Length; i++)
            {
                if (word.Shape[i] && pattern.Shape[i]) overlap++;
                if (word.Shape[i] || pattern.Shape[i]) union++;
            }
            if (union == 0) continue;
            double score = (double)overlap / union - difference * .35;
            double previous;
            if (!scores.TryGetValue(pattern.Label, out previous) || score > previous) scores[pattern.Label] = score;
        }
        string best = null;
        double first = 0, second = 0;
        foreach (var entry in scores)
            if (entry.Value > first)
            {
                second = first;
                first = entry.Value;
                best = entry.Key;
            }
            else second = Math.Max(second, entry.Value);
        return first >= .60 && first - second >= .045 ? best : null;
    }

    // Prepara la imagen de un acorde desconocido para el OCR, que lee mal los textos muy cortos. Lo amplía en negro
    // y lo escribe entre corchetes, con las palabras «Tono» y «Canta» a los lados para dar contexto.
    public static byte[] Crop(byte[] pixels, int width, int top, int bottom, int left, int right)
    {
        int scale = Math.Max(1, Math.Min(4, 40 / (bottom - top)));
        int glyphWidth = (right - left) * scale;
        int glyphHeight = (bottom - top) * scale;
        int fontSize = Math.Max(16, glyphHeight * 4 / 3);
        const int anchor = 156;
        using (var bitmap = new Bitmap(anchor + glyphWidth + 180, Math.Max(80, glyphHeight + 35)))
        using (var graphics = Graphics.FromImage(bitmap))
        using (var font = new Font("Courier New", fontSize, FontStyle.Regular, GraphicsUnit.Pixel))
        using (var stream = new MemoryStream())
        {
            graphics.Clear(Color.White);
            float originY = 12 - glyphHeight * .42f;
            graphics.DrawString("Tono", font, Brushes.Black, 5, originY);
            graphics.DrawString("Canta", font, Brushes.Black, anchor + glyphWidth + 19, originY);
            float leftBracket = anchor - 8;
            float rightBracket = anchor + glyphWidth + 8;
            float bracketBottom = 14 + glyphHeight;
            graphics.DrawLines(Pens.Black, new[] {
                new PointF(leftBracket + 4, 10), new PointF(leftBracket, 10),
                new PointF(leftBracket, bracketBottom), new PointF(leftBracket + 4, bracketBottom)
            });
            graphics.DrawLines(Pens.Black, new[] {
                new PointF(rightBracket - 4, 10), new PointF(rightBracket, 10),
                new PointF(rightBracket, bracketBottom), new PointF(rightBracket - 4, bracketBottom)
            });
            for (int y = 0; y < glyphHeight; y++)
                for (int x = 0; x < glyphWidth; x++)
                    if (IsColored(pixels, ((top + y / scale) * width + left + x / scale) * 4))
                        bitmap.SetPixel(anchor + x, 12 + y, Color.Black);
            bitmap.Save(stream, ImageFormat.Bmp);
            return stream.ToArray();
        }
    }
}
