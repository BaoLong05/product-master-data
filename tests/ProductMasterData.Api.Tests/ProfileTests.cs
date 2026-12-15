using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using SkiaSharp;

namespace ProductMasterData.Tests;

public sealed class ProfileTests(TestApp app) : IClassFixture<TestApp>
{
    private static byte[] Jpeg(int width, int height)
    {
        using var bitmap = new SKBitmap(width, height);
        using (var canvas = new SKCanvas(bitmap))
        {
            canvas.Clear(SKColors.SteelBlue);
        }

        using var image = SKImage.FromBitmap(bitmap);
        using var data = image.Encode(SKEncodedImageFormat.Jpeg, 90);
        return data.ToArray();
    }

    [Fact]
    public async Task People_edit_their_own_name_and_contact_details()
    {
        await app.CreateUserAsync("hoso", "Hồ sơ", "staff", TestApp.StaffPassword);
        var client = await app.SignInAsync("hoso", TestApp.StaffPassword);

        var me = await client.GetJsonAsync<JsonElement>("/api/auth/me");
        Assert.Equal("hoso", me.GetProperty("userName").GetString());
        Assert.Equal(JsonValueKind.Null, me.GetProperty("avatarUrl").ValueKind);

        var bad = await client.PutAsync("/api/auth/me", new { displayName = "", email = "not-an-email", phone = "abc" });
        Assert.Equal(HttpStatusCode.BadRequest, bad.StatusCode);
        var errors = (await bad.Content.ReadFromJsonAsync<JsonElement>(JsonSerializerOptions.Web)).GetProperty("errors");
        Assert.True(errors.TryGetProperty("displayName", out _));
        Assert.True(errors.TryGetProperty("email", out _));
        Assert.True(errors.TryGetProperty("phone", out _));

        var ok = await client.PutAsync("/api/auth/me", new { displayName = "  Nguyễn Văn A ", email = "a@glory.vn", phone = "+84 912 345 678" });
        await ApiClient.EnsureAsync(ok);
        me = await client.GetJsonAsync<JsonElement>("/api/auth/me");
        Assert.Equal("Nguyễn Văn A", me.GetProperty("displayName").GetString());
        Assert.Equal("a@glory.vn", me.GetProperty("email").GetString());
        Assert.Equal("+84 912 345 678", me.GetProperty("phone").GetString());

        // Empty contact fields are cleared; the role cannot be changed here.
        await ApiClient.EnsureAsync(await client.PutAsync("/api/auth/me", new { displayName = "Nguyễn Văn A", email = "", phone = (string?)null, role = "admin" }));
        me = await client.GetJsonAsync<JsonElement>("/api/auth/me");
        Assert.Equal(JsonValueKind.Null, me.GetProperty("email").ValueKind);
        Assert.Equal("staff", me.GetProperty("role").GetString());
    }

    [Fact]
    public async Task A_profile_picture_is_cropped_square_shown_to_colleagues_and_removable()
    {
        await app.CreateUserAsync("anhdaidien", "Ảnh đại diện", "staff", TestApp.StaffPassword);
        var client = await app.SignInAsync("anhdaidien", TestApp.StaffPassword);

        var upload = await client.UploadAsync("/api/auth/me/avatar", "file", Jpeg(900, 600), "me.jpg", "image/jpeg");
        await ApiClient.EnsureAsync(upload);
        var url = (await upload.Content.ReadFromJsonAsync<JsonElement>(JsonSerializerOptions.Web)).GetProperty("avatarUrl").GetString()!;
        Assert.StartsWith("/api/users/", url);

        var picture = await client.GetAsync(url);
        Assert.Equal(HttpStatusCode.OK, picture.StatusCode);
        Assert.Equal("image/jpeg", picture.Content.Headers.ContentType?.MediaType);
        using (var bitmap = SKBitmap.Decode(await picture.Content.ReadAsByteArrayAsync()))
        {
            Assert.Equal(256, bitmap.Width);
            Assert.Equal(256, bitmap.Height);
        }

        // A colleague sees it, also in the admin's account list; signed-out visitors do not.
        var admin = await app.AdminAsync();
        Assert.Equal(HttpStatusCode.OK, (await admin.GetAsync(url)).StatusCode);
        var users = await admin.GetJsonAsync<JsonElement>("/api/admin/users");
        Assert.Contains(users.EnumerateArray(), u => u.GetProperty("userName").GetString() == "anhdaidien" && u.GetProperty("avatarUrl").GetString() == url);
        var anonymous = await app.Anonymous().GetAsync(url);
        Assert.True(anonymous.StatusCode == HttpStatusCode.Unauthorized, $"{anonymous.StatusCode} {await anonymous.Content.ReadAsStringAsync()}");

        // A new picture gets a new address.
        var second = await client.UploadAsync("/api/auth/me/avatar", "file", Jpeg(400, 800), "me2.jpg", "image/jpeg");
        var url2 = (await second.Content.ReadFromJsonAsync<JsonElement>(JsonSerializerOptions.Web)).GetProperty("avatarUrl").GetString()!;
        Assert.NotEqual(url, url2);

        Assert.Equal(HttpStatusCode.BadRequest, (await client.UploadAsync("/api/auth/me/avatar", "file", "not an image"u8.ToArray(), "x.jpg", "image/jpeg")).StatusCode);

        var removed = await client.DeleteAsync("/api/auth/me/avatar");
        await ApiClient.EnsureAsync(removed);
        Assert.Equal(JsonValueKind.Null, (await removed.Content.ReadFromJsonAsync<JsonElement>(JsonSerializerOptions.Web)).GetProperty("avatarUrl").ValueKind);
        Assert.Equal(HttpStatusCode.NotFound, (await client.GetAsync(url2)).StatusCode);
    }
}
