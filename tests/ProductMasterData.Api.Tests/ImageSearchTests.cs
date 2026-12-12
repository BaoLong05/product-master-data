using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;
using ProductMasterData.Features.ImageSearch;
using ProductMasterData.Features.Products;
using SkiaSharp;

namespace ProductMasterData.Tests;

public sealed class ImageSearchTests(TestApp app) : IClassFixture<TestApp>
{
    /// <summary>A white "order sheet" with ruled lines and one coloured label on it.</summary>
    public static byte[] SheetWithLabel(SKColor label, SKRectI where, int width = 600, int height = 800)
    {
        using var bitmap = new SKBitmap(width, height);
        using (var canvas = new SKCanvas(bitmap))
        {
            canvas.Clear(SKColors.White);
            using var line = new SKPaint { Color = SKColors.Black, StrokeWidth = 1 };
            for (var y = 40; y < height; y += 40)
            {
                canvas.DrawLine(20, y, width - 20, y, line);
            }

            using var fill = new SKPaint { Color = label };
            canvas.DrawRect(where, fill);
        }

        using var image = SKImage.FromBitmap(bitmap);
        using var data = image.Encode(SKEncodedImageFormat.Jpeg, 92);
        return data.ToArray();
    }

    [Fact]
    public void The_label_on_an_order_sheet_is_found_as_a_region()
    {
        using var bitmap = SKBitmap.Decode(SheetWithLabel(new SKColor(230, 90, 20), new SKRectI(200, 300, 420, 420)));
        var boxes = LabelRegions.Blobs(bitmap, 4, 0.003);

        var box = Assert.Single(boxes);
        // The box holds the label (with a small margin) and not the ruled lines around it.
        Assert.InRange(box.Left, 170, 205);
        Assert.InRange(box.Top, 270, 305);
        Assert.InRange(box.Right, 415, 450);
        Assert.InRange(box.Bottom, 415, 450);
        Assert.True(LabelRegions.ForGallery(bitmap, "order").Count > LabelRegions.ForGallery(bitmap, "sample").Count);
    }

    [Fact]
    public void Int8_dot_product_matches_the_plain_sum()
    {
        var random = new Random(4);
        var a = new sbyte[384];
        var b = new sbyte[384];
        for (var i = 0; i < a.Length; i++)
        {
            a[i] = (sbyte)random.Next(-127, 128);
            b[i] = (sbyte)random.Next(-127, 128);
        }

        var expected = 0;
        for (var i = 0; i < a.Length; i++)
        {
            expected += a[i] * b[i];
        }

        Assert.Equal(expected, ImageSearchIndex.Dot(a, b));
        Assert.Equal(expected, ImageSearchIndex.Dot(a.AsSpan(0, 384), b.AsSpan(0, 384)));
    }

    [Fact]
    public async Task A_photo_of_a_sample_finds_the_item_with_that_label()
    {
        var admin = await app.AdminAsync();
        var orange = await CreateWithPhotoAsync(admin, "orange", new SKColor(235, 100, 20));
        var blue = await CreateWithPhotoAsync(admin, "blue", new SKColor(30, 60, 200));
        var green = await CreateWithPhotoAsync(admin, "green", new SKColor(30, 160, 60));
        await WaitIndexedAsync(admin);

        // A new photo of the blue label: other position, other size, and the sheet is not the same.
        var response = await SearchAsync(admin, SheetWithLabel(new SKColor(30, 60, 200), new SKRectI(60, 500, 300, 640), 700, 900));
        await ApiClient.EnsureAsync(response);
        var body = await response.Content.ReadFromJsonAsync<JsonElement>(JsonSerializerOptions.Web);
        var results = body.GetProperty("results").EnumerateArray().ToList();
        Assert.Equal(blue.Id, results[0].GetProperty("productId").GetInt64());
        Assert.Equal(blue.MCode, results[0].GetProperty("mCode").GetString());
        Assert.StartsWith("/api/photos/", results[0].GetProperty("thumbUrl").GetString());
        Assert.Equal(3, results.Count);
        Assert.Contains(results, r => r.GetProperty("productId").GetInt64() == orange.Id);
        Assert.Contains(results, r => r.GetProperty("productId").GetInt64() == green.Id);
        Assert.True(results[0].GetProperty("score").GetDouble() > results[1].GetProperty("score").GetDouble());

        // Cropping to the label works the same way (fractions of the picture).
        var cropped = await SearchAsync(admin, SheetWithLabel(new SKColor(30, 160, 60), new SKRectI(100, 100, 300, 250)), ("0.1", "0.1", "0.45", "0.25"));
        var croppedBody = await cropped.Content.ReadFromJsonAsync<JsonElement>(JsonSerializerOptions.Web);
        Assert.Equal(green.Id, croppedBody.GetProperty("results")[0].GetProperty("productId").GetInt64());
    }

