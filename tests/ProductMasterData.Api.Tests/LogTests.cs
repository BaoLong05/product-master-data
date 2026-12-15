using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using ProductMasterData.Features.Products;

namespace ProductMasterData.Tests;

public sealed class LogTests(TestApp app) : IClassFixture<TestApp>
{
    private static async Task<ProductResponse> ReadAsync(HttpResponseMessage response)
    {
        await ApiClient.EnsureAsync(response);
        return (await response.Content.ReadFromJsonAsync<ProductResponse>(JsonSerializerOptions.Web))!;
    }

    [Fact]
    public async Task The_day_shows_who_added_edited_and_deleted_which_item_and_what_changed()
    {
        await app.CreateUserAsync("nhatky", "Nhật Ký", "staff", TestApp.StaffPassword, ["products.view", "products.create", "products.edit", "products.delete"]);
        var staff = await app.SignInAsync("nhatky", TestApp.StaffPassword);

        var kept = await ReadAsync(await staff.PostAsync("/api/products", new { note = "giữ", productType = "Woven Label", mCode = "LOG-KEEP-01" }));
        await ReadAsync(await staff.PutAsync($"/api/products/{kept.Id}", new { version = 1, mCode = "LOG-KEEP-01", note = "đã sửa", productType = "Woven Label" }));
        var gone = await ReadAsync(await staff.PostAsync("/api/products", new { note = "xoá", productType = "Woven Label", mCode = "LOG-GONE-01" }));
        Assert.Equal(HttpStatusCode.NoContent, (await staff.DeleteAsync($"/api/products/{gone.Id}?version=1")).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await app.Anonymous().PostAsync("/api/auth/login", new { userName = "nhatky", password = "sai-mat-khau" })).StatusCode);

        var admin = await app.AdminAsync();
        var userId = (await staff.GetJsonAsync<JsonElement>("/api/auth/me")).GetProperty("id").GetInt64();
        var day = await admin.GetJsonAsync<JsonElement>($"/api/admin/activity?userId={userId}");

        var person = Assert.Single(day.GetProperty("people").EnumerateArray());
        Assert.Equal("Nhật Ký", person.GetProperty("displayName").GetString());
        Assert.Equal(2, person.GetProperty("created").GetInt32());
        Assert.Equal(1, person.GetProperty("updated").GetInt32());
        Assert.Equal(1, person.GetProperty("deleted").GetInt32());
        Assert.Equal(1, person.GetProperty("logins").GetInt32());

        var events = day.GetProperty("events").EnumerateArray().ToList();
        Assert.Equal("product.deleted", events[0].GetProperty("action").GetString()); // newest first
        Assert.Equal("LOG-GONE-01", events[0].GetProperty("mCode").GetString());
        Assert.True(events[0].GetProperty("targetDeleted").GetBoolean());
        Assert.Equal("LOG-GONE-01", events[0].GetProperty("details").GetProperty("mCode").GetString());

        var edit = events.Single(e => e.GetProperty("action").GetString() == "product.updated");
        Assert.Equal("LOG-KEEP-01", edit.GetProperty("mCode").GetString());
        var change = Assert.Single(edit.GetProperty("details").GetProperty("changes").EnumerateArray());
        Assert.Equal("note", change.GetProperty("field").GetString());
        Assert.Equal("giữ", change.GetProperty("from").GetString());
        Assert.Equal("đã sửa", change.GetProperty("to").GetString());

        var signin = events.Single(e => e.GetProperty("action").GetString() == "auth.login");
        Assert.True(signin.GetProperty("details").TryGetProperty("ip", out _));

        // Only sign-ins, and the failed attempt is listed for everyone (no user filter).
        var signins = await admin.GetJsonAsync<JsonElement>("/api/admin/activity?category=signin");
        Assert.Contains(signins.GetProperty("events").EnumerateArray(), e => e.GetProperty("action").GetString() == "auth.login_failed"
            && e.GetProperty("details").GetProperty("userName").GetString() == "nhatky");
        Assert.All(signins.GetProperty("events").EnumerateArray(), e => Assert.StartsWith("auth.", e.GetProperty("action").GetString()));

        // Another day is empty.
        var yesterday = await admin.GetJsonAsync<JsonElement>("/api/admin/activity?date=2001-01-01");
        Assert.Equal(0, yesterday.GetProperty("total").GetInt32());

