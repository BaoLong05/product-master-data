using System.Security.Claims;
using System.Text.RegularExpressions;
using Dapper;
using Npgsql;
using ProductMasterData.Common;

namespace ProductMasterData.Features.Catalogs;

public sealed record CustomerDto(long Id, string Name, string CodePrefix, string Letter, bool IsActive);

public sealed record ProductTypeDto(long Id, string Name, string TypeCode, int SortOrder, bool IsActive);

public sealed record ItemNameDto(long Id, string Name, int SortOrder, bool IsActive);

public sealed record CurrencyDto(string Code, string Name, short Decimals, int SortOrder, bool IsActive);

public sealed record CatalogsResponse(
    IEnumerable<CustomerDto> Customers,
    IEnumerable<ProductTypeDto> ProductTypes,
    IEnumerable<ItemNameDto> ItemNames,
    IEnumerable<CurrencyDto> Currencies);

public sealed record CustomerInput(string? Name, string? CodePrefix, string? Letter, bool IsActive = true);

public sealed record ProductTypeInput(string? Name, string? TypeCode, int SortOrder = 0, bool IsActive = true);

public sealed record ItemNameInput(string? Name, int SortOrder = 0, bool IsActive = true);

public sealed record CurrencyInput(string? Code, string? Name, short Decimals = 0, int SortOrder = 0, bool IsActive = true);

public static partial class CatalogEndpoints
{
    public static void MapCatalogEndpoints(this IEndpointRouteBuilder app)
    {
        app.MapGet("/api/catalogs", GetAllAsync).WithTags("Catalogs");

        var admin = app.MapGroup("/api/admin").WithTags("Catalogs").RequireAuthorization(Policies.For(Permissions.CatalogsManage));
        admin.MapPost("/customers", (CustomerInput input, ClaimsPrincipal actor, NpgsqlDataSource db, CancellationToken ct) => SaveCustomerAsync(null, input, actor, db, ct));
        admin.MapPut("/customers/{id:long}", (long id, CustomerInput input, ClaimsPrincipal actor, NpgsqlDataSource db, CancellationToken ct) => SaveCustomerAsync(id, input, actor, db, ct));
        admin.MapPost("/product-types", (ProductTypeInput input, ClaimsPrincipal actor, NpgsqlDataSource db, CancellationToken ct) => SaveProductTypeAsync(null, input, actor, db, ct));
        admin.MapPut("/product-types/{id:long}", (long id, ProductTypeInput input, ClaimsPrincipal actor, NpgsqlDataSource db, CancellationToken ct) => SaveProductTypeAsync(id, input, actor, db, ct));
        admin.MapPost("/item-names", (ItemNameInput input, ClaimsPrincipal actor, NpgsqlDataSource db, CancellationToken ct) => SaveItemNameAsync(null, input, actor, db, ct));
        admin.MapPut("/item-names/{id:long}", (long id, ItemNameInput input, ClaimsPrincipal actor, NpgsqlDataSource db, CancellationToken ct) => SaveItemNameAsync(id, input, actor, db, ct));
        admin.MapPost("/currencies", (CurrencyInput input, ClaimsPrincipal actor, NpgsqlDataSource db, CancellationToken ct) => SaveCurrencyAsync(null, input, actor, db, ct));
        admin.MapPut("/currencies/{code}", (string code, CurrencyInput input, ClaimsPrincipal actor, NpgsqlDataSource db, CancellationToken ct) => SaveCurrencyAsync(code, input, actor, db, ct));
    }

    private static async Task<IResult> GetAllAsync(NpgsqlDataSource dataSource, CancellationToken cancellationToken)
    {
        await using var connection = await dataSource.OpenConnectionAsync(cancellationToken);
        using var reader = await connection.QueryMultipleAsync(new CommandDefinition(
            """
            select id, name, code_prefix, letter, is_active from customers order by lower(name);
            select id, name, type_code, sort_order, is_active from product_types order by sort_order, lower(name);
            select id, name, sort_order, is_active from item_names order by sort_order, lower(name);
            select code, name, decimals, sort_order, is_active from currencies order by sort_order, code;
            """,
            cancellationToken: cancellationToken));
        return Results.Ok(new CatalogsResponse(
            (await reader.ReadAsync<CustomerDto>()).ToList(),
            (await reader.ReadAsync<ProductTypeDto>()).ToList(),
            (await reader.ReadAsync<ItemNameDto>()).ToList(),
            (await reader.ReadAsync<CurrencyDto>()).ToList()));
    }

