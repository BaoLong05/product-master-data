using System.Data.Common;
using System.Text.Json;
using Dapper;

namespace ProductMasterData.Common;

public static class Audit
{
    public static Task WriteAsync(
        DbConnection connection,
        DbTransaction? transaction,
        long? actorId,
        string action,
        string targetType,
        long? targetId,
        object? details,
        CancellationToken cancellationToken) =>
        connection.ExecuteAsync(new CommandDefinition(
            """
            insert into audit_events (actor_id, action, target_type, target_id, details)
            values (@actorId, @action, @targetType, @targetId, @details::jsonb)
            """,
            new
            {
                actorId,
                action,
                targetType,
                targetId,
                details = JsonSerializer.Serialize(details ?? new { }, JsonSerializerOptions.Web),
            },
            transaction,
            cancellationToken: cancellationToken));
}
