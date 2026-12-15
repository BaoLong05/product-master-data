using ProductMasterData.Common;
using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;
using Dapper;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Npgsql;
using ProductMasterData.Features.Auth;
using ProductMasterData.Features.ImageSearch;
using SkiaSharp;

namespace ProductMasterData.Tests;

/// <summary>
/// Runs the API against a throw-away PostgreSQL database. Set PMD_TEST_POSTGRES to an admin connection
/// string (default: the docker compose database on 127.0.0.1:15432); a database named pmd_test_* is
/// created for each test class and dropped afterwards. Never point this at the application database name.
/// </summary>
public sealed class TestApp : WebApplicationFactory<Program>, IAsyncLifetime
{
    public const string AdminPassword = "admin-password-1";
    public const string StaffPassword = "staff-password-1";

    private readonly string _databaseName = $"pmd_test_{Guid.NewGuid():N}";
    private readonly NpgsqlConnectionStringBuilder _admin = new(
        Environment.GetEnvironmentVariable("PMD_TEST_POSTGRES") ?? "Host=127.0.0.1;Port=15432;Username=postgres;Password=postgres");

    public string ConnectionString => new NpgsqlConnectionStringBuilder(_admin.ConnectionString) { Database = _databaseName }.ConnectionString;

    public string PhotoRoot { get; } = Path.Combine(Path.GetTempPath(), "pmd-tests", Guid.NewGuid().ToString("N"), "photos");

    public string LogRoot => Path.Combine(Path.GetDirectoryName(PhotoRoot)!, "logs");

    public string ImportRoot { get; } = Path.Combine(Path.GetTempPath(), "pmd-tests", Guid.NewGuid().ToString("N"), "drive");

    public async Task InitializeAsync()
    {
        await using (var connection = new NpgsqlConnection(_admin.ConnectionString))
        {
            await connection.ExecuteAsync($"create database \"{_databaseName}\"");
        }

        Directory.CreateDirectory(PhotoRoot);
        Directory.CreateDirectory(ImportRoot);
        _ = Server; // start the app: applies migrations
        await CreateUserAsync("admin", "Quản trị", "admin", AdminPassword);
        await CreateUserAsync("kho", "Nhân viên kho", "staff", StaffPassword);
    }

    public new async Task DisposeAsync()
    {
        await base.DisposeAsync();
        NpgsqlConnection.ClearAllPools();
        await using var connection = new NpgsqlConnection(_admin.ConnectionString);
        await connection.ExecuteAsync($"drop database if exists \"{_databaseName}\" with (force)");
        try
        {
            Directory.Delete(Path.GetDirectoryName(PhotoRoot)!, true);
            Directory.Delete(Path.GetDirectoryName(ImportRoot)!, true);
        }
        catch (IOException)
        {
            // Temporary files only.
        }
    }

    protected override void ConfigureWebHost(IWebHostBuilder builder)
    {
        builder.UseEnvironment("Testing");
        builder.ConfigureAppConfiguration((_, configuration) => configuration.AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["ConnectionStrings:Postgres"] = ConnectionString,
            ["Photos:Root"] = PhotoRoot,
            ["Photos:ImportRoot"] = ImportRoot,
            ["Auth:LoginAttemptsPerMinute"] = "1000",
        }));
        builder.UseSetting("Auth:LoginAttemptsPerMinute", "1000");
        builder.UseSetting("ConnectionStrings:Postgres", ConnectionString);
        builder.UseSetting("AppLogs:Folder", LogRoot);
        // The real model is 87 MB; tests compare colours instead, through the same indexing and search code.
        builder.ConfigureTestServices(services => services.AddSingleton<IImageEmbedder, ColourEmbedder>());
    }

    /// <summary>Staff get the default permissions unless <paramref name="permissions"/> is given.</summary>
    public async Task<long> CreateUserAsync(string userName, string displayName, string role, string password, string[]? permissions = null)
    {
        var hash = Services.GetRequiredService<PasswordService>().Hash(new UserRecord { UserName = userName }, password);
        permissions ??= role == Roles.Admin ? [] : [.. Permissions.StaffDefault];
        await using var connection = new NpgsqlConnection(ConnectionString);
        return await connection.ExecuteScalarAsync<long>(
            "insert into users (user_name, display_name, password_hash, role, permissions) values (@userName, @displayName, @hash, @role, @permissions) returning id",
            new { userName, displayName, hash, role, permissions });
    }

    public async Task<NpgsqlConnection> OpenAsync()
    {
        var connection = new NpgsqlConnection(ConnectionString);
        await connection.OpenAsync();
        return connection;
    }

    /// <summary>A browser-like client: keeps cookies and sends the antiforgery header on writes.</summary>
    public async Task<ApiClient> SignInAsync(string userName, string password)
    {
        var client = Anonymous();
        var response = await client.PostAsync("/api/auth/login", new { userName, password });
        Assert.Equal(HttpStatusCode.NoContent, response.StatusCode);
        client.ResetCsrf();
        return client;
    }

    public Task<ApiClient> AdminAsync() => SignInAsync("admin", AdminPassword);

    public Task<ApiClient> StaffAsync() => SignInAsync("kho", StaffPassword);

    public ApiClient Anonymous() => new(CreateClient(new WebApplicationFactoryClientOptions
    {
        BaseAddress = new Uri("https://localhost"),
        HandleCookies = true,
        AllowAutoRedirect = false,
    }));
}

