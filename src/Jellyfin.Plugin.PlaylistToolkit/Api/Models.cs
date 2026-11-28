using System;
using System.Collections.Generic;

namespace Jellyfin.Plugin.PlaylistToolkit.Api;

#pragma warning disable SA1402, SA1649, CA1002, CA2227, CA1819

/// <summary>Settings the web client needs.</summary>
public class ClientConfigDto
{
    /// <summary>Gets or sets the plugin version.</summary>
    public string Version { get; set; } = string.Empty;

    /// <summary>Gets or sets a value indicating whether the track table is enabled.</summary>
    public bool EnableTrackTable { get; set; }

    /// <summary>Gets or sets a value indicating whether the duplicate warning is enabled.</summary>
    public bool EnableDuplicateWarning { get; set; }

    /// <summary>Gets or sets the number of tracks the client hands to the player per request.</summary>
    public int MaxQueueSize { get; set; }

    /// <summary>Gets or sets the milliseconds between "play next" and the skip on a player of another device.</summary>
    public int RemoteSkipDelayMs { get; set; }

    /// <summary>Gets or sets a value indicating whether the caller is a server administrator.</summary>
    public bool IsAdministrator { get; set; }

    /// <summary>Gets or sets the maximum image size in bytes.</summary>
    public long MaxImageBytes { get; set; }

    /// <summary>Gets or sets the maximum description length.</summary>
    public int MaxDescriptionLength { get; set; }

    /// <summary>Gets or sets the articles that the client moves behind an artist name.</summary>
    public IReadOnlyList<string> SortArticles { get; set; } = [];
}

/// <summary>A user that a playlist can be shared with.</summary>
public class UserDto
{
    /// <summary>Gets or sets the user id.</summary>
    public Guid Id { get; set; }

    /// <summary>Gets or sets the user name.</summary>
    public string Name { get; set; } = string.Empty;
}

/// <summary>One share entry.</summary>
public class ShareDto
{
    /// <summary>Gets or sets the user id.</summary>
    public Guid UserId { get; set; }

    /// <summary>Gets or sets the user name (output only).</summary>
    public string? UserName { get; set; }

    /// <summary>Gets or sets a value indicating whether the user may edit the playlist.</summary>
    public bool CanEdit { get; set; }
}

/// <summary>Playlist summary with the caller's rights.</summary>
public class PlaylistInfoDto
{
    /// <summary>Gets or sets the playlist id.</summary>
    public Guid Id { get; set; }

    /// <summary>Gets or sets the name.</summary>
    public string Name { get; set; } = string.Empty;

    /// <summary>Gets or sets the description.</summary>
    public string Overview { get; set; } = string.Empty;

    /// <summary>Gets or sets the media type (Audio, Video).</summary>
    public string MediaType { get; set; } = string.Empty;

    /// <summary>Gets or sets the owner id.</summary>
    public Guid OwnerUserId { get; set; }

    /// <summary>Gets or sets the owner name.</summary>
    public string? OwnerName { get; set; }

    /// <summary>Gets or sets a value indicating whether every user can see the playlist.</summary>
    public bool OpenAccess { get; set; }

    /// <summary>Gets or sets a value indicating whether the playlist has a primary image.</summary>
    public bool HasImage { get; set; }

    /// <summary>Gets or sets a value indicating whether the caller owns the playlist.</summary>
    public bool IsOwner { get; set; }

    /// <summary>Gets or sets a value indicating whether the caller may add, remove and move tracks.</summary>
    public bool CanEditItems { get; set; }

    /// <summary>Gets or sets a value indicating whether the caller may change image and description.</summary>
    public bool CanManage { get; set; }

    /// <summary>Gets or sets a value indicating whether the caller may change sharing.</summary>
    public bool CanShare { get; set; }

    /// <summary>Gets or sets a value indicating whether Jellyfin hides the playlist from the caller (an administrator who reaches a private playlist of another user only through the plugin).</summary>
    public bool HiddenFromStock { get; set; }

    /// <summary>Gets or sets the kind (Favorites, Dislikes) when this is an automatic playlist, else null.</summary>
    public string? AutoKind { get; set; }

    /// <summary>Gets or sets a value indicating whether the caller is the user an automatic playlist belongs to.</summary>
    public bool IsAutoSubject { get; set; }

    /// <summary>Gets or sets the shares. Only filled for callers that may change sharing.</summary>
    public List<ShareDto> Shares { get; set; } = [];

