using Dapper;
using Microsoft.Extensions.Options;
using Npgsql;
using ProductMasterData.Features.Photos;
using SkiaSharp;

namespace ProductMasterData.Features.ImageSearch;

/// <summary>
/// Keeps <see cref="ImageSearchIndex"/> in step with the photos: loads the stored vectors at start-up,
/// then works through current photos that have none yet (new uploads within seconds, the existing
/// library once in the background). Vectors are saved in photo_embeddings, so this happens once per photo.
/// </summary>
public sealed class ImageSearchIndexer(
    NpgsqlDataSource dataSource,
    PhotoStorage storage,
    IImageEmbedder embedder,
    ImageSearchIndex index,
    IOptions<ImageSearchOptions> options,
    ILogger<ImageSearchIndexer> logger) : BackgroundService
{
    /// <summary>Photos are compared at this size: enough detail for a label, quick to decode.</summary>
    public const int WorkEdge = 800;

    private readonly SemaphoreSlim _wake = new(0);
    private int _searches;

    /// <summary>
    /// A person is waiting on a search: background indexing pauses between regions until it is done,
    /// so the search has the processor to itself.
    /// </summary>
    public IDisposable BeginSearch()
    {
        Interlocked.Increment(ref _searches);
        return new SearchScope(this);
    }

    private sealed class SearchScope(ImageSearchIndexer owner) : IDisposable
    {
        private int _disposed;

        public void Dispose()
        {
            if (Interlocked.Exchange(ref _disposed, 1) == 0)
            {
                Interlocked.Decrement(ref owner._searches);
            }
        }
    }

    private void YieldToSearches()
    {
        var waited = 0;
        while (Volatile.Read(ref _searches) > 0 && waited < 30_000)
        {
            Thread.Sleep(15);
            waited += 15;
        }
    }
    private volatile bool _loaded;
    private volatile bool _busy;

    public bool Loaded => _loaded;

    public bool Busy => _busy;

    /// <summary>Ask for new photos to be indexed now instead of at the next periodic check.</summary>
    public void Notify()
    {
        if (_wake.CurrentCount == 0)
        {
            _wake.Release();
        }
    }

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        if (!embedder.Available)
        {
            return;
        }

        await Task.Yield();
        try
        {
            await LoadAsync(stoppingToken);
        }
        catch (Exception exception) when (exception is not OperationCanceledException)
        {
            logger.LogError(exception, "Loading the image search index failed.");
        }

        _loaded = true;
        while (!stoppingToken.IsCancellationRequested)
        {
            var done = 0;
            try
            {
                _busy = true;
                done = await IndexBatchAsync(stoppingToken);
            }
            catch (Exception exception) when (exception is not OperationCanceledException)
            {
                logger.LogError(exception, "Image indexing failed; retrying in a minute.");
            }
            finally
            {
                _busy = false;
            }

            if (done == 0)
            {
                await _wake.WaitAsync(TimeSpan.FromSeconds(60), stoppingToken);
            }
        }
    }

    private async Task LoadAsync(CancellationToken cancellationToken)
    {
        await using var connection = await dataSource.OpenConnectionAsync(cancellationToken);
        // Unbuffered: the whole table would otherwise sit in memory twice.
        var rows = connection.QueryUnbufferedAsync<(long PhotoId, long ProductId, byte[] Vectors)>(
            """
            select e.photo_id, ph.product_id, e.vectors
            from photo_embeddings e
            join product_photos ph on ph.id = e.photo_id and ph.is_current
            join products p on p.id = ph.product_id and p.deleted_at is null
            where e.model = @model and e.error is null
            """,
            new { model = embedder.ModelId });
        await foreach (var row in rows.WithCancellation(cancellationToken))
        {
            index.Set(row.PhotoId, row.ProductId, VectorMath.FromBytes(row.Vectors, embedder.Dimensions));
        }

        logger.LogInformation("Image search index loaded: {Count} photos.", index.Count);
    }

    private sealed record Pending(long Id, long ProductId, string Kind, string RelativePath, string ContentType);

    private async Task<int> IndexBatchAsync(CancellationToken cancellationToken)
    {
        List<Pending> batch;
        await using (var connection = await dataSource.OpenConnectionAsync(cancellationToken))
        {
            batch = (await connection.QueryAsync<Pending>(new CommandDefinition(
                """
                select ph.id, ph.product_id, ph.kind, ph.relative_path, ph.content_type
                from product_photos ph
                join products p on p.id = ph.product_id and p.deleted_at is null
                left join photo_embeddings e on e.photo_id = ph.id and e.model = @model
                where ph.is_current and e.photo_id is null
                order by ph.id desc
                limit 64
                """,
                new { model = embedder.ModelId },
                cancellationToken: cancellationToken))).ToList();
        }

        if (batch.Count == 0)
        {
            return 0;
        }

        var parallelism = options.Value.Parallelism > 0 ? options.Value.Parallelism : Math.Clamp(Environment.ProcessorCount / 2, 1, 6);
        await Parallel.ForEachAsync(batch, new ParallelOptions { MaxDegreeOfParallelism = parallelism, CancellationToken = cancellationToken }, async (photo, ct) =>
        {
            float[][]? vectors = null;
            string? error = null;
            // Indexing runs below normal priority: the website and searches come first.
            var thread = Thread.CurrentThread;
            var priority = thread.Priority;
            try
            {
                thread.Priority = ThreadPriority.BelowNormal;
                vectors = ComputePhoto(photo);
            }
            catch (Exception exception) when (exception is not OperationCanceledException)
            {
                error = exception.Message.Length > 500 ? exception.Message[..500] : exception.Message;
            }
            finally
            {
                thread.Priority = priority;
            }

            await using var connection = await dataSource.OpenConnectionAsync(ct);
            await connection.ExecuteAsync(new CommandDefinition(
                """
                insert into photo_embeddings (photo_id, model, region_count, vectors, error)
                values (@id, @model, @count, @bytes, @error)
                on conflict (photo_id) do update
                    set model = excluded.model, region_count = excluded.region_count, vectors = excluded.vectors,
                        error = excluded.error, created_at = now()
                """,
                new
                {
                    id = photo.Id,
                    model = embedder.ModelId,
                    count = vectors?.Length ?? 0,
                    bytes = vectors is null ? [] : VectorMath.ToBytes(vectors, embedder.Dimensions),
                    error,
                },
                cancellationToken: ct));
            if (vectors is not null)
            {
                index.Set(photo.Id, photo.ProductId, vectors);
            }
        });
        return batch.Count;
    }

    private float[][] ComputePhoto(Pending photo)
    {
        // The viewing copy (1600 px) is plenty and much faster to decode than a phone original.
        var path = storage.Resolve(photo.RelativePath, photo.ContentType, "view");
        if (path is null || !File.Exists(path))
        {
            path = storage.Resolve(photo.RelativePath, photo.ContentType, "original");
        }

        if (path is null || !File.Exists(path))
        {
            throw new FileNotFoundException("Photo file is missing.");
        }

        using var image = Decode(File.ReadAllBytes(path), null);
        var regions = LabelRegions.ForGallery(image, photo.Kind);
        var vectors = new float[regions.Count][];
        for (var i = 0; i < regions.Count; i++)
        {
            YieldToSearches();
            vectors[i] = embedder.Embed(image, regions[i]);
        }

        return vectors;
    }

    /// <summary>Decode, turn upright, optionally crop (fractions of the picture) and shrink to <see cref="WorkEdge"/>.</summary>
    public static SKBitmap Decode(byte[] bytes, SKRect? crop)
    {
        using var codec = SKCodec.Create(new SKMemoryStream(bytes)) ?? throw new UnsupportedImageException("The file is not a readable image.");
        using var decoded = SKBitmap.Decode(codec) ?? throw new UnsupportedImageException("The image could not be decoded.");
        using var upright = PhotoStorage.ApplyOrigin(decoded, codec.EncodedOrigin);

        var area = new SKRectI(0, 0, upright.Width, upright.Height);
        if (crop is { } c)
        {
            var x0 = (int)Math.Clamp(c.Left * upright.Width, 0, upright.Width - 1);
            var y0 = (int)Math.Clamp(c.Top * upright.Height, 0, upright.Height - 1);
            var x1 = (int)Math.Clamp(c.Right * upright.Width, x0 + 1, upright.Width);
            var y1 = (int)Math.Clamp(c.Bottom * upright.Height, y0 + 1, upright.Height);
            if (x1 - x0 >= 16 && y1 - y0 >= 16)
            {
                area = new SKRectI(x0, y0, x1, y1);
            }
        }

        var scale = Math.Min(1.0, (double)WorkEdge / Math.Max(area.Width, area.Height));
        var w = Math.Max(1, (int)Math.Round(area.Width * scale));
        var h = Math.Max(1, (int)Math.Round(area.Height * scale));
        var result = new SKBitmap(new SKImageInfo(w, h, SKColorType.Rgba8888, SKAlphaType.Premul));
        using var canvas = new SKCanvas(result);
        using var source = SKImage.FromBitmap(upright);
        canvas.DrawImage(source, area, SKRect.Create(0, 0, w, h), new SKSamplingOptions(SKFilterMode.Linear, SKMipmapMode.Linear));
        canvas.Flush();
        return result;
    }
}
