using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading.Tasks;
using Jellyfin.Data;
using Jellyfin.Database.Implementations.Entities;
using Jellyfin.Database.Implementations.Enums;
using Jellyfin.Plugin.PlaylistToolkit.AutoPlaylists;
using Jellyfin.Data.Enums;
using MediaBrowser.Controller.Dto;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Library;
using MediaBrowser.Controller.Net;
using MediaBrowser.Controller.Playlists;
using Microsoft.AspNetCore.Http;

namespace Jellyfin.Plugin.PlaylistToolkit.Services;

/// <summary>
/// Resolves the calling user and what that user may do with a playlist.
/// </summary>
public class PlaylistAccessService
{
    private readonly IAuthorizationContext _authorizationContext;
    private readonly IPlaylistManager _playlistManager;
    private readonly ILibraryManager _libraryManager;

    /// <summary>
    /// Initializes a new instance of the <see cref="PlaylistAccessService"/> class.
    /// </summary>
    /// <param name="authorizationContext">Authorization context.</param>
    /// <param name="playlistManager">Playlist manager.</param>
    /// <param name="libraryManager">Library manager.</param>
    public PlaylistAccessService(IAuthorizationContext authorizationContext, IPlaylistManager playlistManager, ILibraryManager libraryManager)
    {
        _authorizationContext = authorizationContext;
        _playlistManager = playlistManager;
        _libraryManager = libraryManager;
    }

    /// <summary>
    /// Checks whether a user is a server administrator.
    /// </summary>
    /// <param name="user">User.</param>
    /// <returns>True for administrators.</returns>
    public static bool IsAdministrator(User user)
    {
        return user.HasPermission(PermissionKind.IsAdministrator);
    }

    /// <summary>
    /// Lists every playlist on the server, including private playlists of other users. For administrators only;
    /// the caller checks that.
    /// </summary>
    /// <returns>All playlists.</returns>
    public IReadOnlyList<Playlist> GetAllPlaylists()
    {
        return _libraryManager.GetItemList(new InternalItemsQuery
        {
            IncludeItemTypes = [BaseItemKind.Playlist],
            Recursive = true,
            DtoOptions = new DtoOptions(false)
        }).OfType<Playlist>().ToList();
    }

    /// <summary>
    /// Finds which of the given playlists the user can see, with one library query for all of them (resolving them one
    /// by one costs a query each). Same rule as the stock lookup: the owner, users it is shared with (any share), everybody
    /// for a public playlist, and administrators see every playlist.
    /// </summary>
    /// <param name="ids">Playlist ids.</param>
    /// <param name="user">Calling user.</param>
    /// <returns>The visible playlists, in the order of the ids; unknown ids and playlists the user cannot see are left out.</returns>
    public IReadOnlyList<Playlist> FindVisible(IReadOnlyCollection<Guid> ids, User user)
    {
        ArgumentNullException.ThrowIfNull(ids);
        ArgumentNullException.ThrowIfNull(user);
        if (ids.Count == 0)
        {
            return [];
        }

        var isAdmin = IsAdministrator(user);
        var found = _libraryManager.GetItemList(new InternalItemsQuery
        {
            IncludeItemTypes = [BaseItemKind.Playlist],
            ItemIds = [.. ids],
            Recursive = true,
            DtoOptions = new DtoOptions(false)
        }).OfType<Playlist>().Where(p => isAdmin || IsVisibleTo(p, user.Id)).ToDictionary(p => p.Id);
        return ids.Where(found.ContainsKey).Select(id => found[id]).ToList();
    }

    /// <summary>
    /// Counts the users a playlist is really shared with. Jellyfin lists the owner among the shares of a playlist (and the user an
    /// automatic playlist belongs to among those of that one); they are not "shared with".
    /// </summary>
    /// <param name="shareUserIds">The users of the playlist's share entries.</param>
    /// <param name="ownerId">The owner (may be empty).</param>
    /// <param name="subjectId">The user an automatic playlist belongs to, or null.</param>
    /// <returns>Number of other users.</returns>
    public static int CountSharedWith(IEnumerable<Guid> shareUserIds, Guid ownerId, Guid? subjectId)
    {
        ArgumentNullException.ThrowIfNull(shareUserIds);
        return shareUserIds.Distinct().Count(id => id != ownerId && id != subjectId);
    }

    /// <summary>
    /// Checks whether a playlist is visible to a user who is not an administrator.
    /// </summary>
    /// <param name="playlist">Playlist.</param>
    /// <param name="userId">User id.</param>
    /// <returns>True for the owner, users it is shared with, and everybody when it is public.</returns>
    public static bool IsVisibleTo(Playlist playlist, Guid userId)
    {
        ArgumentNullException.ThrowIfNull(playlist);
        return playlist.OpenAccess
            || (playlist.OwnerUserId != Guid.Empty && playlist.OwnerUserId.Equals(userId))
            || playlist.Shares.Any(share => share.UserId.Equals(userId));
    }