    /// <summary>Gets or sets the sorting the playlist is kept in; null when it is not kept sorted.</summary>
    public PlaylistSortDto? Sort { get; set; }
}

/// <summary>The sorting a playlist is kept in.</summary>
public class PlaylistSortDto
{
    /// <summary>Gets or sets the column (title, artist, album, duration).</summary>
    public string Column { get; set; } = string.Empty;

    /// <summary>Gets or sets a value indicating whether the order is descending.</summary>
    public bool Descending { get; set; }

    /// <summary>Gets or sets a value indicating whether the order from before can be restored.</summary>
    public bool CanUndo { get; set; }

    /// <summary>Gets or sets the number of entries that were put in order (only in the answer of the call that sets the sorting).</summary>
    public int Count { get; set; }
}

/// <summary>Request to keep a playlist sorted.</summary>
public class PlaylistSortRequest
{
    /// <summary>Gets or sets the column (title, artist, album, duration).</summary>
    public string? Column { get; set; }

    /// <summary>Gets or sets a value indicating whether the order is descending.</summary>
    public bool Descending { get; set; }
}

/// <summary>One playlist in the administrator's list of all playlists.</summary>
public class PlaylistSummaryDto
{
    /// <summary>Gets or sets the playlist id.</summary>
    public Guid Id { get; set; }

    /// <summary>Gets or sets the name.</summary>
    public string Name { get; set; } = string.Empty;

    /// <summary>Gets or sets the media type (Audio, Video).</summary>
    public string MediaType { get; set; } = string.Empty;

    /// <summary>Gets or sets the owner id.</summary>
    public Guid OwnerUserId { get; set; }

    /// <summary>Gets or sets the owner name.</summary>
    public string? OwnerName { get; set; }

    /// <summary>Gets or sets a value indicating whether every user can see the playlist.</summary>
    public bool OpenAccess { get; set; }

    /// <summary>Gets or sets the kind (Favorites, Dislikes) when this is an automatic playlist, else null.</summary>
    public string? AutoKind { get; set; }

    /// <summary>Gets or sets the name of the user an automatic playlist belongs to.</summary>
    public string? AutoUserName { get; set; }

    /// <summary>Gets or sets the number of users the playlist is shared with.</summary>
    public int ShareCount { get; set; }

    /// <summary>Gets or sets the number of entries.</summary>
    public int ItemCount { get; set; }
}

/// <summary>One row of the track table. New columns are added here and in the client's column list.</summary>
public class TrackRowDto
{
    /// <summary>Gets or sets the position in playlist order (0-based).</summary>
    public int Index { get; set; }

    /// <summary>Gets or sets the playlist entry id used by the stock move and remove endpoints.</summary>
    public string PlaylistItemId { get; set; } = string.Empty;

    /// <summary>Gets or sets the item id.</summary>
    public Guid Id { get; set; }

    /// <summary>Gets or sets the item type.</summary>
    public string Type { get; set; } = string.Empty;

    /// <summary>Gets or sets the title.</summary>
    public string Name { get; set; } = string.Empty;

    /// <summary>Gets or sets the artists.</summary>
    public IReadOnlyList<string> Artists { get; set; } = [];

    /// <summary>Gets or sets the album.</summary>
    public string? Album { get; set; }

    /// <summary>Gets or sets the album id, if the track is inside an album.</summary>
    public Guid? AlbumId { get; set; }

    /// <summary>Gets or sets the duration in ticks.</summary>
    public long? RunTimeTicks { get; set; }

    /// <summary>Gets or sets a value indicating whether the item has its own primary image.</summary>
    public bool HasImage { get; set; }

    /// <summary>Gets or sets a value indicating whether the calling user marked the track as favourite.</summary>
    public bool IsFavorite { get; set; }

    /// <summary>Gets or sets a value indicating whether the calling user disliked the track (Jellyfin's rating, <c>Likes == false</c>).</summary>
    public bool IsDisliked { get; set; }
}

/// <summary>Track table content.</summary>
public class TrackListDto
{
    /// <summary>Gets or sets the rows in playlist order.</summary>
    public List<TrackRowDto> Items { get; set; } = [];

    /// <summary>Gets or sets the number of rows.</summary>
    public int TotalRecordCount { get; set; }

    /// <summary>Gets or sets the total duration in ticks.</summary>
    public long TotalRunTimeTicks { get; set; }
}

/// <summary>Request to change the description.</summary>
public class DescriptionRequest
{
    /// <summary>Gets or sets the description.</summary>
    public string? Overview { get; set; }
}

