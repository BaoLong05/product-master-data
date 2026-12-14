using System.Globalization;
using DocumentFormat.OpenXml;
using DocumentFormat.OpenXml.Packaging;
using DocumentFormat.OpenXml.Spreadsheet;

namespace ProductMasterData.Features.Imports;

public sealed class InvalidWorkbookException(string message) : Exception(message);

public enum CellKind
{
    Text,
    Number,
    Date,
    Boolean,
    Formula,
    Error,
}

/// <summary>One non-empty cell. Formulas are never evaluated: only their text is kept.</summary>
public sealed record SheetCell(CellKind Kind, string Text, double? Number = null);

public sealed record SheetRow(int RowNumber, IReadOnlyDictionary<int, SheetCell> Cells);

public sealed record SheetData(string Name, IReadOnlyDictionary<int, string> Headers, IReadOnlyList<SheetRow> Rows);

/// <summary>
/// Streams one worksheet of an .xlsx file with the Open XML SDK. Values are read as stored; formulas,
/// external links and macros are never executed and cached formula results are ignored.
/// </summary>
public static class WorkbookReader
{
    public const int MaxColumns = 100;

    private static readonly HashSet<uint> BuiltInDateFormats = [14, 15, 16, 17, 18, 19, 20, 21, 22, 45, 46, 47];

    public static SheetData Read(Stream workbook, string sheetName, int maxRows, CancellationToken cancellationToken)
    {
        SpreadsheetDocument document;
        try
        {
            document = SpreadsheetDocument.Open(workbook, false, new OpenSettings { AutoSave = false });
        }
        catch (Exception exception) when (exception is OpenXmlPackageException or InvalidDataException or FileFormatException)
        {
            throw new InvalidWorkbookException("The file is not a valid .xlsx workbook.");
        }

        using (document)
        {
            var workbookPart = document.WorkbookPart ?? throw new InvalidWorkbookException("The workbook has no sheets.");
            var sheet = workbookPart.Workbook?.Sheets?.Elements<Sheet>()
                .FirstOrDefault(item => string.Equals(item.Name?.Value?.Trim(), sheetName, StringComparison.OrdinalIgnoreCase))
                ?? throw new InvalidWorkbookException($"The workbook has no sheet named {sheetName}.");
            if (sheet.Id?.Value is not { } relationshipId || workbookPart.GetPartById(relationshipId) is not WorksheetPart worksheetPart)
            {
                throw new InvalidWorkbookException($"Sheet {sheetName} is not a worksheet.");
            }

            var sharedStrings = ReadSharedStrings(workbookPart.SharedStringTablePart, cancellationToken);
            var dateStyles = ReadDateStyles(workbookPart.WorkbookStylesPart);

            var headers = new Dictionary<int, string>();
            var rows = new List<SheetRow>();
            var headerRead = false;
            using var reader = OpenXmlReader.Create(worksheetPart);
            while (reader.Read())
            {
                if (reader.ElementType != typeof(Row) || !reader.IsStartElement)
                {
                    continue;
                }

                cancellationToken.ThrowIfCancellationRequested();
                var row = (Row)reader.LoadCurrentElement()!;
                var rowNumber = checked((int)(row.RowIndex?.Value ?? (uint)(rows.Count + (headerRead ? 2 : 1))));
                var cells = ReadCells(row, sharedStrings, dateStyles);
                if (!headerRead)
                {
                    foreach (var (column, cell) in cells)
                    {
                        if (cell.Text.Trim() is { Length: > 0 } header)
                        {
                            headers[column] = header;
                        }
                    }

                    headerRead = true;
                    continue;
                }

                if (cells.Count == 0)
                {
                    continue;
                }

                if (rows.Count >= maxRows)
                {
                    throw new InvalidWorkbookException($"The sheet has more than {maxRows} rows.");
                }

                rows.Add(new SheetRow(rowNumber, cells));
            }

            if (!headerRead)
            {
                throw new InvalidWorkbookException($"Sheet {sheetName} is empty.");
            }

            return new SheetData(sheet.Name!.Value!, headers, rows);
        }
    }

    private static Dictionary<int, SheetCell> ReadCells(Row row, string[] sharedStrings, HashSet<uint> dateStyles)
    {
        var cells = new Dictionary<int, SheetCell>();
        var position = 0;
        foreach (var cell in row.Elements<Cell>())
        {
            position++;
            var column = cell.CellReference?.Value is { } reference ? ColumnIndex(reference) : position;
            position = column;
            if (column > MaxColumns)
            {
                continue;
            }

            var value = ReadCell(cell, sharedStrings, dateStyles);
            if (value is not null)
            {
                cells[column] = value;
            }
        }

        return cells;
    }

