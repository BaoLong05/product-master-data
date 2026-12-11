using System.Globalization;
using System.Text.RegularExpressions;
using ProductMasterData.Common;
using ProductMasterData.Features.Products;

namespace ProductMasterData.Features.Imports;

public sealed record ImportIssue(int Row, string Column, string Value, string Reason);

/// <summary>A sheet row converted to typed product values; the original cell values are kept in <see cref="Source"/>.</summary>
public sealed class ImportedRow
{
    public int RowNumber { get; init; }
    public DateTimeOffset? EnteredAt { get; set; }
    public string? CustomerName { get; set; }
    public string? CustomerLetter { get; set; }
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
    public string? Region { get; set; }
    public int? Quantity { get; set; }
    public string? LegacyPicUrl { get; set; }
    public string? InternalItem { get; set; }
    public string? Request { get; set; }
    public bool MCodeDuplicate { get; set; }
    public Dictionary<string, string> Source { get; } = new(StringComparer.Ordinal);
}

/// <summary>Maps rows of the legacy "DATA" sheet by header name onto product columns.</summary>
public static partial class LegacySheetMapper
{
    public const string SheetName = "DATA";

    private static readonly TimeSpan LocalOffset = TimeSpan.FromHours(7);
    private static readonly string[] DateTimeFormats = ["dd/MM/yyyy HH:mm:ss", "d/M/yyyy H:mm:ss", "dd/MM/yyyy HH:mm", "d/M/yyyy H:mm", "dd/MM/yyyy", "d/M/yyyy", "yyyy-MM-dd HH:mm:ss", "yyyy-MM-dd"];
    private static readonly string[] DateFormats = ["dd/MM/yyyy", "d/M/yyyy", "yyyy-MM-dd", "dd-MM-yyyy", "d-M-yyyy"];

    public static IReadOnlyList<string> MissingHeaders(SheetData sheet)
    {
        var present = sheet.Headers.Values.Select(Normalize).ToHashSet(StringComparer.Ordinal);
        return ProductFields.All.Select(field => field.SheetHeader).Where(header => !present.Contains(Normalize(header))).ToList();
    }

    /// <summary>
    /// Columns the old sheet pre-filled on otherwise empty rows (unticked checkbox, default region...).
    /// A row holding nothing else is a formatting leftover, not a sample, and is skipped.
    /// </summary>
    private static readonly HashSet<string> PlaceholderColumns = new(StringComparer.Ordinal)
    {
        "KH Duyệt", "Khu vực", "Status SP", "Tên Công Ty Chữ Cái",
    };

    public static (List<ImportedRow> Rows, List<ImportIssue> Issues, int SkippedPlaceholderRows) Map(SheetData sheet)
    {
        var columns = new Dictionary<string, int>(StringComparer.Ordinal);
        foreach (var (column, header) in sheet.Headers)
        {
            columns.TryAdd(Normalize(header), column);
        }

        var rows = new List<ImportedRow>(sheet.Rows.Count);
        var issues = new List<ImportIssue>();
        var skipped = 0;
        foreach (var sheetRow in sheet.Rows)
        {
            var row = new ImportedRow { RowNumber = sheetRow.RowNumber };
            SheetCell? Cell(string header) =>
                columns.TryGetValue(Normalize(header), out var column) && sheetRow.Cells.TryGetValue(column, out var cell) ? cell : null;
            void Issue(string header, SheetCell cell, string reason) =>
                issues.Add(new ImportIssue(sheetRow.RowNumber, header, Shorten(cell.Text), reason));

            foreach (var field in ProductFields.All)
            {
                if (Cell(field.SheetHeader) is { } cell)
                {
                    row.Source[field.SheetHeader] = cell.Text;
                }
            }

            if (row.Source.Count == 0)
            {
                continue;
            }

            if (row.Source.Keys.All(PlaceholderColumns.Contains))
            {
                skipped++;
                continue;
            }

            row.EnteredAt = ReadDateTime(Cell("DATE"), cell => Issue("DATE", cell, "Không phải ngày giờ hợp lệ"));
            row.CustomerName = Plain(Cell("Tên Công Ty"));
            row.ItemName = Plain(Cell("Item Name"));
            row.MCode = Plain(Cell("M.CODE"));
            row.ItemCode = Plain(Cell("Item Code"));
            row.ProductType = Plain(Cell("Product Type"));
            row.Status = Plain(Cell("Status SP"));
            row.Approved = ReadBool(Cell("KH Duyệt"), cell => Issue("KH Duyệt", cell, "Không phải TRUE/FALSE"));
            row.SampleOrderRef = Plain(Cell("Lệnh Sample/SX"));
            row.CustomerLetter = Plain(Cell("Tên Công Ty Chữ Cái"));
            row.OldRegion = Plain(Cell("Khu vực cũ"));
            row.SampleSavedDate = ReadDate(Cell("Ngày lưu mẫu"), cell => Issue("Ngày lưu mẫu", cell, "Không phải ngày hợp lệ"));
            row.Po = Plain(Cell("PO"));
            row.ProductionOrderRef = Plain(Cell("Lệnh SX (PDF)"));
            row.Note = Plain(Cell("Note"));
            row.PrintedAtText = Plain(Cell("Đã In (Ngày giờ)"));
            row.DiscName = Plain(Cell("Tên Đĩa"));
            row.Soi = Plain(Cell("SOI (실)"));
            row.Maso = Plain(Cell("MASO (실넘버)"));
            row.Denier = Plain(Cell("DENIER"));
            row.Region = Plain(Cell("Khu vực"));
            row.Quantity = ReadQuantity(Cell("Số Lượng"), cell => Issue("Số Lượng", cell, "Không phải số nguyên ≥ 0"));
            row.InternalItem = Plain(Cell("Internal Item"));
            row.Request = Plain(Cell("Request"));
            row.LegacyPicUrl = SafeUrl(Plain(Cell("PIC URL (text)"))) ?? ImageFormulaUrl(Cell("PIC (Hình)"));

            if (Cell("Giá") is { } price)
            {
                // Old prices have no currency; keep them only in the row's source values.
                Issue("Giá", price, "Giá cũ không có loại tiền – giữ trong dữ liệu gốc");
            }

            rows.Add(row);
        }

        return (rows, issues, skipped);
    }

