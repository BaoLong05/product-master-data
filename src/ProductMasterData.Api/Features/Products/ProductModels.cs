using System.Globalization;

namespace ProductMasterData.Features.Products;

/// <summary>A row of <c>products</c> plus the names of the people who created/updated it.</summary>
public sealed class ProductRow
{
    public long Id { get; init; }
    public int Version { get; init; }
    public DateTime? EnteredAt { get; init; }
    public long? CustomerId { get; init; }
    public string? CustomerName { get; init; }
    public string? CustomerLetter { get; init; }
    public string? ItemName { get; init; }
    public string? MCode { get; init; }
    public bool MCodeLegacyDuplicate { get; init; }
    public string? ItemCode { get; init; }
    public string? ProductType { get; init; }
    public string? Status { get; init; }
    public bool? Approved { get; init; }
    public string? SampleOrderRef { get; init; }
    public string? OldRegion { get; init; }
    public DateOnly? SampleSavedDate { get; init; }
    public string? Po { get; init; }
    public string? ProductionOrderRef { get; init; }
    public string? Note { get; init; }
    public string? PrintedAtText { get; init; }
    public string? DiscName { get; init; }
    public string? Soi { get; init; }
    public string? Maso { get; init; }
    public string? Denier { get; init; }
    public decimal? PriceAmount { get; init; }
    public string? PriceCurrency { get; init; }
    public string? Region { get; init; }
    public int? Quantity { get; init; }
    public string? LegacyPicUrl { get; init; }
    public string? InternalItem { get; init; }
    public string? Request { get; init; }
    public DateTime CreatedAt { get; init; }
    public DateTime UpdatedAt { get; init; }
    public string? CreatedByName { get; init; }
    public string? UpdatedByName { get; init; }
}

public sealed class PhotoRow
{
    public long Id { get; init; }
    public long ProductId { get; init; }
    public string Kind { get; init; } = "";
    public string RelativePath { get; init; } = "";
    public string ContentType { get; init; } = "";
    public int Width { get; init; }
    public int Height { get; init; }
    public DateTime CreatedAt { get; init; }
}

public sealed record PhotoResponse(
    long Id,
    string Kind,
    int Width,
    int Height,
    DateTimeOffset CreatedAt,
    string ThumbUrl,
    string ViewUrl,
    string OriginalUrl)
{
    public static PhotoResponse From(PhotoRow photo) => new(
        photo.Id,
        photo.Kind,
        photo.Width,
        photo.Height,
        DateTime.SpecifyKind(photo.CreatedAt, DateTimeKind.Utc),
        $"/api/photos/{photo.Id}/thumb",
        $"/api/photos/{photo.Id}/view",
        $"/api/photos/{photo.Id}/original");
}

public sealed record ProductPhotosResponse(PhotoResponse? Order, PhotoResponse? Sample, IReadOnlyList<PhotoResponse> Legacy)
{
    public static ProductPhotosResponse From(IEnumerable<PhotoRow> photos)
    {
        var list = photos.ToList();
        return new ProductPhotosResponse(
            list.Where(photo => photo.Kind == "order").Select(PhotoResponse.From).FirstOrDefault(),
            list.Where(photo => photo.Kind == "sample").Select(PhotoResponse.From).FirstOrDefault(),
            list.Where(photo => photo.Kind == "legacy").OrderBy(photo => photo.Id).Select(PhotoResponse.From).ToList());
    }
}