/// <summary>Request to set or reset the badge colours of a playlist.</summary>
public class BadgeColorRequest
{
    /// <summary>Gets or sets the badge colour as #RRGGBB; null or empty goes back to the default.</summary>
    public string? Color { get; set; }

    /// <summary>Gets or sets the text colour as #RRGGBB, or "auto" (also null or empty) for black or white by contrast.</summary>
    public string? TextColor { get; set; }
}

/// <summary>What a playlist card shows: the number of entries and the badge colour.</summary>
public class BadgeDto
{
    /// <summary>Gets or sets the playlist id.</summary>
    public Guid Id { get; set; }

    /// <summary>Gets or sets the total number of entries of the playlist.</summary>
    public int Count { get; set; }

    /// <summary>Gets or sets the badge colour as #RRGGBB, null for the default.</summary>
    public string? Color { get; set; }

    /// <summary>Gets or sets the text colour as #RRGGBB, null for automatic.</summary>
    public string? TextColor { get; set; }
}

/// <summary>Request to replace the sharing settings.</summary>
public class SharingRequest
{
    /// <summary>Gets or sets a value indicating whether every user can see the playlist. Null leaves it unchanged.</summary>
    public bool? OpenAccess { get; set; }

    /// <summary>Gets or sets the complete list of shares. Null leaves it unchanged.</summary>
    public List<ShareDto>? Shares { get; set; }
}

/// <summary>Request carrying item ids.</summary>
public class ItemIdsRequest
{
    /// <summary>Gets or sets the item ids.</summary>
    public List<Guid> Ids { get; set; } = [];
}

/// <summary>A track that is already in the playlist.</summary>
public class DuplicateDto
{
    /// <summary>Gets or sets the id of the track to add.</summary>
    public Guid Id { get; set; }

    /// <summary>Gets or sets the title.</summary>
    public string Name { get; set; } = string.Empty;

    /// <summary>Gets or sets the artist.</summary>
    public string? Artist { get; set; }

    /// <summary>Gets or sets the album.</summary>
    public string? Album { get; set; }

    /// <summary>Gets or sets the kind: "exact" (same library item) or "similar" (same title and artist, other item).</summary>
    public string Kind { get; set; } = string.Empty;

    /// <summary>Gets or sets the album of the entry already in the playlist.</summary>
    public string? ExistingAlbum { get; set; }
}

/// <summary>Result of a duplicate check.</summary>
public class DuplicateCheckDto
{
    /// <summary>Gets or sets the playlist name.</summary>
    public string PlaylistName { get; set; } = string.Empty;

    /// <summary>Gets or sets the number of tracks the request expands to (albums and artists become their tracks).</summary>
    public int Total { get; set; }

    /// <summary>Gets or sets the tracks already in the playlist.</summary>
    public List<DuplicateDto> Duplicates { get; set; } = [];

    /// <summary>Gets or sets the ids of the tracks not yet in the playlist.</summary>
    public List<Guid> NewIds { get; set; } = [];
}

/// <summary>Result of adding tracks.</summary>
public class AddResultDto
{
    /// <summary>Gets or sets the number of tracks added.</summary>
    public int Added { get; set; }
}

/// <summary>Smart shuffle result.</summary>
public class ShuffleResultDto
{
    /// <summary>Gets or sets the item ids in play order.</summary>
    public List<Guid> ItemIds { get; set; } = [];
}

/// <summary>Request for a smart shuffle order that continues a running queue (endless mode).</summary>
public class SmartShuffleRequest
{
    /// <summary>Gets or sets the track that plays right before the new order; its artist does not open it.</summary>
    public Guid? After { get; set; }

    /// <summary>Gets or sets the tracks that are still waiting in the queue; they count as just played.</summary>
    public List<Guid> Pending { get; set; } = [];
}

/// <summary>Request to start playback on the calling client.</summary>
public class PlayRequestDto
{
    /// <summary>Gets or sets the item ids in play order.</summary>
    public List<Guid> ItemIds { get; set; } = [];

    /// <summary>Gets or sets the index of the first track to play.</summary>
    public int StartIndex { get; set; }

    /// <summary>Gets or sets the mode: "play" (default), "next" or "last".</summary>
    public string? Mode { get; set; }
}

/// <summary>Result of a play request.</summary>
public class PlayResultDto
{
    /// <summary>Gets or sets the number of tracks sent to the client.</summary>
    public int Queued { get; set; }

