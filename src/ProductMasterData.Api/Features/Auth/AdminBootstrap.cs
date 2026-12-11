using Dapper;
using Npgsql;
using ProductMasterData.Common;

namespace ProductMasterData.Features.Auth;

/// <summary>
/// Local setup from the command line:
/// <c>create-admin &lt;userName&gt; [displayName]</c> or <c>create-user &lt;userName&gt; &lt;displayName&gt; &lt;admin|staff&gt;</c>.
/// The password is read from the PMD_NEW_PASSWORD (or PMD_ADMIN_PASSWORD) environment variable or typed at
/// the console; no default credentials exist.
/// </summary>
public static class AdminBootstrap
{
    public static async Task<int> RunAsync(IServiceProvider services, string[] args)
    {
        var isCreateUser = args[0] == "create-user";
        if (args.Length < 2 || (isCreateUser && (args.Length < 4 || !Roles.IsValid(args[3]))))
        {
            Console.Error.WriteLine("Usage: create-admin <userName> [displayName] | create-user <userName> <displayName> <admin|staff>");
            return 2;
        }

        var userName = args[1].Trim();
        var displayName = args.Length > 2 ? args[2].Trim() : userName;
        var role = isCreateUser ? args[3] : Roles.Admin;
        var password = Environment.GetEnvironmentVariable("PMD_NEW_PASSWORD")
            ?? Environment.GetEnvironmentVariable("PMD_ADMIN_PASSWORD")
            ?? ReadPassword();
        if (password.Length < AuthEndpoints.MinimumPasswordLength)
        {
            Console.Error.WriteLine($"The password must have at least {AuthEndpoints.MinimumPasswordLength} characters.");
            return 2;
        }

        var dataSource = services.GetRequiredService<NpgsqlDataSource>();
        var passwords = services.GetRequiredService<PasswordService>();
        await using var connection = await dataSource.OpenConnectionAsync();
        var exists = await connection.ExecuteScalarAsync<bool>(
            "select exists (select 1 from users where lower(user_name) = lower(@userName))", new { userName });
        if (exists)
        {
            Console.Error.WriteLine($"An account named '{userName}' already exists.");
            return 1;
        }

        var hash = passwords.Hash(new UserRecord { UserName = userName }, password);
        var id = await connection.ExecuteScalarAsync<long>(
            """
            insert into users (user_name, display_name, password_hash, role, permissions)
            values (@userName, @displayName, @hash, @role, @permissions) returning id
            """,
            new { userName, displayName, hash, role, permissions = role == Roles.Admin ? [] : Permissions.StaffDefault.ToArray() });
        await Audit.WriteAsync(connection, null, null, "user.created", "user", id, new { userName, role, source = args[0] }, CancellationToken.None);
        Console.WriteLine($"Created {role} account '{userName}'.");
        return 0;
    }

    private static string ReadPassword()
    {
        Console.Write("Password: ");
        var password = new System.Text.StringBuilder();
        while (true)
        {
            var key = Console.ReadKey(intercept: true);
            if (key.Key == ConsoleKey.Enter)
            {
                break;
            }

            if (key.Key == ConsoleKey.Backspace)
            {
                if (password.Length > 0)
                {
                    password.Length--;
                }

                continue;
            }

            password.Append(key.KeyChar);
        }

        Console.WriteLine();
        return password.ToString();
    }
}
