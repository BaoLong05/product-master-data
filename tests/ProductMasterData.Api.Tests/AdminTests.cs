using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Dapper;
using ProductMasterData.Features.Catalogs;
using ProductMasterData.Features.Products;
using ProductMasterData.Features.Users;

namespace ProductMasterData.Tests;

public sealed class AdminTests(TestApp app) : IClassFixture<TestApp>
{
    [Fact]
    public async Task Catalogs_are_seeded_and_readable_by_staff()
    {
        var staff = await app.StaffAsync();
        var catalogs = await staff.GetJsonAsync<CatalogsResponse>("/api/catalogs");

        Assert.Contains(catalogs.ProductTypes, type => type is { Name: "Woven Label", TypeCode: "WL" });
        Assert.Contains(catalogs.Currencies, currency => currency is { Code: "USD", Decimals: 4 });
        Assert.Contains(catalogs.ItemNames, item => item.Name == "HANGTAG");
    }

    [Fact]
    public async Task Admin_adds_a_currency_and_hides_it_later()
    {
        var admin = await app.AdminAsync();
        await ApiClient.EnsureAsync(await admin.PostAsync("/api/admin/currencies", new { code = "eur", name = "Euro", decimals = 2, sortOrder = 3, isActive = true }));

        var duplicate = await admin.PostAsync("/api/admin/currencies", new { code = "EUR", name = "Euro", decimals = 2 });
        Assert.Equal(HttpStatusCode.BadRequest, duplicate.StatusCode);

        await ApiClient.EnsureAsync(await admin.PutAsync("/api/admin/currencies/EUR", new { name = "Euro", decimals = 2, sortOrder = 3, isActive = false }));
        var catalogs = await admin.GetJsonAsync<CatalogsResponse>("/api/catalogs");
        Assert.Contains(catalogs.Currencies, currency => currency is { Code: "EUR", IsActive: false });
    }

    [Fact]
    public async Task Renaming_a_product_type_or_customer_follows_through_to_items()
    {
        var admin = await app.AdminAsync();
        var created = await admin.PostJsonAsync<JsonElement>("/api/admin/product-types", new { name = "Nhãn Thử", typeCode = "NT", sortOrder = 9, isActive = true });
        var typeId = created.GetProperty("id").GetInt64();
        var customer = await admin.PostJsonAsync<JsonElement>("/api/admin/customers", new { name = "Khách Đổi Tên", codePrefix = "KD", letter = "K", isActive = true });
        var customerId = customer.GetProperty("id").GetInt64();

        var staff = await app.StaffAsync();
        var product = await staff.PostJsonAsync<ProductResponse>("/api/products", new { customerId, productType = "Nhãn Thử" });
        Assert.Equal("KD-NT-001", product.ItemCode);

        await ApiClient.EnsureAsync(await admin.PutAsync($"/api/admin/product-types/{typeId}", new { name = "Nhãn Thử Mới", typeCode = "NT", sortOrder = 9, isActive = true }));
        await ApiClient.EnsureAsync(await admin.PutAsync($"/api/admin/customers/{customerId}", new { name = "Khách Tên Mới", codePrefix = "KD", letter = "K", isActive = true }));

        var reloaded = await staff.GetJsonAsync<ProductResponse>($"/api/products/{product.Id}");
        Assert.Equal("Nhãn Thử Mới", reloaded.ProductType);
        Assert.Equal("Khách Tên Mới", reloaded.CustomerName);

        Assert.Equal(HttpStatusCode.NotFound, (await admin.PutAsync("/api/admin/customers/999999", new { name = "x", codePrefix = "X" })).StatusCode);
        var badPrefix = await admin.PostAsync("/api/admin/customers", new { name = "Prefix sai", codePrefix = "quá-dài-lắm" });
        Assert.Equal(HttpStatusCode.BadRequest, badPrefix.StatusCode);
    }

    [Fact]
    public async Task Admin_manages_accounts()
    {
        var admin = await app.AdminAsync();
        var created = await admin.PostJsonAsync<UserResponse>("/api/admin/users", new { userName = "nv-moi", displayName = "Nhân viên mới", role = "staff", password = "password-moi-1" });
        Assert.Equal("staff", created.Role);

        var duplicate = await admin.PostAsync("/api/admin/users", new { userName = "NV-MOI", displayName = "x", role = "staff", password = "password-moi-1" });
        Assert.Equal(HttpStatusCode.BadRequest, duplicate.StatusCode);

        var users = await admin.GetJsonAsync<UserResponse[]>("/api/admin/users");
        Assert.Contains(users, user => user.UserName == "nv-moi" && user.CreatedAt > DateTimeOffset.UtcNow.AddMinutes(-5));

        await ApiClient.EnsureAsync(await admin.PostAsync($"/api/admin/users/{created.Id}/password", new { password = "password-moi-2" }));
        await app.SignInAsync("nv-moi", "password-moi-2");
    }

    [Fact]
    public async Task Import_history_lists_committed_files()
    {
        var admin = await app.AdminAsync();
        var workbook = ImportTests.Workbook("DATA", new object?[] { null, null, null, $"HIST-{Guid.NewGuid():N}" });
        var response = await admin.UploadAsync("/api/admin/imports/preview", "file", workbook, "lich-su.xlsx", "application/octet-stream");
        var preview = await response.Content.ReadFromJsonAsync<JsonElement>();
        await admin.PostJsonAsync<JsonElement>($"/api/admin/imports/{preview.GetProperty("token").GetString()}/commit");

        var history = await admin.GetJsonAsync<JsonElement[]>("/api/admin/imports");
        var entry = Assert.Single(history, item => item.GetProperty("fileName").GetString() == "lich-su.xlsx");
        Assert.Equal(1, entry.GetProperty("rowsInserted").GetInt32());
        Assert.Equal("Quản trị", entry.GetProperty("createdByName").GetString());
    }

    [Fact]
    public async Task An_import_preview_belongs_to_the_admin_who_made_it()
    {
        var admin = await app.AdminAsync();
        var workbook = ImportTests.Workbook("DATA", new object?[] { null, null, null, $"OWN-{Guid.NewGuid():N}" });
        var response = await admin.UploadAsync("/api/admin/imports/preview", "file", workbook, "a.xlsx", "application/octet-stream");
        var token = (await response.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("token").GetString();

        await app.CreateUserAsync("admin2", "Admin 2", "admin", "admin2-password");
        var otherAdmin = await app.SignInAsync("admin2", "admin2-password");
        var commit = await otherAdmin.PostAsync($"/api/admin/imports/{token}/commit");

        Assert.Equal(HttpStatusCode.Gone, commit.StatusCode);
        await using var connection = await app.OpenAsync();
        Assert.Equal(0, await connection.ExecuteScalarAsync<int>("select count(*) from imports where file_name = 'a.xlsx'"));
    }
}
