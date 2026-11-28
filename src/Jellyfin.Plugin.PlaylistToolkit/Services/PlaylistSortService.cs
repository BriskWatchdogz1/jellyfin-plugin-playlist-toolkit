using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using Jellyfin.Plugin.PlaylistToolkit.ArtistNames;
using Jellyfin.Plugin.PlaylistToolkit.Configuration;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Library;
using MediaBrowser.Controller.Playlists;
using MediaBrowser.Model.Entities;
using Microsoft.Extensions.Logging;

namespace Jellyfin.Plugin.PlaylistToolkit.Services;

/// <summary>
/// Puts a playlist in order in 1 step (the whole order is set and saved once, not entry by entry) and keeps the settings of the playlists
/// that are kept sorted.
/// </summary>
public sealed class PlaylistSortService
{
    private readonly ILibraryManager _libraryManager;
    private readonly ILogger<PlaylistSortService> _logger;
    private readonly ConcurrentDictionary<Guid, SemaphoreSlim> _locks = new();
    private readonly ConcurrentDictionary<Guid, byte> _saving = new();

    /// <summary>
    /// Initializes a new instance of the <see cref="PlaylistSortService"/> class.
    /// </summary>
    /// <param name="libraryManager">Library manager.</param>
    /// <param name="logger">Logger.</param>
    public PlaylistSortService(ILibraryManager libraryManager, ILogger<PlaylistSortService> logger)
    {
        _libraryManager = libraryManager;
        _logger = logger;
    }

    /// <summary>
    /// Gets a value indicating whether this service is saving the playlist right now (its own save must not cause another pass).
    /// </summary>
    /// <param name="playlistId">Playlist id.</param>
    /// <returns>True while saving.</returns>
    public bool IsSaving(Guid playlistId) => _saving.ContainsKey(playlistId);

    /// <summary>
    /// Switches the sorting on (or changes its column) and puts the playlist in order now. The order before is kept for undo.
    /// </summary>
    /// <param name="playlist">Playlist.</param>
    /// <param name="column">Column (valid, see <see cref="PlaylistSortRule.TryParseColumn"/>).</param>
    /// <param name="descending">Descending.</param>
    /// <returns>Number of entries.</returns>
    public async Task<int> SetAsync(Playlist playlist, string column, bool descending)
    {
        ArgumentNullException.ThrowIfNull(playlist);
        var config = Plugin.Instance?.Configuration ?? throw new InvalidOperationException("The plugin is not loaded");
        var gate = _locks.GetOrAdd(playlist.Id, _ => new SemaphoreSlim(1, 1));
        await gate.WaitAsync().ConfigureAwait(false);
        try
        {
            // The order from before the very first sort stays the undo target, also when the column is changed later.
            var existing = PlaylistSorts.Get(config, playlist.Id);
            var previous = existing is { PreviousOrder.Count: > 0 }
                ? existing.PreviousOrder
                : playlist.LinkedChildren.Where(c => c.ItemId.HasValue).Select(c => c.ItemId!.Value).ToList();
            var entry = PlaylistSorts.Set(config, playlist.Id, column, descending, previous);
            await SaveOrderAsync(playlist, entry).ConfigureAwait(false);
            Plugin.Instance.SaveConfiguration();
            return playlist.LinkedChildren.Length;
        }
        finally
        {
            gate.Release();
        }
    }

    /// <summary>
    /// Stops the sorting. The order stays as it is.
    /// </summary>
    /// <param name="playlistId">Playlist id.</param>
    /// <returns>True when the playlist was kept sorted.</returns>
    public async Task<bool> DisableAsync(Guid playlistId)
    {
        var config = Plugin.Instance?.Configuration ?? throw new InvalidOperationException("The plugin is not loaded");
        var gate = _locks.GetOrAdd(playlistId, _ => new SemaphoreSlim(1, 1));
        await gate.WaitAsync().ConfigureAwait(false);
        try
        {
            var removed = PlaylistSorts.Forget(config, playlistId);
            if (removed)
            {
                Plugin.Instance.SaveConfiguration();
            }

            return removed;
        }
        finally
        {
            gate.Release();
        }
    }

