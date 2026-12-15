using System.Security.Claims;
using Dapper;
using Microsoft.AspNetCore.Antiforgery;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Authentication.Cookies;
using Npgsql;
using ProductMasterData.Common;

namespace ProductMasterData.Features.Auth;

public sealed record LoginRequest(string? UserName, string? Password);

public sealed record ChangePasswordRequest(string? CurrentPassword, string? NewPassword);

public sealed record CurrentUserResponse(long Id, string UserName, string DisplayName, string Role, IReadOnlyList<string> Permissions);

public sealed record CsrfResponse(string Token);

/// <summary>Row of the users table needed for sign-in and session checks.</summary>
public sealed class UserRecord
{
    public long Id { get; init; }
    public string UserName { get; init; } = "";
    public string DisplayName { get; init; } = "";
    public string PasswordHash { get; init; } = "";
    public string Role { get; init; } = "";
    public bool IsActive { get; init; }
    public Guid SecurityStamp { get; init; }
    public string[] Permissions { get; init; } = [];
}

public static class AuthEndpoints
{
    public const string LoginRateLimit = "login";
    public const int MinimumPasswordLength = 8;

    public static void MapAuthEndpoints(this IEndpointRouteBuilder app)
    {
        var auth = app.MapGroup("/api/auth").WithTags("Auth");

        auth.MapGet("/csrf", (HttpContext context, IAntiforgery antiforgery) =>
                Results.Ok(new CsrfResponse(antiforgery.GetAndStoreTokens(context).RequestToken!)))
            .AllowAnonymous();

        auth.MapPost("/login", LoginAsync).AllowAnonymous().RequireRateLimiting(LoginRateLimit);
        auth.MapPost("/logout", LogoutAsync);
        // GET/PUT /api/auth/me (the person's own profile) live in Features/Profile.
        auth.MapPost("/password", ChangePasswordAsync);
    }

    private static async Task<IResult> LoginAsync(
        LoginRequest request,
        HttpContext context,
        NpgsqlDataSource dataSource,
        PasswordService passwords,
        CancellationToken cancellationToken)
    {
        if (string.IsNullOrWhiteSpace(request.UserName) || string.IsNullOrEmpty(request.Password))
        {
            return ApiErrors.Problem(StatusCodes.Status401Unauthorized, "invalid_credentials");
        }

        await using var connection = await dataSource.OpenConnectionAsync(cancellationToken);
        var user = await connection.QuerySingleOrDefaultAsync<UserRecord>(new CommandDefinition(
            "select * from users where lower(user_name) = lower(@userName)",
            new { userName = request.UserName.Trim() },
            cancellationToken: cancellationToken));

        if (user is null || !user.IsActive || !passwords.Verify(user, request.Password, out var rehash))
        {
            await Audit.WriteAsync(connection, null, null, "auth.login_failed", "user", user?.Id, Client(context, new { userName = request.UserName.Trim() }), cancellationToken);
            return ApiErrors.Problem(StatusCodes.Status401Unauthorized, "invalid_credentials");
        }

        if (rehash is not null)
        {
            await connection.ExecuteAsync(new CommandDefinition(
                "update users set password_hash = @rehash where id = @Id", new { rehash, user.Id }, cancellationToken: cancellationToken));
        }

        await SignInAsync(context, user);
        await Audit.WriteAsync(connection, null, user.Id, "auth.login", "user", user.Id, Client(context, null), cancellationToken);
        return Results.NoContent();
    }

    /// <summary>Where a sign-in came from: address and browser (for the activity log).</summary>
    private static Dictionary<string, object?> Client(HttpContext context, object? extra)
    {
        var details = new Dictionary<string, object?>
        {
            ["ip"] = context.Connection.RemoteIpAddress?.ToString(),
            ["userAgent"] = context.Request.Headers.UserAgent.ToString() is { Length: > 0 } agent ? agent[..Math.Min(agent.Length, 200)] : null,
        };
        if (extra is not null)
        {
            foreach (var property in extra.GetType().GetProperties())
            {
                details[property.Name] = property.GetValue(extra);
            }
        }

        return details;
    }

    private static async Task<IResult> LogoutAsync(HttpContext context, NpgsqlDataSource dataSource, CancellationToken cancellationToken)
    {
        // Rotating the stamp also invalidates copies of this cookie on other devices.
        await using var connection = await dataSource.OpenConnectionAsync(cancellationToken);
        await connection.ExecuteAsync(new CommandDefinition(
            "update users set security_stamp = gen_random_uuid(), updated_at = now() where id = @id",
            new { id = context.User.UserId() },
            cancellationToken: cancellationToken));
        await Audit.WriteAsync(connection, null, context.User.UserId(), "auth.logout", "user", context.User.UserId(), null, cancellationToken);
        await context.SignOutAsync(CookieAuthenticationDefaults.AuthenticationScheme);
        return Results.NoContent();
    }

    private static async Task<IResult> ChangePasswordAsync(
        ChangePasswordRequest request,
        HttpContext context,
        NpgsqlDataSource dataSource,
        PasswordService passwords,
        CancellationToken cancellationToken)
    {
        if (request.NewPassword is null || request.NewPassword.Length < MinimumPasswordLength)
        {
            return ApiErrors.Validation("newPassword", Ui.T("server.passwordMin", ("min", MinimumPasswordLength)));
        }

        await using var connection = await dataSource.OpenConnectionAsync(cancellationToken);
        var user = await connection.QuerySingleAsync<UserRecord>(new CommandDefinition(
            "select * from users where id = @id", new { id = context.User.UserId() }, cancellationToken: cancellationToken));
        if (!passwords.Verify(user, request.CurrentPassword ?? "", out _))
        {
            return ApiErrors.Validation("currentPassword", Ui.T("server.currentPasswordWrong"));
        }

        var updated = await connection.QuerySingleAsync<UserRecord>(new CommandDefinition(
            """
            update users set password_hash = @hash, security_stamp = gen_random_uuid(), updated_at = now()
            where id = @Id returning *
            """,
            new { hash = passwords.Hash(user, request.NewPassword), user.Id },
            cancellationToken: cancellationToken));
        await Audit.WriteAsync(connection, null, user.Id, "user.password_changed", "user", user.Id, null, cancellationToken);

        // Other sessions are signed out by the new stamp; keep this one signed in.
        await SignInAsync(context, updated);
        return Results.NoContent();
    }

    public static ClaimsPrincipal CreatePrincipal(UserRecord user)
    {
        List<Claim> claims =
        [
            new Claim(ClaimTypes.NameIdentifier, user.Id.ToString(System.Globalization.CultureInfo.InvariantCulture)),
            new Claim(ClaimTypes.Name, user.UserName),
            new Claim(ClaimTypes.GivenName, user.DisplayName),
            new Claim(ClaimTypes.Role, user.Role),
            new Claim(ClaimsPrincipalExtensions.StampClaim, user.SecurityStamp.ToString()),
        ];
        claims.AddRange(user.Permissions.Where(ProductMasterData.Common.Permissions.IsValid)
            .Select(permission => new Claim(ProductMasterData.Common.Permissions.ClaimType, permission)));
        return new ClaimsPrincipal(new ClaimsIdentity(claims, CookieAuthenticationDefaults.AuthenticationScheme));
    }

    public static Task SignInAsync(HttpContext context, UserRecord user) =>
        context.SignInAsync(
            CookieAuthenticationDefaults.AuthenticationScheme,
            CreatePrincipal(user),
            new AuthenticationProperties { IsPersistent = true });
}
