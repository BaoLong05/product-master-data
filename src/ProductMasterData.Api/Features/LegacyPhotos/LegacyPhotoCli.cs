using Dapper;
using Npgsql;

namespace ProductMasterData.Features.LegacyPhotos;

/// <summary>
/// <c>link-legacy-photos &lt;folder&gt; &lt;userName&gt; [report.txt]</c>: the "Ảnh cũ" page for the server console.
/// Links every downloaded Drive photo under the folder (inside Photos:ImportRoot) to its items, several
/// at a time, and writes the files that fit no item to the report file.
/// </summary>
public static class LegacyPhotoCli
{
    public static async Task<int> RunAsync(IServiceProvider services, string[] args)
    {
        if (args.Length < 3)
        {
            Console.Error.WriteLine("Usage: link-legacy-photos <folder> <userName> [report.txt]");
            return 2;
        }

        var dataSource = services.GetRequiredService<NpgsqlDataSource>();
        long? userId;
        await using (var connection = await dataSource.OpenConnectionAsync())
        {
            userId = await connection.ExecuteScalarAsync<long?>(
                "select id from users where lower(user_name) = lower(@userName) and role = 'admin' and is_active", new { userName = args[2] });
        }

        if (userId is null)
        {
            Console.Error.WriteLine($"No active admin account named '{args[2]}'.");
            return 2;
        }

        var service = services.GetRequiredService<LegacyPhotoService>();
        LegacyScan scan;
        try
        {
            scan = await service.PlanAsync(args[1], userId.Value, linkAmbiguousToAll: true, CancellationToken.None);
        }
        catch (FolderNotAllowedException)
        {
            Console.Error.WriteLine("The folder must be inside Photos:ImportRoot.");
            return 2;
        }
        catch (DirectoryNotFoundException)
        {
            Console.Error.WriteLine($"Folder not found: {args[1]}");
            return 2;
        }

        Console.WriteLine($"Images: {scan.Total}, to link: {scan.Plan.Photos.Count}, already linked: {scan.AlreadyLinked}, " +
                          $"fitting several items (linked to each): {scan.Ambiguous.Count}, fitting no item: {scan.Unmatched.Count}");
        if (args.Length > 3)
        {
            await File.WriteAllLinesAsync(args[3], scan.Unmatched);
            Console.WriteLine($"Files fitting no item: {args[3]}");
        }

        var queue = services.GetRequiredService<LegacyPhotoQueue>();
        var parallelism = Math.Clamp(Environment.ProcessorCount - 1, 1, 6);
        var started = DateTime.UtcNow;
        var result = await queue.RunNowAsync(scan.Plan, parallelism, status =>
        {
            var elapsed = DateTime.UtcNow - started;
            var left = status.Processed == 0 ? TimeSpan.Zero : elapsed / status.Processed * (status.Total - status.Processed);
            Console.WriteLine($"  {status.Processed}/{status.Total} (linked {status.Linked}, skipped {status.Skipped}, failed {status.Failed.Count}) - about {left:h\\:mm} left");
        }, CancellationToken.None);

        Console.WriteLine($"Done: linked {result.Linked}, skipped {result.Skipped} (already there), failed {result.Failed.Count}.");
        foreach (var failure in result.Failed.Take(20))
        {
            Console.WriteLine($"  failed: {failure.File} - {failure.Reason}");
        }

        return 0;
    }
}
