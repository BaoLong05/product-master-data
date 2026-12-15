using System.Security.Claims;

namespace ProductMasterData.Common;

public static class Roles
{
    public const string Admin = "admin";
    public const string Staff = "staff";

    public static bool IsValid(string? role) => role is Admin or Staff;
}

/// <summary>
/// Screens and actions an admin grants to staff accounts. Admins hold every permission; managing
/// accounts stays admin-only so a staff member can never grant themselves more.
/// </summary>
public static class Permissions
{
    public const string ClaimType = "pmd:perm";

    public const string ProductsView = "products.view";
    public const string ProductsCreate = "products.create";
    public const string ProductsEdit = "products.edit";
    public const string ProductsDelete = "products.delete";
    public const string PricesView = "prices.view";
    public const string CatalogsManage = "catalogs.manage";
    public const string ImportsExcel = "imports.excel";
    public const string LegacyPhotos = "photos.legacy";
    public const string LogsView = "logs.view";

    public static readonly IReadOnlyList<string> All =
    [
        ProductsView, ProductsCreate, ProductsEdit, ProductsDelete, PricesView, CatalogsManage, ImportsExcel, LegacyPhotos, LogsView,
    ];

    /// <summary>Given to a new staff account when the admin does not choose.</summary>
    public static readonly IReadOnlyList<string> StaffDefault = [ProductsView, ProductsCreate, ProductsEdit];

    public static bool IsValid(string? permission) => permission is not null && All.Contains(permission);

    /// <summary>
    /// Valid, distinct and in the canonical order; null when any entry is unknown. Editing or deleting
    /// an item starts from opening it, so those bring the view permission with them.
    /// </summary>
    public static string[]? Normalize(IEnumerable<string>? permissions)
    {
        var set = (permissions ?? []).ToHashSet(StringComparer.Ordinal);
        if (!set.All(IsValid))
        {
            return null;
        }

        if (set.Contains(ProductsEdit) || set.Contains(ProductsDelete))
        {
            set.Add(ProductsView);
        }

        return All.Where(set.Contains).ToArray();
    }
}

public static class ClaimsPrincipalExtensions
{
    public const string StampClaim = "pmd:stamp";

    public static long UserId(this ClaimsPrincipal user) =>
        long.TryParse(user.FindFirstValue(ClaimTypes.NameIdentifier), out var id)
            ? id
            : throw new InvalidOperationException("The request is not authenticated.");

    public static bool IsAdmin(this ClaimsPrincipal user) => user.IsInRole(Roles.Admin);

    public static bool Can(this ClaimsPrincipal user, string permission) =>
        user.IsAdmin() || user.HasClaim(Permissions.ClaimType, permission);

    public static IReadOnlyList<string> EffectivePermissions(this ClaimsPrincipal user) =>
        Permissions.All.Where(user.Can).ToList();
}

public static class Policies
{
    public const string Admin = "admin";

    /// <summary>Create or edit: the entry form, its code preview and photo uploads.</summary>
    public const string ProductsWrite = "products.write";

    public static string For(string permission) => "perm:" + permission;
}
