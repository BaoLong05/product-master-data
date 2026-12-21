using ProductMasterData;
using System.Threading.RateLimiting;
using Microsoft.AspNetCore.Antiforgery;
using Microsoft.AspNetCore.Authentication.Cookies;
using Microsoft.AspNetCore.Diagnostics;
using Npgsql;
using ProductMasterData.Common;
using ProductMasterData.Database;
using ProductMasterData.Features.Auth;
using ProductMasterData.Features.Catalogs;
using ProductMasterData.Features.ImageSearch;
using ProductMasterData.Features.Profile;
using ProductMasterData.Features.Imports;
using ProductMasterData.Features.Logs;
using ProductMasterData.Features.LegacyPhotos;
using ProductMasterData.Features.PhoneCapture;
using ProductMasterData.Features.Photos;
using ProductMasterData.Features.Products;
using ProductMasterData.Features.Users;

var builder = WebApplication.CreateBuilder(new WebApplicationOptions
{
    Args = args,
    // A Windows service starts in System32; serve files from the app folder instead.
    ContentRootPath = Microsoft.Extensions.Hosting.WindowsServices.WindowsServiceHelpers.IsWindowsService() ? AppContext.BaseDirectory : null,
});

builder.Services.AddWindowsService(options => options.ServiceName = "ProductMasterData");
builder.AddAppLogging();
builder.Services.Configure<PhotoOptions>(builder.Configuration.GetSection(PhotoOptions.Section));
builder.Services.Configure<ImportOptions>(builder.Configuration.GetSection(ImportOptions.Section));
builder.Services.Configure<ImageSearchOptions>(builder.Configuration.GetSection(ImageSearchOptions.Section));

DbSetup.ConfigureDapper();
var connectionString = builder.Configuration.GetConnectionString("Postgres")
    ?? throw new InvalidOperationException("ConnectionStrings:Postgres is not configured.");
builder.Services.AddSingleton(_ => NpgsqlDataSource.Create(connectionString));
builder.Services.AddSingleton(TimeProvider.System);
builder.Services.AddMemoryCache();
builder.Services.AddSingleton<MigrationRunner>();
builder.Services.AddSingleton<PasswordService>();
builder.Services.AddSingleton<PhotoStorage>();
builder.Services.AddSingleton<PhoneCaptureStore>();
builder.Services.AddSingleton<ImportService>();
builder.Services.AddSingleton<LegacyPhotoQueue>();
builder.Services.AddHostedService(services => services.GetRequiredService<LegacyPhotoQueue>());
builder.Services.AddSingleton<LegacyPhotoService>();
builder.Services.AddSingleton<IImageEmbedder, DinoEmbedder>();
builder.Services.AddSingleton<ImageSearchIndex>();
builder.Services.AddSingleton<ImageSearchIndexer>();
builder.Services.AddHostedService(services => services.GetRequiredService<ImageSearchIndexer>());
builder.Services.AddProblemDetails();
builder.Services.AddLocalization();

builder.Services
    .AddAuthentication(CookieAuthenticationDefaults.AuthenticationScheme)
    .AddCookie(options =>
    {
        options.Cookie.Name = "pmd.session";
        options.Cookie.HttpOnly = true;
        options.Cookie.SameSite = SameSiteMode.Strict;
        options.Cookie.SecurePolicy = CookieSecurePolicy.Always;
        options.ExpireTimeSpan = TimeSpan.FromHours(12);
        options.SlidingExpiration = true;
        options.Events.OnValidatePrincipal = SessionValidator.ValidateAsync;
        options.Events.OnRedirectToLogin = context => WriteProblemAsync(context.HttpContext, StatusCodes.Status401Unauthorized, "unauthenticated");
        options.Events.OnRedirectToAccessDenied = context => WriteProblemAsync(context.HttpContext, StatusCodes.Status403Forbidden, "forbidden");
    });
var authorization = builder.Services.AddAuthorizationBuilder()
    .SetFallbackPolicy(new Microsoft.AspNetCore.Authorization.AuthorizationPolicyBuilder().RequireAuthenticatedUser().Build())
    .AddPolicy(Policies.Admin, policy => policy.RequireRole(Roles.Admin))
    .AddPolicy(Policies.ProductsWrite, policy => policy.RequireAssertion(context =>
        context.User.Can(Permissions.ProductsCreate) || context.User.Can(Permissions.ProductsEdit)));
