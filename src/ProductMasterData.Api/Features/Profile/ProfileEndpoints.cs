using System.Net.Mail;
using System.Security.Claims;
using System.Text.RegularExpressions;
using Dapper;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Extensions.Options;
using Npgsql;
using ProductMasterData.Common;
using ProductMasterData.Features.Photos;
using SkiaSharp;

namespace ProductMasterData.Features.Profile;

public sealed record ProfileResponse(
    long Id,
    string UserName,
    string DisplayName,
    string Role,
    IReadOnlyList<string> Permissions,
    string? Email,
    string? Phone,
    string? AvatarUrl);

public sealed record UpdateProfileRequest(string? DisplayName, string? Email, string? Phone);

/// <summary>
/// The signed-in person's own profile: name, contact details and profile picture. Pictures are
/// cropped to a square, shrunk to <see cref="AvatarSize"/> px and stored under Photos:Root/avatars.
/// </summary>
public static partial class ProfileEndpoints
{
    public const int AvatarSize = 256;

    public static void MapProfileEndpoints(this IEndpointRouteBuilder app)
    {
        var me = app.MapGroup("/api/auth/me").WithTags("Profile");
        me.MapGet("", GetAsync);
        me.MapPut("", UpdateAsync);
        me.MapPost("/avatar", UploadAvatarAsync)
            .WithMetadata(new RequestFormLimitsAttribute { MultipartBodyLengthLimit = 30 * 1024 * 1024 });
        me.MapDelete("/avatar", DeleteAvatarAsync);

        // Anyone signed in may see a colleague's picture (accounts list, history).
        app.MapGet("/api/users/{id:long}/avatar", ServeAvatarAsync).RequireAuthorization();
    }

    /// <summary>Versioned so a new picture is fetched at once while unchanged ones stay cached.</summary>
    public static string? AvatarUrl(long userId, DateTime? updatedAt) =>
        updatedAt is { } at ? $"/api/users/{userId}/avatar?v={at.Ticks:x}" : null;

    private sealed class ProfileRow
    {
        public long Id { get; init; }
        public string UserName { get; init; } = "";
        public string DisplayName { get; init; } = "";
        public string Role { get; init; } = "";
        public string? Email { get; init; }
        public string? Phone { get; init; }
        public string? AvatarPath { get; init; }
        public DateTime? AvatarUpdatedAt { get; init; }
    }

    private static async Task<ProfileRow?> LoadAsync(NpgsqlConnection connection, long id, CancellationToken cancellationToken) =>
        await connection.QuerySingleOrDefaultAsync<ProfileRow>(new CommandDefinition(
            "select id, user_name, display_name, role, email, phone, avatar_path, avatar_updated_at from users where id = @id",
            new { id },
            cancellationToken: cancellationToken));

    private static ProfileResponse ToResponse(ProfileRow row, ClaimsPrincipal user) => new(
        row.Id, row.UserName, row.DisplayName, row.Role, user.EffectivePermissions(), row.Email, row.Phone, AvatarUrl(row.Id, row.AvatarUpdatedAt));

    private static async Task<IResult> GetAsync(ClaimsPrincipal user, NpgsqlDataSource dataSource, CancellationToken cancellationToken)
    {
        await using var connection = await dataSource.OpenConnectionAsync(cancellationToken);
        var row = await LoadAsync(connection, user.UserId(), cancellationToken);
        return row is null ? ApiErrors.NotFound() : Results.Ok(ToResponse(row, user));
    }

    [GeneratedRegex(@"^[0-9+()\-. ]{6,30}$")]
    private static partial Regex PhonePattern();

    private static async Task<IResult> UpdateAsync(UpdateProfileRequest request, ClaimsPrincipal user, NpgsqlDataSource dataSource, CancellationToken cancellationToken)
    {
        var displayName = request.DisplayName?.Trim() ?? "";
        var email = string.IsNullOrWhiteSpace(request.Email) ? null : request.Email.Trim();
        var phone = string.IsNullOrWhiteSpace(request.Phone) ? null : request.Phone.Trim();

        var errors = new ValidationErrors();
        if (displayName.Length is 0 or > 100)
        {
            errors.Add("displayName", Ui.T("server.displayName"));
        }

        if (email is not null && (email.Length > 200 || !MailAddress.TryCreate(email, out var parsed) || parsed.Address != email))
        {
            errors.Add("email", Ui.T("server.emailInvalid"));
        }

        if (phone is not null && !PhonePattern().IsMatch(phone))
        {
            errors.Add("phone", Ui.T("server.phoneInvalid"));
        }

        if (errors.Any)
        {
            return errors.ToResult();
        }

        await using var connection = await dataSource.OpenConnectionAsync(cancellationToken);
        await connection.ExecuteAsync(new CommandDefinition(
            "update users set display_name = @displayName, email = @email, phone = @phone, updated_at = now() where id = @id",
            new { id = user.UserId(), displayName, email, phone },
            cancellationToken: cancellationToken));
        await Audit.WriteAsync(connection, null, user.UserId(), "profile.updated", "user", user.UserId(), new { }, cancellationToken);
        var row = await LoadAsync(connection, user.UserId(), cancellationToken);
        return Results.Ok(ToResponse(row!, user));
    }