    /// <summary>
    /// Gets the authenticated caller.
    /// </summary>
    /// <param name="context">HTTP context.</param>
    /// <returns>The caller, or null for requests without a user (API keys).</returns>
    public async Task<Caller?> GetCaller(HttpContext context)
    {
        var info = await _authorizationContext.GetAuthorizationInfo(context).ConfigureAwait(false);
        return info.User is null ? null : new Caller(info.User, info.DeviceId);
    }

    /// <summary>
    /// Resolves a playlist the user can see, together with the user's rights.
    /// </summary>
    /// <param name="playlistId">Playlist id.</param>
    /// <param name="user">Calling user.</param>
    /// <returns>Access info, or null if the playlist does not exist or is not visible to the user.</returns>
    public PlaylistAccess? Resolve(Guid playlistId, User user)
    {
        ArgumentNullException.ThrowIfNull(user);

        var isAdmin = IsAdministrator(user);
        var hiddenFromStock = false;

        // Same lookup as the stock API: only playlists visible to the user are found.
        var playlist = _playlistManager.GetPlaylistForUser(playlistId, user.Id);
        if (playlist is null && isAdmin)
        {
            // Administrators reach every playlist, also private ones of other users that the stock
            // API hides from them.
            playlist = _libraryManager.GetItemById(playlistId) as Playlist;
            hiddenFromStock = playlist is not null;
        }

        if (playlist is null)
        {
            return null;
        }

        var isOwner = playlist.OwnerUserId != Guid.Empty && playlist.OwnerUserId.Equals(user.Id);
        var isEditor = playlist.Shares.Any(s => s.CanEdit && s.UserId.Equals(user.Id));
        var editorsMayManage = Plugin.Instance?.Configuration.EditorsCanEditDetails ?? false;

        var access = new PlaylistAccess(
            playlist,
            isOwner,
            isAdmin,
            CanEditItems: isOwner || isEditor || isAdmin,
            CanManage: isOwner || isAdmin || (isEditor && editorsMayManage),
            CanShare: isOwner || isAdmin,
            HiddenFromStock: hiddenFromStock);

        var config = Plugin.Instance?.Configuration;
        var entry = config is null ? null : AutoPlaylistEntry.FindByPlaylist(config, playlist.Id);
        return entry is null ? access : ApplyAutoRules(access, entry.Kind, entry.UserId.Equals(user.Id));
    }

    /// <summary>
    /// Turns the rights on an automatic playlist into the read-only shape: nobody may add, remove, move or
    /// share, administrators included. The user it belongs to and administrators may still change image and
    /// description.
    /// </summary>
    /// <param name="access">Rights as for a normal playlist.</param>
    /// <param name="kind">Kind of the automatic playlist.</param>
    /// <param name="isSubject">The caller is the user the playlist belongs to.</param>
    /// <returns>The adjusted rights.</returns>
    public static PlaylistAccess ApplyAutoRules(PlaylistAccess access, AutoPlaylistKind kind, bool isSubject)
    {
        ArgumentNullException.ThrowIfNull(access);
        return access with
        {
            IsOwner = false,
            CanEditItems = false,
            CanShare = false,
            CanManage = isSubject || access.IsAdmin,
            AutoKind = kind,
            IsAutoSubject = isSubject
        };
    }
}

/// <summary>
/// The authenticated caller of a request.
/// </summary>
/// <param name="User">User.</param>
/// <param name="DeviceId">Device id of the calling client.</param>
public sealed record Caller(User User, string? DeviceId);

/// <summary>
/// A playlist and the calling user's rights on it.
/// </summary>
/// <param name="Playlist">Playlist.</param>
/// <param name="IsOwner">Caller owns the playlist.</param>
/// <param name="IsAdmin">Caller is a server administrator.</param>
/// <param name="CanEditItems">Caller may add, remove and move tracks (owner, share with edit right, or administrator).</param>
/// <param name="CanManage">Caller may change image and description.</param>
/// <param name="CanShare">Caller may change who the playlist is shared with.</param>
/// <param name="AutoKind">Kind when the playlist is an automatic one, else null.</param>
/// <param name="IsAutoSubject">The caller is the user an automatic playlist belongs to.</param>
public sealed record PlaylistAccess(Playlist Playlist, bool IsOwner, bool IsAdmin, bool CanEditItems, bool CanManage, bool CanShare, AutoPlaylistKind? AutoKind = null, bool IsAutoSubject = false, bool HiddenFromStock = false);
