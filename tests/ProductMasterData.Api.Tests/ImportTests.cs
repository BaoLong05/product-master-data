using System.Net;
using System.Text.Json;
using Dapper;
using DocumentFormat.OpenXml;
using DocumentFormat.OpenXml.Packaging;
using DocumentFormat.OpenXml.Spreadsheet;
using ProductMasterData.Features.Products;
using SkiaSharp;

namespace ProductMasterData.Tests;

public sealed class ImportTests(TestApp app) : IClassFixture<TestApp>
{
    private static readonly string[] Headers = ProductFields.All.Select(field => field.SheetHeader).ToArray();

    /// <summary>Cell value for the builder: string, double, bool, DateTime (date style), or "=FORMULA".</summary>
    public static byte[] Workbook(string sheetName, params object?[][] rows)
    {
        using var stream = new MemoryStream();
        using (var document = SpreadsheetDocument.Create(stream, SpreadsheetDocumentType.Workbook))
        {
            var workbook = document.AddWorkbookPart();
            workbook.Workbook = new Workbook();
            var styles = workbook.AddNewPart<WorkbookStylesPart>();
            styles.Stylesheet = new Stylesheet(
                new Fonts(new Font()),
                new Fills(new Fill()),
                new Borders(new Border()),
                new CellFormats(
                    new CellFormat { NumberFormatId = 0 },
                    new CellFormat { NumberFormatId = 22, ApplyNumberFormat = true },
                    new CellFormat { NumberFormatId = 14, ApplyNumberFormat = true }));
            var worksheet = workbook.AddNewPart<WorksheetPart>();
            var data = new SheetData();
            var all = new[] { Headers.Cast<object?>().ToArray() }.Concat(rows).ToArray();
            for (var r = 0; r < all.Length; r++)
            {
                var row = new Row { RowIndex = (uint)(r + 1) };
                for (var c = 0; c < all[r].Length; c++)
                {
                    if (all[r][c] is not { } value)
                    {
                        continue;
                    }

                    var reference = Column(c + 1) + (r + 1);
                    row.Append(value switch
                    {
                        string text when text.StartsWith('=') => new Cell { CellReference = reference, CellFormula = new CellFormula(text[1..]), CellValue = new CellValue("#NAME?"), DataType = CellValues.Error },
                        string text => new Cell { CellReference = reference, DataType = CellValues.InlineString, InlineString = new InlineString(new Text(text)) },
                        bool flag => new Cell { CellReference = reference, DataType = CellValues.Boolean, CellValue = new CellValue(flag ? "1" : "0") },
                        DateTime date => new Cell { CellReference = reference, StyleIndex = date.TimeOfDay == TimeSpan.Zero ? 2u : 1u, CellValue = new CellValue(date.ToOADate().ToString(System.Globalization.CultureInfo.InvariantCulture)) },
                        double number => new Cell { CellReference = reference, StyleIndex = c == 11 ? 2u : 0u, CellValue = new CellValue(number.ToString(System.Globalization.CultureInfo.InvariantCulture)) },
                        _ => throw new ArgumentException($"Unsupported cell value {value}"),
                    });
                }

                data.Append(row);
            }

            worksheet.Worksheet = new Worksheet(data);
            workbook.Workbook.AppendChild(new Sheets(new Sheet { Id = workbook.GetIdOfPart(worksheet), SheetId = 1, Name = sheetName }));
        }

        return stream.ToArray();
    }

    private static string Column(int index)
    {
        var name = "";
        while (index > 0)
        {
            var remainder = (index - 1) % 26;
            name = (char)('A' + remainder) + name;
            index = (index - 1) / 26;
        }

        return name;
    }

    /// <summary>A sheet row: values in sheet column order (27 columns).</summary>
    private static object?[] Row(
        string mCode,
        string company = "A.S.K VINA CO., LTD",
        string itemCode = "AS-WL-095",
        object? savedDate = null,
        object? approved = null,
        string? pic = null)
    {
        var row = new object?[27];
        row[0] = new DateTime(2026, 9, 11, 9, 53, 45);
        row[1] = company;
        row[2] = "WOVEN LABEL - sample logo";
        row[3] = mCode;
        row[4] = itemCode;
        row[5] = "Woven Label";
        row[6] = "Sample";
        row[7] = approved ?? true;
        row[8] = $"{itemCode}_MPD_1.jpg";
        row[9] = "A";
        row[11] = savedDate ?? new DateTime(2025, 3, 27);
        row[12] = pic ?? "=IMAGE(\"https://drive.usercontent.google.com/download?id=abc&export=download\")";
        row[15] = "ép giữa";
        row[17] = "H-03458B13";
        row[22] = "B";
        return row;
    }

