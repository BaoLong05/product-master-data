using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using ProductMasterData.Features.Products;

namespace ProductMasterData.Tests;

public sealed class LabelTests(TestApp app) : IClassFixture<TestApp>
{
    private static async Task<ProductResponse> ReadAsync(HttpResponseMessage response)
    {
        await ApiClient.EnsureAsync(response);
        return (await response.Content.ReadFromJsonAsync<ProductResponse>(JsonSerializerOptions.Web))!;
    }

    [Fact]
    public async Task A_company_prints_all_its_cards_and_chosen_items_keep_their_order()
    {
        var admin = await app.AdminAsync();
        var customer = await admin.PostJsonAsync<JsonElement>("/api/admin/customers", new { name = "Label Print Co", codePrefix = "LP", letter = "L", isActive = true });
        var customerId = customer.GetProperty("id").GetInt64();
        var staff = await app.StaffAsync();

        var first = await ReadAsync(await staff.PostAsync("/api/products", new { customerId, productType = "Woven Label", itemName = "WOVEN LABEL - logo", status = "Sample", discName = "D-77", sampleSavedDate = "2025-03-27" }));
        var second = await ReadAsync(await staff.PostAsync("/api/products", new { customerId, productType = "Woven Label", discName = "   " }));
        var gone = await ReadAsync(await staff.PostAsync("/api/products", new { customerId, productType = "Woven Label" }));
        var other = await ReadAsync(await staff.PostAsync("/api/products", new { productType = "Woven Label", customerName = "Other Label Co" }));
        await ApiClient.EnsureAsync(await admin.DeleteAsync($"/api/products/{gone.Id}?version=1"));

        var company = await staff.GetJsonAsync<LabelResponse>("/api/products/labels?customer=Label%20Print%20Co");
        Assert.Equal("Label Print Co", company.Customer);
        Assert.Equal([first.MCode, second.MCode], company.Items.Select(item => item.MCode));
        var card = company.Items[0];
        Assert.Equal("Label Print Co", card.CustomerName);
        Assert.Equal("L", card.CustomerLetter);
        Assert.Equal("WOVEN LABEL - logo", card.ItemName);
        Assert.Equal("Sample", card.Status);
        Assert.Equal("D-77", card.DiscName);
        Assert.Equal("2025-03-27", card.Date);
        Assert.Equal(first.ItemCode, card.ItemCode);
        Assert.Null(company.Items[1].DiscName); // blank disc code: nothing to print
        Assert.NotNull(company.Items[1].Date); // no saved date: the day it was entered

        var chosen = await staff.GetJsonAsync<LabelResponse>($"/api/products/labels?ids={other.Id},{first.Id},{gone.Id},abc");
        Assert.Equal([other.Id, first.Id], chosen.Items.Select(item => item.Id));

        // Several companies and loose items in one run: companies first, then the items; nothing twice.
        var mixed = await staff.GetJsonAsync<LabelResponse>(
            $"/api/products/labels?customer=Label%20Print%20Co&customer=Nobody%20Co&customer=Label%20Print%20Co&ids={other.Id},{first.Id}");
        Assert.Null(mixed.Customer);
        Assert.Equal([first.Id, second.Id, other.Id], mixed.Items.Select(item => item.Id));

        Assert.Equal(HttpStatusCode.BadRequest, (await staff.GetAsync("/api/products/labels")).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await staff.GetAsync("/api/products/labels?ids=x")).StatusCode);

        await app.CreateUserAsync("khongxem", "Không Xem", "staff", TestApp.StaffPassword, ["imports.excel"]);
        var blind = await app.SignInAsync("khongxem", TestApp.StaffPassword);
        Assert.Equal(HttpStatusCode.Forbidden, (await blind.GetAsync("/api/products/labels?customer=x")).StatusCode);
    }
}
