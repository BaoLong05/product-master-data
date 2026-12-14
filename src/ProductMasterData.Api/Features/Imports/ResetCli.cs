using Dapper;
using Npgsql;
using ProductMasterData.Common;

namespace ProductMasterData.Features.Imports;

/// <summary>
/// <c>reset-products &lt;userName&gt; --yes</c>: removes every item, its photo records, the import history,
/// the customers and the code counters, to load a fresh copy of the old sheet. Accounts, product types,
/// item names and currencies stay. Photo files are left on disk. Take a database backup first
/// (the dong-bo-du-lieu script does).
/// </summary>
public static class ResetCli
{
    public static async Task<int> RunAsync(IServiceProvider services, string[] args)
    {
        if (args.Length < 3 || args[2] != "--yes")
        {
            Console.Error.WriteLine("Usage: reset-products <userName> --yes   (deletes all items, photos records, imports and customers)");
            return 2;
        }

        var dataSource = services.GetRequiredService<NpgsqlDataSource>();
        await using var connection = await dataSource.OpenConnectionAsync();
        var userId = await connection.ExecuteScalarAsync<long?>(
            "select id from users where lower(user_name) = lower(@userName) and role = 'admin' and is_active", new { userName = args[1] });
        if (userId is null)
        {
            Console.Error.WriteLine($"No active admin account named '{args[1]}'.");
            return 2;
        }

        await using var transaction = await connection.BeginTransactionAsync();
        var counts = await connection.QuerySingleAsync<(long Products, long Photos, long Customers)>(
            "select (select count(*) from products), (select count(*) from product_photos), (select count(*) from customers)",
            transaction: transaction);
        await connection.ExecuteAsync(
            "truncate photo_embeddings, product_photos, products, imports, customers, code_counters restart identity",
            transaction: transaction);
        await Audit.WriteAsync(connection, transaction, userId, "products.reset", "products", null,
            new { counts.Products, counts.Photos, counts.Customers }, CancellationToken.None);
        await transaction.CommitAsync();
        Console.WriteLine($"Removed {counts.Products} items, {counts.Photos} photo records and {counts.Customers} customers.");
        return 0;
    }
}
