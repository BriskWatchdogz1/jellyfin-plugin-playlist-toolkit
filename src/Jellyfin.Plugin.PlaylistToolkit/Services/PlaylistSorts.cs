using System;
using System.Collections.Generic;
using System.Linq;
using Jellyfin.Plugin.PlaylistToolkit.Configuration;

namespace Jellyfin.Plugin.PlaylistToolkit.Services;

/// <summary>
/// The playlists that are kept sorted, one entry each in the plugin configuration.
/// </summary>
public static class PlaylistSorts
{
    /// <summary>
    /// Gets the entry of a playlist.
    /// </summary>
    /// <param name="config">Configuration.</param>
    /// <param name="playlistId">Playlist id.</param>
    /// <returns>The entry, or null when the playlist is not kept sorted.</returns>
    public static PlaylistSortEntry? Get(PluginConfiguration config, Guid playlistId)
    {
        ArgumentNullException.ThrowIfNull(config);
        return config.PlaylistSorts.FirstOrDefault(e => e.PlaylistId.Equals(playlistId));
    }

    /// <summary>
    /// Stores (or replaces) the entry of a playlist.
    /// </summary>
    /// <param name="config">Configuration.</param>
    /// <param name="playlistId">Playlist id.</param>
    /// <param name="column">Column.</param>
    /// <param name="descending">Descending.</param>
    /// <param name="previousOrder">Item ids in the order before, for undo.</param>
    /// <returns>The entry.</returns>
    public static PlaylistSortEntry Set(PluginConfiguration config, Guid playlistId, string column, bool descending, IEnumerable<Guid> previousOrder)
    {
        ArgumentNullException.ThrowIfNull(config);
        ArgumentNullException.ThrowIfNull(previousOrder);
        var entry = Get(config, playlistId);
        if (entry is null)
        {
            entry = new PlaylistSortEntry { PlaylistId = playlistId };
            config.PlaylistSorts.Add(entry);
        }

        entry.Column = column;
        entry.Descending = descending;
        entry.PreviousOrder = previousOrder.ToList();
        return entry;
    }

    /// <summary>
    /// Takes the entry of a playlist out (a deleted playlist, or the sorting was stopped).
    /// </summary>
    /// <param name="config">Configuration.</param>
    /// <param name="playlistId">Playlist id.</param>
    /// <returns>True when there was an entry.</returns>
    public static bool Forget(PluginConfiguration config, Guid playlistId)
    {
        ArgumentNullException.ThrowIfNull(config);
        return config.PlaylistSorts.RemoveAll(e => e.PlaylistId.Equals(playlistId)) > 0;
    }

    /// <summary>
    /// Keeps only entries of playlists that still exist.
    /// </summary>
    /// <param name="config">Configuration.</param>
    /// <param name="existing">Ids of the existing playlists.</param>
    /// <returns>Number of entries removed.</returns>
    public static int Prune(PluginConfiguration config, ISet<Guid> existing)
    {
        ArgumentNullException.ThrowIfNull(config);
        ArgumentNullException.ThrowIfNull(existing);
        return config.PlaylistSorts.RemoveAll(e => !existing.Contains(e.PlaylistId));
    }

    /// <summary>
    /// Gets the waiting time after the last change of a sorted playlist.
    /// </summary>
    /// <param name="config">Configuration.</param>
    /// <returns>0 to 10 seconds.</returns>
    public static TimeSpan Delay(PluginConfiguration config)
    {
        ArgumentNullException.ThrowIfNull(config);
        return TimeSpan.FromMilliseconds(Math.Clamp(config.PlaylistSortDelayMs, 0, 10000));
    }
}
