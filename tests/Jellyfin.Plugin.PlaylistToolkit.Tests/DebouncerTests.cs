using System;
using Jellyfin.Plugin.PlaylistToolkit.Services;
using Xunit;

namespace Jellyfin.Plugin.PlaylistToolkit.Tests;

public class DebouncerTests
{
    private static readonly DateTime T0 = new(2026, 1, 1, 0, 0, 0, DateTimeKind.Utc);
    private static readonly TimeSpan Wait = TimeSpan.FromSeconds(2);

    [Fact]
    public void SeveralTouchesInTheWindowGiveOneHit()
    {
        var d = new Debouncer<int>(Wait);
        d.Touch(1, T0);
        d.Touch(1, T0.AddSeconds(1));
        d.Touch(1, T0.AddSeconds(2));
        Assert.Empty(d.TakeDue(T0.AddSeconds(3)));
        Assert.Equal([1], d.TakeDue(T0.AddSeconds(4.1)));
        Assert.Empty(d.TakeDue(T0.AddSeconds(10)));
        Assert.Null(d.NextDue);
    }

    [Fact]
    public void KeysAreIndependentAndNextDueIsTheEarliest()
    {
        var d = new Debouncer<int>(Wait);
        d.Touch(1, T0);
        d.Touch(2, T0.AddSeconds(1));
        Assert.Equal(T0.AddSeconds(2), d.NextDue);
        Assert.Equal([1], d.TakeDue(T0.AddSeconds(2)));
        Assert.Equal(T0.AddSeconds(3), d.NextDue);
    }

    [Fact]
    public void ZeroWaitIsDueAtOnce()
    {
        var d = new Debouncer<int>(TimeSpan.Zero);
        d.Touch(7, T0);
        Assert.Equal([7], d.TakeDue(T0));
    }
}
