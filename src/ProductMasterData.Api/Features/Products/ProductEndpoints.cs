using System.Security.Claims;
using System.Text;
using System.Text.Json;
using Dapper;
using Npgsql;
using ProductMasterData.Common;

namespace ProductMasterData.Features.Products;

public static class ProductEndpoints
{
    private const int MaxPageSize = 200;
    private const int MaxCodeAttempts = 5;

    public static void MapProductEndpoints(this IEndpointRouteBuilder app)
    {
        var products = app.MapGroup("/api/products").WithTags("Products");
        products.MapGet("", ListAsync).RequireAuthorization(Policies.For(Permissions.ProductsView));
        products.MapGet("/next-codes", NextCodesAsync).RequireAuthorization(Policies.ProductsWrite);
        products.MapGet("/folders", FoldersAsync).RequireAuthorization(Policies.For(Permissions.ProductsView));
        products.MapGet("/{id:long}", GetAsync).RequireAuthorization(Policies.For(Permissions.ProductsView));
        products.MapGet("/{id:long}/history", HistoryAsync).RequireAuthorization(Policies.For(Permissions.ProductsView));
        products.MapPost("", CreateAsync).RequireAuthorization(Policies.For(Permissions.ProductsCreate));
        products.MapPut("/{id:long}", UpdateAsync).RequireAuthorization(Policies.For(Permissions.ProductsEdit));
        products.MapDelete("/{id:long}", DeleteAsync).RequireAuthorization(Policies.For(Permissions.ProductsDelete));
    }

    // ---- List -----------------------------------------------------------------

    private static async Task<IResult> ListAsync(HttpRequest request, ClaimsPrincipal user, NpgsqlDataSource dataSource, CancellationToken cancellationToken)
    {
        var query = request.Query;
        var page = int.TryParse(query["page"], out var p) ? p : 1;
        var pageSize = int.TryParse(query["pageSize"], out var s) ? s : 50;
        if (page < 1 || pageSize is < 1 or > MaxPageSize)
        {
            return ApiErrors.Validation("page", Ui.T("server.pageRange", ("max", MaxPageSize)));
        }

        var sortKey = query["sort"].ToString() is { Length: > 0 } sortText ? sortText : "enteredAt";
        var direction = string.Equals(query["dir"], "asc", StringComparison.OrdinalIgnoreCase) ? "asc" : "desc";
        var showPrice = user.Can(Permissions.PricesView);
        if (ProductFields.SortExpression(sortKey) is not { } sortExpression
            || (!showPrice && ProductFields.Find(sortKey) is { Kind: FieldKind.Price }))
        {
            return ApiErrors.Validation("sort", Ui.T("server.cannotSort"));
        }

        var where = new StringBuilder("p.deleted_at is null");
        var parameters = new DynamicParameters();
        if (TextUtil.Clean(query["q"]) is { } search)
        {
            where.Append(" and p.search_text like '%' || f_search_normalize(@q) || '%' escape '\\'");
            parameters.Add("q", TextUtil.EscapeLike(search));
        }

        // One company's items (a "folder"); NoCustomer selects items without a company.
        if (query.ContainsKey("customer"))
        {
            var customer = TextUtil.Clean(query["customer"]);
            if (customer is null || customer == NoCustomer)
            {
                where.Append(" and p.customer_name is null");
            }
            else
            {
                where.Append(" and p.customer_name = @customer");
                parameters.Add("customer", customer);
            }
        }

        var filterIndex = 0;
        foreach (var (key, value) in query)
        {
            if (!key.StartsWith("f.", StringComparison.Ordinal))
            {
                continue;
            }

            var field = ProductFields.Find(key[2..]);
            if (field is not { Filterable: true })
            {
                return ApiErrors.Validation(key, Ui.T("server.cannotFilter"));
            }

            if (TextUtil.Clean(value) is not { } filterText)
            {
                continue;
            }

            var name = $"f{filterIndex++}";
            where.Append(System.Globalization.CultureInfo.InvariantCulture,
                $" and f_search_normalize(coalesce(p.{field.Column}, '')) like '%' || f_search_normalize(@{name}) || '%' escape '\\'");
            parameters.Add(name, TextUtil.EscapeLike(filterText));
        }

        if (IsTrue(query["duplicates"]))
        {
            where.Append(" and p.m_code_legacy_duplicate");
        }

        if (IsTrue(query["noPhoto"]))
        {
            where.Append(
                """
                 and (select count(*) from product_photos ph
                      where ph.product_id = p.id and ph.is_current and ph.kind in ('order', 'sample')) < 2
                """);
        }

        parameters.Add("limit", pageSize);
        parameters.Add("offset", (page - 1) * pageSize);
        var order = sortExpression.Replace("{dir}", direction, StringComparison.Ordinal);

        await using var connection = await dataSource.OpenConnectionAsync(cancellationToken);
        var total = await connection.ExecuteScalarAsync<int>(new CommandDefinition(
            $"select count(*) from products p where {where}", parameters, cancellationToken: cancellationToken));
        var rows = (await connection.QueryAsync<ProductRow>(new CommandDefinition(
            $"""
            {ProductStore.SelectProductSql}
            where {where}
            order by {order} {direction} nulls last, p.id desc
            limit @limit offset @offset
            """,
            parameters,
            cancellationToken: cancellationToken))).ToList();
        var photos = await ProductStore.LoadPhotosAsync(connection, rows.Select(row => row.Id).ToArray(), cancellationToken);
        var photosByProduct = photos.ToLookup(photo => photo.ProductId);

        return Results.Ok(new ProductPageResponse(
            rows.Select(row => ProductResponse.From(row, photosByProduct[row.Id], showPrice)).ToList(), page, pageSize, total));
    }

