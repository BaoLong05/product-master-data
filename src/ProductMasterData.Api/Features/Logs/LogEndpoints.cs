using System.Globalization;
using System.Text.Json;
using Dapper;
using Microsoft.Extensions.Options;
using Npgsql;
using ProductMasterData.Common;

namespace ProductMasterData.Features.Logs;

public sealed record ActivityPerson(
    long? UserId,
    string? UserName,
    string? DisplayName,
    string? AvatarUrl,
    int Created,
    int Updated,
    int Deleted,
    int Photos,
    int Logins,
    int Total,
    DateTimeOffset First,
    DateTimeOffset Last);

public sealed record ActivityEvent(
    long Id,
    DateTimeOffset At,
    long? ActorId,
    string? ActorName,
    string? ActorUserName,
    string? ActorAvatarUrl,
    string Action,
    string TargetType,
    long? TargetId,
    string? MCode,
    string? ItemCode,
    string? CustomerName,
    bool TargetDeleted,
    string? TargetUserName,
    JsonElement Details);

public sealed record ActivityResponse(string Date, IReadOnlyList<ActivityPerson> People, IReadOnlyList<ActivityEvent> Events, int Total, int Page, int PageSize);

/// <summary>What one person did on one day (counts only).</summary>
public sealed record DailyCount(long? UserId, int Created, int Updated, int Deleted, int Photos, int Logins, int Total);

public sealed record DailyDay(string Date, IReadOnlyList<DailyCount> People, DailyCount Totals);

/// <summary>Day by day over a range, newest day first, plus each person's total for the range.</summary>
public sealed record DailyResponse(string From, string To, IReadOnlyList<DailyDay> Days, IReadOnlyList<ActivityPerson> People);

public sealed record LogAccount(long Id, string UserName, string DisplayName, bool IsActive, string? AvatarUrl);

public sealed record LogLine(DateTimeOffset At, string Level, string Message, string? Exception, string? UserName, string? Source);

public sealed record SystemLogResponse(string Date, IReadOnlyList<string> Days, IReadOnlyList<LogLine> Lines, int Matched, bool Truncated);

/// <summary>
/// Admin log page. "Activity": what each person did on a day, from the audit table (who, when, which
/// item, every changed field before → after). "System": the server's own Serilog file for that day.
/// </summary>
public static class LogEndpoints
{
    public const int ActivityPageSize = 100;
    public const int MaxSystemLines = 500;

    /// <summary>Activity filter → first part of the action names it covers.</summary>
    private static readonly Dictionary<string, string[]> Categories = new()
    {
        ["products"] = ["product", "products"],
        ["photos"] = ["photo"],
        ["signin"] = ["auth"],
        ["accounts"] = ["user", "profile"],
        ["settings"] = ["customer", "product_type", "item_name", "currency"],
        ["imports"] = ["import"],
    };

    public static void MapLogEndpoints(this IEndpointRouteBuilder app)
    {
        var group = app.MapGroup("/api/admin").WithTags("Logs").RequireAuthorization(Policies.For(Permissions.LogsView));
        group.MapGet("/activity", ActivityAsync);
        group.MapGet("/activity/daily", DailyAsync);
        group.MapGet("/activity/people", AccountsAsync);
        group.MapGet("/logs", SystemLogAsync);
    }

    private static TimeZoneInfo Zone(AppLogOptions options)
    {
        foreach (var id in new[] { options.TimeZone, "Asia/Bangkok", "SE Asia Standard Time" })
        {
            if (TimeZoneInfo.TryFindSystemTimeZoneById(id, out var zone))
            {
                return zone;
            }
        }

        return TimeZoneInfo.Utc;
    }

    private static DateOnly Day(string? value, TimeZoneInfo zone) =>
        DateOnly.TryParseExact(value, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out var day)
            ? day
            : DateOnly.FromDateTime(TimeZoneInfo.ConvertTimeFromUtc(DateTime.UtcNow, zone));

    private sealed class PersonRow
    {
        public long? ActorId { get; init; }
        public string? UserName { get; init; }
        public string? DisplayName { get; init; }
        public DateTime? AvatarUpdatedAt { get; init; }
        public int Created { get; init; }
        public int Updated { get; init; }
        public int Deleted { get; init; }
        public int Photos { get; init; }
        public int Logins { get; init; }
        public int Total { get; init; }
        public DateTime First { get; init; }
        public DateTime Last { get; init; }
    }

