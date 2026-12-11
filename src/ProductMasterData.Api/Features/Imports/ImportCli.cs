using Dapper;
using Npgsql;

namespace ProductMasterData.Features.Imports;

/// <summary>
/// <c>import-excel &lt;path.xlsx&gt; &lt;userName&gt;</c>: the same preview + commit as the Nhập Excel page,
/// for the server console. The import is recorded under the given (admin) account.
/// </summary>
public static class ImportCli
{
    public static async Task<int> RunAsync(IServiceProvider services, string[] args)
    {
        if (args.Length < 3 || !File.Exists(args[1]))
        {
            Console.Error.WriteLine("Usage: import-excel <path.xlsx> <userName>");
            return 2;
        }

        var dataSource = services.GetRequiredService<NpgsqlDataSource>();
        await using var connection = await dataSource.OpenConnectionAsync();
        var userId = await connection.ExecuteScalarAsync<long?>(
            "select id from users where lower(user_name) = lower(@userName) and role = 'admin' and is_active", new { userName = args[2] });
        if (userId is null)
        {
            Console.Error.WriteLine($"No active admin account named '{args[2]}'.");
            return 2;
        }

        var service = services.GetRequiredService<ImportService>();
        ImportPreviewResponse preview;
        await using (var file = File.OpenRead(args[1]))
        {
            preview = await service.PreviewAsync(file, Path.GetFileName(args[1]), userId.Value, CancellationToken.None);
        }

        Console.WriteLine($"Rows: {preview.TotalRows}, skipped empty rows: {preview.SkippedPlaceholderRows}, duplicate M.CODE rows: {preview.DuplicateMCodeRows}, new customers: {preview.NewCustomers}, invalid cells: {preview.InvalidValueCount}");
        if (preview.AlreadyImported)
        {
            Console.WriteLine("This file was already imported; nothing to do.");
            return 0;
        }

        var result = await service.CommitPreparedAsync(preview.Token, userId.Value, CancellationToken.None);
        Console.WriteLine($"Imported {result.RowsInserted} rows (import #{result.ImportId}).");
        return 0;
    }
}