    /// <summary>Drops "price" from a change list so the history does not reveal price edits.</summary>
    private static JsonElement WithoutPrice(string details)
    {
        var node = System.Text.Json.Nodes.JsonNode.Parse(details);
        if (node?["changed"] is System.Text.Json.Nodes.JsonArray changed)
        {
            foreach (var entry in changed.Where(entry => entry?.GetValue<string>() == "price").ToList())
            {
                changed.Remove(entry);
            }
        }

        if (node?["changes"] is System.Text.Json.Nodes.JsonArray changes)
        {
            foreach (var entry in changes.Where(entry => entry?["field"]?.GetValue<string>() == "price").ToList())
            {
                changes.Remove(entry);
            }
        }

        return JsonSerializer.SerializeToElement(node);
    }

    /// <summary>The "customer" value for items that have no company.</summary>
    public const string NoCustomer = "__none__";

    /// <summary>
    /// Items grouped by company, like books on a shelf: name, number of items, last entry date and up
    /// to three cover pictures (one per recent item, the sample photo first).
    /// </summary>
    private static async Task<IResult> FoldersAsync(HttpRequest request, NpgsqlDataSource dataSource, CancellationToken cancellationToken)
    {
        var parameters = new DynamicParameters();
        var filter = "";
        if (TextUtil.Clean(request.Query["q"]) is { } search)
        {
            filter = " and f_search_normalize(coalesce(p.customer_name, '')) like '%' || f_search_normalize(@q) || '%' escape '\\'";
            parameters.Add("q", TextUtil.EscapeLike(search));
        }

        var order = request.Query["sort"].ToString() switch
        {
            "recent" => "g.last_entered desc nulls last, g.name nulls last",
            "count" => "g.item_count desc, g.name nulls last",
            _ => "g.name nulls last",
        };

        await using var connection = await dataSource.OpenConnectionAsync(cancellationToken);
        var rows = await connection.QueryAsync<FolderRow>(new CommandDefinition(
            $"""
            with g as (
                select p.customer_name as name, count(*) as item_count, max(p.entered_at) as last_entered,
                       count(*) filter (where p.m_code_legacy_duplicate) as duplicate_count
                from products p
                where p.deleted_at is null{filter}
                group by p.customer_name
            ), firsts as (
                -- One picture per item: its sample photo, else its order photo.
                select distinct on (ph.product_id) ph.product_id, ph.id
                from product_photos ph
                where ph.is_current and ph.kind in ('sample', 'order')
                order by ph.product_id, ph.kind desc
            ), ranked as (
                select p.customer_name, f.id,
                       row_number() over (partition by p.customer_name order by p.entered_at desc nulls last, p.id desc) as rn
                from products p
                join firsts f on f.product_id = p.id
                where p.deleted_at is null{filter}
            ), covers as (
                select customer_name, array_agg(id order by rn) as ids from ranked where rn <= 3 group by customer_name
            )
            select g.name, g.item_count, g.last_entered, g.duplicate_count, coalesce(c.ids, array[]::bigint[]) as cover_ids
            from g
            left join covers c on c.customer_name is not distinct from g.name
            order by {order}
            """,
            parameters,
            cancellationToken: cancellationToken));
        return Results.Ok(rows.Select(row => new FolderResponse(
            row.Name,
            row.ItemCount,
            row.LastEntered is { } last ? DateTime.SpecifyKind(last, DateTimeKind.Utc) : null,
            row.DuplicateCount,
            row.CoverIds.Select(id => $"/api/photos/{id}/thumb").ToList())));
    }

