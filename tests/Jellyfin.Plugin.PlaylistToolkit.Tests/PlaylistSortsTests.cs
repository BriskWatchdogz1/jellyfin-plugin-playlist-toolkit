using System;
using System.Collections.Generic;
using Jellyfin.Plugin.PlaylistToolkit.Configuration;
using Jellyfin.Plugin.PlaylistToolkit.Services;
using Xunit;

namespace Jellyfin.Plugin.PlaylistToolkit.Tests;

public class PlaylistSortsTests
{
    private static Guid G(int n) => new(n, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0);

    [Fact]
    public void Set_StoresOneEntryPerPlaylistAndReplacesIt()
    {
        var config = new PluginConfiguration();
        PlaylistSorts.Set(config, G(1), "title", false, [G(5), G(6)]);
        PlaylistSorts.Set(config, G(2), "album", true, []);
        PlaylistSorts.Set(config, G(1), "artist", true, [G(7)]);
        Assert.Equal(2, config.PlaylistSorts.Count);
        var entry = PlaylistSorts.Get(config, G(1))!;
        Assert.Equal("artist", entry.Column);
        Assert.True(entry.Descending);
        Assert.Equal([G(7)], entry.PreviousOrder);
    }

    [Fact]
    public void Forget_RemovesTheEntryAndReportsIt()
    {
        var config = new PluginConfiguration();
        PlaylistSorts.Set(config, G(1), "title", false, []);
        Assert.True(PlaylistSorts.Forget(config, G(1)));
        Assert.False(PlaylistSorts.Forget(config, G(1)));
        Assert.Null(PlaylistSorts.Get(config, G(1)));
    }

    [Fact]
    public void Prune_KeepsOnlyExistingPlaylists()
    {
        var config = new PluginConfiguration();
        PlaylistSorts.Set(config, G(1), "title", false, []);
        PlaylistSorts.Set(config, G(2), "title", false, []);
        Assert.Equal(1, PlaylistSorts.Prune(config, new HashSet<Guid> { G(2) }));
        Assert.Null(PlaylistSorts.Get(config, G(1)));
    }

    [Fact]
    public void Delay_IsClamped()
    {
        Assert.Equal(0, PlaylistSorts.Delay(new PluginConfiguration { PlaylistSortDelayMs = -5 }).TotalMilliseconds);
        Assert.Equal(10000, PlaylistSorts.Delay(new PluginConfiguration { PlaylistSortDelayMs = 99999 }).TotalMilliseconds);
        Assert.Equal(1500, PlaylistSorts.Delay(new PluginConfiguration()).TotalMilliseconds);
    }
}
