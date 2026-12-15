using System.Security.Cryptography;
using System.Text.Json;
using Dapper;
using Microsoft.Extensions.Caching.Memory;
using Microsoft.Extensions.Options;
using Npgsql;
using NpgsqlTypes;
using ProductMasterData.Common;
using ProductMasterData.Features.Catalogs;

namespace ProductMasterData.Features.Imports;

public sealed record ImportPreviewResponse(
    string Token,
    string FileName,
    string Worksheet,
    int TotalRows,
    int SkippedPlaceholderRows,
    int DuplicateMCodeRows,
    int NewCustomers,
    int InvalidValueCount,
    IReadOnlyList<ImportIssue> Issues,
    bool AlreadyImported);

public sealed record ImportResultResponse(long ImportId, int RowsInserted, int DuplicateMCodes, int InvalidValues);

public sealed record ImportSummaryResponse(long ImportId, string FileName, DateTimeOffset CreatedAt, string? CreatedByName, int RowsInserted, int DuplicateMCodes, int InvalidValues);

public sealed class ImportRejectedException(string code) : Exception(code)
{
    public string Code { get; } = code;
}

/// <summary>Parsed workbook kept in memory between preview and commit, so the file is uploaded only once.</summary>
public sealed record PreparedImport(string FileName, string Sha256, string Worksheet, List<ImportedRow> Rows, List<ImportIssue> Issues, long PreparedBy);

public sealed class ImportService(NpgsqlDataSource dataSource, IMemoryCache cache, IOptions<ImportOptions> options)
{
    private const int IssuesShown = 300;
    private static readonly TimeSpan PreviewLifetime = TimeSpan.FromMinutes(30);

    public async Task<ImportPreviewResponse> PreviewAsync(Stream upload, string fileName, long userId, CancellationToken cancellationToken)
    {
        using var buffer = new MemoryStream();
        await upload.CopyToAsync(buffer, cancellationToken);
        var sha256 = Convert.ToHexString(SHA256.HashData(buffer.GetBuffer().AsSpan(0, (int)buffer.Length))).ToLowerInvariant();
        buffer.Position = 0;

        var sheet = WorkbookReader.Read(buffer, LegacySheetMapper.SheetName, options.Value.MaxRows, cancellationToken);
        var missing = LegacySheetMapper.MissingHeaders(sheet);
        if (missing.Count == Products.ProductFields.All.Count || missing.Contains("M.CODE"))
        {
            throw new InvalidWorkbookException("Sheet DATA has none of the expected column headers.");
        }

        var (rows, issues, skipped) = LegacySheetMapper.Map(sheet);
        foreach (var header in missing)
        {
            issues.Insert(0, new ImportIssue(1, header, "", Ui.T("server.missingColumn")));
        }

        await using var connection = await dataSource.OpenConnectionAsync(cancellationToken);
        var alreadyImported = await connection.ExecuteScalarAsync<bool>(new CommandDefinition(
            "select exists (select 1 from imports where sha256 = @sha256)", new { sha256 }, cancellationToken: cancellationToken));
        var duplicates = await MarkDuplicatesAsync(connection, null, rows, cancellationToken);
        var names = rows.Select(row => row.CustomerName).OfType<string>().Distinct(StringComparer.OrdinalIgnoreCase).ToArray();
        var existingCustomers = await connection.ExecuteScalarAsync<int>(new CommandDefinition(
            "select count(*) from customers where lower(name) = any(@names)",
            new { names = names.Select(name => name.ToLowerInvariant()).ToArray() },
            cancellationToken: cancellationToken));

        var token = Convert.ToHexString(RandomNumberGenerator.GetBytes(16)).ToLowerInvariant();
        var safeName = Path.GetFileName(fileName);
        cache.Set(CacheKey(token), new PreparedImport(safeName, sha256, sheet.Name, rows, issues, userId), PreviewLifetime);

        return new ImportPreviewResponse(token, safeName, sheet.Name, rows.Count, skipped, duplicates, names.Length - existingCustomers,
            issues.Count, issues.Take(IssuesShown).ToList(), alreadyImported);
    }

