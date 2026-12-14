using System.Collections.Concurrent;
using System.Security.Cryptography;
using System.Text.RegularExpressions;
using System.Threading.Channels;
using Dapper;
using Microsoft.Extensions.Caching.Memory;
using Microsoft.Extensions.Options;
using Npgsql;
using ProductMasterData.Common;
using ProductMasterData.Features.Photos;

namespace ProductMasterData.Features.LegacyPhotos;

public sealed record LegacyCandidate(long ProductId, string? MCode, string? ItemCode);

public sealed record AmbiguousPhoto(string File, IReadOnlyList<LegacyCandidate> Candidates);

public sealed record LegacyScanResponse(
    string Token,
    string Folder,
    int TotalFiles,
    int Matched,
    int AlreadyLinked,
    IReadOnlyList<AmbiguousPhoto> Ambiguous,
    IReadOnlyList<string> Unmatched);

public sealed record LegacyFailure(string File, string Reason);

public sealed record LegacyJobStatus(string Token, string State, int Total, int Processed, int Linked, int Skipped, IReadOnlyList<LegacyFailure> Failed);

public sealed class FolderNotAllowedException : Exception;

/// <param name="Kind">"order" for an order sheet photo (…_MPD_1.jpg), "sample" for a sample photo (…_1.jpg).</param>
internal sealed record PlannedPhoto(string FullPath, string RelativeName, long ProductId, string Kind);

internal sealed record LegacyPlan(string Token, long UserId, IReadOnlyList<PlannedPhoto> Photos);

internal sealed record LegacyScan(
    string Folder,
    int Total,
    int AlreadyLinked,
    LegacyPlan Plan,
    IReadOnlyList<AmbiguousPhoto> Ambiguous,
    IReadOnlyList<string> Unmatched);

