using System.Security.Claims;
using Dapper;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Authentication.Cookies;
using Npgsql;
using ProductMasterData.Common;

namespace ProductMasterData.Features.Auth;

/// <summary>
/// Checks on every request that the account is still active and the cookie's security stamp is
/// current. Logout, password changes, role changes and deactivation rotate the stamp. The principal
/// is rebuilt from the current row so permission changes take effect on the next request.
/// </summary>
public static class SessionValidator
{
    public static async Task ValidateAsync(CookieValidatePrincipalContext context)
    {
        var principal = context.Principal;
        if (principal is null
            || !long.TryParse(principal.FindFirstValue(ClaimTypes.NameIdentifier), out var userId)
            || !Guid.TryParse(principal.FindFirstValue(ClaimsPrincipalExtensions.StampClaim), out var stamp))
        {
            await RejectAsync(context);
            return;
        }

        var dataSource = context.HttpContext.RequestServices.GetRequiredService<NpgsqlDataSource>();
        await using var connection = await dataSource.OpenConnectionAsync(context.HttpContext.RequestAborted);
        var user = await connection.QuerySingleOrDefaultAsync<UserRecord>(new CommandDefinition(
            "select * from users where id = @userId and is_active and security_stamp = @stamp",
            new { userId, stamp },
            cancellationToken: context.HttpContext.RequestAborted));
        if (user is null)
        {
            await RejectAsync(context);
            return;
        }

        // Role, name and permissions come from the database on every request, so an admin's
        // change applies at once without signing the person out.
        context.ReplacePrincipal(AuthEndpoints.CreatePrincipal(user));
    }

    private static async Task RejectAsync(CookieValidatePrincipalContext context)
    {
        context.RejectPrincipal();
        await context.HttpContext.SignOutAsync(CookieAuthenticationDefaults.AuthenticationScheme);
    }
}