    private sealed class FolderRow
    {
        public string? Name { get; init; }
        public int ItemCount { get; init; }
        public DateTime? LastEntered { get; init; }
        public int DuplicateCount { get; init; }
        public long[] CoverIds { get; init; } = [];
    }

    private static bool IsTrue(string? value) => value is "1" or "true";

    // ---- Read -----------------------------------------------------------------

    private static async Task<IResult> GetAsync(long id, ClaimsPrincipal user, NpgsqlDataSource dataSource, CancellationToken cancellationToken)
    {
        await using var connection = await dataSource.OpenConnectionAsync(cancellationToken);
        return await ProductStore.LoadAsync(connection, id, user.Can(Permissions.PricesView), cancellationToken) is { } product ? Results.Ok(product) : ApiErrors.NotFound();
    }

    private static async Task<IResult> HistoryAsync(long id, ClaimsPrincipal user, NpgsqlDataSource dataSource, CancellationToken cancellationToken)
    {
        await using var connection = await dataSource.OpenConnectionAsync(cancellationToken);
        var rows = await connection.QueryAsync<(long Id, DateTime OccurredAt, string? ActorName, string Action, string Details)>(new CommandDefinition(
            """
            select e.id, e.occurred_at, u.display_name, e.action, e.details::text
            from audit_events e left join users u on u.id = e.actor_id
            where e.target_type = 'product' and e.target_id = @id
            order by e.occurred_at, e.id
            """,
            new { id },
            cancellationToken: cancellationToken));
        var showPrice = user.Can(Permissions.PricesView);
        return Results.Ok(rows.Select(row => new HistoryEntryResponse(
            row.Id,
            DateTime.SpecifyKind(row.OccurredAt, DateTimeKind.Utc),
            row.ActorName,
            row.Action,
            showPrice ? JsonDocument.Parse(row.Details).RootElement.Clone() : WithoutPrice(row.Details))));
    }

    private static async Task<IResult> NextCodesAsync(
        long? customerId,
        string? prefix,
        string? productType,
        NpgsqlDataSource dataSource,
        TimeProvider clock,
        CancellationToken cancellationToken)
    {
        await using var connection = await dataSource.OpenConnectionAsync(cancellationToken);
        var codePrefix = customerId is null
            ? Catalogs.CustomerNaming.IsValidPrefix(prefix?.ToUpperInvariant()) ? prefix!.ToUpperInvariant() : null
            : await connection.QuerySingleOrDefaultAsync<string>(new CommandDefinition(
                "select code_prefix from customers where id = @customerId", new { customerId }, cancellationToken: cancellationToken));

        var mCodeBase = CodeGenerator.MCodeBase(codePrefix, clock.GetUtcNow());
        var mCode = CodeGenerator.Format(mCodeBase, await CodeGenerator.PeekAsync(connection, mCodeBase, "m_code", cancellationToken), 2);
        string? itemCode = null;
        if (codePrefix is not null && await ProductStore.TypeCodeAsync(connection, null, TextUtil.Clean(productType), cancellationToken) is { } typeCode)
        {
            var itemBase = CodeGenerator.ItemCodeBase(codePrefix, typeCode);
            itemCode = CodeGenerator.Format(itemBase, await CodeGenerator.PeekAsync(connection, itemBase, "item_code", cancellationToken), 3);
        }

        return Results.Ok(new NextCodesResponse(mCode, itemCode));
    }

