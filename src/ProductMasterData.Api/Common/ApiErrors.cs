namespace ProductMasterData.Common;

/// <summary>Problem Details responses carrying a stable machine-readable <c>code</c>.</summary>
public static class ApiErrors
{
    public static IResult Problem(int status, string code, string? detail = null, IDictionary<string, string[]>? errors = null)
    {
        var extensions = new Dictionary<string, object?> { ["code"] = code };
        if (errors is { Count: > 0 })
        {
            extensions["errors"] = errors;
        }

        return Results.Problem(statusCode: status, title: code, detail: detail, extensions: extensions);
    }

    public static IResult Validation(IDictionary<string, string[]> errors) =>
        Problem(StatusCodes.Status400BadRequest, "validation_failed", Ui.T("error.validation_failed"), errors);

    public static IResult Validation(string field, string message) =>
        Validation(new Dictionary<string, string[]> { [field] = [message] });

    public static IResult NotFound() => Problem(StatusCodes.Status404NotFound, "not_found");

    public static IResult Conflict(string code, string? detail = null) => Problem(StatusCodes.Status409Conflict, code, detail);

    public static IResult VersionConflict() => Conflict("version_conflict", "The item was changed by someone else.");
}

/// <summary>Collects field errors; field keys use the API's camelCase names.</summary>
public sealed class ValidationErrors
{
    private readonly Dictionary<string, string[]> _errors = new(StringComparer.Ordinal);

    public bool Any => _errors.Count > 0;

    public void Add(string field, string message) => _errors[field] = [message];

    public IResult ToResult() => ApiErrors.Validation(_errors);
}
