using Microsoft.AspNetCore.Mvc;
using System.Security.Claims;
using Microsoft.Extensions.Options;
using ProductMasterData.Common;

namespace ProductMasterData.Features.Imports;

public static class ImportEndpoints
{
    public static void MapImportEndpoints(this IEndpointRouteBuilder app)
    {
        var imports = app.MapGroup("/api/admin/imports").WithTags("Imports").RequireAuthorization(Policies.For(Permissions.ImportsExcel));
        imports.MapGet("", async (ImportService service, CancellationToken ct) => Results.Ok(await service.ListAsync(ct)));
        imports.MapPost("/preview", PreviewAsync)
            .DisableAntiforgery() // validated by the global antiforgery middleware instead
            .WithMetadata(new RequestFormLimitsAttribute { MultipartBodyLengthLimit = 64 * 1024 * 1024 })
            .WithMetadata(new RequestSizeLimitAttribute(65 * 1024 * 1024));
        imports.MapPost("/{token}/commit", (string token, ClaimsPrincipal user, ImportService service, CancellationToken ct) =>
            service.CommitAsync(token, user.UserId(), ct));
    }

    private static async Task<IResult> PreviewAsync(
        HttpRequest request,
        ClaimsPrincipal user,
        ImportService service,
        IOptions<ImportOptions> options,
        CancellationToken cancellationToken)
    {
        if (!request.HasFormContentType)
        {
            return ApiErrors.Validation("file", Ui.T("server.sendFileMultipart"));
        }

        var form = await request.ReadFormAsync(cancellationToken);
        var file = form.Files.GetFile("file");
        if (file is null || file.Length == 0)
        {
            return ApiErrors.Validation("file", Ui.T("server.chooseXlsx"));
        }

        if (!string.Equals(Path.GetExtension(file.FileName), ".xlsx", StringComparison.OrdinalIgnoreCase))
        {
            return ApiErrors.Problem(StatusCodes.Status400BadRequest, "invalid_workbook", Ui.T("server.onlyXlsx"));
        }

        if (file.Length > options.Value.MaxWorkbookBytes)
        {
            return ApiErrors.Problem(StatusCodes.Status413PayloadTooLarge, "file_too_large");
        }

        try
        {
            await using var stream = file.OpenReadStream();
            return Results.Ok(await service.PreviewAsync(stream, file.FileName, user.UserId(), cancellationToken));
        }
        catch (InvalidWorkbookException exception)
        {
            return ApiErrors.Problem(StatusCodes.Status400BadRequest, "invalid_workbook", exception.Message);
        }
    }
}