    // ---- Create ---------------------------------------------------------------

    private static async Task<IResult> CreateAsync(
        ProductInput input,
        ClaimsPrincipal user,
        NpgsqlDataSource dataSource,
        TimeProvider clock,
        CancellationToken cancellationToken)
    {
        // Retry when a generated M.CODE collides with one typed at the same moment.
        for (var attempt = 1; ; attempt++)
        {
            await using var connection = await dataSource.OpenConnectionAsync(cancellationToken);
            await using var transaction = await connection.BeginTransactionAsync(cancellationToken);
            var errors = new ValidationErrors();
            var values = await ProductStore.ResolveAsync(connection, transaction, input, null, user.IsAdmin(), user.Can(Permissions.PricesView), errors, cancellationToken);
            if (values is null)
            {
                return errors.ToResult();
            }

            var generatedMCode = values.MCode is null;
            if (values.MCode is { } typed && await ProductStore.MCodeTakenAsync(connection, transaction, typed, null, cancellationToken))
            {
                return ApiErrors.Conflict("duplicate_m_code");
            }

            var now = clock.GetUtcNow();
            if (generatedMCode)
            {
                var mCodeBase = CodeGenerator.MCodeBase(values.CustomerPrefix, now);
                values.MCode = CodeGenerator.Format(mCodeBase, await CodeGenerator.NextAsync(connection, transaction, mCodeBase, "m_code", cancellationToken), 2);
            }

            if (values.CustomerPrefix is not null && await ProductStore.TypeCodeAsync(connection, transaction, values.ProductType, cancellationToken) is { } typeCode)
            {
                var itemBase = CodeGenerator.ItemCodeBase(values.CustomerPrefix, typeCode);
                values.ItemCode = CodeGenerator.Format(itemBase, await CodeGenerator.NextAsync(connection, transaction, itemBase, "item_code", cancellationToken), 3);
            }

            long id;
            try
            {
                id = await connection.ExecuteScalarAsync<long>(new CommandDefinition(
                    """
                    insert into products (
                        entered_at, customer_id, customer_name, customer_letter, item_name, m_code, item_code, product_type,
                        status, approved, sample_order_ref, old_region, sample_saved_date, po, production_order_ref, note,
                        printed_at_text, disc_name, soi, maso, denier, price_amount, price_currency, region, quantity,
                        internal_item, request, created_by, updated_by)
                    values (
                        @now, @CustomerId, @CustomerName, @CustomerLetter, @ItemName, @MCode, @ItemCode, @ProductType,
                        @Status, @Approved, @SampleOrderRef, @OldRegion, @SampleSavedDate, @Po, @ProductionOrderRef, @Note,
                        @PrintedAtText, @DiscName, @Soi, @Maso, @Denier, @PriceAmount, @PriceCurrency, @Region, @Quantity,
                        @InternalItem, @Request, @userId, @userId)
                    returning id
                    """,
                    Parameters(values, new { now, userId = user.UserId() }),
                    transaction,
                    cancellationToken: cancellationToken));
            }
            catch (PostgresException exception) when (ProductStore.IsMCodeConflict(exception))
            {
                await transaction.RollbackAsync(cancellationToken);
                if (generatedMCode && attempt < MaxCodeAttempts)
                {
                    continue;
                }

                return ApiErrors.Conflict("duplicate_m_code");
            }

            await Audit.WriteAsync(connection, transaction, user.UserId(), "product.created", "product", id,
                new { mCode = values.MCode, itemCode = values.ItemCode, customerName = values.CustomerName, itemName = values.ItemName, productType = values.ProductType }, cancellationToken);
            var created = await ProductStore.LoadAsync(connection, id, user.Can(Permissions.PricesView), cancellationToken, transaction);
            await transaction.CommitAsync(cancellationToken);
            return Results.Created($"/api/products/{id}", created);
        }
    }

