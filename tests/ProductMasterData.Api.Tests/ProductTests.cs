using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Dapper;
using ProductMasterData.Features.Products;

namespace ProductMasterData.Tests;

public sealed class ProductTests(TestApp app) : IClassFixture<TestApp>
{
    private static string Today => CodeGenerator.LocalDateStamp(DateTimeOffset.UtcNow);

    private async Task<long> CustomerAsync(string name, string prefix)
    {
        await using var connection = await app.OpenAsync();
        return await connection.ExecuteScalarAsync<long>(
            "insert into customers (name, code_prefix, letter) values (@name, @prefix, 'X') on conflict (lower(name)) do update set code_prefix = excluded.code_prefix returning id",
            new { name, prefix });
    }

    private static async Task<ProductResponse> ReadAsync(HttpResponseMessage response)
    {
        await ApiClient.EnsureAsync(response);
        return (await response.Content.ReadFromJsonAsync<ProductResponse>(JsonSerializerOptions.Web))!;
    }

    [Fact]
    public async Task An_empty_form_is_saved_with_a_temporary_M_CODE()
    {
        var client = await app.StaffAsync();
        var product = await ReadAsync(await client.PostAsync("/api/products", new { }));

        Assert.Matches($"^TMP-{Today}-\\d{{2}}$", product.MCode!);
        Assert.Null(product.ItemCode);
        Assert.Equal(1, product.Version);
        Assert.Equal("Nhân viên kho", product.CreatedByName);
    }

    [Fact]
    public async Task Codes_are_generated_from_the_customer_prefix_and_product_type()
    {
        var customerId = await CustomerAsync("Generated Codes Co", "GC");
        var client = await app.StaffAsync();

        var preview = await client.GetJsonAsync<NextCodesResponse>($"/api/products/next-codes?customerId={customerId}&productType=Woven%20Label");
        var first = await ReadAsync(await client.PostAsync("/api/products", new { customerId, productType = "Woven Label" }));
        var second = await ReadAsync(await client.PostAsync("/api/products", new { customerId, productType = "woven label" }));

        Assert.Equal(preview.MCode, first.MCode);
        Assert.Equal(preview.ItemCode, first.ItemCode);
        Assert.Equal($"GC-TMP-{Today}-01", first.MCode);
        Assert.Equal($"GC-TMP-{Today}-02", second.MCode);
        Assert.Equal("GC-WL-001", first.ItemCode);
        Assert.Equal("GC-WL-002", second.ItemCode);
        Assert.Equal("Woven Label", second.ProductType);
        Assert.Equal("Generated Codes Co", first.CustomerName);
    }

    [Fact]
    public async Task Item_Code_numbering_continues_after_imported_codes()
    {
        var customerId = await CustomerAsync("Continue Co", "CN");
        await using (var connection = await app.OpenAsync())
        {
            await connection.ExecuteAsync("insert into products (item_code, m_code) values ('CN-HT-089', 'CN-OLD-1'), ('CN-HT-07', 'CN-OLD-2')");
        }

        var client = await app.StaffAsync();
        var product = await ReadAsync(await client.PostAsync("/api/products", new { customerId, productType = "Hangtag" }));

        Assert.Equal("CN-HT-090", product.ItemCode);
    }

    [Fact]
    public async Task Concurrent_saves_never_share_a_generated_code()
    {
        var customerId = await CustomerAsync("Busy Co", "BZ");
        var clients = await Task.WhenAll(Enumerable.Range(0, 4).Select(_ => app.StaffAsync()));

        var responses = await Task.WhenAll(Enumerable.Range(0, 12).Select(index =>
            clients[index % clients.Length].PostAsync("/api/products", new { customerId, productType = "Sticker" })));
        var products = await Task.WhenAll(responses.Select(ReadAsync));

        Assert.Equal(12, products.Select(product => product.MCode).Distinct().Count());
        Assert.Equal(12, products.Select(product => product.ItemCode).Distinct().Count());
    }

