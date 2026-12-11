namespace ProductMasterData.Features.Products;

public enum FieldKind
{
    Text,
    Date,
    DateTime,
    Boolean,
    Integer,
    Price,
}

/// <summary>One column of the legacy DATA sheet as stored in <c>products</c>.</summary>
/// <param name="Key">API key (camelCase), used for sorting, filtering and change history.</param>
/// <param name="Column">SQL column; only ever taken from this allowlist, never from user input.</param>
/// <param name="SheetHeader">Header in the legacy Excel sheet.</param>
public sealed record ProductField(string Key, string Column, string SheetHeader, FieldKind Kind, bool Filterable, bool Sortable);

/// <summary>The single definition of the 27 sheet columns used by listing, sorting, filtering and import.</summary>
public static class ProductFields
{
    public static readonly IReadOnlyList<ProductField> All =
    [
        new("enteredAt", "entered_at", "DATE", FieldKind.DateTime, false, true),
        new("customerName", "customer_name", "Tên Công Ty", FieldKind.Text, true, true),
        new("itemName", "item_name", "Item Name", FieldKind.Text, true, true),
        new("mCode", "m_code", "M.CODE", FieldKind.Text, true, true),
        new("itemCode", "item_code", "Item Code", FieldKind.Text, true, true),
        new("productType", "product_type", "Product Type", FieldKind.Text, true, true),
        new("status", "status", "Status SP", FieldKind.Text, true, true),
        new("approved", "approved", "KH Duyệt", FieldKind.Boolean, false, true),
        new("sampleOrderRef", "sample_order_ref", "Lệnh Sample/SX", FieldKind.Text, true, true),
        new("customerLetter", "customer_letter", "Tên Công Ty Chữ Cái", FieldKind.Text, true, true),
        new("oldRegion", "old_region", "Khu vực cũ", FieldKind.Text, true, true),
        new("sampleSavedDate", "sample_saved_date", "Ngày lưu mẫu", FieldKind.Date, false, true),
        new("picImage", "legacy_pic_url", "PIC (Hình)", FieldKind.Text, false, false),
        new("po", "po", "PO", FieldKind.Text, true, true),
        new("productionOrderRef", "production_order_ref", "Lệnh SX (PDF)", FieldKind.Text, true, true),
        new("note", "note", "Note", FieldKind.Text, true, true),
        new("printedAtText", "printed_at_text", "Đã In (Ngày giờ)", FieldKind.Text, true, true),
        new("discName", "disc_name", "Tên Đĩa", FieldKind.Text, true, true),
        new("soi", "soi", "SOI (실)", FieldKind.Text, true, true),
        new("maso", "maso", "MASO (실넘버)", FieldKind.Text, true, true),
        new("denier", "denier", "DENIER", FieldKind.Text, true, true),
        new("price", "price_amount", "Giá", FieldKind.Price, false, true),
        new("region", "region", "Khu vực", FieldKind.Text, true, true),
        new("quantity", "quantity", "Số Lượng", FieldKind.Integer, false, true),
        new("legacyPicUrl", "legacy_pic_url", "PIC URL (text)", FieldKind.Text, false, false),
        new("internalItem", "internal_item", "Internal Item", FieldKind.Text, true, true),
        new("request", "request", "Request", FieldKind.Text, true, true),
    ];

    private static readonly Dictionary<string, ProductField> ByKey = All.ToDictionary(field => field.Key, StringComparer.Ordinal);

    public static ProductField? Find(string key) => ByKey.GetValueOrDefault(key);

    /// <summary>ORDER BY expression for a sortable key.</summary>
    public static string? SortExpression(string key) => Find(key) switch
    {
        { Sortable: true, Kind: FieldKind.Price } => "p.price_currency {dir} nulls last, p.price_amount",
        { Sortable: true, Kind: FieldKind.Text } field => $"lower(p.{field.Column})",
        { Sortable: true } field => $"p.{field.Column}",
        _ => null,
    };
}
