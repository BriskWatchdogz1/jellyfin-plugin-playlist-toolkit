using System;
using System.Collections.Concurrent;
using MediaBrowser.Model.Entities;

namespace Jellyfin.Plugin.PlaylistToolkit.AutoPlaylists;

/// <summary>
/// Remembers the play count a playback start saved, per user and song. Jellyfin 12.4 saves a progress or stop report
/// that was handled at the same moment as the start report with the old snapshot of the user data, which wipes the
/// increment of the start. The guard tells the worker which count to write back.
/// </summary>
internal sealed class PlayCountGuard
{
    /// <summary>How long a remembered count counts.</summary>
    public static readonly TimeSpan MaxAge = TimeSpan.FromHours(1);

    /// <summary>Upper bound of remembered entries; the memory is cleared when it is exceeded.</summary>
    public const int MaxEntries = 20000;

    private readonly ConcurrentDictionary<(Guid User, Guid Item), (int Count, DateTime At)> _counts = new();

    /// <summary>
    /// Handles one save of user data.
    /// </summary>
    /// <param name="user">User id.</param>
    /// <param name="item">Song id.</param>
    /// <param name="reason">Why the data was saved.</param>
    /// <param name="savedCount">The play count the save carries.</param>
    /// <param name="now">Current time (UTC).</param>
    /// <returns>The count to write back, or null when nothing is to be repaired.</returns>
    public int? Observe(Guid user, Guid item, UserDataSaveReason reason, int savedCount, DateTime now)
    {
        var key = (user, item);
        switch (reason)
        {
            case UserDataSaveReason.PlaybackStart:
                if (_counts.Count > MaxEntries)
                {
                    _counts.Clear();
                }

                _counts[key] = (savedCount, now);
                return null;
            case UserDataSaveReason.PlaybackProgress or UserDataSaveReason.PlaybackFinished:
                if (!_counts.TryGetValue(key, out var known))
                {
                    return null;
                }

                if (now - known.At > MaxAge)
                {
                    _counts.TryRemove(key, out _);
                    return null;
                }

                return savedCount < known.Count ? known.Count : null;
            default:
                // An explicit change (reset by a user or an admin, played toggle, rating) is never undone.
                _counts.TryRemove(key, out _);
                return null;
        }
    }
}
