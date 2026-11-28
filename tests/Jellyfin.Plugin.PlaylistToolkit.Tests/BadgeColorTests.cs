using System;
using System.Collections.Generic;
using Jellyfin.Plugin.PlaylistToolkit.Configuration;
using Jellyfin.Plugin.PlaylistToolkit.Services;
using Xunit;

namespace Jellyfin.Plugin.PlaylistToolkit.Tests;

public class BadgeColorTests
{
    [Theory]
    [InlineData("#00A4DC", "#00A4DC")]
    [InlineData("#abcdef", "#ABCDEF")]
    [InlineData("#000000", "#000000")]
    public void TryNormalize_AcceptsHexColours(string input, string expected)
    {
        Assert.True(BadgeColors.TryNormalize(input, out var result));
        Assert.Equal(expected, result);
    }

    [Theory]
    [InlineData(null)]
    [InlineData("")]
    [InlineData("00A4DC")]
    [InlineData("#00A4D")]
    [InlineData("#00A4DCC")]
    [InlineData("#GGGGGG")]
    [InlineData("#00A4DC\n")]
    [InlineData(" #00A4DC")]
    [InlineData("red")]
    [InlineData("#00A4DC;background:url(x)")]
    [InlineData("#０１２３４５")]
    public void TryNormalize_RefusesEverythingElse(string? input)
    {
        Assert.False(BadgeColors.TryNormalize(input, out var result));
        Assert.Equal(string.Empty, result);
    }

    [Theory]
    [InlineData(null)]
    [InlineData("")]
    [InlineData("auto")]
    [InlineData("AUTO")]
    public void TryNormalizeText_AutoMeansNull(string? input)
    {
        Assert.True(BadgeColors.TryNormalizeText(input, out var result));
        Assert.Null(result);
    }

    [Fact]
    public void TryNormalizeText_TakesAHexColourAndRefusesOthers()
    {
        Assert.True(BadgeColors.TryNormalizeText("#ffffff", out var result));
        Assert.Equal("#FFFFFF", result);
        Assert.False(BadgeColors.TryNormalizeText("white", out _));
        Assert.False(BadgeColors.TryNormalizeText("#FFF", out _));
        Assert.False(BadgeColors.TryNormalizeText("auto;", out _));
    }

    [Fact]
    public void Set_StoresChangesAndResets()
    {
        var config = new PluginConfiguration();
        var id = Guid.NewGuid();
        Assert.Null(BadgeColors.Get(config, id));

        Assert.True(BadgeColors.Set(config, id, "#112233"));
        Assert.Equal("#112233", BadgeColors.Get(config, id)!.Color);
        Assert.Null(BadgeColors.Get(config, id)!.TextColor);

        Assert.False(BadgeColors.Set(config, id, "#112233"));
        Assert.True(BadgeColors.Set(config, id, "#112233", "#FFFFFF"));
        Assert.Equal("#FFFFFF", BadgeColors.Get(config, id)!.TextColor);

        // only a text colour is a valid state too (default badge, own text)
        Assert.True(BadgeColors.Set(config, id, null, "#000000"));
        Assert.Null(BadgeColors.Get(config, id)!.Color);
        Assert.Single(config.BadgeColors);

        Assert.True(BadgeColors.Set(config, id, null, null));
        Assert.Null(BadgeColors.Get(config, id));
        Assert.False(BadgeColors.Set(config, id, null, null));
    }

    [Fact]
    public void Forget_AndPrune_LeaveOtherPlaylistsAlone()
    {
        var config = new PluginConfiguration();
        var a = Guid.NewGuid();
        var b = Guid.NewGuid();
        var c = Guid.NewGuid();
        BadgeColors.Set(config, a, "#111111");
        BadgeColors.Set(config, b, "#222222");
        BadgeColors.Set(config, c, "#333333", "#FFFFFF");

        Assert.True(BadgeColors.Forget(config, a));
        Assert.False(BadgeColors.Forget(config, a));
        Assert.Equal(2, config.BadgeColors.Count);

        Assert.Equal(1, BadgeColors.Prune(config, new HashSet<Guid> { c }));
        Assert.Equal("#333333", BadgeColors.Get(config, c)!.Color);
        Assert.Null(BadgeColors.Get(config, b));
    }
}