    /// <summary>Gets or sets the number of tracks left out because of the queue limit.</summary>
    public int Truncated { get; set; }
}

/// <summary>M3U import request.</summary>
public class ImportRequest
{
    /// <summary>Gets or sets the name of the new playlist. Ignored when <see cref="PlaylistId"/> is set.</summary>
    public string? Name { get; set; }

    /// <summary>Gets or sets an existing playlist to append to.</summary>
    public Guid? PlaylistId { get; set; }

    /// <summary>Gets or sets the M3U text.</summary>
    public string Content { get; set; } = string.Empty;
}

/// <summary>M3U import result.</summary>
public class ImportResultDto
{
    /// <summary>Gets or sets the playlist id.</summary>
    public Guid PlaylistId { get; set; }

    /// <summary>Gets or sets the number of entries in the file.</summary>
    public int Total { get; set; }

    /// <summary>Gets or sets the number of entries matched to library tracks.</summary>
    public int Matched { get; set; }

    /// <summary>Gets or sets the entries that could not be matched.</summary>
    public List<string> Unmatched { get; set; } = [];
}

/// <summary>The state of one automatic playlist of the caller.</summary>
public class AutoPlaylistStateDto
{
    /// <summary>Gets or sets a value indicating whether the kind is switched on.</summary>
    public bool Enabled { get; set; }

    /// <summary>Gets or sets the playlist id, null while it has not been created.</summary>
    public Guid? PlaylistId { get; set; }

    /// <summary>Gets or sets the number of entries.</summary>
    public int ItemCount { get; set; }
}

/// <summary>The caller's automatic playlists.</summary>
public class AutoPlaylistsDto
{
    /// <summary>Gets or sets the favourites playlist.</summary>
    public AutoPlaylistStateDto Favorites { get; set; } = new();

    /// <summary>Gets or sets the dislikes playlist.</summary>
    public AutoPlaylistStateDto Dislikes { get; set; } = new();
}


/// <summary>A playlist the caller can add a track to or take it out of, with the state of one track.</summary>
public class PlaylistTargetDto
{
    /// <summary>Gets or sets the playlist id.</summary>
    public Guid Id { get; set; }

    /// <summary>Gets or sets the name.</summary>
    public string Name { get; set; } = string.Empty;

    /// <summary>Gets or sets the number of entries.</summary>
    public int ItemCount { get; set; }

    /// <summary>Gets or sets the owner's name (null when the caller owns it).</summary>
    public string? OwnerName { get; set; }

    /// <summary>Gets or sets a value indicating whether the track is already in the playlist.</summary>
    public bool Contains { get; set; }

    /// <summary>Gets or sets the album of the same song (same title and first artist) when the playlist holds it from another album.</summary>
    public string? SimilarAlbum { get; set; }
}

/// <summary>Changes the playlists one track is in, all at once.</summary>
public class MembershipRequest
{
    /// <summary>Gets or sets the track.</summary>
    public Guid ItemId { get; set; }

    /// <summary>Gets or sets the playlists the track is added to.</summary>
    public List<Guid> Add { get; set; } = [];

    /// <summary>Gets or sets the playlists the track is taken out of.</summary>
    public List<Guid> Remove { get; set; } = [];
}

/// <summary>Result of a membership change.</summary>
public class MembershipResultDto
{
    /// <summary>Gets or sets the playlists the track was added to.</summary>
    public List<Guid> Added { get; set; } = [];

    /// <summary>Gets or sets the playlists the track was taken out of.</summary>
    public List<Guid> Removed { get; set; } = [];

    /// <summary>Gets or sets the playlists that were refused or failed.</summary>
    public List<Guid> Failed { get; set; } = [];
}

/// <summary>The custom order of the playlist cards of the calling user.</summary>
public class PlaylistOrderDto
{
    /// <summary>Gets or sets a value indicating whether the custom order is switched on.</summary>
    public bool Enabled { get; set; }

    /// <summary>Gets or sets the playlist ids in the user's order.</summary>
    public List<Guid> Order { get; set; } = [];
}

/// <summary>Request to change the custom order of the calling user; a field that is missing stays as it is.</summary>
public class PlaylistOrderRequest
{
    /// <summary>Gets or sets whether the custom order is switched on.</summary>
    public bool? Enabled { get; set; }

    /// <summary>Gets or sets the playlist ids in the wanted order.</summary>
    public List<Guid>? Order { get; set; }
}
