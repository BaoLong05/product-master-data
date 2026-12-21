using System.Security.Claims;
using Dapper;
using Npgsql;
using ProductMasterData.Common;
using ProductMasterData.Features.Catalogs;

namespace ProductMasterData.Features.Products;

public sealed record MoveNewCustomerInput(string? Name, string? CodePrefix, string? Letter);

/// <summary>
/// Move items to another company. Whole companies (<see cref="FromCustomers"/>, merging) and/or chosen
/// items (<see cref="Ids"/>, splitting) go to an existing company (<see cref="ToCustomerId"/>) or to a
/// new one (<see cref="NewCustomer"/>). Codes stay as they are: they are already printed on the cards.
/// </summary>
public sealed record CustomerMoveInput(
    IReadOnlyList<string>? FromCustomers,
    IReadOnlyList<long>? Ids,
    long? ToCustomerId,
    MoveNewCustomerInput? NewCustomer,
    bool HideEmptied = true);

public sealed record CustomerMoveResponse(int Moved, long CustomerId, string CustomerName, IReadOnlyList<string> Hidden);

public static class CustomerMoveEndpoints
{
    public const int MaxItems = 20000;

    public static void MapCustomerMoveEndpoints(this IEndpointRouteBuilder app) =>
        app.MapPost("/api/products/move-customer", MoveAsync)
            .WithTags("Products")
            .RequireAuthorization(Policies.For(Permissions.ProductsEdit));

    private sealed record Target(long Id, string Name, string Letter);

