using System.Globalization;
using System.Resources;
using Microsoft.AspNetCore.Localization;

namespace ProductMasterData;

/// <summary>
/// Interface text in Vietnamese, English and Korean, from Resources/Ui.resx (Vietnamese, the default),
/// Ui.en.resx and Ui.ko.resx: .NET resource files read with <see cref="ResourceManager"/>, in the
/// culture that request localization picked for the request. The web app is built from the same files.
/// </summary>
public sealed class Ui
{
    public static readonly string[] Languages = ["vi", "en", "ko"];

    /// <summary>Cookie the web app sets when someone switches language.</summary>
    public const string CookieName = "pmd.lang";

    private static readonly ResourceManager Resources = new("ProductMasterData.Resources.Ui", typeof(Ui).Assembly);

    /// <summary>Text for <paramref name="key"/> in the current UI culture, with {name} placeholders filled in.</summary>
    public static string T(string key, params (string Name, object Value)[] values)
    {
        var text = Resources.GetString(key, CultureInfo.CurrentUICulture) ?? key;
        foreach (var (name, value) in values)
        {
            text = text.Replace("{" + name + "}", Convert.ToString(value, CultureInfo.InvariantCulture), StringComparison.Ordinal);
        }

        return text;
    }

    /// <summary>
    /// Text language (UI culture) vi (default), en or ko: from the language cookie, else the browser's
    /// Accept-Language. Only the text changes: number and date formatting (the culture) stays as it was.
    /// </summary>
    public static RequestLocalizationOptions LocalizationOptions()
    {
        var formatting = CultureInfo.CurrentCulture;
        var options = new RequestLocalizationOptions
        {
            DefaultRequestCulture = new RequestCulture(formatting, new CultureInfo("vi")),
            SupportedCultures = [formatting],
            SupportedUICultures = Languages.Select(lang => new CultureInfo(lang)).ToList(),
            FallBackToParentUICultures = true,
        };
        options.RequestCultureProviders =
        [
            new CustomRequestCultureProvider(context =>
            {
                var lang = context.Request.Cookies[CookieName];
                return Task.FromResult(lang is not null && Languages.Contains(lang) ? new ProviderCultureResult(formatting.Name, lang) : null);
            }),
            new AcceptLanguageHeaderRequestCultureProvider(),
        ];
        return options;
    }
}