    private static async Task<IResult> SaveCustomerAsync(long? id, CustomerInput input, ClaimsPrincipal actor, NpgsqlDataSource dataSource, CancellationToken cancellationToken)
    {
        var errors = new ValidationErrors();
        var name = TextUtil.Clean(input.Name);
        var prefix = TextUtil.Clean(input.CodePrefix)?.ToUpperInvariant();
        var letter = TextUtil.Clean(input.Letter)?.ToUpperInvariant() ?? (name is null ? "" : CustomerNaming.Letter(name));
        if (name is null || name.Length > 200)
        {
            errors.Add("name", Ui.T("server.customerName"));
        }

        if (!CustomerNaming.IsValidPrefix(prefix))
        {
            errors.Add("codePrefix", Ui.T("server.prefixInvalid"));
        }

        if (letter.Length > 2)
        {
            errors.Add("letter", Ui.T("server.letterMax"));
        }

        if (errors.Any)
        {
            return errors.ToResult();
        }

        return await SaveAsync(dataSource, actor, "customer", id, new { id, name, prefix, letter, input.IsActive },
            id is null
                ? "insert into customers (name, code_prefix, letter, is_active) values (@name, @prefix, @letter, @IsActive) returning id"
                : """
                  with renamed as (
                      update customers set name = @name, code_prefix = @prefix, letter = @letter, is_active = @IsActive
                      where id = @id returning id, name
                  )
                  -- Keep the denormalized customer name on items in step with a rename.
                  update products p set customer_name = renamed.name from renamed
                  where p.customer_id = renamed.id and p.customer_name is distinct from renamed.name
                  returning renamed.id
                  """,
            "customers_name_ux", ("name", Ui.T("server.customerExists")), cancellationToken);
    }

    private static async Task<IResult> SaveProductTypeAsync(long? id, ProductTypeInput input, ClaimsPrincipal actor, NpgsqlDataSource dataSource, CancellationToken cancellationToken)
    {
        var errors = new ValidationErrors();
        var name = TextUtil.Clean(input.Name);
        var typeCode = TextUtil.Clean(input.TypeCode)?.ToUpperInvariant();
        if (name is null || name.Length > 100)
        {
            errors.Add("name", Ui.T("server.name100"));
        }

        if (typeCode is null || !TypeCodeFormat().IsMatch(typeCode))
        {
            errors.Add("typeCode", Ui.T("server.typeCodeInvalid"));
        }

        if (errors.Any)
        {
            return errors.ToResult();
        }

        try
        {
            return await SaveAsync(dataSource, actor, "product_type", id, new { id, name, typeCode, input.SortOrder, input.IsActive },
                id is null
                    ? "insert into product_types (name, type_code, sort_order, is_active) values (@name, @typeCode, @SortOrder, @IsActive) returning id"
                    : """
                      with previous as (select name from product_types where id = @id),
                      saved as (
                          update product_types set name = @name, type_code = @typeCode, sort_order = @SortOrder, is_active = @IsActive
                          where id = @id returning id
                      ),
                      -- Items store the type by name; follow a rename.
                      renamed as (
                          update products set product_type = @name from previous
                          where products.product_type = previous.name and previous.name <> @name
                      )
                      select id from saved
                      """,
                "product_types_name_ux", ("name", Ui.T("server.nameExists")), cancellationToken);
        }
        catch (PostgresException exception) when (exception.IsUniqueViolation("product_types_code_ux"))
        {
            return ApiErrors.Validation("typeCode", Ui.T("server.typeCodeUsed"));
        }
    }

    private static async Task<IResult> SaveItemNameAsync(long? id, ItemNameInput input, ClaimsPrincipal actor, NpgsqlDataSource dataSource, CancellationToken cancellationToken)
    {
        var name = TextUtil.Clean(input.Name);
        if (name is null || name.Length > 200)
        {
            return ApiErrors.Validation("name", Ui.T("server.name200"));
        }

        return await SaveAsync(dataSource, actor, "item_name", id, new { id, name, input.SortOrder, input.IsActive },
            id is null
                ? "insert into item_names (name, sort_order, is_active) values (@name, @SortOrder, @IsActive) returning id"
                : "update item_names set name = @name, sort_order = @SortOrder, is_active = @IsActive where id = @id returning id",
            "item_names_name_ux", ("name", Ui.T("server.nameExists")), cancellationToken);
    }