    private static async Task<IResult> MoveAsync(CustomerMoveInput input, ClaimsPrincipal user, NpgsqlDataSource dataSource, CancellationToken cancellationToken)
    {
        var fromCustomers = (input.FromCustomers ?? [])
            .Select(name => TextUtil.Clean(name) ?? ProductEndpoints.NoCustomer)
            .Distinct(StringComparer.Ordinal)
            .ToArray();
        var ids = (input.Ids ?? []).Where(id => id > 0).Distinct().ToArray();
        if (fromCustomers.Length == 0 && ids.Length == 0)
        {
            return ApiErrors.Validation("ids", Ui.T("server.moveNothing"));
        }

        if ((input.ToCustomerId is null) == (input.NewCustomer is null))
        {
            return ApiErrors.Validation("toCustomerId", Ui.T("server.moveTarget"));
        }

        await using var connection = await dataSource.OpenConnectionAsync(cancellationToken);
        await using var transaction = await connection.BeginTransactionAsync(cancellationToken);

        Target target;
        if (input.NewCustomer is { } fresh)
        {
            // A new company is a catalogue change.
            if (!user.Can(Permissions.CatalogsManage))
            {
                return ApiErrors.Problem(StatusCodes.Status403Forbidden, "forbidden");
            }

            var errors = new ValidationErrors();
            var name = TextUtil.Clean(fresh.Name);
            var prefix = TextUtil.Clean(fresh.CodePrefix)?.ToUpperInvariant();
            var letter = TextUtil.Clean(fresh.Letter)?.ToUpperInvariant() ?? (name is null ? "" : CustomerNaming.Letter(name));
            if (name is null || name.Length > 200)
            {
                errors.Add("newCustomer.name", Ui.T("server.customerName"));
            }

            if (!CustomerNaming.IsValidPrefix(prefix))
            {
                errors.Add("newCustomer.codePrefix", Ui.T("server.prefixInvalid"));
            }

            if (letter.Length > 2)
            {
                errors.Add("newCustomer.letter", Ui.T("server.letterMax"));
            }

            if (!errors.Any && await connection.ExecuteScalarAsync<bool>(new CommandDefinition(
                    "select exists (select 1 from customers where lower(name) = lower(@name))", new { name }, transaction, cancellationToken: cancellationToken)))
            {
                errors.Add("newCustomer.name", Ui.T("server.moveCustomerExists"));
            }

            if (errors.Any)
            {
                return errors.ToResult();
            }

            var id = await connection.ExecuteScalarAsync<long>(new CommandDefinition(
                "insert into customers (name, code_prefix, letter, is_active) values (@name, @prefix, @letter, true) returning id",
                new { name, prefix, letter }, transaction, cancellationToken: cancellationToken));
            await Audit.WriteAsync(connection, transaction, user.UserId(), "customer.created", "customer", id, new { name, codePrefix = prefix, letter }, cancellationToken);
            target = new Target(id, name!, letter);
        }
        else
        {
            var found = await connection.QuerySingleOrDefaultAsync<(long Id, string Name, string Letter)?>(new CommandDefinition(
                "select id, name, letter from customers where id = @id", new { id = input.ToCustomerId }, transaction, cancellationToken: cancellationToken));
            if (found is not { } customer)
            {
                return ApiErrors.Validation("toCustomerId", Ui.T("server.moveTarget"));
            }

            target = new Target(customer.Id, customer.Name, string.IsNullOrEmpty(customer.Letter) ? CustomerNaming.Letter(customer.Name) : customer.Letter);
        }

        var names = fromCustomers.Where(name => name != ProductEndpoints.NoCustomer).ToArray();
        var withoutCompany = fromCustomers.Contains(ProductEndpoints.NoCustomer);
        var rows = (await connection.QueryAsync<(long Id, string? CustomerName, string? CustomerLetter, int Version)>(new CommandDefinition(
            """
            select id, customer_name, customer_letter, version from products
            where deleted_at is null
              and (id = any(@ids) or customer_name = any(@names) or (@withoutCompany and customer_name is null))
              and (customer_id is distinct from @targetId or customer_name is distinct from @targetName or customer_letter is distinct from @targetLetter)
            order by id
            limit @limit
            for update
            """,
            new { ids, names, withoutCompany, targetId = target.Id, targetName = target.Name, targetLetter = target.Letter, limit = MaxItems + 1 },
            transaction,
            cancellationToken: cancellationToken))).ToList();
        if (rows.Count > MaxItems)
        {
            return ApiErrors.Validation("ids", Ui.T("server.moveTooMany", ("max", MaxItems)));
        }

        await connection.ExecuteAsync(new CommandDefinition(
            """
            update products set customer_id = @targetId, customer_name = @targetName, customer_letter = @targetLetter,
                updated_at = now(), updated_by = @userId, version = version + 1
            where id = any(@moved)
            """,
            new { targetId = target.Id, targetName = target.Name, targetLetter = target.Letter, userId = user.UserId(), moved = rows.Select(row => row.Id).ToArray() },
            transaction,
            cancellationToken: cancellationToken));

        // Each item's history shows the move like an ordinary edit.
        foreach (var row in rows)
        {
            var changes = new List<ProductEndpoints.FieldChange>();
            if (row.CustomerName != target.Name)
            {
                changes.Add(new ProductEndpoints.FieldChange("customerName", row.CustomerName, target.Name));
            }

            if (row.CustomerLetter != target.Letter)
            {
                changes.Add(new ProductEndpoints.FieldChange("customerLetter", row.CustomerLetter, target.Letter));
            }

            await Audit.WriteAsync(connection, transaction, user.UserId(), "product.updated", "product", row.Id,
                new { changed = changes.Select(change => change.Field).ToList(), changes, version = row.Version + 1, moved = true }, cancellationToken);
        }

        // Companies left with no items drop out of the pick lists (they stay in Settings and can come back).
        var hidden = new List<string>();
        if (input.HideEmptied)
        {
            var emptied = rows.Select(row => row.CustomerName).Where(name => name is not null && name != target.Name).Distinct().ToArray();
            hidden.AddRange(await connection.QueryAsync<string>(new CommandDefinition(
                """
                update customers c set is_active = false
                where c.name = any(@emptied) and c.is_active and c.id <> @targetId
                  and not exists (select 1 from products p where p.deleted_at is null and (p.customer_id = c.id or p.customer_name = c.name))
                returning c.name
                """,
                new { emptied, targetId = target.Id }, transaction, cancellationToken: cancellationToken)));
        }

        await Audit.WriteAsync(connection, transaction, user.UserId(), "products.moved", "customer", target.Id,
            new { to = target.Name, from = fromCustomers, ids, moved = rows.Count, hidden }, cancellationToken);
        await transaction.CommitAsync(cancellationToken);
        return Results.Ok(new CustomerMoveResponse(rows.Count, target.Id, target.Name, hidden));
    }
}