    public async Task<IResult> CommitAsync(string token, long userId, CancellationToken cancellationToken)
    {
        try
        {
            return Results.Ok(await CommitPreparedAsync(token, userId, cancellationToken));
        }
        catch (ImportRejectedException exception) when (exception.Code == "import_expired")
        {
            return ApiErrors.Problem(StatusCodes.Status410Gone, exception.Code);
        }
        catch (ImportRejectedException exception)
        {
            return ApiErrors.Conflict(exception.Code);
        }
    }

    public async Task<ImportResultResponse> CommitPreparedAsync(string token, long userId, CancellationToken cancellationToken)
    {
        if (!cache.TryGetValue(CacheKey(token), out PreparedImport? prepared) || prepared is null || prepared.PreparedBy != userId)
        {
            throw new ImportRejectedException("import_expired");
        }

        await using var connection = await dataSource.OpenConnectionAsync(cancellationToken);
        await using var transaction = await connection.BeginTransactionAsync(cancellationToken);
        // One import at a time keeps duplicate detection and counters consistent.
        await connection.ExecuteAsync(new CommandDefinition("select pg_advisory_xact_lock(7301202614)", transaction: transaction, cancellationToken: cancellationToken));
        if (await connection.ExecuteScalarAsync<bool>(new CommandDefinition(
                "select exists (select 1 from imports where sha256 = @Sha256)", prepared, transaction, cancellationToken: cancellationToken)))
        {
            throw new ImportRejectedException("already_imported");
        }

        var duplicates = await MarkDuplicatesAsync(connection, transaction, prepared.Rows, cancellationToken);
        var importId = await connection.ExecuteScalarAsync<long>(new CommandDefinition(
            """
            insert into imports (file_name, sha256, worksheet, rows_inserted, duplicate_m_codes, invalid_values, created_by)
            values (@FileName, @Sha256, @Worksheet, @rows, @duplicates, @invalid, @userId) returning id
            """,
            new { prepared.FileName, prepared.Sha256, prepared.Worksheet, rows = prepared.Rows.Count, duplicates, invalid = prepared.Issues.Count, userId },
            transaction,
            cancellationToken: cancellationToken));

        var customers = await EnsureCustomersAsync(connection, transaction, prepared.Rows, cancellationToken);
        await CopyRowsAsync(connection, prepared.Rows, customers, importId, userId, cancellationToken);
        await Audit.WriteAsync(connection, transaction, userId, "import.committed", "import", importId,
            new { prepared.FileName, rows = prepared.Rows.Count, duplicates }, cancellationToken);
        await transaction.CommitAsync(cancellationToken);
        cache.Remove(CacheKey(token));
        return new ImportResultResponse(importId, prepared.Rows.Count, duplicates, prepared.Issues.Count);
    }

    public async Task<IReadOnlyList<ImportSummaryResponse>> ListAsync(CancellationToken cancellationToken)
    {
        await using var connection = await dataSource.OpenConnectionAsync(cancellationToken);
        var rows = await connection.QueryAsync<(long Id, string FileName, DateTime CreatedAt, string? CreatedByName, int RowsInserted, int DuplicateMCodes, int InvalidValues)>(new CommandDefinition(
            """
            select i.id, i.file_name, i.created_at, u.display_name, i.rows_inserted, i.duplicate_m_codes, i.invalid_values
            from imports i left join users u on u.id = i.created_by order by i.created_at desc
            """,
            cancellationToken: cancellationToken));
        return rows.Select(row => new ImportSummaryResponse(row.Id, row.FileName, DateTime.SpecifyKind(row.CreatedAt, DateTimeKind.Utc), row.CreatedByName, row.RowsInserted, row.DuplicateMCodes, row.InvalidValues)).ToList();
    }

