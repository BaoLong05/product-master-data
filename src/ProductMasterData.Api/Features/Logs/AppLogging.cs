using Serilog;
using Serilog.Events;
using Serilog.Formatting.Compact;

namespace ProductMasterData.Features.Logs;

public sealed class AppLogOptions
{
    public const string Section = "AppLogs";

    /// <summary>Folder of the daily log files (app-yyyyMMdd.clef); default "logs" next to the app.</summary>
    public string Folder { get; set; } = "";

    /// <summary>Daily files kept; older ones are deleted.</summary>
    public int RetainDays { get; set; } = 90;

    /// <summary>The office's time zone: "a day" on the log page starts at midnight here.</summary>
    public string TimeZone { get; set; } = "Asia/Bangkok";
}

/// <summary>
/// Serilog: console (the server.log the start script captures) plus one JSON-lines file per day that
/// the log page reads. Every API request is one line with who made it, the result and how long it took.
/// </summary>
public static class AppLogging
{
    public static string Folder(IConfiguration configuration, IHostEnvironment environment)
    {
        var folder = configuration[$"{AppLogOptions.Section}:Folder"];
        return Path.GetFullPath(string.IsNullOrWhiteSpace(folder) ? Path.Combine(environment.ContentRootPath, "logs") : folder);
    }

    public static string FileFor(string folder, DateOnly day) => Path.Combine(folder, $"app-{day:yyyyMMdd}.clef");

    public static void AddAppLogging(this WebApplicationBuilder builder)
    {
        builder.Services.Configure<AppLogOptions>(builder.Configuration.GetSection(AppLogOptions.Section));
        var folder = Folder(builder.Configuration, builder.Environment);
        var retain = builder.Configuration.GetValue<int?>($"{AppLogOptions.Section}:RetainDays") ?? 90;
        builder.Services.AddSerilog((services, configuration) => configuration
            .MinimumLevel.Information()
            .MinimumLevel.Override("Microsoft", LogEventLevel.Warning)
            .MinimumLevel.Override("Microsoft.Hosting.Lifetime", LogEventLevel.Information)
            .MinimumLevel.Override("System", LogEventLevel.Warning)
            .Enrich.FromLogContext()
            .WriteTo.Console()
            .WriteTo.File(
                new RenderedCompactJsonFormatter(),
                Path.Combine(folder, "app-.clef"),
                rollingInterval: RollingInterval.Day,
                retainedFileCountLimit: retain,
                shared: true,
                flushToDiskInterval: TimeSpan.FromSeconds(1)),
            preserveStaticLogger: true);
    }

    public static void UseAppRequestLogging(this WebApplication app) =>
        app.UseSerilogRequestLogging(options =>
        {
            // This app's own logger, not the process-wide Log.Logger (another host may replace it).
            options.Logger = app.Services.GetRequiredService<Serilog.ILogger>();
            options.MessageTemplate = "{RequestMethod:l} {RequestPath:l} → {StatusCode} ({Elapsed:0} ms) · {UserName:l}";
            options.GetLevel = (context, _, exception) =>
                exception is not null || context.Response.StatusCode >= 500 ? LogEventLevel.Error
                : !context.Request.Path.StartsWithSegments("/api") ? LogEventLevel.Verbose
                // Pictures and the search-status poll would drown everything else.
                : context.Request.Path.StartsWithSegments("/api/photos") || context.Request.Path.Value!.EndsWith("/avatar", StringComparison.Ordinal) || context.Request.Path.StartsWithSegments("/api/search/photo/status") ? LogEventLevel.Verbose
                : context.Response.StatusCode >= 400 ? LogEventLevel.Warning
                // The log page refreshes itself; reading the log is not news.
                : context.Request.Path.StartsWithSegments("/api/admin/logs") || context.Request.Path.StartsWithSegments("/api/admin/activity") ? LogEventLevel.Verbose
                : LogEventLevel.Information;
            options.EnrichDiagnosticContext = (diagnostics, context) =>
            {
                diagnostics.Set("UserName", context.User.Identity?.IsAuthenticated == true ? context.User.Identity.Name : "-");
                diagnostics.Set("ClientIp", context.Connection.RemoteIpAddress?.ToString() ?? "");
            };
        });
}
