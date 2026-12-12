using System.Collections.Concurrent;
using System.Runtime.Intrinsics;

namespace ProductMasterData.Features.ImageSearch;

/// <summary>
/// All region vectors of all indexed photos, held in memory as 8-bit numbers (about 4 KB per photo).
/// A search compares every query region with every stored region and scores a photo by its best pair,
/// so a label found anywhere in a photo counts.
/// </summary>
public sealed class ImageSearchIndex
{
    private sealed record Entry(long PhotoId, long ProductId, sbyte[] Data, float[] Scales);

    private readonly ConcurrentDictionary<long, Entry> _entries = new();

    public int Count => _entries.Count;

    public bool Contains(long photoId) => _entries.ContainsKey(photoId);

    public void Set(long photoId, long productId, IReadOnlyList<float[]> vectors)
    {
        if (vectors.Count == 0)
        {
            _entries.TryRemove(photoId, out _);
            return;
        }

        var dimensions = vectors[0].Length;
        var data = new sbyte[vectors.Count * dimensions];
        var scales = new float[vectors.Count];
        for (var r = 0; r < vectors.Count; r++)
        {
            scales[r] = Quantize(vectors[r], data.AsSpan(r * dimensions, dimensions));
        }

        _entries[photoId] = new Entry(photoId, productId, data, scales);
    }

    public void Remove(long photoId) => _entries.TryRemove(photoId, out _);

    public void Clear() => _entries.Clear();

    public sealed record Hit(long PhotoId, long ProductId, float Score);

    /// <summary>The best-matching photos, best first.</summary>
    public IReadOnlyList<Hit> Search(IReadOnlyList<float[]> query, int limit)
    {
        if (query.Count == 0 || _entries.IsEmpty)
        {
            return [];
        }

        var dimensions = query[0].Length;
        var q = new sbyte[query.Count * dimensions];
        var qScales = new float[query.Count];
        for (var r = 0; r < query.Count; r++)
        {
            qScales[r] = Quantize(query[r], q.AsSpan(r * dimensions, dimensions));
        }

        var entries = _entries.Values.ToArray();
        var scores = new float[entries.Length];
        Parallel.For(0, entries.Length, new ParallelOptions { MaxDegreeOfParallelism = Math.Max(1, Environment.ProcessorCount - 1) }, i =>
        {
            var entry = entries[i];
            var best = float.MinValue;
            var regions = entry.Scales.Length;
            for (var a = 0; a < query.Count; a++)
            {
                var qa = q.AsSpan(a * dimensions, dimensions);
                for (var b = 0; b < regions; b++)
                {
                    if (entry.Data.Length < (b + 1) * dimensions)
                    {
                        break; // vectors of another size (an old model): not comparable
                    }

                    var s = Dot(qa, entry.Data.AsSpan(b * dimensions, dimensions)) * qScales[a] * entry.Scales[b];
                    if (s > best)
                    {
                        best = s;
                    }
                }
            }

            scores[i] = best;
        });

        var order = Enumerable.Range(0, entries.Length).OrderByDescending(i => scores[i]).Take(limit);
        return order.Select(i => new Hit(entries[i].PhotoId, entries[i].ProductId, scores[i])).ToList();
    }

    /// <summary>Writes v as 8-bit integers; returns the factor that turns their products back into floats.</summary>
    private static float Quantize(float[] v, Span<sbyte> target)
    {
        var max = 0f;
        foreach (var x in v)
        {
            max = Math.Max(max, Math.Abs(x));
        }

        if (max == 0)
        {
            target.Clear();
            return 0;
        }

        var k = 127f / max;
        for (var i = 0; i < v.Length; i++)
        {
            target[i] = (sbyte)Math.Clamp((int)MathF.Round(v[i] * k), -127, 127);
        }

        return 1f / k;
    }

    public static int Dot(ReadOnlySpan<sbyte> a, ReadOnlySpan<sbyte> b)
    {
        var i = 0;
        var sum = 0;
        if (Vector256.IsHardwareAccelerated)
        {
            var acc = Vector256<int>.Zero;
            for (; i <= a.Length - 32; i += 32)
            {
                var (al, ah) = Vector256.Widen(Vector256.Create(a.Slice(i, 32)));
                var (bl, bh) = Vector256.Widen(Vector256.Create(b.Slice(i, 32)));
                // |a·b| ≤ 127·127 fits in a short; widen again before adding.
                var (p0, p1) = Vector256.Widen(al * bl);
                var (p2, p3) = Vector256.Widen(ah * bh);
                acc += p0 + p1 + p2 + p3;
            }

            sum = Vector256.Sum(acc);
        }

        for (; i < a.Length; i++)
        {
            sum += a[i] * b[i];
        }

        return sum;
    }
}