    // ---- Update ---------------------------------------------------------------

    private static async Task<IResult> UpdateAsync(
        long id,
        UpdateProductInput input,
        ClaimsPrincipal user,
        NpgsqlDataSource dataSource,
        CancellationToken cancellationToken)
    {
        await using var connection = await dataSource.OpenConnectionAsync(cancellationToken);
        await using var transaction = await connection.BeginTransactionAsync(cancellationToken);
        var existing = await connection.QuerySingleOrDefaultAsync<ProductRow>(new CommandDefinition(
            "select * from products where id = @id and deleted_at is null for update", new { id }, transaction, cancellationToken: cancellationToken));
        if (existing is null)
        {
            return ApiErrors.NotFound();
        }

        if (existing.Version != input.Version)
        {
            return ApiErrors.VersionConflict();
        }

        var errors = new ValidationErrors();
        var values = await ProductStore.ResolveAsync(connection, transaction, input, existing, user.IsAdmin(), user.Can(Permissions.PricesView), errors, cancellationToken);
        if (values is null)
        {
            return errors.ToResult();
        }

        var mCodeChanged = !string.Equals(values.MCode, existing.MCode, StringComparison.Ordinal);
        if (mCodeChanged && values.MCode is { } newCode && await ProductStore.MCodeTakenAsync(connection, transaction, newCode, id, cancellationToken))
        {
            return ApiErrors.Conflict("duplicate_m_code");
        }

        // A legacy duplicate keeps its flag only while it keeps the shared code.
        var legacyDuplicate = existing.MCodeLegacyDuplicate && !mCodeChanged;
        try
        {
            await connection.ExecuteAsync(new CommandDefinition(
                """
                update products set
                    customer_id = @CustomerId, customer_name = @CustomerName, customer_letter = @CustomerLetter,
                    item_name = @ItemName, m_code = @MCode, m_code_legacy_duplicate = @legacyDuplicate, item_code = @ItemCode,
                    product_type = @ProductType, status = @Status, approved = @Approved, sample_order_ref = @SampleOrderRef,
                    old_region = @OldRegion, sample_saved_date = @SampleSavedDate, po = @Po,
                    production_order_ref = @ProductionOrderRef, note = @Note, printed_at_text = @PrintedAtText,
                    disc_name = @DiscName, soi = @Soi, maso = @Maso, denier = @Denier, price_amount = @PriceAmount,
                    price_currency = @PriceCurrency, region = @Region, quantity = @Quantity,
                    internal_item = @InternalItem, request = @Request,
                    updated_at = now(), updated_by = @userId, version = version + 1
                where id = @id
                """,
                Parameters(values, new { id, legacyDuplicate, userId = user.UserId() }),
                transaction,
                cancellationToken: cancellationToken));
        }
        catch (PostgresException exception) when (ProductStore.IsMCodeConflict(exception))
        {
            return ApiErrors.Conflict("duplicate_m_code");
        }

        await Audit.WriteAsync(connection, transaction, user.UserId(), "product.updated", "product", id,
            AuditDetailsForUpdate(Changes(existing, values), existing.Version + 1), cancellationToken);
        var updated = await ProductStore.LoadAsync(connection, id, user.Can(Permissions.PricesView), cancellationToken, transaction);
        await transaction.CommitAsync(cancellationToken);
        return Results.Ok(updated);
    }

