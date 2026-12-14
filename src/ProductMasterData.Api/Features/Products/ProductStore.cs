using System.Data.Common;
using System.Globalization;
using Dapper;
using Npgsql;
using ProductMasterData.Common;
using ProductMasterData.Features.Catalogs;

namespace ProductMasterData.Features.Products;

/// <summary>Validated values ready to be written to <c>products</c>.</summary>
public sealed class ProductValues
{
    public long? CustomerId { get; set; }
    public string? CustomerName { get; set; }
    public string? CustomerLetter { get; set; }
    public string? CustomerPrefix { get; set; }
    public string? ItemName { get; set; }
    public string? MCode { get; set; }
    public string? ItemCode { get; set; }
    public string? ProductType { get; set; }
    public string? Status { get; set; }
    public bool? Approved { get; set; }
    public string? SampleOrderRef { get; set; }
    public string? OldRegion { get; set; }
    public DateOnly? SampleSavedDate { get; set; }
    public string? Po { get; set; }
    public string? ProductionOrderRef { get; set; }
    public string? Note { get; set; }
    public string? PrintedAtText { get; set; }
    public string? DiscName { get; set; }
    public string? Soi { get; set; }
    public string? Maso { get; set; }
    public string? Denier { get; set; }
    public decimal? PriceAmount { get; set; }
    public string? PriceCurrency { get; set; }
    public string? Region { get; set; }
    public int? Quantity { get; set; }
    public string? InternalItem { get; set; }
    public string? Request { get; set; }
}

public sealed class CustomerRef
{
    public long Id { get; init; }
    public string Name { get; init; } = "";
    public string CodePrefix { get; init; } = "";
    public string Letter { get; init; } = "";
}

public static class ProductStore
{
    public const string MCodeUniqueIndex = "products_m_code_ux";

    private const string SelectProduct =
        """
        select p.*, cu.display_name as created_by_name, uu.display_name as updated_by_name
        from products p
        left join users cu on cu.id = p.created_by
        left join users uu on uu.id = p.updated_by
        """;

    public static async Task<ProductResponse?> LoadAsync(DbConnection connection, long id, bool showPrice, CancellationToken cancellationToken, DbTransaction? transaction = null)
    {
        var row = await connection.QuerySingleOrDefaultAsync<ProductRow>(new CommandDefinition(
            SelectProduct + " where p.id = @id and p.deleted_at is null", new { id }, transaction, cancellationToken: cancellationToken));
        if (row is null)
        {
            return null;
        }

        var photos = await LoadPhotosAsync(connection, [id], cancellationToken, transaction);
        return ProductResponse.From(row, photos, showPrice);
    }

    public static async Task<IReadOnlyList<PhotoRow>> LoadPhotosAsync(DbConnection connection, long[] productIds, CancellationToken cancellationToken, DbTransaction? transaction = null) =>
        productIds.Length == 0
            ? []
            : (await connection.QueryAsync<PhotoRow>(new CommandDefinition(
                """
                select id, product_id, kind, relative_path, content_type, width, height, created_at
                from product_photos where product_id = any(@productIds) and is_current
                """,
                new { productIds },
                transaction,
                cancellationToken: cancellationToken))).ToList();

    public static string SelectProductSql => SelectProduct;

