using System.Text.RegularExpressions;
using ProductMasterData.Common;

namespace ProductMasterData.Features.Catalogs;

/// <summary>Shelf letter and code-prefix rules for customer names; mirrors frontend/src/lib/text.ts.</summary>
public static partial class CustomerNaming
{
    private static readonly string[] CompanyWords = ["CONG TY", "CTY", "TNHH", "CO PHAN", "CP", "MTV"];

    public static string SignificantName(string name)
    {
        var rest = NonAlphanumeric().Replace(TextUtil.FoldUpper(name), " ").Trim();
        var changed = true;
        while (changed)
        {
            changed = false;
            foreach (var word in CompanyWords)
            {
                if (rest == word)
                {
                    return "";
                }

                if (rest.StartsWith(word + " ", StringComparison.Ordinal))
                {
                    rest = rest[(word.Length + 1)..].Trim();
                    changed = true;
                }
            }
        }

        return rest;
    }

    public static string Letter(string name) => Compact(SignificantName(name)) is { Length: > 0 } compact ? compact[..1] : "";

    public static string SuggestPrefix(string name)
    {
        var compact = Compact(SignificantName(name));
        return compact.Length >= 2 ? compact[..2] : compact.Length == 1 ? compact : "KH";
    }

    public static bool IsValidPrefix(string? prefix) => prefix is not null && PrefixFormat().IsMatch(prefix);

    private static string Compact(string value) => NonAlphanumericCompact().Replace(value, "");

    [GeneratedRegex("[^A-Z0-9]+")]
    private static partial Regex NonAlphanumeric();

    [GeneratedRegex("[^A-Z0-9]")]
    private static partial Regex NonAlphanumericCompact();

    [GeneratedRegex("^[A-Z0-9]{1,6}$")]
    private static partial Regex PrefixFormat();
}
