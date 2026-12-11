using System.Net;
using System.Text.Json;
using Dapper;

namespace ProductMasterData.Tests;

public sealed class AuthTests(TestApp app) : IClassFixture<TestApp>
{
    [Fact]
    public async Task Wrong_password_is_rejected_with_a_stable_code()
    {
        var client = app.Anonymous();
        var response = await client.PostAsync("/api/auth/login", new { userName = "admin", password = "wrong-password" });

        Assert.Equal(HttpStatusCode.Unauthorized, response.StatusCode);
        Assert.Equal("invalid_credentials", await ApiClient.ErrorCodeAsync(response));
    }

    [Fact]
    public async Task Signed_in_user_sees_their_identity_and_role()
    {
        var client = await app.StaffAsync();
        var me = await client.GetJsonAsync<JsonElement>("/api/auth/me");

        Assert.Equal("kho", me.GetProperty("userName").GetString());
        Assert.Equal("staff", me.GetProperty("role").GetString());
    }

    [Fact]
    public async Task Api_requires_sign_in()
    {
        var response = await app.Anonymous().GetAsync("/api/products");

        Assert.Equal(HttpStatusCode.Unauthorized, response.StatusCode);
        Assert.Equal("unauthenticated", await ApiClient.ErrorCodeAsync(response));
    }

    [Fact]
    public async Task Writes_without_the_antiforgery_header_are_refused()
    {
        var client = await app.StaffAsync();
        var response = await client.SendAsync(HttpMethod.Post, "/api/products", new { note = "x" }, withCsrf: false);

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        Assert.Equal("invalid_csrf", await ApiClient.ErrorCodeAsync(response));
    }

    [Fact]
    public async Task Staff_cannot_use_admin_endpoints()
    {
        var client = await app.StaffAsync();

        Assert.Equal(HttpStatusCode.Forbidden, (await client.GetAsync("/api/admin/users")).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await client.PostAsync("/api/admin/currencies", new { code = "EUR", name = "Euro" })).StatusCode);
    }

    [Fact]
    public async Task Logout_ends_every_session_of_that_user()
    {
        await app.CreateUserAsync("logout-user", "Logout", "staff", "logout-password");
        var phone = await app.SignInAsync("logout-user", "logout-password");
        var desktop = await app.SignInAsync("logout-user", "logout-password");

        Assert.Equal(HttpStatusCode.NoContent, (await desktop.PostAsync("/api/auth/logout")).StatusCode);

        Assert.Equal(HttpStatusCode.Unauthorized, (await phone.GetAsync("/api/auth/me")).StatusCode);
    }

    [Fact]
    public async Task Deactivated_account_is_signed_out_immediately()
    {
        var id = await app.CreateUserAsync("leaver", "Leaver", "staff", "leaver-password");
        var leaver = await app.SignInAsync("leaver", "leaver-password");
        var admin = await app.AdminAsync();

        var response = await admin.PutAsync($"/api/admin/users/{id}", new { displayName = "Leaver", role = "staff", isActive = false });

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await leaver.GetAsync("/api/products")).StatusCode);
    }

    [Fact]
    public async Task The_last_active_admin_cannot_be_removed()
    {
        await using var connection = await app.OpenAsync();
        var adminIds = (await connection.QueryAsync<long>("select id from users where role = 'admin' and is_active")).ToList();
        var admin = await app.AdminAsync();

        // Demote every admin except one, then try the last one.
        foreach (var id in adminIds.Skip(1))
        {
            await admin.PutAsync($"/api/admin/users/{id}", new { displayName = "x", role = "staff", isActive = true });
        }

        var response = await admin.PutAsync($"/api/admin/users/{adminIds[0]}", new { displayName = "Quản trị", role = "staff", isActive = true });

        Assert.Equal(HttpStatusCode.Conflict, response.StatusCode);
        Assert.Equal("last_admin", await ApiClient.ErrorCodeAsync(response));
    }

    [Fact]
    public async Task Changing_password_keeps_this_session_and_needs_the_current_password()
    {
        await app.CreateUserAsync("changer", "Changer", "staff", "changer-password");
        var client = await app.SignInAsync("changer", "changer-password");

        var wrong = await client.PostAsync("/api/auth/password", new { currentPassword = "nope", newPassword = "new-password-1" });
        Assert.Equal(HttpStatusCode.BadRequest, wrong.StatusCode);

        var ok = await client.PostAsync("/api/auth/password", new { currentPassword = "changer-password", newPassword = "new-password-1" });
        Assert.Equal(HttpStatusCode.NoContent, ok.StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await client.GetAsync("/api/auth/me")).StatusCode);
        await app.SignInAsync("changer", "new-password-1");
    }
}