    /// <summary>
    /// Validate input and resolve the customer and product type. Returns null and fills <paramref name="errors"/>
    /// when invalid. A new customer is created inside <paramref name="transaction"/>.
    /// </summary>
    public static async Task<ProductValues?> ResolveAsync(
        DbConnection connection,
        DbTransaction transaction,
        ProductInput input,
        ProductRow? existing,
        bool isAdmin,
        bool canSetPrice,
        ValidationErrors errors,
        CancellationToken cancellationToken)
    {
        var values = new ProductValues
        {
            CustomerLetter = Text(input.CustomerLetter, "customerLetter", 2, errors)?.ToUpperInvariant(),
            ItemName = Text(input.ItemName, "itemName", 300, errors),
            MCode = Text(input.MCode, "mCode", 64, errors),
            Status = Text(input.Status, "status", 50, errors),
            Approved = input.Approved,
            SampleOrderRef = Text(input.SampleOrderRef, "sampleOrderRef", 300, errors),
            OldRegion = Text(input.OldRegion, "oldRegion", 50, errors),
            SampleSavedDate = input.SampleSavedDate,
            Po = Text(input.Po, "po", 300, errors),
            ProductionOrderRef = Text(input.ProductionOrderRef, "productionOrderRef", 300, errors),
            Note = Text(input.Note, "note", 2000, errors),
            PrintedAtText = Text(input.PrintedAtText, "printedAtText", 100, errors),
            DiscName = Text(input.DiscName, "discName", 100, errors),
            Soi = Text(input.Soi, "soi", 300, errors),
            Maso = Text(input.Maso, "maso", 300, errors),
            Denier = Text(input.Denier, "denier", 300, errors),
            Region = Text(input.Region, "region", 20, errors),
            InternalItem = Text(input.InternalItem, "internalItem", 300, errors),
            Request = Text(input.Request, "request", 300, errors),
        };

        // Item Code is generated; only an admin may correct it on an existing item.
        values.ItemCode = existing is null
            ? null
            : isAdmin ? Text(input.ItemCode, "itemCode", 64, errors) : existing.ItemCode;

        if (input.Quantity is < 0)
        {
            errors.Add("quantity", "Số lượng phải ≥ 0.");
        }

        values.Quantity = input.Quantity;

        if (input.SampleSavedDate is { } date && (date.Year < 1990 || date.Year > 2100))
        {
            errors.Add("sampleSavedDate", "Ngày lưu mẫu không hợp lệ.");
        }

        if (canSetPrice)
        {
            await ResolvePriceAsync(connection, transaction, input, values, errors, cancellationToken);
        }
        else
        {
            // Someone who cannot see prices cannot set them either; an edit keeps the stored price.
            values.PriceAmount = existing?.PriceAmount;
            values.PriceCurrency = existing?.PriceCurrency;
        }
        await ResolveProductTypeAsync(connection, transaction, input, existing, values, errors, cancellationToken);
        if (errors.Any)
        {
            return null;
        }

        await ResolveCustomerAsync(connection, transaction, input, existing, values, errors, cancellationToken);
        return errors.Any ? null : values;
    }

    private static string? Text(string? value, string field, int maxLength, ValidationErrors errors)
    {
        var clean = TextUtil.Clean(value);
        if (clean is not null && clean.Length > maxLength)
        {
            errors.Add(field, $"Tối đa {maxLength} ký tự.");
        }

        return clean;
    }

    private static async Task ResolvePriceAsync(DbConnection connection, DbTransaction transaction, ProductInput input, ProductValues values, ValidationErrors errors, CancellationToken cancellationToken)
    {
        var amountText = TextUtil.Clean(input.PriceAmount);
        if (amountText is null)
        {
            return;
        }

        if (!decimal.TryParse(amountText, NumberStyles.AllowDecimalPoint, CultureInfo.InvariantCulture, out var amount)
            || amount < 0
            || amount >= 100_000_000_000_000m
            || decimal.Round(amount, 4) != amount)
        {
            errors.Add("priceAmount", "Số tiền không hợp lệ (tối đa 4 số lẻ).");
            return;
        }

        var currency = TextUtil.Clean(input.PriceCurrency)?.ToUpperInvariant();
        if (currency is null)
        {
            errors.Add("priceCurrency", "Chọn loại tiền.");
            return;
        }

        var exists = await connection.ExecuteScalarAsync<bool>(new CommandDefinition(
            "select exists (select 1 from currencies where code = @currency)", new { currency }, transaction, cancellationToken: cancellationToken));
        if (!exists)
        {
            errors.Add("priceCurrency", "Loại tiền không có trong danh mục.");
            return;
        }

        values.PriceAmount = amount;
        values.PriceCurrency = currency;
    }

