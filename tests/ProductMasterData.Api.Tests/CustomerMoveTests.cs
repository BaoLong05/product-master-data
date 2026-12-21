using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Dapper;
using ProductMasterData.Features.Products;

namespace ProductMasterData.Tests;

public sealed class CustomerMoveTests(TestApp app) : IClassFixture<TestApp>
{
    private sealed record MoveResult(int Moved, long CustomerId, string CustomerName, string[] Hidden);

    private async Task<long> CustomerAsync(ApiClient admin, string name, string prefix, string letter)
    {
        var customer = await admin.PostJsonAsync<JsonElement>("/api/admin/customers", new { name, codePrefix = prefix, letter, isActive = true });
        return customer.GetProperty("id").GetInt64();
    }

    private static async Task<ProductResponse> ItemAsync(ApiClient client, long customerId, string itemName)
    {
        var response = await client.PostAsync("/api/products", new { customerId, productType = "Woven Label", itemName });
        await ApiClient.EnsureAsync(response);
        return (await response.Content.ReadFromJsonAsync<ProductResponse>(JsonSerializerOptions.Web))!;
    }

    [Fact]
    public async Task Two_companies_merge_into_one_and_the_emptied_one_is_hidden()
    {
        var admin = await app.AdminAsync();
        var oldId = await CustomerAsync(admin, "Merge Old Co", "MO", "M");
        var keepId = await CustomerAsync(admin, "Merge Keep Co", "MK", "K");
        var a = await ItemAsync(admin, oldId, "A");
        var b = await ItemAsync(admin, oldId, "B");
        var kept = await ItemAsync(admin, keepId, "C");

        var moved = await admin.PostJsonAsync<MoveResult>("/api/products/move-customer", new { fromCustomers = new[] { "Merge Old Co" }, toCustomerId = keepId });
        Assert.Equal(2, moved.Moved);
        Assert.Equal("Merge Keep Co", moved.CustomerName);
        Assert.Equal(["Merge Old Co"], moved.Hidden);

        var after = await admin.GetJsonAsync<ProductResponse>($"/api/products/{a.Id}");
        Assert.Equal("Merge Keep Co", after.CustomerName);
        Assert.Equal(keepId, after.CustomerId);
        Assert.Equal("K", after.CustomerLetter);
        Assert.Equal(a.MCode, after.MCode); // codes are already on the printed cards: unchanged
        Assert.Equal(a.ItemCode, after.ItemCode);
        Assert.Equal(a.Version + 1, after.Version);

        // The move shows in the item's history like an edit.
        var history = await admin.GetJsonAsync<JsonElement[]>($"/api/products/{b.Id}/history");
        var last = history[^1];
        Assert.Equal("product.updated", last.GetProperty("action").GetString());
        Assert.Contains("customerName", last.GetProperty("details").GetProperty("changed").EnumerateArray().Select(value => value.GetString()));

        await using var connection = await app.OpenAsync();
        Assert.False(await connection.ExecuteScalarAsync<bool>("select is_active from customers where id = @oldId", new { oldId }));
        Assert.Equal(3, await connection.ExecuteScalarAsync<int>("select count(*) from products where customer_id = @keepId and deleted_at is null", new { keepId }));
        Assert.Equal(kept.Version, (await admin.GetJsonAsync<ProductResponse>($"/api/products/{kept.Id}")).Version); // already there: untouched
    }

    [Fact]
    public async Task Chosen_items_split_off_into_a_new_company()
    {
        var admin = await app.AdminAsync();
        var fromId = await CustomerAsync(admin, "Split From Co", "SF", "S");
        var a = await ItemAsync(admin, fromId, "A");
        var b = await ItemAsync(admin, fromId, "B");

        var moved = await admin.PostJsonAsync<MoveResult>("/api/products/move-customer", new
        {
            ids = new[] { b.Id },
            newCustomer = new { name = "Split New Co", codePrefix = "sn", letter = "" },
        });
        Assert.Equal(1, moved.Moved);
        Assert.Empty(moved.Hidden); // the old company still has item A

        var catalogs = await admin.GetJsonAsync<JsonElement>("/api/catalogs");
        var created = catalogs.GetProperty("customers").EnumerateArray().Single(customer => customer.GetProperty("name").GetString() == "Split New Co");
        Assert.Equal("SN", created.GetProperty("codePrefix").GetString());
        Assert.Equal(moved.CustomerId, created.GetProperty("id").GetInt64());
        Assert.Equal("Split New Co", (await admin.GetJsonAsync<ProductResponse>($"/api/products/{b.Id}")).CustomerName);
        Assert.Equal("Split From Co", (await admin.GetJsonAsync<ProductResponse>($"/api/products/{a.Id}")).CustomerName);

        // A new name that is already a company must be picked from the list instead.
        var again = await admin.PostAsync("/api/products/move-customer", new { ids = new[] { a.Id }, newCustomer = new { name = "split new co", codePrefix = "SN" } });
        Assert.Equal(HttpStatusCode.BadRequest, again.StatusCode);
    }

    [Fact]
    public async Task Moving_needs_edit_rights_and_a_new_company_needs_catalogue_rights()
    {
        var admin = await app.AdminAsync();
        var fromId = await CustomerAsync(admin, "Rights Co", "RC", "R");
        var toId = await CustomerAsync(admin, "Rights Target Co", "RT", "R");
        var item = await ItemAsync(admin, fromId, "A");

        var staff = await app.StaffAsync(); // products.edit, but not catalogs.manage
        Assert.Equal(HttpStatusCode.Forbidden, (await staff.PostAsync("/api/products/move-customer", new { ids = new[] { item.Id }, newCustomer = new { name = "Staff New Co", codePrefix = "SX" } })).StatusCode);
        var ok = await staff.PostJsonAsync<MoveResult>("/api/products/move-customer", new { ids = new[] { item.Id }, toCustomerId = toId, hideEmptied = false });
        Assert.Equal(1, ok.Moved);
        Assert.Empty(ok.Hidden);

        await app.CreateUserAsync("chixem", "Chỉ xem", "staff", "viewer-password-1", ["products.view"]);
        var viewer = await app.SignInAsync("chixem", "viewer-password-1");
        Assert.Equal(HttpStatusCode.Forbidden, (await viewer.PostAsync("/api/products/move-customer", new { ids = new[] { item.Id }, toCustomerId = fromId })).StatusCode);

        Assert.Equal(HttpStatusCode.BadRequest, (await admin.PostAsync("/api/products/move-customer", new { toCustomerId = toId })).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await admin.PostAsync("/api/products/move-customer", new { ids = new[] { item.Id } })).StatusCode);
    }
}
