using System;
using System.Collections.Generic;
using System.Linq;
using Jellyfin.Plugin.PlaylistToolkit.Services;
using Xunit;

namespace Jellyfin.Plugin.PlaylistToolkit.Tests;

public class PlaylistSortRuleTests
{
    // Input and expected order computed with Intl.Collator(undefined, { numeric: true, sensitivity: 'base' }) in Node (the table's rule);
    // equal values keep their input order.
    private static readonly string[] Input =
    [
        "Zebra", "apple", "Éclair", "eclair2", "Track 10", "Track 2", "track 1", "_x", "-x", "(Hello)", "!bang", "1 Thing", "10 Things",
        "2 Things", "\u00DCber", "ubi", "a b", "a-b", "ab", string.Empty, "\u00DCnder", "Ze", "zebra 3", "Zebra 03", "$cash", "@home", "#1", "Hey.",
        "Hey", "Hey!", "Hey?", "~tilde", "+plus", "Ça va", "ca", "cb", "\u00D6lig", "Ole", "Æon", "\u00DF"
    ];

    private static readonly string[] Expected =
    [
        string.Empty, "_x", "-x", "!bang", "(Hello)", "@home", "#1", "+plus", "~tilde", "$cash", "1 Thing", "2 Things", "10 Things", "a b", "a-b",
        "ab", "Æon", "apple", "ca", "Ça va", "cb", "Éclair", "eclair2", "Hey", "Hey!", "Hey?", "Hey.", "Ole", "\u00D6lig", "\u00DF", "track 1", "Track 2",
        "Track 10", "\u00DCber", "ubi", "\u00DCnder", "Ze", "Zebra", "zebra 3", "Zebra 03"
    ];

    private static SortKey Title(string s) => new(s, string.Empty, string.Empty, 0);

    [Fact]
    public void Title_OrderEqualsTheBrowserCollator()
    {
        var result = PlaylistSortRule.Order(Input, Title, "title", false);
        Assert.Equal(Expected, result);
    }

    // Typographic apostrophes, the ellipsis, kana (hiragana = katakana, small = big, half-width) and full-width letters: order from Intl.Collator.
    private static readonly string[] Input2 = ["Don't Stop", "Don\u2019t Believe", "Don\u00b4t You", "Don`t Go", "Dont", "Still Smokin.III.", "Still Smokin\u2026", "Still Smokin.III", "\u3072\u3089\u304c\u306a", "\u30d2\u30e9\u30ac\u30ca", "\uff76\uff80\uff76\uff85", "\u304b\u305f\u304b\u306a", "\u304c\u3063\u3053\u3046", "\u30ac\u30c3\u30b3\u30a6", "\u304b\u3063\u3053\u3046", "\u30ab\u30c3\u30b3\u30a6", "\u3041\u3042", "\u3042\u3042", "\u30fc", "\u3042\u30fc", "\u3042\u3044\u3046", "\u30a2\u30a4\u30a6", "\uff21\uff42\uff43", "abc", "ABD", "x\u2013y", "x-y", "x\u2014y", "\u00a1Hola!", "\u00bfQu\u00e9?", "Zo\u00eb", "zoe", "10 Minutes", "9 Lives", "\uff08\u62ec\u5f27\uff09", "(paren)"];

    private static readonly string[] Expected2 = ["\u00a1Hola!", "\u00bfQu\u00e9?", "(paren)", "\uff08\u62ec\u5f27\uff09", "\u30fc", "9 Lives", "10 Minutes", "\uff21\uff42\uff43", "abc", "ABD", "Don\u2019t Believe", "Don't Stop", "Don`t Go", "Don\u00b4t You", "Dont", "Still Smokin\u2026", "Still Smokin.III", "Still Smokin.III.", "x-y", "x\u2013y", "x\u2014y", "Zo\u00eb", "zoe", "\u3042\u30fc", "\u3041\u3042", "\u3042\u3042", "\u3042\u3044\u3046", "\u30a2\u30a4\u30a6", "\uff76\uff80\uff76\uff85", "\u304b\u305f\u304b\u306a", "\u304c\u3063\u3053\u3046", "\u30ac\u30c3\u30b3\u30a6", "\u304b\u3063\u3053\u3046", "\u30ab\u30c3\u30b3\u30a6", "\u3072\u3089\u304c\u306a", "\u30d2\u30e9\u30ac\u30ca"];

    [Fact]
    public void Title_PunctuationKanaAndWidthEqualTheBrowserCollator()
    {
        Assert.Equal(Expected2, PlaylistSortRule.Order(Input2, Title, "title", false));
    }

    [Fact]
    public void Compare_DoesNotThrowOnEmojiOrBrokenSurrogates()
    {
        Assert.True(PlaylistSortRule.Compare("a \U0001F3B5", "a \U0001F3B6") < 0);
        Assert.Equal(0, PlaylistSortRule.Compare("x\ud83d", "x\ud83d"));
        Assert.True(PlaylistSortRule.Compare("x\ud83d", "y") < 0);
    }

    [Fact]
    public void Title_DescendingReversesButTiesKeepTheirOrder()
    {
        var result = PlaylistSortRule.Order(new[] { "b", "A", "a", "c" }, Title, "title", true);
        Assert.Equal(["c", "b", "A", "a"], result);
    }

    [Fact]
    public void Duration_SortsByTicksAndKeepsTies()
    {
        var items = new[] { (1, 30L), (2, 10L), (3, 30L), (4, 20L) };
        SortKey Key((int Id, long Ticks) x) => new(string.Empty, string.Empty, string.Empty, x.Ticks);
        Assert.Equal([2, 4, 1, 3], PlaylistSortRule.Order(items, Key, "duration", false).Select(x => x.Item1));
        Assert.Equal([1, 3, 4, 2], PlaylistSortRule.Order(items, Key, "duration", true).Select(x => x.Item1));
    }

    [Fact]
    public void ArtistKey_DropsTheLeadingArticleAndJoinsWithComma()
    {
        var articles = new[] { "The", "Die" };
        Assert.Equal("Pretty Reckless, Diesel", PlaylistSortRule.ArtistKey(["The Pretty Reckless", "Diesel"], articles));
        Assert.Equal("Theory", PlaylistSortRule.ArtistKey(["Theory"], articles));
        Assert.Equal(string.Empty, PlaylistSortRule.ArtistKey([], articles));
    }

    [Fact]
    public void Artist_SortsWithoutTheArticle()
    {
        var names = new[] { "The Zebras", "Alpha", "Die Beta" };
        SortKey Key(string n) => new(string.Empty, PlaylistSortRule.ArtistKey([n], ["The", "Die"]), string.Empty, 0);
        Assert.Equal(["Alpha", "Die Beta", "The Zebras"], PlaylistSortRule.Order(names, Key, "artist", false));
    }

    [Theory]
    [InlineData("title", true)]
    [InlineData("Artist", true)]
    [InlineData("album", true)]
    [InlineData("duration", true)]
    [InlineData("index", false)]
    [InlineData("fav", false)]
    [InlineData("", false)]
    [InlineData(null, false)]
    public void TryParseColumn_AcceptsOnlyTheSortableColumns(string? value, bool ok)
    {
        Assert.Equal(ok, PlaylistSortRule.TryParseColumn(value, out var column));
        Assert.Equal(ok ? value!.ToLowerInvariant() : string.Empty, column);
    }
}