    private static string Normalize(string header) => Spaces().Replace(header.Trim(), " ").ToUpperInvariant();

    private static string Shorten(string value) => value.Length > 120 ? value[..120] + "…" : value;

    /// <summary>Text of a value cell; formulas and error values are not data.</summary>
    private static string? Plain(SheetCell? cell) => cell switch
    {
        null or { Kind: CellKind.Formula or CellKind.Error } => null,
        { Kind: CellKind.Number or CellKind.Date } => TextUtil.Clean(cell.Number!.Value.ToString("0.###############", CultureInfo.InvariantCulture)),
        _ => TextUtil.Clean(cell.Text),
    };

    private static DateTimeOffset? ReadDateTime(SheetCell? cell, Action<SheetCell> invalid)
    {
        switch (cell)
        {
            case null or { Kind: CellKind.Formula }:
                return null;
            case { Kind: CellKind.Date or CellKind.Number, Number: { } serial } when TryFromSerial(serial, out var local):
                return new DateTimeOffset(local, LocalOffset).ToUniversalTime();
            case { Kind: CellKind.Text } when DateTime.TryParseExact(cell.Text.Trim(), DateTimeFormats, CultureInfo.InvariantCulture, DateTimeStyles.None, out var parsed):
                return new DateTimeOffset(parsed, LocalOffset).ToUniversalTime();
            default:
                invalid(cell);
                return null;
        }
    }

    private static DateOnly? ReadDate(SheetCell? cell, Action<SheetCell> invalid)
    {
        switch (cell)
        {
            case null or { Kind: CellKind.Formula }:
                return null;
            case { Kind: CellKind.Date or CellKind.Number, Number: { } serial } when TryFromSerial(serial, out var local) && local.Year is >= 1990 and <= 2100:
                return DateOnly.FromDateTime(local);
            case { Kind: CellKind.Text } when DateTime.TryParseExact(cell.Text.Trim(), DateFormats, CultureInfo.InvariantCulture, DateTimeStyles.None, out var parsed) && parsed.Year is >= 1990 and <= 2100:
                return DateOnly.FromDateTime(parsed);
            default:
                invalid(cell);
                return null;
        }
    }

    private static bool TryFromSerial(double serial, out DateTime value)
    {
        value = default;
        // Excel's valid range is 1 (1900-01-01) to 2958465 (9999-12-31).
        if (serial is < 1 or > 2_958_465 || double.IsNaN(serial))
        {
            return false;
        }

        value = DateTime.FromOADate(serial);
        return true;
    }

    private static bool? ReadBool(SheetCell? cell, Action<SheetCell> invalid)
    {
        if (cell is null || cell.Kind == CellKind.Formula)
        {
            return null;
        }

        switch (cell.Text.Trim().ToUpperInvariant())
        {
            case "TRUE" or "1" or "X" or "CÓ":
                return true;
            case "FALSE" or "0" or "KHÔNG":
                return false;
            default:
                invalid(cell);
                return null;
        }
    }

    private static int? ReadQuantity(SheetCell? cell, Action<SheetCell> invalid)
    {
        if (cell is null || cell.Kind == CellKind.Formula)
        {
            return null;
        }

        if (cell.Number is { } number && number >= 0 && number <= int.MaxValue && number == Math.Floor(number))
        {
            return (int)number;
        }

        if (int.TryParse(cell.Text.Trim(), NumberStyles.None, CultureInfo.InvariantCulture, out var parsed))
        {
            return parsed;
        }

        invalid(cell);
        return null;
    }

    /// <summary>The URL inside an <c>=IMAGE("...")</c> formula, read as text and never fetched.</summary>
    private static string? ImageFormulaUrl(SheetCell? cell) =>
        cell is { Kind: CellKind.Formula } && QuotedUrl().Match(cell.Text) is { Success: true } match ? SafeUrl(match.Groups[1].Value) : null;

    private static string? SafeUrl(string? value) =>
        value is not null && Uri.TryCreate(value, UriKind.Absolute, out var uri) && uri.Scheme is "https" or "http" ? value : null;

    [GeneratedRegex("\\s+")]
    private static partial Regex Spaces();

    [GeneratedRegex("\"(https?://[^\"]+)\"", RegexOptions.IgnoreCase)]
    private static partial Regex QuotedUrl();
}
