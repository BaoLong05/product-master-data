using System.Data.Common;
using System.Globalization;
using Dapper;

namespace ProductMasterData.Features.Products;

/// <summary>
/// Issues generated codes:
/// M.CODE  <c>{prefix}-TMP-{ddMMyy}-{NN}</c> (NN counts per prefix and day; <c>TMP-{ddMMyy}-{NN}</c> without a customer),
/// Item Code <c>{prefix}-{typeCode}-{NNN}</c> (NNN counts per prefix and type).
/// Numbers come from <c>code_counters</c> inside the caller's transaction; the counter never goes below the
/// highest number already present in <c>products</c>, so imported codes are never reissued. Concurrent
/// requests for the same key wait on the counter row, so two items never receive the same number.
/// </summary>
public static class CodeGenerator
{
    private static readonly TimeZoneInfo LocalZone = FindZone();

    public static string LocalDateStamp(DateTimeOffset now) =>
        TimeZoneInfo.ConvertTime(now, LocalZone).ToString("ddMMyy", CultureInfo.InvariantCulture);

    public static string MCodeBase(string? prefix, DateTimeOffset now) =>
        string.IsNullOrEmpty(prefix) ? $"TMP-{LocalDateStamp(now)}" : $"{prefix}-TMP-{LocalDateStamp(now)}";

    public static string ItemCodeBase(string prefix, string typeCode) => $"{prefix}-{typeCode}";

    public static string Format(string codeBase, int number, int digits) =>
        $"{codeBase}-{number.ToString(new string('0', digits), CultureInfo.InvariantCulture)}";

    /// <summary>Reserve the next number for a code base, e.g. "AS-WL" -> 96.</summary>
    public static Task<int> NextAsync(DbConnection connection, DbTransaction transaction, string codeBase, string column, CancellationToken cancellationToken) =>
        connection.ExecuteScalarAsync<int>(new CommandDefinition(
            $$"""
            with existing as (
                select coalesce(max(substring({{column}} from length(@codeBase) + 2)::int), 0) as highest
                from products
                where {{column}} like @likePattern escape '\'
                  and substring({{column}} from length(@codeBase) + 2) ~ '^[0-9]{1,9}$'
            )
            insert into code_counters as c (key, last_value)
            select @key, highest + 1 from existing
            on conflict (key) do update
                set last_value = greatest(c.last_value, (select highest from existing)) + 1
            returning last_value
            """,
            new
            {
                codeBase,
                key = $"{column}:{codeBase}",
                likePattern = Common.TextUtil.EscapeLike(codeBase) + "-%",
            },
            transaction,
            cancellationToken: cancellationToken));

    /// <summary>The next number without reserving it, for showing the code before saving.</summary>
    public static Task<int> PeekAsync(DbConnection connection, string codeBase, string column, CancellationToken cancellationToken) =>
        connection.ExecuteScalarAsync<int>(new CommandDefinition(
            $$"""
            select greatest(
                coalesce((select last_value from code_counters where key = @key), 0),
                coalesce((
                    select max(substring({{column}} from length(@codeBase) + 2)::int)
                    from products
                    where {{column}} like @likePattern escape '\'
                      and substring({{column}} from length(@codeBase) + 2) ~ '^[0-9]{1,9}$'
                ), 0)) + 1
            """,
            new
            {
                codeBase,
                key = $"{column}:{codeBase}",
                likePattern = Common.TextUtil.EscapeLike(codeBase) + "-%",
            },
            cancellationToken: cancellationToken));

    private static TimeZoneInfo FindZone()
    {
        // IANA id on Linux, Windows id on Windows; Vietnam is UTC+7 without daylight saving.
        foreach (var id in new[] { "Asia/Ho_Chi_Minh", "Asia/Bangkok", "SE Asia Standard Time" })
        {
            if (TimeZoneInfo.TryFindSystemTimeZoneById(id, out var zone))
            {
                return zone;
            }
        }

        return TimeZoneInfo.CreateCustomTimeZone("UTC+07", TimeSpan.FromHours(7), "UTC+07", "UTC+07");
    }
}
