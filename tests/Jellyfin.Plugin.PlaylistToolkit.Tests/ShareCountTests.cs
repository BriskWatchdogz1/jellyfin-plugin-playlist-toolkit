using System;
using Jellyfin.Plugin.PlaylistToolkit.Services;
using Xunit;

namespace Jellyfin.Plugin.PlaylistToolkit.Tests;

public class ShareCountTests
{
    private static readonly Guid Owner = Guid.NewGuid();
    private static readonly Guid Bob = Guid.NewGuid();
    private static readonly Guid Carol = Guid.NewGuid();

    [Fact]
    public void OwnerAloneIsNotShared()
    {
        Assert.Equal(0, PlaylistAccessService.CountSharedWith([Owner], Owner, null));
    }

    [Fact]
    public void OtherUsersAreCountedOnceEach()
    {
        Assert.Equal(2, PlaylistAccessService.CountSharedWith([Owner, Bob, Carol, Bob], Owner, null));
    }

    [Fact]
    public void AutomaticPlaylistOfAUserIsNotSharedWithThatUser()
    {
        // an automatic playlist has no owner; the user it belongs to is its only share entry
        Assert.Equal(0, PlaylistAccessService.CountSharedWith([Bob], Guid.Empty, Bob));
        Assert.Equal(1, PlaylistAccessService.CountSharedWith([Bob, Carol], Guid.Empty, Bob));
    }

    [Fact]
    public void NoSharesAtAll()
    {
        Assert.Equal(0, PlaylistAccessService.CountSharedWith([], Owner, null));
    }
}
