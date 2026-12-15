using System.Globalization;
using Dapper;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Extensions.Options;
using Npgsql;
using ProductMasterData.Common;
using ProductMasterData.Features.Photos;
using SkiaSharp;

namespace ProductMasterData.Features.ImageSearch;

public sealed record ImageSearchStatus(bool Available, bool Ready, int Indexed, int Total, int Failed, bool Indexing);

public sealed record ImageSearchHit(
    long ProductId,
    string? MCode,
    string? ItemCode,
    string? CustomerName,
    string? ItemName,
    string? ProductType,
    long PhotoId,
    string PhotoKind,
    string ThumbUrl,
    double Score);

public sealed record ImageSearchResponse(IReadOnlyList<ImageSearchHit> Results, ImageSearchStatus Status, long ElapsedMs);

public static class ImageSearchEndpoints
{
    public const int MaxResults = 30;

    public static void MapImageSearchEndpoints(this IEndpointRouteBuilder app)
    {
        var group = app.MapGroup("/api/search/photo").WithTags("Search").RequireAuthorization(Policies.For(Permissions.ProductsView));
        group.MapGet("/status", StatusAsync);
        group.MapPost("", SearchAsync)
            .DisableAntiforgery() // validated by the global antiforgery middleware instead
            .WithMetadata(new RequestFormLimitsAttribute { MultipartBodyLengthLimit = 30 * 1024 * 1024 });
    }

    private static async Task<IResult> StatusAsync(NpgsqlDataSource dataSource, IImageEmbedder embedder, ImageSearchIndexer indexer, CancellationToken cancellationToken) =>
        Results.Ok(await GetStatusAsync(dataSource, embedder, indexer, cancellationToken));

    private static async Task<ImageSearchStatus> GetStatusAsync(NpgsqlDataSource dataSource, IImageEmbedder embedder, ImageSearchIndexer indexer, CancellationToken cancellationToken)
    {
        if (!embedder.Available)
        {
            return new ImageSearchStatus(false, false, 0, 0, 0, false);
        }

        await using var connection = await dataSource.OpenConnectionAsync(cancellationToken);
        var counts = await connection.QuerySingleAsync<(int Total, int Indexed, int Failed)>(new CommandDefinition(
                """
                select count(*)::int,
                       count(e.photo_id) filter (where e.error is null)::int,
                       count(e.photo_id) filter (where e.error is not null)::int
                from product_photos ph
                join products p on p.id = ph.product_id and p.deleted_at is null
                left join photo_embeddings e on e.photo_id = ph.id and e.model = @model
                where ph.is_current
                """,
                new { model = embedder.ModelId },
                cancellationToken: cancellationToken));
        return new ImageSearchStatus(true, indexer.Loaded, counts.Indexed, counts.Total, counts.Failed, indexer.Busy || counts.Indexed + counts.Failed < counts.Total);
    }

    private sealed class HitRow
    {
        public long Id { get; init; }
        public string? MCode { get; init; }
        public string? ItemCode { get; init; }
        public string? CustomerName { get; init; }
        public string? ItemName { get; init; }
        public string? ProductType { get; init; }
    }

