using Microsoft.AspNetCore.Mvc;
using System.Security.Claims;
using Dapper;
using Microsoft.Extensions.Options;
using Microsoft.Net.Http.Headers;
using Npgsql;
using ProductMasterData.Common;
using ProductMasterData.Features.Products;

namespace ProductMasterData.Features.Photos;

public static class PhotoEndpoints
{
    public static void MapPhotoEndpoints(this IEndpointRouteBuilder app)
    {
        app.MapPost("/api/products/{id:long}/photos/{kind}", UploadAsync)
            .WithTags("Photos")
            .RequireAuthorization(Policies.ProductsWrite)
            .DisableAntiforgery() // validated by the global antiforgery middleware instead
            .WithMetadata(new RequestFormLimitsAttribute { MultipartBodyLengthLimit = 30 * 1024 * 1024 });
        app.MapGet("/api/photos/{id:long}/{variant}", ServeAsync).WithTags("Photos");
    }

    private static async Task<IResult> UploadAsync(
        long id,
        string kind,
        HttpRequest request,
        ClaimsPrincipal user,
        NpgsqlDataSource dataSource,
        PhotoStorage storage,
        IOptions<PhotoOptions> options,
        ImageSearch.ImageSearchIndexer indexer,
        CancellationToken cancellationToken)
    {
        if (kind is not ("order" or "sample"))
        {
            return ApiErrors.NotFound();
        }

        if (!request.HasFormContentType)
        {
            return ApiErrors.Validation("file", Ui.T("server.sendMultipart"));
        }

        var form = await request.ReadFormAsync(cancellationToken);
        var file = form.Files.GetFile("file");
        if (file is null || file.Length == 0)
        {
            return ApiErrors.Validation("file", Ui.T("server.noPhoto"));
        }

        if (file.Length > options.Value.MaxUploadBytes)
        {
            return ApiErrors.Problem(StatusCodes.Status413PayloadTooLarge, "file_too_large");
        }

        byte[] bytes;
        await using (var stream = file.OpenReadStream())
        using (var buffer = new MemoryStream((int)file.Length))
        {
            await stream.CopyToAsync(buffer, cancellationToken);
            bytes = buffer.ToArray();
        }

        await using var connection = await dataSource.OpenConnectionAsync(cancellationToken);
        var createdBy = await connection.QuerySingleOrDefaultAsync<long?>(new CommandDefinition(
            "select coalesce(created_by, 0) from products where id = @id and deleted_at is null", new { id }, cancellationToken: cancellationToken));
        if (createdBy is null)
        {
            return ApiErrors.NotFound();
        }

        // Without the edit permission, photos can only be added to items the person entered.
        if (!user.Can(Permissions.ProductsEdit) && createdBy != user.UserId())
        {
            return ApiErrors.Problem(StatusCodes.Status403Forbidden, "forbidden");
        }

        StoredPhoto stored;
        try
        {
            stored = await storage.SaveAsync(bytes, id, kind, cancellationToken);
        }
        catch (UnsupportedImageException)
        {
            return ApiErrors.Problem(StatusCodes.Status400BadRequest, "unsupported_image");
        }

        try
        {
            var photo = await InsertAsync(connection, id, kind, stored, Path.GetFileName(file.FileName), user.UserId(), cancellationToken);
            indexer.Notify(); // searchable by photo within seconds
            return Results.Ok(PhotoResponse.From(photo));
        }
        catch
        {
            // Leave no files behind for a photo the database does not know about.
            storage.Delete(stored);
            throw;
        }
    }

    private static async Task<PhotoRow> InsertAsync(NpgsqlConnection connection, long id, string kind, StoredPhoto stored, string fileName, long userId, CancellationToken cancellationToken)
    {
        await using var transaction = await connection.BeginTransactionAsync(cancellationToken);
        // Lock the item so two uploads of the same kind cannot both become current.
        await connection.ExecuteAsync(new CommandDefinition(
            "select 1 from products where id = @id for update", new { id }, transaction, cancellationToken: cancellationToken));
        await connection.ExecuteAsync(new CommandDefinition(
            "update product_photos set is_current = false where product_id = @id and kind = @kind and is_current",
            new { id, kind }, transaction, cancellationToken: cancellationToken));
        var photo = await connection.QuerySingleAsync<PhotoRow>(new CommandDefinition(
            """
            insert into product_photos (product_id, kind, relative_path, original_file_name, content_type, byte_size, width, height, sha256, created_by)
            values (@id, @kind, @RelativePath, @fileName, @ContentType, @ByteSize, @Width, @Height, @Sha256, @userId)
            returning id, product_id, kind, relative_path, content_type, width, height, created_at
            """,
            new { id, kind, stored.RelativePath, fileName, stored.ContentType, stored.ByteSize, stored.Width, stored.Height, stored.Sha256, userId },
            transaction,
            cancellationToken: cancellationToken));
        await connection.ExecuteAsync(new CommandDefinition(
            "update products set updated_at = now(), updated_by = @userId where id = @id", new { id, userId }, transaction, cancellationToken: cancellationToken));
        await Audit.WriteAsync(connection, transaction, userId, "photo.uploaded", "product", id, new { kind, photoId = photo.Id }, cancellationToken);
        await transaction.CommitAsync(cancellationToken);
        return photo;
    }

    private static async Task<IResult> ServeAsync(
        long id,
        string variant,
        HttpContext context,
        ClaimsPrincipal user,
        NpgsqlDataSource dataSource,
        PhotoStorage storage,
        CancellationToken cancellationToken)
    {
        await using var connection = await dataSource.OpenConnectionAsync(cancellationToken);
        var photo = await connection.QuerySingleOrDefaultAsync<PhotoRow>(new CommandDefinition(
            "select id, product_id, kind, relative_path, content_type, width, height, created_at from product_photos where id = @id",
            new { id },
            cancellationToken: cancellationToken));
        // Browsing needs the view permission; someone who only enters samples sees the photos of their own items.
        if (photo is not null && !user.Can(Permissions.ProductsView))
        {
            var ownItem = await connection.ExecuteScalarAsync<bool>(new CommandDefinition(
                "select exists (select 1 from products where id = @productId and created_by = @userId)",
                new { productId = photo.ProductId, userId = user.UserId() },
                cancellationToken: cancellationToken));
            if (!ownItem)
            {
                return ApiErrors.Problem(StatusCodes.Status403Forbidden, "forbidden");
            }
        }

        if (photo is null || storage.Resolve(photo.RelativePath, photo.ContentType, variant) is not { } path || !File.Exists(path))
        {
            return ApiErrors.NotFound();
        }

        // Stored files never change (a retake is a new photo id), so browsers may cache them.
        context.Response.Headers[HeaderNames.CacheControl] = "private, max-age=31536000, immutable";
        var contentType = variant == "original" ? photo.ContentType : "image/jpeg";
        return Results.File(path, contentType, enableRangeProcessing: true);
    }
}