public sealed class ApiClient(HttpClient http)
{
    private string? _csrf;

    public HttpClient Http => http;

    public void ResetCsrf() => _csrf = null;

    public Task<HttpResponseMessage> GetAsync(string path) => http.GetAsync(path);

    public async Task<T> GetJsonAsync<T>(string path)
    {
        var response = await http.GetAsync(path);
        await EnsureAsync(response);
        return (await response.Content.ReadFromJsonAsync<T>(JsonSerializerOptions.Web))!;
    }

    public Task<HttpResponseMessage> PostAsync(string path, object? body = null) => SendAsync(HttpMethod.Post, path, body);

    public Task<HttpResponseMessage> PutAsync(string path, object body) => SendAsync(HttpMethod.Put, path, body);

    public Task<HttpResponseMessage> DeleteAsync(string path) => SendAsync(HttpMethod.Delete, path, null);

    public async Task<T> PostJsonAsync<T>(string path, object? body = null)
    {
        var response = await PostAsync(path, body);
        await EnsureAsync(response);
        return (await response.Content.ReadFromJsonAsync<T>(JsonSerializerOptions.Web))!;
    }

    public async Task<HttpResponseMessage> SendAsync(HttpMethod method, string path, object? body, bool withCsrf = true)
    {
        using var request = new HttpRequestMessage(method, path);
        if (body is HttpContent content)
        {
            request.Content = content;
        }
        else if (body is not null)
        {
            request.Content = JsonContent.Create(body, options: JsonSerializerOptions.Web);
        }

        if (withCsrf)
        {
            request.Headers.Add("X-CSRF-TOKEN", await CsrfAsync());
        }

        return await http.SendAsync(request);
    }

    public async Task<HttpResponseMessage> UploadAsync(string path, string field, byte[] bytes, string fileName, string contentType)
    {
        var form = new MultipartFormDataContent();
        var file = new ByteArrayContent(bytes);
        file.Headers.ContentType = new MediaTypeHeaderValue(contentType);
        form.Add(file, field, fileName);
        return await SendAsync(HttpMethod.Post, path, form);
    }

    private async Task<string> CsrfAsync()
    {
        if (_csrf is null)
        {
            var response = await http.GetFromJsonAsync<JsonElement>("/api/auth/csrf");
            _csrf = response.GetProperty("token").GetString();
        }

        return _csrf!;
    }

    public static async Task EnsureAsync(HttpResponseMessage response)
    {
        if (!response.IsSuccessStatusCode)
        {
            throw new HttpRequestException($"{(int)response.StatusCode} {await response.Content.ReadAsStringAsync()}");
        }
    }

    public static async Task<string?> ErrorCodeAsync(HttpResponseMessage response)
    {
        var body = await response.Content.ReadFromJsonAsync<JsonElement>();
        return body.TryGetProperty("code", out var code) ? code.GetString() : null;
    }
}

/// <summary>Test stand-in for the DINO model: a 4×4×4 colour histogram of the region.</summary>
public sealed class ColourEmbedder : IImageEmbedder
{
    public string ModelId => "test-colour";

    public int Dimensions => 64;

    public bool Available => true;

    public float[] Embed(SKBitmap image, SKRectI region)
    {
        var v = new float[Dimensions];
        for (var y = region.Top; y < region.Bottom; y += 2)
        {
            for (var x = region.Left; x < region.Right; x += 2)
            {
                var p = image.GetPixel(x, y);
                v[(p.Red / 64 * 16) + (p.Green / 64 * 4) + (p.Blue / 64)]++;
            }
        }

        return VectorMath.Normalize(v);
    }
}