    private static SheetCell? ReadCell(Cell cell, string[] sharedStrings, HashSet<uint> dateStyles)
    {
        if (cell.CellFormula is { } formula)
        {
            return new SheetCell(CellKind.Formula, "=" + formula.Text);
        }

        var raw = cell.CellValue?.Text;
        var type = cell.DataType?.Value;
        if (type == CellValues.InlineString)
        {
            return Text(cell.InlineString?.InnerText);
        }

        if (raw is null)
        {
            return null;
        }

        if (type == CellValues.SharedString)
        {
            return int.TryParse(raw, NumberStyles.None, CultureInfo.InvariantCulture, out var index) && index < sharedStrings.Length
                ? Text(sharedStrings[index])
                : throw new InvalidWorkbookException("The workbook has a broken shared string reference.");
        }

        if (type == CellValues.Boolean)
        {
            return new SheetCell(CellKind.Boolean, raw == "1" ? "TRUE" : "FALSE");
        }

        if (type == CellValues.Error)
        {
            return new SheetCell(CellKind.Error, raw);
        }

        if (type == CellValues.String)
        {
            return Text(raw);
        }

        if (!double.TryParse(raw, NumberStyles.Float, CultureInfo.InvariantCulture, out var number))
        {
            return Text(raw);
        }

        var isDate = cell.StyleIndex?.Value is { } style && dateStyles.Contains(style);
        return new SheetCell(isDate ? CellKind.Date : CellKind.Number, raw, number);
    }

    private static SheetCell? Text(string? value) =>
        string.IsNullOrWhiteSpace(value) ? null : new SheetCell(CellKind.Text, value);

    private static string[] ReadSharedStrings(SharedStringTablePart? part, CancellationToken cancellationToken)
    {
        if (part is null)
        {
            return [];
        }

        var strings = new List<string>();
        using var reader = OpenXmlReader.Create(part);
        while (reader.Read())
        {
            if (reader.ElementType == typeof(SharedStringItem) && reader.IsStartElement)
            {
                cancellationToken.ThrowIfCancellationRequested();
                strings.Add(((SharedStringItem)reader.LoadCurrentElement()!).InnerText);
            }
        }

        return [.. strings];
    }

    /// <summary>Indexes of cell formats (the cell "s" attribute) that display a date or time.</summary>
    private static HashSet<uint> ReadDateStyles(WorkbookStylesPart? part)
    {
        var result = new HashSet<uint>();
        var stylesheet = part?.Stylesheet;
        if (stylesheet?.CellFormats is null)
        {
            return result;
        }

        var customDateFormats = stylesheet.NumberingFormats?.Elements<NumberingFormat>()
            .Where(format => format.NumberFormatId?.Value is not null && IsDateFormatCode(format.FormatCode?.Value))
            .Select(format => format.NumberFormatId!.Value)
            .ToHashSet() ?? [];

        uint index = 0;
        foreach (var format in stylesheet.CellFormats.Elements<CellFormat>())
        {
            var id = format.NumberFormatId?.Value ?? 0;
            if (BuiltInDateFormats.Contains(id) || customDateFormats.Contains(id))
            {
                result.Add(index);
            }

            index++;
        }

        return result;
    }

    public static bool IsDateFormatCode(string? code)
    {
        if (string.IsNullOrEmpty(code))
        {
            return false;
        }

        var inQuote = false;
        var inBracket = false;
        for (var i = 0; i < code.Length; i++)
        {
            var character = code[i];
            switch (character)
            {
                case '"': inQuote = !inQuote; continue;
                case '\\': i++; continue;
                case '[': inBracket = true; continue;
                case ']': inBracket = false; continue;
            }

            if (inQuote || inBracket)
            {
                continue;
            }

            if (char.ToLowerInvariant(character) is 'd' or 'm' or 'y' or 'h' or 's')
            {
                return true;
            }
        }

        return false;
    }

    public static int ColumnIndex(string reference)
    {
        var index = 0;
        foreach (var character in reference)
        {
            if (!char.IsAsciiLetter(character))
            {
                break;
            }

            index = checked(index * 26 + char.ToUpperInvariant(character) - 'A' + 1);
        }

        return index;
    }
}
