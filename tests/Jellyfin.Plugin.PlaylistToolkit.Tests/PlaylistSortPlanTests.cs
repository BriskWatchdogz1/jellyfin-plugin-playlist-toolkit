using System;
using System.Linq;
using Jellyfin.Plugin.PlaylistToolkit.Services;
using Xunit;

namespace Jellyfin.Plugin.PlaylistToolkit.Tests;

public class PlaylistSortPlanTests
{
    private static Guid G(int n) => new(n, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0);

    // Entries are (item id or null for an unresolved one, title).
    private static SortKey Key((Guid? Id, string Title) e) => new(e.Title, string.Empty, string.Empty, 0);

    [Fact]
    public void Plan_SortsResolvedEntriesAndKeepsUnresolvedOnesAtTheEnd()
    {
        (Guid? Id, string Title)[] entries = [(G(1), "b"), (null, "?"), (G(2), "a"), (G(3), "c")];
        var result = PlaylistSortPlan.Sort(entries, e => e.Id.HasValue, Key, "title", false);
        Assert.Equal([G(2), G(1), G(3), (Guid)Guid.Empty], result.Select(e => e.Id ?? Guid.Empty));
    }

    [Fact]
    public void Plan_IsIdempotent()
    {
        (Guid? Id, string Title)[] entries = [(G(1), "b"), (G(2), "a"), (G(3), "B"), (G(4), "10"), (G(5), "9")];
        var once = PlaylistSortPlan.Sort(entries, e => true, Key, "title", false);
        var twice = PlaylistSortPlan.Sort(once, e => true, Key, "title", false);
        Assert.Equal(once, twice);
    }

    [Fact]
    public void Plan_KeepsDuplicateEntries()
    {
        (Guid? Id, string Title)[] entries = [(G(1), "b"), (G(2), "a"), (G(1), "b")];
        var result = PlaylistSortPlan.Sort(entries, e => true, Key, "title", false);
        Assert.Equal([G(2), G(1), G(1)], result.Select(e => e.Id!.Value));
    }

    [Fact]
    public void Restore_UsesThePreviousOrderThenAppendsNewEntriesAndDropsGoneOnes()
    {
        // before: 3 1 2 (with 9 gone now); now 1 2 4 5 (4 and 5 are new)
        Guid[] previous = [G(3), G(1), G(9), G(2)];
        Guid[] current = [G(1), G(2), G(4), G(5)];
        Assert.Equal([G(1), G(2), G(4), G(5)], PlaylistSortPlan.Restore([G(1), G(2)], current));
        Assert.Equal([G(2), G(1), G(4), G(5)], PlaylistSortPlan.Restore([G(2), G(1)], current));
        Assert.Equal([G(1), G(2), G(4), G(5)], PlaylistSortPlan.Restore(previous, current));
    }

    [Fact]
    public void Restore_HandlesAnItemThatIsInTheListTwice()
    {
        Guid[] previous = [G(1), G(2), G(1)];
        Guid[] current = [G(1), G(1), G(2), G(1)];
        Assert.Equal([G(1), G(2), G(1), G(1)], PlaylistSortPlan.Restore(previous, current));
    }

    [Fact]
    public void SameOrder_ComparesIdsNotObjects()
    {
        Assert.True(PlaylistSortPlan.SameOrder([G(1), null, G(2)], [G(1), null, G(2)]));
        Assert.False(PlaylistSortPlan.SameOrder([G(1), G(2)], [G(2), G(1)]));
        Assert.False(PlaylistSortPlan.SameOrder([G(1)], [G(1), G(2)]));
    }
}
