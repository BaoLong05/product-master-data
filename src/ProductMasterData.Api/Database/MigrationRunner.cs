using System.Reflection;
using Dapper;
using Npgsql;

namespace ProductMasterData.Database;

/// <summary>
/// Applies the embedded SQL migrations (Database/Migrations/NNNN_name.sql) in order,
/// each in its own transaction, recording them in schema_migrations.
/// An advisory lock keeps two starting processes from migrating at once.
/// </summary>
public sealed class MigrationRunner(NpgsqlDataSource dataSource, ILogger<MigrationRunner> logger)
{
    private const long LockKey = 7_301_202_612;

    public async Task MigrateAsync(CancellationToken cancellationToken)
    {
        await using var connection = await dataSource.OpenConnectionAsync(cancellationToken);
        await connection.ExecuteAsync(new CommandDefinition("select pg_advisory_lock(@LockKey)", new { LockKey }, cancellationToken: cancellationToken));
        try
        {
            var isVersion1 = await connection.ExecuteScalarAsync<bool>(new CommandDefinition(
                "select to_regclass('public.\"__EFMigrationsHistory\"') is not null and to_regclass('public.schema_migrations') is null",
                cancellationToken: cancellationToken));
            if (isVersion1)
            {
                throw new InvalidOperationException(
                    "This database was created by version 1 (Entity Framework). Point ConnectionStrings:Postgres at a new, empty " +
                    "database for version 2 (see docs/deployment.md); version 1 data is not migrated in place.");
            }

            await connection.ExecuteAsync(new CommandDefinition(
                """
                create table if not exists schema_migrations (
                    version    text primary key,
                    applied_at timestamptz not null default now()
                )
                """,
                cancellationToken: cancellationToken));

            var applied = (await connection.QueryAsync<string>(
                new CommandDefinition("select version from schema_migrations", cancellationToken: cancellationToken))).ToHashSet(StringComparer.Ordinal);

            foreach (var (version, sql) in LoadMigrations())
            {
                if (applied.Contains(version))
                {
                    continue;
                }

                logger.LogInformation("Applying database migration {Version}", version);
                await using var transaction = await connection.BeginTransactionAsync(cancellationToken);
                await connection.ExecuteAsync(new CommandDefinition(sql, transaction: transaction, cancellationToken: cancellationToken));
                await connection.ExecuteAsync(new CommandDefinition(
                    "insert into schema_migrations (version) values (@version)", new { version }, transaction, cancellationToken: cancellationToken));
                await transaction.CommitAsync(cancellationToken);
            }
        }
        finally
        {
            await connection.ExecuteAsync(new CommandDefinition("select pg_advisory_unlock(@LockKey)", new { LockKey }, cancellationToken: CancellationToken.None));
        }
    }

    public static IReadOnlyList<(string Version, string Sql)> LoadMigrations()
    {
        var assembly = typeof(MigrationRunner).Assembly;
        const string marker = ".Database.Migrations.";
        return assembly.GetManifestResourceNames()
            .Where(name => name.Contains(marker, StringComparison.Ordinal) && name.EndsWith(".sql", StringComparison.Ordinal))
            .Select(name =>
            {
                var fileName = name[(name.IndexOf(marker, StringComparison.Ordinal) + marker.Length)..];
                return (Version: Path.GetFileNameWithoutExtension(fileName), Sql: ReadResource(assembly, name));
            })
            .OrderBy(migration => migration.Version, StringComparer.Ordinal)
            .ToList();
    }

    private static string ReadResource(Assembly assembly, string name)
    {
        using var stream = assembly.GetManifestResourceStream(name)
            ?? throw new InvalidOperationException($"Missing embedded migration {name}.");
        using var reader = new StreamReader(stream);
        return reader.ReadToEnd();
    }
}
