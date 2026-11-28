using System;
using System.Collections.Generic;
using System.Linq;
using Jellyfin.Plugin.PlaylistToolkit.Configuration;
using Jellyfin.Plugin.PlaylistToolkit.Services;
using Xunit;

namespace Jellyfin.Plugin.PlaylistToolkit.Tests;

public class PlaylistOrderTests
{
    private static Guid G(int n) => new(n, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0);

    [Fact]
    public void Normalize_DropsDuplicatesAndEmptyIdsAndKeepsTheOrder()
    {
        var result = PlaylistOrders.Normalize([G(3), G(1), Guid.Empty, G(3), G(2), G(1)]);
        Assert.Equal([G(3), G(1), G(2)], result);
    }

    [Fact]
    public void Normalize_KeepsOnlyVisibleIdsWhenAFilterIsGiven()
    {
        var result = PlaylistOrders.Normalize([G(3), G(1), G(2)], new HashSet<Guid> { G(1), G(3) });
        Assert.Equal([G(3), G(1)], result);
    }

    [Fact]
    public void Normalize_CutsAtTheLimitAndAcceptsNull()
    {
        var many = Enumerable.Range(1, PlaylistOrders.MaxEntries + 50).Select(G).ToList();
        Assert.Equal(PlaylistOrders.MaxEntries, PlaylistOrders.Normalize(many).Count);
        Assert.Empty(PlaylistOrders.Normalize(null));
    }

    [Fact]
    public void Get_IsNullForAUserWithoutAnOrder()
    {
        Assert.Null(PlaylistOrders.Get(new PluginConfiguration(), G(1)));
    }

    [Fact]
    public void Set_StoresTheOrderOfOneUserOnly()
    {
        var config = new PluginConfiguration();
        Assert.True(PlaylistOrders.Set(config, G(100), true, [G(2), G(1)]));
        Assert.True(PlaylistOrders.Set(config, G(200), false, [G(1), G(2), G(3)]));

        var first = PlaylistOrders.Get(config, G(100))!;
        var second = PlaylistOrders.Get(config, G(200))!;
        Assert.True(first.Enabled);
        Assert.Equal([G(2), G(1)], first.Order);
        Assert.False(second.Enabled);
        Assert.Equal([G(1), G(2), G(3)], second.Order);

        // A change for one user leaves the other untouched.
        Assert.True(PlaylistOrders.Set(config, G(100), null, [G(1)]));
        Assert.Equal([G(1), G(2), G(3)], PlaylistOrders.Get(config, G(200))!.Order);
        Assert.False(PlaylistOrders.Get(config, G(200))!.Enabled);
    }

    [Fact]
    public void Set_ReportsNoChangeWhenNothingDiffers()
    {
        var config = new PluginConfiguration();
        PlaylistOrders.Set(config, G(1), true, [G(1), G(2)]);
        Assert.False(PlaylistOrders.Set(config, G(1), true, [G(1), G(2)]));
        Assert.False(PlaylistOrders.Set(config, G(1), null, null));
        Assert.False(PlaylistOrders.Set(config, G(9), null, null));
        Assert.Null(PlaylistOrders.Get(config, G(9)));
    }

    [Fact]
    public void Set_ASwitchAloneKeepsTheOrderAndAnOrderAloneKeepsTheSwitch()
    {
        var config = new PluginConfiguration();
        PlaylistOrders.Set(config, G(1), true, [G(1), G(2)]);
        PlaylistOrders.Set(config, G(1), false, null);
        var entry = PlaylistOrders.Get(config, G(1))!;
        Assert.False(entry.Enabled);
        Assert.Equal([G(1), G(2)], entry.Order);
        PlaylistOrders.Set(config, G(1), null, [G(2)]);
        Assert.False(PlaylistOrders.Get(config, G(1))!.Enabled);
        Assert.Equal([G(2)], PlaylistOrders.Get(config, G(1))!.Order);
    }

    [Fact]
    public void PruneUsers_RemovesOrdersOfUsersThatAreGone()
    {
        var config = new PluginConfiguration();
        PlaylistOrders.Set(config, G(1), true, [G(5)]);
        PlaylistOrders.Set(config, G(2), true, [G(6)]);
        Assert.Equal(1, PlaylistOrders.PruneUsers(config, new HashSet<Guid> { G(2) }));
        Assert.Null(PlaylistOrders.Get(config, G(1)));
        Assert.NotNull(PlaylistOrders.Get(config, G(2)));
    }
}