    [Fact]
    public async Task Deleted_items_are_not_found_and_viewing_permission_is_needed()
    {
        var admin = await app.AdminAsync();
        var gone = await CreateWithPhotoAsync(admin, "gone", new SKColor(200, 20, 160));
        await WaitIndexedAsync(admin);
        await ApiClient.EnsureAsync(await admin.DeleteAsync($"/api/products/{gone.Id}?version=1"));

        var response = await SearchAsync(admin, SheetWithLabel(new SKColor(200, 20, 160), new SKRectI(100, 100, 300, 250)));
        var body = await response.Content.ReadFromJsonAsync<JsonElement>(JsonSerializerOptions.Web);
        Assert.DoesNotContain(body.GetProperty("results").EnumerateArray(), r => r.GetProperty("productId").GetInt64() == gone.Id);

        await app.CreateUserAsync("chinhap", "Chỉ nhập", "staff", TestApp.StaffPassword, ["products.create"]);
        var entryOnly = await app.SignInAsync("chinhap", TestApp.StaffPassword);
        Assert.Equal(HttpStatusCode.Forbidden, (await SearchAsync(entryOnly, SheetWithLabel(SKColors.Red, new SKRectI(10, 10, 100, 100)))).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await entryOnly.GetAsync("/api/search/photo/status")).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await app.Anonymous().GetAsync("/api/search/photo/status")).StatusCode);
    }

    private static async Task<ProductResponse> CreateWithPhotoAsync(ApiClient client, string note, SKColor colour)
    {
        var response = await client.PostAsync("/api/products", new { note, productType = "Woven Label" });
        await ApiClient.EnsureAsync(response);
        var product = (await response.Content.ReadFromJsonAsync<ProductResponse>(JsonSerializerOptions.Web))!;
        await ApiClient.EnsureAsync(await client.UploadAsync($"/api/products/{product.Id}/photos/sample", "file", SheetWithLabel(colour, new SKRectI(150, 250, 450, 500)), "s.jpg", "image/jpeg"));
        return product;
    }

    private static async Task WaitIndexedAsync(ApiClient client)
    {
        for (var i = 0; i < 100; i++)
        {
            var status = await client.GetJsonAsync<JsonElement>("/api/search/photo/status");
            Assert.True(status.GetProperty("available").GetBoolean());
            if (status.GetProperty("ready").GetBoolean() && status.GetProperty("indexed").GetInt32() == status.GetProperty("total").GetInt32())
            {
                return;
            }

            await Task.Delay(100);
        }

        Assert.Fail("Photos were not indexed in time.");
    }

    private static Task<HttpResponseMessage> SearchAsync(ApiClient client, byte[] jpeg, (string X, string Y, string W, string H)? crop = null)
    {
        var form = new MultipartFormDataContent();
        var file = new ByteArrayContent(jpeg);
        file.Headers.ContentType = new MediaTypeHeaderValue("image/jpeg");
        form.Add(file, "file", "q.jpg");
        if (crop is { } c)
        {
            form.Add(new StringContent(c.X), "cropX");
            form.Add(new StringContent(c.Y), "cropY");
            form.Add(new StringContent(c.W), "cropW");
            form.Add(new StringContent(c.H), "cropH");
        }

        return client.SendAsync(HttpMethod.Post, "/api/search/photo", form);
    }
}
