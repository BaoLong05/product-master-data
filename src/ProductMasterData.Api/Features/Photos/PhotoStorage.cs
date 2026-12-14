using System.Security.Cryptography;
using Microsoft.Extensions.Options;
using ProductMasterData.Common;
using SkiaSharp;

namespace ProductMasterData.Features.Photos;

public sealed class UnsupportedImageException(string message) : Exception(message);

/// <summary>A photo written to disk: the original plus a viewing copy and a thumbnail.</summary>
public sealed record StoredPhoto(string RelativePath, string ContentType, long ByteSize, int Width, int Height, string Sha256);

/// <summary>
/// Stores photos under the configured root as <c>{yyyy}/{MM}/{productId}/{name}{.ext|_view.jpg|_thumb.jpg}</c>.
/// Only JPEG, PNG and WebP that SkiaSharp can decode are accepted; the stored copies are upright
/// (EXIF orientation applied). Paths in the database are relative, so the folder can be moved.
/// </summary>
public sealed class PhotoStorage(IOptions<PhotoOptions> options, TimeProvider clock)
{
    public const int ViewEdge = 1600;
    public const int ThumbEdge = 400;

    private static readonly Dictionary<SKEncodedImageFormat, (string Extension, string ContentType)> Formats = new()
    {
        [SKEncodedImageFormat.Jpeg] = (".jpg", "image/jpeg"),
        [SKEncodedImageFormat.Png] = (".png", "image/png"),
        [SKEncodedImageFormat.Webp] = (".webp", "image/webp"),
    };

    public string Root => Path.GetFullPath(options.Value.Root);

    public async Task<StoredPhoto> SaveAsync(byte[] bytes, long productId, string kind, CancellationToken cancellationToken)
    {
        if (string.IsNullOrWhiteSpace(options.Value.Root))
        {
            throw new InvalidOperationException("Photos:Root is not configured.");
        }

        using var codec = SKCodec.Create(new SKMemoryStream(bytes))
            ?? throw new UnsupportedImageException("The file is not a readable image.");
        if (!Formats.TryGetValue(codec.EncodedFormat, out var format))
        {
            throw new UnsupportedImageException($"Unsupported image format {codec.EncodedFormat}.");
        }

        using var decoded = SKBitmap.Decode(codec) ?? throw new UnsupportedImageException("The image could not be decoded.");
        using var upright = ApplyOrigin(decoded, codec.EncodedOrigin);

        var now = clock.GetUtcNow();
        var name = $"{kind}-{now:yyyyMMddHHmmss}-{Convert.ToHexString(RandomNumberGenerator.GetBytes(4)).ToLowerInvariant()}";
        var relativeFolder = Path.Combine(now.ToString("yyyy", System.Globalization.CultureInfo.InvariantCulture), now.ToString("MM", System.Globalization.CultureInfo.InvariantCulture), productId.ToString(System.Globalization.CultureInfo.InvariantCulture));
        var folder = Path.Combine(Root, relativeFolder);
        Directory.CreateDirectory(folder);
        var relativePath = Path.Combine(relativeFolder, name).Replace('\\', '/');

        await File.WriteAllBytesAsync(Path.Combine(folder, name + format.Extension), bytes, cancellationToken);
        await WriteJpegAsync(upright, ViewEdge, Path.Combine(folder, name + "_view.jpg"), 85, cancellationToken);
        await WriteJpegAsync(upright, ThumbEdge, Path.Combine(folder, name + "_thumb.jpg"), 80, cancellationToken);

        return new StoredPhoto(relativePath, format.ContentType, bytes.LongLength, upright.Width, upright.Height, Convert.ToHexString(SHA256.HashData(bytes)).ToLowerInvariant());
    }

    /// <summary>Remove the files of a photo whose database row could not be written.</summary>
    public void Delete(StoredPhoto photo)
    {
        foreach (var variant in new[] { "original", "view", "thumb" })
        {
            if (Resolve(photo.RelativePath, photo.ContentType, variant) is { } path && File.Exists(path))
            {
                File.Delete(path);
            }
        }
    }

    /// <summary>Full path of a stored variant; null if the path would leave the photo root.</summary>
    public string? Resolve(string relativePath, string contentType, string variant)
    {
        var suffix = variant switch
        {
            "thumb" => "_thumb.jpg",
            "view" => "_view.jpg",
            "original" => Formats.Values.FirstOrDefault(format => format.ContentType == contentType).Extension ?? ".jpg",
            _ => null,
        };
        if (suffix is null)
        {
            return null;
        }

        var full = Path.GetFullPath(Path.Combine(Root, relativePath + suffix));
        var root = Root.EndsWith(Path.DirectorySeparatorChar) ? Root : Root + Path.DirectorySeparatorChar;
        return full.StartsWith(root, StringComparison.OrdinalIgnoreCase) ? full : null;
    }

    private static async Task WriteJpegAsync(SKBitmap source, int maxEdge, string path, int quality, CancellationToken cancellationToken)
    {
        var scale = Math.Min(1.0, (double)maxEdge / Math.Max(source.Width, source.Height));
        var width = Math.Max(1, (int)Math.Round(source.Width * scale));
        var height = Math.Max(1, (int)Math.Round(source.Height * scale));
        using var resized = scale < 1.0
            ? source.Resize(new SKImageInfo(width, height), new SKSamplingOptions(SKCubicResampler.Mitchell))
            : source.Copy();
        using var image = SKImage.FromBitmap(resized);
        using var data = image.Encode(SKEncodedImageFormat.Jpeg, quality);
        await using var file = File.Create(path);
        await data.AsStream().CopyToAsync(file, cancellationToken);
    }

    internal static SKBitmap ApplyOrigin(SKBitmap bitmap, SKEncodedOrigin origin)
    {
        if (origin is SKEncodedOrigin.TopLeft or SKEncodedOrigin.Default)
        {
            return bitmap.Copy();
        }

        var swap = origin is SKEncodedOrigin.LeftTop or SKEncodedOrigin.RightTop or SKEncodedOrigin.RightBottom or SKEncodedOrigin.LeftBottom;
        var result = new SKBitmap(swap ? bitmap.Height : bitmap.Width, swap ? bitmap.Width : bitmap.Height);
        using var canvas = new SKCanvas(result);
        var w = result.Width;
        var h = result.Height;
        switch (origin)
        {
            case SKEncodedOrigin.TopRight: canvas.Scale(-1, 1, w / 2f, 0); break;
            case SKEncodedOrigin.BottomRight: canvas.RotateDegrees(180, w / 2f, h / 2f); break;
            case SKEncodedOrigin.BottomLeft: canvas.Scale(1, -1, 0, h / 2f); break;
            case SKEncodedOrigin.LeftTop: canvas.Translate(w, 0); canvas.RotateDegrees(90); canvas.Scale(1, -1, 0, bitmap.Height / 2f); break;
            case SKEncodedOrigin.RightTop: canvas.Translate(w, 0); canvas.RotateDegrees(90); break;
            case SKEncodedOrigin.RightBottom: canvas.Translate(0, h); canvas.RotateDegrees(-90); canvas.Scale(1, -1, 0, bitmap.Height / 2f); break;
            case SKEncodedOrigin.LeftBottom: canvas.Translate(0, h); canvas.RotateDegrees(-90); break;
        }

        canvas.DrawBitmap(bitmap, 0, 0);
        return result;
    }
}
