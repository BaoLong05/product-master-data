using System.Security.Claims;
using Dapper;
using Npgsql;
using ProductMasterData.Common;
using ProductMasterData.Features.Auth;

namespace ProductMasterData.Features.Users;

public sealed record UserResponse(long Id, string UserName, string DisplayName, string Role, bool IsActive, IReadOnlyList<string> Permissions, DateTimeOffset CreatedAt, string? AvatarUrl);

/// <summary>Database row; Npgsql reads timestamptz as a UTC DateTime.</summary>
public sealed class UserRow
{
    public long Id { get; init; }
    public string UserName { get; init; } = "";
    public string DisplayName { get; init; } = "";
    public string Role { get; init; } = "";
    public bool IsActive { get; init; }
    public string[] Permissions { get; init; } = [];
    public DateTime CreatedAt { get; init; }
    public DateTime? AvatarUpdatedAt { get; init; }

    /// <summary>Admins are listed with every permission, which is what they effectively hold.</summary>
    public UserResponse ToResponse() => new(
        Id,
        UserName,
        DisplayName,
        Role,
        IsActive,
        Role == Roles.Admin ? Common.Permissions.All : Permissions,
        DateTime.SpecifyKind(CreatedAt, DateTimeKind.Utc),
        Profile.ProfileEndpoints.AvatarUrl(Id, AvatarUpdatedAt));
}

public sealed record CreateUserRequest(string? UserName, string? DisplayName, string? Role, string? Password, string[]? Permissions);

public sealed record UpdateUserRequest(string? DisplayName, string? Role, bool IsActive, string[]? Permissions);

public sealed record ResetPasswordRequest(string? Password);

public static class UserEndpoints
{
    private const string Columns = "id, user_name, display_name, role, is_active, permissions, created_at, avatar_updated_at";

    public static void MapUserEndpoints(this IEndpointRouteBuilder app)
    {
        var users = app.MapGroup("/api/admin/users").WithTags("Users").RequireAuthorization(Policies.Admin);
        users.MapGet("", ListAsync);
        users.MapPost("", CreateAsync);
        users.MapPut("/{id:long}", UpdateAsync);
        users.MapPost("/{id:long}/password", ResetPasswordAsync);
    }

    private static async Task<IResult> ListAsync(NpgsqlDataSource dataSource, CancellationToken cancellationToken)
    {
        await using var connection = await dataSource.OpenConnectionAsync(cancellationToken);
        var rows = await connection.QueryAsync<UserRow>(new CommandDefinition(
            $"select {Columns} from users order by is_active desc, lower(display_name)",
            cancellationToken: cancellationToken));
        return Results.Ok(rows.Select(row => row.ToResponse()));
    }

    private static async Task<IResult> CreateAsync(
        CreateUserRequest request,
        ClaimsPrincipal actor,
        NpgsqlDataSource dataSource,
        PasswordService passwords,
        CancellationToken cancellationToken)
    {
        var errors = new ValidationErrors();
        var userName = TextUtil.Clean(request.UserName);
        var displayName = TextUtil.Clean(request.DisplayName);
        if (userName is null || userName.Length > 64)
        {
            errors.Add("userName", Ui.T("server.userName"));
        }

        if (displayName is null || displayName.Length > 100)
        {
            errors.Add("displayName", Ui.T("server.displayName"));
        }

        if (!Roles.IsValid(request.Role))
        {
            errors.Add("role", Ui.T("server.roleInvalid"));
        }

        if (request.Password is null || request.Password.Length < AuthEndpoints.MinimumPasswordLength)
        {
            errors.Add("password", Ui.T("server.passwordMin", ("min", AuthEndpoints.MinimumPasswordLength)));
        }

        var permissions = StoredPermissions(request.Role, request.Permissions ?? [.. Permissions.StaffDefault]);
        if (permissions is null)
        {
            errors.Add("permissions", Ui.T("server.permissionsInvalid"));
        }

        if (errors.Any)
        {
            return errors.ToResult();
        }

        await using var connection = await dataSource.OpenConnectionAsync(cancellationToken);
        try
        {
            var created = (await connection.QuerySingleAsync<UserRow>(new CommandDefinition(
                $"""
                insert into users (user_name, display_name, password_hash, role, permissions)
                values (@userName, @displayName, @hash, @role, @permissions)
                returning {Columns}
                """,
                new { userName, displayName, hash = passwords.Hash(new UserRecord { UserName = userName! }, request.Password!), role = request.Role, permissions },
                cancellationToken: cancellationToken))).ToResponse();
            await Audit.WriteAsync(connection, null, actor.UserId(), "user.created", "user", created.Id, new { userName, role = request.Role, permissions }, cancellationToken);
            return Results.Ok(created);
        }
        catch (PostgresException exception) when (exception.IsUniqueViolation("users_user_name_ux"))
        {
            return ApiErrors.Validation("userName", Ui.T("server.userNameTaken"));
        }
    }