    private static string CacheKey(string token) => $"import:{token}";

    /// <summary>
    /// Flag rows whose M.CODE repeats inside the file or already exists in the database.
    /// They are still imported, labelled for review (owner's decision).
    /// </summary>
    private static async Task<int> MarkDuplicatesAsync(NpgsqlConnection connection, NpgsqlTransaction? transaction, List<ImportedRow> rows, CancellationToken cancellationToken)
    {
        var codes = rows.Select(row => row.MCode).OfType<string>().ToArray();
        var existing = (await connection.QueryAsync<string>(new CommandDefinition(
            "select distinct m_code from products where m_code = any(@codes)", new { codes }, transaction, cancellationToken: cancellationToken))).ToHashSet(StringComparer.Ordinal);
        var repeated = codes.GroupBy(code => code, StringComparer.Ordinal).Where(group => group.Count() > 1).Select(group => group.Key).ToHashSet(StringComparer.Ordinal);
        var count = 0;
        foreach (var row in rows)
        {
            row.MCodeDuplicate = row.MCode is { } code && (repeated.Contains(code) || existing.Contains(code));
            if (row.MCodeDuplicate)
            {
                count++;
            }
        }

        return count;
    }

    /// <summary>Create catalog customers for new company names; prefix = the most used Item Code prefix of that customer.</summary>
    private static async Task<Dictionary<string, long>> EnsureCustomersAsync(NpgsqlConnection connection, NpgsqlTransaction transaction, List<ImportedRow> rows, CancellationToken cancellationToken)
    {
        var candidates = rows
            .Where(row => row.CustomerName is not null)
            .GroupBy(row => row.CustomerName!, StringComparer.OrdinalIgnoreCase)
            .Select(group =>
            {
                var name = group.Key;
                var prefix = group.Select(row => row.ItemCode?.Split('-')[0].ToUpperInvariant())
                    .Where(CustomerNaming.IsValidPrefix)
                    .GroupBy(value => value).OrderByDescending(values => values.Count()).Select(values => values.Key).FirstOrDefault()
                    ?? CustomerNaming.SuggestPrefix(name);
                var letter = group.Select(row => row.CustomerLetter?.Trim().ToUpperInvariant())
                    .Where(value => value is { Length: > 0 and <= 2 })
                    .GroupBy(value => value).OrderByDescending(values => values.Count()).Select(values => values.Key).FirstOrDefault()
                    ?? CustomerNaming.Letter(name);
                return new { name, prefix, letter };
            })
            .ToList();

        await connection.ExecuteAsync(new CommandDefinition(
            """
            insert into customers (name, code_prefix, letter)
            select * from unnest(@names, @prefixes, @letters)
            on conflict (lower(name)) do nothing
            """,
            new
            {
                names = candidates.Select(item => item.name).ToArray(),
                prefixes = candidates.Select(item => item.prefix).ToArray(),
                letters = candidates.Select(item => item.letter).ToArray(),
            },
            transaction,
            cancellationToken: cancellationToken));

        var map = (await connection.QueryAsync<(long Id, string Name)>(new CommandDefinition(
                "select id, name from customers where lower(name) = any(@names)",
                new { names = candidates.Select(item => item.name.ToLowerInvariant()).ToArray() },
                transaction,
                cancellationToken: cancellationToken)))
            .ToDictionary(row => row.Name, row => row.Id, StringComparer.OrdinalIgnoreCase);
        return map;
    }

