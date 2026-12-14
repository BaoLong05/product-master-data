using Microsoft.AspNetCore.Identity;

namespace ProductMasterData.Features.Auth;

/// <summary>ASP.NET Core Identity's adaptive PBKDF2 hasher, without the rest of Identity.</summary>
public sealed class PasswordService
{
    private readonly PasswordHasher<UserRecord> _hasher = new();

    public string Hash(UserRecord user, string password) => _hasher.HashPassword(user, password);

    /// <summary>True when the password matches; <paramref name="rehash"/> is set when the stored hash should be upgraded.</summary>
    public bool Verify(UserRecord user, string password, out string? rehash)
    {
        rehash = null;
        var result = _hasher.VerifyHashedPassword(user, user.PasswordHash, password);
        if (result == PasswordVerificationResult.SuccessRehashNeeded)
        {
            rehash = _hasher.HashPassword(user, password);
        }

        return result != PasswordVerificationResult.Failed;
    }
}