    private static async Task<IResult> DeleteAsync(long id, int version, ClaimsPrincipal user, NpgsqlDataSource dataSource, CancellationToken cancellationToken)
    {
        await using var connection = await dataSource.OpenConnectionAsync(cancellationToken);
        await using var transaction = await connection.BeginTransactionAsync(cancellationToken);
        var current = await connection.QuerySingleOrDefaultAsync<(int Version, string? MCode, string? ItemCode, string? CustomerName, string? ItemName)?>(new CommandDefinition(
            "select version, m_code, item_code, customer_name, item_name from products where id = @id and deleted_at is null for update",
            new { id },
            transaction,
            cancellationToken: cancellationToken));
        if (current is null)
        {
            return ApiErrors.NotFound();
        }

        if (current.Value.Version != version)
        {
            return ApiErrors.VersionConflict();
        }

        await connection.ExecuteAsync(new CommandDefinition(
            "update products set deleted_at = now(), updated_at = now(), updated_by = @userId, version = version + 1 where id = @id",
            new { id, userId = user.UserId() },
            transaction,
            cancellationToken: cancellationToken));
        await Audit.WriteAsync(connection, transaction, user.UserId(), "product.deleted", "product", id,
            new { version, mCode = current.Value.MCode, itemCode = current.Value.ItemCode, customerName = current.Value.CustomerName, itemName = current.Value.ItemName },
            cancellationToken);
        await transaction.CommitAsync(cancellationToken);
        return Results.NoContent();
    }

    // ---- Helpers --------------------------------------------------------------

    private static DynamicParameters Parameters(ProductValues values, object extra)
    {
        var parameters = new DynamicParameters(values);
        parameters.AddDynamicParams(extra);
        return parameters;
    }

    /// <summary>API keys of the columns whose value changed (keys match the frontend's column keys).</summary>
/// <summary>"changed" (field keys, used by the item history) plus each field's value before and after.</summary>
    private static object AuditDetailsForUpdate(List<FieldChange> changes, int version) =>
        new { changed = changes.Select(change => change.Field).ToList(), changes, version };

    /// <summary>One edited field with its value before and after (as shown text), for the activity log.</summary>
    public sealed record FieldChange(string Field, string? From, string? To);

    private static List<FieldChange> Changes(ProductRow before, ProductValues after)
    {
        var changes = new List<FieldChange>();
        static string? Text(object? value) => value switch
        {
            null => null,
            bool flag => flag ? "TRUE" : "FALSE",
            DateOnly date => date.ToString("yyyy-MM-dd", System.Globalization.CultureInfo.InvariantCulture),
            decimal number => number.ToString(System.Globalization.CultureInfo.InvariantCulture),
            _ => Convert.ToString(value, System.Globalization.CultureInfo.InvariantCulture),
        };
        void Check<T>(string key, T oldValue, T newValue)
        {
            if (!EqualityComparer<T>.Default.Equals(oldValue, newValue))
            {
                changes.Add(new FieldChange(key, Text(oldValue), Text(newValue)));
            }
        }

        Check("customerName", before.CustomerName, after.CustomerName);
        Check("customerLetter", before.CustomerLetter, after.CustomerLetter);
        Check("itemName", before.ItemName, after.ItemName);
        Check("mCode", before.MCode, after.MCode);
        Check("itemCode", before.ItemCode, after.ItemCode);
        Check("productType", before.ProductType, after.ProductType);
        Check("status", before.Status, after.Status);
        Check("approved", before.Approved, after.Approved);
        Check("sampleOrderRef", before.SampleOrderRef, after.SampleOrderRef);
        Check("oldRegion", before.OldRegion, after.OldRegion);
        Check("sampleSavedDate", before.SampleSavedDate, after.SampleSavedDate);
        Check("po", before.Po, after.Po);
        Check("productionOrderRef", before.ProductionOrderRef, after.ProductionOrderRef);
        Check("note", before.Note, after.Note);
        Check("printedAtText", before.PrintedAtText, after.PrintedAtText);
        Check("discName", before.DiscName, after.DiscName);
        Check("soi", before.Soi, after.Soi);
        Check("maso", before.Maso, after.Maso);
        Check("denier", before.Denier, after.Denier);
        if (before.PriceAmount != after.PriceAmount || before.PriceCurrency != after.PriceCurrency)
        {
            changes.Add(new FieldChange(
                "price",
                before.PriceAmount is null ? null : $"{Text(before.PriceAmount)} {before.PriceCurrency}".Trim(),
                after.PriceAmount is null ? null : $"{Text(after.PriceAmount)} {after.PriceCurrency}".Trim()));
        }

        Check("region", before.Region, after.Region);
        Check("quantity", before.Quantity, after.Quantity);
        Check("internalItem", before.InternalItem, after.InternalItem);
        Check("request", before.Request, after.Request);
        return changes;
    }
}