    private static async Task<IResult> UploadAvatarAsync(
        HttpRequest request,
        ClaimsPrincipal user,
        NpgsqlDataSource dataSource,
        PhotoStorage storage,
        IOptions<PhotoOptions> options,
        CancellationToken cancellationToken)
    {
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

        byte[] jpeg;
        try
        {
            await using var stream = file.OpenReadStream();
            using var buffer = new MemoryStream();
            await stream.CopyToAsync(buffer, cancellationToken);
            jpeg = SquareJpeg(buffer.ToArray());
        }
        catch (UnsupportedImageException)
        {
            return ApiErrors.Problem(StatusCodes.Status400BadRequest, "unsupported_image");
        }

        var userId = user.UserId();
        var relative = Path.Combine("avatars", $"{userId}-{DateTime.UtcNow:yyyyMMddHHmmss}-{Guid.NewGuid():N}"[..40] + ".jpg");
        var full = Path.Combine(storage.Root, relative);
        Directory.CreateDirectory(Path.GetDirectoryName(full)!);
        await File.WriteAllBytesAsync(full, jpeg, cancellationToken);

        await using var connection = await dataSource.OpenConnectionAsync(cancellationToken);
        var old = await connection.ExecuteScalarAsync<string?>(new CommandDefinition(
            """
            with previous as (select avatar_path from users where id = @id)
            update users set avatar_path = @relative, avatar_updated_at = now(), updated_at = now() where id = @id
            returning (select avatar_path from previous)
            """,
            new { id = userId, relative = relative.Replace('\\', '/') },
            cancellationToken: cancellationToken));
        DeleteAvatarFile(storage, old);
        await Audit.WriteAsync(connection, null, userId, "profile.avatar", "user", userId, new { }, cancellationToken);
        var row = await LoadAsync(connection, userId, cancellationToken);
        return Results.Ok(ToResponse(row!, user));
    }

    private static async Task<IResult> DeleteAvatarAsync(ClaimsPrincipal user, NpgsqlDataSource dataSource, PhotoStorage storage, CancellationToken cancellationToken)
    {
        var userId = user.UserId();
        await using var connection = await dataSource.OpenConnectionAsync(cancellationToken);
        var old = await connection.ExecuteScalarAsync<string?>(new CommandDefinition(
            """
            with previous as (select avatar_path from users where id = @id)
            update users set avatar_path = null, avatar_updated_at = null, updated_at = now() where id = @id
            returning (select avatar_path from previous)
            """,
            new { id = userId },
            cancellationToken: cancellationToken));
        DeleteAvatarFile(storage, old);
        var row = await LoadAsync(connection, userId, cancellationToken);
        return Results.Ok(ToResponse(row!, user));
    }

    private static async Task<IResult> ServeAvatarAsync(long id, HttpContext context, NpgsqlDataSource dataSource, PhotoStorage storage, CancellationToken cancellationToken)
    {
        await using var connection = await dataSource.OpenConnectionAsync(cancellationToken);
        var relative = await connection.ExecuteScalarAsync<string?>(new CommandDefinition(
            "select avatar_path from users where id = @id", new { id }, cancellationToken: cancellationToken));
        var full = AvatarFile(storage, relative);
        if (full is null || !File.Exists(full))
        {
            return ApiErrors.NotFound();
        }

        // The URL changes with every new picture (?v=…), so a cached copy is never stale.
        context.Response.Headers.CacheControl = "private, max-age=31536000, immutable";
        return Results.File(full, "image/jpeg");
    }

    /// <summary>The stored file for a relative avatar path, only if it lies inside Photos:Root/avatars.</summary>
    private static string? AvatarFile(PhotoStorage storage, string? relative)
    {
        if (string.IsNullOrEmpty(relative))
        {
            return null;
        }

        var folder = Path.GetFullPath(Path.Combine(storage.Root, "avatars")) + Path.DirectorySeparatorChar;
        var full = Path.GetFullPath(Path.Combine(storage.Root, relative));
        return full.StartsWith(folder, StringComparison.OrdinalIgnoreCase) ? full : null;
    }

    private static void DeleteAvatarFile(PhotoStorage storage, string? relative)
    {
        var full = AvatarFile(storage, relative);
        try
        {
            if (full is not null)
            {
                File.Delete(full);
            }
        }
        catch (IOException)
        {
            // An old picture that cannot be removed only costs a few KB.
        }
    }

    /// <summary>Upright, centre-cropped to a square, <see cref="AvatarSize"/> px, JPEG.</summary>
    public static byte[] SquareJpeg(byte[] bytes)
    {
        using var codec = SKCodec.Create(new SKMemoryStream(bytes)) ?? throw new UnsupportedImageException("The file is not a readable image.");
        using var decoded = SKBitmap.Decode(codec) ?? throw new UnsupportedImageException("The image could not be decoded.");
        using var upright = PhotoStorage.ApplyOrigin(decoded, codec.EncodedOrigin);
        var side = Math.Min(upright.Width, upright.Height);
        var source = SKRectI.Create((upright.Width - side) / 2, (upright.Height - side) / 2, side, side);
        var size = Math.Min(AvatarSize, side);
        using var square = new SKBitmap(new SKImageInfo(size, size, SKColorType.Rgba8888, SKAlphaType.Premul));
        using (var canvas = new SKCanvas(square))
        {
            canvas.Clear(SKColors.White);
            using var image = SKImage.FromBitmap(upright);
            canvas.DrawImage(image, source, SKRect.Create(0, 0, size, size), new SKSamplingOptions(SKFilterMode.Linear, SKMipmapMode.Linear));
        }

        using var encoded = SKImage.FromBitmap(square).Encode(SKEncodedImageFormat.Jpeg, 88);
        return encoded.ToArray();
    }
}