    [Fact]
    public async Task A_typed_M_CODE_must_not_exist_anywhere()
    {
        var client = await app.StaffAsync();
        await ReadAsync(await client.PostAsync("/api/products", new { mCode = "AS-TYPED-01" }));

        var duplicate = await client.PostAsync("/api/products", new { mCode = "AS-TYPED-01" });

        Assert.Equal(HttpStatusCode.Conflict, duplicate.StatusCode);
        Assert.Equal("duplicate_m_code", await ApiClient.ErrorCodeAsync(duplicate));
    }

    [Fact]
    public async Task New_items_may_not_reuse_a_code_shared_by_legacy_duplicates()
    {
        await using (var connection = await app.OpenAsync())
        {
            var importId = await connection.ExecuteScalarAsync<long>(
                "insert into imports (file_name, sha256, worksheet, rows_inserted, duplicate_m_codes, invalid_values, created_by) values ('x', @sha, 'DATA', 2, 2, 0, 1) returning id",
                new { sha = Guid.NewGuid().ToString() });
            await connection.ExecuteAsync(
                "insert into products (m_code, m_code_legacy_duplicate, legacy_import_id, legacy_row) values ('LEG-DUP-1', true, @importId, 2), ('LEG-DUP-1', true, @importId, 3)",
                new { importId });
        }

        var client = await app.StaffAsync();
        var response = await client.PostAsync("/api/products", new { mCode = "LEG-DUP-1" });

        Assert.Equal(HttpStatusCode.Conflict, response.StatusCode);
    }

    [Fact]
    public async Task Renaming_a_legacy_duplicate_to_a_unique_code_clears_the_review_flag()
    {
        long id;
        await using (var connection = await app.OpenAsync())
        {
            var importId = await connection.ExecuteScalarAsync<long>(
                "insert into imports (file_name, sha256, worksheet, rows_inserted, duplicate_m_codes, invalid_values, created_by) values ('y', @sha, 'DATA', 2, 2, 0, 1) returning id",
                new { sha = Guid.NewGuid().ToString() });
            id = await connection.ExecuteScalarAsync<long>(
                "insert into products (m_code, m_code_legacy_duplicate, legacy_import_id, legacy_row, note) values ('LEG-DUP-2', true, @importId, 2, 'a') returning id",
                new { importId });
            await connection.ExecuteAsync(
                "insert into products (m_code, m_code_legacy_duplicate, legacy_import_id, legacy_row) values ('LEG-DUP-2', true, @importId, 3)",
                new { importId });
        }

        var client = await app.StaffAsync();
        var keep = await ReadAsync(await client.PutAsync($"/api/products/{id}", new { version = 1, mCode = "LEG-DUP-2", note = "edited" }));
        Assert.True(keep.MCodeLegacyDuplicate);

        var renamed = await ReadAsync(await client.PutAsync($"/api/products/{id}", new { version = 2, mCode = "LEG-DUP-2-B", note = "edited" }));
        Assert.False(renamed.MCodeLegacyDuplicate);
    }

    [Fact]
    public async Task Stale_edits_are_rejected()
    {
        var client = await app.StaffAsync();
        var product = await ReadAsync(await client.PostAsync("/api/products", new { note = "v1" }));
        await ReadAsync(await client.PutAsync($"/api/products/{product.Id}", new { version = 1, mCode = product.MCode, note = "v2" }));

        var stale = await client.PutAsync($"/api/products/{product.Id}", new { version = 1, mCode = product.MCode, note = "v3" });

        Assert.Equal(HttpStatusCode.Conflict, stale.StatusCode);
        Assert.Equal("version_conflict", await ApiClient.ErrorCodeAsync(stale));
    }

    [Fact]
    public async Task Only_an_admin_can_correct_an_Item_Code()
    {
        var customerId = await CustomerAsync("Item Code Fix Co", "IF");
        var staff = await app.StaffAsync();
        var product = await ReadAsync(await staff.PostAsync("/api/products", new { customerId, productType = "Sticker" }));

        var staffEdit = await ReadAsync(await staff.PutAsync($"/api/products/{product.Id}", new { version = 1, customerId, mCode = product.MCode, itemCode = "HACKED", productType = "Sticker" }));
        Assert.Equal(product.ItemCode, staffEdit.ItemCode);

        var admin = await app.AdminAsync();
        var adminEdit = await ReadAsync(await admin.PutAsync($"/api/products/{product.Id}", new { version = 2, customerId, mCode = product.MCode, itemCode = "IF-ST-900", productType = "Sticker" }));
        Assert.Equal("IF-ST-900", adminEdit.ItemCode);
    }