    private sealed class EventRow
    {
        public long Id { get; init; }
        public DateTime OccurredAt { get; init; }
        public long? ActorId { get; init; }
        public string? ActorName { get; init; }
        public string? ActorUserName { get; init; }
        public DateTime? ActorAvatarUpdatedAt { get; init; }
        public string Action { get; init; } = "";
        public string TargetType { get; init; } = "";
        public long? TargetId { get; init; }
        public string Details { get; init; } = "{}";
        public string? MCode { get; init; }
        public string? ItemCode { get; init; }
        public string? CustomerName { get; init; }
        public bool TargetDeleted { get; init; }
        public string? TargetUserName { get; init; }
        public long Total { get; init; }
    }

    /// <summary>The zone's IANA name, which PostgreSQL understands ("SE Asia Standard Time" -> "Asia/Bangkok").</summary>
    private static string IanaId(TimeZoneInfo zone) =>
        zone.HasIanaId ? zone.Id
        : TimeZoneInfo.TryConvertWindowsIdToIanaId(zone.Id, out var iana) ? iana
        : "UTC";

    private const int MaxDailyRange = 366;

    private const string PeopleSql =
        """
        select e.actor_id, u.user_name, u.display_name, u.avatar_updated_at,
               count(*) filter (where e.action = 'product.created')::int as created,
               count(*) filter (where e.action = 'product.updated')::int as updated,
               count(*) filter (where e.action = 'product.deleted')::int as deleted,
               count(*) filter (where e.action like 'photo.%')::int as photos,
               count(*) filter (where e.action = 'auth.login')::int as logins,
               count(*)::int as total,
               min(e.occurred_at) as first, max(e.occurred_at) as last
        from audit_events e
        left join users u on u.id = e.actor_id
        where e.occurred_at >= @from and e.occurred_at < @to
          and (@userId::bigint is null or e.actor_id = @userId)
        group by e.actor_id, u.user_name, u.display_name, u.avatar_updated_at
        order by count(*) filter (where e.action like 'product.%') desc, count(*) desc
        """;

    private static ActivityPerson Person(PersonRow row) => new(
        row.ActorId, row.UserName, row.DisplayName,
        row.ActorId is { } id ? Profile.ProfileEndpoints.AvatarUrl(id, row.AvatarUpdatedAt) : null,
        row.Created, row.Updated, row.Deleted, row.Photos, row.Logins, row.Total, Utc(row.First), Utc(row.Last));

    private sealed class DailyRow
    {
        public string Day { get; init; } = "";
        public long? ActorId { get; init; }
        public int Created { get; init; }
        public int Updated { get; init; }
        public int Deleted { get; init; }
        public int Photos { get; init; }
        public int Logins { get; init; }
        public int Total { get; init; }
    }

