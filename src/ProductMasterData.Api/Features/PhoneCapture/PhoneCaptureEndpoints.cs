using System.Security.Claims;
using Microsoft.Extensions.Options;
using Microsoft.AspNetCore.Mvc;
using ProductMasterData.Common;
using ProductMasterData.Features.Photos;
using SkiaSharp;

namespace ProductMasterData.Features.PhoneCapture;

public sealed record CaptureSessionResponse(string Token, DateTimeOffset ExpiresAt);

public sealed record CaptureStatusResponse(bool PhoneConnected, IReadOnlyDictionary<string, int> Photos, DateTimeOffset ExpiresAt);

public sealed record PhoneSessionResponse(string OwnerName, DateTimeOffset ExpiresAt);

public sealed record PhoneUploadResponse(int Sequence);

/// <summary>
/// "Chụp bằng điện thoại": the computer shows a QR code; the phone opens it (no sign-in needed),
/// takes the order and sample photos, and they appear in the form on the computer.
/// </summary>
public static class PhoneCaptureEndpoints
{
    public static void MapPhoneCaptureEndpoints(this IEndpointRouteBuilder app)
    {
        var computer = app.MapGroup("/api/phone-capture").WithTags("PhoneCapture").RequireAuthorization(Policies.ProductsWrite);
        computer.MapPost("", Create);
        computer.MapGet("/{token}", Status);
        computer.MapGet("/{token}/photos/{kind}", Photo);
        computer.MapDelete("/{token}", Close);

        // The phone holds only the token from the QR code.
        var phone = app.MapGroup("/api/phone-capture/{token}/phone").WithTags("PhoneCapture").AllowAnonymous();
        phone.MapGet("", PhoneOpen);
        phone.MapPost("/photos/{kind}", PhoneUploadAsync)
            .DisableAntiforgery() // validated by the global antiforgery middleware instead
            .WithMetadata(new RequestFormLimitsAttribute { MultipartBodyLengthLimit = 30 * 1024 * 1024 });
    }

    private static bool IsKind(string kind) => kind is "order" or "sample";

    private static IResult Expired() => ApiErrors.Problem(StatusCodes.Status404NotFound, "capture_expired");

    /// <summary>The computer's own pairing; someone else's token is treated as unknown.</summary>
    private static CaptureSession? Owned(PhoneCaptureStore store, string token, ClaimsPrincipal user)
    {
        var session = store.Find(token);
        return session is not null && session.OwnerId == user.UserId() ? session : null;
    }

    private static IResult Create(ClaimsPrincipal user, PhoneCaptureStore store)
    {
        var name = user.FindFirstValue(ClaimTypes.GivenName) ?? user.Identity?.Name ?? "";
        var session = store.Create(user.UserId(), name);
        return Results.Ok(new CaptureSessionResponse(session.Token, store.ExpiresAt(session)));
    }

    private static IResult Status(string token, ClaimsPrincipal user, PhoneCaptureStore store, TimeProvider clock)
    {
        var session = Owned(store, token, user);
        if (session is null)
        {
            return Expired();
        }

        // The computer polling keeps the pairing alive while its form is open.
        session.Touch(clock.GetUtcNow());
        return Results.Ok(new CaptureStatusResponse(session.PhoneSeenAt is not null, session.Sequences(), store.ExpiresAt(session)));
    }

    private static IResult Photo(string token, string kind, ClaimsPrincipal user, PhoneCaptureStore store)
    {
        var photo = IsKind(kind) ? Owned(store, token, user)?.Get(kind) : null;
        return photo is null ? ApiErrors.NotFound() : Results.File(photo.Bytes, photo.ContentType);
    }

    private static IResult Close(string token, ClaimsPrincipal user, PhoneCaptureStore store)
    {
        if (Owned(store, token, user) is not null)
        {
            store.Remove(token);
        }

        return Results.NoContent();
    }

    private static IResult PhoneOpen(string token, PhoneCaptureStore store, TimeProvider clock)
    {
        var session = store.Find(token);
        if (session is null)
        {
            return Expired();
        }

        session.PhoneSeen(clock.GetUtcNow());
        return Results.Ok(new PhoneSessionResponse(session.OwnerName, store.ExpiresAt(session)));
    }

    private static async Task<IResult> PhoneUploadAsync(
        string token,
        string kind,
        HttpRequest request,
        PhoneCaptureStore store,
        IOptions<PhotoOptions> options,
        TimeProvider clock,
        CancellationToken cancellationToken)
    {
        var session = store.Find(token);
        if (session is null)
        {
            return Expired();
        }

        if (!IsKind(kind))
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
        using (var buffer = new MemoryStream())
        {
            await stream.CopyToAsync(buffer, cancellationToken);
            bytes = buffer.ToArray();
        }

        // Only pictures are passed on to the computer.
        using (var codec = SKCodec.Create(new SKMemoryStream(bytes)))
        {
            var contentType = codec?.EncodedFormat switch
            {
                SKEncodedImageFormat.Jpeg => "image/jpeg",
                SKEncodedImageFormat.Png => "image/png",
                SKEncodedImageFormat.Webp => "image/webp",
                _ => null,
            };
            if (contentType is null)
            {
                return ApiErrors.Problem(StatusCodes.Status400BadRequest, "unsupported_image");
            }

            var sequence = session.Put(kind, bytes, contentType, clock.GetUtcNow());
            return Results.Ok(new PhoneUploadResponse(sequence));
        }
    }
}