    private static async Task<IResult> UpdateAsync(
        long id,
        UpdateUserRequest request,
        ClaimsPrincipal actor,
        NpgsqlDataSource dataSource,
        CancellationToken cancellationToken)
    {
        var displayName = TextUtil.Clean(request.DisplayName);
        if (displayName is null || displayName.Length > 100)
        {
            return ApiErrors.Validation("displayName", Ui.T("server.displayName"));
        }

        if (!Roles.IsValid(request.Role))
        {
            return ApiErrors.Validation("role", Ui.T("server.roleInvalid"));
        }

        if (StoredPermissions(request.Role, request.Permissions ?? []) is not { } permissions)
        {
            return ApiErrors.Validation("permissions", Ui.T("server.permissionsInvalid"));
        }

        await using var connection = await dataSource.OpenConnectionAsync(cancellationToken);
        await using var transaction = await connection.BeginTransactionAsync(cancellationToken);
        // Serialize admin changes so two requests cannot both remove "the other" last admin.
        await connection.ExecuteAsync(new CommandDefinition(
            "select pg_advisory_xact_lock(7301202613)", transaction: transaction, cancellationToken: cancellationToken));

        var current = await connection.QuerySingleOrDefaultAsync<UserRecord>(new CommandDefinition(
            "select * from users where id = @id for update", new { id }, transaction, cancellationToken: cancellationToken));
        if (current is null)
        {
            return ApiErrors.NotFound();
        }

        var losesAdmin = current.Role == Roles.Admin && current.IsActive && (request.Role != Roles.Admin || !request.IsActive);
        if (losesAdmin)
        {
            var otherAdmins = await connection.ExecuteScalarAsync<int>(new CommandDefinition(
                "select count(*) from users where role = 'admin' and is_active and id <> @id",
                new { id },
                transaction,
                cancellationToken: cancellationToken));
            if (otherAdmins == 0)
            {
                return ApiErrors.Conflict("last_admin");
            }
        }

        // A changed role or a deactivation ends that person's existing sessions.
        var rotateStamp = current.Role != request.Role || current.IsActive != request.IsActive;
        var updated = (await connection.QuerySingleAsync<UserRow>(new CommandDefinition(
            $"""
            update users
            set display_name = @displayName, role = @Role, is_active = @IsActive, permissions = @permissions, updated_at = now(),
                security_stamp = case when @rotateStamp then gen_random_uuid() else security_stamp end
            where id = @id
            returning {Columns}
            """,
            new { id, displayName, request.Role, request.IsActive, permissions, rotateStamp },
            transaction,
            cancellationToken: cancellationToken))).ToResponse();
        await Audit.WriteAsync(connection, transaction, actor.UserId(), "user.updated", "user", id,
            new
            {
                from = new { current.Role, current.IsActive, current.Permissions },
                to = new { request.Role, request.IsActive, Permissions = permissions },
            },
            cancellationToken);
        await transaction.CommitAsync(cancellationToken);
        return Results.Ok(updated);
    }

    private static async Task<IResult> ResetPasswordAsync(
        long id,
        ResetPasswordRequest request,
        ClaimsPrincipal actor,
        NpgsqlDataSource dataSource,
        PasswordService passwords,
        CancellationToken cancellationToken)
    {
        if (request.Password is null || request.Password.Length < AuthEndpoints.MinimumPasswordLength)
        {
            return ApiErrors.Validation("password", Ui.T("server.passwordMin", ("min", AuthEndpoints.MinimumPasswordLength)));
        }

        await using var connection = await dataSource.OpenConnectionAsync(cancellationToken);
        var user = await connection.QuerySingleOrDefaultAsync<UserRecord>(new CommandDefinition(
            "select * from users where id = @id", new { id }, cancellationToken: cancellationToken));
        if (user is null)
        {
            return ApiErrors.NotFound();
        }

        await connection.ExecuteAsync(new CommandDefinition(
            "update users set password_hash = @hash, security_stamp = gen_random_uuid(), updated_at = now() where id = @id",
            new { id, hash = passwords.Hash(user, request.Password) },
            cancellationToken: cancellationToken));
        await Audit.WriteAsync(connection, null, actor.UserId(), "user.password_reset", "user", id, null, cancellationToken);
        return Results.NoContent();
    }

    /// <summary>Admins hold every permission implicitly, so nothing is stored for them.</summary>
    private static string[]? StoredPermissions(string? role, string[] requested) =>
        role == Roles.Admin ? [] : Permissions.Normalize(requested);
}