public sealed record ProductResponse(
    long Id,
    int Version,
    DateTimeOffset? EnteredAt,
    long? CustomerId,
    string? CustomerName,
    string? CustomerLetter,
    string? ItemName,
    string? MCode,
    bool MCodeLegacyDuplicate,
    string? ItemCode,
    string? ProductType,
    string? Status,
    bool? Approved,
    string? SampleOrderRef,
    string? OldRegion,
    DateOnly? SampleSavedDate,
    string? Po,
    string? ProductionOrderRef,
    string? Note,
    string? PrintedAtText,
    string? DiscName,
    string? Soi,
    string? Maso,
    string? Denier,
    string? PriceAmount,
    string? PriceCurrency,
    string? Region,
    int? Quantity,
    string? LegacyPicUrl,
    string? InternalItem,
    string? Request,
    ProductPhotosResponse Photos,
    DateTimeOffset CreatedAt,
    DateTimeOffset UpdatedAt,
    string? CreatedByName,
    string? UpdatedByName)
{
    /// <param name="showPrice">False for people without the price permission: the price reads as "0" with no currency.</param>
    public static ProductResponse From(ProductRow row, IEnumerable<PhotoRow> photos, bool showPrice) => new(
        row.Id,
        row.Version,
        row.EnteredAt is { } entered ? Utc(entered) : null,
        row.CustomerId,
        row.CustomerName,
        row.CustomerLetter,
        row.ItemName,
        row.MCode,
        row.MCodeLegacyDuplicate,
        row.ItemCode,
        row.ProductType,
        row.Status,
        row.Approved,
        row.SampleOrderRef,
        row.OldRegion,
        row.SampleSavedDate,
        row.Po,
        row.ProductionOrderRef,
        row.Note,
        row.PrintedAtText,
        row.DiscName,
        row.Soi,
        row.Maso,
        row.Denier,
        showPrice ? FormatAmount(row.PriceAmount) : HiddenPrice,
        showPrice ? row.PriceCurrency : null,
        row.Region,
        row.Quantity,
        row.LegacyPicUrl,
        row.InternalItem,
        row.Request,
        ProductPhotosResponse.From(photos),
        Utc(row.CreatedAt),
        Utc(row.UpdatedAt),
        row.CreatedByName,
        row.UpdatedByName);

    public const string HiddenPrice = "0";

    private static DateTimeOffset Utc(DateTime value) => DateTime.SpecifyKind(value, DateTimeKind.Utc);

    /// <summary>Decimal as invariant text without trailing zeros: 0.0350 -> "0.035", 1250000.0000 -> "1250000".</summary>
    public static string? FormatAmount(decimal? amount) =>
        amount?.ToString("0.####", CultureInfo.InvariantCulture);
}

public sealed record ProductPageResponse(IReadOnlyList<ProductResponse> Items, int Page, int PageSize, int Total);

/// <summary>A company's "folder" of items; <c>Name</c> is null for items without a company.</summary>
public sealed record FolderResponse(string? Name, int ItemCount, DateTime? LastEnteredAt, int DuplicateCount, IReadOnlyList<string> Covers);

public sealed record NewCustomerInput(string? Name, string? CodePrefix);

public record ProductInput(
    long? CustomerId,
    NewCustomerInput? NewCustomer,
    string? CustomerLetter,
    string? ItemName,
    string? MCode,
    string? ItemCode,
    string? ProductType,
    string? Status,
    bool? Approved,
    string? SampleOrderRef,
    string? OldRegion,
    DateOnly? SampleSavedDate,
    string? Po,
    string? ProductionOrderRef,
    string? Note,
    string? PrintedAtText,
    string? DiscName,
    string? Soi,
    string? Maso,
    string? Denier,
    string? PriceAmount,
    string? PriceCurrency,
    string? Region,
    int? Quantity,
    string? InternalItem,
    string? Request);

public sealed record UpdateProductInput(
    int Version,
    long? CustomerId,
    NewCustomerInput? NewCustomer,
    string? CustomerLetter,
    string? ItemName,
    string? MCode,
    string? ItemCode,
    string? ProductType,
    string? Status,
    bool? Approved,
    string? SampleOrderRef,
    string? OldRegion,
    DateOnly? SampleSavedDate,
    string? Po,
    string? ProductionOrderRef,
    string? Note,
    string? PrintedAtText,
    string? DiscName,
    string? Soi,
    string? Maso,
    string? Denier,
    string? PriceAmount,
    string? PriceCurrency,
    string? Region,
    int? Quantity,
    string? InternalItem,
    string? Request)
    : ProductInput(CustomerId, NewCustomer, CustomerLetter, ItemName, MCode, ItemCode, ProductType, Status, Approved,
        SampleOrderRef, OldRegion, SampleSavedDate, Po, ProductionOrderRef, Note, PrintedAtText, DiscName, Soi, Maso,
        Denier, PriceAmount, PriceCurrency, Region, Quantity, InternalItem, Request);

public sealed record NextCodesResponse(string MCode, string? ItemCode);

public sealed record HistoryEntryResponse(long Id, DateTimeOffset OccurredAt, string? ActorName, string Action, System.Text.Json.JsonElement Details);
