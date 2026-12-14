using Microsoft.Extensions.Options;
using Microsoft.ML.OnnxRuntime;
using Microsoft.ML.OnnxRuntime.Tensors;
using SkiaSharp;

namespace ProductMasterData.Features.ImageSearch;

public sealed class ImageSearchOptions
{
    public const string Section = "ImageSearch";

    /// <summary>The DINO ViT-S/16 ONNX file. Search by photo is off while it is missing.</summary>
    public string ModelPath { get; set; } = "";

    /// <summary>Photos indexed at the same time; 0 = half the processors (at least 1, at most 6).</summary>
    public int Parallelism { get; set; }
}

/// <summary>Turns a region of a picture into a unit-length vector; similar pictures give close vectors.</summary>
public interface IImageEmbedder
{
    /// <summary>Changes whenever vectors are no longer comparable with older ones (model or region scheme).</summary>
    string ModelId { get; }

    int Dimensions { get; }

    bool Available { get; }

    float[] Embed(SKBitmap image, SKRectI region);

    /// <summary>Same vector, computed as fast as possible: for a person waiting on a search.</summary>
    float[] EmbedNow(SKBitmap image, SKRectI region) => Embed(image, region);
}

/// <summary>
/// Self-supervised DINO ViT-S/16 (facebookresearch/dino, Apache-2.0, ONNX export from onnx/models):
/// its class token tells apart individual objects well, which is what finding the same label needs.
/// The region is padded to a white square (no part of the label is cut off) and resized to 224×224.
/// </summary>
public sealed class DinoEmbedder : IImageEmbedder, IDisposable
{
    private const int Size = 224;
    private static readonly float[] Mean = [0.485f, 0.456f, 0.406f];
    private static readonly float[] Std = [0.229f, 0.224f, 0.225f];

    private readonly InferenceSession? _session;   // background indexing: one thread per call, many calls at once
    private readonly InferenceSession? _fast;      // searches: several threads for one call
    private readonly string _inputName = "x";

    public DinoEmbedder(IOptions<ImageSearchOptions> options, ILogger<DinoEmbedder> logger)
    {
        var path = options.Value.ModelPath;
        if (string.IsNullOrWhiteSpace(path) || !File.Exists(path))
        {
            logger.LogWarning("Image search is off: model file {Path} not found.", path);
            return;
        }

        var sessionOptions = new Microsoft.ML.OnnxRuntime.SessionOptions { IntraOpNumThreads = 1, InterOpNumThreads = 1, GraphOptimizationLevel = GraphOptimizationLevel.ORT_ENABLE_ALL };
        _session = new InferenceSession(path, sessionOptions);
        var fastOptions = new Microsoft.ML.OnnxRuntime.SessionOptions
        {
            IntraOpNumThreads = Math.Clamp(Environment.ProcessorCount / 2, 2, 8),
            InterOpNumThreads = 1,
            GraphOptimizationLevel = GraphOptimizationLevel.ORT_ENABLE_ALL,
        };
        _fast = new InferenceSession(path, fastOptions);
        _inputName = _session.InputMetadata.Keys.First();
        logger.LogInformation("Image search model loaded from {Path}.", path);
    }

    public string ModelId => "dino-vits16/r1";

    public int Dimensions => 384;

    public bool Available => _session is not null;

    public float[] Embed(SKBitmap image, SKRectI region) => Run(_session, image, region);

    public float[] EmbedNow(SKBitmap image, SKRectI region) => Run(_fast, image, region);

    private float[] Run(InferenceSession? session, SKBitmap image, SKRectI region)
    {
        if (session is null)
        {
            throw new InvalidOperationException("The image search model is not loaded.");
        }

        var input = new DenseTensor<float>([1, 3, Size, Size]);
        using (var square = ToSquare(image, region))
        {
            var pixels = square.Pixels;
            for (var y = 0; y < Size; y++)
            {
                for (var x = 0; x < Size; x++)
                {
                    var p = pixels[y * Size + x];
                    input[0, 0, y, x] = (p.Red / 255f - Mean[0]) / Std[0];
                    input[0, 1, y, x] = (p.Green / 255f - Mean[1]) / Std[1];
                    input[0, 2, y, x] = (p.Blue / 255f - Mean[2]) / Std[2];
                }
            }
        }

        using var results = session.Run([NamedOnnxValue.CreateFromTensor(_inputName, input)]);
        var output = results.First().AsEnumerable<float>().Take(Dimensions).ToArray();
        return VectorMath.Normalize(output);
    }

    private static SKBitmap ToSquare(SKBitmap image, SKRectI region)
    {
        var side = Math.Max(region.Width, region.Height);
        var scale = Size / (float)side;
        var bitmap = new SKBitmap(new SKImageInfo(Size, Size, SKColorType.Rgba8888, SKAlphaType.Premul));
        using var canvas = new SKCanvas(bitmap);
        canvas.Clear(SKColors.White);
        var w = region.Width * scale;
        var h = region.Height * scale;
        var dest = SKRect.Create((Size - w) / 2, (Size - h) / 2, w, h);
        using var source = SKImage.FromBitmap(image);
        canvas.DrawImage(source, region, dest, new SKSamplingOptions(SKFilterMode.Linear, SKMipmapMode.Linear));
        canvas.Flush();
        return bitmap;
    }

    public void Dispose()
    {
        _session?.Dispose();
        _fast?.Dispose();
    }
}

public static class VectorMath
{
    public static float[] Normalize(float[] v)
    {
        double sum = 0;
        foreach (var x in v)
        {
            sum += x * x;
        }

        var norm = (float)Math.Sqrt(sum);
        if (norm > 0)
        {
            for (var i = 0; i < v.Length; i++)
            {
                v[i] /= norm;
            }
        }

        return v;
    }

    /// <summary>Vectors as little-endian float16, back to back, for the database.</summary>
    public static byte[] ToBytes(IReadOnlyList<float[]> vectors, int dimensions)
    {
        var bytes = new byte[vectors.Count * dimensions * 2];
        for (var r = 0; r < vectors.Count; r++)
        {
            for (var i = 0; i < dimensions; i++)
            {
                BitConverter.TryWriteBytes(bytes.AsSpan((r * dimensions + i) * 2, 2), (Half)vectors[r][i]);
            }
        }

        return bytes;
    }

    public static float[][] FromBytes(byte[] bytes, int dimensions)
    {
        var count = bytes.Length / (dimensions * 2);
        var vectors = new float[count][];
        for (var r = 0; r < count; r++)
        {
            var v = new float[dimensions];
            for (var i = 0; i < dimensions; i++)
            {
                v[i] = (float)BitConverter.ToHalf(bytes, (r * dimensions + i) * 2);
            }

            vectors[r] = v;
        }

        return vectors;
    }
}