/// <summary>
/// Matches image files downloaded from the old Google Drive to items and copies them into photo storage.
/// A file matches by exact name with the item's "Lệnh Sample/SX" or "Lệnh SX (PDF)" value
/// (e.g. AS-WL-095_MPD_1.jpg), otherwise by the Item Code in its name ("AS-WL-095_1.jpg",
/// "AS-WL-095_MPD_1 (1).jpg"). Order sheet photos (…_MPD_…, …_LSX_…) become the item's order photo
/// and the others its sample photo, when the item has none yet; any further one is kept as an
/// extra ("legacy") photo. Files matching several items are reported and never linked automatically.
/// </summary>
public sealed partial class LegacyPhotoService(
    NpgsqlDataSource dataSource,
    IMemoryCache cache,
    IOptions<PhotoOptions> options,
    LegacyPhotoQueue queue)
{
    private static readonly HashSet<string> ImageExtensions = new(StringComparer.OrdinalIgnoreCase) { ".jpg", ".jpeg", ".jfif", ".png", ".webp" };
    private const int ListedLimit = 500;

    public async Task<LegacyScanResponse> ScanAsync(string folder, long userId, CancellationToken cancellationToken)
    {
        var scan = await PlanAsync(folder, userId, linkAmbiguousToAll: false, cancellationToken);
        var token = Convert.ToHexString(RandomNumberGenerator.GetBytes(16)).ToLowerInvariant();
        cache.Set(PlanKey(token), scan.Plan with { Token = token }, TimeSpan.FromMinutes(30));
        return new LegacyScanResponse(token, scan.Folder, scan.Total, scan.Plan.Photos.Count, scan.AlreadyLinked,
            scan.Ambiguous.Take(ListedLimit).ToList(), scan.Unmatched.Take(ListedLimit).ToList());
    }

    /// <summary>
    /// Match every image under <paramref name="folder"/> to items. With <paramref name="linkAmbiguousToAll"/>,
    /// a file whose name fits several items (rows repeated in the old sheet) is linked to each of them.
    /// </summary>
    internal async Task<LegacyScan> PlanAsync(string folder, long userId, bool linkAmbiguousToAll, CancellationToken cancellationToken)
    {
        var root = options.Value.ImportRoot;
        if (string.IsNullOrWhiteSpace(root))
        {
            throw new FolderNotAllowedException();
        }

        var fullRoot = Path.TrimEndingDirectorySeparator(Path.GetFullPath(root));
        var fullFolder = Path.TrimEndingDirectorySeparator(Path.GetFullPath(Path.IsPathRooted(folder) ? folder : Path.Combine(fullRoot, folder)));
        if (!fullFolder.Equals(fullRoot, StringComparison.OrdinalIgnoreCase)
            && !fullFolder.StartsWith(fullRoot + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase))
        {
            throw new FolderNotAllowedException();
        }

        if (!Directory.Exists(fullFolder))
        {
            throw new DirectoryNotFoundException(fullFolder);
        }

        await using var connection = await dataSource.OpenConnectionAsync(cancellationToken);
        var products = (await connection.QueryAsync<(long Id, string? MCode, string? ItemCode, string? SampleOrderRef, string? ProductionOrderRef)>(new CommandDefinition(
            "select id, m_code, item_code, sample_order_ref, production_order_ref from products where deleted_at is null",
            cancellationToken: cancellationToken))).ToList();
        var byReference = new Dictionary<string, List<long>>(StringComparer.OrdinalIgnoreCase);
        var byItemCode = new Dictionary<string, List<long>>(StringComparer.OrdinalIgnoreCase);
        foreach (var product in products)
        {
            Add(byReference, product.SampleOrderRef, product.Id);
            Add(byReference, product.ProductionOrderRef, product.Id);
            Add(byItemCode, product.ItemCode, product.Id);
        }

        var linked = (await connection.QueryAsync<(long ProductId, string Name)>(new CommandDefinition(
                "select product_id, original_file_name from product_photos where original_file_name is not null",
                cancellationToken: cancellationToken)))
            .Select(row => $"{row.ProductId}:{row.Name.ToLowerInvariant()}")
            .ToHashSet(StringComparer.Ordinal);
        var productInfo = products.ToDictionary(product => product.Id);

        var plan = new List<PlannedPhoto>();
        var ambiguous = new List<AmbiguousPhoto>();
        var unmatched = new List<string>();
        var alreadyLinked = 0;
        var total = 0;
        foreach (var path in Directory.EnumerateFiles(fullFolder, "*", SearchOption.AllDirectories))
        {
            cancellationToken.ThrowIfCancellationRequested();
            if (!ImageExtensions.Contains(Path.GetExtension(path)))
            {
                continue;
            }

            total++;
            var fileName = Path.GetFileName(path);
            var relativeName = Path.GetRelativePath(fullFolder, path).Replace('\\', '/');
            var cleanName = CopySuffix().Replace(Path.GetFileNameWithoutExtension(fileName), "") + Path.GetExtension(fileName);
            var byName = byReference.GetValueOrDefault(fileName) ?? byReference.GetValueOrDefault(cleanName);
            var candidates = byName
                ?? byItemCode.GetValueOrDefault(DriveSuffix().Replace(Path.GetFileNameWithoutExtension(cleanName), ""))
                ?? [];
            var kind = byName is not null || OrderSheet().IsMatch(cleanName) ? "order" : "sample";
            var distinct = candidates.Distinct().ToList();
            switch (distinct.Count)
            {
                case 0:
                    unmatched.Add(relativeName);
                    break;
                case 1 when linked.Contains($"{distinct[0]}:{relativeName.ToLowerInvariant()}"):
                    alreadyLinked++;
                    break;
                case 1:
                    plan.Add(new PlannedPhoto(path, relativeName, distinct[0], kind));
                    break;
                default:
                    ambiguous.Add(new AmbiguousPhoto(relativeName, distinct
                        .Select(id => new LegacyCandidate(id, productInfo[id].MCode, productInfo[id].ItemCode)).ToList()));
                    if (linkAmbiguousToAll)
                    {
                        plan.AddRange(distinct
                            .Where(id => !linked.Contains($"{id}:{relativeName.ToLowerInvariant()}"))
                            .Select(id => new PlannedPhoto(path, relativeName, id, kind)));
                    }

                    break;
            }
        }

        // The plain file goes before its download copies ("…_1.jpg" before "…_1(1).jpg"), so it
        // takes the item's order or sample slot and the copies become extra photos.
        var ordered = plan
            .OrderBy(photo => CopySuffix().IsMatch(Path.GetFileNameWithoutExtension(photo.RelativeName)))
            .ThenBy(photo => photo.RelativeName, StringComparer.OrdinalIgnoreCase)
            .ToList();
        return new LegacyScan(fullFolder, total, alreadyLinked, new LegacyPlan("", userId, ordered), ambiguous, unmatched);
    }

    /// <summary>Queue the scanned plan for linking; returns null when the scan expired.</summary>
    public LegacyJobStatus? Start(string token, long userId)
    {
        if (!cache.TryGetValue(PlanKey(token), out LegacyPlan? plan) || plan is null || plan.UserId != userId)
        {
            return null;
        }

        cache.Remove(PlanKey(token));
        return queue.Enqueue(plan);
    }

    public LegacyJobStatus? Status(string token) => queue.Status(token);

    private static string PlanKey(string token) => $"legacy-photos:{token}";

    private static void Add(Dictionary<string, List<long>> index, string? key, long id)
    {
        if (string.IsNullOrWhiteSpace(key))
        {
            return;
        }

        if (!index.TryGetValue(key.Trim(), out var list))
        {
            index[key.Trim()] = list = [];
        }

        list.Add(id);
    }

    /// <summary>"AS-WL-095_MPD_1" or "AS-WL-095_1" -> "AS-WL-095".</summary>
    [GeneratedRegex("(_(MPD|LSX))?(_\\d+)?$", RegexOptions.IgnoreCase)]
    private static partial Regex DriveSuffix();

    /// <summary>The " (1)" a download adds to a repeated file name.</summary>
    [GeneratedRegex("\\s*\\(\\d+\\)$")]
    private static partial Regex CopySuffix();

    [GeneratedRegex("_(MPD|LSX)(_\\d+)?\\.[a-z]+$", RegexOptions.IgnoreCase)]
    private static partial Regex OrderSheet();
}

