using System;
using System.Collections.Generic;
using System.Linq;
using Jellyfin.Plugin.PlaylistToolkit.Configuration;

namespace Jellyfin.Plugin.PlaylistToolkit.Services;

/// <summary>
/// The custom order of the playlist cards, kept per user in the plugin configuration. The caller of every method
/// passes the id of the user it acts for; there is no way to name another user, so a user only ever reads and
/// writes his own order.
/// </summary>
public static class PlaylistOrders
{
    /// <summary>
    /// The most playlist ids one order holds; the rest of a longer list is dropped.
    /// </summary>
    public const int MaxEntries = 10000;

    /// <summary>
    /// Gets the order of a user.
    /// </summary>
    /// <param name="config">Configuration.</param>
    /// <param name="userId">User id.</param>
    /// <returns>The entry, or null when the user never set one.</returns>
    public static PlaylistOrderEntry? Get(PluginConfiguration config, Guid userId)
    {
        ArgumentNullException.ThrowIfNull(config);
        return config.PlaylistOrders.FirstOrDefault(e => e.UserId.Equals(userId));
    }

    /// <summary>
    /// Brings a list of ids from a request into the stored form: no duplicates (the first one counts), no empty ids,
    /// at most <see cref="MaxEntries"/>, and only ids the user may see when a filter is given.
    /// </summary>
    /// <param name="order">Ids from the request.</param>
    /// <param name="visible">Ids of the playlists the user can see; null keeps every id.</param>
    /// <returns>The cleaned list in the order it came.</returns>
    public static List<Guid> Normalize(IEnumerable<Guid>? order, ISet<Guid>? visible = null)
    {
        var seen = new HashSet<Guid>();
        var result = new List<Guid>();
        foreach (var id in order ?? [])
        {
            if (id == Guid.Empty || (visible is not null && !visible.Contains(id)) || !seen.Add(id))
            {
                continue;
            }

            result.Add(id);
            if (result.Count >= MaxEntries)
            {
                break;
            }
        }

        return result;
    }

    /// <summary>
    /// Stores the switch and/or the order of a user. A null argument leaves that part as it is.
    /// </summary>
    /// <param name="config">Configuration.</param>
    /// <param name="userId">User id.</param>
    /// <param name="enabled">The new switch, or null.</param>
    /// <param name="order">The new order (already normalized), or null.</param>
    /// <returns>True when the configuration changed.</returns>
    public static bool Set(PluginConfiguration config, Guid userId, bool? enabled, IReadOnlyList<Guid>? order)
    {
        ArgumentNullException.ThrowIfNull(config);
        var entry = Get(config, userId);
        if (entry is null)
        {
            if (enabled is null && order is null)
            {
                return false;
            }

            config.PlaylistOrders.Add(new PlaylistOrderEntry { UserId = userId, Enabled = enabled ?? false, Order = order is null ? [] : [.. order] });
            return true;
        }

        var changed = false;
        if (enabled is not null && entry.Enabled != enabled.Value)
        {
            entry.Enabled = enabled.Value;
            changed = true;
        }

        if (order is not null && !entry.Order.SequenceEqual(order))
        {
            entry.Order = [.. order];
            changed = true;
        }

        return changed;
    }

    /// <summary>
    /// Takes the orders of users that no longer exist out of the configuration.
    /// </summary>
    /// <param name="config">Configuration.</param>
    /// <param name="existingUsers">Ids of the existing users.</param>
    /// <returns>Number of entries removed.</returns>
    public static int PruneUsers(PluginConfiguration config, ISet<Guid> existingUsers)
    {
        ArgumentNullException.ThrowIfNull(config);
        ArgumentNullException.ThrowIfNull(existingUsers);
        return config.PlaylistOrders.RemoveAll(e => !existingUsers.Contains(e.UserId));
    }
}
