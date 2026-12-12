using SkiaSharp;

namespace ProductMasterData.Features.ImageSearch;

/// <summary>
/// Finds the parts of a photo worth comparing. Sample photos are labels lying on a white order sheet,
/// so a whole-photo comparison mostly compares paper; the labels themselves are found as large
/// coloured or dark blobs (thin print and handwriting are removed), and a few overlapping tiles are
/// added for labels the blob finder misses. Every region is compared on its own.
/// </summary>
public static class LabelRegions
{
    private const int MaskEdge = 400;

    /// <summary>Regions of a stored photo: the whole photo, up to 4 label blobs and a tile grid.</summary>
    public static List<SKRectI> ForGallery(SKBitmap image, string kind)
    {
        var regions = new List<SKRectI> { new(0, 0, image.Width, image.Height) };
        regions.AddRange(Blobs(image, 4, 0.003));
        AddTiles(regions, image.Width, image.Height, 2);
        if (kind == "order")
        {
            // Whole order sheets show the labels small: a finer grid as well.
            AddTiles(regions, image.Width, image.Height, 3);
        }

        return regions;
    }

    /// <summary>Regions of a search photo: the whole (cropped) photo and its largest label blob.</summary>
    public static List<SKRectI> ForQuery(SKBitmap image)
    {
        var regions = new List<SKRectI> { new(0, 0, image.Width, image.Height) };
        regions.AddRange(Blobs(image, 1, 0.02));
        return regions;
    }

    private static void AddTiles(List<SKRectI> regions, int width, int height, int n)
    {
        for (var i = 0; i < n; i++)
        {
            for (var j = 0; j < n; j++)
            {
                var y0 = (int)(i * height / (double)n * 0.85);
                var x0 = (int)(j * width / (double)n * 0.85);
                var y1 = Math.Min(height, y0 + (int)(height / (double)n * 1.3));
                var x1 = Math.Min(width, x0 + (int)(width / (double)n * 1.3));
                regions.Add(new SKRectI(x0, y0, x1, y1));
            }
        }
    }

    /// <summary>Bounding boxes (in image pixels) of the largest label-like blobs, largest first.</summary>
    public static List<SKRectI> Blobs(SKBitmap image, int maxBoxes, double minFraction)
    {
        var scale = Math.Min(1.0, (double)MaskEdge / Math.Max(image.Width, image.Height));
        var w = Math.Max(1, (int)Math.Round(image.Width * scale));
        var h = Math.Max(1, (int)Math.Round(image.Height * scale));
        using var small = image.Resize(new SKImageInfo(w, h, SKColorType.Rgba8888, SKAlphaType.Premul), new SKSamplingOptions(SKFilterMode.Linear, SKMipmapMode.Linear))
            ?? throw new InvalidOperationException("Could not resize the image.");
        var mask = Mask(small);
        var boxes = Components(mask, w, h)
            .Where(c => c.Area >= minFraction * w * h && c.Area / (double)(c.Width * c.Height) >= 0.25)
            // Slivers along an edge are the table, a keyboard or the sheet border.
            .Where(c => !((c.Width > 0.95 * w && c.Height < 0.15 * h) || (c.Height > 0.95 * h && c.Width < 0.15 * w)))
            .OrderByDescending(c => c.Area)
            .Take(maxBoxes);

        var sx = image.Width / (double)w;
        var sy = image.Height / (double)h;
        var result = new List<SKRectI>();
        foreach (var c in boxes)
        {
            var pad = 0.08 * Math.Max(c.Width, c.Height);
            var x0 = (int)(Math.Max(0, c.X - pad) * sx);
            var y0 = (int)(Math.Max(0, c.Y - pad) * sy);
            var x1 = (int)(Math.Min(w, c.X + c.Width + pad) * sx);
            var y1 = (int)(Math.Min(h, c.Y + c.Height + pad) * sy);
            if (x1 - x0 >= 8 && y1 - y0 >= 8)
            {
                result.Add(new SKRectI(x0, y0, x1, y1));
            }
        }

        return result;
    }