        Assert.Equal(HttpStatusCode.Forbidden, (await staff.GetAsync("/api/admin/activity")).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await staff.GetAsync("/api/admin/logs")).StatusCode);
    }

    [Fact]
    public async Task Staff_given_the_log_permission_can_read_the_logs_but_not_manage_accounts()
    {
        await app.CreateUserAsync("xemlog", "Xem Log", "staff", TestApp.StaffPassword, ["logs.view"]);
        var viewer = await app.SignInAsync("xemlog", TestApp.StaffPassword);

        Assert.Equal(HttpStatusCode.OK, (await viewer.GetAsync("/api/admin/activity")).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await viewer.GetAsync("/api/admin/activity/daily")).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await viewer.GetAsync("/api/admin/logs")).StatusCode);
        var people = await viewer.GetJsonAsync<JsonElement>("/api/admin/activity/people");
        Assert.Contains(people.EnumerateArray(), p => p.GetProperty("userName").GetString() == "admin");
        Assert.Equal(HttpStatusCode.Forbidden, (await viewer.GetAsync("/api/admin/users")).StatusCode);

        var me = await viewer.GetJsonAsync<JsonElement>("/api/auth/me");
        Assert.Equal(["logs.view"], me.GetProperty("permissions").EnumerateArray().Select(p => p.GetString()));
    }

    [Fact]
    public async Task Each_day_of_a_range_shows_how_much_each_person_did()
    {
        var mai = await app.CreateUserAsync("maingay", "Mai Ngày", "staff", TestApp.StaffPassword, ["products.view"]);
        var hoa = await app.CreateUserAsync("hoangay", "Hoa Ngày", "staff", TestApp.StaffPassword, ["products.view"]);
        await using (var connection = await app.OpenAsync())
        {
            // Times in UTC; the days are Bangkok days (UTC+7).
            await using var command = new Npgsql.NpgsqlCommand(
                """
                insert into audit_events (actor_id, action, target_type, target_id, details, occurred_at) values
                  (@mai, 'product.created', 'product', 1, '{}', '2025-03-01 02:00Z'),
                  (@mai, 'product.created', 'product', 2, '{}', '2025-03-01 16:59Z'),
                  (@mai, 'product.created', 'product', 3, '{}', '2025-03-01 17:00Z'),
                  (@mai, 'product.deleted', 'product', 3, '{}', '2025-03-02 08:00Z'),
                  (@hoa, 'product.updated', 'product', 1, '{}', '2025-03-02 09:00Z'),
                  (@hoa, 'auth.login', 'user', @hoa, '{}', '2025-03-02 01:00Z'),
                  (@hoa, 'product.created', 'product', 9, '{}', '2025-02-27 03:00Z')
                """, connection);
            command.Parameters.AddWithValue("mai", mai);
            command.Parameters.AddWithValue("hoa", hoa);
            await command.ExecuteNonQueryAsync();
        }

        var admin = await app.AdminAsync();
        var range = await admin.GetJsonAsync<JsonElement>("/api/admin/activity/daily?from=2025-02-28&to=2025-03-02");
        Assert.Equal("2025-02-28", range.GetProperty("from").GetString());
        var days = range.GetProperty("days").EnumerateArray().ToList();
        Assert.Equal(["2025-03-02", "2025-03-01", "2025-02-28"], days.Select(d => d.GetProperty("date").GetString()));

        // 1 March in Bangkok: 09:00 and 23:59 -> Mai added 2.
        var first = Assert.Single(days[1].GetProperty("people").EnumerateArray());
        Assert.Equal(mai, first.GetProperty("userId").GetInt64());
        Assert.Equal(2, first.GetProperty("created").GetInt32());

        // 2 March: Mai's 00:00 item and her delete; Hoa's edit and sign-in.
        var second = days[0].GetProperty("people").EnumerateArray().ToDictionary(p => p.GetProperty("userId").GetInt64());
        Assert.Equal(1, second[mai].GetProperty("created").GetInt32());
        Assert.Equal(1, second[mai].GetProperty("deleted").GetInt32());
        Assert.Equal(1, second[hoa].GetProperty("updated").GetInt32());
        Assert.Equal(1, second[hoa].GetProperty("logins").GetInt32());
        Assert.Equal(4, days[0].GetProperty("totals").GetProperty("total").GetInt32());

        // A quiet day is still listed, with nothing in it; 27 Feb is outside the range.
        Assert.Empty(days[2].GetProperty("people").EnumerateArray());
        Assert.Equal(0, days[2].GetProperty("totals").GetProperty("total").GetInt32());

        var people = range.GetProperty("people").EnumerateArray().ToDictionary(p => p.GetProperty("userId").GetInt64());
        Assert.Equal(3, people[mai].GetProperty("created").GetInt32());
        Assert.Equal("Hoa Ngày", people[hoa].GetProperty("displayName").GetString());
        Assert.Equal(0, people[hoa].GetProperty("created").GetInt32());

        var onlyHoa = await admin.GetJsonAsync<JsonElement>($"/api/admin/activity/daily?from=2025-02-28&to=2025-03-02&userId={hoa}");
        Assert.Equal(hoa, Assert.Single(onlyHoa.GetProperty("people").EnumerateArray()).GetProperty("userId").GetInt64());

        var staff = await app.StaffAsync();
        Assert.Equal(HttpStatusCode.Forbidden, (await staff.GetAsync("/api/admin/activity/daily")).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await staff.GetAsync("/api/admin/activity/people")).StatusCode);
    }

    [Fact]
    public async Task The_system_log_lists_requests_with_the_person_who_made_them()
    {
        var admin = await app.AdminAsync();
        await admin.GetAsync("/api/catalogs");
        await admin.GetAsync("/api/products/999999999");

        JsonElement log = default;
        for (var i = 0; i < 40; i++)
        {
            log = await admin.GetJsonAsync<JsonElement>("/api/admin/logs?q=/api/products/999999999");
            if (log.GetProperty("lines").GetArrayLength() > 0)
            {
                break;
            }

            await Task.Delay(100);
        }

        Assert.True(log.GetProperty("lines").GetArrayLength() > 0, $"folder {app.LogRoot}: {string.Join(",", Directory.Exists(app.LogRoot) ? Directory.GetFiles(app.LogRoot) : ["none"])} days {log.GetProperty("days")}");
        var line = log.GetProperty("lines")[0];
        Assert.Contains("GET /api/products/999999999 → 404", line.GetProperty("message").GetString());
        Assert.Equal("Warning", line.GetProperty("level").GetString());
        Assert.Equal("admin", line.GetProperty("userName").GetString());
        Assert.NotEmpty(log.GetProperty("days").EnumerateArray());

        var errorsOnly = await admin.GetJsonAsync<JsonElement>("/api/admin/logs?level=error&q=/api/products/999999999");
        Assert.Equal(0, errorsOnly.GetProperty("lines").GetArrayLength());
    }
}