    private static async Task<IResult> SearchAsync(
        HttpRequest request,
        NpgsqlDataSource dataSource,
        IImageEmbedder embedder,
        ImageSearchIndex index,
        ImageSearchIndexer indexer,
        IOptions<PhotoOptions> photoOptions,
        ILoggerFactory loggers,
        CancellationToken cancellationToken)
    {
        if (!embedder.Available)
        {
            return ApiErrors.Problem(StatusCodes.Status503ServiceUnavailable, "image_search_unavailable");
        }

        using var priority = indexer.BeginSearch();
        if (!request.HasFormContentType)
        {
            return ApiErrors.Validation("file", Ui.T("server.sendMultipart"));
        }

        var form = await request.ReadFormAsync(cancellationToken);
        var file = form.Files.GetFile("file");
        if (file is null || file.Length == 0)
        {
            return ApiErrors.Validation("file", Ui.T("server.noPhoto"));
        }

        if (file.Length > photoOptions.Value.MaxUploadBytes)
        {
            return ApiErrors.Problem(StatusCodes.Status413PayloadTooLarge, "file_too_large");
        }

        var started = System.Diagnostics.Stopwatch.StartNew();
        byte[] bytes;
        await using (var stream = file.OpenReadStream())
        using (var buffer = new MemoryStream((int)file.Length))
        {
            await stream.CopyToAsync(buffer, cancellationToken);
            bytes = buffer.ToArray();
        }

        var received = started.ElapsedMilliseconds;
        float[][] query;
        try
        {
            using var image = ImageSearchIndexer.Decode(bytes, ReadCrop(form));
            var regions = LabelRegions.ForQuery(image);
            query = regions.Select(region => embedder.EmbedNow(image, region)).ToArray();
        }
        catch (UnsupportedImageException)
        {
            return ApiErrors.Problem(StatusCodes.Status400BadRequest, "unsupported_image");
        }

        var embedded = started.ElapsedMilliseconds;
        // More photos than results: several photos of one item, and some may be gone since indexing.
        var hits = index.Search(query, MaxResults * 6);
        var matched = started.ElapsedMilliseconds;
        var results = new List<ImageSearchHit>();
        if (hits.Count > 0)
        {
            await using var connection = await dataSource.OpenConnectionAsync(cancellationToken);
            var photoIds = hits.Select(h => h.PhotoId).ToArray();
            var live = (await connection.QueryAsync<(long Id, long ProductId, string Kind)>(new CommandDefinition(
                """
                select ph.id, ph.product_id, ph.kind from product_photos ph
                join products p on p.id = ph.product_id and p.deleted_at is null
                where ph.id = any(@photoIds) and ph.is_current
                """,
                new { photoIds },
                cancellationToken: cancellationToken))).ToDictionary(r => r.Id);

            var best = new List<(ImageSearchIndex.Hit Hit, string Kind)>();
            var seen = new HashSet<long>();
            foreach (var hit in hits)
            {
                if (!live.TryGetValue(hit.PhotoId, out var photo))
                {
                    index.Remove(hit.PhotoId);
                    continue;
                }

                if (seen.Add(photo.ProductId))
                {
                    best.Add((hit with { ProductId = photo.ProductId }, photo.Kind));
                    if (best.Count == MaxResults)
                    {
                        break;
                    }
                }
            }

            var productIds = best.Select(b => b.Hit.ProductId).ToArray();
            var products = (await connection.QueryAsync<HitRow>(new CommandDefinition(
                "select id, m_code, item_code, customer_name, item_name, product_type from products where id = any(@productIds)",
                new { productIds },
                cancellationToken: cancellationToken))).ToDictionary(p => p.Id);
            foreach (var (hit, kind) in best)
            {
                if (products.TryGetValue(hit.ProductId, out var p))
                {
                    results.Add(new ImageSearchHit(
                        p.Id, p.MCode, p.ItemCode, p.CustomerName, p.ItemName, p.ProductType,
                        hit.PhotoId, kind, $"/api/photos/{hit.PhotoId}/thumb", Math.Round(Math.Clamp(hit.Score, 0, 1), 4)));
                }
            }
        }

        priority.Dispose();
        var status = await GetStatusAsync(dataSource, embedder, indexer, cancellationToken);
        loggers.CreateLogger("ImageSearch").LogInformation(
            "Photo search: {Total} ms (upload read {Read} ms, picture {Embed} ms, compare {Compare} ms over {Photos} photos).",
            started.ElapsedMilliseconds, received, embedded - received, matched - embedded, index.Count);
        return Results.Ok(new ImageSearchResponse(results, status, started.ElapsedMilliseconds));
    }

    /// <summary>Optional crop as fractions of the picture: cropX, cropY, cropW, cropH in 0..1.</summary>
    private static SKRect? ReadCrop(IFormCollection form)
    {
        static float? Read(IFormCollection form, string key) =>
            float.TryParse(form[key], NumberStyles.Float, CultureInfo.InvariantCulture, out var v) && float.IsFinite(v) ? Math.Clamp(v, 0f, 1f) : null;

        if (Read(form, "cropX") is not { } x || Read(form, "cropY") is not { } y || Read(form, "cropW") is not { } w || Read(form, "cropH") is not { } h)
        {
            return null;
        }

        if (w < 0.02f || h < 0.02f)
        {
            return null;
        }

        return new SKRect(x, y, Math.Min(1f, x + w), Math.Min(1f, y + h));
    }
}