foreach (var permission in Permissions.All)
{
    authorization.AddPolicy(Policies.For(permission), policy => policy.RequireAssertion(context => context.User.Can(permission)));
}
builder.Services.AddAntiforgery(options =>
{
    options.HeaderName = "X-CSRF-TOKEN";
    options.Cookie.Name = "pmd.csrf";
    options.Cookie.HttpOnly = true;
    options.Cookie.SameSite = SameSiteMode.Strict;
    options.Cookie.SecurePolicy = CookieSecurePolicy.Always;
});
var loginAttemptsPerMinute = builder.Configuration.GetValue("Auth:LoginAttemptsPerMinute", 5);
builder.Services.AddRateLimiter(options =>
{
    options.OnRejected = (context, _) =>
        new ValueTask(WriteProblemAsync(context.HttpContext, StatusCodes.Status429TooManyRequests, "too_many_attempts"));
    options.AddPolicy(AuthEndpoints.LoginRateLimit, context => RateLimitPartition.GetFixedWindowLimiter(
        context.Connection.RemoteIpAddress?.ToString() ?? "unknown",
        _ => new FixedWindowRateLimiterOptions { PermitLimit = loginAttemptsPerMinute, Window = TimeSpan.FromMinutes(1), QueueLimit = 0 }));
});

var app = builder.Build();

if (args is ["create-admin" or "create-user" or "import-excel" or "reset-products" or "link-legacy-photos", ..])
{
    await app.Services.GetRequiredService<MigrationRunner>().MigrateAsync(CancellationToken.None);
    return args[0] switch
    {
        "import-excel" => await ImportCli.RunAsync(app.Services, args),
        "reset-products" => await ResetCli.RunAsync(app.Services, args),
        "link-legacy-photos" => await LegacyPhotoCli.RunAsync(app.Services, args),
        _ => await AdminBootstrap.RunAsync(app.Services, args),
    };
}

await app.Services.GetRequiredService<MigrationRunner>().MigrateAsync(CancellationToken.None);

app.UseExceptionHandler(errorApp => errorApp.Run(async context =>
{
    var exception = context.Features.Get<IExceptionHandlerFeature>()?.Error;
    var status = exception is BadHttpRequestException badRequest ? badRequest.StatusCode : StatusCodes.Status500InternalServerError;
    await WriteProblemAsync(context, status, status == StatusCodes.Status413PayloadTooLarge ? "file_too_large" : status < 500 ? "bad_request" : "server_error");
}));
app.UseHttpsRedirection();
app.UseDefaultFiles();
app.UseStaticFiles();
app.UseAppRequestLogging();
app.UseRouting();
app.UseRequestLocalization(Ui.LocalizationOptions());
app.UseRateLimiter();
app.UseAuthentication();
app.UseAuthorization();

// Every state-changing API call must carry the antiforgery header (cookie auth is otherwise CSRF-prone).
app.Use(async (context, next) =>
{
    if (context.Request.Path.StartsWithSegments("/api") && !HttpMethods.IsGet(context.Request.Method) && !HttpMethods.IsHead(context.Request.Method))
    {
        var antiforgery = context.RequestServices.GetRequiredService<IAntiforgery>();
        if (!await antiforgery.IsRequestValidAsync(context))
        {
            await WriteProblemAsync(context, StatusCodes.Status400BadRequest, "invalid_csrf");
            return;
        }
    }

    await next(context);
});

app.MapGet("/health", async (NpgsqlDataSource dataSource, CancellationToken cancellationToken) =>
{
    await using var command = dataSource.CreateCommand("select 1");
    await command.ExecuteScalarAsync(cancellationToken);
    return Results.Ok(new { status = "ok" });
}).AllowAnonymous();

app.MapAuthEndpoints();
app.MapProfileEndpoints();
app.MapUserEndpoints();
app.MapCatalogEndpoints();
app.MapProductEndpoints();
app.MapLabelEndpoints();
app.MapCustomerMoveEndpoints();
app.MapPhotoEndpoints();
app.MapPhoneCaptureEndpoints();
app.MapImportEndpoints();
app.MapLegacyPhotoEndpoints();
app.MapImageSearchEndpoints();
app.MapLogEndpoints();
app.MapFallback("/api/{**path}", () => ApiErrors.NotFound()).AllowAnonymous();
app.MapFallbackToFile("index.html").AllowAnonymous();

await app.RunAsync();
return 0;

static Task WriteProblemAsync(HttpContext context, int status, string code)
{
    context.Response.StatusCode = status;
    return context.Response.WriteAsJsonAsync(
        new { type = "about:blank", title = code, status, code },
        options: null,
        contentType: "application/problem+json");
}

public partial class Program;
