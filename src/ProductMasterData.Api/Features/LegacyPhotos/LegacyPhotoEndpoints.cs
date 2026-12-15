using System.Security.Claims;
using ProductMasterData.Common;

namespace ProductMasterData.Features.LegacyPhotos;

public sealed record ScanRequest(string? Folder);

public static class LegacyPhotoEndpoints
{
    public static void MapLegacyPhotoEndpoints(this IEndpointRouteBuilder app)
    {
        var group = app.MapGroup("/api/admin/legacy-photos").WithTags("Legacy photos").RequireAuthorization(Policies.For(Permissions.LegacyPhotos));
        group.MapPost("/scan", ScanAsync);
        group.MapPost("/{token}/commit", (string token, ClaimsPrincipal user, LegacyPhotoService service) =>
            service.Start(token, user.UserId()) is { } status ? Results.Accepted($"/api/admin/legacy-photos/{token}", status) : ApiErrors.Problem(StatusCodes.Status410Gone, "import_expired"));
        group.MapGet("/{token}", (string token, LegacyPhotoService service) =>
            service.Status(token) is { } status ? Results.Ok(status) : ApiErrors.NotFound());
    }

    private static async Task<IResult> ScanAsync(ScanRequest request, ClaimsPrincipal user, LegacyPhotoService service, CancellationToken cancellationToken)
    {
        if (TextUtil.Clean(request.Folder) is not { } folder)
        {
            return ApiErrors.Validation("folder", Ui.T("server.enterFolder"));
        }

        try
        {
            return Results.Ok(await service.ScanAsync(folder, user.UserId(), cancellationToken));
        }
        catch (FolderNotAllowedException)
        {
            return ApiErrors.Problem(StatusCodes.Status400BadRequest, "folder_not_allowed");
        }
        catch (DirectoryNotFoundException)
        {
            return ApiErrors.Problem(StatusCodes.Status400BadRequest, "folder_not_found");
        }
    }
}
