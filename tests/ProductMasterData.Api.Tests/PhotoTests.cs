using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Dapper;
using ProductMasterData.Features.Products;
using SkiaSharp;

namespace ProductMasterData.Tests;

public sealed class PhotoTests(TestApp app) : IClassFixture<TestApp>
{
    public static byte[] Jpeg(int width, int height, SKColor color)
    {
        using var bitmap = new SKBitmap(width, height);
        bitmap.Erase(color);
        using var image = SKImage.FromBitmap(bitmap);
        using var data = image.Encode(SKEncodedImageFormat.Jpeg, 90);
        return data.ToArray();
    }

    private async Task<(ApiClient Client, ProductResponse Product)> NewProductAsync()
    {
        var client = await app.StaffAsync();
        var response = await client.PostAsync("/api/products", new { note = "photo test" });
        await ApiClient.EnsureAsync(response);
        return (client, (await response.Content.ReadFromJsonAsync<ProductResponse>(JsonSerializerOptions.Web))!);
    }

    [Fact]
    public async Task Order_and_sample_photos_are_stored_with_resized_copies()
    {
        var (client, product) = await NewProductAsync();

        var upload = await client.UploadAsync($"/api/products/{product.Id}/photos/order", "file", Jpeg(3000, 2000, SKColors.White), "lenh.jpg", "image/jpeg");
        await ApiClient.EnsureAsync(upload);
        var sample = await client.UploadAsync($"/api/products/{product.Id}/photos/sample", "file", Jpeg(800, 600, SKColors.Brown), "mau.jpg", "image/jpeg");
        await ApiClient.EnsureAsync(sample);

        var detail = await client.GetJsonAsync<ProductResponse>($"/api/products/{product.Id}");
        Assert.NotNull(detail.Photos.Order);
        Assert.NotNull(detail.Photos.Sample);
        Assert.Equal(3000, detail.Photos.Order!.Width);

        var thumb = await client.GetAsync(detail.Photos.Order.ThumbUrl);
        Assert.Equal(HttpStatusCode.OK, thumb.StatusCode);
        Assert.Equal("image/jpeg", thumb.Content.Headers.ContentType?.MediaType);
        using var thumbBitmap = SKBitmap.Decode(await thumb.Content.ReadAsByteArrayAsync());
        Assert.Equal(400, Math.Max(thumbBitmap.Width, thumbBitmap.Height));

        var original = await client.GetAsync(detail.Photos.Order.OriginalUrl);
        Assert.Equal(3000, SKBitmap.Decode(await original.Content.ReadAsByteArrayAsync()).Width);
    }

    [Fact]
    public async Task Retaking_a_photo_replaces_the_current_one_but_keeps_the_file()
    {
        var (client, product) = await NewProductAsync();
        await ApiClient.EnsureAsync(await client.UploadAsync($"/api/products/{product.Id}/photos/order", "file", Jpeg(100, 100, SKColors.Red), "a.jpg", "image/jpeg"));
        var first = (await client.GetJsonAsync<ProductResponse>($"/api/products/{product.Id}")).Photos.Order!;
        await ApiClient.EnsureAsync(await client.UploadAsync($"/api/products/{product.Id}/photos/order", "file", Jpeg(120, 100, SKColors.Blue), "b.jpg", "image/jpeg"));

        var current = (await client.GetJsonAsync<ProductResponse>($"/api/products/{product.Id}")).Photos.Order!;
        Assert.NotEqual(first.Id, current.Id);
        Assert.Equal(120, current.Width);
        Assert.Equal(HttpStatusCode.OK, (await client.GetAsync(first.ViewUrl)).StatusCode);

        await using var connection = await app.OpenAsync();
        Assert.Equal(1, await connection.ExecuteScalarAsync<int>(
            "select count(*) from product_photos where product_id = @Id and kind = 'order' and is_current", new { product.Id }));
    }

    [Fact]
    public async Task Files_that_are_not_images_are_rejected()
    {
        var (client, product) = await NewProductAsync();
        var response = await client.UploadAsync($"/api/products/{product.Id}/photos/sample", "file", "not an image"u8.ToArray(), "x.jpg", "image/jpeg");

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        Assert.Equal("unsupported_image", await ApiClient.ErrorCodeAsync(response));
    }

    [Fact]
    public async Task Only_order_and_sample_slots_exist_and_photos_need_sign_in()
    {
        var (client, product) = await NewProductAsync();
        Assert.Equal(HttpStatusCode.NotFound, (await client.UploadAsync($"/api/products/{product.Id}/photos/legacy", "file", Jpeg(10, 10, SKColors.Red), "a.jpg", "image/jpeg")).StatusCode);

        await ApiClient.EnsureAsync(await client.UploadAsync($"/api/products/{product.Id}/photos/order", "file", Jpeg(10, 10, SKColors.Red), "a.jpg", "image/jpeg"));
        var photo = (await client.GetJsonAsync<ProductResponse>($"/api/products/{product.Id}")).Photos.Order!;
        Assert.Equal(HttpStatusCode.Unauthorized, (await app.Anonymous().GetAsync(photo.ThumbUrl)).StatusCode);
    }

    [Fact]
    public async Task Items_missing_a_photo_can_be_listed()
    {
        var (client, product) = await NewProductAsync();
        var marker = $"nophoto-{Guid.NewGuid():N}"[..20];
        await client.PutAsync($"/api/products/{product.Id}", new { version = 1, mCode = product.MCode, note = marker });

        var before = await client.GetJsonAsync<ProductPageResponse>($"/api/products?q={marker}&noPhoto=1");
        Assert.Single(before.Items);

        await ApiClient.EnsureAsync(await client.UploadAsync($"/api/products/{product.Id}/photos/order", "file", Jpeg(10, 10, SKColors.Red), "a.jpg", "image/jpeg"));
        await ApiClient.EnsureAsync(await client.UploadAsync($"/api/products/{product.Id}/photos/sample", "file", Jpeg(10, 10, SKColors.Red), "b.jpg", "image/jpeg"));
        var after = await client.GetJsonAsync<ProductPageResponse>($"/api/products?q={marker}&noPhoto=1");
        Assert.Empty(after.Items);
    }
}