    /// <summary>1 where a pixel is part of a label: saturated colour, or clearly darker than the paper around it.</summary>
    internal static byte[] Mask(SKBitmap small)
    {
        var w = small.Width;
        var h = small.Height;
        var value = new byte[w * h];
        var mask = new byte[w * h];
        var pixels = small.Pixels;
        for (var i = 0; i < pixels.Length; i++)
        {
            var p = pixels[i];
            int r = p.Red, g = p.Green, b = p.Blue;
            var max = Math.Max(r, Math.Max(g, b));
            var min = Math.Min(r, Math.Min(g, b));
            value[i] = (byte)max;
            var saturation = max > 0 ? (max - min) * 255 / max : 0;
            mask[i] = (byte)((saturation > 70 && max - min > 30) || max < 60 ? 1 : 0);
        }

        // Paper brightness around each pixel: a large max filter removes the ink.
        var background = MaxFilter(value, w, h, 25);
        for (var i = 0; i < mask.Length; i++)
        {
            if (value[i] < background[i] - 70)
            {
                mask[i] = 1;
            }
        }

        const int k = 3;
        mask = MaxFilter(MinFilter(mask, w, h, k), w, h, k);          // open: drop thin print and handwriting
        mask = MinFilter(MaxFilter(mask, w, h, 3 * k), w, h, 3 * k);  // close: fill the label
        return mask;
    }

    private static byte[] MaxFilter(byte[] source, int w, int h, int k) => Filter(source, w, h, k, max: true);

    private static byte[] MinFilter(byte[] source, int w, int h, int k) => Filter(source, w, h, k, max: false);

    /// <summary>Separable k×k max/min filter (borders use the pixels that exist).</summary>
    private static byte[] Filter(byte[] source, int w, int h, int k, bool max)
    {
        var before = (k - 1) / 2;
        var after = k - 1 - before;
        var temp = new byte[source.Length];
        var result = new byte[source.Length];
        for (var y = 0; y < h; y++)
        {
            var row = y * w;
            for (var x = 0; x < w; x++)
            {
                var best = source[row + x];
                var from = Math.Max(0, x - before);
                var to = Math.Min(w - 1, x + after);
                for (var i = from; i <= to; i++)
                {
                    var v = source[row + i];
                    best = max ? Math.Max(best, v) : Math.Min(best, v);
                }

                temp[row + x] = best;
            }
        }

        for (var x = 0; x < w; x++)
        {
            for (var y = 0; y < h; y++)
            {
                var best = temp[y * w + x];
                var from = Math.Max(0, y - before);
                var to = Math.Min(h - 1, y + after);
                for (var i = from; i <= to; i++)
                {
                    var v = temp[i * w + x];
                    best = max ? Math.Max(best, v) : Math.Min(best, v);
                }

                result[y * w + x] = best;
            }
        }

        return result;
    }

    private readonly record struct Component(int X, int Y, int Width, int Height, int Area);

    /// <summary>8-connected components of the mask (iterative flood fill).</summary>
    private static List<Component> Components(byte[] mask, int w, int h)
    {
        var seen = new bool[mask.Length];
        var stack = new Stack<int>();
        var result = new List<Component>();
        for (var start = 0; start < mask.Length; start++)
        {
            if (mask[start] == 0 || seen[start])
            {
                continue;
            }

            int minX = w, minY = h, maxX = 0, maxY = 0, area = 0;
            seen[start] = true;
            stack.Push(start);
            while (stack.Count > 0)
            {
                var p = stack.Pop();
                var px = p % w;
                var py = p / w;
                area++;
                minX = Math.Min(minX, px); maxX = Math.Max(maxX, px);
                minY = Math.Min(minY, py); maxY = Math.Max(maxY, py);
                for (var dy = -1; dy <= 1; dy++)
                {
                    var ny = py + dy;
                    if (ny < 0 || ny >= h)
                    {
                        continue;
                    }

                    for (var dx = -1; dx <= 1; dx++)
                    {
                        var nx = px + dx;
                        if (nx < 0 || nx >= w)
                        {
                            continue;
                        }

                        var n = ny * w + nx;
                        if (mask[n] != 0 && !seen[n])
                        {
                            seen[n] = true;
                            stack.Push(n);
                        }
                    }
                }
            }

            result.Add(new Component(minX, minY, maxX - minX + 1, maxY - minY + 1, area));
        }

        return result;
    }
}