    private async Task CopyRowsAsync(NpgsqlConnection connection, List<ImportedRow> rows, Dictionary<string, long> customers, long importId, long userId, CancellationToken cancellationToken)
    {
        await using var writer = await connection.BeginBinaryImportAsync(
            """
            copy products (
                entered_at, customer_id, customer_name, customer_letter, item_name, m_code, m_code_legacy_duplicate, item_code,
                product_type, status, approved, sample_order_ref, old_region, sample_saved_date, po, production_order_ref, note,
                printed_at_text, disc_name, soi, maso, denier, region, quantity, legacy_pic_url, internal_item, request,
                legacy_import_id, legacy_row, legacy_source, created_by, updated_by)
            from stdin (format binary)
            """,
            cancellationToken);
        foreach (var row in rows)
        {
            await writer.StartRowAsync(cancellationToken);
            await WriteNullableAsync(writer, row.EnteredAt?.UtcDateTime, NpgsqlDbType.TimestampTz, cancellationToken);
            await WriteNullableAsync(writer, row.CustomerName is { } name && customers.TryGetValue(name, out var customerId) ? customerId : (long?)null, NpgsqlDbType.Bigint, cancellationToken);
            await WriteTextAsync(writer, row.CustomerName, cancellationToken);
            await WriteTextAsync(writer, row.CustomerLetter, cancellationToken);
            await WriteTextAsync(writer, row.ItemName, cancellationToken);
            await WriteTextAsync(writer, row.MCode, cancellationToken);
            await writer.WriteAsync(row.MCodeDuplicate, NpgsqlDbType.Boolean, cancellationToken);
            await WriteTextAsync(writer, row.ItemCode, cancellationToken);
            await WriteTextAsync(writer, row.ProductType, cancellationToken);
            await WriteTextAsync(writer, row.Status, cancellationToken);
            await WriteNullableAsync(writer, row.Approved, NpgsqlDbType.Boolean, cancellationToken);
            await WriteTextAsync(writer, row.SampleOrderRef, cancellationToken);
            await WriteTextAsync(writer, row.OldRegion, cancellationToken);
            await WriteNullableAsync(writer, row.SampleSavedDate, NpgsqlDbType.Date, cancellationToken);
            await WriteTextAsync(writer, row.Po, cancellationToken);
            await WriteTextAsync(writer, row.ProductionOrderRef, cancellationToken);
            await WriteTextAsync(writer, row.Note, cancellationToken);
            await WriteTextAsync(writer, row.PrintedAtText, cancellationToken);
            await WriteTextAsync(writer, row.DiscName, cancellationToken);
            await WriteTextAsync(writer, row.Soi, cancellationToken);
            await WriteTextAsync(writer, row.Maso, cancellationToken);
            await WriteTextAsync(writer, row.Denier, cancellationToken);
            await WriteTextAsync(writer, row.Region, cancellationToken);
            await WriteNullableAsync(writer, row.Quantity, NpgsqlDbType.Integer, cancellationToken);
            await WriteTextAsync(writer, row.LegacyPicUrl, cancellationToken);
            await WriteTextAsync(writer, row.InternalItem, cancellationToken);
            await WriteTextAsync(writer, row.Request, cancellationToken);
            await writer.WriteAsync(importId, NpgsqlDbType.Bigint, cancellationToken);
            await writer.WriteAsync(row.RowNumber, NpgsqlDbType.Integer, cancellationToken);
            await writer.WriteAsync(JsonSerializer.Serialize(row.Source), NpgsqlDbType.Jsonb, cancellationToken);
            await writer.WriteAsync(userId, NpgsqlDbType.Bigint, cancellationToken);
            await writer.WriteAsync(userId, NpgsqlDbType.Bigint, cancellationToken);
        }

        await writer.CompleteAsync(cancellationToken);
    }

    private static Task WriteTextAsync(NpgsqlBinaryImporter writer, string? value, CancellationToken cancellationToken) =>
        value is null ? writer.WriteNullAsync(cancellationToken) : writer.WriteAsync(value, NpgsqlDbType.Text, cancellationToken);

    private static Task WriteNullableAsync<T>(NpgsqlBinaryImporter writer, T? value, NpgsqlDbType type, CancellationToken cancellationToken)
        where T : struct =>
        value is { } actual ? writer.WriteAsync(actual, type, cancellationToken) : writer.WriteNullAsync(cancellationToken);
}
