using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using SkiaSharp;

namespace ProductMasterData.Tests;

public sealed class PhoneCaptureTests(TestApp app) : IClassFixture<TestApp>
{
    private sealed record Session(string Token, DateTimeOffset ExpiresAt);

    private sealed record Status(bool PhoneConnected, Dictionary<string, int> Photos, DateTimeOffset ExpiresAt);

    private sealed record PhoneSession(string OwnerName, DateTimeOffset ExpiresAt);

    [Fact]
    public async Task A_photo_taken_on_the_phone_reaches_the_computer_that_showed_the_QR_code()
    {
        var computer = await app.StaffAsync();
        var session = await computer.PostJsonAsync<Session>("/api/phone-capture");
        Assert.True(session.Token.Length >= 20);

        var before = await computer.GetJsonAsync<Status>($"/api/phone-capture/{session.Token}");
        Assert.False(before.PhoneConnected);
        Assert.Empty(before.Photos);

        // The phone is not signed in: the token in the link is all it has.
        var phone = app.Anonymous();
        var opened = await phone.GetJsonAsync<PhoneSession>($"/api/phone-capture/{session.Token}/phone");
        Assert.Equal("Nhân viên kho", opened.OwnerName);
        Assert.True((await computer.GetJsonAsync<Status>($"/api/phone-capture/{session.Token}")).PhoneConnected);

        var jpeg = PhotoTests.Jpeg(300, 200, SKColors.Orange);
        await ApiClient.EnsureAsync(await phone.UploadAsync($"/api/phone-capture/{session.Token}/phone/photos/order", "file", jpeg, "lenh.jpg", "image/jpeg"));
        await ApiClient.EnsureAsync(await phone.UploadAsync($"/api/phone-capture/{session.Token}/phone/photos/sample", "file", PhotoTests.Jpeg(50, 50, SKColors.Blue), "mau.jpg", "image/jpeg"));
        var retake = await phone.UploadAsync($"/api/phone-capture/{session.Token}/phone/photos/order", "file", jpeg, "lenh2.jpg", "image/jpeg");
        await ApiClient.EnsureAsync(retake);

        var after = await computer.GetJsonAsync<Status>($"/api/phone-capture/{session.Token}");
        Assert.Equal(3, after.Photos["order"]); // a retake gets a newer number
        Assert.Equal(2, after.Photos["sample"]);

        var photo = await computer.GetAsync($"/api/phone-capture/{session.Token}/photos/order");
        Assert.Equal(HttpStatusCode.OK, photo.StatusCode);
        Assert.Equal("image/jpeg", photo.Content.Headers.ContentType?.MediaType);
        Assert.Equal(jpeg, await photo.Content.ReadAsByteArrayAsync());
    }

    [Fact]
    public async Task Only_the_computer_that_made_the_pairing_sees_its_photos()
    {
        var computer = await app.StaffAsync();
        var session = await computer.PostJsonAsync<Session>("/api/phone-capture");
        await ApiClient.EnsureAsync(await app.Anonymous().UploadAsync($"/api/phone-capture/{session.Token}/phone/photos/order", "file", PhotoTests.Jpeg(20, 20, SKColors.Red), "a.jpg", "image/jpeg"));

        var admin = await app.AdminAsync();
        Assert.Equal(HttpStatusCode.NotFound, (await admin.GetAsync($"/api/phone-capture/{session.Token}")).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await admin.GetAsync($"/api/phone-capture/{session.Token}/photos/order")).StatusCode);

        // Without signing in, nobody can read photos or the status.
        var stranger = app.Anonymous();
        Assert.Equal(HttpStatusCode.Unauthorized, (await stranger.GetAsync($"/api/phone-capture/{session.Token}/photos/order")).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await stranger.GetAsync($"/api/phone-capture/{session.Token}")).StatusCode);
    }

    [Fact]
    public async Task A_closed_or_unknown_pairing_turns_the_phone_away()
    {
        var computer = await app.StaffAsync();
        var session = await computer.PostJsonAsync<Session>("/api/phone-capture");
        Assert.Equal(HttpStatusCode.NoContent, (await computer.DeleteAsync($"/api/phone-capture/{session.Token}")).StatusCode);

        var phone = app.Anonymous();
        var open = await phone.GetAsync($"/api/phone-capture/{session.Token}/phone");
        Assert.Equal(HttpStatusCode.NotFound, open.StatusCode);
        Assert.Equal("capture_expired", await ApiClient.ErrorCodeAsync(open));
        var upload = await phone.UploadAsync("/api/phone-capture/not-a-real-token/phone/photos/order", "file", PhotoTests.Jpeg(20, 20, SKColors.Red), "a.jpg", "image/jpeg");
        Assert.Equal(HttpStatusCode.NotFound, upload.StatusCode);
    }

    [Fact]
    public async Task The_phone_can_only_send_pictures_of_the_two_kinds()
    {
        var computer = await app.StaffAsync();
        var session = await computer.PostJsonAsync<Session>("/api/phone-capture");
        var phone = app.Anonymous();

        var text = await phone.UploadAsync($"/api/phone-capture/{session.Token}/phone/photos/order", "file", "not a picture"u8.ToArray(), "a.jpg", "image/jpeg");
        Assert.Equal(HttpStatusCode.BadRequest, text.StatusCode);
        Assert.Equal("unsupported_image", await ApiClient.ErrorCodeAsync(text));

        var legacy = await phone.UploadAsync($"/api/phone-capture/{session.Token}/phone/photos/legacy", "file", PhotoTests.Jpeg(20, 20, SKColors.Red), "a.jpg", "image/jpeg");
        Assert.Equal(HttpStatusCode.NotFound, legacy.StatusCode);

        // Uploads still need the antiforgery header like every other write.
        using var form = new MultipartFormDataContent { { new ByteArrayContent(PhotoTests.Jpeg(20, 20, SKColors.Red)), "file", "a.jpg" } };
        var noCsrf = await phone.SendAsync(HttpMethod.Post, $"/api/phone-capture/{session.Token}/phone/photos/order", form, withCsrf: false);
        Assert.Equal(HttpStatusCode.BadRequest, noCsrf.StatusCode);
        Assert.Empty((await computer.GetJsonAsync<Status>($"/api/phone-capture/{session.Token}")).Photos);
    }

    [Fact]
    public async Task Someone_who_may_only_look_cannot_start_a_pairing()
    {
        await app.CreateUserAsync("xem", "Chỉ xem", "staff", "viewer-password-1", ["products.view"]);
        var viewer = await app.SignInAsync("xem", "viewer-password-1");
        Assert.Equal(HttpStatusCode.Forbidden, (await viewer.PostAsync("/api/phone-capture")).StatusCode);
    }
}
