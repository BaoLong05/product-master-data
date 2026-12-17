using System.Globalization;
using Dapper;
using Npgsql;
using ProductMasterData.Common;

namespace ProductMasterData.Features.Products;

/// <summary>One printed sample card (8 to an A4 sheet).</summary>
public sealed record LabelItem(
    long Id,
    string? MCode,
    string? CustomerName,
    string? ItemCode,
    string? ItemName,
    string? ProductType,
    string? Status,
    string? CustomerLetter,
    string? Date,
    string? DiscName);

public sealed record LabelResponse(string? Customer, IReadOnlyList<LabelItem> Items);

public static class LabelEndpoints
{
    /// <summary>Upper bound for one print run (a big company has a few hundred items).</summary>
    public const int MaxLabels = 3000;

    public static void MapLabelEndpoints(this IEndpointRouteBuilder app) =>
        app.MapGet("/api/products/labels", LabelsAsync)
            .WithTags("Products")
            .RequireAuthorization(Policies.For(Permissions.ProductsView));

    private sealed class LabelRow
    {
        public long Id { get; init; }
        public string? MCode { get; init; }
        public string? CustomerName { get; init; }
        public string? ItemCode { get; init; }
        public string? ItemName { get; init; }
        public string? ProductType { get; init; }
        public string? Status { get; init; }
        public string? CustomerLetter { get; init; }
        public string? Date { get; init; }
        public string? DiscName { get; init; }
    }

    private const string Select =
        """
        select p.id, p.m_code, p.customer_name, p.item_code, p.item_name, p.product_type, p.status, p.customer_letter,
               to_char(coalesce(p.sample_saved_date, (p.entered_at at time zone 'Asia/Bangkok')::date), 'YYYY-MM-DD') as date,
               nullif(btrim(p.disc_name), '') as disc_name
        from products p
        where p.deleted_at is null
        """;

    /// <summary>?customer=Name (or the no-company marker) for a whole company, or ?ids=3,1,2 in that order.</summary>
    private static async Task<IResult> LabelsAsync(HttpRequest request, NpgsqlDataSource dataSource, CancellationToken cancellationToken)
    {
        var query = request.Query;
        await using var connection = await dataSource.OpenConnectionAsync(cancellationToken);

        if (query.ContainsKey("ids"))
        {
            var ids = query["ids"].ToString()
                .Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)
                .Select(part => long.TryParse(part, NumberStyles.None, CultureInfo.InvariantCulture, out var id) ? id : 0)
                .Where(id => id > 0)
                .Distinct()
                .Take(MaxLabels)
                .ToArray();
            if (ids.Length == 0)
            {
                return ApiErrors.Validation("ids", Ui.T("server.labelsIds"));
            }

            var rows = (await connection.QueryAsync<LabelRow>(new CommandDefinition(
                Select + " and p.id = any(@ids)", new { ids }, cancellationToken: cancellationToken))).ToDictionary(row => row.Id);
            return Results.Ok(new LabelResponse(null, ids.Where(rows.ContainsKey).Select(id => Item(rows[id])).ToList()));
        }

        if (!query.ContainsKey("customer"))
        {
            return ApiErrors.Validation("customer", Ui.T("server.labelsIds"));
        }

        var customer = TextUtil.Clean(query["customer"]);
        var noCompany = customer is null || customer == ProductEndpoints.NoCustomer;
        var items = await connection.QueryAsync<LabelRow>(new CommandDefinition(
            Select + (noCompany ? " and p.customer_name is null" : " and p.customer_name = @customer") +
            " order by p.item_code nulls last, p.m_code nulls last, p.id limit @limit",
            new { customer, limit = MaxLabels },
            cancellationToken: cancellationToken));
        return Results.Ok(new LabelResponse(noCompany ? null : customer, items.Select(Item).ToList()));
    }

    private static LabelItem Item(LabelRow row) => new(
        row.Id, row.MCode, row.CustomerName, row.ItemCode, row.ItemName, row.ProductType, row.Status, row.CustomerLetter, row.Date, row.DiscName);
}
