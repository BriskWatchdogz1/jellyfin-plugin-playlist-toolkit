using System;
using System.Collections.Generic;
using System.Linq;

namespace Jellyfin.Plugin.PlaylistToolkit.Services;

/// <summary>
/// The pure part of putting a playlist in order: which entry goes where.
/// </summary>
public static class PlaylistSortPlan
{
    /// <summary>
    /// Sorts the entries that could be resolved; the others keep their relative order at the end (they are never dropped).
    /// </summary>
    /// <typeparam name="T">Entry type.</typeparam>
    /// <param name="entries">Entries in the current order.</param>
    /// <param name="isResolved">True when the entry has an item to take the sort values from.</param>
    /// <param name="key">Sort values of a resolved entry.</param>
    /// <param name="column">Column.</param>
    /// <param name="descending">Descending.</param>
    /// <returns>Entries in the new order.</returns>
    public static List<T> Sort<T>(IReadOnlyList<T> entries, Func<T, bool> isResolved, Func<T, SortKey> key, string column, bool descending)
    {
        ArgumentNullException.ThrowIfNull(entries);
        ArgumentNullException.ThrowIfNull(isResolved);
        var resolved = entries.Where(isResolved).ToList();
        var rest = entries.Where(e => !isResolved(e));
        return PlaylistSortRule.Order(resolved, key, column, descending).Concat(rest).ToList();
    }

    /// <summary>
    /// Checks whether two lists of item ids are the same sequence.
    /// </summary>
    /// <param name="a">First list.</param>
    /// <param name="b">Second list.</param>
    /// <returns>True when equal in length and at every position.</returns>
    public static bool SameOrder(IReadOnlyList<Guid?> a, IReadOnlyList<Guid?> b)
    {
        ArgumentNullException.ThrowIfNull(a);
        ArgumentNullException.ThrowIfNull(b);
        return a.Count == b.Count && a.Zip(b).All(p => p.First == p.Second);
    }

    /// <summary>
    /// The order for undo: the previous order where its entries are still there (an item twice in the list counts twice), then the
    /// entries that came later in their current order.
    /// </summary>
    /// <param name="previous">Item ids before the sort was switched on.</param>
    /// <param name="current">Item ids now, in the current order.</param>
    /// <returns>Item ids in the restored order.</returns>
    public static List<Guid> Restore(IReadOnlyList<Guid> previous, IReadOnlyList<Guid> current)
    {
        ArgumentNullException.ThrowIfNull(previous);
        ArgumentNullException.ThrowIfNull(current);
        var left = new Dictionary<Guid, int>();
        foreach (var id in current)
        {
            left[id] = left.GetValueOrDefault(id) + 1;
        }

        var result = new List<Guid>(current.Count);
        foreach (var id in previous)
        {
            if (left.TryGetValue(id, out var n) && n > 0)
            {
                left[id] = n - 1;
                result.Add(id);
            }
        }

        foreach (var id in current)
        {
            if (left[id] > 0)
            {
                left[id]--;
                result.Add(id);
            }
        }

        return result;
    }
}