    /// <summary>
    /// Restores the order from before the sorting was switched on and stops the sorting.
    /// </summary>
    /// <param name="playlist">Playlist.</param>
    /// <returns>True when there was something to undo.</returns>
    public async Task<bool> UndoAsync(Playlist playlist)
    {
        ArgumentNullException.ThrowIfNull(playlist);
        var config = Plugin.Instance?.Configuration ?? throw new InvalidOperationException("The plugin is not loaded");
        var gate = _locks.GetOrAdd(playlist.Id, _ => new SemaphoreSlim(1, 1));
        await gate.WaitAsync().ConfigureAwait(false);
        try
        {
            var entry = PlaylistSorts.Get(config, playlist.Id);
            if (entry is null || entry.PreviousOrder.Count == 0)
            {
                return false;
            }

            var current = playlist.LinkedChildren.ToList();
            var currentIds = current.Select(c => c.ItemId ?? Guid.Empty).ToList();
            var restored = PlaylistSortPlan.Restore(entry.PreviousOrder, currentIds);

            // Entries are taken from the current list by item id (an item that is in twice is handed out twice).
            var pool = current.GroupBy(c => c.ItemId ?? Guid.Empty).ToDictionary(g => g.Key, g => new Queue<LinkedChild>(g));
            PlaylistSorts.Forget(config, playlist.Id);
            await SaveChildrenAsync(playlist, restored.Select(id => pool[id].Dequeue()).ToArray()).ConfigureAwait(false);
            Plugin.Instance.SaveConfiguration();
            return true;
        }
        finally
        {
            gate.Release();
        }
    }

    /// <summary>
    /// Puts a playlist that is kept sorted in order again (after a change from any app). Does nothing when it is in order already.
    /// </summary>
    /// <param name="playlistId">Playlist id.</param>
    /// <returns>True when the order was changed.</returns>
    public async Task<bool> ReapplyAsync(Guid playlistId)
    {
        var config = Plugin.Instance?.Configuration;
        if (config is null || _libraryManager.GetItemById(playlistId) is not Playlist playlist)
        {
            return false;
        }

        var gate = _locks.GetOrAdd(playlistId, _ => new SemaphoreSlim(1, 1));
        await gate.WaitAsync().ConfigureAwait(false);
        try
        {
            var entry = PlaylistSorts.Get(config, playlistId);
            return entry is not null && await SaveOrderAsync(playlist, entry).ConfigureAwait(false);
        }
        finally
        {
            gate.Release();
        }
    }

    /// <summary>
    /// Computes the sorted order of a playlist's entries.
    /// </summary>
    /// <param name="playlist">Playlist.</param>
    /// <param name="column">Column.</param>
    /// <param name="descending">Descending.</param>
    /// <returns>The entries in the new order (all of them, also those a user cannot see).</returns>
    internal List<LinkedChild> SortedChildren(Playlist playlist, string column, bool descending)
    {
        var config = Plugin.Instance?.Configuration ?? new PluginConfiguration();
        IReadOnlyCollection<string> articles = config.EnableArtistSortFix ? ArticleRule.ParseArticles(config.SortArticles) : [];
        var entries = playlist.LinkedChildren
            .Select(c => (Child: c, Item: c.ItemId.HasValue ? _libraryManager.GetItemById(c.ItemId.Value) : null))
            .ToList();
        var sorted = PlaylistSortPlan.Sort(
            entries,
            e => e.Item is not null,
            e => new SortKey(
                e.Item!.Name ?? string.Empty,
                PlaylistSortRule.ArtistKey(TextKeys.GetArtists(e.Item), articles),
                e.Item.Album ?? string.Empty,
                e.Item.RunTimeTicks ?? 0),
            column,
            descending);
        return sorted.Select(e => e.Child).ToList();
    }

    private async Task<bool> SaveOrderAsync(Playlist playlist, PlaylistSortEntry entry)
    {
        var watch = System.Diagnostics.Stopwatch.StartNew();
        var sorted = SortedChildren(playlist, entry.Column, entry.Descending);
        // Compared by item id: after a save the server may hand out new LinkedChild objects for the same entries.
        var same = PlaylistSortPlan.SameOrder(sorted.Select(c => c.ItemId).ToList(), playlist.LinkedChildren.Select(c => c.ItemId).ToList());
        if (same)
        {
            return false;
        }

        await SaveChildrenAsync(playlist, sorted.ToArray()).ConfigureAwait(false);
        _logger.LogInformation("Playlist '{Playlist}' put in order by {Column} ({Direction}): {Count} entries, {Ms} ms", playlist.Name, entry.Column, entry.Descending ? "descending" : "ascending", sorted.Count, watch.ElapsedMilliseconds);
        return true;
    }

    private async Task SaveChildrenAsync(Playlist playlist, LinkedChild[] children)
    {
        _saving[playlist.Id] = 0;
        try
        {
            playlist.LinkedChildren = children;
            await playlist.UpdateToRepositoryAsync(ItemUpdateType.MetadataEdit, CancellationToken.None).ConfigureAwait(false);
        }
        finally
        {
            _saving.TryRemove(playlist.Id, out _);
        }
    }
}