    private static async Task<IResult> DailyAsync(HttpRequest request, NpgsqlDataSource dataSource, IOptions<AppLogOptions> options, CancellationToken cancellationToken)
    {
        var zone = Zone(options.Value);
        var last = Day(request.Query["to"], zone);
        var first = DateOnly.TryParseExact(request.Query["from"], "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out var f) ? f : last.AddDays(-13);
        if (first > last)
        {
            (first, last) = (last, first);
        }

        if (last.DayNumber - first.DayNumber >= MaxDailyRange)
        {
            first = last.AddDays(-(MaxDailyRange - 1));
        }

        var from = TimeZoneInfo.ConvertTimeToUtc(first.ToDateTime(TimeOnly.MinValue), zone);
        var to = TimeZoneInfo.ConvertTimeToUtc(last.AddDays(1).ToDateTime(TimeOnly.MinValue), zone);
        long? userId = long.TryParse(request.Query["userId"], out var u) ? u : null;

        await using var connection = await dataSource.OpenConnectionAsync(cancellationToken);
        var rows = (await connection.QueryAsync<DailyRow>(new CommandDefinition(
            """
            select to_char(e.occurred_at at time zone @tz, 'YYYY-MM-DD') as day, e.actor_id,
                   count(*) filter (where e.action = 'product.created')::int as created,
                   count(*) filter (where e.action = 'product.updated')::int as updated,
                   count(*) filter (where e.action = 'product.deleted')::int as deleted,
                   count(*) filter (where e.action like 'photo.%')::int as photos,
                   count(*) filter (where e.action = 'auth.login')::int as logins,
                   count(*)::int as total
            from audit_events e
            where e.occurred_at >= @from and e.occurred_at < @to
              and (@userId::bigint is null or e.actor_id = @userId)
            group by 1, 2
            """,
            new { from, to, userId, tz = IanaId(zone) },
            cancellationToken: cancellationToken))).ToList();

        var people = await connection.QueryAsync<PersonRow>(new CommandDefinition(PeopleSql, new { from, to, userId }, cancellationToken: cancellationToken));

        static DailyCount Count(DailyRow row) => new(row.ActorId, row.Created, row.Updated, row.Deleted, row.Photos, row.Logins, row.Total);
        static DailyCount Sum(IReadOnlyCollection<DailyCount> counts) => new(
            null, counts.Sum(c => c.Created), counts.Sum(c => c.Updated), counts.Sum(c => c.Deleted),
            counts.Sum(c => c.Photos), counts.Sum(c => c.Logins), counts.Sum(c => c.Total));

        // Every day of the range, the quiet ones too, so a day off shows as 0 and not as a gap.
        var byDay = rows.ToLookup(row => row.Day);
        var days = new List<DailyDay>();
        for (var day = last; day >= first; day = day.AddDays(-1))
        {
            var key = day.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
            var counts = byDay[key]
                .OrderByDescending(row => row.Created + row.Updated + row.Deleted)
                .ThenByDescending(row => row.Total)
                .Select(Count)
                .ToList();
            days.Add(new DailyDay(key, counts, Sum(counts)));
        }

        return Results.Ok(new DailyResponse(
            first.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture),
            last.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture),
            days,
            people.Select(Person).ToList()));
    }

    private sealed class AccountRow
    {
        public long Id { get; init; }
        public string UserName { get; init; } = "";
        public string DisplayName { get; init; } = "";
        public bool IsActive { get; init; }
        public DateTime? AvatarUpdatedAt { get; init; }
    }

    /// <summary>Names for the "person" filter; the account list itself stays admin-only.</summary>
    private static async Task<IResult> AccountsAsync(NpgsqlDataSource dataSource, CancellationToken cancellationToken)
    {
        await using var connection = await dataSource.OpenConnectionAsync(cancellationToken);
        var rows = await connection.QueryAsync<AccountRow>(new CommandDefinition(
            "select id, user_name, display_name, is_active, avatar_updated_at from users order by is_active desc, display_name",
            cancellationToken: cancellationToken));
        return Results.Ok(rows.Select(row => new LogAccount(row.Id, row.UserName, row.DisplayName, row.IsActive, Profile.ProfileEndpoints.AvatarUrl(row.Id, row.AvatarUpdatedAt))).ToList());
    }

    private static DateTimeOffset Utc(DateTime value) => new(DateTime.SpecifyKind(value, DateTimeKind.Utc));

    private static async Task<IResult> ActivityAsync(HttpRequest request, NpgsqlDataSource dataSource, IOptions<AppLogOptions> options, CancellationToken cancellationToken)
    {
        var zone = Zone(options.Value);
        var day = Day(request.Query["date"], zone);
        var from = TimeZoneInfo.ConvertTimeToUtc(day.ToDateTime(TimeOnly.MinValue), zone);
        var to = from.AddDays(1);
        long? userId = long.TryParse(request.Query["userId"], out var u) ? u : null;
        var category = request.Query["category"].ToString();
        string[]? prefixes = Categories.TryGetValue(category, out var list) ? list : null;
        var page = Math.Max(1, int.TryParse(request.Query["page"], out var p) ? p : 1);

        await using var connection = await dataSource.OpenConnectionAsync(cancellationToken);
        var people = await connection.QueryAsync<PersonRow>(new CommandDefinition(PeopleSql, new { from, to, userId }, cancellationToken: cancellationToken));

        var events = (await connection.QueryAsync<EventRow>(new CommandDefinition(
            """
            select e.id, e.occurred_at, e.actor_id, u.display_name as actor_name, u.user_name as actor_user_name,
                   u.avatar_updated_at as actor_avatar_updated_at,
                   e.action, e.target_type, e.target_id, e.details::text as details,
                   p.m_code, p.item_code, p.customer_name, coalesce(p.deleted_at is not null, false) as target_deleted,
                   tu.user_name as target_user_name,
                   count(*) over () as total
            from audit_events e
            left join users u on u.id = e.actor_id
            left join products p on e.target_type = 'product' and p.id = e.target_id
            left join users tu on e.target_type = 'user' and tu.id = e.target_id
            where e.occurred_at >= @from and e.occurred_at < @to
              and (@userId::bigint is null or e.actor_id = @userId)
              and (@prefixes::text[] is null or split_part(e.action, '.', 1) = any(@prefixes))
            order by e.occurred_at desc, e.id desc
            limit @limit offset @offset
            """,
            new { from, to, userId, prefixes, limit = ActivityPageSize, offset = (page - 1) * ActivityPageSize },
            cancellationToken: cancellationToken))).ToList();

        return Results.Ok(new ActivityResponse(
            day.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture),
            people.Select(Person).ToList(),
            events.Select(row => new ActivityEvent(
                row.Id, Utc(row.OccurredAt), row.ActorId, row.ActorName, row.ActorUserName,
                row.ActorId is { } id ? Profile.ProfileEndpoints.AvatarUrl(id, row.ActorAvatarUpdatedAt) : null,
                row.Action, row.TargetType, row.TargetId, row.MCode, row.ItemCode, row.CustomerName, row.TargetDeleted, row.TargetUserName,
                JsonDocument.Parse(row.Details).RootElement.Clone())).ToList(),
            (int)(events.FirstOrDefault()?.Total ?? 0),
            page,
            ActivityPageSize));
    }

    private static readonly string[] LevelOrder = ["Verbose", "Debug", "Information", "Warning", "Error", "Fatal"];

    private static async Task<IResult> SystemLogAsync(HttpRequest request, IConfiguration configuration, IHostEnvironment environment, IOptions<AppLogOptions> options, CancellationToken cancellationToken)
    {
        var zone = Zone(options.Value);
        var day = Day(request.Query["date"], zone);
        var minimum = request.Query["level"].ToString() switch
        {
            "warning" => 3,
            "error" => 4,
            _ => 0,
        };
        var text = request.Query["q"].ToString().Trim();
        var folder = AppLogging.Folder(configuration, environment);

        // The file is named by the server's local date (Serilog's rolling), which is the office's date.
        var days = Directory.Exists(folder)
            ? Directory.EnumerateFiles(folder, "app-*.clef")
                .Select(path => Path.GetFileNameWithoutExtension(path)[4..])
                .Where(stamp => stamp.Length == 8)
                .Select(stamp => $"{stamp[..4]}-{stamp[4..6]}-{stamp[6..]}")
                .OrderDescending()
                .ToList()
            : [];

        var lines = new List<LogLine>();
        var matched = 0;
        var path = AppLogging.FileFor(folder, day);
        if (File.Exists(path))
        {
            await using var stream = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete);
            using var reader = new StreamReader(stream);
            while (await reader.ReadLineAsync(cancellationToken) is { } raw)
            {
                if (raw.Length == 0)
                {
                    continue;
                }

                LogLine line;
                try
                {
                    using var json = JsonDocument.Parse(raw);
                    var root = json.RootElement;
                    string? Str(string name) => root.TryGetProperty(name, out var value) && value.ValueKind == JsonValueKind.String ? value.GetString() : null;
                    var level = Str("@l") ?? "Information";
                    line = new LogLine(
                        DateTimeOffset.Parse(Str("@t") ?? "", CultureInfo.InvariantCulture),
                        level,
                        Str("@m") ?? Str("@mt") ?? "",
                        Str("@x"),
                        Str("UserName"),
                        Str("SourceContext"));
                }
                catch (Exception exception) when (exception is JsonException or FormatException)
                {
                    continue;
                }

                if (Array.IndexOf(LevelOrder, line.Level) < minimum)
                {
                    continue;
                }

                if (text.Length > 0
                    && !line.Message.Contains(text, StringComparison.OrdinalIgnoreCase)
                    && !(line.UserName?.Contains(text, StringComparison.OrdinalIgnoreCase) ?? false)
                    && !(line.Exception?.Contains(text, StringComparison.OrdinalIgnoreCase) ?? false))
                {
                    continue;
                }

                matched++;
                lines.Add(line);
                if (lines.Count > MaxSystemLines)
                {
                    lines.RemoveAt(0); // keep the newest
                }
            }
        }

        lines.Reverse();
        return Results.Ok(new SystemLogResponse(day.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture), days, lines, matched, matched > lines.Count));
    }
}