/// <summary>Runs linking jobs one at a time in the background and keeps their progress.</summary>
public sealed class LegacyPhotoQueue(IServiceScopeFactory scopes, ILogger<LegacyPhotoQueue> logger) : BackgroundService
{
    private const int FailuresKept = 200;
    private readonly Channel<LegacyPlan> _channel = Channel.CreateUnbounded<LegacyPlan>();
    private readonly ConcurrentDictionary<string, JobProgress> _jobs = new(StringComparer.Ordinal);

    internal LegacyJobStatus Enqueue(LegacyPlan plan)
    {
        var progress = new JobProgress(plan.Token, plan.Photos.Count);
        _jobs[plan.Token] = progress;
        _channel.Writer.TryWrite(plan);
        return progress.Snapshot();
    }

    public LegacyJobStatus? Status(string token) => _jobs.TryGetValue(token, out var progress) ? progress.Snapshot() : null;

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        await foreach (var plan in _channel.Reader.ReadAllAsync(stoppingToken))
        {
            var progress = _jobs[plan.Token];
            progress.State = "running";
            try
            {
                await RunAsync(plan, progress, parallelism: 1, stoppingToken);
                progress.State = "done";
            }
            catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
            {
                progress.State = "stopped";
                return;
            }
            catch (Exception exception)
            {
                logger.LogError(exception, "Linking legacy photos failed");
                progress.State = "failed";
            }
        }
    }

    /// <summary>Link a plan right away (the server console's <c>link-legacy-photos</c>), reporting progress.</summary>
    internal async Task<LegacyJobStatus> RunNowAsync(LegacyPlan plan, int parallelism, Action<LegacyJobStatus> report, CancellationToken cancellationToken)
    {
        var progress = new JobProgress(plan.Token, plan.Photos.Count) { State = "running" };
        using var timer = new Timer(_ => report(progress.Snapshot()), null, TimeSpan.FromSeconds(10), TimeSpan.FromSeconds(10));
        await RunAsync(plan, progress, parallelism, cancellationToken);
        progress.State = "done";
        return progress.Snapshot();
    }

    private async Task RunAsync(LegacyPlan plan, JobProgress progress, int parallelism, CancellationToken cancellationToken)
    {
        await using var scope = scopes.CreateAsyncScope();
        var dataSource = scope.ServiceProvider.GetRequiredService<NpgsqlDataSource>();
        var storage = scope.ServiceProvider.GetRequiredService<PhotoStorage>();

        // One item's photos are handled in order by one worker, so two of them never race for
        // the same order or sample slot; different items run side by side.
        var byProduct = plan.Photos.GroupBy(photo => photo.ProductId).ToList();
        await Parallel.ForEachAsync(
            byProduct,
            new ParallelOptions { MaxDegreeOfParallelism = Math.Max(1, parallelism), CancellationToken = cancellationToken },
            async (photos, token) =>
            {
                await using var connection = await dataSource.OpenConnectionAsync(token);
                foreach (var photo in photos)
                {
                    await LinkAsync(connection, storage, plan, photo, progress, token);
                }
            });

        await using var auditConnection = await dataSource.OpenConnectionAsync(cancellationToken);
        await Audit.WriteAsync(auditConnection, null, plan.UserId, "photo.linked", "legacy_photos", null,
            new { total = plan.Photos.Count, linked = progress.Linked, skipped = progress.Skipped, failed = progress.FailedCount }, cancellationToken);
    }

    private static async Task LinkAsync(
        NpgsqlConnection connection,
        PhotoStorage storage,
        LegacyPlan plan,
        PlannedPhoto photo,
        JobProgress progress,
        CancellationToken cancellationToken)
    {
        try
        {
            var bytes = await File.ReadAllBytesAsync(photo.FullPath, cancellationToken);
            var sha256 = Convert.ToHexString(SHA256.HashData(bytes)).ToLowerInvariant();
            // The same picture already on the item (any kind) is not stored twice.
            var exists = await connection.ExecuteScalarAsync<bool>(new CommandDefinition(
                "select exists (select 1 from product_photos where product_id = @ProductId and sha256 = @sha256)",
                new { photo.ProductId, sha256 },
                cancellationToken: cancellationToken));
            if (exists)
            {
                Interlocked.Increment(ref progress.Skipped);
                return;
            }

            // Fill the item's empty order or sample slot; otherwise keep it as an extra photo.
            var slotTaken = await connection.ExecuteScalarAsync<bool>(new CommandDefinition(
                "select exists (select 1 from product_photos where product_id = @ProductId and kind = @Kind and is_current)",
                new { photo.ProductId, photo.Kind },
                cancellationToken: cancellationToken));
            var kind = slotTaken ? "legacy" : photo.Kind;
            var stored = await storage.SaveAsync(bytes, photo.ProductId, kind, cancellationToken);
            var inserted = await connection.ExecuteAsync(new CommandDefinition(
                """
                insert into product_photos (product_id, kind, relative_path, original_file_name, content_type, byte_size, width, height, sha256, created_by)
                values (@ProductId, @kind, @RelativePath, @RelativeName, @ContentType, @ByteSize, @Width, @Height, @Sha256, @UserId)
                on conflict do nothing
                """,
                new { photo.ProductId, kind, stored.RelativePath, photo.RelativeName, stored.ContentType, stored.ByteSize, stored.Width, stored.Height, stored.Sha256, plan.UserId },
                cancellationToken: cancellationToken));
            if (inserted == 0)
            {
                storage.Delete(stored);
                Interlocked.Increment(ref progress.Skipped);
                return;
            }

            Interlocked.Increment(ref progress.Linked);
        }
        catch (Exception exception) when (exception is UnsupportedImageException or IOException or UnauthorizedAccessException)
        {
            progress.AddFailure(new LegacyFailure(photo.RelativeName, exception is UnsupportedImageException ? "Ảnh không đọc được" : "Không đọc được file"));
        }
        finally
        {
            Interlocked.Increment(ref progress.Processed);
        }
    }

    internal sealed class JobProgress(string token, int total)
    {
        private readonly ConcurrentQueue<LegacyFailure> _failures = new();
        public volatile string State = "queued";
        public int Processed;
        public int Linked;
        public int Skipped;
        public int FailedCount;

        public void AddFailure(LegacyFailure failure)
        {
            if (Interlocked.Increment(ref FailedCount) <= FailuresKept)
            {
                _failures.Enqueue(failure);
            }
        }

        public LegacyJobStatus Snapshot() => new(token, State, total, Processed, Linked, Skipped, _failures.ToList());
    }
}