    private static async Task<IResult> SaveCurrencyAsync(string? code, CurrencyInput input, ClaimsPrincipal actor, NpgsqlDataSource dataSource, CancellationToken cancellationToken)
    {
        var errors = new ValidationErrors();
        var newCode = (code ?? TextUtil.Clean(input.Code))?.ToUpperInvariant();
        var name = TextUtil.Clean(input.Name);
        if (newCode is null || !CurrencyCodeFormat().IsMatch(newCode))
        {
            errors.Add("code", Ui.T("server.currencyCode"));
        }

        if (name is null || name.Length > 100)
        {
            errors.Add("name", Ui.T("server.currencyName"));
        }

        if (input.Decimals is < 0 or > 4)
        {
            errors.Add("decimals", Ui.T("server.decimalsRange"));
        }

        if (errors.Any)
        {
            return errors.ToResult();
        }

        await using var connection = await dataSource.OpenConnectionAsync(cancellationToken);
        int affected;
        if (code is null)
        {
            affected = await connection.ExecuteAsync(new CommandDefinition(
                "insert into currencies (code, name, decimals, sort_order, is_active) values (@newCode, @name, @Decimals, @SortOrder, @IsActive) on conflict (code) do nothing",
                new { newCode, name, input.Decimals, input.SortOrder, input.IsActive },
                cancellationToken: cancellationToken));
            if (affected == 0)
            {
                return ApiErrors.Validation("code", Ui.T("server.currencyExists"));
            }
        }
        else
        {
            affected = await connection.ExecuteAsync(new CommandDefinition(
                "update currencies set name = @name, decimals = @Decimals, sort_order = @SortOrder, is_active = @IsActive where code = @newCode",
                new { newCode, name, input.Decimals, input.SortOrder, input.IsActive },
                cancellationToken: cancellationToken));
            if (affected == 0)
            {
                return ApiErrors.NotFound();
            }
        }

        await Audit.WriteAsync(connection, null, actor.UserId(), code is null ? "currency.created" : "currency.updated", "currency", null,
            new { code = newCode, name, input.Decimals, input.IsActive }, cancellationToken);
        return Results.Ok(new CurrencyDto(newCode!, name!, input.Decimals, input.SortOrder, input.IsActive));
    }

    private static async Task<IResult> SaveAsync(
        NpgsqlDataSource dataSource,
        ClaimsPrincipal actor,
        string targetType,
        long? id,
        object parameters,
        string sql,
        string uniqueIndex,
        (string Field, string Message) duplicateError,
        CancellationToken cancellationToken)
    {
        await using var connection = await dataSource.OpenConnectionAsync(cancellationToken);
        await using var transaction = await connection.BeginTransactionAsync(cancellationToken);
        long? savedId;
        try
        {
            savedId = await connection.QueryFirstOrDefaultAsync<long?>(new CommandDefinition(sql, parameters, transaction, cancellationToken: cancellationToken));
        }
        catch (PostgresException exception) when (exception.IsUniqueViolation(uniqueIndex))
        {
            return ApiErrors.Validation(duplicateError.Field, duplicateError.Message);
        }

        if (savedId is null && id is not null)
        {
            // A rename statement returns no row when no item needed updating; check the row exists.
            var exists = await connection.ExecuteScalarAsync<bool>(new CommandDefinition(
                $"select exists (select 1 from {TableFor(targetType)} where id = @id)", new { id }, transaction, cancellationToken: cancellationToken));
            if (!exists)
            {
                return ApiErrors.NotFound();
            }

            savedId = id;
        }

        await Audit.WriteAsync(connection, transaction, actor.UserId(), $"{targetType}.{(id is null ? "created" : "updated")}", targetType, savedId, parameters, cancellationToken);
        await transaction.CommitAsync(cancellationToken);
        return Results.Ok(new { id = savedId });
    }

    private static string TableFor(string targetType) => targetType switch
    {
        "customer" => "customers",
        "product_type" => "product_types",
        "item_name" => "item_names",
        _ => throw new ArgumentOutOfRangeException(nameof(targetType)),
    };

    [GeneratedRegex("^[A-Z0-9]{1,8}$")]
    private static partial Regex TypeCodeFormat();

    [GeneratedRegex("^[A-Z]{3}$")]
    private static partial Regex CurrencyCodeFormat();
}