    [Fact]
    public async Task Price_needs_a_known_currency_and_keeps_its_precision()
    {
        var client = await app.AdminAsync();

        var noCurrency = await client.PostAsync("/api/products", new { priceAmount = "12" });
        Assert.Equal(HttpStatusCode.BadRequest, noCurrency.StatusCode);

        var tooPrecise = await client.PostAsync("/api/products", new { priceAmount = "0.00001", priceCurrency = "USD" });
        Assert.Equal(HttpStatusCode.BadRequest, tooPrecise.StatusCode);

        var product = await ReadAsync(await client.PostAsync("/api/products", new { priceAmount = "0.0350", priceCurrency = "usd" }));
        Assert.Equal("0.035", product.PriceAmount);
        Assert.Equal("USD", product.PriceCurrency);
    }

    [Fact]
    public async Task A_new_customer_typed_on_the_form_joins_the_catalog()
    {
        var client = await app.StaffAsync();
        var product = await ReadAsync(await client.PostAsync("/api/products", new
        {
            newCustomer = new { name = "Công ty Đức Thành", codePrefix = "dt" },
            productType = "Hangtag",
        }));

        Assert.Equal("Công ty Đức Thành", product.CustomerName);
        Assert.Equal("D", product.CustomerLetter);
        Assert.StartsWith("DT-TMP-", product.MCode, StringComparison.Ordinal);
        Assert.Equal("DT-HT-001", product.ItemCode);

        // The same name again reuses the customer instead of failing.
        var again = await ReadAsync(await client.PostAsync("/api/products", new { newCustomer = new { name = "CÔNG TY ĐỨC THÀNH", codePrefix = "XX" } }));
        Assert.Equal(product.CustomerId, again.CustomerId);
    }

    [Fact]
    public async Task Unknown_product_type_is_rejected()
    {
        var client = await app.StaffAsync();
        var response = await client.PostAsync("/api/products", new { productType = "Không tồn tại" });

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        var body = await response.Content.ReadFromJsonAsync<JsonElement>();
        Assert.True(body.GetProperty("errors").TryGetProperty("productType", out _));
    }

    [Fact]
    public async Task Search_ignores_accents_and_case_and_filters_combine()
    {
        var client = await app.StaffAsync();
        var marker = Guid.NewGuid().ToString("N")[..8];
        await ReadAsync(await client.PostAsync("/api/products", new { note = $"ÉP GIỮA {marker}", discName = "H-00553" }));
        await ReadAsync(await client.PostAsync("/api/products", new { note = $"cắt {marker}", discName = "H-00553" }));

        var search = await client.GetJsonAsync<ProductPageResponse>($"/api/products?q=ep%20giua%20{marker}");
        Assert.Single(search.Items);

        var filtered = await client.GetJsonAsync<ProductPageResponse>($"/api/products?q={marker}&f.discName=h-005&f.note=CAT");
        Assert.Single(filtered.Items);
        Assert.StartsWith("cắt", filtered.Items[0].Note, StringComparison.Ordinal);
    }

    [Fact]
    public async Task Search_text_with_wildcards_is_matched_literally()
    {
        var client = await app.StaffAsync();
        var marker = Guid.NewGuid().ToString("N")[..8];
        await ReadAsync(await client.PostAsync("/api/products", new { note = $"{marker} 100%" }));
        await ReadAsync(await client.PostAsync("/api/products", new { note = $"{marker} 1000" }));

        var page = await client.GetJsonAsync<ProductPageResponse>($"/api/products?q={marker}%20100%25");

        Assert.Single(page.Items);
    }

