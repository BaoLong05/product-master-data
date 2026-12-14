using System.Diagnostics;
using System.Text.Json;
using Dapper;
using Xunit.Abstractions;

namespace ProductMasterData.Tests;

/// <summary>
/// Imports the real legacy workbook when PMD_SAMPLE_WORKBOOK points to it (the file is not committed).
/// Without the variable the test returns immediately.
/// </summary>
public sealed class RealWorkbookTests(TestApp app, ITestOutputHelper output) : IClassFixture<TestApp>
{
    [Fact]
    public async Task Real_workbook_imports_every_row()
    {
        var path = Environment.GetEnvironmentVariable("PMD_SAMPLE_WORKBOOK");
        if (string.IsNullOrEmpty(path) || !File.Exists(path))
        {
            return;
        }

        var admin = await app.AdminAsync();
        var watch = Stopwatch.StartNew();
        var response = await admin.UploadAsync("/api/admin/imports/preview", "file", await File.ReadAllBytesAsync(path), "Sample_Input_Form.xlsx", "application/octet-stream");
        await ApiClient.EnsureAsync(response);
        var preview = await System.Net.Http.Json.HttpContentJsonExtensions.ReadFromJsonAsync<JsonElement>(response.Content);
        output.WriteLine($"preview {watch.ElapsedMilliseconds} ms: rows {preview.GetProperty("totalRows")}, duplicates {preview.GetProperty("duplicateMCodeRows")}, customers {preview.GetProperty("newCustomers")}, issues {preview.GetProperty("invalidValueCount")}");
        foreach (var issue in preview.GetProperty("issues").EnumerateArray().Take(15))
        {
            output.WriteLine($"  row {issue.GetProperty("row")} [{issue.GetProperty("column")}] {issue.GetProperty("value")} - {issue.GetProperty("reason")}");
        }

        watch.Restart();
        var result = await admin.PostJsonAsync<JsonElement>($"/api/admin/imports/{preview.GetProperty("token").GetString()}/commit");
        output.WriteLine($"commit {watch.ElapsedMilliseconds} ms: {result}");

        await using var connection = await app.OpenAsync();
        var count = await connection.ExecuteScalarAsync<int>("select count(*) from products where legacy_import_id is not null");
        Assert.Equal(preview.GetProperty("totalRows").GetInt32(), count);

        watch.Restart();
        var search = await admin.GetJsonAsync<JsonElement>("/api/products?q=ep%20giua&pageSize=50");
        output.WriteLine($"search 'ep giua' {watch.ElapsedMilliseconds} ms: total {search.GetProperty("total")}");
        watch.Restart();
        var sorted = await admin.GetJsonAsync<JsonElement>("/api/products?sort=customerName&dir=asc&page=100&f.productType=woven");
        output.WriteLine($"sorted+filtered page 100 {watch.ElapsedMilliseconds} ms: total {sorted.GetProperty("total")}");
        var stats = await connection.QuerySingleAsync("select count(*) filter (where m_code_legacy_duplicate) dup, count(*) filter (where sample_saved_date is null) nodate, count(*) filter (where legacy_pic_url is not null) pic, count(distinct customer_id) customers from products");
        output.WriteLine($"stats: {stats}");
    }
}