    private static async Task ResolveProductTypeAsync(DbConnection connection, DbTransaction transaction, ProductInput input, ProductRow? existing, ProductValues values, ValidationErrors errors, CancellationToken cancellationToken)
    {
        var productType = TextUtil.Clean(input.ProductType);
        if (productType is null || string.Equals(productType, existing?.ProductType, StringComparison.Ordinal))
        {
            // Unchanged legacy spellings (e.g. "PRINT LABEL") stay as they are.
            values.ProductType = productType;
            return;
        }

        var name = await connection.QuerySingleOrDefaultAsync<string>(new CommandDefinition(
            "select name from product_types where lower(name) = lower(@productType)", new { productType }, transaction, cancellationToken: cancellationToken));
        if (name is null)
        {
            errors.Add("productType", "Product Type không có trong danh mục.");
            return;
        }

        values.ProductType = name;
    }

    private static async Task ResolveCustomerAsync(DbConnection connection, DbTransaction transaction, ProductInput input, ProductRow? existing, ProductValues values, ValidationErrors errors, CancellationToken cancellationToken)
    {
        if (input.NewCustomer is { } newCustomer)
        {
            var name = TextUtil.Clean(newCustomer.Name);
            var prefix = TextUtil.Clean(newCustomer.CodePrefix)?.ToUpperInvariant();
            if (name is null || name.Length > 200)
            {
                errors.Add("customerName", "Nhập tên khách hàng (tối đa 200 ký tự).");
                return;
            }

            if (!CustomerNaming.IsValidPrefix(prefix))
            {
                errors.Add("codePrefix", "Tiền tố gồm 1–6 chữ in hoa hoặc số.");
                return;
            }

            // Reuse the customer if someone created the same name meanwhile.
            var customer = await connection.QuerySingleAsync<CustomerRef>(new CommandDefinition(
                """
                with created as (
                    insert into customers (name, code_prefix, letter) values (@name, @prefix, @letter)
                    on conflict (lower(name)) do nothing
                    returning id, name, code_prefix, letter
                )
                select id, name, code_prefix, letter from created
                union all
                select id, name, code_prefix, letter from customers where lower(name) = lower(@name)
                limit 1
                """,
                new { name, prefix, letter = values.CustomerLetter ?? CustomerNaming.Letter(name) },
                transaction,
                cancellationToken: cancellationToken));
            SetCustomer(values, customer.Id, customer.Name, customer.CodePrefix, customer.Letter);
            return;
        }

        if (input.CustomerId is { } customerId)
        {
            var customer = await connection.QuerySingleOrDefaultAsync<CustomerRef>(new CommandDefinition(
                "select id, name, code_prefix, letter from customers where id = @customerId", new { customerId }, transaction, cancellationToken: cancellationToken));
            if (customer is null)
            {
                errors.Add("customerName", "Khách hàng không tồn tại.");
                return;
            }

            SetCustomer(values, customer.Id, customer.Name, customer.CodePrefix, customer.Letter);
            return;
        }

        // No customer chosen: an existing legacy item keeps its free-text company name.
        values.CustomerName = existing is { CustomerId: null } ? existing.CustomerName : null;
    }

    private static void SetCustomer(ProductValues values, long id, string name, string prefix, string letter)
    {
        values.CustomerId = id;
        values.CustomerName = name;
        values.CustomerPrefix = prefix;
        values.CustomerLetter ??= string.IsNullOrEmpty(letter) ? CustomerNaming.Letter(name) : letter;
    }

    /// <summary>True when any other item (including deleted and legacy duplicates) already uses the M.CODE.</summary>
    public static Task<bool> MCodeTakenAsync(DbConnection connection, DbTransaction transaction, string mCode, long? exceptId, CancellationToken cancellationToken) =>
        connection.ExecuteScalarAsync<bool>(new CommandDefinition(
            "select exists (select 1 from products where m_code = @mCode and (@exceptId::bigint is null or id <> @exceptId))",
            new { mCode, exceptId },
            transaction,
            cancellationToken: cancellationToken));

    public static async Task<string?> TypeCodeAsync(DbConnection connection, DbTransaction? transaction, string? productType, CancellationToken cancellationToken) =>
        productType is null
            ? null
            : await connection.QuerySingleOrDefaultAsync<string>(new CommandDefinition(
                "select type_code from product_types where lower(name) = lower(@productType)", new { productType }, transaction, cancellationToken: cancellationToken));

    public static bool IsMCodeConflict(Exception exception) =>
        exception is PostgresException postgres && postgres.IsUniqueViolation(MCodeUniqueIndex);
}
