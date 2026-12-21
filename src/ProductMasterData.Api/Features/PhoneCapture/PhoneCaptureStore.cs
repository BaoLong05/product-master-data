using System.Collections.Concurrent;
using System.Security.Cryptography;

namespace ProductMasterData.Features.PhoneCapture;

/// <summary>A photo the phone sent, waiting for the computer to pick it up.</summary>
public sealed record CapturedPhoto(int Sequence, byte[] Bytes, string ContentType, DateTimeOffset ReceivedAt);

/// <summary>
/// One pairing between a computer (signed in) and a phone (holding the token from the QR code).
/// The phone may only drop photos here; the computer takes them into its own form.
/// </summary>
public sealed class CaptureSession(string token, long ownerId, string ownerName, DateTimeOffset createdAt)
{
    private readonly Lock _gate = new();
    private readonly Dictionary<string, CapturedPhoto> _photos = new(StringComparer.Ordinal);
    private int _sequence;

    public string Token { get; } = token;

    public long OwnerId { get; } = ownerId;

    public string OwnerName { get; } = ownerName;

    public DateTimeOffset CreatedAt { get; } = createdAt;

    public DateTimeOffset LastActivity { get; private set; } = createdAt;

    public DateTimeOffset? PhoneSeenAt { get; private set; }

    public void Touch(DateTimeOffset now)
    {
        lock (_gate)
        {
            LastActivity = now;
        }
    }

    public void PhoneSeen(DateTimeOffset now)
    {
        lock (_gate)
        {
            PhoneSeenAt = now;
            LastActivity = now;
        }
    }

    /// <summary>Keeps only the newest photo of each kind; returns its sequence number.</summary>
    public int Put(string kind, byte[] bytes, string contentType, DateTimeOffset now)
    {
        lock (_gate)
        {
            _sequence++;
            _photos[kind] = new CapturedPhoto(_sequence, bytes, contentType, now);
            PhoneSeenAt = now;
            LastActivity = now;
            return _sequence;
        }
    }

    public CapturedPhoto? Get(string kind)
    {
        lock (_gate)
        {
            return _photos.GetValueOrDefault(kind);
        }
    }

    public IReadOnlyDictionary<string, int> Sequences()
    {
        lock (_gate)
        {
            return _photos.ToDictionary(entry => entry.Key, entry => entry.Value.Sequence, StringComparer.Ordinal);
        }
    }
}

/// <summary>Pairings live in memory only: a restart simply asks for a new QR code.</summary>
public sealed class PhoneCaptureStore(TimeProvider clock)
{
    /// <summary>A pairing nobody used for this long is dropped.</summary>
    public static readonly TimeSpan IdleLimit = TimeSpan.FromMinutes(30);

    /// <summary>However busy, a pairing lasts one working day at most.</summary>
    public static readonly TimeSpan LifeLimit = TimeSpan.FromHours(12);

    public const int MaxSessionsPerUser = 5;

    private readonly ConcurrentDictionary<string, CaptureSession> _sessions = new(StringComparer.Ordinal);

    public CaptureSession Create(long ownerId, string ownerName)
    {
        Sweep();
        var now = clock.GetUtcNow();
        foreach (var old in _sessions.Values.Where(session => session.OwnerId == ownerId).OrderByDescending(session => session.LastActivity).Skip(MaxSessionsPerUser - 1))
        {
            _sessions.TryRemove(old.Token, out _);
        }

        var token = Convert.ToBase64String(RandomNumberGenerator.GetBytes(18)).Replace('+', '-').Replace('/', '_');
        var session = new CaptureSession(token, ownerId, ownerName, now);
        _sessions[token] = session;
        return session;
    }

    public CaptureSession? Find(string token)
    {
        if (!_sessions.TryGetValue(token, out var session))
        {
            return null;
        }

        if (Expired(session, clock.GetUtcNow()))
        {
            _sessions.TryRemove(token, out _);
            return null;
        }

        return session;
    }

    public DateTimeOffset ExpiresAt(CaptureSession session) =>
        new[] { session.LastActivity + IdleLimit, session.CreatedAt + LifeLimit }.Min();

    public void Remove(string token) => _sessions.TryRemove(token, out _);

    private bool Expired(CaptureSession session, DateTimeOffset now) => now >= ExpiresAt(session);

    private void Sweep()
    {
        var now = clock.GetUtcNow();
        foreach (var session in _sessions.Values.Where(session => Expired(session, now)))
        {
            _sessions.TryRemove(session.Token, out _);
        }
    }
}
