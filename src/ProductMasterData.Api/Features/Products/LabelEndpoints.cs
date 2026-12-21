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

    /// <summary>
    /// Any mix of whole companies (?customer=A&amp;customer=B, or the no-company marker) and chosen items
    /// (?ids=3,1,2): companies first in the order given (each by code), then the items in their order.
    /// An item asked for twice is printed once.
    /// </summary>
    private static async Task<IResult> LabelsAsync(HttpRequest request, NpgsqlDataSource dataSource, CancellationToken cancellationToken)
    {
        var query = request.Query;
        var customers = query["customer"]
            .Select(value => TextUtil.Clean(value) ?? ProductEndpoints.NoCustomer)
            .Distinct(StringComparer.Ordinal)
            .ToList();
        var ids = query["ids"].ToString()
            .Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)
            .Select(part => long.TryParse(part, NumberStyles.None, CultureInfo.InvariantCulture, out var id) ? id : 0)
            .Where(id => id > 0)
            .Distinct()
            .Take(MaxLabels)
            .ToArray();
        if (customers.Count == 0 && ids.Length == 0)
        {
            return ApiErrors.Validation(query.ContainsKey("ids") ? "ids" : "customer", Ui.T("server.labelsIds"));
        }

        await using var connection = await dataSource.OpenConnectionAsync(cancellationToken);
        var items = new List<LabelItem>();
        var seen = new HashSet<long>();
        foreach (var customer in customers)
        {
            var noCompany = customer == ProductEndpoints.NoCustomer;
            var rows = await connection.QueryAsync<LabelRow>(new CommandDefinition(
                Select + (noCompany ? " and p.customer_name is null" : " and p.customer_name = @customer") +
                " order by p.item_code nulls last, p.m_code nulls last, p.id limit @limit",
                new { customer, limit = MaxLabels },
                cancellationToken: cancellationToken));
            items.AddRange(rows.Where(row => seen.Add(row.Id)).Select(Item));
        }

        if (ids.Length > 0)
        {
            var rows = (await connection.QueryAsync<LabelRow>(new CommandDefinition(
                Select + " and p.id = any(@ids)", new { ids }, cancellationToken: cancellationToken))).ToDictionary(row => row.Id);
            items.AddRange(ids.Where(id => rows.ContainsKey(id) && seen.Add(id)).Select(id => Item(rows[id])));
        }

        // "customer" names the company only when the page is exactly one whole company.
        var single = customers.Count == 1 && ids.Length == 0 && customers[0] != ProductEndpoints.NoCustomer ? customers[0] : null;
        return Results.Ok(new LabelResponse(single, items.Take(MaxLabels).ToList()));
    }

    private static LabelItem Item(LabelRow row) => new(
        row.Id, row.MCode, row.CustomerName, row.ItemCode, row.ItemName, row.ProductType, row.Status, row.CustomerLetter, row.Date, row.DiscName);
}