    [Fact]
    public async Task List_rejects_unknown_sort_and_filter_columns()
    {
        var client = await app.StaffAsync();

        Assert.Equal(HttpStatusCode.BadRequest, (await client.GetAsync("/api/products?sort=password_hash")).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await client.GetAsync("/api/products?f.id=1")).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await client.GetAsync("/api/products?pageSize=1000")).StatusCode);
    }

    [Fact]
    public async Task List_sorts_by_any_sheet_column_and_pages()
    {
        var client = await app.StaffAsync();
        var marker = Guid.NewGuid().ToString("N")[..8];
        foreach (var region in new[] { "B", "A", "C" })
        {
            await ReadAsync(await client.PostAsync("/api/products", new { region, note = marker }));
        }

        var page1 = await client.GetJsonAsync<ProductPageResponse>($"/api/products?q={marker}&sort=region&dir=asc&pageSize=2");
        var page2 = await client.GetJsonAsync<ProductPageResponse>($"/api/products?q={marker}&sort=region&dir=asc&pageSize=2&page=2");

        Assert.Equal(3, page1.Total);
        Assert.Equal(["A", "B"], page1.Items.Select(item => item.Region));
        Assert.Equal(["C"], page2.Items.Select(item => item.Region));
    }

    [Fact]
    public async Task Admin_deletes_softly_and_history_records_each_change()
    {
        var staff = await app.StaffAsync();
        var product = await ReadAsync(await staff.PostAsync("/api/products", new { note = "a" }));
        await ReadAsync(await staff.PutAsync($"/api/products/{product.Id}", new { version = 1, mCode = product.MCode, note = "b", region = "A" }));

        Assert.Equal(HttpStatusCode.Forbidden, (await staff.DeleteAsync($"/api/products/{product.Id}?version=2")).StatusCode);
        var admin = await app.AdminAsync();
        Assert.Equal(HttpStatusCode.NoContent, (await admin.DeleteAsync($"/api/products/{product.Id}?version=2")).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await staff.GetAsync($"/api/products/{product.Id}")).StatusCode);

        var history = await staff.GetJsonAsync<JsonElement[]>($"/api/products/{product.Id}/history");
        Assert.Equal(["product.created", "product.updated", "product.deleted"], history.Select(entry => entry.GetProperty("action").GetString()));
        Assert.Equal(["note", "region"], history[1].GetProperty("details").GetProperty("changed").EnumerateArray().Select(item => item.GetString()));
    }

    [Fact]
    public async Task Audit_log_cannot_be_rewritten()
    {
        await using var connection = await app.OpenAsync();
        await Assert.ThrowsAsync<Npgsql.PostgresException>(() => connection.ExecuteAsync("update audit_events set action = 'x'"));
        await Assert.ThrowsAsync<Npgsql.PostgresException>(() => connection.ExecuteAsync("delete from audit_events"));
    }

    [Fact]
    public async Task Items_are_grouped_into_company_folders()
    {
        var client = await app.StaffAsync();
        var marker = Guid.NewGuid().ToString("N")[..6].ToUpperInvariant();
        var company = $"FOLDER {marker} CO";
        var first = await ReadAsync(await client.PostAsync("/api/products", new { newCustomer = new { name = company, codePrefix = "fz" } }));
        await ReadAsync(await client.PostAsync("/api/products", new { customerId = first.CustomerId }));
        await ReadAsync(await client.PostAsync("/api/products", new { note = $"no company {marker}" }));

        var folders = await client.GetJsonAsync<FolderResponse[]>($"/api/products/folders?q={Uri.EscapeDataString(marker)}");
        var folder = Assert.Single(folders);
        Assert.Equal((company, 2), (folder.Name, folder.ItemCount));
        Assert.Contains(await client.GetJsonAsync<FolderResponse[]>("/api/products/folders"), entry => entry.Name is null);

        var items = await client.GetJsonAsync<ProductPageResponse>($"/api/products?customer={Uri.EscapeDataString(company)}");
        Assert.Equal(2, items.Total);
        var none = await client.GetJsonAsync<ProductPageResponse>($"/api/products?customer=__none__&q={marker}");
        Assert.Equal(1, none.Total);
    }
}
