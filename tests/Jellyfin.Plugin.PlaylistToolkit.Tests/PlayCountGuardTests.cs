using System;
using Jellyfin.Plugin.PlaylistToolkit.AutoPlaylists;
using MediaBrowser.Model.Entities;
using Xunit;

namespace Jellyfin.Plugin.PlaylistToolkit.Tests;

public class PlayCountGuardTests
{
    private static readonly DateTime T0 = new(2026, 1, 1, 0, 0, 0, DateTimeKind.Utc);
    private static readonly Guid User = Guid.NewGuid();
    private static readonly Guid Song = Guid.NewGuid();

    private static PlayCountGuard Started(int count)
    {
        var g = new PlayCountGuard();
        Assert.Null(g.Observe(User, Song, UserDataSaveReason.PlaybackStart, count, T0));
        return g;
    }

    [Theory]
    [InlineData(UserDataSaveReason.PlaybackProgress)]
    [InlineData(UserDataSaveReason.PlaybackFinished)]
    public void LowerCountAfterStartIsRepaired(UserDataSaveReason reason)
    {
        var g = Started(5);
        Assert.Equal(5, g.Observe(User, Song, reason, 4, T0.AddMilliseconds(5)));
        // The next report is wiped again: the memory stays.
        Assert.Equal(5, g.Observe(User, Song, reason, 4, T0.AddSeconds(30)));
    }

    [Theory]
    [InlineData(5)]
    [InlineData(6)]
    public void SameOrHigherCountIsLeftAlone(int saved)
    {
        Assert.Null(Started(5).Observe(User, Song, UserDataSaveReason.PlaybackProgress, saved, T0.AddSeconds(1)));
    }

    [Theory]
    [InlineData(UserDataSaveReason.UpdateUserData)]
    [InlineData(UserDataSaveReason.TogglePlayed)]
    [InlineData(UserDataSaveReason.UpdateUserRating)]
    public void ExplicitChangeIsNeverUndone(UserDataSaveReason reason)
    {
        var g = Started(5);
        Assert.Null(g.Observe(User, Song, reason, 0, T0.AddSeconds(1)));
        // The reset also clears the memory, so a later report is not "repaired" to the old count.
        Assert.Null(g.Observe(User, Song, UserDataSaveReason.PlaybackProgress, 0, T0.AddSeconds(2)));
    }

    [Fact]
    public void ExpiredEntryIsIgnored()
    {
        var g = Started(5);
        Assert.Null(g.Observe(User, Song, UserDataSaveReason.PlaybackProgress, 4, T0 + PlayCountGuard.MaxAge + TimeSpan.FromSeconds(1)));
    }

    [Fact]
    public void ReportWithoutStartAndOtherSongsAreIgnored()
    {
        var g = Started(5);
        Assert.Null(g.Observe(User, Guid.NewGuid(), UserDataSaveReason.PlaybackProgress, 0, T0));
        Assert.Null(g.Observe(Guid.NewGuid(), Song, UserDataSaveReason.PlaybackProgress, 0, T0));
    }

    [Fact]
    public void NewStartReplacesTheRememberedCount()
    {
        var g = Started(5);
        Assert.Null(g.Observe(User, Song, UserDataSaveReason.PlaybackStart, 6, T0.AddMinutes(4)));
        Assert.Equal(6, g.Observe(User, Song, UserDataSaveReason.PlaybackProgress, 5, T0.AddMinutes(4)));
    }
}
