using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using Jellyfin.Plugin.PlaylistToolkit.Configuration;

namespace Jellyfin.Plugin.PlaylistToolkit.Services;

/// <summary>
/// The colour of the count badge on a playlist's card, kept per playlist in the plugin configuration.
/// Only the form <c>#RRGGBB</c> is accepted, so a stored value can be put into a style attribute safely.
/// </summary>
public static class BadgeColors
{
    /// <summary>
    /// Checks a colour from a request and brings it into the stored form.
    /// </summary>
    /// <param name="value">The value from the request.</param>
    /// <param name="normalized">The colour as <c>#RRGGBB</c> in upper case when valid.</param>
    /// <returns>True when the value is exactly <c>#</c> followed by 6 hexadecimal digits.</returns>
    public static bool TryNormalize(string? value, out string normalized)
    {
        normalized = string.Empty;
        if (value is null || value.Length != 7 || value[0] != '#')
        {
            return false;
        }

        for (var i = 1; i < value.Length; i++)
        {
            var c = value[i];
            if (!((c >= '0' && c <= '9') || (c >= 'a' && c <= 'f') || (c >= 'A' && c <= 'F')))
            {
                return false;
            }
        }

        normalized = value.ToUpper(CultureInfo.InvariantCulture);
        return true;
    }

    /// <summary>
    /// Checks a text colour from a request: <c>#RRGGBB</c>, or "auto" / empty for the automatic choice (black or white).
    /// </summary>
    /// <param name="value">The value from the request.</param>
    /// <param name="normalized">The colour as <c>#RRGGBB</c> in upper case, or null for automatic.</param>
    /// <returns>True when the value is valid.</returns>
    public static bool TryNormalizeText(string? value, out string? normalized)
    {
        normalized = null;
        if (string.IsNullOrEmpty(value) || string.Equals(value, "auto", StringComparison.OrdinalIgnoreCase))
        {
            return true;
        }

        if (TryNormalize(value, out var color))
        {
            normalized = color;
            return true;
        }

        return false;
    }

    /// <summary>
    /// Gets the stored colours of a playlist.
    /// </summary>
    /// <param name="config">Configuration.</param>
    /// <param name="playlistId">Playlist id.</param>
    /// <returns>The entry, or null when the playlist has the default colours.</returns>
    public static BadgeColorEntry? Get(PluginConfiguration config, Guid playlistId)
    {
        ArgumentNullException.ThrowIfNull(config);
        return config.BadgeColors.FirstOrDefault(e => e.PlaylistId.Equals(playlistId));
    }

    /// <summary>
    /// Stores the colours of a playlist, or removes them when both are the default.
    /// </summary>
    /// <param name="config">Configuration.</param>
    /// <param name="playlistId">Playlist id.</param>
    /// <param name="color">A normalized badge colour, or null for the default (blue).</param>
    /// <param name="textColor">A normalized text colour, or null for automatic.</param>
    /// <returns>True when the configuration changed.</returns>
    public static bool Set(PluginConfiguration config, Guid playlistId, string? color, string? textColor = null)
    {
        ArgumentNullException.ThrowIfNull(config);
        var entry = Get(config, playlistId);
        if (color is null && textColor is null)
        {
            return entry is not null && config.BadgeColors.Remove(entry);
        }

        if (entry is null)
        {
            config.BadgeColors.Add(new BadgeColorEntry { PlaylistId = playlistId, Color = color, TextColor = textColor });
            return true;
        }

        if (entry.Color == color && entry.TextColor == textColor)
        {
            return false;
        }

        entry.Color = color;
        entry.TextColor = textColor;
        return true;
    }

    /// <summary>
    /// Takes the colour of a playlist that no longer exists out of the configuration.
    /// </summary>
    /// <param name="config">Configuration.</param>
    /// <param name="playlistId">Playlist id.</param>
    /// <returns>True when an entry was removed.</returns>
    public static bool Forget(PluginConfiguration config, Guid playlistId)
    {
        return Set(config, playlistId, null);
    }

    /// <summary>
    /// Keeps only the colours of playlists that still exist.
    /// </summary>
    /// <param name="config">Configuration.</param>
    /// <param name="existing">Ids of the existing playlists.</param>
    /// <returns>Number of entries removed.</returns>
    public static int Prune(PluginConfiguration config, ISet<Guid> existing)
    {
        ArgumentNullException.ThrowIfNull(config);
        ArgumentNullException.ThrowIfNull(existing);
        return config.BadgeColors.RemoveAll(e => !existing.Contains(e.PlaylistId));
    }
}