    /// <summary>A pre-formatted empty row of the old sheet: unticked checkbox and default region only.</summary>
    private static object?[] Placeholder()
    {
        var row = new object?[27];
        row[7] = false;
        row[22] = "A";
        return row;
    }

    private static async Task<JsonElement> PreviewAsync(ApiClient client, byte[] workbook, string fileName = "Sample_Input_Form.xlsx")
    {
        var response = await client.UploadAsync("/api/admin/imports/preview", "file", workbook, fileName, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
        await ApiClient.EnsureAsync(response);
        return await System.Net.Http.Json.HttpContentJsonExtensions.ReadFromJsonAsync<JsonElement>(response.Content);
    }

    [Fact]
    public async Task Legacy_sheet_is_imported_with_typed_values_duplicates_flagged_and_sources_kept()
    {
        var marker = Guid.NewGuid().ToString("N")[..6].ToUpperInvariant();
        var workbook = Workbook("DATA",
            Row($"AS-TMP-{marker}-01"),
            Row($"AS-TMP-{marker}-02", savedDate: 18_307_452.0),
            Row($"AS-TMP-{marker}-02", approved: "C"),
            Row($"AC-TMP-{marker}-03", company: $"A&C THAILAN {marker}", itemCode: "AC-001"),
            Placeholder());
        var admin = await app.AdminAsync();

        var preview = await PreviewAsync(admin, workbook);
        Assert.Equal(4, preview.GetProperty("totalRows").GetInt32());
        Assert.Equal(1, preview.GetProperty("skippedPlaceholderRows").GetInt32());
        Assert.Equal(2, preview.GetProperty("duplicateMCodeRows").GetInt32());
        Assert.InRange(preview.GetProperty("newCustomers").GetInt32(), 1, 2);
        var reasons = preview.GetProperty("issues").EnumerateArray().Select(issue => issue.GetProperty("column").GetString()).ToList();
        Assert.Contains("Ngày lưu mẫu", reasons);
        Assert.Contains("KH Duyệt", reasons);

        var result = await admin.PostJsonAsync<JsonElement>($"/api/admin/imports/{preview.GetProperty("token").GetString()}/commit");
        Assert.Equal(4, result.GetProperty("rowsInserted").GetInt32());

        var page = await admin.GetJsonAsync<ProductPageResponse>($"/api/products?q={marker}&sort=mCode&dir=asc");
        Assert.Equal(4, page.Total);
        var first = page.Items.Single(item => item.MCode == $"AS-TMP-{marker}-01");
        Assert.False(first.MCodeLegacyDuplicate);
        Assert.Equal(new DateOnly(2025, 3, 27), first.SampleSavedDate);
        Assert.Equal(new DateTimeOffset(2026, 9, 11, 2, 53, 45, TimeSpan.Zero), first.EnteredAt);
        Assert.True(first.Approved);
        Assert.Equal("https://drive.usercontent.google.com/download?id=abc&export=download", first.LegacyPicUrl);
        Assert.Equal("AS-WL-095_MPD_1.jpg", first.SampleOrderRef);
        Assert.Equal(2, page.Items.Count(item => item.MCodeLegacyDuplicate));
        var invalidDate = page.Items.First(item => item.MCodeLegacyDuplicate && item.Approved == true);
        Assert.Null(invalidDate.SampleSavedDate);

        await using var connection = await app.OpenAsync();
        var source = await connection.ExecuteScalarAsync<string>(
            "select legacy_source ->> 'Ngày lưu mẫu' from products where id = @Id", new { invalidDate.Id });
        Assert.Equal("18307452", source);
        Assert.Equal("AC", await connection.ExecuteScalarAsync<string>(
            "select code_prefix from customers where name = @name", new { name = $"A&C THAILAN {marker}" }));

        // New items never reuse an imported code, duplicated or not.
        var staff = await app.StaffAsync();
        Assert.Equal(HttpStatusCode.Conflict, (await staff.PostAsync("/api/products", new { mCode = $"AS-TMP-{marker}-02" })).StatusCode);
    }

    [Fact]
    public async Task The_same_file_cannot_be_imported_twice()
    {
        var workbook = Workbook("DATA", Row($"ONCE-{Guid.NewGuid():N}"));
        var admin = await app.AdminAsync();
        var preview = await PreviewAsync(admin, workbook);
        await admin.PostJsonAsync<JsonElement>($"/api/admin/imports/{preview.GetProperty("token").GetString()}/commit");

        var again = await PreviewAsync(admin, workbook);
        Assert.True(again.GetProperty("alreadyImported").GetBoolean());
        var commit = await admin.PostAsync($"/api/admin/imports/{again.GetProperty("token").GetString()}/commit");
        Assert.Equal(HttpStatusCode.Conflict, commit.StatusCode);
        Assert.Equal("already_imported", await ApiClient.ErrorCodeAsync(commit));
    }

    [Fact]
    public async Task A_workbook_without_a_DATA_sheet_is_refused()
    {
        var admin = await app.AdminAsync();
        var response = await admin.UploadAsync("/api/admin/imports/preview", "file", Workbook("Sheet1", Row("X-1")), "a.xlsx", "application/octet-stream");

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        Assert.Equal("invalid_workbook", await ApiClient.ErrorCodeAsync(response));
    }

    [Fact]
    public async Task Garbage_files_are_refused_without_a_server_error()
    {
        var admin = await app.AdminAsync();
        var response = await admin.UploadAsync("/api/admin/imports/preview", "file", "PK not really a zip"u8.ToArray(), "a.xlsx", "application/octet-stream");

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
    }

    [Fact]
    public async Task Old_Drive_photos_are_linked_by_file_name_and_ambiguous_ones_are_left_alone()
    {
        var marker = Guid.NewGuid().ToString("N")[..6].ToUpperInvariant();
        var admin = await app.AdminAsync();
        var preview = await PreviewAsync(admin, Workbook("DATA",
            Row($"LP-{marker}-1", itemCode: $"LP{marker}-WL-001"),
            Row($"LP-{marker}-2", itemCode: $"LP{marker}-WL-002"),
            Row($"LP-{marker}-3", itemCode: $"LP{marker}-WL-002")));
        await admin.PostJsonAsync<JsonElement>($"/api/admin/imports/{preview.GetProperty("token").GetString()}/commit");

        var folder = Directory.CreateDirectory(Path.Combine(app.ImportRoot, marker, "PIC")).FullName;
        await File.WriteAllBytesAsync(Path.Combine(folder, $"LP{marker}-WL-001_MPD_1.jpg"), PhotoTests.Jpeg(200, 100, SKColors.Green));
        await File.WriteAllBytesAsync(Path.Combine(folder, $"LP{marker}-WL-002_MPD_1.jpg"), PhotoTests.Jpeg(200, 100, SKColors.Green));
        await File.WriteAllBytesAsync(Path.Combine(folder, "unknown.jpg"), PhotoTests.Jpeg(20, 20, SKColors.Green));
        await File.WriteAllTextAsync(Path.Combine(folder, "notes.txt"), "ignored");

        Assert.Equal("folder_not_allowed", await ApiClient.ErrorCodeAsync(await admin.PostAsync("/api/admin/legacy-photos/scan", new { folder = Path.GetTempPath() })));

        var scan = await admin.PostJsonAsync<JsonElement>("/api/admin/legacy-photos/scan", new { folder = Path.Combine(marker, "PIC") });
        Assert.Equal(3, scan.GetProperty("totalFiles").GetInt32());
        Assert.Equal(1, scan.GetProperty("matched").GetInt32());
        Assert.Single(scan.GetProperty("ambiguous").EnumerateArray());
        Assert.Equal(["unknown.jpg"], scan.GetProperty("unmatched").EnumerateArray().Select(item => item.GetString()));

        var token = scan.GetProperty("token").GetString();
        var started = await admin.PostAsync($"/api/admin/legacy-photos/{token}/commit");
        Assert.Equal(HttpStatusCode.Accepted, started.StatusCode);
        JsonElement status;
        var deadline = DateTime.UtcNow.AddSeconds(20);
        do
        {
            await Task.Delay(100);
            status = await admin.GetJsonAsync<JsonElement>($"/api/admin/legacy-photos/{token}");
        }
        while (status.GetProperty("state").GetString() is "queued" or "running" && DateTime.UtcNow < deadline);

        Assert.Equal("done", status.GetProperty("state").GetString());
        Assert.Equal(1, status.GetProperty("linked").GetInt32());

        // An order sheet photo (…_MPD_1.jpg) becomes the item's order photo.
        var item = (await admin.GetJsonAsync<ProductPageResponse>($"/api/products?f.mCode=LP-{marker}-1")).Items.Single();
        Assert.NotNull(item.Photos.Order);
        Assert.Empty(item.Photos.Legacy);

        // Scanning again finds the photo already linked.
        var rescan = await admin.PostJsonAsync<JsonElement>("/api/admin/legacy-photos/scan", new { folder = Path.Combine(marker, "PIC") });
        Assert.Equal(1, rescan.GetProperty("alreadyLinked").GetInt32());
        Assert.Equal(0, rescan.GetProperty("matched").GetInt32());
    }

    [Fact]
    public async Task Sample_photos_and_download_copies_fill_the_slots_then_become_extras()
    {
        var marker = Guid.NewGuid().ToString("N")[..6].ToUpperInvariant();
        var admin = await app.AdminAsync();
        var preview = await PreviewAsync(admin, Workbook("DATA", Row($"SP-{marker}-1", itemCode: $"SP{marker}-WL-001")));
        await admin.PostJsonAsync<JsonElement>($"/api/admin/imports/{preview.GetProperty("token").GetString()}/commit");

        var folder = Directory.CreateDirectory(Path.Combine(app.ImportRoot, marker, "Drive")).FullName;
        await File.WriteAllBytesAsync(Path.Combine(folder, $"SP{marker}-WL-001_1.jfif"), PhotoTests.Jpeg(200, 100, SKColors.Red));
        await File.WriteAllBytesAsync(Path.Combine(folder, $"SP{marker}-WL-001_1(1).jpg"), PhotoTests.Jpeg(200, 100, SKColors.Blue));
        await File.WriteAllBytesAsync(Path.Combine(folder, $"SP{marker}-WL-001_MPD_1 (1).jpg"), PhotoTests.Jpeg(200, 100, SKColors.Yellow));

        var scan = await admin.PostJsonAsync<JsonElement>("/api/admin/legacy-photos/scan", new { folder = Path.Combine(marker, "Drive") });
        Assert.Equal(3, scan.GetProperty("matched").GetInt32());
        var token = scan.GetProperty("token").GetString();
        await admin.PostAsync($"/api/admin/legacy-photos/{token}/commit");
        JsonElement status;
        var deadline = DateTime.UtcNow.AddSeconds(20);
        do
        {
            await Task.Delay(100);
            status = await admin.GetJsonAsync<JsonElement>($"/api/admin/legacy-photos/{token}");
        }
        while (status.GetProperty("state").GetString() is "queued" or "running" && DateTime.UtcNow < deadline);

        Assert.Equal(3, status.GetProperty("linked").GetInt32());
        var item = (await admin.GetJsonAsync<ProductPageResponse>($"/api/products?f.mCode=SP-{marker}-1")).Items.Single();
        await using var connection = new Npgsql.NpgsqlConnection(app.ConnectionString);
        var photos = (await Dapper.SqlMapper.QueryAsync<(string Kind, string Name)>(connection,
            "select kind, original_file_name from product_photos where product_id = @Id order by kind", new { item.Id })).ToList();
        Assert.Equal(
            [("legacy", $"SP{marker}-WL-001_1(1).jpg"), ("order", $"SP{marker}-WL-001_MPD_1 (1).jpg"), ("sample", $"SP{marker}-WL-001_1.jfif")],
            photos);
    }
}
