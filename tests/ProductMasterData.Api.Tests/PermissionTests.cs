using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using ProductMasterData.Common;
using ProductMasterData.Features.Products;
using ProductMasterData.Features.Users;
using SkiaSharp;

namespace ProductMasterData.Tests;

public sealed class PermissionTests(TestApp app) : IClassFixture<TestApp>
{
    private const string Password = "mat-khau-thu-123";

    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);

    private async Task<(long Id, ApiClient Client)> UserWithAsync(params string[] permissions)
    {
        var userName = "u" + Guid.NewGuid().ToString("N")[..10];
        var id = await app.CreateUserAsync(userName, "Thử quyền", Roles.Staff, Password, permissions);
        return (id, await app.SignInAsync(userName, Password));
    }

    private static async Task<ProductResponse> ReadAsync(HttpResponseMessage response)
    {
        await ApiClient.EnsureAsync(response);
        return (await response.Content.ReadFromJsonAsync<ProductResponse>(Json))!;
    }

    [Fact]
    public async Task Without_the_price_permission_prices_read_as_zero_and_stay_untouched()
    {
        var admin = await app.AdminAsync();
        var priced = await ReadAsync(await admin.PostAsync("/api/products", new { note = "có giá", priceAmount = "1.25", priceCurrency = "USD" }));
        var (_, staff) = await UserWithAsync(Permissions.ProductsView, Permissions.ProductsCreate, Permissions.ProductsEdit);

        var seen = await staff.GetJsonAsync<ProductResponse>($"/api/products/{priced.Id}");
        Assert.Equal("0", seen.PriceAmount);
        Assert.Null(seen.PriceCurrency);
        var page = await staff.GetJsonAsync<ProductPageResponse>("/api/products?pageSize=200");
        Assert.All(page.Items, item => Assert.Equal("0", item.PriceAmount));

        // Sorting by price would reveal the order of the hidden values.
        Assert.Equal(HttpStatusCode.BadRequest, (await staff.GetAsync("/api/products?sort=price")).StatusCode);

        // An edit without the permission keeps the stored price, whatever is sent.
        await ReadAsync(await staff.PutAsync($"/api/products/{priced.Id}", new { version = priced.Version, mCode = priced.MCode, note = "sửa", priceAmount = "9", priceCurrency = "VND" }));
        var afterEdit = await admin.GetJsonAsync<ProductResponse>($"/api/products/{priced.Id}");
        Assert.Equal(("1.25", "USD"), (afterEdit.PriceAmount, afterEdit.PriceCurrency));

        // A new item from them never gets a price.
        var created = await ReadAsync(await staff.PostAsync("/api/products", new { priceAmount = "5", priceCurrency = "USD" }));
        var stored = await admin.GetJsonAsync<ProductResponse>($"/api/products/{created.Id}");
        Assert.Null(stored.PriceAmount);

        // The history does not show that the price was changed.
        await ReadAsync(await admin.PutAsync($"/api/products/{priced.Id}", new { version = afterEdit.Version, mCode = priced.MCode, note = "sửa", priceAmount = "2", priceCurrency = "USD" }));
        var adminHistory = await admin.GetJsonAsync<JsonElement[]>($"/api/products/{priced.Id}/history");
        var staffHistory = await staff.GetJsonAsync<JsonElement[]>($"/api/products/{priced.Id}/history");
        Assert.Contains("price", adminHistory[^1].GetProperty("details").GetProperty("changed").EnumerateArray().Select(entry => entry.GetString()));
        Assert.DoesNotContain("price", staffHistory[^1].GetProperty("details").GetProperty("changed").EnumerateArray().Select(entry => entry.GetString()));
    }

    [Fact]
    public async Task A_permission_granted_by_the_admin_applies_to_an_open_session()
    {
        var admin = await app.AdminAsync();
        var priced = await ReadAsync(await admin.PostAsync("/api/products", new { priceAmount = "3", priceCurrency = "USD" }));
        var (id, staff) = await UserWithAsync(Permissions.ProductsView);
        Assert.Equal("0", (await staff.GetJsonAsync<ProductResponse>($"/api/products/{priced.Id}")).PriceAmount);

        await ApiClient.EnsureAsync(await admin.PutAsync($"/api/admin/users/{id}", new
        {
            displayName = "Thử quyền",
            role = "staff",
            isActive = true,
            permissions = new[] { Permissions.PricesView, Permissions.ProductsView },
        }));

        Assert.Equal("3", (await staff.GetJsonAsync<ProductResponse>($"/api/products/{priced.Id}")).PriceAmount);
        var me = await staff.GetJsonAsync<JsonElement>("/api/auth/me");
        Assert.Equal([Permissions.ProductsView, Permissions.PricesView], me.GetProperty("permissions").EnumerateArray().Select(entry => entry.GetString()));

        // Taking it away works the same way.
        await ApiClient.EnsureAsync(await admin.PutAsync($"/api/admin/users/{id}", new { displayName = "Thử quyền", role = "staff", isActive = true, permissions = Array.Empty<string>() }));
        Assert.Equal(HttpStatusCode.Forbidden, (await staff.GetAsync("/api/products")).StatusCode);
    }

    [Fact]
    public async Task Each_screen_needs_its_own_permission()
    {
        var (_, nobody) = await UserWithAsync();
        Assert.Equal(HttpStatusCode.Forbidden, (await nobody.GetAsync("/api/products")).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await nobody.PostAsync("/api/products", new { note = "x" })).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await nobody.GetAsync("/api/products/next-codes")).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await nobody.PostAsync("/api/admin/currencies", new { code = "JPY", name = "Yên", decimals = 0 })).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await nobody.GetAsync("/api/admin/legacy-photos/abc")).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await nobody.GetAsync("/api/catalogs")).StatusCode);

        var (_, manager) = await UserWithAsync(Permissions.CatalogsManage, Permissions.ProductsDelete, Permissions.ProductsView);
        await ApiClient.EnsureAsync(await manager.PostAsync("/api/admin/currencies", new { code = "JPY", name = "Yên", decimals = 0 }));

        var admin = await app.AdminAsync();
        var product = await ReadAsync(await admin.PostAsync("/api/products", new { note = "xóa" }));
        Assert.Equal(HttpStatusCode.NoContent, (await manager.DeleteAsync($"/api/products/{product.Id}?version={product.Version}")).StatusCode);

        // Accounts stay admin-only, whatever else a staff member holds.
        var (_, everything) = await UserWithAsync([.. Permissions.All]);
        Assert.Equal(HttpStatusCode.Forbidden, (await everything.GetAsync("/api/admin/users")).StatusCode);
    }

    [Fact]
    public async Task Entry_only_staff_handle_photos_of_their_own_items_only()
    {
        var (_, entry) = await UserWithAsync(Permissions.ProductsCreate);
        var own = await ReadAsync(await entry.PostAsync("/api/products", new { note = "của tôi" }));
        var upload = await entry.UploadAsync($"/api/products/{own.Id}/photos/order", "file", PhotoTests.Jpeg(200, 100, SKColors.White), "a.jpg", "image/jpeg");
        await ApiClient.EnsureAsync(upload);
        var photo = (await upload.Content.ReadFromJsonAsync<PhotoResponse>(Json))!;
        Assert.Equal(HttpStatusCode.OK, (await entry.GetAsync(photo.ThumbUrl)).StatusCode);

        var admin = await app.AdminAsync();
        var other = await ReadAsync(await admin.PostAsync("/api/products", new { note = "của người khác" }));
        var otherUpload = await admin.UploadAsync($"/api/products/{other.Id}/photos/order", "file", PhotoTests.Jpeg(200, 100, SKColors.Black), "b.jpg", "image/jpeg");
        var otherPhoto = (await otherUpload.Content.ReadFromJsonAsync<PhotoResponse>(Json))!;

        Assert.Equal(HttpStatusCode.Forbidden, (await entry.UploadAsync($"/api/products/{other.Id}/photos/order", "file", PhotoTests.Jpeg(10, 10, SKColors.Red), "c.jpg", "image/jpeg")).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await entry.GetAsync(otherPhoto.ThumbUrl)).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await entry.GetAsync($"/api/products/{own.Id}")).StatusCode);
    }

    [Fact]
    public async Task Admin_sets_permissions_when_creating_an_account()
    {
        var admin = await app.AdminAsync();
        var bad = await admin.PostAsync("/api/admin/users", new { userName = "sai", displayName = "Sai", role = "staff", password = Password, permissions = new[] { "everything" } });
        Assert.Equal(HttpStatusCode.BadRequest, bad.StatusCode);

        var created = await admin.PostAsync("/api/admin/users", new
        {
            userName = "kinhdoanh",
            displayName = "Kinh doanh",
            role = "staff",
            password = Password,
            permissions = new[] { Permissions.PricesView, Permissions.ProductsView, Permissions.PricesView },
        });
        await ApiClient.EnsureAsync(created);

        var editor = await admin.PostAsync("/api/admin/users", new { userName = "suamau", displayName = "Sửa", role = "staff", password = Password, permissions = new[] { Permissions.ProductsEdit } });
        await ApiClient.EnsureAsync(editor);

        var users = await admin.GetJsonAsync<UserResponse[]>("/api/admin/users");
        Assert.Equal([Permissions.ProductsView, Permissions.ProductsEdit], users.Single(user => user.UserName == "suamau").Permissions);
        Assert.Equal([Permissions.ProductsView, Permissions.PricesView], users.Single(user => user.UserName == "kinhdoanh").Permissions);
        Assert.Equal(Permissions.All, users.Single(user => user.UserName == "admin").Permissions);
    }
}
