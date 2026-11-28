using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Text;
using Jellyfin.Plugin.PlaylistToolkit.ArtistNames;

namespace Jellyfin.Plugin.PlaylistToolkit.Services;

/// <summary>The values a track is sorted by (the same ones the track table in the browser uses).</summary>
/// <param name="Title">Title.</param>
/// <param name="Artist">Artist sort text (see <see cref="PlaylistSortRule.ArtistKey"/>).</param>
/// <param name="Album">Album.</param>
/// <param name="Ticks">Duration in ticks.</param>
public sealed record SortKey(string Title, string Artist, string Album, long Ticks);

/// <summary>
/// The sort rule of a permanently sorted playlist. It equals the rule of the track table (client.js): text without regard to case and
/// accents, numbers inside the text by their value (like <c>Intl.Collator</c> with <c>numeric: true, sensitivity: 'base'</c>); equal values keep
/// their order, also when descending. Implemented by hand, so the result does not depend on the ICU data of the machine.
/// </summary>
public static class PlaylistSortRule
{
    private static Dictionary<char, int> BuildRanks()
    {
        var ranks = new Dictionary<char, int>();
        for (var i = 0; i < PunctuationOrder.Places.Length; i++)
        {
            foreach (var c in PunctuationOrder.Places[i])
            {
                ranks.TryAdd(c, i);
            }
        }

        return ranks;
    }

    private const int OtherRank = 100000;
    private const int DigitRank = 200000;
    private const int LetterRank = 300000;
    private const string SmallKana = "ぁぃぅぇぉっゃゅょゎゕゖ";
    private const string BigKana = "あいうえおつやゆよわかけ";

    private static readonly string[] Columns = ["title", "artist", "album", "duration"];

    private static readonly Dictionary<char, int> PunctuationRanks = BuildRanks();

    /// <summary>
    /// Checks a column name from a request.
    /// </summary>
    /// <param name="value">Name.</param>
    /// <param name="column">The column in lower case when valid, else empty.</param>
    /// <returns>True for title, artist, album, duration.</returns>
    public static bool TryParseColumn(string? value, out string column)
    {
        column = string.Empty;
        var lower = (value ?? string.Empty).Trim().ToLowerInvariant();
        if (!Columns.Contains(lower))
        {
            return false;
        }

        column = lower;
        return true;
    }

    /// <summary>
    /// The artist value: the names without their leading article, joined with ", ".
    /// </summary>
    /// <param name="names">Artist names of the track.</param>
    /// <param name="articles">The articles (empty when the fix is off).</param>
    /// <returns>Sort text.</returns>
    public static string ArtistKey(IEnumerable<string> names, IReadOnlyCollection<string> articles)
    {
        ArgumentNullException.ThrowIfNull(names);
        return string.Join(", ", names.Select(n => ArticleRule.SortName(n, articles) ?? n));
    }

    /// <summary>
    /// Sorts items by a column (stable).
    /// </summary>
    /// <typeparam name="T">Item type.</typeparam>
    /// <param name="items">Items in their current order.</param>
    /// <param name="key">Sort values of an item.</param>
    /// <param name="column">Column (see <see cref="TryParseColumn"/>).</param>
    /// <param name="descending">Descending.</param>
    /// <returns>New list.</returns>
    public static List<T> Order<T>(IReadOnlyList<T> items, Func<T, SortKey> key, string column, bool descending)
    {
        ArgumentNullException.ThrowIfNull(items);
        ArgumentNullException.ThrowIfNull(key);
        var sign = descending ? -1 : 1;
        var keyed = items.Select((item, index) => (Item: item, Key: key(item), Index: index)).ToList();
        Comparison<(T Item, SortKey Key, int Index)> compare = column switch
        {
            "duration" => (a, b) => sign * a.Key.Ticks.CompareTo(b.Key.Ticks),
            "artist" => (a, b) => sign * Compare(a.Key.Artist, b.Key.Artist),
            "album" => (a, b) => sign * Compare(a.Key.Album, b.Key.Album),
            _ => (a, b) => sign * Compare(a.Key.Title, b.Key.Title)
        };
        keyed.Sort((a, b) =>
        {
            var result = compare(a, b);
            return result != 0 ? result : a.Index.CompareTo(b.Index);
        });
        return keyed.Select(k => k.Item).ToList();
    }

