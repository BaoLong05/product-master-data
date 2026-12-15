using System.Net;
using System.Net.Http.Json;
using System.Text.Json;

namespace ProductMasterData.Tests;

public sealed class LanguageTests(TestApp app) : IClassFixture<TestApp>
{
    [Theory]
    [InlineData(null, "Mật khẩu cần ít nhất 8 ký tự.", "Dữ liệu chưa hợp lệ")]
    [InlineData("vi", "Mật khẩu cần ít nhất 8 ký tự.", "Dữ liệu chưa hợp lệ")]
    [InlineData("en", "The password needs at least 8 characters.", "Some data is not valid")]
    [InlineData("ko", "비밀번호는 8자 이상이어야 합니다.", "입력값이 올바르지 않습니다")]
    public async Task Server_messages_follow_the_chosen_language(string? lang, string fieldMessage, string detail)
    {
        var client = await app.StaffAsync();
        if (lang is not null)
        {
            client.Http.DefaultRequestHeaders.Add("Cookie", $"pmd.lang={lang}");
        }

        try
        {
            var response = await client.PostAsync("/api/auth/password", new { currentPassword = "x", newPassword = "short" });
            Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
            var body = await response.Content.ReadFromJsonAsync<JsonElement>(JsonSerializerOptions.Web);
            Assert.Equal("validation_failed", body.GetProperty("code").GetString());
            Assert.Equal(fieldMessage, body.GetProperty("errors").GetProperty("newPassword")[0].GetString());
            Assert.StartsWith(detail, body.GetProperty("detail").GetString());
        }
        finally
        {
            client.Http.DefaultRequestHeaders.Remove("Cookie");
        }
    }

    [Fact]
    public async Task The_browser_language_is_used_when_no_language_was_chosen()
    {
        var client = await app.StaffAsync();
        client.Http.DefaultRequestHeaders.AcceptLanguage.ParseAdd("ko-KR,ko;q=0.9");
        try
        {
            var response = await client.GetAsync("/api/products?sort=nope");
            var body = await response.Content.ReadFromJsonAsync<JsonElement>(JsonSerializerOptions.Web);
            Assert.Equal("이 열로 정렬할 수 없습니다.", body.GetProperty("errors").GetProperty("sort")[0].GetString());
        }
        finally
        {
            client.Http.DefaultRequestHeaders.AcceptLanguage.Clear();
        }
    }

    [Fact]
    public void Every_text_exists_in_all_three_languages()
    {
        var folder = Path.Combine(AppContext.BaseDirectory, "../../../../../src/ProductMasterData.Api/Resources");
        var keys = new[] { "Ui.resx", "Ui.en.resx", "Ui.ko.resx" }
            .Select(file => System.Xml.Linq.XDocument.Load(Path.Combine(folder, file))
                .Root!.Elements("data").Select(e => (string)e.Attribute("name")!).ToHashSet())
            .ToList();
        Assert.True(keys[0].Count > 300);
        Assert.True(keys[0].SetEquals(keys[1]), string.Join(", ", keys[0].Except(keys[1])));
        Assert.True(keys[0].SetEquals(keys[2]), string.Join(", ", keys[0].Except(keys[2])));
    }
}