    /// <summary>
    /// Compares two texts the way the table does.
    /// </summary>
    /// <param name="x">Text.</param>
    /// <param name="y">Text.</param>
    /// <returns>Negative, 0 or positive.</returns>
    public static int Compare(string? x, string? y)
    {
        var a = Fold(x);
        var b = Fold(y);
        int i = 0, j = 0;
        while (i < a.Length && j < b.Length)
        {
            if (char.IsAsciiDigit(a[i]) && char.IsAsciiDigit(b[j]))
            {
                var si = i;
                var sj = j;
                while (i < a.Length && char.IsAsciiDigit(a[i]))
                {
                    i++;
                }

                while (j < b.Length && char.IsAsciiDigit(b[j]))
                {
                    j++;
                }

                var da = a.AsSpan(si, i - si).TrimStart('0');
                var db = b.AsSpan(sj, j - sj).TrimStart('0');
                var byLength = da.Length.CompareTo(db.Length);
                if (byLength != 0)
                {
                    return byLength;
                }

                var byValue = da.CompareTo(db, StringComparison.Ordinal);
                if (byValue != 0)
                {
                    return byValue;
                }

                continue;
            }

            var ra = Rank(a[i]);
            var rb = Rank(b[j]);
            if (ra != rb)
            {
                return ra.CompareTo(rb);
            }

            // Marks of one place are equal for the collator (the apostrophe and the typographic one); letters are told apart by their code.
            if (a[i] != b[j] && ra >= OtherRank)
            {
                return a[i].CompareTo(b[j]);
            }

            i++;
            j++;
        }

        return (a.Length - i).CompareTo(b.Length - j);
    }

    // Case and accents do not count; letters and digits are unfolded to their plain form (full-width letters, ligatures), katakana is read
    // as hiragana (the collator treats them as one at this strength), format and control characters do not count at all. A few letters that
    // the collator reads as two (or a plain) letter are spelled out. Spaces, punctuation and symbols are not unfolded: they keep their own place.
    private static string Fold(string? value)
    {
        if (string.IsNullOrEmpty(value))
        {
            return string.Empty;
        }

        var builder = new StringBuilder(value.Length);
        string decomposed;
        try
        {
            decomposed = value.Normalize(NormalizationForm.FormD);
        }
        catch (ArgumentException)
        {
            // A lone surrogate (broken text in a tag): the text is used as it is.
            decomposed = value;
        }

        foreach (var piece in decomposed)
        {
            AppendFolded(builder, piece);
        }

        return builder.ToString();
    }

    private static void AppendFolded(StringBuilder builder, char c)
    {
        if (char.IsSurrogate(c))
        {
            // Halves of a character beyond the Basic Multilingual Plane (emoji): kept, ordered by code.
            builder.Append(c);
            return;
        }

        var category = CharUnicodeInfo.GetUnicodeCategory(c);
        if (category is UnicodeCategory.NonSpacingMark or UnicodeCategory.Format or UnicodeCategory.Control)
        {
            return;
        }

        if (!char.IsLetterOrDigit(c))
        {
            // A mark that stands for several (the ellipsis is read as three full stops) is unfolded; one that unfolds to a single mark
            // plus an accent (the acute accent sign) stays itself.
            var unfolded = c.ToString().Normalize(NormalizationForm.FormKD).Where(u => CharUnicodeInfo.GetUnicodeCategory(u) != UnicodeCategory.NonSpacingMark).ToArray();
            builder.Append(unfolded.Length > 1 ? new string(unfolded) : c.ToString());
            return;
        }

        foreach (var u in c.ToString().Normalize(NormalizationForm.FormKD))
        {
            if (CharUnicodeInfo.GetUnicodeCategory(u) == UnicodeCategory.NonSpacingMark)
            {
                continue;
            }

            var lower = char.ToLowerInvariant(u);
            if (lower is >= '\u30a1' and <= '\u30f6')
            {
                lower = (char)(lower - 0x60);
            }

            var small = SmallKana.IndexOf(lower, StringComparison.Ordinal);
            if (small >= 0)
            {
                lower = BigKana[small];
            }

            switch (lower)
            {
                case 'æ': builder.Append("ae"); break;
                case 'œ': builder.Append("oe"); break;
                case '\u00DF': builder.Append("ss"); break;
                case 'ø': builder.Append('o'); break;
                case 'đ': builder.Append('d'); break;
                case 'ł': builder.Append('l'); break;
                default: builder.Append(lower); break;
            }
        }
    }

    // Spaces, punctuation and symbols come before digits, those before letters. Marks the collator knows follow its order (generated
    // table), other marks follow ordinal.
    private static int Rank(char c)
    {
        if (PunctuationRanks.TryGetValue(c, out var rank))
        {
            return rank;
        }

        if (char.IsAsciiDigit(c))
        {
            return DigitRank;
        }

        return char.IsLetter(c) ? LetterRank : OtherRank;
    }
}
