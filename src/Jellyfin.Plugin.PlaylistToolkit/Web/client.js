/*
 * Playlist Toolkit - web client part.
 *
 * Loaded into jellyfin-web by the plugin's script injection. It only uses what the web client exposes
 * globally (window.ApiClient, the "viewshow" DOM event, the details page markup) plus the plugin's own
 * API under /PlaylistToolkit. It is written against jellyfin-web 12.4; see docs/architecture.md for the
 * places that depend on stock markup.
 */
(function () {
    'use strict';

    // Pure queue rules, unit tested with Node (tests/js). The browser part below uses them.
    var core = {
        // The columns a playlist can be kept sorted by (the table's text and number columns) and the text key of "Title (A-Z)" etc.
        isSortableColumn: function (column) {
            return column === 'title' || column === 'artist' || column === 'album' || column === 'duration';
        },
        // True when the table's sort shows another order than the one the playlist is kept in (the playlist order itself, column "index",
        // is that order; the same column in the same direction shows it too).
        viewDiffersFromKept: function (view, kept) {
            if (!kept || view.column === 'index') {
                return false;
            }
            return String(view.column).toLowerCase() !== String(kept.Column).toLowerCase() || !!view.descending !== !!kept.Descending;
        },
        sortLabelKey: function (column, descending) {
            var name = String(column || '');
            return 'sort' + name.charAt(0).toUpperCase() + name.slice(1) + (descending ? 'Desc' : 'Asc');
        },
        // Splits a leading article (a whole first word from the list, case-insensitive) off an artist name.
        splitArticle: function (name, articles) {
            var text = String(name || '').trim();
            var space = text.indexOf(' ');
            if (space <= 0 || !articles.length) {
                return null;
            }
            var first = text.slice(0, space);
            var rest = text.slice(space + 1).trim();
            var known = articles.some(function (article) { return article.toLowerCase() === first.toLowerCase(); });
            return rest && known ? { article: first, rest: rest } : null;
        },
        // Instant mix for the song that plays right now: what to do with the queue so the song keeps running. The
        // entries after the running one go (their ids are in remove), the mix without the seed song follows it. Null
        // when the seed is not the running song (stock behaviour then).
        mixPlan: function (queue, runningEntryId, seedId, mixItems) {
            var plain = function (id) { return String(id || '').replace(/-/g, '').toLowerCase(); };
            var at = -1;
            queue.forEach(function (entry, index) { if (entry.PlaylistItemId === runningEntryId) { at = index; } });
            if (at < 0 || !seedId || plain(queue[at].Id) !== plain(seedId)) {
                return null;
            }
            var add = (mixItems || []).filter(function (item) { return item && plain(item.Id) !== plain(seedId); });
            return {
                remove: queue.slice(at + 1).map(function (entry) { return entry.PlaylistItemId; }),
                add: add
            };
        },
        // Entries the player's queue holds that this session appended (ids of queue entries).
        ownedEntries: function (queue, entryIds) {
            return queue.filter(function (entry) { return entryIds.indexOf(entry.PlaylistItemId) >= 0; });
        },
        // The entries that a part of ids added to the queue: whatever is new in the queue after the call.
        // Tolerant on purpose: another script removing or inserting entries meanwhile must not end the session.
        addedEntries: function (before, after, part) {
            var known = {};
            before.forEach(function (entry) { known[entry.PlaylistItemId] = true; });
            return after.filter(function (entry) { return !known[entry.PlaylistItemId] && part.indexOf(entry.Id) >= 0; });
        },
        // Entries of the session that are still in the queue (not the running one) although their track is
        // no longer in the playlist: they must not play any more.
        // includeCurrent: the running entry counts too (used when a track starts: it was removed meanwhile).
        // skipTracks: ids of tracks that must not play (disliked, or taken out of the queue by the user); keepEntry: an
        // entry the user started on purpose, which is never stale.
        // What a click in a row of the queue page's history does. flags: { link, playlistButton, otherButton, row }.
        // The playlist button opens the playlist window; links and the stock buttons keep their own action; only a
        // click on the bare row plays it.
        // The first row of "Up next" that is shown: the one after the running song (the player on top shows that one), so
        // the running song and every row before it are hidden. marked: index of the row the stock page marks as playing
        // (it follows a local and a remote session alike), -1 when none; local: index in the browser's own player queue,
        // -1 when it has none. The marked row wins: with a remote session the browser's own queue is not the one on the page.
        firstVisibleRow: function (marked, local) {
            if (marked >= 0) {
                return marked + 1;
            }
            return local >= 0 ? local + 1 : 0;
        },
        // Drag and drop in the playlist table. The rows have the same height and start at the top of the table body.
        // dropIndex: the position the dragged row takes when it is let go at clientY: the index of the row under the pointer.
        dropIndex: function (clientY, bodyTop, rowHeight, count) {
            if (count <= 0 || !(rowHeight > 0)) {
                return 0;
            }
            return Math.max(0, Math.min(count - 1, Math.floor((clientY - bodyTop) / rowHeight)));
        },
        // dropSlot: the gap (0 = above the first row) where the drop line is drawn: below the target row when the row moves
        // down, above it when it moves up.
        dropSlot: function (from, target) {
            return target > from ? target + 1 : target;
        },
        // moveInList: a copy of the list with the entry at from taken out and put at to (the index it has afterwards).
        moveInList: function (list, from, to) {
            var copy = list.slice();
            if (from < 0 || from >= copy.length || to < 0 || to >= copy.length) {
                return copy;
            }
            copy.splice(to, 0, copy.splice(from, 1)[0]);
            return copy;
        },
        // edgeScroll: pixels to scroll per frame while a row is dragged: negative near the top edge of the visible area,
        // positive near the bottom edge, faster the closer the pointer is to the edge or beyond it; 0 elsewhere.
        edgeScroll: function (clientY, top, bottom, zone, maxStep) {
            var depth = 0;
            if (clientY < top + zone) {
                depth = -Math.min(1, (top + zone - clientY) / zone);
            } else if (clientY > bottom - zone) {
                depth = Math.min(1, (clientY - (bottom - zone)) / zone);
            }
            return Math.round(depth * maxStep);
        },
        // positionToIndex: the position a user types (1-based, as the "#" column shows it) as the 0-based index the server
        // and the lists use; -1 for anything that is not a whole number from 1 to count.
        positionToIndex: function (text, count) {
            var value = String(text == null ? '' : text).trim();
            if (!/^\d+$/.test(value)) {
                return -1;
            }
            var position = parseInt(value, 10);
            return position >= 1 && position <= count ? position - 1 : -1;
        },
        // ---- count badge on playlist cards
        // formatCount: the number of entries as the badge shows it: exact up to 9999, above that "9999+".
        formatCount: function (count) {
            var n = Math.max(0, Math.floor(Number(count) || 0));
            return n > 9999 ? '9999+' : String(n);
        },
        // badgePlan: what to do with a card whose cache entry is `entry` ({ info, time, pending } or undefined): show what is known
        // (even when old, so the card is never empty while a fresh count is on its way) and ask again when the entry is
        // missing or older than ttl and no request for it is running.
        badgePlan: function (entry, now, ttl) {
            return { show: !!(entry && entry.info), fetch: !entry || (!entry.pending && now - entry.time >= ttl) };
        },
        // normalizeHex: "#RRGGBB" (also without #, any case) as upper case "#RRGGBB"; null for anything else.
        normalizeHex: function (text) {
            var value = String(text == null ? '' : text).trim();
            return /^#?[0-9a-fA-F]{6}$/.test(value) ? '#' + value.replace('#', '').toUpperCase() : null;
        },
        // luminance / contrastRatio: relative luminance and contrast ratio as defined by WCAG 2.
        luminance: function (hex) {
            var value = core.normalizeHex(hex);
            if (!value) {
                return 0;
            }
            var channels = [1, 3, 5].map(function (i) {
                var c = parseInt(value.substr(i, 2), 16) / 255;
                return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
            });
            return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
        },
        contrastRatio: function (a, b) {
            var la = core.luminance(a);
            var lb = core.luminance(b);
            return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
        },
        // autoTextColor: black or white, whichever reads better on the badge colour (the ratio is at least 4.58 either way).
        autoTextColor: function (background) {
            return core.contrastRatio(background, '#000000') >= core.contrastRatio(background, '#FFFFFF') ? '#000000' : '#FFFFFF';
        },
        // textColorFor: the text colour a badge uses: the chosen one, or the automatic one.
        textColorFor: function (background, chosen) {
            return core.normalizeHex(chosen) || core.autoTextColor(background);
        },
        MIN_CONTRAST: 4.5,
        // isReadable: whether the pair reaches the WCAG contrast of 4.5.
        isReadable: function (background, text) {
            return core.contrastRatio(background, text) >= core.MIN_CONTRAST;
        },
        // dominantColor: a colour for a cover from its pixels (RGBA bytes): the average of the colourful, not too dark and not
        // too light pixels, weighted by how colourful they are; grey covers give the plain average. Null without pixels.
        dominantColor: function (pixels) {
            var sum = [0, 0, 0, 0];
            var plain = [0, 0, 0, 0];
            for (var i = 0; i + 3 < pixels.length; i += 4) {
                if (pixels[i + 3] < 128) {
                    continue;
                }
                var r = pixels[i];
                var g = pixels[i + 1];
                var b = pixels[i + 2];
                plain[0] += r; plain[1] += g; plain[2] += b; plain[3]++;
                var max = Math.max(r, g, b);
                var min = Math.min(r, g, b);
                var light = (max + min) / 510;
                var saturation = max === min ? 0 : (max - min) / (255 - Math.abs(max + min - 255));
                if (light < 0.15 || light > 0.9 || saturation < 0.25) {
                    continue;
                }
                sum[0] += r * saturation; sum[1] += g * saturation; sum[2] += b * saturation; sum[3] += saturation;
            }
            var from = sum[3] > 0 ? sum : plain;
            if (!(from[3] > 0)) {
                return null;
            }
            return '#' + [0, 1, 2].map(function (k) {
                var v = Math.round(from[k] / from[3]);
                return (v < 16 ? '0' : '') + v.toString(16);
            }).join('').toUpperCase();
        },
        // playOrderIds: the ids the page head's play button queues: the whole playlist in its stored order from the first entry
        // (rows may come in any order; Index is the stored position). Songs the user disliked are left out when skipDisliked is
        // set, unless that would leave nothing.
        playOrderIds: function (rows, skipDisliked) {
            var ordered = rows.slice().sort(function (a, b) { return a.Index - b.Index; });
            var wanted = skipDisliked ? ordered.filter(function (row) { return !row.IsDisliked; }) : ordered;
            return (wanted.length ? wanted : ordered).map(function (row) { return row.Id; });
        },
        // settingsEntries: which of the plugin's playlist settings a user gets in the stock menus, by the rights of the playlist
        // (same rules as the panel's own menu: image, description and badge colours need the manage right, sharing the share right).
        settingsEntries: function (info) {
            var entries = [];
            if (info && info.CanManage) {
                entries.push('details', 'badge');
            }
            if (info && info.CanShare) {
                entries.push('share');
            }
            return entries;
        },
        // m3uName: the name a playlist imported from an M3U file gets: the text of its "#PLAYLIST:" line, else the file name
        // without .m3u / .m3u8.
        m3uName: function (text, fileName) {
            var found = /^\uFEFF?[ \t]*#PLAYLIST:[ \t]*(.*?)[ \t]*\r?$/im.exec(String(text || ''));
            var name = found ? found[1].trim() : '';
            return name || String(fileName || '').replace(/\.m3u8?$/i, '');
        },
        // publicAccessLocked: whether the stock "Allow public access" switch is locked for this user (not the owner, not an
        // administrator: the share right decides).
        publicAccessLocked: function (info) {
            return !!info && !info.CanShare;
        },
        // hexFieldState: what a colour code field holds: 'empty' (the default), 'valid' (#RRGGBB, with or without #) or 'invalid'.
        hexFieldState: function (text) {
            var value = String(text == null ? '' : text).trim();
            if (!value) {
                return 'empty';
            }
            return core.normalizeHex(value) ? 'valid' : 'invalid';
        },
        // headDuration: the running time as the stock page head shows it ("1h 31m", "45m", at least 1m); nothing for an empty list.
        headDuration: function (ticks, count) {
            if (!count) {
                return '';
            }
            var minutes = Math.max(1, Math.round((ticks || 0) / 6e8));
            return minutes >= 60 ? Math.floor(minutes / 60) + 'h ' + (minutes % 60) + 'm' : minutes + 'm';
        },
        // countKey: the text key for "n tracks": singular for exactly 1.
        countKey: function (count) {
            return count === 1 ? 'tracksOne' : 'tracks';
        },
        // ---- custom order of the playlist cards (Playlists library page)
        // orderItems: a copy of the items (objects with an Id) in the custom order: the ones the order knows by their place in it,
        // the others (new playlists) behind them in the sequence they came.
        // creationOrder: the items by creation date, the oldest first; items without a date keep their place, items with the same date go by their id.
        creationOrder: function (items) {
            var stamp = function (item) {
                var time = item && item.DateCreated ? Date.parse(item.DateCreated) : NaN;
                return isNaN(time) ? null : time;
            };
            return items.map(function (item, i) { return { item: item, i: i, t: stamp(item) }; })
                .sort(function (a, b) {
                    if (a.t !== null && b.t !== null) {
                        if (a.t !== b.t) {
                            return a.t - b.t;
                        }
                        // The same second: the id decides, so the sequence is the same whatever order the server sent.
                        var ai = normalize(a.item.Id);
                        var bi = normalize(b.item.Id);
                        if (ai !== bi) {
                            return ai < bi ? -1 : 1;
                        }
                    }
                    return a.i - b.i;
                })
                .map(function (entry) { return entry.item; });
        },
        orderItems: function (items, order) {
            var place = {};
            order.forEach(function (id, i) { place[normalize(id)] = i; });
            // What the order does not know yet (new playlists) comes at the end in the order of creation.
            items = core.creationOrder(items);
            return items.map(function (item, i) { return { item: item, i: i, p: place[normalize(item.Id)] }; })
                .sort(function (a, b) {
                    var ak = a.p === undefined ? Infinity : a.p;
                    var bk = b.p === undefined ? Infinity : b.p;
                    return ak === bk ? a.i - b.i : ak - bk;
                })
                .map(function (entry) { return entry.item; });
        },
        // reconcileOrder: the stored order brought up to date with the ids that exist: deleted ones are dropped, new ones go to the
        // end (in the sequence of ids). Result: { order, changed }.
        reconcileOrder: function (order, ids) {
            var present = {};
            ids.forEach(function (id) { present[normalize(id)] = true; });
            var seen = {};
            var kept = [];
            order.forEach(function (id) {
                var key = normalize(id);
                if (present[key] && !seen[key]) {
                    seen[key] = true;
                    kept.push(id);
                }
            });
            ids.forEach(function (id) {
                var key = normalize(id);
                if (!seen[key]) {
                    seen[key] = true;
                    kept.push(id);
                }
            });
            var changed = kept.length !== order.length || kept.some(function (id, i) { return normalize(id) !== normalize(order[i]); });
            return { order: kept, changed: changed };
        },
        // moveId: the order with one playlist moved: where is 'front', 'back' or a 0-based index. Unknown ids leave the list as it is.
        moveId: function (order, id, where) {
            var from = order.findIndex(function (entry) { return normalize(entry) === normalize(id); });
            if (from < 0) {
                return order.slice();
            }
            var to = where === 'front' ? 0 : where === 'back' ? order.length - 1 : Math.max(0, Math.min(order.length - 1, where));
            return core.moveInList(order, from, to);
        },
        // slotToIndex: the index a card has after it is let go in the gap slot (0 = before the first card, count = after the last).
        slotToIndex: function (from, slot) {
            return slot > from ? slot - 1 : slot;
        },
        // nearestSlot: the gap of a grid of cards (rects in reading order) closest to the pointer: before the card under or nearest
        // to it when the pointer is in its left half, after it otherwise.
        nearestSlot: function (rects, x, y) {
            if (!rects.length) {
                return 0;
            }
            var best = 0;
            var bestDistance = Infinity;
            rects.forEach(function (r, i) {
                var dx = x < r.left ? r.left - x : (x > r.right ? x - r.right : 0);
                var dy = y < r.top ? r.top - y : (y > r.bottom ? y - r.bottom : 0);
                var distance = dx * dx + dy * dy;
                if (distance < bestDistance) {
                    bestDistance = distance;
                    best = i;
                }
            });
            return x < (rects[best].left + rects[best].right) / 2 ? best : best + 1;
        },
        // viewKey: the cards of a page as one text (the ids without dashes, sorted), to tell which view belongs to the cards shown.
        viewKey: function (ids) {
            return (ids || []).map(function (id) { return String(id).replace(/-/g, '').toLowerCase(); }).sort().join(',');
        },
        // rememberView: the list of the views seen (newest first, at most max) with this one in front; an older view of the same cards goes.
        rememberView: function (seen, view, max) {
            view.key = core.viewKey(view.ids);
            return [view].concat((seen || []).filter(function (entry) { return entry.key !== view.key; })).slice(0, max || 8);
        },
        // viewForCards: the remembered view of exactly the cards shown, or null.
        viewForCards: function (seen, shownIds) {
            var key = core.viewKey(shownIds);
            return (seen || []).filter(function (entry) { return entry.key === key; })[0] || null;
        },
        // positionText: the number on a card in the edit mode. Unfiltered: place on the page (start is the page's first place). Filtered:
        // the place in the whole order, empty when the playlist is not in it.
        positionText: function (view, order, id) {
            var norm = function (value) { return String(value).replace(/-/g, '').toLowerCase(); };
            var target = norm(id);
            var list = view.filtered ? order : view.ids;
            var place = list.findIndex(function (entry) { return norm(entry) === target; });
            if (place < 0) {
                return '';
            }
            return String((view.filtered ? 0 : view.start) + place + 1);
        },
        // Query parameters that mean the stock page shows only some of the playlists (filter, search, letter picker).
        FILTER_PARAMS: ['filters', 'isfavorite', 'isplayed', 'isliked', 'isdisliked', 'searchterm', 'namestartswith', 'namelessthan',
            'namestartswithorgreater', 'genres', 'years', 'tags', 'ids', 'officialratings', 'studioids', 'artistids'],
        // planPlaylistsQuery: what to do with the request the Playlists page sends for its cards (GET .../Items with a parent folder,
        // no type filter). hash is the page's address. Returns null for any other request. Otherwise { url, start, limit, filtered }:
        // the same request for all playlists (the page is cut out of the custom order afterwards), whether it is filtered, and the
        // page the stock page asked for.
        planPlaylistsQuery: function (url, hash, base) {
            if (!/^#\/playlists(\?|$)/.test(hash || '')) {
                return null;
            }
            var parsed;
            try {
                parsed = new URL(url, base || 'http://localhost/');
            } catch (error) {
                return null;
            }
            if (!/\/Items\/?$/.test(parsed.pathname)) {
                return null;
            }
            var names = [];
            parsed.searchParams.forEach(function (value, key) { names.push(key.toLowerCase()); });
            if (names.indexOf('parentid') < 0 || names.indexOf('includeitemtypes') >= 0) {
                return null;
            }
            var filtered = false;
            parsed.searchParams.forEach(function (value, key) {
                if (core.FILTER_PARAMS.indexOf(key.toLowerCase()) >= 0 && String(value).trim() !== '') {
                    filtered = true;
                }
            });
            var start = 0;
            var limit = 0;
            Array.from(parsed.searchParams.keys()).forEach(function (key) {
                var lower = key.toLowerCase();
                if (lower === 'startindex') {
                    start = parseInt(parsed.searchParams.get(key), 10) || 0;
                    parsed.searchParams.delete(key);
                } else if (lower === 'limit') {
                    limit = parseInt(parsed.searchParams.get(key), 10) || 0;
                    parsed.searchParams.delete(key);
                }
            });
            // The creation date is asked for as well: playlists that are new in the order go to the end oldest first (see creationOrder).
            // (the page sends "fields" more than once, so a further one is appended; nothing is replaced)
            var hasCreated = false;
            parsed.searchParams.forEach(function (value, key) {
                if (key.toLowerCase() === 'fields' && /(^|,)DateCreated(,|$)/i.test(value)) { hasCreated = true; }
            });
            if (!hasCreated) {
                parsed.searchParams.append('Fields', 'DateCreated');
            }
            var out = String(url).split('?')[0] + parsed.search;
            return { url: out, start: start, limit: limit, filtered: filtered };
        },
        // applyPlaylistsOrder: the answer of the rewritten request ({ Items, TotalRecordCount }) cut to the page the stock page asked
        // for, in the custom order when enabled (else in the order the server sent). Result: { data, ids, all } with the ids of the
        // page and of all playlists in the order shown.
        applyPlaylistsOrder: function (data, plan, enabled, order) {
            var items = (data && data.Items) || [];
            var ordered = enabled ? core.orderItems(items, order) : items;
            // The remembered page lies behind the end (many playlists were deleted): the stock page would show "Nothing here" while the
            // counter reports playlists. The first page is shown instead.
            if (plan.start > 0 && ordered.length > 0 && plan.start >= ordered.length) {
                plan.start = 0;
            }
            var page = plan.limit > 0 ? ordered.slice(plan.start, plan.start + plan.limit) : ordered.slice(plan.start);
            var copy = {};
            Object.keys(data || {}).forEach(function (key) { copy[key] = data[key]; });
            copy.Items = page;
            copy.StartIndex = plan.start;
            return { data: copy, ids: page.map(function (item) { return item.Id; }), all: ordered.map(function (item) { return item.Id; }) };
        },
        historyClickAction: function (flags) {
            if (flags.link) {
                return 'link';
            }
            if (flags.playlistButton) {
                return 'playlists';
            }
            if (flags.moreButton) {
                return 'more';
            }
            if (flags.otherButton || !flags.row) {
                return 'none';
            }
            return 'play';
        },
        // historyPlan: the steps of an action on a track of the history. 'next' puts the song right behind the running one as a
        // new entry and changes nothing else; 'replay' does the same and then skips to it. Without a running track
        // there is nothing to insert behind: the song is played on its own. Never a step that addresses an entry of
        // the queue that already exists (the stock queue click does: it sends the whole queue with a start index).
        historyPlan: function (action, running) {
            if (!running) {
                return ['playNow'];
            }
            return action === 'next' ? ['playNext'] : ['playNext', 'nextTrack'];
        },
        // repeatedClick: a second action on the same track with the same action within ms of the first one is a double click or a
        // second click on the same row, not a second wish: it counts as the first. last: { id, action, at } of the earlier action.
        repeatedClick: function (last, id, action, now, ms) {
            return !!last && last.action === action && normalize(last.id) === normalize(id) && now - last.at < ms;
        },
        // sessionCommand: the request that controls the player of another device (the web client's own request for a remote
        // session), for the steps above. PlayNext and PlayNow carry the item ids; PlayNow without StartIndex.
        sessionCommand: function (sessionId, step, itemId) {
            var base = 'Sessions/' + encodeURIComponent(sessionId) + '/Playing';
            if (step === 'nextTrack') {
                return { method: 'POST', path: base + '/NextTrack', query: {} };
            }
            return { method: 'POST', path: base, query: { playCommand: step === 'playNow' ? 'PlayNow' : 'PlayNext', itemIds: itemId } };
        },
        // replayRemote: "play next" on a player of another device, and for 'replay' the skip to it. The server cannot confirm the insert
        // (it learns a session's queue only at the next song change), and the app takes the two commands one after the other, so:
        // send play next, wait opts.delay, send the skip, then check that the session reports the requested track as running
        // within opts.timeout (polled every opts.step). io: { playNext(), nextTrack(), runningId(), wait(ms) } (promises, runningId
        // sync). Result: 'queued' (action 'next'), 'playing' (the session reports the track), 'notSwitched' (skipped, but the
        // session did not report the track in time).
        replayRemote: function (io, itemId, action, opts) {
            return io.playNext().then(function () {
                if (action === 'next') {
                    return 'queued';
                }
                return io.wait(opts.delay).then(function () { return io.nextTrack(); }).then(function () {
                    var waited = 0;
                    var poll = function () {
                        var running = io.runningId();
                        if (running && normalize(running) === normalize(itemId)) {
                            return 'playing';
                        }
                        if (waited >= opts.timeout) {
                            return 'notSwitched';
                        }
                        return io.wait(opts.step).then(function () {
                            waited += opts.step;
                            return poll();
                        });
                    };
                    return poll();
                });
            });
        },
        // makeSerial: runs tasks (functions returning a promise) one after the other, also when one fails.
        makeSerial: function () {
            var tail = Promise.resolve();
            return function (task) {
                var result = tail.then(task, task);
                tail = result.then(function () { }, function () { });
                return result;
            };
        },
        // runningRow: which row of the stock "Up next" list is the running track, for a player on another device. The list and its
        // playing marker come from the queue that device reported, and Jellyfin takes that queue only from stop reports, so it can
        // be older than the session's current entry. rows: [{ itemId, entryId }]; state: { entryId, itemId } of the session; marked:
        // index of the row the stock page marks (-1 none). Result: { index, stale }.
        //   - The session reports its running entry (every entry has an id of its own): the row with that id is the running
        //     one. When no row has it, the list is stale (an entry was inserted or the queue replaced since the last report):
        //     nothing may be derived from it (index -1, stale true).
        //   - Without an entry id (a device that reports none) the running track's id decides: the first row of that track at or
        //     after the marked row (a track that is in the queue twice must not pull the list back to its earlier entry); a track
        //     found only before the marked row is a new entry that the list does not have yet, so the marked row stays.
        //   - Otherwise the marked row.
        // pending: what this page itself did to the device and the device has not reported yet: [{ itemId, index }], newest first.
        // index is the row that ran when it was done (the new entry sits right behind it, or the clicked row for a jump).
        // The session reports its running entry with an id the list does not have yet; when its track is a pending one, that
        // is the answer: the running position is index (the rows up to it are over, the rows behind it come next).
        // guess: the list has been stale for a while (Jellyfin 12.4 refreshes a session's queue only from playback-stopped reports, so
        // after a change without a song change it stays old for a whole song or longer): the track id then decides, but only when
        // exactly one row has that track (a track that is in the list twice cannot be told apart: the list stays stale).
        // The result then says uncertain: true.
        runningRow: function (rows, state, marked, guess, pending) {
            var i;
            if (state && state.entryId) {
                for (i = 0; i < rows.length; i++) {
                    if (rows[i].entryId === state.entryId) {
                        return { index: i, stale: false };
                    }
                }
                var want = state.itemId ? normalize(state.itemId) : '';
                var known = (pending || []).filter(function (entry) { return want && normalize(entry.itemId) === want; })[0];
                if (known) {
                    return { index: known.index, stale: false, predicted: true };
                }
                if (!guess) {
                    return { index: -1, stale: true };
                }
                var byItem = -1;
                var matches = 0;
                for (i = 0; want && i < rows.length; i++) {
                    if (normalize(rows[i].itemId) === want) {
                        byItem = i;
                        matches++;
                    }
                }
                if (matches === 1) {
                    return { index: byItem, stale: false, uncertain: true };
                }
                return { index: -1, stale: true };
            }
            if (state && state.itemId) {
                var wanted = normalize(state.itemId);
                for (i = Math.max(0, marked); i < rows.length; i++) {
                    if (normalize(rows[i].itemId) === wanted) {
                        return { index: i, stale: false };
                    }
                }
            }
            return { index: marked, stale: false };
        },
        // sessionQueue: the queue of a session as the server reports it (GET /Sessions): the entries with Id and PlaylistItemId.
        sessionQueue: function (session) {
            return ((session && session.NowPlayingQueue) || []).filter(function (entry) { return entry && entry.PlaylistItemId; });
        },
        // queueDetails: the entries of the session's queue (Id, PlaylistItemId) with the details of their tracks (name, artists, ...)
        // taken from items by TRACK id, never by entry id: the web client's remote player fetches its items by track id, so a
        // track that is in the queue twice comes back once, and it pairs the answer with the entries by position (the entry ids
        // then belong to the wrong tracks and the last entries are missing). Each entry keeps its own PlaylistItemId.
        // Result: { list, missing } (missing: an entry whose track has no details in items; that entry is left as the session has it).
        queueDetails: function (queue, items) {
            var byTrack = {};
            (items || []).forEach(function (item) {
                if (item && item.Id && !byTrack[normalize(item.Id)]) {
                    byTrack[normalize(item.Id)] = item;
                }
            });
            var missing = false;
            var list = queue.map(function (entry) {
                var detail = byTrack[normalize(entry.Id)];
                if (!detail) {
                    missing = true;
                    return entry;
                }
                return Object.assign({}, detail, { PlaylistItemId: entry.PlaylistItemId });
            });
            return { list: list, missing: missing };
        },
        // listMatches: the list of items has the queue's entries one for one (same entry id and track at every place).
        listMatches: function (items, queue) {
            return (items || []).length === queue.length && queue.every(function (entry, i) {
                return items[i].PlaylistItemId === entry.PlaylistItemId && normalize(items[i].Id) === normalize(entry.Id);
            });
        },
        // jumpCommand: a click on an entry of the queue. The queue is sent exactly as the session reports it (every entry, in order,
        // nothing left out) and the start index is the clicked entry's place in it: a player that takes the list as its queue
        // (the web client) keeps all of its entries, and one that takes it as a window of its own queue (the TV app) finds its
        // place. null when the queue does not have the entry.
        jumpCommand: function (session, entryId) {
            var queue = core.sessionQueue(session);
            var index = -1;
            queue.forEach(function (entry, i) {
                if (index < 0 && entry.PlaylistItemId === entryId) {
                    index = i;
                }
            });
            if (index < 0) {
                return null;
            }
            return { itemIds: queue.map(function (entry) { return entry.Id; }), startIndex: index, itemId: queue[index].Id };
        },
        // hasDuplicates: a track is in the queue more than once (by track id).
        hasDuplicates: function (queue) {
            var seen = {};
            return queue.some(function (entry) {
                var key = normalize(entry.Id);
                var twice = !!seen[key];
                seen[key] = true;
                return twice;
            });
        },
        // jumpPlan: what a click on an entry of the queue sends. Never anything that rests on a queue the session has not confirmed:
        // the running entry must be in the queue the server holds (a device that started something new reports its queue only when a
        // song ends; until then the server's queue is the old one) - otherwise null.
        //   playNow  the queue as it is with the start index (core.jumpCommand): for a device that takes the list as its queue, and for
        //            one that reads it as a window of its own queue (windowClients, matched case-insensitively on the session's client
        //            name).
        //   steps    a device that is not one of the window clients and has a track in its queue twice cannot take a PlayNow (the web
        //            client fetches its items by track id and pairs them by position: it does not jump, or it loses the duplicates). The
        //            jump is "next track" once per entry in between (entries: the entry ids to arrive at, in order), at most maxSteps.
        //   blocked  the same case, but the entry is further away than maxSteps (or not ahead of the running one).
        jumpPlan: function (session, entryId, opts) {
            var command = core.jumpCommand(session, entryId);
            if (!command) {
                return null;
            }
            var running = core.remoteQueueIndex(session);
            if (session && session.NowPlayingItem && running < 0) {
                return { kind: 'unconfirmed' };
            }
            var queue = core.sessionQueue(session);
            var client = String((session && session.Client) || '').toLowerCase();
            var window_ = ((opts && opts.windowClients) || []).some(function (name) { return String(name).toLowerCase() === client; });
            if (window_ || !core.hasDuplicates(queue)) {
                return { kind: 'playNow', command: command };
            }
            var steps = command.startIndex - running;
            if (running < 0 || steps < 1 || steps > ((opts && opts.maxSteps) || 0)) {
                return { kind: 'blocked' };
            }
            return {
                kind: 'steps', steps: steps, itemId: command.itemId,
                entries: queue.slice(running + 1, command.startIndex + 1).map(function (entry) { return entry.PlaylistItemId; })
            };
        },
        // stepJump: "next track" once per entry, each one only after the session reports the previous one as running (a device that
        // takes commands while it loads a track drops some). io: { nextTrack(), runningEntry(), wait(ms) } (promises, runningEntry
        // sync). Result: { done, ok }: ok when the last entry runs; otherwise done entries were reached and the next one did not
        // arrive within opts.timeout (polled every opts.step), or another entry than the expected one runs.
        stepJump: function (io, entries, opts) {
            var done = 0;
            function next() {
                if (done >= entries.length) {
                    return Promise.resolve({ done: done, ok: true });
                }
                var previous = io.runningEntry();
                return io.nextTrack().then(function () {
                    var waited = 0;
                    var poll = function () {
                        var now = io.runningEntry();
                        if (now === entries[done]) {
                            done++;
                            return next();
                        }
                        if (now !== previous || waited >= opts.timeout) {
                            return { done: done, ok: false };
                        }
                        return io.wait(opts.step).then(function () {
                            waited += opts.step;
                            return poll();
                        });
                    };
                    return poll();
                });
            }
            return next();
        },
        // parsePlayNow: the request of a page that starts something on another device: POST Sessions/<id>/Playing?playCommand=PlayNow&
        // itemIds=...&startIndex=... -> { sessionId, itemIds, startIndex }, else null.
        parsePlayNow: function (method, url) {
            if (String(method).toUpperCase() !== 'POST' || !url) {
                return null;
            }
            var match = /\/Sessions\/([^/?]+)\/Playing\?(.*)$/i.exec(String(url));
            if (!match) {
                return null;
            }
            var query = {};
            match[2].split('&').forEach(function (pair) {
                var at = pair.indexOf('=');
                if (at > 0) {
                    try {
                        query[pair.slice(0, at).toLowerCase()] = decodeURIComponent(pair.slice(at + 1));
                    } catch (error) {
                        query[pair.slice(0, at).toLowerCase()] = pair.slice(at + 1);
                    }
                }
            });
            if (String(query.playcommand || '').toLowerCase() !== 'playnow' || !query.itemids) {
                return null;
            }
            var start = parseInt(query.startindex, 10);
            return { sessionId: decodeURIComponent(match[1]), itemIds: query.itemids.split(',').filter(Boolean), startIndex: start > 0 ? start : 0 };
        },
        // sentView: the queue of a device that this page started (a PlayNow it sent) while the device has not reported its queue:
        // where the running track is in the list that was sent (the one entry of that track at or behind the start index) and what
        // comes after it. state: { itemId } of the session. null when the running track is not in the sent list or cannot be told apart
        // (the device then runs something else, or the list has the track twice).
        //   With the session's entry id (state.entryId) the list is followed by entry: the first new entry (not the one that ran when the
        //   list was sent, sent.before) must be the track at the start index, and every later new entry the next place with its
        //   track behind the last one (a skip may pass places). Any other new entry (the device started something of its own, even
        //   with the same first track) ends the view for good (sent.dead). Entries already seen keep their place.
        sentView: function (sent, state) {
            if (!sent || !state || !state.itemId) {
                return null;
            }
            var want = normalize(state.itemId);
            if (state.entryId) {
                if (sent.dead) {
                    return null;
                }
                sent.seen = sent.seen || {};
                var place = sent.seen[state.entryId];
                if (place === undefined) {
                    if (state.entryId === sent.before) {
                        return null;        // the device still runs what it ran before the list was sent
                    }
                    var from = sent.last === undefined ? sent.startIndex : sent.last + 1;
                    place = -1;
                    for (var at = from; at < sent.itemIds.length; at++) {
                        if (normalize(sent.itemIds[at]) === want) {
                            place = at;
                            break;
                        }
                        if (sent.last === undefined) {
                            break;          // the first entry must be the start index
                        }
                    }
                    if (place < 0) {
                        sent.dead = true;
                        return null;
                    }
                    sent.seen[state.entryId] = place;
                    sent.last = place;
                }
                return { index: place, ids: sent.itemIds.slice(place + 1) };
            }
            var found = -1;
            var count = 0;
            sent.itemIds.forEach(function (id, i) {
                if (i >= sent.startIndex && normalize(id) === want) {
                    found = i;
                    count++;
                }
            });
            return count === 1 ? { index: found, ids: sent.itemIds.slice(found + 1) } : null;
        },
        // rowTimes: the usable times (positive numbers) of a list of rows.
        rowTimes: function (times) {
            return times.filter(function (at) { return at > 0; });
        },
        // byTimeDescending: entries { at, index } newest first; equal times keep their order (index).
        byTimeDescending: function (entries) {
            return entries.slice().sort(function (a, b) { return b.at - a.at || a.index - b.index; });
        },
        // queuedOrder: the tracks this page queued with "Play next" behind the running one, as they are shown: each new one went right
        // behind the running track, so the newest is first and none is missing. pending: newest first (as remotePending is kept).
        queuedOrder: function (rows) {
            return rows.slice();
        },
        // formatMinutes: a length the way the stock header writes it: whole minutes ("1m", "1h 5m"), at least 1 minute.
        formatMinutes: function (ticks) {
            var minutes = Math.max(1, Math.round(ticks / 600000000));
            return minutes >= 60 ? Math.floor(minutes / 60) + 'h ' + (minutes % 60) + 'm' : minutes + 'm';
        },
        // sheetTop: where a popup of the given height starts so that it stays inside a window of windowHeight (margin to the edges).
        sheetTop: function (top, height, windowHeight, margin) {
            return Math.max(margin, Math.min(top, windowHeight - margin - Math.min(height, windowHeight - 2 * margin)));
        },
        // jumpLocked: whether a click on a row of "Up next" is held back: while a jump runs (until the device reports the new track, at most
        // lockMs) and for a short moment after that, while the list follows.
        jumpLocked: function (jump, settleUntil, now, lockMs) {
            return !!(jump && now - jump.at < lockMs) || now < (settleUntil || 0);
        },
        // jumpWindow: the command as it is when it fits max ids; otherwise the window of max entries around the clicked one.
        jumpWindow: function (command, max) {
            if (command.itemIds.length <= max) {
                return command;
            }
            var from = Math.max(0, Math.min(command.startIndex - Math.floor(max / 2), command.itemIds.length - max));
            return { itemIds: command.itemIds.slice(from, from + max), startIndex: command.startIndex - from, itemId: command.itemId };
        },
        // remoteQueueIndex: the running entry in the session's own queue: its entry id, else the track of the running item (the
        // first entry of that track at or after from). -1 when the session has no queue or no running entry.
        remoteQueueIndex: function (session) {
            var queue = core.sessionQueue(session);
            var entryId = session ? session.PlaylistItemId : null;
            var running = session && session.NowPlayingItem ? normalize(session.NowPlayingItem.Id) : '';
            for (var i = 0; i < queue.length; i++) {
                if (entryId ? queue[i].PlaylistItemId === entryId : (running && normalize(queue[i].Id) === running)) {
                    return i;
                }
            }
            return -1;
        },
        // pendingUpdate: the tracks this page queued on a device that the device has not reported yet. pending: [{ itemId, index, known,
        // shown }] (known: the entry ids of the session's queue at that time). session: the session now. Result: { rows, pending }:
        // rows are the pending tracks to show as queued behind the running one (newest first; a track that already runs is not a
        // row), pending the ones that are still waiting. A pending track is over when the session's queue has an entry of that
        // track that was not there before (the device reported), or when another track has run since it started.
        pendingUpdate: function (pending, session) {
            var queue = core.sessionQueue(session);
            var runningItem = session && session.NowPlayingItem ? normalize(session.NowPlayingItem.Id) : '';
            var rows = [];
            var left = pending.filter(function (entry) {
                var reported = queue.some(function (q) { return normalize(q.Id) === normalize(entry.itemId) && entry.known.indexOf(q.PlaylistItemId) < 0; });
                if (reported) {
                    return false;
                }
                if (runningItem === normalize(entry.itemId)) {
                    entry.ran = true;
                    return true;
                }
                return !entry.ran;
            });
            left.forEach(function (entry) {
                if (!entry.ran && !entry.silent) {
                    rows.push(entry);
                }
            });
            return { rows: rows, pending: left };
        },
        // Which field a failed save step belongs to: the image upload (any 400 is the file), the description (only a 400 whose
        // text names the limit), else 'other' (shown as a general error). The description limit is read from the text.
        saveFailure: function (step, error) {
            if (!error || error.status !== 400) {
                return { field: 'other' };
            }
            if (step === 'image') {
                return { field: 'image' };
            }
            var found = step === 'description' ? /(\d+) characters/.exec(error.body || '') : null;
            return found ? { field: 'description', limit: Number(found[1]) } : { field: 'other' };
        },
        staleEntries: function (queue, current, entryIds, playlistIds, includeCurrent, skipTracks, keepEntry) {
            var inList = {};
            playlistIds.forEach(function (id) { inList[normalize(id)] = true; });
            var skip = {};
            (skipTracks || []).forEach(function (id) { skip[normalize(id)] = true; });
            return queue.filter(function (entry, index) {
                return (index > current || (includeCurrent === true && index === current))
                    && entryIds.indexOf(entry.PlaylistItemId) >= 0 && entry.PlaylistItemId !== keepEntry
                    && (!inList[normalize(entry.Id)] || skip[normalize(entry.Id)]);
            });
        }
    };

    function normalize(id) {
        return String(id || '').replace(/-/g, '').toLowerCase();
    }

    if (typeof module === 'object' && module && module.exports) {
        module.exports = core;
        return;
    }

    if (window.__playlistToolkit) {
        return;
    }

    var LOG = '[PlaylistToolkit]';
    var SCRIPT_VERSION = '__PT_VERSION__'; // replaced by the server with the plugin version it serves
    var originalFetch = window.fetch.bind(window);

    // ------------------------------------------------------------------ texts

    var STRINGS = {
        en: {
            colTitle: 'Title', colArtist: 'Artist', colAlbum: 'Album', colDuration: 'Duration',
            sortTitleAsc: 'Title (A–Z)', sortTitleDesc: 'Title (Z–A)', sortArtistAsc: 'Artist (A–Z)', sortArtistDesc: 'Artist (Z–A)',
            sortAlbumAsc: 'Album (A–Z)', sortAlbumDesc: 'Album (Z–A)', sortDurationAsc: 'Duration (shortest first)', sortDurationDesc: 'Duration (longest first)',
            sortKeepLine: 'Keep this order makes this sort the playlist\'s own order. Drag and drop: take off the sort and clear the filter.', sortViewOther: 'The table shows another sort for now.',
            sortKeep: 'Keep this order', sortKeepHint: 'Keep this playlist sorted by the column you chose', sortKeepTitle: 'Keep this order?',
            sortKeepIntro: 'Keep "{0}" sorted by {1}? The current order of {2} tracks is replaced, and new tracks are sorted in.', sortKeepGo: 'Keep sorted',
            sortDone: 'Sorted by {0}', sortUndo: 'Undo', sortUndone: 'The order from before is back', sortAlways: 'Always sorted by {0}', sortNoDrag: 'Drag and drop and "Move …" are off while the playlist sorts itself.',
            sortStop: 'Stop sorting', sortStopped: 'Sorting stopped. The order stays as it is.', sortFailed: 'The playlist could not be sorted.',
            smartShuffle: 'Smart shuffle', smartShuffleHint: 'Shuffle without the same artist twice in a row; recently played tracks come last',
            filter: 'Filter this playlist', filterShort: 'Filter', tracks: '{0} tracks', tracksOne: '{0} track', tracksFiltered: '{0} of {1} {1:track|tracks}',
            more: 'More for this playlist', rowMore: 'Options for "{0}"', editDetails: 'Image and description', shareUsers: 'Share with users…', exportM3u: 'Export as M3U',
            importM3u: 'Import M3U', classicView: 'Classic list view', tableView: 'Table view',
            classicHint: 'Classic list (drag and drop, full context menu).',
            playFromHere: 'Play from here', playNext: 'Play next', addToQueue: 'Add to queue', openAlbum: 'Go to album',
            remove: 'Remove from playlist', moveTop: 'Move to top', moveUp: 'Move up', moveDown: 'Move down', moveBottom: 'Move to bottom', adminHidden: 'Jellyfin hides this playlist from administrators. This is the plugin\'s administrator view of it.', saving: 'Saving …', moreSettings: 'More settings', moreSettingsHint: 'Image, description, badge colours and sharing of this playlist:', badgeMenu: 'Badge colours', badgeTitle: 'Badge colours', badgeIntro: 'The number on the playlist card: colour of the badge and of the number.', badgeColor: 'Badge colour', badgeText: 'Number colour', badgeAuto: 'Automatic (black or white)', badgeHex: 'Colour code #RRGGBB', badgeHexInvalid: 'Please enter a colour like #1E88E5.', badgeSuggest: 'Suggest from cover', badgeNoCover: 'This playlist has no cover to take a colour from.', badgeReset: 'Reset to default', badgeContrast: 'Contrast {0}:1', badgeContrastLow: 'Contrast {0}:1 – hard to read (at least 4.5:1 is recommended)', badgeSaved: 'Badge colours saved', badgeDefault: 'Default (blue)', moveTo: 'Move to position…', moveToTitle: 'Move to position', moveToIntro: '"{0}": position from 1 to {1}', moveToGo: 'Move', dragHandle: 'Drag to move', moveToInvalid: 'Please enter a whole number from 1 to {0}.', moveToDone: '"{0}" is now at position {1}', dropTo: '→ {0}', reorderHintShort: 'Drag and drop: take off the sort and clear the filter.', reorderHint: 'Drag and drop needs the playlist order: take off the sort (click the column header until # is back) and clear the filter.',
            orderCustom: 'Custom order', orderEdit: 'Edit order', orderDone: 'Finish editing the order',
            orderEditHint: 'Drag the cards to a new place (by the handle at the top left; with a mouse anywhere on a card). Press the button again when you are done.',
            orderFiltered: 'Clear the filter and the letter picker to change the order.',
            orderMoveFront: 'Move to front', orderMoveBack: 'Move to back', orderMoveTo: 'Move to position…', orderSaveFailed: 'The order could not be saved.',
            queued: '{0} {0:track|tracks} queued', mixFollows: '{0} {0:song|songs} of the mix follow', mixNothing: 'The mix brought no other songs. The queue stays as it was.', mixFailed: 'The mix could not be loaded. The queue stays as it was.', queuedTruncated: '{0} {0:track|tracks} queued (queue limit; {1} more left out)',
            noSession: 'Playback could not be started: this browser has no live connection to the server. Reload the page and try again.',
            failed: 'That did not work ({0}).', empty: 'This playlist is empty.', noMatch: 'No track matches the filter.',
            save: 'Save', cancel: 'Cancel', close: 'Close',
            image: 'Image', chooseImage: 'Choose image', removeImage: 'Remove image', imageHint: 'JPEG, PNG, WebP or GIF, at most {0} MB.',
            imageTooBig: 'The image is larger than {0} MB.', unavailable: 'This item does not exist, or you are not allowed to see it.', publicLocked: 'Only the owner and administrators can change public access.', descTooLong: 'The description is too long: at most {0} characters are allowed, this one has {1}.', imageType: 'This file type is not supported.', imageInvalid: 'This file is not a valid image. Choose a JPEG, PNG, WebP or GIF file.',
            description: 'Description', saved: 'Saved', owner: 'Owner: {0}',
            shareTitle: 'Share "{0}"', sharePublic: 'Visible to all users (listen only)', shareNone: 'No access', shareListen: 'Can listen', shareEdit: 'Can edit',
            shareHint: 'Users with "Can edit" may add, remove and reorder tracks.', noUsers: 'There are no other users.',
            dupTitle: 'Already in "{0}"', dupIntro: '{0} of {1} {1:track is|tracks are} already in this playlist. Tick {0:it|the ones you want} to add {0:it|them} anyway.',
            dupExact: 'already in the playlist', dupSimilar: 'same song from another album ({0})',
            dupAdd: 'Add', dupAddAll: 'Add all', dupNothing: 'Nothing was added.', dupAdded: '{0} added, {1} skipped',
            importTitle: 'Import M3U', importFile: 'M3U file', importNew: 'Create a new playlist', importAppend: 'Append to "{0}"', importName: 'Name of the new playlist',
            importRun: 'Import', importResult: '{0} of {1} entries were found in the library.', importUnmatched: 'Not found:', importNone: 'No entry was found in the library; nothing was created.',
            open: 'Open playlist',
            endless: 'Endless', endlessHint: 'When the smart shuffle order is through, shuffle again and keep playing',
            reshuffled: 'Shuffled again, {0} more {0:track|tracks} queued',
            allPlaylists: 'All playlists (admin)', adminFilter: 'Filter by name or owner', adminNone: 'No playlist found.',
            adminNoTable: 'The tracks are not listed here: this is a video playlist, or the track table is switched off in the settings. Image, description and sharing are in the … menu.',
            back: 'Back to the list', noOwner: 'no owner', visPrivate: 'private', visShared: 'shared ({0})', visPublic: 'public',
            autoHintFavorites: 'Filled automatically from your favourites. Remove a song with its heart.',
            autoHintDislikes: 'Filled automatically from your dislikes. Remove a song by taking back its dislike.',
            removeFavorite: 'Remove from favourites', removeDislike: 'Remove dislike', autoOwner: 'automatic ({0})',
            articlesOn: 'Articles behind artist names: on', articlesOff: 'Articles behind artist names: off', queueHistory: 'Recently played', queueHistoryEmpty: 'Nothing played yet.', queueNextEmpty: 'The queue is empty.', updateNotice: 'Playlist Toolkit {0} was installed on the server. This page still runs an older version. Reloading stops the music in this tab.', updateReload: 'Reload', updateLater: 'Later', queueReplay: 'Replay now', queuePlayNext: 'Play next', queueMore: 'More actions for "{0}"', queueNextDone: 'Plays next: "{0}"', queueUpdating: 'waiting for the device to report its queue', queueNotCurrent: 'The device has not confirmed this list yet, so nothing is sent from it. It reports its queue when a song ends.', queueJumpDuplicate: 'A song is in this device\'s queue twice, so it cannot jump from here. Click an entry up to {0} ahead, or use Play next.', queueUncertain: 'may be out of date', queueStarting: 'starting …', queueNotSwitched: 'Queued next: "{0}". The device did not switch to it.', queueQueued: 'queued', queueJumpFailed: 'The jump did not work: the device\'s queue has changed. Wait a moment and try again.', queueJumpUnconfirmed: 'The device has not reported its queue since the last change here, so this entry cannot be jumped to yet. It works again after the next song change.', sent: '{0} {0:track|tracks} sent to the device', endlessRemote: 'Endless only runs while this browser plays itself. On another device the list ends after these songs.', queueAddToPlaylist: 'Add "{0}" to a playlist', queueLoading: 'Loading …', queueNext: 'Up next', queuePlayNow: 'Replay now: right after the running track (click)', queuePlaying: 'Playing "{0}"', colFavorite: 'Favourite', addFavorite: 'Add to favourites', colDislike: 'Dislike', addDislike: 'Dislike (skipped for you, stays in the playlist)',
            smartShuffleOn: 'Smart shuffle on', smartShuffleOnHint: 'The running queue is a smart shuffle of this playlist. A click on a track starts it and shuffles the rest.',
            queueButton: 'Queue', queueHint: 'Show what plays next and what was just played',
            heartPlaylistNote: 'This heart marks the playlist itself. Songs are not added to "Favoriten": use the heart in the song rows.',
            addToPlaylist: 'Add to playlist', plTitle: 'Playlists', plIntro: 'Tick the playlists "{0}" should be in. Nothing changes until you confirm.',
            plSimilar: 'same song from another album ({0})', plCount: '{0} {0:track|tracks}', plOwner: 'by {0}', plNone: 'You have no playlist you can edit.',
            plNew: 'New playlist with this song', plNewName: 'Name of the new playlist', plConfirm: 'Confirm',
            plDone: '{0} added, {1} removed', plNoChange: 'Nothing changed.', plSomeFailed: '{0} playlists could not be changed.'
        },
        de: {
            colTitle: 'Titel', colArtist: 'Interpret', colAlbum: 'Album', colDuration: 'Dauer',
            sortTitleAsc: 'Titel (A–Z)', sortTitleDesc: 'Titel (Z–A)', sortArtistAsc: 'Interpret (A–Z)', sortArtistDesc: 'Interpret (Z–A)',
            sortAlbumAsc: 'Album (A–Z)', sortAlbumDesc: 'Album (Z–A)', sortDurationAsc: 'Dauer (kürzeste zuerst)', sortDurationDesc: 'Dauer (längste zuerst)',
            sortKeepLine: '„Reihenfolge behalten“ macht diese Sortierung zur Reihenfolge der Playlist. Verschieben per Ziehen: Sortierung aufheben und Filter leeren.', sortViewOther: 'Die Tabelle zeigt vorerst eine andere Sortierung.',
            sortKeep: 'Reihenfolge behalten', sortKeepHint: 'Diese Playlist dauerhaft nach der gewählten Spalte sortiert halten', sortKeepTitle: 'Reihenfolge behalten?',
            sortKeepIntro: '„{0}“ dauerhaft nach {1} sortiert halten? Die jetzige Reihenfolge der {2} Titel wird ersetzt, neue Titel werden einsortiert.', sortKeepGo: 'Sortiert halten',
            sortDone: 'Sortiert nach {0}', sortUndo: 'Rückgängig', sortUndone: 'Die Reihenfolge von vorher ist wieder da', sortAlways: 'Immer sortiert nach {0}', sortNoDrag: 'Ziehen und „Verschieben …“ sind aus, solange die Playlist sich selbst sortiert.',
            sortStop: 'Sortierung beenden', sortStopped: 'Sortierung beendet. Die Reihenfolge bleibt, wie sie ist.', sortFailed: 'Die Playlist ließ sich nicht sortieren.',
            smartShuffle: 'Smart Shuffle', smartShuffleHint: 'Zufallswiedergabe ohne denselben Interpreten zweimal hintereinander; kürzlich Gehörtes kommt zuletzt',
            filter: 'In dieser Playlist filtern', filterShort: 'Filtern', tracks: '{0} Titel', tracksOne: '{0} Titel', tracksFiltered: '{0} von {1} {1:Titel|Titeln}',
            more: 'Mehr zu dieser Playlist', rowMore: 'Optionen für „{0}“', editDetails: 'Bild und Beschreibung', shareUsers: 'Mit Nutzern teilen…', exportM3u: 'Als M3U exportieren',
            importM3u: 'M3U importieren', classicView: 'Klassische Listenansicht', tableView: 'Tabellenansicht',
            classicHint: 'Klassische Liste (Ziehen und Ablegen, volles Kontextmenü).',
            playFromHere: 'Ab hier abspielen', playNext: 'Als Nächstes abspielen', addToQueue: 'Zur Warteschlange hinzufügen', openAlbum: 'Zum Album',
            remove: 'Aus Playlist entfernen', moveTop: 'Ganz nach oben', moveUp: 'Nach oben', moveDown: 'Nach unten', moveBottom: 'Ganz nach unten', adminHidden: 'Jellyfin verbirgt diese Playlist vor Administratoren. Das ist die Administratoransicht des Plugins dafür.', saving: 'Wird gespeichert …', moreSettings: 'Weitere Einstellungen', moreSettingsHint: 'Bild, Beschreibung, Farben des Zählers und Freigabe dieser Playlist:', badgeMenu: 'Farben des Zählers', badgeTitle: 'Farben des Zählers', badgeIntro: 'Die Zahl auf der Playlist-Karte: Farbe des Zählers und der Zahl.', badgeColor: 'Farbe des Zählers', badgeText: 'Farbe der Zahl', badgeAuto: 'Automatisch (schwarz oder weiß)', badgeHex: 'Farbcode #RRGGBB', badgeHexInvalid: 'Bitte einen Farbcode wie #1E88E5 eingeben.', badgeSuggest: 'Aus Cover vorschlagen', badgeNoCover: 'Diese Playlist hat kein Cover, aus dem sich eine Farbe nehmen lässt.', badgeReset: 'Auf Standard zurücksetzen', badgeContrast: 'Kontrast {0}:1', badgeContrastLow: 'Kontrast {0}:1 – schwer lesbar (empfohlen sind mindestens 4,5:1)', badgeSaved: 'Farben des Zählers gespeichert', badgeDefault: 'Standard (blau)', moveTo: 'An Position verschieben…', moveToTitle: 'An Position verschieben', moveToIntro: '„{0}“: Position von 1 bis {1}', moveToGo: 'Verschieben', dragHandle: 'Zum Verschieben ziehen', moveToInvalid: 'Bitte eine ganze Zahl von 1 bis {0} eingeben.', moveToDone: '„{0}“ steht jetzt an Position {1}', dropTo: '→ {0}', reorderHintShort: 'Verschieben per Ziehen: Sortierung aufheben und Filter leeren.', reorderHint: 'Verschieben per Ziehen geht nur in der Playlist-Reihenfolge: Sortierung aufheben (Spaltenkopf anklicken, bis # wieder da ist) und Filter leeren.',
            orderCustom: 'Eigene Reihenfolge', orderEdit: 'Reihenfolge bearbeiten', orderDone: 'Bearbeiten der Reihenfolge beenden',
            orderEditHint: 'Karten an einen neuen Platz ziehen (am Griff oben links; mit der Maus an jeder Stelle der Karte). Zum Beenden den Knopf noch einmal drücken.',
            orderFiltered: 'Filter und Buchstabenleiste aufheben, um die Reihenfolge zu ändern.',
            orderMoveFront: 'Nach vorne', orderMoveBack: 'Nach hinten', orderMoveTo: 'An Position…', orderSaveFailed: 'Die Reihenfolge ließ sich nicht speichern.',
            queued: '{0} Titel in der Warteschlange', mixFollows: '{0} Titel des Mixes folgen', mixNothing: 'Der Mix brachte keine weiteren Lieder. Die Warteschlange bleibt, wie sie war.', mixFailed: 'Der Mix ließ sich nicht laden. Die Warteschlange bleibt, wie sie war.', queuedTruncated: '{0} Titel in der Warteschlange (Obergrenze; {1} weitere ausgelassen)',
            noSession: 'Die Wiedergabe ließ sich nicht starten: Dieser Browser hat keine laufende Verbindung zum Server. Seite neu laden und erneut versuchen.',
            failed: 'Das hat nicht geklappt ({0}).', empty: 'Diese Playlist ist leer.', noMatch: 'Kein Titel passt zum Filter.',
            save: 'Speichern', cancel: 'Abbrechen', close: 'Schließen',
            image: 'Bild', chooseImage: 'Bild auswählen', removeImage: 'Bild entfernen', imageHint: 'JPEG, PNG, WebP oder GIF, höchstens {0} MB.',
            imageTooBig: 'Das Bild ist größer als {0} MB.', unavailable: 'Dieses Element gibt es nicht, oder du darfst es nicht sehen.', publicLocked: 'Öffentlichen Zugriff können nur die Besitzerin oder der Besitzer und Administratoren ändern.', descTooLong: 'Die Beschreibung ist zu lang: erlaubt sind höchstens {0} Zeichen, diese hat {1}.', imageType: 'Dieser Dateityp wird nicht unterstützt.', imageInvalid: 'Diese Datei ist kein gültiges Bild. Wähle eine JPEG-, PNG-, WebP- oder GIF-Datei.',
            description: 'Beschreibung', saved: 'Gespeichert', owner: 'Besitzer: {0}',
            shareTitle: '„{0}“ teilen', sharePublic: 'Für alle Nutzer sichtbar (nur hören)', shareNone: 'Kein Zugriff', shareListen: 'Darf hören', shareEdit: 'Darf bearbeiten',
            shareHint: 'Nutzer mit „Darf bearbeiten“ können Titel hinzufügen, entfernen und umsortieren.', noUsers: 'Es gibt keine anderen Nutzer.',
            dupTitle: 'Schon in „{0}“', dupIntro: '{0} von {1} {1:Titel ist|Titeln sind} schon in dieser Playlist. Haken setzen, um {0:ihn|sie} trotzdem hinzuzufügen.',
            dupExact: 'schon in der Playlist', dupSimilar: 'gleiches Lied von einem anderen Album ({0})',
            dupAdd: 'Hinzufügen', dupAddAll: 'Alle hinzufügen', dupNothing: 'Nichts hinzugefügt.', dupAdded: '{0} hinzugefügt, {1} übersprungen',
            importTitle: 'M3U importieren', importFile: 'M3U-Datei', importNew: 'Neue Playlist anlegen', importAppend: 'An „{0}“ anhängen', importName: 'Name der neuen Playlist',
            importRun: 'Importieren', importResult: '{0} von {1} Einträgen wurden in der Bibliothek gefunden.', importUnmatched: 'Nicht gefunden:', importNone: 'Kein Eintrag wurde in der Bibliothek gefunden; es wurde nichts angelegt.',
            open: 'Playlist öffnen',
            endless: 'Endlos', endlessHint: 'Ist die Smart-Shuffle-Reihenfolge durch, neu mischen und weiterspielen',
            reshuffled: 'Neu gemischt, {0} weitere Titel in der Warteschlange',
            allPlaylists: 'Alle Playlists (Admin)', adminFilter: 'Nach Name oder Besitzer filtern', adminNone: 'Keine Playlist gefunden.',
            adminNoTable: 'Die Titel werden hier nicht aufgelistet: Das ist eine Video-Playlist, oder die Titeltabelle ist in den Einstellungen abgeschaltet. Bild, Beschreibung und Teilen stehen im Menü ….',
            back: 'Zurück zur Liste', noOwner: 'kein Besitzer', visPrivate: 'privat', visShared: 'geteilt ({0})', visPublic: 'öffentlich',
            autoHintFavorites: 'Wird automatisch aus deinen Favoriten gefüllt. Einen Titel entfernst du mit seinem Herz.',
            autoHintDislikes: 'Wird automatisch aus deinen Dislikes gefüllt. Einen Titel entfernst du, indem du sein Dislike zurücknimmst.',
            removeFavorite: 'Aus Favoriten entfernen', removeDislike: 'Dislike entfernen', autoOwner: 'automatisch ({0})',
            articlesOn: 'Artikel hinter dem Interpreten: an', articlesOff: 'Artikel hinter dem Interpreten: aus', queueHistory: 'Zuletzt gehört', queueHistoryEmpty: 'Noch nichts gehört.', queueNextEmpty: 'Die Warteschlange ist leer.', updateNotice: 'Playlist Toolkit {0} wurde auf dem Server installiert. Diese Seite läuft noch mit einer älteren Version. Neu laden stoppt die Musik in diesem Tab.', updateReload: 'Neu laden', updateLater: 'Später', queueReplay: 'Jetzt nochmal abspielen', queuePlayNext: 'Als Nächstes abspielen', queueMore: 'Weitere Aktionen für „{0}“', queueNextDone: 'Als Nächstes: „{0}“', queueUpdating: 'wartet auf die Warteschlange des Geräts', queueNotCurrent: 'Das Gerät hat diese Liste noch nicht bestätigt, deshalb wird nichts davon gesendet. Es meldet seine Warteschlange, wenn ein Lied zu Ende ist.', queueJumpDuplicate: 'In der Warteschlange dieses Geräts steht ein Lied doppelt, deshalb kann es von hier nicht springen. Klicke einen Eintrag bis zu {0} weiter vorn an oder nimm „Als Nächstes abspielen“.', queueUncertain: 'evtl. nicht aktuell', queueStarting: 'startet …', queueNotSwitched: 'Als Nächstes eingereiht: „{0}“. Das Gerät ist nicht darauf gewechselt.', queueQueued: 'eingereiht', queueJumpFailed: 'Der Sprung hat nicht geklappt: Die Warteschlange des Geräts hat sich geändert. Kurz warten und erneut versuchen.', queueJumpUnconfirmed: 'Das Gerät hat seine Warteschlange seit der letzten Änderung hier noch nicht gemeldet, deshalb ist dieser Eintrag noch nicht anspringbar. Nach dem nächsten Liedwechsel geht es wieder.', sent: '{0} Titel an das Gerät gesendet', endlessRemote: 'Endlos läuft nur, wenn dieser Browser selbst spielt. Auf einem anderen Gerät endet die Liste nach diesen Liedern.', queueAddToPlaylist: '„{0}“ zu einer Playlist hinzufügen', queueLoading: 'Lädt …', queueNext: 'Als Nächstes', queuePlayNow: 'Jetzt nochmal abspielen: direkt nach dem laufenden Lied (Klick)', queuePlaying: '„{0}“ wird abgespielt', colFavorite: 'Favorit', addFavorite: 'Zu Favoriten hinzufügen', colDislike: 'Dislike', addDislike: 'Dislike (wird für dich übersprungen, bleibt in der Playlist)',
            smartShuffleOn: 'Smart Shuffle an', smartShuffleOnHint: 'Die laufende Warteschlange ist ein Smart Shuffle dieser Playlist. Ein Klick auf ein Lied startet es und mischt den Rest.',
            queueButton: 'Warteschlange', queueHint: 'Zeigt, was als Nächstes kommt und was gerade lief',
            heartPlaylistNote: 'Dieses Herz markiert die Playlist selbst. Lieder kommen dadurch nicht in „Favoriten“: dafür das Herz in den Liedzeilen benutzen.',
            addToPlaylist: 'Zur Playlist hinzufügen', plTitle: 'Playlists', plIntro: 'Haken setzen bei den Playlists, in denen „{0}“ liegen soll. Erst „Bestätigen“ ändert etwas.',
            plSimilar: 'gleiches Lied von einem anderen Album ({0})', plCount: '{0} Titel', plOwner: 'von {0}', plNone: 'Du hast keine Playlist, die du bearbeiten darfst.',
            plNew: 'Neue Playlist mit diesem Lied', plNewName: 'Name der neuen Playlist', plConfirm: 'Bestätigen',
            plDone: '{0} hinzugefügt, {1} entfernt', plNoChange: 'Nichts geändert.', plSomeFailed: '{0} Playlists ließen sich nicht ändern.'
        }
    };

    function t(key) {
        var lang = (document.documentElement.getAttribute('lang') || navigator.language || 'en').toLowerCase().slice(0, 2);
        var text = (STRINGS[lang] || STRINGS.en)[key] || STRINGS.en[key] || key;
        var args = arguments;
        // "{0:track|tracks}" picks the singular for exactly 1 in argument 0, the plural otherwise.
        text = text.replace(/\{(\d):([^|}]*)\|([^}]*)\}/g, function (_, n, one, other) { return Number(args[Number(n) + 1]) === 1 ? one : other; });
        return text.replace(/\{(\d)\}/g, function (_, n) { return String(args[Number(n) + 1]); });
    }

    // The language of the web client (the user's display language), for number and date formats: the browser's own language
    // would show a German page with US dates.
    function uiLanguage() {
        return document.documentElement.getAttribute('lang') || navigator.language || 'en';
    }

    function esc(value) {
        return String(value == null ? '' : value).replace(/[&<>"']/g, function (c) {
            return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
        });
    }

    function formatDuration(ticks) {
        if (!ticks) {
            return '';
        }
        var total = Math.round(ticks / 10000000);
        var h = Math.floor(total / 3600);
        var m = Math.floor((total % 3600) / 60);
        var s = total % 60;
        return (h ? h + ':' + (m < 10 ? '0' : '') : '') + m + ':' + (s < 10 ? '0' : '') + s;
    }

    // ------------------------------------------------------------------ table columns
    //
    // To add a column: add the field to TrackRowDto on the server and one entry here.
    //   text(row)       cell text (also used for sorting unless sortValue is given)
    //   sortValue(row)  number to sort by
    //   link(row)       optional href
    //   hideBelow       hide the column when the table is narrower than this many pixels
    // Below NARROW_WIDTH the title cell shows the artist as a second line (phone layout).

    // "The Pretty Reckless" is shown as "Pretty Reckless, The" (only a whole first word from the server's list of
    // articles; a per-user setting, default on). Sorting by the artist column ignores the article either way.
    var articleState = { list: [], on: true };

    function splitArticle(name) {
        return core.splitArticle(name, articleState.list);
    }

    function artistLabel(name) {
        var split = articleState.on ? splitArticle(name) : null;
        return split ? split.rest + ', ' + split.article : String(name || '');
    }

    function artistsLabel(names) {
        var list = names || [];
        var moved = articleState.on && list.some(function (name) { return splitArticle(name); });
        return list.map(artistLabel).join(moved ? '; ' : ', ');
    }

    function artistSortText(names) {
        return (names || []).map(function (name) { var split = splitArticle(name); return split ? split.rest : String(name || ''); }).join(', ');
    }

    var NARROW_WIDTH = 480;
    var SHORT_HINT_WIDTH = 900;  // below this width the drag hint is the short text and may wrap (the long one is cut off at 640 px)

    var COLUMNS = [
        { id: 'index', label: '#', width: '3.4em', align: 'right', hideBelow: 480, sortValue: function (r) { return r.Index; }, text: function (r) { return String(r.Index + 1); } },
        { id: 'title', labelKey: 'colTitle', width: 'minmax(6em, 3fr)', text: function (r) { return r.Name; } },
        { id: 'artist', labelKey: 'colArtist', width: 'minmax(4em, 2fr)', hideBelow: 480, html: function (r) { return artistLinks(r.Artists || []); }, text: function (r) { return artistsLabel(r.Artists); }, sortText: function (r) { return artistSortText(r.Artists); } },
        {
            id: 'album', labelKey: 'colAlbum', width: 'minmax(5em, 2fr)', hideBelow: 640,
            text: function (r) { return r.Album || ''; },
            link: function (r) { return r.AlbumId ? '#/details?id=' + r.AlbumId + '&serverId=' + api().serverId() : null; }
        },
        { id: 'duration', labelKey: 'colDuration', width: '4.6em', align: 'right', hideBelow: 420, sortValue: function (r) { return r.RunTimeTicks || 0; }, text: function (r) { return formatDuration(r.RunTimeTicks); } },
        // The heart of the calling user (favourite). Rendered as a button, sorted favourites first.
        { id: 'fav', labelKey: 'colFavorite', icon: 'favorite', width: '2.4em', align: 'center', sortValue: function (r) { return r.IsFavorite ? 0 : 1; }, text: function (r) { return r.IsFavorite ? '1' : ''; } },
        // The thumb down of the calling user: the song stays in the playlist and is skipped in this user's queue.
        { id: 'dislike', labelKey: 'colDislike', icon: 'thumb_down', width: '2.4em', align: 'center', sortValue: function (r) { return r.IsDisliked ? 0 : 1; }, text: function (r) { return r.IsDisliked ? '1' : ''; } }
    ];

    // ------------------------------------------------------------------ server access

    function api() {
        return window.ApiClient;
    }

    function request(method, path, options) {
        options = options || {};
        var headers = {};
        api().setRequestHeaders(headers);
        var body;
        if (options.json !== undefined) {
            headers['Content-Type'] = 'application/json';
            body = JSON.stringify(options.json);
        } else if (options.raw) {
            headers['Content-Type'] = options.contentType;
            body = options.raw;
        }

        return originalFetch(api().getUrl((options.stock ? '' : 'PlaylistToolkit/') + path, options.query), { method: method, headers: headers, body: body, credentials: 'same-origin' })
            .then(function (response) {
                if (!response.ok) {
                    return response.text().catch(function () { return ''; }).then(function (text) {
                        var error = new Error(method + ' ' + path + ' -> ' + response.status);
                        error.status = response.status;
                        error.body = text;
                        throw error;
                    });
                }
                if (response.status === 204) {
                    return null;
                }
                if (options.blob) {
                    return response.blob();
                }
                return (response.headers.get('content-type') || '').indexOf('json') >= 0 ? response.json() : response.text();
            });
    }

    // Cached per user: after a user switch without a page reload the rights differ.
    var configCache = { userId: null, promise: null };
    function getConfig() {
        var userId = api().getCurrentUserId();
        if (!configCache.promise || configCache.userId !== userId) {
            var entry = { userId: userId, promise: null };
            entry.promise = request('GET', 'Config').then(function (config) {
                checkVersion(config);
                return config;
            }).catch(function (error) {
                if (configCache === entry) {
                    configCache = { userId: null, promise: null };
                }
                throw error;
            });
            configCache = entry;
        }
        return configCache.promise;
    }

    // The server is newer than this script (an old page or script stayed in the browser's cache after a plugin update):
    // fetch the page afresh and reload, once per version.
    function checkVersion(config) {
        if (!config || !config.Version || SCRIPT_VERSION.indexOf('__') === 0 || config.Version === SCRIPT_VERSION) {
            return;
        }
        var key = 'pt-reloaded-' + config.Version;
        try {
            if (window.sessionStorage.getItem(key)) {
                return;
            }
            window.sessionStorage.setItem(key, '1');
        } catch (error) {
            return;
        }
        console.warn(LOG, 'the page runs script ' + SCRIPT_VERSION + ', the server has ' + config.Version + '; reloading');
        originalFetch(window.location.pathname, { cache: 'reload' }).catch(function () { }).then(function () { window.location.reload(); });
    }

    // A tab that stays open across a plugin update keeps the old script. When the user comes back to the tab (or the network is
    // back), the server's version is asked for again; a newer one shows a notice with a button. The page never reloads by itself
    // here: a reload would stop the music in the middle of a song.
    var VERSION_RECHECK_MS = 20000;
    var versionCheckedAt = 0;
    var versionChecking = false;
    var updateNoticeDismissed = false;   // "Later": no notice again until the page is loaded anew
    function recheckVersion() {
        if (SCRIPT_VERSION.indexOf('__') === 0 || versionChecking || updateNoticeDismissed || document.hidden || !api() || !api().getCurrentUserId() ||
            Date.now() - versionCheckedAt < VERSION_RECHECK_MS || document.getElementById('pt-update-notice')) {
            return;
        }
        versionChecking = true;
        versionCheckedAt = Date.now();
        request('GET', 'Config').then(function (config) {
            if (config && config.Version && config.Version !== SCRIPT_VERSION) {
                showUpdateNotice(config.Version);
            }
        }).catch(function () { }).then(function () { versionChecking = false; });
    }

    function showUpdateNotice(version) {
        if (document.getElementById('pt-update-notice')) {
            return;
        }
        ensureStyle();
        var box = document.createElement('div');
        box.id = 'pt-update-notice';
        box.className = 'pt-update-notice';
        box.setAttribute('role', 'status');
        box.setAttribute('aria-live', 'polite');
        var text = document.createElement('span');
        text.textContent = t('updateNotice', version);
        var button = document.createElement('button');
        button.type = 'button';
        button.className = 'pt-btn pt-primary';
        button.textContent = t('updateReload');
        button.addEventListener('click', function () {
            originalFetch(window.location.pathname, { cache: 'reload' }).catch(function () { }).then(function () { window.location.reload(); });
        });
        var later = document.createElement('button');
        later.type = 'button';
        later.className = 'pt-btn';
        later.textContent = t('updateLater');
        later.addEventListener('click', function () {
            updateNoticeDismissed = true;
            box.remove();
        });
        var buttons = document.createElement('span');
        buttons.className = 'pt-update-buttons';
        buttons.appendChild(button);
        buttons.appendChild(later);
        box.appendChild(text);
        box.appendChild(buttons);
        // First in the page: Tab reaches the buttons early (no focus is taken) and a screen reader announces the notice.
        document.body.insertBefore(box, document.body.firstChild);
    }

    document.addEventListener('visibilitychange', recheckVersion);
    window.addEventListener('focus', recheckVersion);
    window.addEventListener('online', function () { versionCheckedAt = 0; recheckVersion(); });

    function reportError(error) {
        console.error(LOG, error);
        toast(error && error.status === 409 ? t('noSession') : t('failed', error && error.status ? error.status : (error && error.message) || '?'));
    }

    // ------------------------------------------------------------------ small UI helpers

    function ensureStyle() {
        if (document.getElementById('pt-style')) {
            return;
        }
        var style = document.createElement('style');
        style.id = 'pt-style';
        style.textContent = [
            '.pt-root{margin:.5em 0 2em;font-size:inherit}',
            '.pt-toolbar{display:flex;flex-wrap:wrap;align-items:center;gap:.6em;margin-bottom:.8em}',
            '.pt-toolbar .pt-summary{opacity:.7;margin-left:auto;white-space:nowrap}',
            '.pt-filterbox{display:flex;align-items:center;gap:.6em;flex:1 1 15em;max-width:26em;min-width:min(15em,100%)}',
            '.pt-filter{flex:1 1 auto;min-width:0}',
            '.pt-btn{display:inline-flex;align-items:center;gap:.35em;cursor:pointer;border:0;border-radius:.3em;padding:.55em .9em;font:inherit;color:inherit;background:rgba(128,128,128,.25)}',
            '.pt-btn:hover,.pt-btn:focus-visible{background:rgba(128,128,128,.45)}',
            '.pt-btn.pt-primary{background:#00a4dc;color:#fff}.pt-btn.pt-primary:hover{background:#0cb0e8}',
            '.pt-btn[disabled]{opacity:.5;cursor:default}',
            '.pt-iconbtn{cursor:pointer;border:0;background:none;color:inherit;padding:.25em;border-radius:50%;line-height:1;font-size:1.25em}',
            '.pt-iconbtn:hover,.pt-iconbtn:focus-visible{background:rgba(128,128,128,.35)}',
            '.pt-head,.pt-row{display:grid;grid-template-columns:var(--pt-cols);align-items:center;column-gap:.8em;padding:0 .4em;box-sizing:border-box}',
            '.pt-head{position:sticky;top:var(--pt-sticky,0px);z-index:3;height:2.6em;border-bottom:1px solid rgba(128,128,128,.35);background:var(--pt-bg,#101010);font-weight:600}',
            '.pt-th{cursor:pointer;user-select:none;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;background:none;border:0;color:inherit;font:inherit;font-weight:600;padding:.3em 0;text-align:left}',
            '.pt-th:hover,.pt-th:focus-visible{text-decoration:underline}',
            '.pt-th .pt-arrow{opacity:.8;font-size:.85em;margin-left:.25em}',
            '.pt-right{text-align:right;justify-self:stretch}',
            '.pt-body{position:relative}',
            '.pt-row{position:absolute;left:0;right:0;height:var(--pt-rowh);cursor:pointer;border-bottom:1px solid rgba(128,128,128,.12)}',
            '.pt-row:hover{background:rgba(128,128,128,.18)}',
            '.pt-cell{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:0}',
            '.pt-cell a{color:inherit;text-decoration:none}.pt-cell a:hover{text-decoration:underline}',
            '.pt-dim{opacity:.75}',
            '.pt-line{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.pt-line.pt-dim{font-size:.9em}',
            '.pt-narrow .pt-head,.pt-narrow .pt-row{column-gap:.5em;padding:0 .1em}',
            '.pt-row .pt-play{display:none}.pt-row:hover .pt-play{display:inline}.pt-row:hover .pt-num{display:none}',
            '.pt-q-starting{background:rgba(0,164,220,.3)}.pt-q-pending{opacity:.85}.pt-q-sent{cursor:default}.pt-q-pending .pt-q-when{opacity:.9;color:#00a4dc;font-weight:600}.pt-q-stale .playlist{opacity:.45}.pt-q-updating{opacity:.7;font-weight:400;font-size:.8em;margin-left:.6em}',
            '.cardIndicators .indicator.pt-count,.pt-count{box-sizing:border-box;width:auto!important;min-width:2em;height:2em;padding:0 .55em;border-radius:100em;font-size:88%;line-height:1;font-variant-numeric:tabular-nums;justify-content:center;align-items:center;display:flex;background:#00a4dc;color:#fff;box-shadow:0 0 0 1px rgba(255,255,255,.4),0 2px 2px 0 rgba(0,0,0,.14),0 1px 5px 0 rgba(0,0,0,.12),0 3px 1px -2px rgba(0,0,0,.2);white-space:nowrap}',
            '.pt-order-btn.pt-on{background:rgba(0,164,220,.4)!important}',
            '#playlistsPage[data-pt-edit] .card{user-select:none;-webkit-user-select:none;cursor:grab}',
            '.card.pt-lifted{opacity:.3}',
            // Playing and hearting are not offered while the cards are moved (the play button would sit under every drag); the menu stays.
            '#playlistsPage[data-pt-edit] .cardOverlayContainer button:not([data-action="menu"]){display:none!important}',
            '.pt-handle{position:absolute;left:.4em;top:.4em;z-index:6;width:1.9em;height:1.9em;border-radius:50%;display:flex;align-items:center;justify-content:center;background:rgba(0,0,0,.7);color:#fff;font-size:1.3em;touch-action:none;cursor:grab}',
            '.pt-pos{position:absolute;left:.4em;bottom:.4em;z-index:6;min-width:2em;height:2em;padding:0 .55em;box-sizing:border-box;border-radius:100em;background:rgba(0,0,0,.7);color:#fff;font-size:88%;line-height:1;display:flex;align-items:center;justify-content:center;font-variant-numeric:tabular-nums;pointer-events:none}',
            '.pt-ghost-card{margin:0!important;border-radius:.4em;background:none;box-shadow:0 .3em 1.2em rgba(0,0,0,.7)}.pt-ghost-card .cardOverlayContainer{display:none}',
            '.pt-ordline{position:fixed;z-index:10000000;width:4px;margin-left:-2px;border-radius:2px;background:#00a4dc;pointer-events:none}',
            '.pt-ordlabel{position:fixed;z-index:10000000;padding:.15em .6em;border-radius:.3em;background:#00a4dc;color:#000;font-weight:700;transform:translate(-50%,0);white-space:nowrap;pointer-events:none}',
            '@keyframes pt-cardflash{0%{box-shadow:0 0 0 4px #00a4dc}100%{box-shadow:0 0 0 4px transparent}}.card.pt-flash .cardBox{animation:pt-cardflash 2.5s ease-out;border-radius:.3em}',
            '.pt-more-settings{margin:1.2em 0 .4em;padding-top:.8em;border-top:1px solid rgba(128,128,128,.35)}.pt-more-settings .pt-hint{margin:0 0 .6em}.pt-more-settings .pt-btn{margin:0 .4em .4em 0}',
            '.pt-swatches{display:flex;flex-wrap:wrap;gap:.4em;margin:.4em 0}',
            '.pt-swatch{width:2em;height:2em;border-radius:50%;border:2px solid rgba(128,128,128,.6);cursor:pointer;padding:0}.pt-swatch[aria-pressed="true"]{outline:3px solid #00a4dc;outline-offset:1px}',
            '.pt-badge-preview{display:flex;align-items:center;gap:.8em;margin:.6em 0;min-height:2.8em}.pt-badge-sample{display:inline-block}.pt-badge-preview .pt-count{display:flex;min-width:3.2em;align-items:center;justify-content:center;height:2em;line-height:normal}',
            '.pt-warn{color:#ffb74d;font-weight:600}',
            '.pt-field-error{color:#ffb74d;font-size:.9em;min-height:1.3em;line-height:1.3em;margin:.2em 0 .3em}.pt-swatches .pt-auto{flex:1 0 100%;justify-content:center}',
            '.pt-drag{cursor:grab;touch-action:none;user-select:none;opacity:.7}.pt-drag:hover{opacity:1}',
            '.pt-handle-cell{display:flex;align-items:center;justify-content:center;overflow:visible}',
            '.pt-row.pt-lifted{opacity:.3}',
            '.pt-ghost{position:fixed;z-index:10000000;pointer-events:none;opacity:.78;box-shadow:0 .2em 1em rgba(0,0,0,.6);background:var(--pt-bg,#202020);color:var(--pt-fg,#fff);cursor:grabbing}',
            '@keyframes pt-rowflash{0%{background:rgba(0,164,220,.55)}100%{background:transparent}}.pt-row.pt-flash{animation:pt-rowflash 2.5s ease-out}',
            '.pt-droplabel{position:absolute;left:.3em;top:50%;transform:translateY(-50%);padding:.15em .6em;border-radius:.3em;background:#00a4dc;color:#000;font-weight:700;white-space:nowrap;z-index:2}',
            '.pt-dropline{position:absolute;left:0;right:0;height:3px;margin-top:-1px;background:#00a4dc;pointer-events:none;z-index:2}',
            '.pt-hintrow{display:flex;flex-wrap:wrap;align-items:center;gap:.4em .8em}.pt-hintrow .pt-reorder-hint{flex:1 1 12em;min-width:0}',
            '.pt-sortbar{display:flex;flex-wrap:wrap;align-items:center;gap:.3em .8em;padding:.2em .4em}.pt-sortbar .pt-sorttext{opacity:.85;font-size:.9em}',
            '.pt-toast.pt-toast-action{pointer-events:auto;display:flex;align-items:center;gap:1em;animation-duration:9s}.pt-toast-action .pt-btn{margin:0}',
            '.pt-short-hint .pt-reorder-hint.pt-keephint{height:auto;min-height:3em}',
            '.pt-reorder-hint{opacity:.7;font-size:.9em;padding:.2em .4em;height:1.5em;line-height:1.5em;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}.pt-invisible{visibility:hidden}',
            // Phone width: the short text wraps to two lines in a box of fixed height (the table does not move when the hint appears).
            '.pt-short-hint .pt-reorder-hint{height:3em;white-space:normal;text-overflow:clip}',
            '.pt-busy{position:fixed;inset:0;z-index:10000003;background:rgba(0,0,0,.5);display:flex;align-items:center;justify-content:center;cursor:progress}.pt-busy span{padding:.9em 1.6em;border-radius:.4em;background:var(--pt-bg,#202020);color:var(--pt-fg,#fff);box-shadow:0 .2em 1em rgba(0,0,0,.6)}',
            '.pt-message{padding:1.5em .4em;opacity:.75}',
            '.pt-unavailable{padding:6em 1em 1em;text-align:center;font-size:1.15em}',
            '.itemDetailPage.pt-no-item .detailRibbon,.itemDetailPage.pt-no-item .detailPagePrimaryContent,.itemDetailPage.pt-no-item .detailImageContainer{display:none!important}',
            '.pt-menu{position:fixed;z-index:10000001;min-width:13em;max-width:90vw;padding:.3em 0;border-radius:.3em;background:var(--pt-bg,#202020);color:var(--pt-fg,#fff);box-shadow:0 .2em 1em rgba(0,0,0,.6);border:1px solid rgba(128,128,128,.35)}',
            '.pt-menu button{display:flex;align-items:center;gap:.7em;width:100%;padding:.6em 1em;border:0;background:none;color:inherit;font:inherit;text-align:left;cursor:pointer}',
            '.pt-menu button:hover,.pt-menu button:focus-visible{background:rgba(128,128,128,.3)}',
            '.pt-menu hr{border:0;border-top:1px solid rgba(128,128,128,.3);margin:.3em 0}',
            '.pt-overlay{position:fixed;inset:0;z-index:10000000;background:rgba(0,0,0,.6);display:flex;align-items:center;justify-content:center;padding:1em}',
            '.pt-dialog{width:34em;max-width:100%;max-height:92vh;overflow:auto;border-radius:.4em;padding:1.2em 1.4em;background:var(--pt-bg,#202020);color:var(--pt-fg,#fff);box-shadow:0 .4em 2em rgba(0,0,0,.7)}',
            '.pt-dialog h2{margin:0 0 .8em;font-size:1.3em}',
            '.pt-dialog label{display:block;margin:.9em 0 .3em}',
            '.pt-dialog .pt-hint{opacity:.7;font-size:.9em;margin:.3em 0}',
            '.pt-auto-hint{opacity:.7;margin:.2em 0 .8em}',
            '.pt-input{width:100%;box-sizing:border-box;font:inherit;color:inherit;background:rgba(128,128,128,.2);border:1px solid rgba(128,128,128,.45);border-radius:.25em;padding:.5em .6em}',
            '.pt-input:focus{outline:2px solid #00a4dc;outline-offset:0}',
            'select.pt-input option{color:#000;background:#fff}',
            'textarea.pt-input{min-height:7em;resize:vertical}',
            // The buttons stay visible when a dialog is taller than the window (the content scrolls).
            '.pt-dialog .pt-actions{position:sticky;bottom:-1.2em;margin:1.3em 0 -1.2em;padding:.7em 0 1.2em;background:var(--pt-bg,#202020)}',
            '.pt-actions{display:flex;flex-wrap:wrap;justify-content:flex-end;gap:.6em;margin-top:1.3em}',
            '.pt-imgrow{display:flex;gap:1em;align-items:flex-start;flex-wrap:wrap}',
            '.pt-preview{width:9em;height:9em;border-radius:.3em;background:rgba(128,128,128,.25) center/cover no-repeat;flex:none}',
            '.pt-sharerow{display:flex;align-items:center;gap:1em;padding:.35em 0}.pt-sharerow span{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis}.pt-sharerow select{width:12em;flex:none}',
            '.pt-check{display:flex!important;align-items:flex-start;gap:.6em;cursor:pointer}.pt-check input{margin-top:.25em;flex:none;width:1.1em;height:1.1em}',
            '.pt-list{max-height:40vh;overflow:auto;margin:.6em 0;border:1px solid rgba(128,128,128,.3);border-radius:.25em;padding:.2em .7em}',
            '.pt-root label.pt-endless{display:inline-flex;align-items:center;gap:.4em;margin:0;cursor:pointer;white-space:nowrap;user-select:none}.pt-endless input{width:1.1em;height:1.1em;margin:0}',
            '.pt-dialog.pt-wide{width:72em;height:92vh;display:flex;flex-direction:column;overflow:hidden;padding-bottom:0}',
            '.pt-wide .pt-admin-head{display:flex;flex-wrap:wrap;align-items:center;gap:.5em .8em;flex:none}.pt-wide .pt-admin-head h2{margin:0;flex:1 1 12em;min-width:0;overflow-wrap:anywhere}',
            '@media (max-width:560px){.pt-wide .pt-admin-head h2{order:-1;flex:1 1 100%}}',
            '.pt-wide .pt-admin-body{flex:1;min-height:0;overflow:auto;margin-top:.8em;padding-bottom:1.2em}',
            '.pt-admin-item{display:grid;grid-template-columns:minmax(8em,3fr) minmax(5em,1fr) 6em minmax(7.5em,1.5fr);gap:.8em;align-items:center;width:100%;padding:.65em .5em;border:0;border-bottom:1px solid rgba(128,128,128,.2);background:none;color:inherit;font:inherit;text-align:left;cursor:pointer}',
            // Narrow dialogs: the name on its own line, then owner, number of songs and visibility.
            '@media (max-width:640px){.pt-admin-item{grid-template-columns:minmax(0,1fr) auto auto;gap:.2em .8em}.pt-admin-item span:first-child{grid-column:1 / -1}}',
            '.pt-admin-item span.pt-admin-owner{white-space:normal;overflow-wrap:anywhere}',
            '.pt-admin-item:hover,.pt-admin-item:focus-visible{background:rgba(128,128,128,.2)}.pt-admin-item span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
            '.pt-heart{font-size:1.15em}.pt-heart.pt-on{color:#e91e63}.pt-dislike.pt-on{color:#ff9800}.pt-center{text-align:center;justify-self:center}',
            '.pt-btn.pt-active{background:#00a4dc;color:#fff;box-shadow:0 0 0 2px #fff inset}',
            '.pt-link{color:inherit;text-decoration:none}.pt-link:hover,.pt-link:focus-visible{text-decoration:underline}',
            // Queue page: player on top, two framed areas below, each with its own scroll bar; the page itself does not scroll.
            '.pt-q-on .remoteControlContent{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);grid-template-rows:auto minmax(0,1fr);align-content:start;gap:.6em 1.2em;overflow:hidden;box-sizing:border-box;padding-bottom:.5em}',
            '.pt-q-on .nowPlayingInfoContainer{grid-column:1 / -1;grid-row:1;max-height:230px;overflow:hidden}',
            '.pt-q-on .pt-q-hist{grid-column:1;grid-row:2}.pt-q-on .playlistSection{grid-column:2;grid-row:2;margin:0}',
            '@media (max-width:900px){.pt-q-on .remoteControlContent{grid-template-columns:minmax(0,1fr);grid-template-rows:auto minmax(0,1fr) minmax(0,1fr)}.pt-q-on .pt-q-hist{grid-column:1;grid-row:2}.pt-q-on .playlistSection{grid-column:1;grid-row:3}}',
            // Windows up to 900 px (the stock page turns its player into a column with a big cover in a portrait window up to 43em, with !important, hence the !important here): the cover is a small picture at the left of title and controls (stock lays a big cover behind the text,
            // which the fixed height of this layout cut off at the top).
            '@media (max-width:900px){.pt-q-on .nowPlayingInfoContainer{flex-direction:row!important;align-items:flex-start!important;height:auto!important;width:auto!important;gap:.8em;max-height:none;overflow:visible;padding:.4em 0}.pt-q-on .nowPlayingPageImageContainer{flex:none;width:5.5em;height:5.5em;margin:0}.pt-q-on .nowPlayingPageImageContainer .cardImageContainer{position:relative;width:100%;height:100%;top:auto;border-radius:.3em}.pt-q-on .nowPlayingInfoControls{flex:1 1 0;min-width:0;height:auto}}',
            // Playlist page up to 1040 px: no cover column, the table and the title get the full width. With the cover (about a third of
            // the width) the table would lose columns at the moment the window gets wider; from 1041 px the table is still 640 px wide,
            // which shows all columns, so more width never shows fewer columns (the column limits are the hideBelow values above).
            '@media (max-width:1040px){.itemDetailPage:has(.pt-root) .detailPagePrimaryContent,.itemDetailPage:has(.pt-root) .detailRibbon{padding-left:1em!important}.itemDetailPage:has(.pt-root) .detailImageContainer{display:none}.itemDetailPage:has(.pt-root) .itemBackdrop{height:0!important;min-height:0!important}.itemDetailPage:has(.pt-root) .detailRibbon{margin-top:0!important;height:auto!important;padding-top:.4em;padding-bottom:.4em}.itemDetailPage:has(.pt-root) .detailRibbon{flex-wrap:wrap}.itemDetailPage:has(.pt-root) .detailRibbon .infoWrapper{flex:1 1 100%}.itemDetailPage:has(.pt-root) .itemName{white-space:normal;overflow-wrap:anywhere}}',
            '.pt-q-pane,.pt-q-on .playlistSection{display:flex;flex-direction:column;min-height:0;min-width:0;position:relative;box-sizing:border-box;border:1px solid rgba(128,128,128,.4);border-radius:.4em;padding:.2em .6em .4em}',
            '.pt-q-title{margin:.3em 0 .2em;font-size:1.2em;font-weight:600;flex:none}',
            '.pt-q-scroll,.pt-q-on .playlistSection .playlist{flex:1 1 0;min-height:0;overflow-y:auto;overflow-anchor:none}',
            '.pt-q-on .playlistSection .playlist{margin:0!important;width:100%;max-width:none;align-self:stretch}',
            '.pt-q-on .playlistSection .playlist>.listItem,.pt-q-scroll .listItem{flex:none}',
            // Phone width: the playlist button of a history row is left out (the row's ⋮ menu has "Add to playlist") and the cover is
            // smaller, so the text keeps a usable width instead of 30 px.
            '@media (max-width:479.98px){.pt-q-hist .pt-q-addpl{display:none!important}.pt-q-hist .pt-q-row .listItemImage{width:44px;height:44px;min-width:44px}}',
            '.pt-q-empty{opacity:.7;padding:.8em .6em}',
            '.pt-q-loading{position:absolute;top:.5em;right:.8em;opacity:.7;font-size:.9em}',
            '.pt-q-row{cursor:pointer}.pt-q-row:hover{background:rgba(128,128,128,.2)}.pt-q-row .listItemBody{flex:1;min-width:0}.pt-q-when{opacity:.55;font-size:.85em;margin-left:.4em;white-space:nowrap}',
            '@keyframes pt-flash{0%{background:rgba(0,164,220,.55)}100%{background:transparent}}.pt-q-flash{animation:pt-flash 2.5s ease-out}',
            '.pt-update-notice{position:fixed;left:1em;right:1em;margin:0 auto;width:fit-content;bottom:10em;z-index:10000003;max-width:32em;box-sizing:border-box;display:flex;flex-wrap:wrap;align-items:center;justify-content:center;gap:.6em 1em;padding:.8em 1.2em;border-radius:.3em;background:#303030;color:#fff;box-shadow:0 .2em 1em rgba(0,0,0,.6)}',
            '.pt-update-buttons{display:inline-flex;gap:.6em}',
            '.pt-toast{position:fixed;left:50%;bottom:6em;transform:translateX(-50%);z-index:10000002;max-width:90vw;pointer-events:none;padding:.8em 1.2em;border-radius:.3em;background:#303030;color:#fff;box-shadow:0 .2em 1em rgba(0,0,0,.6);animation:pt-toast-life 5s forwards}',
            '@keyframes pt-toast-life{0%,96%{opacity:1;visibility:visible}100%{opacity:0;visibility:hidden}}',
            // Stock dialogs sit at z-index 999999 and the loading spinner at 9999999; the duplicate dialog must cover both.
            '.pt-edit-banner{margin:.2em 1em .6em;padding:.5em .8em;border-radius:.3em;background:rgba(0,164,220,.22);font-size:.95em}',
            '.pt-desc-error{min-height:0}',
            '.pt-public-hint{margin:.2em 0 .8em}',
            '.pt-hidden{display:none!important}',
            '.pt-head-pending{visibility:hidden}'
        ].join('\n');
        document.head.appendChild(style);
    }

    // The filter field of a playlist: a short placeholder when the window is narrow (the long one is cut off at 360 px).
    function filterPlaceholder() {
        return t(window.innerWidth < 480 ? 'filterShort' : 'filter');
    }
    window.addEventListener('resize', function () {
        document.querySelectorAll('input.pt-filter').forEach(function (input) { input.placeholder = filterPlaceholder(); });
    });

    var toastTimer = null;
    function toast(message) {
        ensureStyle();
        // A new element for every message: the 5 seconds are also kept by the CSS animation, so a toast never stays on the screen
        // longer, even when the timer of a tab in the background is held back for a long time.
        var old = document.querySelector('.pt-toast');
        if (old) {
            old.remove();
        }
        var element = document.createElement('div');
        element.className = 'pt-toast';
        element.setAttribute('role', 'status');
        document.body.appendChild(element);
        element.textContent = message;
        clearTimeout(toastTimer);
        toastTimer = setTimeout(function () { element.remove(); }, 5000);
    }

    // A message with one button (Undo). It stays 9 seconds and takes clicks.
    function toastAction(message, label, run) {
        toast(message);
        var element = document.querySelector('.pt-toast');
        element.classList.add('pt-toast-action');
        var undo = button(label, 'pt-primary');
        undo.addEventListener('click', function () {
            element.remove();
            run();
        });
        element.appendChild(undo);
        clearTimeout(toastTimer);
        toastTimer = setTimeout(function () { element.remove(); }, 9000);
    }

    // Takes text and background colour from the page so dialogs follow the active theme.
    function themeColors(target) {
        var fg = getComputedStyle(document.body).color || '#fff';
        var bg = null;
        var probes = [document.querySelector('.backgroundContainer'), document.body, document.documentElement];
        for (var i = 0; i < probes.length && !bg; i++) {
            var color = probes[i] && getComputedStyle(probes[i]).backgroundColor;
            if (color && color !== 'transparent' && !/rgba\(\s*\d+\s*,\s*\d+\s*,\s*\d+\s*,\s*0\s*\)/.test(color)) {
                bg = color;
            }
        }
        target.style.setProperty('--pt-bg', bg || '#202020');
        target.style.setProperty('--pt-fg', fg);
    }

    // The button the open menu belongs to: the focus goes back to it when the menu closes without a choice.
    var menuOwner = null;

    function closeMenu(returnFocus) {
        var menu = document.querySelector('.pt-menu');
        if (menu) {
            menu.remove();
            if (returnFocus === true && menuOwner && menuOwner.isConnected && menuOwner.focus) {
                menuOwner.focus();
            }
        }
    }

    // items: [{label, icon, run}] or null for a separator.
    function showMenu(anchor, items) {
        closeMenu();
        menuOwner = anchor;
        ensureStyle();
        var menu = document.createElement('div');
        menu.className = 'pt-menu';
        menu.setAttribute('role', 'menu');
        themeColors(menu);
        items.forEach(function (item) {
            if (!item) {
                menu.appendChild(document.createElement('hr'));
                return;
            }
            var button = document.createElement('button');
            button.type = 'button';
            button.setAttribute('role', 'menuitem');
            button.innerHTML = '<span class="material-icons ' + esc(item.icon) + '" aria-hidden="true"></span><span>' + esc(item.label) + '</span>';
            button.addEventListener('click', function () {
                closeMenu();
                item.run();
            });
            menu.appendChild(button);
        });
        document.body.appendChild(menu);
        var rect = anchor.getBoundingClientRect();
        var left = Math.min(rect.left, window.innerWidth - menu.offsetWidth - 8);
        var top = rect.bottom + 4;
        if (top + menu.offsetHeight > window.innerHeight - 8) {
            top = Math.max(8, rect.top - menu.offsetHeight - 4);
        }
        menu.style.left = Math.max(8, left) + 'px';
        menu.style.top = top + 'px';
        var first = menu.querySelector('button');
        if (first) {
            first.focus();
        }
    }

    document.addEventListener('click', function (event) {
        if (!event.target.closest || (!event.target.closest('.pt-menu') && !event.target.closest('[data-pt-menu]'))) {
            closeMenu();
        }
    }, true);
    // Arrow keys, Home and End move through a list of entries (the plugin's own menu and the action sheets it adds entries to).
    function arrowFocus(event, entries) {
        var keys = { ArrowDown: 1, ArrowUp: -1, Home: 'first', End: 'last' };
        if (!(event.key in keys) || !entries.length || event.altKey || event.ctrlKey || event.metaKey) {
            return false;
        }
        var index = entries.indexOf(document.activeElement);
        var next;
        if (keys[event.key] === 'first') {
            next = 0;
        } else if (keys[event.key] === 'last') {
            next = entries.length - 1;
        } else {
            next = index < 0 ? (keys[event.key] > 0 ? 0 : entries.length - 1) : (index + keys[event.key] + entries.length) % entries.length;
        }
        event.preventDefault();
        event.stopPropagation();
        entries[next].focus({ preventScroll: false });
        return true;
    }
    document.addEventListener('keydown', function (event) {
        var menu = document.querySelector('.pt-menu');
        if (!menu) {
            return;
        }
        if (event.key === 'Escape') {
            // Only the menu closes (a dialog below it stays), and the focus goes back to the button that opened it.
            event.stopImmediatePropagation();
            closeMenu(true);
        } else {
            arrowFocus(event, [].slice.call(menu.querySelectorAll('button')));
        }
    }, true);

    var dialogStack = [];

    // The last button that was pressed outside of menus and windows: a window that closes gives the focus back to it (the menus
    // that led to the window are gone by then).
    var lastOpener = null;
    document.addEventListener('click', function (event) {
        var target = event.target && event.target.closest ? event.target.closest('button, [role="button"], a[href]') : null;
        if (target && !target.closest('.pt-menu, .pt-overlay, .actionSheet, .dialogContainer')) {
            lastOpener = target;
        }
    }, true);

    // Every window of the plugin has a history entry of its own (the address stays the same, the entry carries the depth of the
    // window stack in its state). One step back in the browser therefore closes exactly the top window and the page stays; a window
    // that is closed by its own buttons or by Escape takes its entry away again. A window opened above a Jellyfin dialog (the Edit
    // Playlist dialog, "Add to Playlist") leaves that dialog open: its history entry lies below the one of the window.
    // Any other page change (a different address) closes all windows: they belong to the page they were opened on.
    function stateDepth() {
        var state = window.history.state;
        return (state && state.ptDepth) || 0;
    }
    function closeDialogsOnNavigation() {
        var depth = stateDepth();
        dialogStack.slice().forEach(function (overlay) {
            if (overlay.__ptClose && (overlay.__ptHash !== window.location.hash || overlay.__ptDepth > depth)) {
                // A window with views inside (the administrator's list and a playlist) takes a step back for itself: it goes to its
                // earlier view, and its history entry is put back, so the next step back closes it.
                if (overlay.__ptHash === window.location.hash && overlay.__ptOnBack && overlay.__ptOnBack()) {
                    try {
                        window.history.pushState(Object.assign({}, window.history.state, { ptDepth: overlay.__ptDepth }), '', window.location.href);
                    } catch (error) {
                        console.warn(LOG, error);
                    }
                    return;
                }
                overlay.__ptClose(undefined, true);
            }
        });
    }
    window.addEventListener('popstate', closeDialogsOnNavigation, true);
    window.addEventListener('hashchange', closeDialogsOnNavigation);

    // The first control of a window that can take the focus (not a hidden or disabled one: the image window starts with a hidden file field).
    function firstFocusable(dialog) {
        // A field that asks for the focus (the filter of the administrator's list) comes before the buttons in front of it.
        var wanted = dialog.querySelector('[data-pt-autofocus]');
        if (wanted && !wanted.disabled && wanted.getClientRects().length > 0) {
            return wanted;
        }
        var all = dialog.querySelectorAll('input,select,textarea,button');
        for (var i = 0; i < all.length; i++) {
            if (!all[i].disabled && all[i].type !== 'hidden' && all[i].getClientRects().length > 0) {
                return all[i];
            }
        }
        return null;
    }

    // Closes a stock dialog through its cancel button and resolves when its history step is done (at the latest after 400 ms; a
    // window of the plugin that is opened earlier would have its own history entry taken away by that step).
    function closeStockDialog(cancelButton) {
        return new Promise(function (resolve) {
            var timer = null;
            var done = function () {
                window.removeEventListener('popstate', done, true);
                clearTimeout(timer);
                setTimeout(resolve, 30);
            };
            if (!cancelButton) {
                resolve();
                return;
            }
            window.addEventListener('popstate', done, true);
            timer = setTimeout(done, 400);
            cancelButton.click();
        });
    }

    // Opens a modal dialog. build(dialog, close) fills it. Returns a promise resolved with the value passed to close().
    function openDialog(title, build) {
        ensureStyle();
        return new Promise(function (resolve) {
            var overlay = document.createElement('div');
            overlay.className = 'pt-overlay';
            var dialog = document.createElement('div');
            dialog.className = 'pt-dialog';
            dialog.setAttribute('role', 'dialog');
            dialog.setAttribute('aria-modal', 'true');
            dialog.setAttribute('aria-label', title);
            themeColors(dialog);
            dialog.innerHTML = '<h2>' + esc(title) + '</h2>';
            overlay.appendChild(dialog);

            var active = document.activeElement;
            var previousFocus = active && active !== document.body && active.isConnected ? active : lastOpener;
            var openedAt = window.location.hash;
            var depth = dialogStack.length + 1;
            var closed = false;
            // `fromHistory`: the history entry of the window is already gone (the browser stepped back or the page changed).
            // Returns a promise that is resolved when the window is away and its history step is done.
            function close(value, fromHistory) {
                if (closed) {
                    return Promise.resolve();
                }
                closed = true;
                document.removeEventListener('keydown', onKey, true);
                document.removeEventListener('focusin', onFocusIn, true);
                dialogStack = dialogStack.filter(function (entry) { return entry !== overlay; });
                overlay.remove();
                var back = previousFocus && previousFocus.isConnected ? previousFocus : (lastOpener && lastOpener.isConnected ? lastOpener : null);
                if (back && back.focus) {
                    back.focus();
                }
                if (!fromHistory && stateDepth() === depth && window.location.hash === openedAt) {
                    // The own entry is the top one: take it away, and let the callers go on after the step (they may change the
                    // address, which a step back that is still on its way would undo).
                    return new Promise(function (stepDone) {
                        var done = function () {
                            window.removeEventListener('popstate', done, true);
                            clearTimeout(timer);
                            resolve(value);
                            stepDone();
                        };
                        var timer = setTimeout(done, 400);
                        window.addEventListener('popstate', done, true);
                        window.history.back();
                    });
                }
                resolve(value);
                return Promise.resolve();
            }
            function onKey(event) {
                // Dialogs can be stacked (admin view, then a share dialog): Escape closes the top one only.
                if (event.key === 'Escape' && dialogStack[dialogStack.length - 1] === overlay && !document.querySelector('.pt-menu')) {
                    event.stopPropagation();
                    event.stopImmediatePropagation();
                    event.preventDefault();
                    // A window with levels (the administrator view: list, then a playlist) goes up one level, like its back button and
                    // the browser's back step; only the top level closes.
                    if (typeof overlay.__ptOnBack === 'function' && overlay.__ptOnBack()) {
                        return;
                    }
                    close(undefined);
                }
            }
            // The window is modal: focus that a Jellyfin element takes back while the window is open (an action sheet that gives
            // the focus back to its button after its closing animation) goes into the window again.
            function onFocusIn(event) {
                var target = event.target;
                if (dialogStack[dialogStack.length - 1] !== overlay || !target || overlay.contains(target)
                    || (target.closest && target.closest('.pt-menu, .dialogContainer, .actionSheet'))) {
                    return;
                }
                var first = firstFocusable(dialog);
                if (first) {
                    first.focus({ preventScroll: true });
                }
            }
            document.addEventListener('keydown', onKey, true);
            document.addEventListener('focusin', onFocusIn, true);
            overlay.addEventListener('mousedown', function (event) {
                if (event.target === overlay) {
                    close(undefined);
                }
            });

            overlay.__ptClose = close;
            overlay.__ptHash = openedAt;
            overlay.__ptDepth = depth;
            build(dialog, close);
            dialogStack.push(overlay);
            document.body.appendChild(overlay);
            try {
                window.history.pushState(Object.assign({}, window.history.state, { ptDepth: depth }), '', window.location.href);
            } catch (error) {
                console.warn(LOG, error);
            }
            var focusable = firstFocusable(dialog);
            if (focusable) {
                focusable.focus();
            }
            // A stock sheet that has just closed gives the focus back to its own button, or lets it fall to the page body, a moment
            // after the window opened: the focus is put into the window again while that can still happen.
            [60, 200, 450, 900].forEach(function (delay) {
                setTimeout(function () {
                    if (!closed && dialogStack[dialogStack.length - 1] === overlay && !overlay.contains(document.activeElement)
                        && !document.querySelector('.pt-menu')) {
                        var first = firstFocusable(dialog);
                        if (first) {
                            first.focus({ preventScroll: true });
                        }
                    }
                }, delay);
            });
        });
    }

    function button(label, className, icon) {
        var element = document.createElement('button');
        element.type = 'button';
        element.className = 'pt-btn' + (className ? ' ' + className : '');
        element.innerHTML = (icon ? '<span class="material-icons ' + icon + '" aria-hidden="true"></span>' : '') + '<span>' + esc(label) + '</span>';
        return element;
    }

    function actions(dialog) {
        var row = document.createElement('div');
        row.className = 'pt-actions';
        dialog.appendChild(row);
        return row;
    }

    // Covers the page while something is saved and the page reloads: clicks during that time would land on the old page (the table
    // rows start playback). It goes away when the page is shown again, at the latest after 12 seconds. Returns the remover.
    function busyOverlay(text) {
        ensureStyle();
        var overlay = document.createElement('div');
        overlay.className = 'pt-busy';
        overlay.setAttribute('role', 'status');
        var label = document.createElement('span');
        label.textContent = text;
        overlay.appendChild(label);
        document.body.appendChild(overlay);
        var timer = null;
        var remove = function () {
            clearTimeout(timer);
            document.removeEventListener('viewshow', onShow, true);
            overlay.remove();
        };
        var onShow = function () { setTimeout(remove, 400); };
        document.addEventListener('viewshow', onShow, true);
        timer = setTimeout(remove, 12000);
        return remove;
    }

    // Makes the stock page load the item again (new image, description, name) without a history entry.
    function reloadView() {
        var hash = window.location.hash.replace(/[?&]pp=\d+/, '');
        window.location.replace(hash + (hash.indexOf('?') >= 0 ? '&' : '?') + 'pp=' + Date.now());
    }

    // ------------------------------------------------------------------ playback
    //
    // The whole list is played: the first part starts at once, the rest is appended to the player's queue
    // in parts while the music already runs. One request of the web player can only carry about 227 track
    // ids (URL length), hence the parts. This needs the web client's own player object ("playbackManager"),
    // which is not exposed globally; it is looked up in the client's module registry. If that ever fails,
    // playback falls back to a server-sent play command, which is limited to one part.

    var PLAYER_MARKER = 'Remote players are disabled'; // a text that only the player module contains
    var EXTEND_WHEN_REMAINING = 5;                      // endless mode: shuffle again when this few tracks are left
    var PREFERENCES_ID = 'playlisttoolkit';
    var LEGACY_PREFERENCES_ID = 'playlistplus';         // former plugin name; its stored value is taken over once
    var PENDING_LIMIT = 100;                            // endless mode: at most this many waiting tracks are reported

    var player = null;
    var playerSearched = false;
    var session = null;        // the queue this script filled last: { firstIds, entries, total, busy, source }
    var sessionCounter = 0;

    function looksLikePlayer(value) {
        return !!value && typeof value === 'object'
            && ['play', 'queue', 'queueNext', 'getPlaylist', 'getCurrentPlaylistIndex'].every(function (name) { return typeof value[name] === 'function'; });
    }

    function getPlayer() {
        if (playerSearched) {
            return player;
        }
        if (!window.ApiClient || !window.webpackChunk) {
            // The web client has not started yet (its player module may not be loaded): look again later, the
            // lookup must not be spent on a try that cannot succeed.
            return null;
        }
        playerSearched = true;
        try {
            var chunks = window.webpackChunk;
            var require = null;
            if (chunks && typeof chunks.push === 'function') {
                chunks.push([[Symbol('playlisttoolkit')], {}, function (r) { require = r; }]);
            }
            var ids = require && require.m ? Object.keys(require.m) : [];
            for (var i = 0; i < ids.length && !player; i++) {
                if (Function.prototype.toString.call(require.m[ids[i]]).indexOf(PLAYER_MARKER) < 0) {
                    continue;
                }
                // The module belongs to the start bundle, so the web client has loaded it long ago and
                // require() only hands out its exports. Should it ever not be loaded yet, require() would
                // run it here, ahead of the web client. The wrapper notices that; the player is then not
                // used and playback falls back to the server-sent command.
                var id = ids[i];
                var factory = require.m[id];
                var ranNow = false;
                var exported = null;
                require.m[id] = function () {
                    ranNow = true;
                    return factory.apply(this, arguments);
                };
                try {
                    exported = require(id);
                } finally {
                    require.m[id] = factory;
                }
                if (ranNow) {
                    console.warn(LOG, 'the player module was not loaded by the web client yet; not using it');
                    break;
                }
                Object.keys(exported || {}).forEach(function (key) {
                    if (!player && looksLikePlayer(exported[key])) {
                        player = exported[key];
                    }
                });
            }
        } catch (error) {
            console.warn(LOG, 'looking up the web player failed', error);
        }
        if (player && typeof player.clearQueue === 'function' && !player.__ptClear) {
            // "Clear queue" ends the session: what the user clears must not be refilled by endless mode.
            var stockClear = player.clearQueue;
            player.__ptClear = true;
            player.clearQueue = function () {
                session = null;
                return stockClear.apply(this, arguments);
            };
        }
        if (player && typeof player.removeFromPlaylist === 'function' && !player.__ptRemove) {
            // Entries taken out of the queue by anyone (stock queue page, playback bar menu, other scripts) are noted.
            // The player's "playlistitemremove" event fires on the active player object, not on this one, so the call
            // itself is wrapped.
            var stockRemove = player.removeFromPlaylist;
            player.__ptRemove = true;
            player.removeFromPlaylist = function (entryIds) {
                try {
                    onEntriesRemoved(null, { playlistItemIds: entryIds });
                } catch (error) {
                    console.warn(LOG, error);
                }
                setTimeout(refreshQueueView, 300);
                return stockRemove.apply(this, arguments);
            };
        }
        if (player && typeof player.instantMix === 'function' && !player.__ptMix) {
            // "Instant mix" of the song that plays right now keeps that song running: only what follows it is replaced.
            // Stock restarts the queue at the seed song, i.e. the same song from 0:00, once the mix has arrived.
            var stockMix = player.instantMix;
            player.__ptMix = true;
            player.instantMix = function (item, targetPlayer) {
                var self = this;
                var args = arguments;
                var stock = function () { return stockMix.apply(self, args); };
                try {
                    if (!item || !item.Id || isRemotePlayer() || (targetPlayer && targetPlayer.isLocalPlayer === false)
                        || !api() || (item.ServerId && typeof api().serverId === 'function' && item.ServerId !== api().serverId())) {
                        return stock();
                    }
                    // The queue is read first (the player hands it out as a promise), then stock or the plugin's way runs.
                    return runningEntry().then(function (running) {
                        return running && core.mixPlan([running.entry], running.entry.PlaylistItemId, item.Id, [])
                            ? mixKeepPlaying(item, running.entry.PlaylistItemId) : stock();
                    }, function (error) {
                        console.warn(LOG, error);
                        return stock();
                    });
                } catch (error) {
                    console.warn(LOG, error);
                    return stock();
                }
            };
        }
        if (player && window.Events && window.Events.on) {
            window.Events.on(player, 'playbackstart', onTrackStart);
        } else if (!player) {
            console.warn(LOG, 'web player not found; playback is limited to one part of the queue');
        }
        return player;
    }

    // The queue entry that plays now in this browser's own player (null: none, or the queue is unknown).
    function runningEntry() {
        return queueItems().then(function (items) {
            var index = player.getCurrentPlaylistIndex();
            return index >= 0 && items[index] ? { entry: items[index], items: items } : null;
        });
    }

    // Instant mix for the running song. The mix is asked from the server exactly like the stock player does
    // (GET Items/{id}/InstantMix, user id, Limit 200), so the filters of other plugins apply. Then the entries
    // after the running one are removed and the mix goes behind it; the running song is never touched.
    function mixKeepPlaying(item, entryId) {
        var client = api();
        var loaded = null;
        return client.getInstantMixFromItem(item.Id, { UserId: client.getCurrentUserId(), Limit: 200 }).then(function (result) {
            if (!result || !Array.isArray(result.Items)) {
                throw new Error('unreadable answer for the instant mix');
            }
            loaded = result;
            return runningEntry();
        }).then(function (running) {
            var plan = running && running.entry.PlaylistItemId === entryId && !isRemotePlayer()
                ? core.mixPlan(running.items, entryId, item.Id, loaded && loaded.Items) : null;
            if (!plan) {
                // The running song changed while the mix was loading: the user's choice stands, as in stock.
                return player.play({ items: (loaded && loaded.Items) || [] });
            }
            if (!plan.add.length) {
                toast(t('mixNothing'));
                return null;
            }
            session = null;   // a Toolkit queue (smart shuffle, endless) ends here: it must not refill the old playlist
            var removal = plan.remove.length ? Promise.resolve(player.removeFromPlaylist(plan.remove)) : Promise.resolve();
            return removal.then(function () {
                return player.queue({ items: plan.add, serverId: client.serverId() });
            }).then(function () {
                toast(t('mixFollows', plan.add.length));
                setTimeout(refreshQueueView, 300);
            });
        }).catch(function (error) {
            console.warn(LOG, 'instant mix failed', error);
            toast(t('mixFailed'));
        });
    }

    // The wrappers of the player (instant mix, clear queue, removals) must be in place on every page, not only after a
    // Toolkit feature asked for the player: look it up as soon as the web client has started.
    (function installPlayerEarly() {
        var tries = 0;
        var timer = setInterval(function () {
            tries++;
            if (getPlayer() || playerSearched || tries > 240) {
                clearInterval(timer);
            }
        }, 500);
    })();

    function queueItems() {
        return Promise.resolve(player.getPlaylist()).then(function (items) { return items || []; });
    }

    function wait(ms) {
        return new Promise(function (resolve) { setTimeout(resolve, ms); });
    }

    // The web player gives every queue entry its own id (PlaylistItemId) that is never reused. The
    // session remembers the entry ids of what it appended last; the queue is "ours" as long as one of
    // them is still in it. A new playback started by the user replaces all entries, so none is left.
    // All entry ids the session appended are kept (a few thousand strings at most), so the session does not
    // let go of a queue that is still its own just because the user removed or reordered entries.
    function ownsQueue(items, current) {
        return core.ownedEntries(items, current.entries).length > 0;
    }

    function rememberEntries(current, entries) {
        current.entries = current.entries.concat(entries.map(function (entry) { return entry.PlaylistItemId; }));
        entries.forEach(function (entry) { current.entryTrack[entry.PlaylistItemId] = entry.Id; });
    }

    // Removes queue entries on behalf of this script; the removal event it causes is not a decision of the user.
    function removeOwn(current, entryIds) {
        current.ownRemoval = true;
        try {
            return player.removeFromPlaylist(entryIds);
        } finally {
            current.ownRemoval = false;
        }
    }

    // The user took entries out of the queue (the stock queue page, the playback bar menu, another script): those
    // tracks stay out of this session, also from the next rounds of endless mode and from parts not yet appended.
    // A second entry of the same track further down goes too.
    function onEntriesRemoved(event, detail) {
        var current = session;
        if (!current || current.ownRemoval || !detail || !detail.playlistItemIds) {
            return;
        }
        var changed = false;
        detail.playlistItemIds.forEach(function (entryId) {
            var track = current.entryTrack[entryId];
            if (track) {
                current.skip[normalize(track)] = true;
                changed = true;
            }
        });
        if (changed) {
            dropSkipped(current);
        }
    }

    function dropSkipped(current) {
        return queueItems().then(function (items) {
            var position = player.getCurrentPlaylistIndex();
            var doomed = items.filter(function (entry, index) {
                return index > position && current.entries.indexOf(entry.PlaylistItemId) >= 0 && current.skip[normalize(entry.Id)];
            });
            if (doomed.length) {
                return removeOwn(current, doomed.map(function (entry) { return entry.PlaylistItemId; }));
            }
            return null;
        }).catch(function (error) { console.warn(LOG, 'could not drop skipped tracks', error); });
    }

    // Identifies the queue that is in the player right now (null: empty or no player object).
    function queueStamp() {
        if (!getPlayer()) {
            return Promise.resolve(null);
        }
        return queueItems().then(function (items) { return items.length ? items[0].PlaylistItemId : null; });
    }

    // True if the user started another playback since the stamp was taken.
    function startedSomethingElse(stamp) {
        return queueStamp().then(function (now) { return now !== null && now !== stamp; });
    }

    function abandon(current) {
        if (session === current) {
            session = null;
        }
    }

    // Right after starting: waits until the player has taken the first part over and remembers its
    // entries. Resolves false if the queue never becomes the expected one.
    function adoptFirstPart(current) {
        var attempts = 0;
        function check() {
            if (session !== current) {
                return false;
            }
            return queueItems().then(function (items) {
                var taken = items.length > 0 && items.every(function (entry) {
                    return entry.PlaylistItemId && current.firstIds.indexOf(entry.Id) >= 0;
                });
                if (taken) {
                    rememberEntries(current, items);
                    if (current.source && current.source.explicitFirst && items[0]) {
                        current.keepEntry = items[0].PlaylistItemId;
                    }
                    return true;
                }
                if (attempts++ < 50) {
                    return wait(200).then(check);
                }
                abandon(current);
                return false;
            });
        }
        return check();
    }

    // Appends ids part by part, strictly one after the other, so the order is exact. Before and after
    // every part it checks that the queue is still the one this script filled. If the user started
    // something else while a part was on its way, the part is taken out of the foreign queue again and
    // the session ends (resolving false), so neither appending nor endless mode touch that queue.
    function appendParts(current, ids) {
        return getConfig().then(function (config) {
            var size = Math.max(1, config.MaxQueueSize);
            var index = 0;
            function next() {
                if (index >= ids.length) {
                    return true;
                }
                if (session !== current) {
                    return false;
                }
                return queueItems().then(function (items) {
                    if (!ownsQueue(items, current)) {
                        abandon(current);
                        return false;
                    }

                    var whole = ids.slice(index, index + size);
                    // Tracks the user took out of the queue stay out.
                    var part = whole.filter(function (id) { return !current.skip[normalize(id)]; });
                    if (!part.length) {
                        index += whole.length;
                        return next();
                    }
                    return Promise.resolve(player.queue({ ids: part, serverId: api().serverId() })).then(queueItems).then(function (after) {
                        // What the part added: the entries that are new in the queue (normally at its end).
                        var block = core.addedEntries(items, after, part);
                        if (session !== current || !ownsQueue(after, current)) {
                            if (block.length && typeof player.removeFromPlaylist === 'function') {
                                removeOwn(current, block.map(function (entry) { return entry.PlaylistItemId; }));
                            }
                            abandon(current);
                            return false;
                        }
                        if (!block.length) {
                            abandon(current);
                            return false;
                        }
                        rememberEntries(current, block);
                        index += whole.length;
                        current.total += part.length;
                        return next();
                    });
                });
            }
            return next();
        });
    }

    // Plays the given ids from startIndex to the end. source: { playlistId, smart } or null.
    function playAll(itemIds, startIndex, source) {
        var list = itemIds.slice(startIndex || 0);
        if (!list.length) {
            return Promise.resolve();
        }
        if (!getPlayer()) {
            return playViaServer(list, 'play');
        }
        return getConfig().then(function (config) {
            var first = list.slice(0, Math.max(1, config.MaxQueueSize));
            var current = { id: ++sessionCounter, firstIds: first, entries: [], entryTrack: {}, skip: {}, keepEntry: null, total: first.length, busy: true, source: source || null };
            session = current;
            return Promise.resolve(player.play({ ids: first, serverId: api().serverId() }))
                .then(function () { return adoptFirstPart(current); })
                .then(function (adopted) { return adopted ? appendParts(current, list.slice(first.length)) : false; })
                .then(function (complete) {
                    current.busy = false;
                    if (complete) {
                        if (isRemotePlayer()) {
                            // Another device decides what it keeps (the web client drops doubles): no count of what is "queued".
                            toast(t('sent', current.total));
                            if (current.source && current.source.smart) {
                                getEndless().then(function (enabled) {
                                    if (enabled) {
                                        setTimeout(function () { toast(t('endlessRemote')); }, 1800);
                                    }
                                });
                            }
                            return;
                        }
                        toast(t('queued', current.total));
                        // A very short list may already be near its end.
                        onTrackStart();
                    }
                }, function (error) {
                    current.busy = false;
                    throw error;
                });
        }).catch(reportError);
    }

    // mode: 'next' or 'last'
    // name (optional): the title of the one track; "Play next" then says which track plays next instead of the general "queued".
    function playExtra(itemIds, mode, name) {
        if (!getPlayer()) {
            return playViaServer(itemIds, mode, name);
        }
        var options = { ids: itemIds, serverId: api().serverId() };
        return Promise.resolve(mode === 'next' ? player.queueNext(options) : player.queue(options))
            .then(function () { toast(mode === 'next' && name ? t('queueNextDone', name) : t(isRemotePlayer() ? 'sent' : 'queued', itemIds.length)); })
            .catch(reportError);
    }

    // Fallback without the web player object: the server sends a play command to this client.
    function playViaServer(itemIds, mode, name) {
        return getConfig().then(function (config) {
            var ids = mode === 'play' ? itemIds.slice(0, config.MaxQueueSize) : itemIds;
            return request('POST', 'Play', { json: { ItemIds: ids, StartIndex: 0, Mode: mode } }).then(function (result) {
                var left = itemIds.length - ids.length + result.Truncated;
                toast(left > 0 ? t('queuedTruncated', result.Queued, left) : (mode === 'next' && name ? t('queueNextDone', name) : t('queued', result.Queued)));
            });
        }).catch(reportError);
    }

    // Entries of the session whose track is no longer in the playlist leave the queue (the player's queue
    // is a copy; it does not follow changes of the playlist). Resolves when done; errors only log.
    function pruneQueue(current, skipCurrent) {
        if (!player || !current || session !== current || current.busy || !current.source
            || typeof player.removeFromPlaylist !== 'function') {
            return Promise.resolve();
        }
        if (current.pruning) {
            // One is running (it may itself have started the next track): run once more when it is through.
            current.pruneAgain = { skip: skipCurrent === true || (current.pruneAgain && current.pruneAgain.skip) };
            return Promise.resolve();
        }
        current.pruning = true;
        return request('GET', 'Playlists/' + current.source.playlistId + '/Items').then(function (result) {
            if (session !== current) {
                return null;
            }
            var ids = result.Items.map(function (row) { return row.Id; });
            // Songs this user disliked stay in the playlist but do not play for them (unless every song is disliked).
            var skipTracks = Object.keys(current.skip);
            if (current.source.skipDisliked && result.Items.some(function (row) { return !row.IsDisliked; })) {
                skipTracks = skipTracks.concat(result.Items.filter(function (row) { return row.IsDisliked; }).map(function (row) { return row.Id; }));
            }
            return queueItems().then(function (items) {
                var position = player.getCurrentPlaylistIndex();
                var stale = core.staleEntries(items, position, current.entries, ids, skipCurrent === true, skipTracks, current.keepEntry);
                if (!stale.length) {
                    return null;
                }
                var runningGone = skipCurrent === true && stale.some(function (entry) { return entry === items[position]; });
                var removeAll = function () { return removeOwn(current, stale.map(function (entry) { return entry.PlaylistItemId; })); };
                // The track that just started was taken out of the playlist meanwhile: move on, then clean up.
                if (runningGone && position < items.length - 1 && typeof player.nextTrack === 'function') {
                    return Promise.resolve(player.nextTrack()).then(removeAll);
                }
                return removeAll();
            });
        }).catch(function (error) {
            console.warn(LOG, 'could not compare the queue with the playlist', error);
        }).then(function () {
            current.pruning = false;
            var again = current.pruneAgain;
            current.pruneAgain = null;
            return again ? pruneQueue(current, again.skip) : null;
        });
    }

    // Called after tracks were taken out of a playlist (by this script or by the stock menu).
    function playlistShrank(playlistId) {
        var current = session;
        if (player && current && current.source && normalize(current.source.playlistId) === normalize(playlistId)) {
            pruneQueue(current);
        }
    }

    // Called whenever a track starts: first the queue is cleaned of removed tracks, then (endless mode) a
    // smart shuffle queue that is almost through gets a new order, which the server computes (it keeps the
    // artist of the last track from opening it and puts what was just heard at the back); it is appended,
    // so playback never stops.
    // The queue page (when it is open) follows the player: the track that just ran goes to the top of "Recently played".
    function refreshQueueView() {
        var page = document.querySelector('.nowPlayingPage');
        var view = page && page.__ptQueue;
        if (view && view.hist && view.hist.isConnected && /#\/queue/.test(window.location.hash)) {
            view.queueDecorate();
        }
    }

    function onTrackStart() {
        setTimeout(refreshQueueView, 200);
        var current = session;
        if (!player || !current || current.busy || !current.source) {
            return;
        }
        pruneQueue(current, true).then(function () { extendIfNeeded(current); refreshSmart(); });
    }

    function extendIfNeeded(current) {
        if (session !== current || current.busy || !current.source.smart) {
            return;
        }
        getEndless().then(function (enabled) {
            if (!enabled || session !== current || current.busy || isRemotePlayer()) {
                return null;
            }
            if (stockShuffleOn()) {
                // The player's own queue shuffle reordered the queue: it is no longer this smart shuffle.
                abandon(current);
                return null;
            }
            return queueItems().then(function (items) {
                if (!ownsQueue(items, current)) {
                    abandon(current);
                    return null;
                }
                var position = Math.max(0, player.getCurrentPlaylistIndex());
                if (current.busy || items.length - 1 - position > EXTEND_WHEN_REMAINING) {
                    return null;
                }
                current.busy = true;
                var before = current.total;
                // The running track and the ones still waiting count as "just played" for the new order;
                // otherwise they would open it and play twice within a few minutes.
                var pending = items.slice(position).map(function (entry) { return entry.Id; }).slice(-PENDING_LIMIT);
                var body = { After: items[items.length - 1].Id, Pending: pending };
                return request('POST', 'Playlists/' + current.source.playlistId + '/SmartShuffle', { json: body })
                    .then(function (result) { return appendParts(current, result.ItemIds); })
                    .then(function (complete) {
                        current.busy = false;
                        if (complete && current.total > before) {
                            // Before the first track has ended the list is still being filled up (a short list is "almost through" at
                            // once): that is the start, not a second round.
                            toast(position === 0 && !current.rounds ? t('queued', current.total) : t('reshuffled', current.total - before));
                        }
                        current.rounds = (current.rounds || 0) + 1;
                    });
            });
        }).catch(function (error) {
            current.busy = false;
            console.warn(LOG, 'endless mode could not extend the queue', error);
        });
    }

    // The endless switch is stored per user on the server (display preferences), so it follows the user
    // to every browser. Default: on. Nothing is kept in the browser: the server's value is read again when it is older than
    // ENDLESS_TTL (also when the tab comes back to the front), so a switch made in another browser or tab is seen here too.
    var ENDLESS_TTL = 10000;
    var endlessState = null; // { userId, preferences, promise, fetchedAt }

    function getEndless(force) {
        var userId = api().getCurrentUserId();
        var fresh = endlessState && endlessState.userId === userId && endlessState.preferences && Date.now() - endlessState.fetchedAt < ENDLESS_TTL;
        if (!fresh || force) {
            var state = { userId: userId, preferences: null, promise: null, fetchedAt: Date.now() };
            state.promise = api().getDisplayPreferences(PREFERENCES_ID, userId, PREFERENCES_ID).then(function (preferences) {
                state.preferences = preferences;
                var value = (preferences.CustomPrefs || {}).endless;
                if (value !== undefined && value !== null) {
                    return value !== 'false';
                }
                // Not set under the current name: use the value saved under the former name, if any.
                return api().getDisplayPreferences(LEGACY_PREFERENCES_ID, userId, LEGACY_PREFERENCES_ID).then(function (legacy) {
                    return (legacy.CustomPrefs || {}).endless !== 'false';
                }, function () {
                    return true;
                });
            }).catch(function (error) {
                console.warn(LOG, 'could not read the endless setting', error);
                state.fetchedAt = 0;   // read again at the next call
                return true;
            });
            endlessState = state;
        }
        return endlessState.promise;
    }

    // The per-user switch for articles behind artist names lives in the same display preferences as "Endless"
    // (key articlesAfter, default on) and shares their preferences object, so one save never wipes the other.
    function loadArticles() {
        return Promise.all([getConfig(), getEndless()]).then(function (results) {
            articleState.list = results[0].SortArticles || [];
            var value = endlessState && endlessState.preferences ? (endlessState.preferences.CustomPrefs || {}).articlesAfter : null;
            articleState.on = value === undefined || value === null ? true : value !== 'false';
            applyArtistLabels();
        }).catch(function (error) { console.warn(LOG, 'could not read the article setting', error); });
    }

    function setArticles(on) {
        articleState.on = on;
        applyArtistLabels();
        if (currentPanel) {
            currentPanel.updateView();
        }
        return getEndless().then(function () {
            var preferences = endlessState && endlessState.preferences;
            if (!preferences) {
                return null;
            }
            preferences.CustomPrefs = preferences.CustomPrefs || {};
            preferences.CustomPrefs.articlesAfter = String(on);
            return api().updateDisplayPreferences(PREFERENCES_ID, preferences, endlessState.userId, PREFERENCES_ID);
        }).catch(reportError);
    }

    // Artist tiles and list rows of the web client (library, search, home): the name text is rewritten in place.
    var labelsQueued = false;
    function applyArtistLabels() {
        document.querySelectorAll('[data-type="MusicArtist"]').forEach(function (card) {
            var target = card.querySelector('.cardText-first a') || card.querySelector('.cardText-first') || card.querySelector('.listItemBodyText');
            if (!target || target.children.length > 0) {
                return;
            }
            var text = target.textContent.trim();
            var original = target.__ptShown === text ? target.__ptOriginal : text;
            var shown = artistLabel(original);
            target.__ptOriginal = original;
            target.__ptShown = shown;
            if (shown !== text) {
                target.textContent = shown;
            }
        });
    }

    function queueArtistLabels() {
        if (labelsQueued) {
            return;
        }
        labelsQueued = true;
        requestAnimationFrame(function () {
            labelsQueued = false;
            applyArtistLabels();
        });
    }

    function setEndless(enabled) {
        // The preferences are read afresh first: the save sends the whole object, and a value that another browser changed since
        // (the articles switch, which shares it) must not be overwritten with an old copy.
        return getEndless(true).then(function () {
            var state = endlessState;
            if (!state.preferences) {
                throw new Error('The server did not return the display preferences; the endless switch was not saved.');
            }
            state.promise = Promise.resolve(enabled);
            state.fetchedAt = Date.now();
            state.preferences.CustomPrefs = state.preferences.CustomPrefs || {};
            state.preferences.CustomPrefs.endless = String(enabled);
            return api().updateDisplayPreferences(PREFERENCES_ID, state.preferences, state.userId, PREFERENCES_ID);
        }).then(function () {
            if (enabled) {
                onTrackStart();
            }
        }).catch(reportError);
    }

    // A tab that comes back to the front (or a window that gets the focus) shows the switch as the server has it now.
    // A box that was changed a moment ago keeps what the user chose (the save is on its way); every other box follows the server. A box
    // that still has the focus after it was clicked is no reason to keep it: it is set like any other.
    // maxAge: read again only when the last read is older than this (ms); without it always.
    function refreshEndlessBox(maxAge) {
        var boxes = [].slice.call(document.querySelectorAll('.pt-endless-box'));
        if (!boxes.length || !api() || !api().getCurrentUserId()) {
            return Promise.resolve();
        }
        var age = typeof maxAge === 'number' && endlessState && endlessState.userId === api().getCurrentUserId() && endlessState.preferences ? Date.now() - endlessState.fetchedAt : Infinity;
        return (age < maxAge ? getEndless() : getEndless(true)).then(function (enabled) {
            boxes.forEach(function (box) {
                if (box.isConnected && Date.now() - (box.__ptChangedAt || 0) > 3000) {
                    box.checked = enabled;
                }
            });
        });
    }
    document.addEventListener('visibilitychange', function () {
        if (document.visibilityState === 'visible') {
            refreshEndlessBox();
        }
    });
    window.addEventListener('focus', function () { refreshEndlessBox(); });
    // Pages are kept in the DOM while another one is shown, and the playlist page is shown again without being built again: every
    // page that is shown reads the switch once more when the last read is older than ENDLESS_TTL, and so does a change of the address.
    document.addEventListener('viewshow', function () { refreshEndlessBox(ENDLESS_TTL); }, true);
    window.addEventListener('hashchange', function () { setTimeout(function () { refreshEndlessBox(ENDLESS_TTL); }, 0); });

    // ------------------------------------------------------------------ playlist panel

    var currentPanel = null;

    // page: the stock details page the panel lives in, or null for the administrator's view, where
    // mount is the element that takes the panel.
    function Panel(page, playlistId, mount) {
        this.page = page;
        this.mount = mount || null;
        this.onChanged = null;   // called after image or description changed (default: reload the stock page)
        this.onNavigate = null;  // called before the panel navigates away
        this.id = playlistId;
        this.info = null;
        this.rows = [];
        this.view = [];
        this.sort = { column: 'index', descending: false };
        this.filter = '';
        this.classic = false;
        this.range = null;
        this.root = null;
        // False for video playlists and when the table is switched off: the stock list stays, the
        // toolbar still offers image, description and sharing.
        this.tableEnabled = true;
        this.isAudio = true;
    }

    Panel.prototype.stockContainer = function () {
        return this.page ? this.page.querySelector('#childrenContent') : null;
    };

    Panel.prototype.build = function () {
        ensureStyle();
        var self = this;
        var root = document.createElement('div');
        root.className = 'pt-root';
        root.innerHTML =
            '<div class="pt-toolbar">' +
            '<button type="button" class="pt-btn pt-primary pt-shuffle" aria-pressed="false" title="' + esc(t('smartShuffleHint')) + '"><span class="material-icons shuffle" aria-hidden="true"></span><span class="pt-shuffle-label">' + esc(t('smartShuffle')) + '</span></button>' +
            '<button type="button" class="pt-btn pt-queue" title="' + esc(t('queueHint')) + '"><span class="material-icons queue_music" aria-hidden="true"></span><span>' + esc(t('queueButton')) + '</span></button>' +
            '<label class="pt-endless" title="' + esc(t('endlessHint')) + '"><input type="checkbox" class="pt-endless-box" checked><span>' + esc(t('endless')) + '</span></label>' +
            '<span class="pt-filterbox"><input type="search" class="pt-input pt-filter" placeholder="' + esc(filterPlaceholder()) + '" aria-label="' + esc(t('filter')) + '">' +
            '<button type="button" class="pt-btn pt-more" data-pt-menu title="' + esc(t('more')) + '" aria-label="' + esc(t('more')) + '"><span class="material-icons more_horiz" aria-hidden="true"></span></button></span>' +
            '<span class="pt-summary"></span>' +
            '</div>' +
            '<div class="pt-hintrow"><div class="pt-reorder-hint pt-hidden"></div><div class="pt-sortbar pt-hidden"><span class="pt-sorttext"></span>' +
            '<button type="button" class="pt-btn pt-keep pt-hidden"></button><button type="button" class="pt-btn pt-stopsort pt-hidden"></button></div></div>' +
            '<div class="pt-table" role="table"><div class="pt-head" role="row"></div><div class="pt-body" role="rowgroup"></div></div>' +
            '<div class="pt-message pt-hidden"></div>';
        if (this.info && this.info.AutoKind) {
            // Automatic playlist: say so above the toolbar.
            var autoHint = document.createElement('p');
            autoHint.className = 'pt-auto-hint';
            autoHint.textContent = t(this.info.AutoKind === 'Dislikes' ? 'autoHintDislikes' : 'autoHintFavorites');
            root.insertBefore(autoHint, root.firstChild);
        }
        this.root = root;
        this.head = root.querySelector('.pt-head');
        this.body = root.querySelector('.pt-body');
        this.message = root.querySelector('.pt-message');
        this.summary = root.querySelector('.pt-summary');
        this.table = root.querySelector('.pt-table');
        this.reorderHint = root.querySelector('.pt-reorder-hint');
        this.sortBar = root.querySelector('.pt-sortbar');
        root.querySelector('.pt-keep').addEventListener('click', function () { self.askKeepSorted(); });
        root.querySelector('.pt-stopsort').addEventListener('click', function () { self.stopSorting(); });

        var stock = this.stockContainer();
        if (stock) {
            stock.parentNode.insertBefore(root, stock);
        } else {
            this.mount.appendChild(root);
        }

        if (!this.tableEnabled) {
            this.classic = true;
            this.table.classList.add('pt-hidden');
            this.summary.classList.add('pt-hidden');
            root.querySelector('.pt-filter').classList.add('pt-hidden');
            root.style.marginBottom = '0';
        }
        root.querySelector('.pt-shuffle').classList.toggle('pt-hidden', !this.isAudio);
        root.querySelector('.pt-queue').classList.toggle('pt-hidden', !this.isAudio);
        root.querySelector('.pt-queue').addEventListener('click', function () { self.navigate('#/queue'); });
        if (this.page && this.isAudio) {
            // The stock buttons of the page head: shuffle starts the smart shuffle (see the click handler below).
            var headShuffle = this.page.querySelector('.btnShuffle');
            if (headShuffle) {
                headShuffle.title = t('smartShuffle');
            }
            var headHeart = this.page.querySelector('.mainDetailButtons button[is="emby-ratingbutton"]');
            if (headHeart) {
                headHeart.title = t('heartPlaylistNote');
            }
        }
        // Endless mode needs the web player object; without it the switch would do nothing.
        root.querySelector('.pt-endless').classList.toggle('pt-hidden', !this.isAudio || !getPlayer());

        var endlessBox = root.querySelector('.pt-endless-box');
        getEndless().then(function (enabled) { endlessBox.checked = enabled; });
        endlessBox.addEventListener('change', function () {
            endlessBox.__ptChangedAt = Date.now();
            setEndless(endlessBox.checked);
        });

        root.querySelector('.pt-shuffle').addEventListener('click', function () { self.smartShuffle(); });
        root.querySelector('.pt-more').addEventListener('click', function (event) { self.showPlaylistMenu(event.currentTarget); });

        var filterTimer = null;
        root.querySelector('.pt-filter').addEventListener('input', function (event) {
            var value = event.target.value;
            clearTimeout(filterTimer);
            filterTimer = setTimeout(function () {
                self.filter = value.trim().toLowerCase();
                self.updateView();
            }, 120);
        });

        this.head.addEventListener('click', function (event) {
            var th = event.target.closest('.pt-th');
            if (th) {
                self.toggleSort(th.getAttribute('data-col'));
            }
        });

        this.body.addEventListener('pointerdown', function (event) {
            var handle = event.target.closest('[data-pt-drag]');
            if (handle && event.isPrimary && (event.pointerType !== 'mouse' || event.button === 0)) {
                self.startDrag(event, handle.closest('.pt-row'));
            }
        });

        this.body.addEventListener('click', function (event) {
            var rowElement = event.target.closest('.pt-row');
            if (!rowElement) {
                return;
            }
            var link = event.target.closest('a');
            if (link) {
                if (self.onNavigate) {
                    self.onNavigate();
                }
                handleArtistLink(event, link);
                return;
            }
            var index = Number(rowElement.getAttribute('data-i'));
            if (event.target.closest('[data-pt-dislike]')) {
                self.toggleDislike(self.view[index]);
                return;
            }
            if (event.target.closest('[data-pt-heart]')) {
                self.toggleFavorite(self.view[index]);
                return;
            }
            if (event.target.closest('[data-pt-drag]')) {
                return;
            }
            var menuButton = event.target.closest('[data-pt-menu]');
            if (menuButton) {
                self.showRowMenu(menuButton, index);
            } else {
                self.clickTrack(index);
            }
        });
    };

    Panel.prototype.visibleColumns = function () {
        var width = this.root.clientWidth || window.innerWidth;
        this.narrow = width < NARROW_WIDTH;
        this.root.classList.toggle('pt-narrow', this.narrow);
        this.shortHint = width < SHORT_HINT_WIDTH;
        this.root.classList.toggle('pt-short-hint', this.shortHint);
        return COLUMNS.filter(function (column) { return !column.hideBelow || width >= column.hideBelow; });
    };

    Panel.prototype.renderHead = function () {
        var self = this;
        var columns = this.visibleColumns();
        this.columns = columns;
        var reorder = this.canReorder();
        // The drag handle has a column of its own in front of the first column, so it never covers a control of the row.
        this.root.style.setProperty('--pt-cols', (reorder ? '2.6em ' : '') + columns.map(function (c) { return c.width; }).join(' ') + ' 2.4em');
        // The header is built anew; a column header that had the focus (sorting by keyboard) gets it back.
        var focused = document.activeElement && this.head.contains(document.activeElement) ? document.activeElement.getAttribute('data-col') : null;
        this.head.innerHTML = (reorder ? '<span></span>' : '') + columns.map(function (column) {
            var active = self.sort.column === column.id;
            var arrow = active ? '<span class="pt-arrow" aria-hidden="true">' + (self.sort.descending ? '▼' : '▲') + '</span>' : '';
            var label = column.labelKey ? t(column.labelKey) : column.label;
            var shown = column.icon ? '<span class="material-icons ' + column.icon + '" aria-hidden="true" style="font-size:1.1em;vertical-align:middle"></span>' : esc(label);
            return '<button type="button" role="columnheader" class="pt-th' + (column.align === 'right' ? ' pt-right' : '') + (column.align === 'center' ? ' pt-center' : '') + '" data-col="' + column.id + '"' +
                (column.icon ? ' title="' + esc(label) + '" aria-label="' + esc(label) + '"' : '') +
                ' aria-sort="' + (active ? (self.sort.descending ? 'descending' : 'ascending') : 'none') + '">' + shown + arrow + '</button>';
        }).join('') + '<span></span>';
        if (focused) {
            var again = this.head.querySelector('[data-col="' + focused + '"]');
            if (again) {
                again.focus({ preventScroll: true });
            }
        }
    };

    Panel.prototype.toggleSort = function (columnId) {
        if (this.sort.column !== columnId) {
            this.sort = { column: columnId, descending: false };
        } else if (!this.sort.descending) {
            this.sort.descending = true;
        } else {
            // Third click returns to playlist order.
            this.sort = { column: 'index', descending: false };
        }
        this.updateView();
    };

    Panel.prototype.updateView = function () {
        var self = this;
        if (this.classic) {
            // The stock list is shown: the table stays hidden and untouched (a resize or a switch of the menu must not build it).
            return;
        }
        var rows = this.rows;
        if (this.filter) {
            var words = this.filter.split(/\s+/);
            rows = rows.filter(function (row) {
                return words.every(function (word) { return row._search.indexOf(word) >= 0; });
            });
        } else {
            rows = rows.slice();
        }

        var column = COLUMNS.filter(function (c) { return c.id === self.sort.column; })[0] || COLUMNS[0];
        var direction = this.sort.descending ? -1 : 1;
        if (column.sortValue) {
            rows.sort(function (a, b) { return direction * (column.sortValue(a) - column.sortValue(b)) || a.Index - b.Index; });
        } else {
            var collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
            var key = column.sortText || column.text;
            rows.sort(function (a, b) { return direction * collator.compare(key(a), key(b)) || a.Index - b.Index; });
        }

        this.view = rows;
        this.range = null;
        this.renderHead();

        var fontSize = parseFloat(getComputedStyle(this.root).fontSize) || 16;
        this.rowHeight = Math.round(fontSize * (this.narrow ? 3.7 : 2.9));
        this.root.style.setProperty('--pt-rowh', this.rowHeight + 'px');
        this.body.style.height = (rows.length * this.rowHeight) + 'px';
        themeColors(this.root);
        this.updateSticky();

        var total = this.rows.length;
        var ticks = rows.reduce(function (sum, row) { return sum + (row.RunTimeTicks || 0); }, 0);
        // The stock header of the page already says "77 tracks, 5m" for the whole playlist: this line only says what a filter leaves
        // (count and length in the same style as the header), so no figure appears twice.
        this.summary.textContent = t('tracksFiltered', rows.length, total) + (ticks ? ' · ' + core.formatMinutes(ticks) : '');
        this.summary.classList.toggle('pt-hidden', this.classic || rows.length === total);
        this.message.textContent = total === 0 ? t('empty') : (rows.length === 0 ? t('noMatch') : '');
        this.message.classList.toggle('pt-hidden', rows.length > 0);
        this.table.classList.toggle('pt-hidden', total === 0);
        var editable = !!(this.info && this.info.CanEditItems && !this.info.AutoKind);
        var keepLine = this.isKeepable(editable);
        this.reorderHint.textContent = t(keepLine ? 'sortKeepLine' : (this.shortHint ? 'reorderHintShort' : 'reorderHint'));
        this.reorderHint.title = t(keepLine ? 'sortKeepLine' : 'reorderHint');
        this.reorderHint.classList.toggle('pt-keephint', keepLine);
        // The line keeps its place while it is not needed, so the table does not jump when a sort or filter is set.
        this.reorderHint.classList.toggle('pt-hidden', !editable || this.classic || total < 2);
        this.reorderHint.classList.toggle('pt-invisible', this.canReorder());
        this.renderSortBar(editable);
        this.renderRows();
    };

    // The sorting line next to the drag hint: "Keep this order" while the table is sorted by a column (and not filtered), and
    // "Always sorted by ... Stop sorting" for a playlist the server keeps in order.
    // "Keep this order" is offered while the table is sorted by a column that can be kept, without a filter.
    Panel.prototype.isKeepable = function (editable) {
        return !!(editable && !(this.info && this.info.Sort) && !this.classic && !this.filter && this.rows.length >= 2 && core.isSortableColumn(this.sort.column));
    };

    Panel.prototype.renderSortBar = function (editable) {
        var sort = this.info && this.info.Sort;
        var keepable = this.isKeepable(editable);
        var bar = this.sortBar;
        var text = bar.querySelector('.pt-sorttext');
        var keep = bar.querySelector('.pt-keep');
        var stop = bar.querySelector('.pt-stopsort');
        if (sort && !this.classic) {
            this.reorderHint.classList.add('pt-hidden');
            // A click on a column header only changes the view: the line says so, the stored order stays the one named.
            text.textContent = t('sortAlways', t(core.sortLabelKey(sort.Column, sort.Descending))) + '. ' + (core.viewDiffersFromKept(this.sort, sort) ? t('sortViewOther') + ' ' : '') + (this.info.CanEditItems ? t('sortNoDrag') : '');
        } else {
            text.textContent = '';
        }
        keep.textContent = t('sortKeep');
        keep.title = t('sortKeepHint');
        stop.textContent = t('sortStop');
        keep.classList.toggle('pt-hidden', !keepable);
        stop.classList.toggle('pt-hidden', !(sort && !this.classic && editable));
        bar.classList.toggle('pt-hidden', !(keepable || (sort && !this.classic)));
    };

    Panel.prototype.askKeepSorted = function () {
        var self = this;
        var column = this.sort.column;
        var descending = this.sort.descending;
        if (!core.isSortableColumn(column) || !this.info || !this.info.CanEditItems) {
            return;
        }
        var label = t(core.sortLabelKey(column, descending));
        openDialog(t('sortKeepTitle'), function (dialog, close) {
            var intro = document.createElement('p');
            intro.className = 'pt-hint';
            intro.textContent = t('sortKeepIntro', self.info.Name || '', label, self.rows.length);
            dialog.appendChild(intro);
            var actionRow = actions(dialog);
            var cancel = button(t('cancel'));
            var go = button(t('sortKeepGo'), 'pt-primary');
            actionRow.appendChild(cancel);
            actionRow.appendChild(go);
            cancel.addEventListener('click', function () { close(false); });
            go.addEventListener('click', function () {
                close(true);
                self.keepSorted(column, descending, label);
            });
        });
    };

    // Switches the sorting on (the server puts the playlist in order and keeps it so), then shows what it did, with a way back.
    Panel.prototype.keepSorted = function (column, descending, label) {
        var self = this;
        return request('POST', 'Playlists/' + this.id + '/Sort', { json: { Column: column, Descending: descending } })
            .then(function () { return self.reloadAfterSortChange(); })
            .then(function () {
                toastAction(t('sortDone', label), t('sortUndo'), function () { self.undoSort(); });
            })
            .catch(function (error) { reportError(error); toast(t('sortFailed')); });
    };

    Panel.prototype.undoSort = function () {
        var self = this;
        return request('POST', 'Playlists/' + this.id + '/Sort/Undo')
            .then(function () { return self.reloadAfterSortChange(); })
            .then(function () { toast(t('sortUndone')); })
            .catch(reportError);
    };

    Panel.prototype.stopSorting = function () {
        var self = this;
        return request('DELETE', 'Playlists/' + this.id + '/Sort')
            .then(function () { return self.reloadAfterSortChange(); })
            .then(function () { toast(t('sortStopped')); })
            .catch(reportError);
    };

    // The table shows the playlist order again (the sorted one), and the page knows whether the playlist is kept sorted.
    Panel.prototype.reloadAfterSortChange = function () {
        var self = this;
        this.sort = { column: 'index', descending: false };
        return request('GET', 'Playlists/' + this.id).then(function (info) {
            self.info = info;
            invalidateBadges();
            return self.load();
        });
    };

    // Drag and drop moves a row to a position of the stored order, so the table must show exactly that order: no sort
    // by a column, no filter. Automatic playlists are read-only and the stock list view (classic) has its own drag and drop.
    Panel.prototype.canReorder = function () {
        return !!(this.info && this.info.CanEditItems && !this.info.AutoKind && !this.info.Sort && !this.classic
            && !this.filter && this.sort.column === 'index' && !this.sort.descending);
    };

    // Keeps the column headers below the app's fixed top bar (legacy or modern layout), if one is showing.
    Panel.prototype.updateSticky = function () {
        var top = 0;
        if (!this.page) {
            // Inside the administrator's view the dialog scrolls, not the page.
            this.root.style.setProperty('--pt-sticky', '0px');
            return;
        }
        document.querySelectorAll('.MuiAppBar-root, .skinHeader').forEach(function (bar) {
            var rect = bar.getBoundingClientRect();
            var position = getComputedStyle(bar).position;
            if ((position === 'fixed' || position === 'sticky') && rect.height > 0 && rect.top <= 0 && rect.bottom > top) {
                top = rect.bottom;
            }
        });
        top = Math.round(top);
        if (top !== this.stickyTop) {
            this.stickyTop = top;
            this.root.style.setProperty('--pt-sticky', top + 'px');
        }
    };

    // Only the rows near the viewport exist in the DOM, so 2,000+ tracks stay fluid.
    Panel.prototype.renderRows = function () {
        if (!this.root || !this.root.isConnected || this.classic || this.root.offsetParent === null) {
            return;
        }
        var rect = this.body.getBoundingClientRect();
        var overscan = 12;
        var first = Math.max(0, Math.floor(-rect.top / this.rowHeight) - overscan);
        var last = Math.min(this.view.length, Math.ceil((window.innerHeight - rect.top) / this.rowHeight) + overscan);
        if (this.range && this.range[0] === first && this.range[1] === last) {
            return;
        }
        this.range = [first, last];

        var columns = this.columns;
        var reorder = this.canReorder();
        var hasDuration = columns.some(function (c) { return c.id === 'duration'; });
        var inOrder = !this.filter && this.sort.column === 'index' && !this.sort.descending;
        var html = '';
        for (var i = first; i < last; i++) {
            var row = this.view[i];
            html += '<div class="pt-row' + (this.drag && this.drag.row === row ? ' pt-lifted' : '') + (this.flashRow === row ? ' pt-flash' : '') + '" role="row" data-i="' + i + '" style="top:' + (i * this.rowHeight) + 'px">';
            if (reorder) {
                html += '<div class="pt-cell pt-handle-cell" role="cell">' + (row.PlaylistItemId ? '<button type="button" class="pt-iconbtn pt-drag" data-pt-drag title="' + esc(t('dragHandle')) + '" aria-label="' + esc(t('dragHandle')) +
                    '"><span class="material-icons drag_handle" aria-hidden="true"></span></button>' : '') + '</div>';
            }
            for (var c = 0; c < columns.length; c++) {
                var column = columns[c];
                var text = column.text(row);
                var cls = 'pt-cell' + (column.align === 'right' ? ' pt-right' : '') + (column.id === 'title' ? '' : ' pt-dim');
                var inner;
                if (column.id === 'dislike') {
                    inner = '<button type="button" class="pt-iconbtn pt-heart pt-dislike' + (row.IsDisliked ? ' pt-on' : '') + '" data-pt-dislike aria-pressed="' + (row.IsDisliked ? 'true' : 'false') + '" aria-label="' +
                        esc(t(row.IsDisliked ? 'removeDislike' : 'addDislike')) + '" title="' + esc(t(row.IsDisliked ? 'removeDislike' : 'addDislike')) + '"><span class="material-icons ' + (row.IsDisliked ? 'thumb_down' : 'thumb_down_off_alt') + '" aria-hidden="true"></span></button>';
                    html += '<div class="pt-cell pt-center" role="cell">' + inner + '</div>';
                    continue;
                }
                if (column.id === 'fav') {
                    inner = '<button type="button" class="pt-iconbtn pt-heart' + (row.IsFavorite ? ' pt-on' : '') + '" data-pt-heart aria-pressed="' + (row.IsFavorite ? 'true' : 'false') + '" aria-label="' +
                        esc(t(row.IsFavorite ? 'removeFavorite' : 'addFavorite')) + '"><span class="material-icons ' + (row.IsFavorite ? 'favorite' : 'favorite_border') + '" aria-hidden="true"></span></button>';
                    html += '<div class="pt-cell pt-center" role="cell">' + inner + '</div>';
                    continue;
                }
                if (column.id === 'index') {
                    // The position is only meaningful while the table shows the playlist order.
                    inner = '<span class="pt-num">' + esc(inOrder ? text : '') + '</span><span class="material-icons play_arrow pt-play" aria-hidden="true"></span>';
                } else if (column.id === 'title' && this.narrow) {
                    // Without the duration column (very narrow windows) the duration goes behind the artist.
                    var second = artistsLabel(row.Artists) + (hasDuration ? '' : ' · ' + formatDuration(row.RunTimeTicks));
                    inner = '<div class="pt-line">' + esc(text) + '</div><div class="pt-line pt-dim">' + esc(second) + '</div>';
                } else if (column.html) {
                    inner = column.html(row);
                } else {
                    var href = column.link && column.link(row);
                    inner = href ? '<a href="' + esc(href) + '">' + esc(text) + '</a>' : esc(text);
                }
                html += '<div class="' + cls + '" role="cell"' + (column.id === 'index' ? '' : ' title="' + esc(text) + '"') + '>' + inner + '</div>';
            }
            html += '<div class="pt-cell" role="cell"><button type="button" class="pt-iconbtn" data-pt-menu title="' + esc(t('rowMore', row.Name || '')) + '" aria-label="' + esc(t('rowMore', row.Name || '')) + '"><span class="material-icons more_vert" aria-hidden="true"></span></button></div></div>';
        }
        this.body.innerHTML = html;
        this.placeDropLine();
    };

    // Opening an automatic playlist: it is brought up to date first (a heart set a moment ago in another client may not be
    // written into the list yet, the background worker waits a few seconds).
    Panel.prototype.loadFresh = function () {
        var self = this;
        var fresh = this.info && this.info.AutoKind ? request('POST', 'AutoPlaylists/Sync').catch(function () { }) : Promise.resolve();
        return fresh.then(function () { return self.load(); });
    };

    // The rows of a playlist that is known to be one are asked for at the same time as its details (otherwise the second request
    // waits for the first one: with 2,500 rows about 0.3 s). The answer is used once, if it is not older than a few seconds and
    // the playlist is no automatic one (those are brought up to date first).
    var earlyRows = null;
    function prefetchRows(id) {
        var promise = request('GET', 'Playlists/' + id + '/Items');
        promise.catch(function () { });
        earlyRows = { id: normalize(id), at: Date.now(), promise: promise };
    }

    Panel.prototype.load = function () {
        var self = this;
        var early = earlyRows;
        earlyRows = null;
        var ready = early && early.id === normalize(this.id) && Date.now() - early.at < 8000 && !(this.info && this.info.AutoKind) ? early.promise : null;
        return (ready || request('GET', 'Playlists/' + this.id + '/Items')).then(function (result) {
            result.Items.forEach(function (row) {
                row._search = (row.Name + '\n' + (row.Artists || []).join('\n') + '\n' + (row.Album || '')).toLowerCase();
            });
            self.rows = result.Items;
            self.updateHead();
            self.updateView();
        });
    };

    // The stock page head shows "1,363 tracks 1h 31m" from the time the page was loaded. When the number of songs changed since
    // (a heart taken back on "Favoriten", a song removed or added), the head is brought up to date.
    Panel.prototype.updateHead = function () {
        var page = this.page;
        var primary = page && page.querySelector('.itemMiscInfo-primary');
        if (!primary || !this.isAudio) {
            return;
        }
        this.keepHeadVisible(primary);
        var items = primary.querySelectorAll('.mediaInfoItem');
        if (!items.length) {
            // The stock page showed nothing for an empty playlist: the two entries are made, like the stock ones.
            for (var n = 0; n < 2; n++) {
                var made = document.createElement('div');
                made.className = 'mediaInfoItem';
                primary.appendChild(made);
            }
            items = primary.querySelectorAll('.mediaInfoItem');
        }
        var count = this.rows.length;
        var shown = parseInt(String(items[0].textContent).replace(/[^\d]/g, ''), 10);
        if (shown === count) {
            primary.classList.remove('pt-head-pending');
            return;
        }
        var lang = uiLanguage();
        // The words come from the plugin's texts in the language of the web client (the same as the line under the filter); the
        // duration keeps the stock form "1h 31m" and is left out when there is no song.
        items[0].textContent = t(core.countKey(count), count.toLocaleString(lang));
        if (items[1]) {
            items[1].textContent = core.headDuration(this.rows.reduce(function (sum, row) { return sum + (row.RunTimeTicks || 0); }, 0), count);
            items[1].classList.toggle('pt-hidden', count === 0);
        }
        primary.classList.remove('pt-head-pending');
    };

    // The stock page hides the head line ("0 tracks", with an empty list, or again a moment after a change) with the class "hide".
    // While the plugin writes the count the line stays visible: the class is taken off again whenever the stock page sets it.
    Panel.prototype.keepHeadVisible = function (primary) {
        var self = this;
        primary.classList.remove('hide');
        if (primary.__ptKeep) {
            return;
        }
        primary.__ptKeep = new MutationObserver(function () {
            if (primary.classList.contains('hide') && self.page && self.page.__ptPanel === self && self.isAudio && self.rows) {
                primary.classList.remove('hide');
            }
        });
        primary.__ptKeep.observe(primary, { attributes: true, attributeFilter: ['class'] });
    };

    Panel.prototype.setClassic = function (classic) {
        this.classic = classic;
        this.table.classList.toggle('pt-hidden', classic || this.rows.length === 0);
        this.message.classList.toggle('pt-hidden', classic || this.view.length > 0);
        this.root.querySelector('.pt-filter').classList.toggle('pt-hidden', classic);
        this.summary.classList.toggle('pt-hidden', classic || this.view.length === this.rows.length);
        var stock = this.stockContainer();
        stock.classList.toggle('pt-hidden', !classic);
        var container = stock.querySelector('.itemsContainer');
        if (container && container.refreshItems) {
            container.refreshItems();
        }
        if (!classic) {
            this.load().catch(reportError);
        }
    };

    Panel.prototype.viewIds = function () {
        return this.view.map(function (row) { return row.Id; });
    };

    // "Smart shuffle is on" for a playlist means: the queue the player holds right now is a smart shuffle of that
    // playlist that this script filled (and the player's own queue shuffle is off, which would reorder it). It is
    // read from the live session, not remembered: it ends when something else is played or the queue is cleared.
    function smartActive(playlistId) {
        var current = session;
        if (!player || !current || !current.source || !current.source.smart
            || normalize(current.source.playlistId) !== normalize(playlistId)) {
            return Promise.resolve(false);
        }
        if (stockShuffleOn()) {
            return Promise.resolve(false);
        }
        if (current.busy && current.entries.length === 0) {
            return Promise.resolve(true); // the first part is on its way
        }
        return queueItems().then(function (items) { return session === current && ownsQueue(items, current); }, function () { return false; });
    }

    // The player's own "shuffle queue" toggle (button in the playback bar): it reorders the queue randomly.
    function stockShuffleOn() {
        try {
            return !!player && typeof player.getQueueShuffleMode === 'function' && player.getQueueShuffleMode() === 'Shuffle';
        } catch (error) {
            return false;
        }
    }

    Panel.prototype.refreshSmart = function () {
        var self = this;
        if (!this.root || !this.root.isConnected || !this.isAudio) {
            return Promise.resolve();
        }
        return smartActive(this.id).then(function (active) {
            var element = self.root.querySelector('.pt-shuffle');
            if (!element) {
                return;
            }
            element.classList.toggle('pt-active', active);
            element.setAttribute('aria-pressed', active ? 'true' : 'false');
            element.title = active ? t('smartShuffleOnHint') : t('smartShuffleHint');
            var label = element.querySelector('.pt-shuffle-label');
            if (label) {
                label.textContent = active ? t('smartShuffleOn') : t('smartShuffle');
            }
        });
    };

    function refreshSmart() {
        if (currentPanel) {
            currentPanel.refreshSmart();
        }
    }

    // Where a queue of this panel comes from. Disliked songs are skipped for this user, except on the playlist of
    // dislikes itself (all its songs are disliked).
    Panel.prototype.source = function (smart, explicitFirst) {
        return { playlistId: this.id, smart: smart, skipDisliked: !(this.info && this.info.AutoKind === 'Dislikes'), explicitFirst: explicitFirst === true };
    };

    // The ids shown in the table from a row on; later disliked songs are left out, the row itself stays.
    Panel.prototype.idsFrom = function (index) {
        var skip = this.source(false).skipDisliked;
        return this.view.filter(function (row, i) { return i === index || (i > index && !(skip && row.IsDisliked)); }).map(function (row) { return row.Id; });
    };

    Panel.prototype.playFrom = function (index) {
        playAll(this.idsFrom(index), 0, this.source(false, true)).then(refreshSmart);
    };

    // A click on a track row: while smart shuffle is on for this playlist the track plays first and the rest
    // stays shuffled; otherwise the list plays from the track in the order shown.
    Panel.prototype.clickTrack = function (index) {
        var self = this;
        var row = this.view[index];
        var plain = function () { return playAll(self.idsFrom(index), 0, self.source(false, true)).then(refreshSmart); };
        if (!this.isAudio || !getPlayer()) {
            plain();
            return;
        }
        smartActive(this.id).then(function (active) {
            return active ? self.smartFrom(row.Id) : plain();
        }).catch(reportError);
    };

    // The clicked track first, then the smart shuffle order of the rest.
    Panel.prototype.smartFrom = function (firstId) {
        var source = this.source(true, true);
        return request('GET', 'Playlists/' + this.id + '/SmartShuffle', { query: { after: firstId } })
            .then(function (result) {
                var rest = result.ItemIds.filter(function (id) { return normalize(id) !== normalize(firstId); });
                return playAll([firstId].concat(rest), 0, source);
            })
            .then(refreshSmart)
            .catch(reportError);
    };

    Panel.prototype.smartShuffle = function () {
        var buttonElement = this.root.querySelector('.pt-shuffle');
        buttonElement.disabled = true;
        var source = this.source(true, false);
        var id = this.id;
        // The order comes from the server, which can take a moment. If the user starts something else
        // meanwhile, that wins and the shuffle is dropped.
        queueStamp()
            .then(function (stamp) {
                return request('GET', 'Playlists/' + id + '/SmartShuffle').then(function (result) {
                    return startedSomethingElse(stamp).then(function (other) {
                        return other ? null : playAll(result.ItemIds, 0, source);
                    });
                });
            })
            .catch(reportError)
            .then(function () { buttonElement.disabled = false; refreshSmart(); });
    };

    // The ids of the whole playlist in its stored order, whatever sort or filter the table shows.
    Panel.prototype.playInOrder = function () {
        var source = this.source(false, false);
        return playAll(core.playOrderIds(this.rows, source.skipDisliked), 0, source).then(refreshSmart);
    };

    // The page head's stock Play button on a music playlist plays the whole playlist in its stored order from the first song and
    // ends a running smart shuffle. The stock button asks the server for the first 300 entries only and does not leave out
    // the songs the user disliked.
    document.addEventListener('click', function (event) {
        var target = event.target && event.target.closest && event.target.closest('.itemDetailPage .mainDetailButtons .btnPlay');
        var page = target && target.closest('.itemDetailPage');
        var panel = page && page.__ptPanel;
        if (panel && panel.isAudio && panel.rows && panel.rows.length && panel.root && panel.root.isConnected && getPlayer()) {
            event.preventDefault();
            event.stopImmediatePropagation();
            panel.playInOrder().catch(reportError);
        }
    }, true);

    // The page head's stock Shuffle button on a music playlist starts the smart shuffle too, so there is one
    // shuffle on the page (the stock one would play a plain random order).
    document.addEventListener('click', function (event) {
        var target = event.target && event.target.closest && event.target.closest('.itemDetailPage .btnShuffle');
        var page = target && target.closest('.itemDetailPage');
        var panel = page && page.__ptPanel;
        if (panel && panel.isAudio && panel.root && panel.root.isConnected && getPlayer()) {
            event.preventDefault();
            event.stopImmediatePropagation();
            panel.smartShuffle();
        }
    }, true);

    // A heart on the playlist itself marks the playlist, not its songs: say so once the click is through.
    document.addEventListener('click', function (event) {
        var target = event.target && event.target.closest && event.target.closest('.itemDetailPage .mainDetailButtons button[is="emby-ratingbutton"]');
        var page = target && target.closest('.itemDetailPage');
        var panel = page && page.__ptPanel;
        if (panel && panel.isAudio && panel.root && panel.root.isConnected) {
            setTimeout(function () { toast(t('heartPlaylistNote')); }, 500);
        }
    }, true);

    // Sets heart and thumb of a song on every loaded row of it.
    Panel.prototype.setMarks = function (row, favorite, disliked) {
        this.rows.forEach(function (other) {
            if (normalize(other.Id) === normalize(row.Id)) {
                other.IsFavorite = favorite;
                other.IsDisliked = disliked;
            }
        });
        this.range = null;
        this.renderRows();
    };

    // Hearts a song of the table (same call as the stock heart button). A heart takes a dislike back: the two exclude
    // each other (the Dislike plugin does the same on the server).
    Panel.prototype.toggleFavorite = function (row) {
        var self = this;
        var want = !row.IsFavorite;
        var before = { fav: row.IsFavorite, dis: row.IsDisliked };
        var client = api();
        var userId = client.getCurrentUserId();
        this.setMarks(row, want, want ? false : row.IsDisliked);
        var steps = want && before.dis ? Promise.resolve(client.clearUserItemRating(userId, row.Id)) : Promise.resolve();
        steps.then(function () { return client.updateFavoriteStatus(userId, row.Id, want); }).then(function () {
            return self.afterMarkChange();
        }).catch(function (error) {
            self.setMarks(row, before.fav, before.dis);
            reportError(error);
        });
    };

    // The thumb down of a song of the table: the song stays in the playlist and is skipped in this user's queue.
    Panel.prototype.toggleDislike = function (row) {
        var self = this;
        var want = !row.IsDisliked;
        var before = { fav: row.IsFavorite, dis: row.IsDisliked };
        var client = api();
        var userId = client.getCurrentUserId();
        this.setMarks(row, want ? false : row.IsFavorite, want);
        var steps = want && before.fav ? Promise.resolve(client.updateFavoriteStatus(userId, row.Id, false)) : Promise.resolve();
        steps.then(function () {
            return want ? client.updateUserItemRating(userId, row.Id, false) : client.clearUserItemRating(userId, row.Id);
        }).then(function () {
            return self.afterMarkChange();
        }).catch(function (error) {
            self.setMarks(row, before.fav, before.dis);
            reportError(error);
        });
    };

    Panel.prototype.afterMarkChange = function () {
        if (this.info && this.info.AutoKind) {
            // An automatic list mirrors the marks: it follows through a sync.
            var self = this;
            return request('POST', 'AutoPlaylists/Sync').then(function () { return self.load(); });
        }
        return null;
    };

    // Dislikes set anywhere in the web client (playback bar, queue page, the Dislike plugin's menu, this table) go
    // through these two calls of the API client. After one, the running queue is cleaned: the song leaves it (and is
    // skipped when it is the running one).
    function hookRatings() {
        var client = api();
        if (!client || client.__ptRatings) {
            return;
        }
        client.__ptRatings = true;
        ['updateUserItemRating', 'clearUserItemRating'].forEach(function (name) {
            var original = client[name];
            if (typeof original !== 'function') {
                return;
            }
            client[name] = function (userId, itemId) {
                var result = original.apply(this, arguments);
                Promise.resolve(result).then(function () {
                    var current = session;
                    if (current && current.source && current.source.skipDisliked) {
                        if (current.keepEntry && normalize(current.entryTrack[current.keepEntry]) === normalize(itemId)) {
                            current.keepEntry = null; // rating the song that was started on purpose ends its exemption
                        }
                        pruneQueue(current, true);
                    }
                }, function () { });
                return result;
            };
        });
    }

    // Moves and removals go through the plugin: its rights also cover administrators, whom the stock
    // endpoints refuse on playlists of other users.
    Panel.prototype.edit = function (method, path, query) {
        var self = this;
        return request(method, 'Playlists/' + this.id + '/' + path, { query: query })
            .then(function () {
                if (method === 'DELETE' && path === 'Items') {
                    playlistShrank(self.id);
                }
                invalidateBadges();
                return self.load();
            })
            .catch(reportError);
    };

    Panel.prototype.navigate = function (hash) {
        if (this.onNavigate) {
            this.onNavigate();
        }
        window.location.hash = hash;
    };

    // ---- drag and drop of a row (mouse and touch: pointer events on the handle; the table's rows are drawn only near the
    // viewport, so the dragged row is a floating copy and the target comes from the pointer position, not from the DOM)

    function scrollParentOf(element) {
        for (var node = element.parentElement; node && node !== document.body; node = node.parentElement) {
            var overflow = getComputedStyle(node).overflowY;
            if ((overflow === 'auto' || overflow === 'scroll') && node.scrollHeight > node.clientHeight) {
                return node;
            }
        }
        return null;
    }

    Panel.prototype.startDrag = function (event, rowElement) {
        var self = this;
        var index = rowElement ? Number(rowElement.getAttribute('data-i')) : -1;
        var row = this.view[index];
        if (!row || !row.PlaylistItemId || !this.canReorder() || this.drag) {
            return;
        }
        event.preventDefault();
        var rect = rowElement.getBoundingClientRect();
        var ghost = rowElement.cloneNode(true);
        ghost.classList.add('pt-ghost');
        ghost.style.width = rect.width + 'px';
        ghost.style.height = rect.height + 'px';
        ghost.style.left = rect.left + 'px';
        ghost.style.top = rect.top + 'px';
        ghost.removeAttribute('data-i');
        this.root.appendChild(ghost);
        var line = document.createElement('div');
        line.className = 'pt-dropline';
        // The target position is written on the floating copy itself, at its front: the copy follows the pointer and covers the
        // spot where the row lands, so a label at the line would be hidden behind it.
        var label = document.createElement('span');
        label.className = 'pt-droplabel';
        ghost.appendChild(label);
        var drag = this.drag = {
            id: row.PlaylistItemId, row: row, name: row.Name, ghost: ghost, line: line, pointerId: event.pointerId,
            offset: event.clientY - rect.top, y: event.clientY, scroller: scrollParentOf(this.body), frame: 0
        };
        rowElement.classList.add('pt-lifted');
        try {
            this.body.setPointerCapture(event.pointerId);
        } catch (error) {
            // not every pointer can be captured; the document listeners below still follow it
        }
        drag.onMove = function (moveEvent) {
            if (moveEvent.pointerId === drag.pointerId) {
                drag.y = moveEvent.clientY;
                self.dragUpdate();
            }
        };
        drag.onEnd = function (endEvent) {
            if (endEvent.pointerId === drag.pointerId) {
                self.endDrag(endEvent.type === 'pointerup');
            }
        };
        drag.onKey = function (keyEvent) {
            if (keyEvent.key === 'Escape') {
                self.endDrag(false);
            }
        };
        this.body.addEventListener('pointermove', drag.onMove);
        this.body.addEventListener('pointerup', drag.onEnd);
        this.body.addEventListener('pointercancel', drag.onEnd);
        document.addEventListener('keydown', drag.onKey, true);
        this.dragUpdate();
        var tick = function () {
            if (self.drag !== drag) {
                return;
            }
            var bounds = drag.scroller ? drag.scroller.getBoundingClientRect() : { top: 0, bottom: window.innerHeight };
            var top = Math.max(bounds.top, drag.scroller ? 0 : (self.stickyTop || 0) + self.rowHeight);
            var step = core.edgeScroll(drag.y, top, Math.min(bounds.bottom, window.innerHeight), Math.round(self.rowHeight * 1.5), 28);
            if (step) {
                if (drag.scroller) {
                    drag.scroller.scrollTop += step;
                } else {
                    window.scrollBy(0, step);
                }
                self.renderRows();
                self.dragUpdate();
            }
            drag.frame = requestAnimationFrame(tick);
        };
        drag.frame = requestAnimationFrame(tick);
    };

    Panel.prototype.dragTarget = function () {
        var drag = this.drag;
        return core.dropIndex(drag.y, this.body.getBoundingClientRect().top, this.rowHeight, this.view.length);
    };

    Panel.prototype.dragUpdate = function () {
        var drag = this.drag;
        if (!drag) {
            return;
        }
        drag.ghost.style.top = (drag.y - drag.offset) + 'px';
        this.placeDropLine();
    };

    // The drop line is part of the table body, which is rebuilt while scrolling: it is put in again after every render.
    Panel.prototype.placeDropLine = function () {
        var drag = this.drag;
        if (!drag) {
            return;
        }
        var from = this.view.indexOf(drag.row);
        drag.target = this.dragTarget();
        drag.ghost.querySelector('.pt-droplabel').textContent = t('dropTo', drag.target + 1);
        drag.line.style.top = (core.dropSlot(from < 0 ? drag.target : from, drag.target) * this.rowHeight) + 'px';
        this.body.appendChild(drag.line);
    };

    Panel.prototype.endDrag = function (drop) {
        var drag = this.drag;
        if (!drag) {
            return;
        }
        var target = drag.target;
        this.drag = null;
        cancelAnimationFrame(drag.frame);
        this.body.removeEventListener('pointermove', drag.onMove);
        this.body.removeEventListener('pointerup', drag.onEnd);
        this.body.removeEventListener('pointercancel', drag.onEnd);
        document.removeEventListener('keydown', drag.onKey, true);
        try {
            this.body.releasePointerCapture(drag.pointerId);
        } catch (error) {
            // already released
        }
        drag.ghost.remove();
        drag.line.remove();
        this.range = null;
        this.renderRows();
        if (drop) {
            this.moveEntry(drag.row, target);
        }
    };

    // Puts an entry at a position (0-based) of the stored order. The table shows the move at once; the answer of the server
    // and a fresh read of the playlist then decide what stays (another user or the automatic sync may have changed it).
    Panel.prototype.moveEntry = function (moved, target) {
        var self = this;
        // The row object is looked up first: a track that is in the list twice has the same entry id on both rows.
        var from = this.rows.indexOf(moved);
        if (from < 0) {
            from = this.rows.findIndex(function (row) { return row.PlaylistItemId === moved.PlaylistItemId; });
        }
        if (from < 0 || from === target || target < 0 || target >= this.rows.length) {
            return Promise.resolve();
        }
        var entryId = this.rows[from].PlaylistItemId;
        this.rows = core.moveInList(this.rows, from, target);
        this.rows.forEach(function (row, i) { row.Index = i; });
        this.updateView();
        this.reveal(this.rows[target]);
        return request('POST', 'Playlists/' + this.id + '/Items/' + entryId + '/Move/' + target)
            .catch(reportError)
            .then(function () { invalidateBadges(); })
            .then(function () { return self.load(); })
            .then(function () {
                // The rows were read again: find the moved one by its entry and position.
                var now = self.rows[target] && self.rows[target].PlaylistItemId === entryId ? self.rows[target] : self.rows.filter(function (row) { return row.PlaylistItemId === entryId; })[0];
                if (now) {
                    self.reveal(now);
                }
            })
            .catch(reportError);
    };

    // Scrolls a row into view (the table draws only the rows near the viewport) and lights it up for a moment.
    Panel.prototype.reveal = function (row) {
        var self = this;
        var index = this.view.indexOf(row);
        if (index < 0) {
            return;
        }
        this.flashRow = row;
        var top = this.body.getBoundingClientRect().top + index * this.rowHeight;
        var scroller = scrollParentOf(this.body);
        var area = scroller ? scroller.getBoundingClientRect() : { top: 0, bottom: window.innerHeight };
        var headroom = (scroller ? 0 : (this.stickyTop || 0)) + this.rowHeight * 2.6;
        if (top < area.top + headroom || top + this.rowHeight > area.bottom - this.rowHeight) {
            var delta = top - (area.top + (area.bottom - area.top) / 2);
            if (scroller) {
                scroller.scrollTop += delta;
            } else {
                window.scrollBy(0, delta);
            }
        }
        this.range = null;
        this.renderRows();
        clearTimeout(this.flashTimer);
        this.flashTimer = setTimeout(function () {
            self.flashRow = null;
            self.range = null;
            self.renderRows();
        }, 2600);
    };

    // "Move to position …": for long playlists, where dragging is slow.
    Panel.prototype.askPosition = function (row) {
        var self = this;
        var count = this.rows.length;
        openDialog(t('moveToTitle'), function (dialog, close) {
            var intro = document.createElement('p');
            intro.className = 'pt-hint';
            intro.textContent = t('moveToIntro', row.Name || '', count);
            var input = document.createElement('input');
            input.type = 'number';
            input.className = 'pt-input';
            input.min = '1';
            input.max = String(count);
            input.step = '1';
            input.value = String(row.Index + 1);
            input.setAttribute('aria-label', t('moveToTitle'));
            var invalid = document.createElement('p');
            invalid.className = 'pt-hint pt-hidden';
            invalid.setAttribute('role', 'alert');
            invalid.textContent = t('moveToInvalid', count);
            dialog.appendChild(intro);
            dialog.appendChild(input);
            dialog.appendChild(invalid);
            var actionRow = actions(dialog);
            var cancel = button(t('cancel'));
            var go = button(t('moveToGo'), 'pt-primary');
            actionRow.appendChild(cancel);
            actionRow.appendChild(go);
            cancel.addEventListener('click', function () { close(false); });
            input.addEventListener('input', function () { invalid.classList.add('pt-hidden'); });
            var submit = function () {
                var target = core.positionToIndex(input.value, count);
                if (target < 0) {
                    invalid.classList.remove('pt-hidden');
                    input.focus();
                    return;
                }
                close(true);
                if (target !== row.Index) {
                    self.moveEntry(row, target).then(function () { toast(t('moveToDone', row.Name || '', target + 1)); });
                }
            };
            go.addEventListener('click', submit);
            input.addEventListener('keydown', function (event) {
                if (event.key === 'Enter') {
                    event.preventDefault();
                    submit();
                }
            });
            setTimeout(function () { input.select(); }, 0);
        });
    };

    Panel.prototype.showRowMenu = function (anchor, index) {
        var self = this;
        var row = this.view[index];
        var items = [
            { label: t('playFromHere'), icon: 'play_arrow', run: function () { self.playFrom(index); } },
            { label: t('playNext'), icon: 'playlist_play', run: function () { playExtra([row.Id], 'next', row.Name); } },
            { label: t('addToQueue'), icon: 'queue_music', run: function () { playExtra([row.Id], 'last'); } },
            { label: t('addToPlaylist'), icon: 'playlist_add', run: function () { playlistsDialog(row.Id, row.Name); } }
        ];
        if (row.AlbumId) {
            items.push({ label: t('openAlbum'), icon: 'album', run: function () { self.navigate('#/details?id=' + row.AlbumId + '&serverId=' + api().serverId()); } });
        }
        if (this.info.CanEditItems && row.PlaylistItemId) {
            var count = this.rows.length;
            items.push(null);
            var movable = !this.info.Sort;
            if (movable && row.Index > 0) {
                items.push({ label: t('moveTop'), icon: 'vertical_align_top', run: function () { self.edit('POST', 'Items/' + row.PlaylistItemId + '/Move/0'); } });
                items.push({ label: t('moveUp'), icon: 'arrow_upward', run: function () { self.edit('POST', 'Items/' + row.PlaylistItemId + '/Move/' + (row.Index - 1)); } });
            }
            if (movable && row.Index < count - 1) {
                items.push({ label: t('moveDown'), icon: 'arrow_downward', run: function () { self.edit('POST', 'Items/' + row.PlaylistItemId + '/Move/' + (row.Index + 1)); } });
                items.push({ label: t('moveBottom'), icon: 'vertical_align_bottom', run: function () { self.edit('POST', 'Items/' + row.PlaylistItemId + '/Move/' + (count - 1)); } });
            }
            if (movable && count > 1) {
                items.push({ label: t('moveTo'), icon: 'swap_vert', run: function () { self.askPosition(row); } });
            }
            items.push({ label: t('remove'), icon: 'playlist_remove', run: function () { self.edit('DELETE', 'Items', { entryIds: row.PlaylistItemId }); } });
        }
        if (this.info.AutoKind && this.info.IsAutoSubject && row.Id) {
            // The list mirrors hearts and ratings: the song leaves it when the mark is taken back.
            var favorites = this.info.AutoKind !== 'Dislikes';
            items.push(null);
            items.push({
                label: t(favorites ? 'removeFavorite' : 'removeDislike'),
                icon: favorites ? 'favorite_border' : 'thumb_down_off_alt',
                run: function () {
                    removeMark(favorites, row.Id)
                        .then(function () { return request('POST', 'AutoPlaylists/Sync'); })
                        .then(function () { return self.load(); })
                        .catch(reportError);
                }
            });
        }
        showMenu(anchor, items);
    };

    // Takes back a heart or a dislike through the stock API, so every other consumer of the change
    // (the server's own events, other plugins) sees it like a change made by any client.
    function removeMark(favorite, itemId) {
        var client = api();
        var userId = client.getCurrentUserId();
        if (favorite && typeof client.updateFavoriteStatus === 'function') {
            return Promise.resolve(client.updateFavoriteStatus(userId, itemId, false));
        }
        if (!favorite && typeof client.clearUserItemRating === 'function') {
            return Promise.resolve(client.clearUserItemRating(userId, itemId));
        }
        var path = favorite ? 'UserFavoriteItems/' + itemId : 'UserItems/' + itemId + '/Rating';
        return Promise.resolve(client.ajax({ type: 'DELETE', url: client.getUrl(path) }));
    }

    Panel.prototype.showPlaylistMenu = function (anchor) {
        var self = this;
        var items = [];
        if (this.info.CanManage) {
            items.push({ label: t('editDetails'), icon: 'image', run: function () { detailsDialog(self); } });
            items.push({ label: t('badgeMenu'), icon: 'palette', run: function () { badgeDialog(self); } });
        }
        if (this.info.CanShare) {
            items.push({ label: t('shareUsers'), icon: 'group', run: function () { shareDialog(self); } });
        }
        if (articleState.list.length) {
            items.push({ label: t(articleState.on ? 'articlesOn' : 'articlesOff'), icon: 'sort_by_alpha', run: function () { setArticles(!articleState.on); } });
        }
        if (this.isAudio) {
            items.push({ label: t('exportM3u'), icon: 'file_download', run: function () { exportM3u(self); } });
            items.push({ label: t('importM3u'), icon: 'file_upload', run: function () { importDialog(self); } });
        }
        if (this.tableEnabled && this.page) {
            items.push(null);
            items.push(this.classic
                ? { label: t('tableView'), icon: 'table_rows', run: function () { self.setClassic(false); } }
                : { label: t('classicView'), icon: 'view_list', run: function () { self.setClassic(true); } });
        }
        if (this.page && this.config && this.config.IsAdministrator) {
            items.push(null);
            items.push({ label: t('allPlaylists'), icon: 'admin_panel_settings', run: function () { openAdmin(); } });
        }
        if (items.length) {
            showMenu(anchor, items);
        }
    };

    // ------------------------------------------------------------------ count badge on playlist cards
    //
    // Every playlist card of the web client (library, home, search) shows the number of entries at the top right, in the place
    // and shape of the stock unplayed-items indicator, which it replaces. Counts and colours of the visible cards come from one
    // request (GET Badges?ids=...) and are cached for a short time.

    var BADGE_TTL = 30000;
    var BADGE_BATCH = 100;
    var BADGE_DEFAULT = '#00A4DC';
    var BADGE_PALETTE = ['#000000', '#616161', '#C62828', '#E53935', '#EF6C00', '#FBC02D', '#2E7D32', '#43A047', '#00A4DC', '#1565C0', '#6A1B9A', '#D81B60'];
    var badgeCache = {};
    var badgeTimer = null;

    // Marks every cached count as old: the cards keep showing it until the fresh one arrives (no flicker, no empty cards).
    function invalidateBadges() {
        Object.keys(badgeCache).forEach(function (id) { badgeCache[id].time = 0; });
        queueBadges();
    }

    function queueBadges() {
        if (badgeTimer) {
            return;
        }
        badgeTimer = setTimeout(function () {
            badgeTimer = null;
            try {
                scanBadges();
            } catch (error) {
                console.warn(LOG, error);
            }
        }, 120);
    }

    function applyBadge(card, info) {
        var background = core.normalizeHex(info.Color) || BADGE_DEFAULT;
        var foreground = core.textColorFor(background, info.TextColor);
        var text = core.formatCount(info.Count);
        var key = text + '|' + background + '|' + foreground;
        var badge = card.querySelector('.pt-count');
        var stock = card.querySelectorAll('.countIndicator');
        if (badge && stock.length === 0 && card.getAttribute('data-pt-badge') === key) {
            return;
        }
        stock.forEach(function (element) { element.remove(); });
        if (!badge) {
            var container = card.querySelector('.cardIndicators');
            if (!container) {
                var host = card.querySelector('.cardImageContainer') || card.querySelector('.cardScalable') || card;
                container = document.createElement('div');
                container.className = 'cardIndicators';
                host.appendChild(container);
            }
            badge = document.createElement('div');
            badge.className = 'indicator pt-count';
            container.insertBefore(badge, container.firstChild);
        }
        badge.textContent = text;
        badge.style.background = background;
        badge.style.color = foreground;
        card.setAttribute('data-pt-badge', key);
    }

    function scanBadges() {
        if (!api() || !api().getCurrentUserId()) {
            return;
        }
        ensureStyle();   // the badge rules must be on the page also where no table or dialog was opened (library, home, search)
        var now = Date.now();
        var cards = [].slice.call(document.querySelectorAll('.card[data-type="Playlist"][data-id]'));
        var missing = [];
        cards.forEach(function (card) {
            var id = normalize(card.getAttribute('data-id'));
            var entry = badgeCache[id];
            // What is known is shown at once, even when it is old; an old or missing count is asked for again.
            var plan = core.badgePlan(entry, now, BADGE_TTL);
            if (plan.show) {
                applyBadge(card, entry.info);
            }
            if (plan.fetch && missing.indexOf(id) < 0) {
                missing.push(id);
            }
        });
        for (var i = 0; i < missing.length; i += BADGE_BATCH) {
            fetchBadges(missing.slice(i, i + BADGE_BATCH));
        }
    }

    function fetchBadges(ids) {
        ids.forEach(function (id) { badgeCache[id] = { pending: true, time: Date.now(), info: (badgeCache[id] || {}).info }; });
        request('GET', 'Badges', { query: { ids: ids.join(',') } }).then(function (list) {
            var seen = {};
            list.forEach(function (info) {
                seen[normalize(info.Id)] = true;
                badgeCache[normalize(info.Id)] = { info: info, time: Date.now() };
            });
            ids.forEach(function (id) { if (!seen[id]) { badgeCache[id] = { info: null, time: Date.now() }; } });
            scanBadges();
        }).catch(function () {
            // keep what was known; the next scan asks again
            ids.forEach(function (id) { badgeCache[id] = { info: (badgeCache[id] || {}).info, time: Date.now() }; });
        });
    }

    function badgePreviewHtml(background, foreground, count) {
        return '<div class="indicator pt-count" style="background:' + esc(background) + ';color:' + esc(foreground) + '">' + esc(core.formatCount(count)) + '</div>';
    }

    // The dialog "Badge colours" of the playlist menu: colour of the badge and of the number, each from a palette or as a
    // code, with a live preview and a warning (not a block) when the pair is hard to read.
    function badgeDialog(panel) {
        request('GET', 'Badges', { query: { ids: panel.id } }).then(function (list) {
            var current = list[0] || {};
            var state = { color: core.normalizeHex(current.Color), text: core.normalizeHex(current.TextColor) };
            var count = current.Count || 0;
            openDialog(t('badgeTitle'), function (dialog, close) {
                var wrapper = document.createElement('div');
                wrapper.innerHTML = '<p class="pt-hint">' + esc(t('badgeIntro')) + '</p>' +
                    '<div class="pt-badge-preview"><span class="pt-badge-sample"></span><span class="pt-hint pt-contrast"></span></div>' +
                    '<label>' + esc(t('badgeColor')) + '</label><div class="pt-swatches" data-kind="color"></div>' +
                    '<input type="text" class="pt-input pt-hex-color" maxlength="7" autocomplete="off" placeholder="' + esc(t('badgeHex')) + '" aria-label="' + esc(t('badgeHex')) + '">' +
                    '<p class="pt-field-error pt-invisible" data-for="color" role="alert">&nbsp;</p>' +
                    '<div class="pt-actions" style="justify-content:flex-start;margin:.4em 0"><button type="button" class="pt-btn pt-suggest">' + esc(t('badgeSuggest')) + '</button><button type="button" class="pt-btn pt-reset">' + esc(t('badgeReset')) + '</button></div>' +
                    '<label>' + esc(t('badgeText')) + '</label><div class="pt-swatches" data-kind="text"></div>' +
                    '<input type="text" class="pt-input pt-hex-text" maxlength="7" autocomplete="off" placeholder="' + esc(t('badgeHex')) + '" aria-label="' + esc(t('badgeHex')) + '">' +
                    '<p class="pt-field-error pt-invisible" data-for="text" role="alert">&nbsp;</p>';
                dialog.appendChild(wrapper);
                var preview = wrapper.querySelector('.pt-badge-sample');
                var contrast = wrapper.querySelector('.pt-contrast');
                var errors = { color: wrapper.querySelector('.pt-field-error[data-for="color"]'), text: wrapper.querySelector('.pt-field-error[data-for="text"]') };
                var hexColor = wrapper.querySelector('.pt-hex-color');
                var hexText = wrapper.querySelector('.pt-hex-text');
                function swatches(kind) {
                    var box = wrapper.querySelector('.pt-swatches[data-kind="' + kind + '"]');
                    var html = kind === 'text' ? '<button type="button" class="pt-btn pt-auto" aria-pressed="false">' + esc(t('badgeAuto')) + '</button>' : '';
                    html += BADGE_PALETTE.map(function (hex) {
                        return '<button type="button" class="pt-swatch" data-hex="' + hex + '" style="background:' + hex + '" title="' + hex + '" aria-label="' + hex + '" aria-pressed="false"></button>';
                    }).join('');
                    box.innerHTML = html;
                    return box;
                }
                var colorBox = swatches('color');
                var textBox = swatches('text');
                function refresh() {
                    var background = state.color || BADGE_DEFAULT;
                    var foreground = core.textColorFor(background, state.text);
                    preview.innerHTML = badgePreviewHtml(background, foreground, count);
                    var ratio = core.contrastRatio(background, foreground);
                    var shown = (Math.floor(ratio * 10) / 10).toLocaleString(document.documentElement.getAttribute('lang') || navigator.language || 'en', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
                    // The warning stands in the line of the preview (which has room for 2 lines at any time): the dialog keeps its height.
                    var readable = core.isReadable(background, foreground);
                    contrast.textContent = t(readable ? 'badgeContrast' : 'badgeContrastLow', shown);
                    contrast.classList.toggle('pt-warn', !readable);
                    colorBox.querySelectorAll('.pt-swatch').forEach(function (b) { b.setAttribute('aria-pressed', String(b.getAttribute('data-hex') === state.color)); });
                    textBox.querySelectorAll('.pt-swatch').forEach(function (b) { b.setAttribute('aria-pressed', String(b.getAttribute('data-hex') === state.text)); });
                    textBox.querySelector('.pt-auto').setAttribute('aria-pressed', String(!state.text));
                }
                hexColor.value = state.color || '';
                hexText.value = state.text || '';
                colorBox.addEventListener('click', function (event) {
                    var swatch = event.target.closest('.pt-swatch');
                    if (swatch) {
                        state.color = swatch.getAttribute('data-hex');
                        hexColor.value = state.color;
                        checkFields();
                        refresh();
                    }
                });
                textBox.addEventListener('click', function (event) {
                    var swatch = event.target.closest('.pt-swatch');
                    if (swatch) {
                        state.text = swatch.getAttribute('data-hex');
                    } else if (event.target.closest('.pt-auto')) {
                        state.text = null;
                    } else {
                        return;
                    }
                    hexText.value = state.text || '';
                    checkFields();
                    refresh();
                });
                // One reserved line right under each field for its message (a wrong colour code, no cover): the dialog does not jump, and
                // the message stands at the field it is about. say('') clears both.
                function show(messages) {
                    Object.keys(errors).forEach(function (key) {
                        var shown = !!messages[key];
                        errors[key].textContent = shown ? messages[key] : '\u00a0';
                        errors[key].classList.toggle('pt-invisible', !shown);
                    });
                }
                function say(text, field) {
                    var messages = {};
                    if (text) {
                        messages[field || 'color'] = text;
                    }
                    show(messages);
                }
                // Every field with a wrong code says so at the same time (not only the one typed in last).
                function checkFields() {
                    var messages = {};
                    if (core.hexFieldState(hexColor.value) === 'invalid') {
                        messages.color = t('badgeHexInvalid');
                    }
                    if (core.hexFieldState(hexText.value) === 'invalid') {
                        messages.text = t('badgeHexInvalid');
                    }
                    show(messages);
                    return messages;
                }
                function typed(input, key) {
                    input.addEventListener('input', function () {
                        var kind = core.hexFieldState(input.value);
                        if (kind === 'valid') {
                            state[key] = core.normalizeHex(input.value);
                            refresh();
                        } else if (kind === 'empty') {
                            state[key] = null;
                            refresh();
                        }
                        checkFields();
                    });
                }
                typed(hexColor, 'color');
                typed(hexText, 'text');
                wrapper.querySelector('.pt-reset').addEventListener('click', function () {
                    state.color = null;
                    state.text = null;
                    hexColor.value = '';
                    hexText.value = '';
                    say('');
                    refresh();
                });
                wrapper.querySelector('.pt-suggest').addEventListener('click', function () {
                    suggestFromCover(panel.id).then(function (hex) {
                        if (!hex) {
                            say(t('badgeNoCover'));
                            return;
                        }
                        state.color = hex;
                        hexColor.value = hex;
                        checkFields();
                        refresh();
                    });
                });
                var row = actions(dialog);
                var cancel = button(t('cancel'));
                var save = button(t('save'), 'pt-primary');
                row.appendChild(cancel);
                row.appendChild(save);
                cancel.addEventListener('click', function () { close(false); });
                save.addEventListener('click', function () {
                    // A field with a wrong code is an error, not "keep the old colour".
                    var wrong = checkFields();
                    if (wrong.color || wrong.text) {
                        (wrong.color ? hexColor : hexText).focus();
                        return;
                    }
                    save.disabled = true;
                    request('POST', 'Playlists/' + panel.id + '/BadgeColor', { json: { Color: state.color, TextColor: state.text || 'auto' } }).then(function () {
                        close(true);
                        toast(t('badgeSaved'));
                        invalidateBadges();
                    }).catch(function (error) {
                        save.disabled = false;
                        reportError(error);
                    });
                });
                refresh();
            });
        }).catch(reportError);
    }

    // Takes a colour from the playlist's cover in the browser (same origin, so the canvas stays readable). Resolves to
    // #RRGGBB, or null when there is no cover.
    function suggestFromCover(playlistId) {
        var url = api().getUrl('Items/' + playlistId + '/Images/Primary', { maxHeight: 64, quality: 80 });
        return originalFetch(url, { credentials: 'same-origin', headers: (function () { var h = {}; api().setRequestHeaders(h); return h; })() }).then(function (response) {
            return response.ok ? response.blob() : null;
        }).then(function (blob) {
            if (!blob) {
                return null;
            }
            return createImageBitmap(blob).then(function (bitmap) {
                var size = 32;
                var canvas = document.createElement('canvas');
                canvas.width = size;
                canvas.height = size;
                var context = canvas.getContext('2d', { willReadFrequently: true });
                context.drawImage(bitmap, 0, 0, size, size);
                return core.dominantColor(context.getImageData(0, 0, size, size).data);
            });
        }).catch(function () { return null; });
    }

    // ------------------------------------------------------------------ plugin settings in the stock menus
    //
    // Users look for playlist settings in the page head's ⋮ menu and in the stock "Edit Playlist" dialog, not in the panel's own
    // "…" menu. Both get the plugin's entries (image and description, badge colours, sharing), by the same rights as the panel menu.

    function settingsAction(panel, key) {
        if (key === 'details') {
            detailsDialog(panel);
        } else if (key === 'badge') {
            badgeDialog(panel);
        } else if (key === 'share') {
            shareDialog(panel);
        }
    }

    var SETTINGS_LABEL = { details: 'editDetails', badge: 'badgeMenu', share: 'shareUsers' };
    var SETTINGS_ICON = { details: 'image', badge: 'palette', share: 'group' };

    // The panel of the playlist page that is shown, once its rights are known.
    function shownPlaylistPanel() {
        var page = document.querySelector('.itemDetailPage:not(.hide)');
        var panel = page && page.__ptPanel;
        return panel && panel.info && panel.root && panel.root.isConnected ? panel : null;
    }

    // When the page head's ⋮ button was pressed last: the menu that opens right after it is the page head's (the rows of the
    // stock lists have menus of their own).
    var headMenuOpenedAt = 0;
    // The button that opened the last action sheet (page head ⋮ or card ⋮): the focus goes back to it when the sheet closes.
    var sheetTrigger = null;
    document.addEventListener('click', function (event) {
        var head = event.target && event.target.closest && event.target.closest('.itemDetailPage .btnMoreCommands');
        if (head) {
            headMenuOpenedAt = Date.now();
            sheetTrigger = head;
        }
    }, true);

    // The page head's ⋮ menu is an action sheet. Its "Edit" entry marks the one of a playlist; the plugin's entries go after it,
    // or at the end when the stock menu has no "Edit" for this user (the menu then still came from the page head's button).
    function augmentActionSheet(node) {
        var sheet = node.matches && node.matches('.actionSheet') ? node : (node.querySelector && node.querySelector('.actionSheet'));
        if (!sheet || sheet.__ptSettings) {
            return;
        }
        var edit = sheet.querySelector('.actionSheetMenuItem[data-id="editplaylist"]');
        var items = sheet.querySelectorAll('.actionSheetMenuItem');
        var anchor = edit || (Date.now() - headMenuOpenedAt < 1500 && items.length ? items[items.length - 1] : null);
        var panel = anchor && shownPlaylistPanel();
        if (!panel) {
            return;
        }
        var keys = core.settingsEntries(panel.info);
        if (!keys.length) {
            return;
        }
        sheet.__ptSettings = true;
        var after = anchor;
        keys.forEach(function (key) {
            var entry = anchor.cloneNode(true);
            entry.setAttribute('data-id', 'pt-' + key);
            entry.querySelector('.actionSheetItemText').textContent = t(SETTINGS_LABEL[key]);
            var icon = entry.querySelector('.actionsheetMenuItemIcon');
            icon.className = 'actionsheetMenuItemIcon listItemIcon listItemIcon-transparent material-icons ' + SETTINGS_ICON[key];
            // The sheet closes itself on any click on an entry; the settings open after that.
            entry.addEventListener('click', function () { setTimeout(function () { settingsAction(panel, key); }, 200); });
            after.parentNode.insertBefore(entry, after.nextSibling);
            after = entry;
        });
        // (fitSheet keeps the sheet inside the window, right now, before it is first drawn.)
    }

    // The stock "Edit Playlist" dialog (name, public access) gets a section with buttons for the plugin's settings.
    function augmentEditDialog(node) {
        var dialog = node.matches && node.matches('.formDialog') ? node : (node.querySelector && node.querySelector('.formDialog'));
        if (!dialog || dialog.__ptSettings || !dialog.querySelector('#txtNewPlaylistName') || !dialog.querySelector('#chkPlaylistPublic')) {
            return;
        }
        var form = dialog.querySelector('form');
        var footer = form && form.querySelector('.formDialogFooter');
        var panel = footer && shownPlaylistPanel();
        // The add-to-playlist dialog is the same form, with its playlist list showing; the edit mode hides the list.
        if (!panel || !form.querySelector('.fldSelectPlaylist.hide')) {
            return;
        }
        // Jellyfin lets everyone who may edit a playlist change its public access; the plugin keeps that to the owner and the
        // administrators (the "Can edit" right is for the songs). The server still accepts it through the API.
        var publicBox = dialog.querySelector('#chkPlaylistPublic');
        if (core.publicAccessLocked(panel.info) && !dialog.__ptLocked) {
            dialog.__ptLocked = true;
            ensureStyle();
            publicBox.disabled = true;
            var lockHint = document.createElement('div');
            lockHint.className = 'pt-hint pt-public-hint';
            lockHint.textContent = t('publicLocked');
            var holder = publicBox.closest('.checkboxContainer') || publicBox.parentNode;
            holder.parentNode.insertBefore(lockHint, holder.nextSibling);
        }
        var keys = core.settingsEntries(panel.info);
        if (!keys.length) {
            return;
        }
        dialog.__ptSettings = true;
        ensureStyle();
        var section = document.createElement('div');
        section.className = 'pt-more-settings';
        var title = document.createElement('div');
        title.className = 'pt-hint';
        title.textContent = t('moreSettingsHint');
        section.appendChild(title);
        keys.forEach(function (key) {
            var b = button(t(SETTINGS_LABEL[key]), '', SETTINGS_ICON[key]);
            b.addEventListener('click', function (event) {
                event.preventDefault();
                closeStockDialog(dialog.querySelector('.btnCancel')).then(function () { settingsAction(panel, key); });
            });
            section.appendChild(b);
        });
        form.insertBefore(section, footer);
    }

    new MutationObserver(function (mutations) {
        mutations.forEach(function (mutation) {
            mutation.addedNodes.forEach(function (node) {
                if (node.nodeType === 1) {
                    augmentActionSheet(node);
                    augmentEditDialog(node);
                }
            });
        });
    }).observe(document.body || document.documentElement, { childList: true, subtree: true });

    // ------------------------------------------------------------------ dialogs

    function detailsDialog(panel) {
        Promise.all([getConfig(), request('GET', 'Playlists/' + panel.id)]).then(function (results) {
            var config = results[0];
            var info = results[1];
            var maxMb = Math.floor(config.MaxImageBytes / 1048576);
            var selectedFile = null;
            var removeImage = false;

            openDialog(info.Name, function (dialog, close) {
                var wrapper = document.createElement('div');
                wrapper.innerHTML =
                    '<label>' + esc(t('image')) + '</label>' +
                    '<div class="pt-imgrow"><div class="pt-preview"></div><div>' +
                    '<input type="file" class="pt-file pt-hidden" accept="image/jpeg,image/png,image/webp,image/gif">' +
                    '<div style="display:flex;gap:.6em;flex-wrap:wrap"></div>' +
                    '<p class="pt-hint">' + esc(t('imageHint', maxMb)) + '</p><p class="pt-hint pt-imgerror" role="alert"></p></div></div>' +
                    '<label for="pt-overview">' + esc(t('description')) + '</label>' +
                    '<textarea id="pt-overview" class="pt-input" maxlength="' + config.MaxDescriptionLength + '"></textarea>';
                dialog.appendChild(wrapper);

                var preview = wrapper.querySelector('.pt-preview');
                var fileInput = wrapper.querySelector('.pt-file');
                var errorLine = wrapper.querySelector('.pt-imgerror');
                var buttons = wrapper.querySelector('.pt-imgrow div div');
                var textarea = wrapper.querySelector('textarea');
                textarea.value = info.Overview || '';
                var showStoredImage = function () {
                    preview.style.backgroundImage = info.HasImage ? 'url("' + api().getUrl('Items/' + info.Id + '/Images/Primary', { maxWidth: 400, t: Date.now() }) + '")' : '';
                };
                showStoredImage();

                var choose = button(t('chooseImage'), '', 'image');
                var removeButton = button(t('removeImage'), '', 'delete');
                buttons.appendChild(choose);
                buttons.appendChild(removeButton);
                removeButton.classList.toggle('pt-hidden', !info.HasImage);
                choose.addEventListener('click', function () { fileInput.click(); });
                fileInput.addEventListener('change', function () {
                    var file = fileInput.files[0];
                    errorLine.textContent = '';
                    if (!file) {
                        return;
                    }
                    if (['image/jpeg', 'image/png', 'image/webp', 'image/gif'].indexOf(file.type) < 0) {
                        errorLine.textContent = t('imageType');
                        return;
                    }
                    if (file.size > config.MaxImageBytes) {
                        errorLine.textContent = t('imageTooBig', maxMb);
                        return;
                    }
                    // The file must load as an image before it is taken (a text file with an image name passes the checks above).
                    var url = URL.createObjectURL(file);
                    var probe = new Image();
                    probe.onload = function () {
                        if (fileInput.files[0] !== file) {
                            URL.revokeObjectURL(url);
                            return;
                        }
                        selectedFile = file;
                        removeImage = false;
                        preview.style.backgroundImage = 'url("' + url + '")';
                        removeButton.classList.remove('pt-hidden');
                    };
                    probe.onerror = function () {
                        URL.revokeObjectURL(url);
                        if (fileInput.files[0] !== file) {
                            return;
                        }
                        errorLine.textContent = t('imageInvalid');
                        fileInput.value = '';
                    };
                    probe.src = url;
                });
                removeButton.addEventListener('click', function () {
                    selectedFile = null;
                    removeImage = info.HasImage;
                    fileInput.value = '';
                    preview.style.backgroundImage = '';
                    removeButton.classList.add('pt-hidden');
                });

                var row = actions(dialog);
                var cancel = button(t('cancel'));
                var save = button(t('save'), 'pt-primary');
                row.appendChild(cancel);
                row.appendChild(save);
                cancel.addEventListener('click', function () { close(false); });
                var descError = document.createElement('p');
                descError.className = 'pt-hint pt-field-error pt-desc-error';
                descError.setAttribute('role', 'alert');
                textarea.parentNode.insertBefore(descError, textarea.nextSibling);
                textarea.addEventListener('input', function () { descError.textContent = ''; });
                save.addEventListener('click', function () {
                    // The dialog stays open while it saves: a refusal (description too long) is shown at the field and the input stays.
                    descError.textContent = '';
                    errorLine.textContent = '';
                    save.disabled = true;
                    cancel.disabled = true;
                    var steps = Promise.resolve();
                    var step = 'image'; // the request that is running, to show a refusal at the right field
                    if (selectedFile) {
                        var file = selectedFile;
                        steps = steps.then(function () {
                            return request('POST', 'Playlists/' + info.Id + '/Image', { raw: file, contentType: file.type });
                        }).then(function () { selectedFile = null; info.HasImage = true; });
                    } else if (removeImage) {
                        steps = steps.then(function () { return request('DELETE', 'Playlists/' + info.Id + '/Image'); })
                            .then(function () { removeImage = false; info.HasImage = false; });
                    }
                    if (textarea.value.trim() !== (info.Overview || '')) {
                        steps = steps.then(function () {
                            step = 'description';
                            return request('POST', 'Playlists/' + info.Id + '/Description', { json: { Overview: textarea.value } });
                        });
                    }
                    steps.then(function () {
                        // The history step of the closing window must be done first: a step back that is still on its way
                        // would undo the new address of reloadView() and leave the stock page empty.
                        return close(true);
                    }).then(function () {
                        var done = busyOverlay(t('saving'));
                        toast(t('saved'));
                        if (panel.onChanged) {
                            done();
                            panel.onChanged();
                        } else {
                            reloadView();
                        }
                    }).catch(function (error) {
                        save.disabled = false;
                        cancel.disabled = false;
                        var failure = core.saveFailure(step, error);
                        if (failure.field === 'description') {
                            textarea.maxLength = failure.limit;
                            descError.textContent = t('descTooLong', failure.limit, textarea.value.trim().length);
                            textarea.focus();
                        } else if (failure.field === 'image') {
                            errorLine.textContent = t('imageInvalid');
                            selectedFile = null;
                            removeButton.classList.toggle('pt-hidden', !info.HasImage);
                            showStoredImage();
                            fileInput.value = '';
                            choose.focus();
                        } else {
                            reportError(error);
                        }
                    });
                });
            });
        }).catch(reportError);
    }

    function shareDialog(panel) {
        Promise.all([request('GET', 'Playlists/' + panel.id), request('GET', 'Users')]).then(function (results) {
            var info = results[0];
            var users = results[1].filter(function (user) { return user.Id !== info.OwnerUserId; });
            var current = {};
            info.Shares.forEach(function (share) { current[share.UserId] = share.CanEdit ? 'edit' : 'listen'; });

            openDialog(t('shareTitle', info.Name), function (dialog, close) {
                var wrapper = document.createElement('div');
                var html = '';
                if (info.OwnerName) {
                    html += '<p class="pt-hint">' + esc(t('owner', info.OwnerName)) + '</p>';
                }
                if (users.length === 0) {
                    html += '<p>' + esc(t('noUsers')) + '</p>';
                }
                users.forEach(function (user) {
                    var value = current[user.Id] || 'none';
                    html += '<div class="pt-sharerow"><span>' + esc(user.Name) + '</span>' +
                        '<select class="pt-input" data-user="' + esc(user.Id) + '" aria-label="' + esc(user.Name) + '">' +
                        ['none', 'listen', 'edit'].map(function (option) {
                            var label = option === 'none' ? t('shareNone') : option === 'listen' ? t('shareListen') : t('shareEdit');
                            return '<option value="' + option + '"' + (option === value ? ' selected' : '') + '>' + esc(label) + '</option>';
                        }).join('') + '</select></div>';
                });
                html += '<p class="pt-hint">' + esc(t('shareHint')) + '</p>' +
                    '<label class="pt-check"><input type="checkbox" class="pt-public"' + (info.OpenAccess ? ' checked' : '') + '><span>' + esc(t('sharePublic')) + '</span></label>';
                wrapper.innerHTML = html;
                dialog.appendChild(wrapper);

                var row = actions(dialog);
                var cancel = button(t('cancel'));
                var save = button(t('save'), 'pt-primary');
                row.appendChild(cancel);
                row.appendChild(save);
                cancel.addEventListener('click', function () { close(false); });
                save.addEventListener('click', function () {
                    save.disabled = true;
                    var shares = [];
                    wrapper.querySelectorAll('select[data-user]').forEach(function (select) {
                        if (select.value !== 'none') {
                            shares.push({ UserId: select.getAttribute('data-user'), CanEdit: select.value === 'edit' });
                        }
                    });
                    request('POST', 'Playlists/' + info.Id + '/Sharing', { json: { OpenAccess: wrapper.querySelector('.pt-public').checked, Shares: shares } })
                        .then(function (updated) {
                            panel.info = updated;
                            close(true);
                            toast(t('saved'));
                        })
                        .catch(function (error) {
                            save.disabled = false;
                            reportError(error);
                        });
                });
            });
        }).catch(reportError);
    }

    function exportM3u(panel) {
        request('GET', 'Playlists/' + panel.id + '/Export', { blob: true }).then(function (blob) {
            var link = document.createElement('a');
            link.href = URL.createObjectURL(blob);
            link.download = (panel.info.Name || 'playlist').replace(/[\\/:*?"<>|]/g, '_') + '.m3u8';
            document.body.appendChild(link);
            link.click();
            link.remove();
            setTimeout(function () { URL.revokeObjectURL(link.href); }, 10000);
        }).catch(reportError);
    }

    function importDialog(panel) {
        openDialog(t('importTitle'), function (dialog, close) {
            var canAppend = panel.info.CanEditItems;
            var wrapper = document.createElement('div');
            wrapper.innerHTML =
                '<label for="pt-m3u">' + esc(t('importFile')) + '</label>' +
                '<input id="pt-m3u" type="file" class="pt-input" accept=".m3u,.m3u8,audio/x-mpegurl,text/plain">' +
                '<label class="pt-check"><input type="radio" name="pt-target" value="new" checked><span>' + esc(t('importNew')) + '</span></label>' +
                (canAppend ? '<label class="pt-check"><input type="radio" name="pt-target" value="append"><span>' + esc(t('importAppend', panel.info.Name)) + '</span></label>' : '') +
                '<label for="pt-m3u-name">' + esc(t('importName')) + '</label>' +
                '<input id="pt-m3u-name" type="text" class="pt-input" maxlength="200">' +
                '<div class="pt-result" role="status"></div>';
            dialog.appendChild(wrapper);

            var fileInput = wrapper.querySelector('#pt-m3u');
            var nameInput = wrapper.querySelector('#pt-m3u-name');
            var resultBox = wrapper.querySelector('.pt-result');
            // The name comes from the file: its "#PLAYLIST:" line, else the file name. A name the user typed stays.
            var nameFromFile = true;
            nameInput.addEventListener('input', function () { nameFromFile = false; });
            fileInput.addEventListener('change', function () {
                var file = fileInput.files[0];
                if (!file) {
                    return;
                }
                var fallback = core.m3uName('', file.name);
                if (nameFromFile) {
                    nameInput.value = fallback;
                }
                file.slice(0, 65536).text().then(function (head) {
                    if (nameFromFile && fileInput.files[0] === file) {
                        nameInput.value = core.m3uName(head, file.name);
                    }
                }).catch(function () { });
            });
            wrapper.querySelectorAll('input[name="pt-target"]').forEach(function (radio) {
                radio.addEventListener('change', function () {
                    nameInput.disabled = wrapper.querySelector('input[name="pt-target"]:checked').value !== 'new';
                });
            });

            var row = actions(dialog);
            var cancel = button(t('close'));
            var run = button(t('importRun'), 'pt-primary');
            row.appendChild(cancel);
            row.appendChild(run);
            cancel.addEventListener('click', function () { close(false); });
            run.addEventListener('click', function () {
                var file = fileInput.files[0];
                var append = wrapper.querySelector('input[name="pt-target"]:checked').value === 'append';
                if (!file) {
                    fileInput.focus();
                    return;
                }
                if (!append && !nameInput.value.trim()) {
                    // A name that was emptied by hand: the file name (or the name in the file) is used and shown in the field.
                    nameInput.value = core.m3uName('', file.name);
                    if (!nameInput.value.trim()) {
                        nameInput.focus();
                        return;
                    }
                }
                run.disabled = true;
                file.text().then(function (content) {
                    var body = append ? { PlaylistId: panel.id, Content: content } : { Name: nameInput.value.trim(), Content: content };
                    return request('POST', 'Import', { json: body });
                }).then(function (result) {
                    var html = '<p>' + esc(result.Matched === 0 ? t('importNone') : t('importResult', result.Matched, result.Total)) + '</p>';
                    if (result.Unmatched.length && result.Matched > 0) {
                        html += '<p class="pt-hint">' + esc(t('importUnmatched')) + '</p><div class="pt-list">' +
                            result.Unmatched.map(function (line) { return '<div>' + esc(line) + '</div>'; }).join('') + '</div>';
                    }
                    resultBox.innerHTML = html;
                    run.classList.add('pt-hidden');
                    if (result.Matched > 0 && append) {
                        if (!panel.classic) {
                            panel.load().catch(reportError);
                        }
                    } else if (result.Matched > 0) {
                        var open = button(t('open'), 'pt-primary');
                        row.appendChild(open);
                        open.addEventListener('click', function () {
                            close(true);
                            panel.navigate('#/details?id=' + result.PlaylistId + '&serverId=' + api().serverId());
                        });
                    }
                }).catch(function (error) {
                    run.disabled = false;
                    reportError(error);
                });
            });
        });
    }

    // Administrators reach every playlist of every user here, also private ones that the stock client
    // cannot open for them. The list and the playlist view live in one dialog.
    // initialId: the page of a playlist that Jellyfin hides from the administrator was opened; its administrator view opens at once
    // and closing it goes back from the page that Jellyfin cannot show.
    function hideStockLoading() {
        try {
            if (window.Dashboard && typeof window.Dashboard.hideLoadingMsg === 'function') {
                window.Dashboard.hideLoadingMsg();
            }
        } catch (error) {
            // the stock helper is not there: nothing to hide
        }
    }

    function openAdmin(initialId) {
        return getConfig().then(function (config) {
            if (!config.IsAdministrator) {
                return null;
            }
            var previousPanel = currentPanel;
            return openDialog(t('allPlaylists'), function (dialog, close) {
                dialog.classList.add('pt-wide');
                dialog.innerHTML = '<div class="pt-admin-head"><h2></h2></div><div class="pt-admin-body"></div>';
                var head = dialog.querySelector('.pt-admin-head');
                var title = head.querySelector('h2');
                var body = dialog.querySelector('.pt-admin-body');
                var backButton = button(t('back'), 'pt-hidden', 'arrow_back');
                // Opened from the list: the browser's step back goes to the list (like the button), not out of the window.
                var openedFromList = false;
                var cachedPlaylists = null;
                dialog.parentNode.__ptOnBack = function () {
                    if (!openedFromList) {
                        return false;
                    }
                    showList();
                    return true;
                };
                var closeButton = button(t('close'), '', 'close');
                head.insertBefore(backButton, title);
                head.appendChild(closeButton);
                closeButton.addEventListener('click', function () { close(undefined); });
                backButton.addEventListener('click', showList);

                function visibility(entry) {
                    return entry.OpenAccess ? t('visPublic') : entry.ShareCount ? t('visShared', entry.ShareCount) : t('visPrivate');
                }

                // "Jellyfin hides this playlist ...": belongs to the detail view of the playlist the window was opened for, not to the list.
                var hiddenNote = document.createElement('p');
                hiddenNote.className = 'pt-hint pt-hidden';
                hiddenNote.textContent = t('adminHidden');
                head.parentNode.insertBefore(hiddenNote, body);

                function showList() {
                    openedFromList = false;
                    currentPanel = previousPanel;
                    hiddenNote.classList.add('pt-hidden');
                    backButton.classList.add('pt-hidden');
                    title.textContent = t('allPlaylists');
                    body.innerHTML = '';
                    // The filter field is there (and has the focus) before the list arrives, so what is typed right away is not lost;
                    // the list is filtered with it as soon as it is there.
                    var filter = document.createElement('input');
                    filter.type = 'search';
                    filter.className = 'pt-input';
                    filter.setAttribute('data-pt-autofocus', '');
                    filter.placeholder = t('adminFilter');
                    filter.setAttribute('aria-label', t('adminFilter'));
                    var list = document.createElement('div');
                    body.appendChild(filter);
                    body.appendChild(list);
                    filter.focus();
                    var playlists = cachedPlaylists || [];
                    function render() {
                        var words = filter.value.trim().toLowerCase().split(/\s+/);
                        var shown = playlists.filter(function (entry) {
                            var text = (entry.Name + '\n' + (entry.OwnerName || entry.AutoUserName || '')).toLowerCase();
                            return words.every(function (word) { return text.indexOf(word) >= 0; });
                        });
                        list.innerHTML = shown.length ? '' : '<p class="pt-message">' + esc(t('adminNone')) + '</p>';
                        shown.forEach(function (entry) {
                            var item = document.createElement('button');
                            item.type = 'button';
                            item.className = 'pt-admin-item';
                            item.innerHTML = '<span><strong>' + esc(entry.Name) + '</strong></span><span class="pt-admin-owner" title="' + esc(entry.OwnerName || (entry.AutoUserName ? t('autoOwner', entry.AutoUserName) : t('noOwner'))) + '">' + esc(entry.OwnerName || (entry.AutoUserName ? t('autoOwner', entry.AutoUserName) : t('noOwner'))) +
                                '</span><span class="pt-dim">' + esc(t(entry.ItemCount === 1 ? 'tracksOne' : 'tracks', entry.ItemCount)) + '</span><span class="pt-dim" title="' + esc(visibility(entry)) + '">' + esc(visibility(entry)) + '</span>';
                            item.addEventListener('click', function () { openedFromList = true; showPlaylist(entry.Id); });
                            list.appendChild(item);
                        });
                    }
                    filter.addEventListener('input', render);
                    // Coming back from a playlist: the rows of the last visit stay until the new list arrives (no empty list in between).
                    if (cachedPlaylists) {
                        render();
                    }
                    request('GET', 'Admin/Playlists').then(function (fresh) {
                        if (list.parentNode !== body) {
                            return;
                        }
                        cachedPlaylists = playlists = fresh;
                        render();
                    }).catch(reportError);
                }

                function showPlaylist(id) {
                    body.innerHTML = '';
                    backButton.classList.remove('pt-hidden');
                    hiddenNote.classList.toggle('pt-hidden', !(initialId && id === initialId));
                    request('GET', 'Playlists/' + id).then(function (info) {
                        title.textContent = info.Name + (info.OwnerName ? ' · ' + info.OwnerName : '');
                        var panel = new Panel(null, id, body);
                        panel.info = info;
                        panel.config = config;
                        panel.isAudio = info.MediaType === 'Audio';
                        panel.tableEnabled = config.EnableTrackTable && panel.isAudio;
                        panel.onNavigate = function () { close(undefined); };
                        panel.onChanged = function () { showPlaylist(id); };
                        panel.build();
                        if (!panel.tableEnabled) {
                            // Same rule as on the playlist page: no table for video playlists or when the
                            // table is switched off. The menu (image, description, sharing) stays.
                            var note = document.createElement('p');
                            note.className = 'pt-message';
                            note.textContent = t('adminNoTable');
                            body.appendChild(note);
                            return null;
                        }
                        currentPanel = panel;
                        return panel.load();
                    }).catch(reportError);
                }

                if (initialId) {
                    showPlaylist(initialId);
                } else {
                    showList();
                }
            }).then(function () {
                if (initialId) {
                    // The stock page for a playlist Jellyfin hides never finishes loading and leaves its loading ring on the screen
                    // (for 8 seconds and more after the view is closed): the ring is taken away now and once more while the page before is back.
                    [0, 300, 1200, 3000].forEach(function (delay) { setTimeout(hideStockLoading, delay); });
                }
                if (initialId) {
                    // Back to the page before the view when that page belongs to this web client; with none (the address was opened
                    // directly in a new tab) to the start page, not out of the client.
                    var nav = window.navigation;
                    var before = nav && nav.currentEntry && nav.currentEntry.index > 0 ? nav.entries()[nav.currentEntry.index - 1] : null;
                    var hasPrevious = nav && nav.currentEntry ? !!before && before.url.indexOf(window.location.origin + window.location.pathname) === 0
                        : window.history.length > 1;
                    if (hasPrevious) {
                        window.history.back();
                    } else {
                        window.location.replace('#/home');
                    }
                }
                currentPanel = previousPanel;
                if (previousPanel && !previousPanel.classic) {
                    previousPanel.load().catch(function () { });
                }
            });
        }).catch(reportError);
    }

    // ------------------------------------------------------------------ "add to playlist" with several playlists at once
    //
    // One window for one song: every playlist the user can edit with a tick where the song already is. Ticking and
    // unticking changes nothing until "Confirm"; then all changes are sent in one call. A playlist that holds the
    // same song from another album says so on its row (the duplicate warning of the stock add, in this window).
    // Automatic playlists (Favoriten, Dislikes) are not offered.

    function playlistsDialog(trackId, trackName) {
        // The window opens at once; the server's answer (which playlists hold the song) fills it in.
        return openDialog(t('plTitle'), function (dialog, close) {
            var loading = document.createElement('p');
            loading.className = 'pt-hint';
            loading.textContent = t('queueLoading');
            dialog.appendChild(loading);
            var row = actions(dialog);
            var cancel = button(t('cancel'));
            var confirm = button(t('plConfirm'), 'pt-primary');
            confirm.disabled = true;
            row.appendChild(cancel);
            row.appendChild(confirm);
            cancel.addEventListener('click', function () { close(false); });
            request('GET', 'Targets', { query: { itemId: trackId } }).then(function (targets) {
                if (!dialog.isConnected) {
                    return;
                }
                var wrapper = document.createElement('div');
                var html = '<p class="pt-hint">' + esc(t('plIntro', trackName || '')) + '</p>';
                if (!targets.length) {
                    html += '<p>' + esc(t('plNone')) + '</p>';
                }
                // No frame around an empty list (it showed as an empty box under the note).
                html += (targets.length ? '<div class="pt-list pt-targets">' : '') + targets.map(function (target, index) {
                    var notes = [t('plCount', target.ItemCount)];
                    if (target.OwnerName) {
                        notes.push(t('plOwner', target.OwnerName));
                    }
                    if (!target.Contains && target.SimilarAlbum !== null && target.SimilarAlbum !== undefined) {
                        notes.push(t('plSimilar', target.SimilarAlbum || '?'));
                    }
                    return '<label class="pt-check"><input type="checkbox" data-index="' + index + '"' + (target.Contains ? ' checked' : '') + '><span>' +
                        esc(target.Name) + '<br><span class="pt-hint">' + esc(notes.join(' · ')) + '</span></span></label>';
                }).join('') + (targets.length ? '</div>' : '') +
                    '<label for="pt-new-playlist">' + esc(t('plNew')) + '</label>' +
                    '<input id="pt-new-playlist" type="text" class="pt-input" maxlength="200" placeholder="' + esc(t('plNewName')) + '">';
                wrapper.innerHTML = html;
                loading.remove();
                dialog.insertBefore(wrapper, row);
                confirm.disabled = false;
                confirm.addEventListener('click', function () {
                    var add = [];
                    var remove = [];
                    wrapper.querySelectorAll('input[data-index]').forEach(function (box) {
                        var target = targets[Number(box.getAttribute('data-index'))];
                        if (box.checked && !target.Contains) {
                            add.push(target.Id);
                        } else if (!box.checked && target.Contains) {
                            remove.push(target.Id);
                        }
                    });
                    var newName = wrapper.querySelector('#pt-new-playlist').value.trim();
                    if (!add.length && !remove.length && !newName) {
                        close(false);
                        toast(t('plNoChange'));
                        return;
                    }
                    confirm.disabled = true;
                    var steps = Promise.resolve({ Added: [], Removed: [], Failed: [] });
                    if (add.length || remove.length) {
                        steps = request('POST', 'Membership', { json: { ItemId: trackId, Add: add, Remove: remove } });
                    }
                    steps.then(function (result) {
                        if (!newName) {
                            return result;
                        }
                        return request('POST', 'Playlists', { stock: true, json: { Name: newName, Ids: [trackId], UserId: api().getCurrentUserId(), MediaType: 'Audio', IsPublic: false } })
                            .then(function () { result.Added.push(newName); return result; });
                    }).then(function (result) {
                        close(true);
                        toast(t('plDone', result.Added.length, result.Removed.length) + (result.Failed.length ? ' ' + t('plSomeFailed', result.Failed.length) : ''));
                        result.Removed.forEach(function (id) { playlistShrank(id); });
                        invalidateBadges();
                        var panel = currentPanel;
                        if (panel && !panel.classic && result.Added.concat(result.Removed).some(function (id) { return normalize(id) === normalize(panel.id); })) {
                            panel.load().catch(function () { });
                        }
                    }).catch(function (error) {
                        confirm.disabled = false;
                        reportError(error);
                    });
                });
            }).catch(function (error) {
                close(false);
                reportError(error);
            });
        });
    }

    // The stock "Add to playlist" window (context menu of a song anywhere in the web client) is replaced by the
    // window above when it was opened for exactly one song. The stock window is told to close; anything else
    // (albums, several songs, "New playlist" from a selection) keeps the stock window.
    function takeOverStockEditor(node) {
        var select = node.querySelector && node.querySelector('#selectPlaylistToAddTo');
        if (!select || node.__ptSeen) {
            return;
        }
        node.__ptSeen = true;
        var container = node.closest && node.closest('.dialogContainer') || node;
        var attempts = 0;
        function look() {
            var field = node.querySelector('.fldSelectedItemIds');
            var ids = field && field.value ? field.value.split(',').filter(Boolean) : [];
            if (!ids.length) {
                if (attempts++ < 10) {
                    setTimeout(look, 30);
                }
                return;
            }
            if (ids.length !== 1 || !api()) {
                return;
            }
            container.style.visibility = 'hidden';
            var backdrop = document.querySelector('.dialogBackdropOpened');
            if (backdrop) {
                backdrop.style.visibility = 'hidden';
            }
            Promise.resolve(api().getItem(api().getCurrentUserId(), ids[0])).then(function (item) {
                if (!item || item.Type !== 'Audio') {
                    throw new Error('not a song');
                }
                return closeStockDialog(node.querySelector('.btnCancel')).then(function () { return playlistsDialog(item.Id, item.Name); });
            }).catch(function () {
                container.style.visibility = '';
                if (backdrop) {
                    backdrop.style.visibility = '';
                }
            });
        }
        look();
    }

    new MutationObserver(function (mutations) {
        mutations.forEach(function (mutation) {
            mutation.addedNodes.forEach(function (node) {
                if (node.nodeType === 1) {
                    takeOverStockEditor(node);
                }
            });
        });
    }).observe(document.body || document.documentElement, { childList: true, subtree: true });

    // Resolves to the ids the stock request should still carry (all of them, or none when handled here).
    function confirmDuplicates(playlistId, check) {
        return openDialog(t('dupTitle', check.PlaylistName), function (dialog, close) {
            var wrapper = document.createElement('div');
            wrapper.innerHTML = '<p>' + esc(t('dupIntro', check.Duplicates.length, check.Total)) + '</p><div class="pt-list">' +
                check.Duplicates.map(function (duplicate, index) {
                    var note = duplicate.Kind === 'exact' ? t('dupExact') : t('dupSimilar', duplicate.ExistingAlbum || '?');
                    return '<label class="pt-check"><input type="checkbox" data-index="' + index + '"><span>' +
                        esc(duplicate.Name) + (duplicate.Artist ? ' – ' + esc(duplicate.Artist) : '') +
                        '<br><span class="pt-hint">' + esc(note) + '</span></span></label>';
                }).join('') + '</div>';
            dialog.appendChild(wrapper);

            var row = actions(dialog);
            var cancel = button(t('cancel'));
            var addAll = button(t('dupAddAll'));
            var add = button(t('dupAdd'), 'pt-primary');
            row.appendChild(cancel);
            row.appendChild(addAll);
            row.appendChild(add);
            cancel.addEventListener('click', function () { close(undefined); });
            addAll.addEventListener('click', function () { close('all'); });
            add.addEventListener('click', function () {
                var ids = check.NewIds.slice();
                wrapper.querySelectorAll('input[type="checkbox"]:checked').forEach(function (box) {
                    ids.push(check.Duplicates[Number(box.getAttribute('data-index'))].Id);
                });
                close(ids);
            });
        });
    }

    // ------------------------------------------------------------------ duplicate warning for the stock "add to playlist"
    //
    // The stock dialog adds with POST /Playlists/{id}/Items?ids=... . The request is held back until the
    // check (and, if needed, the user's answer) is in. When the user picks a subset or cancels, the tracks
    // are added through the plugin and the stock request goes out with an empty id list, which the server
    // treats as a no-op, so the stock dialog closes normally.

    var ADD_PATTERN = /\/Playlists\/([0-9a-fA-F-]{32,36})\/Items(?:\?|$)/;

    function parseAdd(method, url) {
        if (!url || String(method).toUpperCase() !== 'POST' || url.indexOf('/PlaylistToolkit/') >= 0) {
            return null;
        }
        var match = ADD_PATTERN.exec(url);
        if (!match) {
            return null;
        }
        var parsed;
        try {
            parsed = new URL(url, window.location.href);
        } catch (error) {
            return null;
        }
        var key = null;
        parsed.searchParams.forEach(function (_, name) {
            if (name.toLowerCase() === 'ids') {
                key = name;
            }
        });
        if (!key) {
            return null;
        }
        var ids = parsed.searchParams.getAll(key).join(',').split(',').filter(Boolean);
        return ids.length ? { playlistId: match[1].replace(/-/g, ''), ids: ids, parsed: parsed, key: key } : null;
    }

    function refreshPanelFor(playlistId) {
        var panel = currentPanel;
        if (panel && panel.id.replace(/-/g, '') === playlistId && !panel.classic) {
            // Once soon, once after the stock request has had time to finish.
            [600, 2500].forEach(function (delay) {
                setTimeout(function () {
                    if (currentPanel === panel && !panel.classic) {
                        panel.load().catch(function () { });
                    }
                }, delay);
            });
        }
    }

    // Returns a promise for the URL to send (unchanged, or with an empty id list).
    function guardAdd(add, url) {
        if (!api()) {
            return Promise.resolve(url);
        }
        return getConfig().then(function (config) {
            if (!config.EnableDuplicateWarning) {
                return url;
            }
            return request('POST', 'Playlists/' + add.playlistId + '/Duplicates', { json: { Ids: add.ids } }).then(function (check) {
                if (!check.Duplicates.length) {
                    return url;
                }
                return confirmDuplicates(add.playlistId, check).then(function (answer) {
                    if (answer === 'all') {
                        return url;
                    }
                    add.parsed.searchParams.delete(add.key);
                    add.parsed.searchParams.set(add.key, '');
                    var emptied = add.parsed.toString();
                    if (!answer || answer.length === 0) {
                        toast(t('dupNothing'));
                        return emptied;
                    }
                    return request('POST', 'Playlists/' + add.playlistId + '/Items', { json: { Ids: answer } }).then(function (result) {
                        toast(t('dupAdded', result.Added, check.Total - answer.length));
                        return emptied;
                    });
                });
            });
        }).catch(function (error) {
            // Never block adding because the check failed.
            console.warn(LOG, 'duplicate check failed, adding unchecked', error);
            return url;
        }).then(function (finalUrl) {
            refreshPanelFor(add.playlistId);
            return finalUrl;
        });
    }

    // The stock menu removes tracks with DELETE /Playlists/{id}/Items?entryIds=...; the running queue follows.
    function parseRemove(method, url) {
        if (!url || String(method).toUpperCase() !== 'DELETE' || url.indexOf('/PlaylistToolkit/') >= 0) {
            return null;
        }
        var match = ADD_PATTERN.exec(url);
        return match ? match[1] : null;
    }

    window.fetch = function (input, init) {
        var url = typeof input === 'string' ? input : (input && input.url);
        var method = (init && init.method) || (input && input.method) || 'GET';
        var started = core.parsePlayNow(method, url);
        if (started) {
            var before = null;
            try {
                before = (remoteState() || {}).PlaylistItemId || null;
            } catch (error) { /* no player state yet */ }
            sentQueue = { sessionId: started.sessionId, itemIds: started.itemIds, startIndex: started.startIndex, at: Date.now(), before: before };
        }
        var removed = parseRemove(method, url);
        if (removed) {
            return originalFetch(input, init).then(function (response) {
                if (response && response.ok) {
                    playlistShrank(removed);
                }
                return response;
            });
        }
        var add = parseAdd(method, url);
        if (!add || typeof input !== 'string') {
            return originalFetch(input, init);
        }
        return guardAdd(add, url).then(function (finalUrl) { return originalFetch(finalUrl, init); });
    };

    var xhrOpen = XMLHttpRequest.prototype.open;
    var xhrSend = XMLHttpRequest.prototype.send;
    var xhrSetHeader = XMLHttpRequest.prototype.setRequestHeader;
    XMLHttpRequest.prototype.open = function (method, url) {
        this.__pp = { method: method, url: String(url), args: arguments, headers: [] };
        var removed = parseRemove(method, String(url));
        if (removed) {
            var request = this;
            this.addEventListener('loadend', function () {
                if (request.status >= 200 && request.status < 300) {
                    playlistShrank(removed);
                }
            });
        }
        return xhrOpen.apply(this, arguments);
    };
    XMLHttpRequest.prototype.setRequestHeader = function (name, value) {
        if (this.__pp) {
            this.__pp.headers.push([name, value]);
        }
        return xhrSetHeader.apply(this, arguments);
    };
    XMLHttpRequest.prototype.send = function (body) {
        var xhr = this;
        var state = xhr.__pp;
        var add = state && parseAdd(state.method, state.url);
        if (!add || state.args[2] === false) {
            return xhrSend.apply(xhr, arguments);
        }
        guardAdd(add, state.url).then(function (finalUrl) {
            try {
                if (finalUrl !== state.url) {
                    // Opening again resets the request; headers have to be set once more.
                    xhrOpen.call(xhr, state.method, finalUrl, true);
                    state.headers.forEach(function (header) { xhrSetHeader.call(xhr, header[0], header[1]); });
                }
                xhrSend.call(xhr, body);
            } catch (error) {
                // The caller aborted the request while the dialog was open.
                console.warn(LOG, error);
            }
        });
    };

    // ------------------------------------------------------------------ queue page ("Recently played" and "Up next")
    //
    // The web client's queue page (#/queue) is rebuilt as a fixed layout: the player (cover, title, controls) stays on top and
    // never scrolls away. Below it are two framed areas, each with its own scroll bar: "Recently played" (left on wide windows,
    // above on narrow ones) and "Up next". The page itself does not scroll, so nothing can make it jump.
    //   - Recently played: newest on top, right under the player, older ones further down: first what this queue has played
    //     (a log kept while the page is open, so a track that was skipped and taken out of the queue is in it at once), then the
    //     last played tracks Jellyfin remembers for the user (UserData LastPlayedDate), 50 per page, loaded when the user
    //     scrolls to the bottom of the frame. The frame opens at the top.
    //   - Up next: the stock list (drag and drop, remove, heart, thumb) with the running track and the rows before it hidden (the player on top shows the running track).
    // A click on a track of the history plays it at once, right after the running one; the queue goes on behind it.

    var HISTORY_PAGE = 50;
    var HISTORY_MAX_REQUESTS = 4;   // per page of history: requests spent on skipping entries without a real play
    var HISTORY_RETRIES = 3;

    function QueueView(page) {
        this.page = page;
        this.content = page.querySelector('.remoteControlContent');
        this.next = page.querySelector('.playlistSection');
        this.list = page.querySelector('.playlistSection .playlist');
        this.nextStart = 0;
        this.done = false;
        this.loading = false;
        this.queued = false;
        this.failures = 0;
        this.generation = 0;   // a new one for every start: answers of an earlier start are dropped
        this.flash = false;
        this.items = {};       // the items of the rows built here, by id
        this.runIndex = -1;    // row of the running track in the list (-1 unknown)
        this.played = [];      // queue entries this page has seen play, newest first
        this.lastCurrent = null;
    }

    QueueView.prototype.build = function () {
        ensureStyle();
        var self = this;
        var hist = document.createElement('section');
        hist.className = 'pt-q-pane pt-q-hist';
        hist.innerHTML = '<h2 class="pt-q-title">' + esc(t('queueHistory')) + '</h2><div class="pt-q-loading pt-hidden">' + esc(t('queueLoading')) + '</div>' +
            '<div class="pt-q-scroll"><div class="pt-q-session"></div><div class="pt-q-rows"></div><div class="pt-q-empty pt-hidden">' + esc(t('queueHistoryEmpty')) + '</div></div>';
        this.content.insertBefore(hist, this.next);
        this.hist = hist;
        this.scroller = hist.querySelector('.pt-q-scroll');
        this.rows = hist.querySelector('.pt-q-rows');
        this.session = hist.querySelector('.pt-q-session');
        this.loadingLabel = hist.querySelector('.pt-q-loading');
        this.histEmpty = hist.querySelector('.pt-q-empty');
        this.nextEmpty = document.createElement('div');
        this.nextEmpty.className = 'pt-q-empty pt-hidden';
        this.nextEmpty.textContent = t('queueNextEmpty');
        var heading = document.createElement('h2');
        heading.className = 'pt-q-title pt-q-next-title';
        heading.textContent = t('queueNext');
        this.next.insertBefore(heading, this.next.firstChild);
        this.next.insertBefore(this.nextEmpty, heading.nextSibling);   // right under the heading
        this.nextHeading = heading;
        this.page.classList.add('pt-q-on');
        this.size();
        this.onResize = function () { self.size(); };
        window.addEventListener('resize', this.onResize);
        hist.addEventListener('click', function (event) {
            var link = event.target.closest('a');
            var button = event.target.closest('button');
            var row = event.target.closest('.pt-q-row');
            var action = core.historyClickAction({ link: !!link, playlistButton: !!(button && button.hasAttribute('data-pt-playlists')), moreButton: !!(button && button.hasAttribute('data-pt-more')), otherButton: !!button, row: !!row });
            if (action === 'link') {
                handleArtistLink(event, link);
            } else if (action === 'playlists') {
                event.stopPropagation();
                playlistsDialog(row.getAttribute('data-pt-id'), row.getAttribute('data-pt-name')).catch(reportError);
            } else if (action === 'more') {
                event.stopPropagation();
                var id = row.getAttribute('data-pt-id');
                var name = row.getAttribute('data-pt-name');
                showMenu(button, [
                    { label: t('queueReplay'), icon: 'replay', run: function () { self.play(id, name, 'replay'); } },
                    { label: t('queuePlayNext'), icon: 'playlist_play', run: function () { self.play(id, name, 'next'); } },
                    { label: t('addToPlaylist'), icon: 'playlist_add', run: function () { playlistsDialog(id, name).catch(reportError); } }
                ]);
            } else if (action === 'play') {
                self.play(row.getAttribute('data-pt-id'), row.getAttribute('data-pt-name'), 'replay');
            }
        });
        // "Recently played" is one stop for the Tab key (arrow keys move inside); a row has an artist, an album, a heart, a playlist
        // button and a menu, and up to 200 rows came before "Up next".
        this.roveTarget = null;
        this.rover = new MutationObserver(function () { self.rove(); });
        this.rover.observe(this.scroller, { childList: true, subtree: true });
        this.scroller.addEventListener('focusin', function (event) {
            var control = event.target.closest && event.target.closest('a, button');
            if (control && self.scroller.contains(control)) {
                self.roveTarget = control;
                self.rove();
            }
        });
        this.scroller.addEventListener('keydown', function (event) {
            self.roveKey(event);
        });
        this.rove();
        this.scroller.addEventListener('scroll', function () {
            var scroller = self.scroller;
            if (scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 200) {
                self.loadMore();
            }
        }, { passive: true });
        // The stock heart sets its own title again after every click: a change of a title is corrected at once.
        this.titles = new MutationObserver(function () { self.fixHearts(); });
        this.titles.observe(this.page, { attributes: true, attributeFilter: ['title'], subtree: true });
        this.watcher = new MutationObserver(function () { self.queueDecorate(); });
        this.watcher.observe(this.list, { childList: true });
        // The session of another device changes without the stock list changing: look at its state about once a second.
        this.stateKey = '';
        this.stateTimer = setInterval(function () {
            if (!self.list.isConnected || !player || !isRemotePlayer()) {
                return;
            }
            var state = remoteState() || {};
            var key = [state.PlaylistItemId, (state.NowPlayingItem || {}).Id, (state.NowPlayingQueue || []).length].join('|');
            self.checkJump(state);
            self.repairStockList();
            self.nudgeStockList();
            self.size();
            if (key !== self.stateKey || self.isStale || self.isUncertain) {
                self.stateKey = key;
                self.queueDecorate();
            }
        }, 1000);
        // A click on a row of "Up next" jumps the other device to it. The stock page would send the list it last received (a copy that
        // can be older than the device's queue, and the device then loses entries); the plugin takes the queue of the session
        // fresh and sends it as it is, with the clicked entry's place in it (core.jumpCommand). The device needs a moment, so the row
        // says "starting …" at once and a second click on it meanwhile is not sent again.
        this.jump = null;
        this.list.addEventListener('click', function (event) {
            var row = event.target.closest && event.target.closest('.listItem');
            if (!row || !player || !isRemotePlayer() || event.target.closest('button, a, input')) {
                return;
            }
            event.stopPropagation();
            event.preventDefault();
            var entryId = row.getAttribute('data-playlistitemid') || '';
            if (row.classList.contains('pt-q-pending')) {
                return;
            }
            // A list the device has not confirmed (dimmed, "may be out of date", or the queue this page sent): no command is built on it.
            if (!entryId || self.isStale || self.isUncertain || self.isSent || row.classList.contains('pt-q-sent')) {
                toast(t('queueNotCurrent'));
                return;
            }
            // While a jump runs the device moves and the list moves with it: a second click would hit another row than the one
            // aimed at, so clicks wait until the list shows the new state (at most JUMP_LOCK_MS).
            if (core.jumpLocked(self.jump, self.settleUntil, Date.now(), JUMP_LOCK_MS)) {
                return;
            }
            self.clearJump();
            var note = document.createElement('span');
            note.className = 'pt-q-when pt-q-starting-note';
            note.textContent = t('queueStarting');
            var body = row.querySelector('.listItemBody') || row;
            body.appendChild(note);
            row.classList.add('pt-q-starting');
            var index = Array.prototype.indexOf.call(self.list.querySelectorAll(':scope > .listItem:not(.pt-q-pending):not(.pt-q-sent)'), row);
            self.jump = { entryId: entryId, itemId: row.getAttribute('data-id') || '', at: Date.now(), row: row, note: note, previous: (remoteState() || {}).PlaylistItemId };
            self.sendJump(self.jump, index).then(function (sent) {
                if (sent === null) {
                    self.clearJump();
                }
            }).catch(function (error) {
                self.clearJump();
                reportError(error);
            });
        }, true);
    };

    // GET /Sessions right before sending: the queue as the server holds it now. The URL carries the ids; the server takes a request
    // line of about 8 KB, so a queue that does not fit is cut to the window around the clicked entry (the only case in which the
    // device gets fewer entries than it had).
    QueueView.prototype.sendJump = function (jump, rowIndex) {
        var sessionId = playerSessionId();
        return request('GET', 'Sessions', { stock: true, query: { ControllableByUserId: api().getCurrentUserId() } }).then(function (sessions) {
            var session = (sessions || []).filter(function (item) { return item.Id === sessionId; })[0];
            var plan = core.jumpPlan(session, jump.entryId, { windowClients: WINDOW_CLIENTS, maxSteps: JUMP_MAX_STEPS });
            if (!plan) {
                toast(t('queueJumpFailed'));
                return null;
            }
            if (plan.kind === 'unconfirmed') {
                toast(t('queueJumpUnconfirmed'));
                return null;
            }
            if (plan.kind === 'blocked') {
                toast(t('queueJumpDuplicate', JUMP_MAX_STEPS));
                return null;
            }
            if (plan.kind === 'steps') {
                var send = function () { return request('POST', 'Sessions/' + encodeURIComponent(sessionId) + '/Playing/NextTrack', { stock: true, query: {} }); };
                var io = {
                    nextTrack: function () { jump.at = Date.now(); return send(); },
                    runningEntry: function () { return (remoteState() || {}).PlaylistItemId; },
                    wait: wait
                };
                return core.stepJump(io, plan.entries, { timeout: JUMP_STEP_TIMEOUT_MS, step: 150 }).then(function (result) {
                    if (!result.ok) {
                        toast(t('queueJumpFailed'));
                    }
                    return result.ok ? true : null;
                });
            }
            var command = plan.command;
            var window_ = core.jumpWindow(command, JUMP_MAX_IDS);
            var known = core.sessionQueue(session).map(function (entry) { return entry.PlaylistItemId; });
            remotePending.unshift({ sessionId: sessionId, itemId: command.itemId, index: rowIndex, known: known, at: Date.now(), silent: true });
            sentQueue = null;
            return request('POST', 'Sessions/' + encodeURIComponent(sessionId) + '/Playing', {
                stock: true, query: { playCommand: 'PlayNow', itemIds: window_.itemIds.join(','), startIndex: window_.startIndex }
            });
        });
    };

    var JUMP_MAX_IDS = 200;
    // Clients that read a PlayNow as a window of their own queue (the TV app): the jump sends the window, whatever the queue holds twice.
    var WINDOW_CLIENTS = ['Wholphin'];
    // Other clients with a track in the queue twice: the jump is "next track" step by step, at most this many entries ahead.
    var JUMP_MAX_STEPS = 6;
    var JUMP_STEP_TIMEOUT_MS = 5000;
    // The stock page asks the remote player for its list once when it is shown; when the device's first state arrives later (or the
    // player has not translated the queue yet) it gets an empty list and does not ask again until the queue changes. When the
    // session has a queue and the page has no rows, the page is told the queue was added (the event it asks again on).
    // The remote player of the web client builds its list from items fetched by track id: a track that is in the queue twice comes
    // back once, the entries are paired with the items by position, so entries show the wrong tracks and the last ones are missing
    // (seen on 2026-11-25 after "Play next" of a track that was queued later too). The list is rebuilt from the session's queue
    // (entry ids and tracks from the session, details from the items by track id) and the page is told to draw it again.
    QueueView.prototype.repairStockList = function () {
        var current = typeof player.getCurrentPlayer === 'function' ? player.getCurrentPlayer() : null;
        var queue = core.sessionQueue(remoteState());
        if (!current || current.isLocalPlayer !== false || !queue.length || !current.playlist || !current.playlist.length
            || core.listMatches(current.playlist, queue) || Date.now() - (this.lastRepair || 0) < 1000) {
            return;
        }
        var fixed = core.queueDetails(queue, current.playlist);
        if (fixed.missing) {
            return;     // the list is older than the queue (a track it has no details for): the stale rules handle that
        }
        this.lastRepair = Date.now();
        current.playlist = fixed.list;
        current.isPlaylistRendered = true;
        var callbacks = (current._callbacks && current._callbacks.playlistitemadd) || [];
        callbacks.slice(0).forEach(function (callback) {
            try {
                callback.call(current, { type: 'playlistitemadd' });
            } catch (error) {
                console.warn(LOG, 'could not redraw the stock list', error);
            }
        });
    };

    QueueView.prototype.nudgeStockList = function () {
        var current = typeof player.getCurrentPlayer === 'function' ? player.getCurrentPlayer() : null;
        if (!current || current.isLocalPlayer !== false || !(current.playlist && current.playlist.length)
            || this.list.querySelector(':scope > .listItem:not(.pt-q-pending):not(.pt-q-sent)') || Date.now() - (this.lastNudge || 0) < 3000) {
            return;
        }
        this.lastNudge = Date.now();
        current.isPlaylistRendered = true;
        var callbacks = (current._callbacks && current._callbacks.playlistitemadd) || [];
        callbacks.slice(0).forEach(function (callback) {
            try {
                callback.call(current, { type: 'playlistitemadd' });
            } catch (error) {
                console.warn(LOG, 'could not nudge the stock list', error);
            }
        });
    };

    var JUMP_WAIT_MS = 6000;
    var JUMP_LOCK_MS = 4000;     // clicks on "Up next" are held back this long at most while a jump runs
    var JUMP_SETTLE_MS = 500;    // and this long after the device reports the new track (the list needs a moment to follow)

    QueueView.prototype.clearJump = function () {
        if (this.jump) {
            this.jump.row.classList.remove('pt-q-starting');
            this.jump.note.remove();
            this.jump = null;
        }
    };

    // The session reports the clicked entry as the running one (or too long has passed): the "starting" mark goes away.
    QueueView.prototype.checkJump = function (state) {
        var jump = this.jump;
        if (!jump) {
            return;
        }
        var arrived = state && (state.PlaylistItemId === jump.entryId || (state.PlaylistItemId !== jump.previous && normalize((state.NowPlayingItem || {}).Id) === normalize(jump.itemId)));
        if (arrived) {
            console.debug(LOG, 'jump reported after ' + (Date.now() - jump.at) + ' ms');
        }
        if (arrived || Date.now() - jump.at >= JUMP_WAIT_MS) {
            if (arrived) {
                this.settleUntil = Date.now() + JUMP_SETTLE_MS;
            }
            this.clearJump();
        }
    };

    QueueView.prototype.destroy = function () {
        this.clearJump();
        this.generation++;
        clearInterval(this.stateTimer);
        if (this.watcher) {
            this.watcher.disconnect();
        }
        if (this.rover) {
            this.rover.disconnect();
        }
        if (this.titles) {
            this.titles.disconnect();
        }
        window.removeEventListener('resize', this.onResize);
        this.page.classList.remove('pt-q-on');
        this.content.style.height = '';
        if (this.hist) {
            this.hist.remove();
        }
        if (this.nextHeading) {
            this.nextHeading.remove();
        }
        this.next.classList.remove('pt-q-stale');
        this.list.querySelectorAll(':scope > .listItem.pt-hidden').forEach(function (row) { row.classList.remove('pt-hidden'); });
    };

    // The page is exactly as high as the window: the fixed layout needs a height to share between the two frames.
    // In a low window the two lists would be left with a few pixels: the layout then gets the height it needs and the page scrolls.
    var QUEUE_LIST_MIN = 220;

    QueueView.prototype.size = function () {
        var top = this.content.getBoundingClientRect().top + window.scrollY;
        var lists = window.matchMedia && window.matchMedia('(max-width:900px)').matches ? 2 : 1;
        var height = Math.max(240, window.innerHeight - top - 8);
        this.content.style.height = height + 'px';
        // What the layout left for the lists is measured: when it is less than a usable list, the page gets the missing height
        // (and scrolls) instead of squeezing the lists to a header line. The other sections of the page share the grid, so the
        // measurement is repeated until the lists have their height.
        for (var round = 0; round < 4; round++) {
            var panes = [this.hist, this.next].filter(Boolean).map(function (pane) { return pane.getBoundingClientRect().height; });
            var smallest = panes.length ? Math.min.apply(null, panes) : QUEUE_LIST_MIN;
            if (smallest >= QUEUE_LIST_MIN - 1) {
                break;
            }
            height += (QUEUE_LIST_MIN - smallest) * lists;
            this.content.style.height = height + 'px';
        }
    };

    // The page is shown again: start over with the newest history.
    QueueView.prototype.reset = function () {
        this.rows.innerHTML = '';
        this.session.innerHTML = '';
        this.nextStart = 0;
        this.pageCache = {};
        this.done = false;
        this.failures = 0;
        this.loading = false;
        this.sessionKey = null;
        window.scrollTo(0, 0);
        this.size();
        this.start();
    };

    QueueView.prototype.start = function () {
        // No waiting for the stock page: the history does not depend on its list. The queue's own rows are drawn at once and
        // again when the stock list fills (the watcher of the list calls decorate).
        ++this.generation;
        this.decorate();
        this.loadMore();
    };

    // Things only a real play counts: PlayCount 0 with a play date comes from something that wrote user data without a
    // playback (for example a sync from another app), so such entries are not "heard".
    function isRealPlay(item) {
        var data = item.UserData || {};
        return !!data.LastPlayedDate && (data.PlayCount || 0) > 0;
    }

    // The server's history in pages of HISTORY_PAGE, newest play first. All pages that one run may need are asked for at the same
    // time (a page full of entries without a real play would otherwise cost one request after the other); the pages are used in
    // order, so the result is the same as with one request after the other. Pages not used yet stay for the next run.
    QueueView.prototype.fetchPage = function () {
        var self = this;
        var client = api();
        var userId = client.getCurrentUserId();
        var cache = this.pageCache || (this.pageCache = {});
        function page(start) {
            if (!cache[start]) {
                var promise = Promise.resolve(client.getItems(userId, {
                    IncludeItemTypes: 'Audio', Recursive: true, Filters: 'IsPlayed', SortBy: 'DatePlayed', SortOrder: 'Descending',
                    Fields: 'AlbumId,ParentId', EnableUserData: true, EnableImageTypes: 'Primary', ImageTypeLimit: 1, StartIndex: start, Limit: HISTORY_PAGE
                }));
                cache[start] = promise;
                promise.catch(function () { if (cache[start] === promise) { delete cache[start]; } });
            }
            return cache[start];
        }
        var firstStart = self.nextStart;
        for (var i = 0; i < HISTORY_MAX_REQUESTS; i++) {
            page(firstStart + i * HISTORY_PAGE);
        }
        var found = [];
        var requests = 0;
        function step() {
            if (self.done || found.length >= HISTORY_PAGE || requests >= HISTORY_MAX_REQUESTS) {
                return Promise.resolve(found);
            }
            var start = self.nextStart;
            requests++;
            return page(start).then(function (result) {
                delete cache[start];
                var items = result.Items || [];
                self.nextStart += items.length;
                if (items.length < HISTORY_PAGE) {
                    self.done = true;
                }
                found = found.concat(items.filter(isRealPlay));
                return step();
            });
        }
        return step();
    };

    // Loads the next older page and puts it below the rows that are there (the frame lists newest first, so older rows
    // go to the end and nothing the user looks at moves).
    QueueView.prototype.loadMore = function () {
        var self = this;
        if (this.loading || this.done || !this.page.isConnected) {
            return;
        }
        this.loading = true;
        this.loadingLabel.classList.remove('pt-hidden');
        var generation = this.generation;
        this.fetchPage().then(function (items) {
            if (generation !== self.generation) {
                return;
            }
            self.failures = 0;
            var fragment = document.createDocumentFragment();
            items.forEach(function (item) { fragment.appendChild(self.row(item)); });
            self.rows.appendChild(fragment);
            self.hideShown();
        }).catch(function (error) {
            console.warn(LOG, 'could not load the recently played tracks', error);
            if (generation === self.generation && ++self.failures <= HISTORY_RETRIES) {
                setTimeout(function () { self.loadMore(); }, 1500 * self.failures);
            }
        }).then(function () {
            self.loading = false;
            self.loadingLabel.classList.add('pt-hidden');
            self.updateEmpty();
            // A frame that is not full has no scroll bar to pull: fill it.
            if (generation === self.generation && !self.done && self.failures === 0 && self.scroller.scrollHeight <= self.scroller.clientHeight + 20) {
                self.loadMore();
            }
        });
    };

    function albumLink(item) {
        return item.AlbumId && item.Album ? '<a href="#/details?id=' + esc(item.AlbumId) + '&amp;serverId=' + esc(api().serverId()) + '" class="pt-link">' + esc(item.Album) + '</a>' : esc(item.Album || '');
    }

    function artistLinks(names) {
        var moved = articleState.on && names.some(function (name) { return splitArticle(name); });
        return names.map(function (name) {
            return '<a href="#" class="pt-link" data-pt-artist="' + esc(name) + '">' + esc(artistLabel(name)) + '</a>';
        }).join(moved ? '; ' : ', ');
    }

    // One row, the same build as a row of the queue: cover, title with artist and album (links), heart (the Dislike plugin
    // adds the thumb next to it). when: small, only in the second line, so it covers no button.
    QueueView.prototype.row = function (item, when) {
        this.items[item.Id] = item;
        var element = document.createElement('div');
        element.className = 'listItem listItem-border pt-q-row';
        element.setAttribute('data-pt-id', item.Id);
        element.setAttribute('data-pt-name', item.Name || '');
        element.title = t('queuePlayNow');
        var playedAt = item.PtAt || (item.UserData && item.UserData.LastPlayedDate ? Date.parse(item.UserData.LastPlayedDate) : 0) || 0;
        element.setAttribute('data-pt-at', String(playedAt));
        if (when === undefined) {
            element.setAttribute('data-pt-server', '');
        }
        var artists = item.Artists && item.Artists.length ? item.Artists : (item.AlbumArtist ? [item.AlbumArtist] : []);
        var date = when === undefined && item.UserData && item.UserData.LastPlayedDate
            ? new Date(item.UserData.LastPlayedDate).toLocaleString(uiLanguage(), { dateStyle: 'short', timeStyle: 'short' })
            : (when || (when === '' && item.PtAt ? new Date(item.PtAt).toLocaleString(uiLanguage(), { dateStyle: 'short', timeStyle: 'short' }) : ''));
        var second = [artists.length ? artistLinks(artists) : '', albumLink(item)].filter(Boolean).join(' · ') + (date ? ' <span class="pt-q-when">' + esc(date) + '</span>' : '');
        var imageUrl = null;
        if (item.ImageTags && item.ImageTags.Primary) {
            imageUrl = api().getUrl('Items/' + item.Id + '/Images/Primary', { maxHeight: 90, tag: item.ImageTags.Primary, quality: 90 });
        } else if (item.AlbumId && item.AlbumPrimaryImageTag) {
            imageUrl = api().getUrl('Items/' + item.AlbumId + '/Images/Primary', { maxHeight: 90, tag: item.AlbumPrimaryImageTag, quality: 90 });
        }
        var favorite = !!(item.UserData && item.UserData.IsFavorite);
        element.innerHTML =
            '<div class="listItemImage cardImageContainer defaultCardBackground defaultCardBackground' + (1 + (parseInt(String(item.Id).slice(-2), 16) || 0) % 5) + '" style="' + (imageUrl ? 'background-image:url(&quot;' + esc(imageUrl) + '&quot;)' : '') + '">' +
            (imageUrl ? '' : '<span class="cardImageIcon material-icons audiotrack" aria-hidden="true"></span>') + '</div>' +
            '<div class="listItemBody"><div class="listItemBodyText"><bdi>' + esc(item.Name) + '</bdi></div>' +
            '<div class="listItemBodyText secondary"><bdi>' + second + '</bdi></div></div>' +
            '<button is="emby-ratingbutton" type="button" class="listItemButton paper-icon-button-light emby-button" data-id="' + esc(item.Id) + '" data-serverid="' + esc(api().serverId()) +
            '" data-itemtype="Audio" data-likes="" data-isfavorite="' + (favorite ? 'true' : 'false') + '"><span class="material-icons favorite" aria-hidden="true"></span></button>' +
            '<button type="button" class="listItemButton paper-icon-button-light emby-button pt-q-addpl" data-pt-playlists title="' + esc(t('addToPlaylist')) + '" aria-label="' +
            esc(t('queueAddToPlaylist', item.Name || '')) + '"><span class="material-icons playlist_add" aria-hidden="true"></span></button>' +
            '<button type="button" class="listItemButton paper-icon-button-light emby-button pt-q-more" data-pt-more title="' + esc(t('queueMore', item.Name || '')) + '" aria-label="' + esc(t('queueMore', item.Name || '')) +
            '"><span class="material-icons more_vert" aria-hidden="true"></span></button>';
        return element;
    };

    // The controls of one row that can take the focus (a hidden row has none).
    function rowControls(row) {
        return [].slice.call(row.querySelectorAll('a, button')).filter(function (node) { return !node.disabled && node.getClientRects().length > 0; });
    }

    // Roving tab stop of "Recently played": exactly one control has tabindex 0 (the last one that had the focus, else the first).
    QueueView.prototype.rove = function () {
        var all = [].slice.call(this.scroller.querySelectorAll('a, button'));
        if (!all.length) {
            return;
        }
        var stop = this.roveTarget && this.scroller.contains(this.roveTarget) && this.roveTarget.getClientRects().length > 0 ? this.roveTarget : null;
        if (!stop) {
            stop = all.filter(function (node) { return !node.disabled && node.getClientRects().length > 0; })[0] || null;
        }
        all.forEach(function (node) {
            var wanted = node === stop ? '0' : '-1';
            if (node.getAttribute('tabindex') !== wanted) {
                node.setAttribute('tabindex', wanted);
            }
        });
    };

    // Arrow keys inside "Recently played": up and down go to the same control of the row above or below, left and right to the
    // neighbour in the row.
    QueueView.prototype.roveKey = function (event) {
        var keys = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] };
        var step = keys[event.key];
        var control = event.target.closest && event.target.closest('a, button');
        var row = control && control.closest('.pt-q-row');
        if (!step || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || !row || !this.scroller.contains(row)) {
            return;
        }
        var controls = rowControls(row);
        var column = controls.indexOf(control);
        var target = null;
        if (step[1]) {
            target = controls[column + step[1]] || null;
        } else {
            var sibling = row;
            do {
                sibling = step[0] > 0 ? sibling.nextElementSibling : sibling.previousElementSibling;
            } while (sibling && !(sibling.classList.contains('pt-q-row') && rowControls(sibling).length));
            if (!sibling && row.parentNode === this.rows && step[0] < 0 && this.session) {
                var own = this.session.querySelectorAll('.pt-q-row');
                sibling = own.length ? own[own.length - 1] : null;
            } else if (!sibling && row.parentNode === this.session && step[0] > 0) {
                sibling = [].slice.call(this.rows.querySelectorAll('.pt-q-row')).filter(function (node) { return rowControls(node).length; })[0] || null;
            }
            if (sibling) {
                var there = rowControls(sibling);
                target = there[Math.min(Math.max(column, 0), there.length - 1)] || null;
            }
        }
        event.preventDefault();
        if (target) {
            target.focus();
        }
    };

    // The stock heart names itself "Add to favorites" (US spelling); the plugin writes "favourites" everywhere else.
    QueueView.prototype.fixHearts = function () {
        this.page.querySelectorAll('button[is="emby-ratingbutton"]').forEach(function (button) {
            if (!button.querySelector('.favorite, .favorite_border')) {
                return;     // not a heart (the thumb of the Dislike plugin)
            }
            var title = t(button.getAttribute('data-isfavorite') === 'true' ? 'removeFavorite' : 'addFavorite');
            if (button.title !== title) {
                button.title = title;
            }
        });
    };

    // Short texts for a frame with nothing in it (no history, no queue). Called after the history is loaded and after every decorate.
    QueueView.prototype.updateEmpty = function () {
        var rows = this.scroller.querySelectorAll('.pt-q-row:not(.pt-hidden)').length;
        this.histEmpty.classList.toggle('pt-hidden', rows > 0 || !this.done || this.loading || this.failures > 0);
        this.nextEmpty.classList.toggle('pt-hidden', !!this.list.querySelector('.listItem'));
    };

    QueueView.prototype.queueDecorate = function () {
        var self = this;
        if (this.queued) {
            return;
        }
        this.queued = true;
        requestAnimationFrame(function () { self.queued = false; self.decorate(); });
    };

    // A history row of a track that this page saw play (or is playing) is hidden: the rows of the queue's own block show it.
    QueueView.prototype.hideShown = function () {
        var shown = this.shownIds || {};
        this.scroller.querySelectorAll('.pt-q-row[data-pt-server]').forEach(function (row) {
            row.classList.toggle('pt-hidden', !!shown[normalize(row.getAttribute('data-pt-id'))]);
        });
        this.mergeFresh();
        this.fixHearts();
        this.updateEmpty();
    };

    // "Recently played" is ordered by time, newest on top. The log rows of this page (what it saw end) sit in the first block, the
    // server's history below; a track that ended while this page was not watching is only in the history, so it would stand below older
    // log rows. History rows that are newer than the oldest log row therefore move into the first block, and that block is sorted by
    // the time of its rows (log: when this page saw it end; history: the server's date of the last play).
    QueueView.prototype.mergeFresh = function () {
        var block = this.session;
        var times = core.rowTimes([].slice.call(block.querySelectorAll(':scope > .pt-q-row:not([data-pt-server])')).map(rowTime));
        if (times.length) {
            var oldest = Math.min.apply(null, times);
            [].slice.call(this.rows.querySelectorAll(':scope > .pt-q-row[data-pt-server]')).forEach(function (row) {
                if (!row.classList.contains('pt-hidden') && rowTime(row) > oldest) {
                    block.appendChild(row);
                }
            });
        }
        var rows = [].slice.call(block.children);
        var sorted = core.byTimeDescending(rows.map(function (row, index) { return { row: row, at: rowTime(row), index: index }; })).map(function (entry) { return entry.row; });
        if (sorted.some(function (row, i) { return row !== rows[i]; })) {
            sorted.forEach(function (row) { block.appendChild(row); });
        }
    };

    function rowTime(row) {
        return Number(row.getAttribute('data-pt-at')) || 0;
    }

    // Keeps the log of what this page saw play: the entry that was running before the current one goes to the top. Only entries that
    // were seen running are logged (the entries before the running one are not: a jump or a skip passes over entries that never
    // played; what played before the page was opened comes from the server's history below). An entry that left the queue meanwhile
    // (skipped by a dislike, removed) stays in the log. running: the running entry with its details, or null.
    QueueView.prototype.updateLog = function (running) {
        var known = {};
        this.played.forEach(function (entry) { known[entry.PlaylistItemId] = true; });
        var added = false;
        var last = this.lastCurrent;
        if (last && last.PlaylistItemId && !known[last.PlaylistItemId] && (!running || last.PlaylistItemId !== running.PlaylistItemId)) {
            last.PtAt = last.PtAt || Date.now();    // fallback only: normally set when the entry was first seen running
            this.played.unshift(last);
            added = true;
        }
        if (running || !last) {
            // The start of the entry: the time this page first saw it running ("Recently played" shows it and is ordered by it).
            if (running && running.PlaylistItemId) {
                if (!this.currentSince || this.currentSince.entry !== running.PlaylistItemId) {
                    this.currentSince = { entry: running.PlaylistItemId, at: Date.now() };
                }
                running.PtAt = this.currentSince.at;
            }
            this.lastCurrent = running || null;
        }
        if (this.played.length > 200) {
            this.played.length = 200;
        }
        return added;
    };

    // After every change of the queue or of the running track: the rows of the queue up to the running track leave "Up next",
    // the log of played tracks is shown at the top of the history frame, fresh hearts are read for it.
    // Hides the running song and the rows before it. The running song is the row the stock page marks as playing: that holds for
    // the browser's own player and for a remote session (a TV) alike; the browser's own queue is only the fallback.
    // Hidden rows stay in the list, so the indexes that drag and drop and the menus use do not change.
    QueueView.prototype.applyRange = function (local) {
        var rows = this.list.querySelectorAll(':scope > .listItem:not(.pt-q-pending):not(.pt-q-sent)');
        var marked = -1;
        var entries = [];
        rows.forEach(function (row, index) {
            if (marked < 0 && row.querySelector('.playlistIndexIndicatorImage')) {
                marked = index;
            }
            entries.push({ itemId: row.getAttribute('data-id') || '', entryId: row.getAttribute('data-playlistitemid') || '' });
        });
        // For a player on another device the session's own state is newer than the marker (the stock page draws the marker
        // from the queue that device reported, which can be late).
        var stale = false;
        var uncertain = false;
        var queuedRows = [];
        var sentIds = null;
        if (player && isRemotePlayer()) {
            var state = remoteState() || {};
            var session = { entryId: state.PlaylistItemId, itemId: (state.NowPlayingItem || {}).Id };
            var sessionId = playerSessionId();
            var update = core.pendingUpdate(remotePending.filter(function (entry) { return entry.sessionId === sessionId && Date.now() - entry.at < PENDING_MS; }), state);
            remotePending = update.pending;
            queuedRows = update.rows;
            var running = core.runningRow(entries, session, marked, false, remotePending);
            if (running.stale) {
                // Stale for more than a moment: use the one row that has the running track (when there is exactly one) instead of
                // "updating" for a whole song.
                if (this.staleKey !== session.entryId) {
                    this.staleKey = session.entryId;
                    this.staleSince = Date.now();
                }
                if (Date.now() - this.staleSince >= STALE_GUESS_MS) {
                    running = core.runningRow(entries, session, marked, true, remotePending);
                }
            } else {
                this.staleKey = null;
            }
            // A device this page started something on (a PlayNow sent from here) has the queue that was sent, whatever its last report
            // says: while the stock list does not have the running entry, that list is shown (not clickable, nothing is sent from it).
            if (running.stale || running.uncertain) {
                var known = core.sentView(sentQueue && sentQueue.sessionId === sessionId ? sentQueue : null, session);
                if (known) {
                    sentIds = known.ids;
                    running = { index: -1, stale: false, sent: true };
                }
            }
            marked = running.index;
            stale = running.stale;
            uncertain = !!running.uncertain;
        } else {
            remotePending = [];
        }
        this.runIndex = marked;
        this.isStale = stale;
        this.isUncertain = uncertain;
        this.isSent = !!sentIds;
        this.setStale(stale, uncertain);
        var first = sentIds ? rows.length : (stale ? 0 : core.firstVisibleRow(marked, local));
        rows.forEach(function (row, index) { row.classList.toggle('pt-hidden', index < first); });
        this.syncQueuedRows(rows, stale || sentIds ? -1 : marked, queuedRows);
        this.syncSentRows(sentIds || []);
    };

    // Tracks this page put into the queue of another device that the device has not reported yet (Jellyfin 12.4 learns a session's
    // queue only from playback-stopped reports): shown behind the running track as "queued", newest first, until the device
    // reports them. The stock list is not told about them, so these rows are the page's own. The DOM is only touched when the
    // wanted rows differ from the ones there (the list is watched; every change of it runs this again).
    var remotePending = [];
    var PENDING_MS = 20 * 60 * 1000;

    QueueView.prototype.syncQueuedRows = function (rows, running, queued) {
        var self = this;
        var present = Array.prototype.slice.call(this.list.querySelectorAll(':scope > .pt-q-pending'));
        var anchor = running >= 0 && rows[running] ? rows[running] : null;
        var want = core.queuedOrder(queued);
        var same = present.length === want.length && present.every(function (element, i) {
            var previous = i === 0 ? anchor : present[i - 1];
            var before = previous ? previous.nextElementSibling : self.list.firstElementChild;
            return element.getAttribute('data-pt-pending') === want[i].itemId && before === element;
        });
        if (same) {
            return;
        }
        present.forEach(function (element) { element.remove(); });
        var after = anchor;
        want.forEach(function (entry) {
            var element = self.queuedRow(entry);
            if (after) {
                after.after(element);
            } else {
                self.list.insertBefore(element, self.list.firstChild);
            }
            after = element;
        });
    };

    // What this page started on another device with a PlayNow (the stock play buttons, "Play from here"): the ids as they were sent.
    // The device takes that as its queue, but Jellyfin 12.4 learns it only when the device reports a stop.
    var sentQueue = null;

    // The rows of the queue that was sent, behind the running track: drawn by the page itself (the stock list is the old queue), not
    // clickable. The details of the tracks are fetched once (up to 100 ids per request).
    QueueView.prototype.syncSentRows = function (ids) {
        var self = this;
        var present = Array.prototype.slice.call(this.list.querySelectorAll(':scope > .pt-q-sent'));
        var keys = ids.map(normalize);
        var wanted = keys.filter(function (id) { return self.items[id]; });
        var missing = keys.filter(function (id) { return !self.items[id]; });
        if (missing.length && !this.sentLoading) {
            this.sentLoading = true;
            var generation = this.generation;
            var chunks = [];
            for (var at = 0; at < missing.length; at += 100) {
                chunks.push(missing.slice(at, at + 100));
            }
            Promise.all(chunks.map(function (chunk) {
                return Promise.resolve(api().getItems(api().getCurrentUserId(), { Ids: chunk.join(','), EnableUserData: true, Fields: 'AlbumId,ParentId', EnableImageTypes: 'Primary', ImageTypeLimit: 1 }));
            })).then(function (results) {
                results.forEach(function (result) { (result.Items || []).forEach(function (item) { self.items[normalize(item.Id)] = item; }); });
            }).catch(function () { }).then(function () {
                self.sentLoading = false;
                if (generation === self.generation) {
                    self.queueDecorate();
                }
            });
        }
        var same = present.length === wanted.length && present.every(function (element, i) { return element.getAttribute('data-pt-sent') === wanted[i]; });
        if (same) {
            return;
        }
        present.forEach(function (element) { element.remove(); });
        wanted.forEach(function (id) {
            var element = self.row(self.items[id], '');
            element.classList.add('pt-q-sent');
            element.classList.remove('pt-q-row');
            element.removeAttribute('title');
            element.setAttribute('data-pt-sent', id);
            element.querySelectorAll('.pt-q-addpl, .pt-q-more').forEach(function (button) { button.remove(); });
            self.list.appendChild(element);
        });
    };

    QueueView.prototype.queuedRow = function (entry) {
        var element = this.row(this.items[entry.itemId] || { Id: entry.itemId, Name: entry.name }, t('queueQueued'));
        element.classList.add('pt-q-pending');
        element.classList.remove('pt-q-row');
        element.removeAttribute('title');
        element.setAttribute('data-pt-pending', entry.itemId);
        element.querySelectorAll('.pt-q-addpl, .pt-q-more').forEach(function (button) { button.remove(); });
        return element;
    };

    // The list of a remote session is older than the session's running entry: it is dimmed with a note until a consistent
    // state arrives (the next report of the device), and nothing is hidden meanwhile.
    var STALE_GUESS_MS = 3000;

    QueueView.prototype.setStale = function (stale, uncertain) {
        this.next.classList.toggle('pt-q-stale', stale);
        var note = this.nextHeading ? this.nextHeading.querySelector('.pt-q-updating') : null;
        var text = stale ? t('queueUpdating') : (uncertain ? t('queueUncertain') : '');
        if (text && !note && this.nextHeading) {
            note = document.createElement('span');
            note.className = 'pt-q-updating';
            this.nextHeading.appendChild(note);
        }
        if (note && text) {
            note.textContent = text;
        } else if (note) {
            note.remove();
        }
    };

    QueueView.prototype.decorate = function () {
        var self = this;
        this.size();   // the player on top changes its height when its cover or the window size does
        this.applyRange(-1);
        if (!getPlayer()) {
            return Promise.resolve();
        }
        // A remote player's own getPlaylist hands its list out once per change and then answers with an empty one: asking for it
        // here would take the list away from the stock page. The queue of a remote session comes from the session's state.
        var remote = isRemotePlayer();
        return (remote ? Promise.resolve(remoteQueue()) : queueItems()).then(function (queue) {
            var current = remote ? core.remoteQueueIndex(remoteState()) : player.getCurrentPlaylistIndex();
            self.applyRange(current);
            var running = remote ? remoteRunning(queue, current) : (current >= 0 ? queue[current] : null);
            self.updateLog(running);
            var shown = {};
            self.played.forEach(function (entry) { shown[normalize(entry.Id)] = true; });
            if (running) {
                shown[normalize(running.Id)] = true;
            }
            self.shownIds = shown;
            var key = self.played.map(function (entry) { return entry.PlaylistItemId; }).join(',');
            var scroller = self.scroller;
            if (key !== self.sessionKey) {
                var heightBefore = scroller.scrollHeight;
                var topBefore = scroller.scrollTop;
                self.sessionKey = key;
                // The log rows are built again; history rows that moved up here (see mergeFresh) stay.
                self.session.querySelectorAll(':scope > .pt-q-row:not([data-pt-server])').forEach(function (row) { row.remove(); });
                self.played.forEach(function (entry) { self.session.appendChild(self.row(entry, '')); });
                if (topBefore > 5) {
                    scroller.scrollTop = topBefore + (scroller.scrollHeight - heightBefore); // not at the top: keep what is looked at
                }
                self.refreshHearts();
            }
            self.hideShown();
            self.fixHearts();
            if (self.flash) {
                self.flash = false;
                var head = self.page.querySelector('.nowPlayingInfoContainer');
                var first = self.session.firstElementChild;
                [head, first].forEach(function (target) {
                    if (target) {
                        target.classList.add('pt-q-flash');
                        setTimeout(function () { target.classList.remove('pt-q-flash'); }, 2500);
                    }
                });
            }
        }).catch(function () { });
    };

    // The queue's entries carry the user data of the moment they were queued. The hearts of the log rows are checked
    // against the server; a row whose heart differs is built again.
    QueueView.prototype.refreshHearts = function () {
        var self = this;
        var ids = this.played.slice(0, 40).map(function (entry) { return entry.Id; });
        if (!ids.length) {
            return;
        }
        var generation = this.generation;
        Promise.resolve(api().getItems(api().getCurrentUserId(), { Ids: ids.join(','), EnableUserData: true, Fields: 'AlbumId' })).then(function (result) {
            if (generation !== self.generation) {
                return;
            }
            var fresh = {};
            (result.Items || []).forEach(function (item) { fresh[normalize(item.Id)] = !!(item.UserData && item.UserData.IsFavorite); });
            self.session.querySelectorAll('.pt-q-row').forEach(function (row) {
                var id = normalize(row.getAttribute('data-pt-id'));
                var heart = row.querySelector('button[is="emby-ratingbutton"]');
                if (heart && fresh[id] !== undefined && (heart.getAttribute('data-isfavorite') === 'true') !== fresh[id]) {
                    var entry = self.played.filter(function (e) { return normalize(e.Id) === id; })[0];
                    if (entry) {
                        var copy = Object.assign({}, entry, { UserData: Object.assign({}, entry.UserData || {}, { IsFavorite: fresh[id] }) });
                        row.replaceWith(self.row(copy, ''));
                    }
                }
            });
        }).catch(function () { });
    };

    // Actions on a track of the history (a click on the row is "replay"):
    //   next    the song becomes a new entry right behind the running one; nothing else changes.
    //   replay  the same, then the player skips to it: the song plays at once, the queue goes on behind it.
    // Never a step that addresses an existing entry of the queue (see core.historyPlan). A local player does the steps itself;
    // for a player on another device (a remote session) the commands are sent to the session directly: its own list of the
    // queue (getPlaylist) is empty most of the time, so it cannot tell whether something is running. The track that ran before
    // appears at the bottom of the history; both are lit up for a moment, so nothing looks as if it had vanished.
    QueueView.prototype.play = function (id, name, action) {
        var self = this;
        if (!getPlayer()) {
            return;
        }
        if (core.repeatedClick(this.lastAction, id, action, Date.now(), REPEAT_CLICK_MS)) {
            return;
        }
        // The list re-orders a moment after a replay (the song that ran moves in on top, the clicked row leaves), so a second click
        // on the same spot would hit another row. For REPEAT_CLICK_MS after a replay every further replay click is ignored.
        if (action === 'replay' && this.lastAction && this.lastAction.action === 'replay' && Date.now() - this.lastAction.at < REPEAT_CLICK_MS) {
            return;
        }
        this.lastAction = { id: id, action: action, at: Date.now() };
        var remote = isRemotePlayer();
        var running = remote ? !!(remoteState() || {}).NowPlayingItem : false;
        var begin = remote ? Promise.resolve(running) : queueItems().then(function (queue) { return queue.length > 0 && player.getCurrentPlaylistIndex() >= 0; });
        var work = begin.then(function (isRunning) {
            self.flash = action !== 'next';
            if (remote && isRunning) {
                // One replay at a time: a second click waits until the first one is through (no overlapping insert and skip).
                var sessionId = playerSessionId();
                var state = remoteState() || {};
                remotePending.unshift({ sessionId: sessionId, itemId: id, name: name, index: self.runIndex, at: Date.now(), silent: false,
                    known: core.sessionQueue(state).map(function (entry) { return entry.PlaylistItemId; }) });
                var added = remotePending[0];
                self.queueDecorate();
                var send = function (step) {
                    var command = core.sessionCommand(sessionId, step, id);
                    return request(command.method, command.path, { stock: true, query: command.query });
                };
                return getConfig().then(function (config) {
                    var io = {
                        playNext: function () { return send('playNext'); },
                        nextTrack: function () { return send('nextTrack'); },
                        runningId: function () { return ((remoteState() || {}).NowPlayingItem || {}).Id; },
                        wait: wait
                    };
                    var opts = { delay: Math.max(0, config.RemoteSkipDelayMs), step: 250, timeout: 4000 };
                    return replaySerial(function () { return core.replayRemote(io, id, action, opts); }).catch(function (error) {
                        remotePending = remotePending.filter(function (entry) { return entry !== added; });
                        throw error;
                    });
                });
            }
            var options = { ids: [id], serverId: api().serverId() };
            var steps = core.historyPlan(action, isRunning);
            return steps.reduce(function (chain, step) {
                return chain.then(function () {
                    if (remote) {
                        var command = core.sessionCommand(playerSessionId(), step, id);
                        return request(command.method, command.path, { stock: true, query: command.query });
                    }
                    return step === 'playNow' ? player.play(options) : step === 'playNext' ? player.queueNext(options) : player.nextTrack();
                });
            }, Promise.resolve()).then(function () { return action === 'next' ? 'queued' : 'playing'; });
        });
        work.then(function (result) {
            toast(t(result === 'playing' ? 'queuePlaying' : (result === 'notSwitched' ? 'queueNotSwitched' : 'queueNextDone'), name));
            self.queueDecorate();
        }).catch(reportError);
    };

    var replaySerial = core.makeSerial();
    var REPEAT_CLICK_MS = 1500;   // a second click on the same row within this time (double click) is not a second replay

    // The player of another device (a remote session), as the web client's player manager sees it.
    function isRemotePlayer() {
        try {
            var current = typeof player.getCurrentPlayer === 'function' ? player.getCurrentPlayer() : null;
            return !!current && current.isLocalPlayer === false;
        } catch (error) {
            return false;
        }
    }

    function playerSessionId() {
        var info = typeof player.getPlayerInfo === 'function' ? player.getPlayerInfo() : null;
        return info ? info.id : null;
    }

    // The queue of the remote session with the details of its entries (names, artists, ...) that the remote player has already
    // fetched for the stock page (its field playlist; reading it does not use up the list the way getPlaylist does).
    function remoteQueue() {
        var current = typeof player.getCurrentPlayer === 'function' ? player.getCurrentPlayer() : null;
        return core.queueDetails(core.sessionQueue(remoteState()), (current && current.playlist) || []).list;
    }

    // The running entry of a remote session with its details: from the queue when the queue has it, else built from the state's
    // running item (the queue is newer in the state than on the server: Jellyfin 12.4 learns the queue only from stop reports).
    function remoteRunning(queue, current) {
        var state = remoteState() || {};
        var item = state.NowPlayingItem;
        if (!item) {
            return null;
        }
        if (state.PlaylistItemId) {
            return queue.filter(function (entry) { return entry.PlaylistItemId === state.PlaylistItemId; })[0]
                || Object.assign({}, item, { PlaylistItemId: state.PlaylistItemId });
        }
        return current >= 0 ? queue[current] || null : null;
    }

    // The session's own state, as the remote player last received it (the running track, its entry id, the play state).
    function remoteState() {
        try {
            return typeof player.getPlayerState === 'function' ? player.getPlayerState() : null;
        } catch (error) {
            return null;
        }
    }

    // The remote player hands its list to the stock page once per change and then answers with an empty one (its flag
    // isPlaylistRendered): a page shown again while nothing changed would show an empty "Up next". The flag is set back before the
    // stock page asks.
    function rearmStockList() {
        try {
            var current = getPlayer() && typeof player.getCurrentPlayer === 'function' ? player.getCurrentPlayer() : null;
            if (current && current.isLocalPlayer === false && current.isPlaylistRendered === false) {
                current.isPlaylistRendered = true;
            }
        } catch (error) {
            console.warn(LOG, 'could not rearm the list of the remote player', error);
        }
    }

    function setupQueuePage(page) {
        if (!api() || !page || document.documentElement.classList.contains('layout-tv')) {
            return;
        }
        var view = page.__ptQueue;
        if (view && view.content === page.querySelector('.remoteControlContent') && view.list === page.querySelector('.playlistSection .playlist') && view.hist && view.hist.isConnected) {
            view.reset();
            return;
        }
        if (view) {
            view.destroy();
            page.__ptQueue = null;
        }
        if (!page.querySelector('.remoteControlContent') || !page.querySelector('.playlistSection .playlist')) {
            return;
        }
        view = new QueueView(page);
        page.__ptQueue = view;
        view.build();
        view.start();
    }

    document.addEventListener('viewshow', function (event) {
        var page = event.target;
        if (page && page.classList && page.classList.contains('nowPlayingPage') && /#\/queue/.test(window.location.hash)) {
            rearmStockList();
            setupQueuePage(page);
        }
    }, true);

    // Artist names in the table and in the history are links to the artist page of the web client. The page needs the
    // artist's id, which the row does not carry: it is looked up by name when the link is clicked.
    function handleArtistLink(event, link) {
        var name = link.getAttribute('data-pt-artist');
        if (!name) {
            return false; // an ordinary link (album): the address does the work
        }
        event.preventDefault();
        event.stopPropagation();
        Promise.resolve(api().getArtist(name, api().getCurrentUserId())).then(function (artist) {
            if (artist && artist.Id) {
                closeMenu();
                window.location.hash = '#/details?id=' + artist.Id + '&serverId=' + api().serverId();
            }
        }).catch(reportError);
        return true;
    }

    // ------------------------------------------------------------------ hooking the details page

    // The stock playlist list is rendered through properties set on the items container. The trap keeps
    // the stock functions but answers with an empty list while the table is shown, so the stock page does
    // not fetch and build thousands of rows that nobody sees.
    function trapStockList(page) {
        var container = page.querySelector('#childrenContent .itemsContainer');
        if (!container || container.__ptTrap) {
            return;
        }
        var stockFetch = container.fetchData || null;
        container.__ptTrap = true;
        Object.defineProperty(container, 'fetchData', {
            configurable: true,
            get: function () {
                if (!stockFetch) {
                    return stockFetch;
                }
                return function () {
                    var decision = page.__ptDecision || Promise.resolve(false);
                    return decision.then(function (tableActive) {
                        var panel = page.__ptPanel;
                        if (tableActive && panel && !panel.classic) {
                            return { Items: [], TotalRecordCount: 0 };
                        }
                        return stockFetch();
                    });
                };
            },
            set: function (value) { stockFetch = value; }
        });
    }

    var knownPlaylists = {};

    // The description on the stock page, brought to what the server holds. The stock page takes the item from a cache when the
    // page is opened again without a reload (Home and back), so a description saved meanwhile would be missing.
    function writeOverview(page, text) {
        var overview = page.querySelector('p.overview');
        if (!overview) {
            return;
        }
        var wanted = String(text || '').trim();
        if (overview.textContent.trim() === wanted && overview.classList.contains('hide') === !wanted) {
            return;
        }
        overview.innerHTML = esc(wanted).replace(/\r?\n/g, '<br>');
        overview.classList.toggle('hide', !wanted);
    }

    function refreshOverview(page, panel, useInfo) {
        var apply = function () { writeOverview(page, panel.info && panel.info.Overview); };
        if (useInfo) {
            apply();
            setTimeout(apply, 1500);
            return;
        }
        request('GET', 'Playlists/' + panel.id).then(function (info) {
            panel.info = info;
            apply();
            setTimeout(apply, 1500);
        }).catch(function () { });
    }

    // The address of an item the user may not see (or that does not exist): the stock page keeps its loading spinner and stays
    // empty. When the plugin does not know the id as a playlist and the stock item request fails as well, a short note is shown.
    function showUnavailable(page, id) {
        var userId = api().getCurrentUserId();
        Promise.resolve().then(function () { return api().getItem(userId, id); }).then(function () { }, function () {
            if (!page.isConnected || page.classList.contains('hide') || page.querySelector('.pt-unavailable') || page.__ptPanel) {
                return;
            }
            hideStockLoading();
            ensureStyle();
            var note = document.createElement('div');
            note.className = 'pt-message pt-unavailable';
            note.setAttribute('role', 'status');
            note.textContent = t('unavailable');
            page.classList.add('pt-no-item'); // the stock head band (empty without an item) goes away
            var host = page.querySelector('.detailPageContent') || page;
            host.insertBefore(note, host.firstChild);
        });
    }

    function onViewShow(event) {
        var page = event.target;
        if (!page || !page.classList || !page.classList.contains('itemDetailPage') || !api()) {
            return;
        }
        var params = (event.detail && event.detail.params) || {};
        var id = params.id;
        if (!id || document.documentElement.classList.contains('layout-tv')) {
            return;
        }

        closeMenu();
        // The page element is reused: the note and the hidden head band of an unavailable item do not stay.
        page.classList.remove('pt-no-item');
        page.querySelectorAll('.pt-unavailable').forEach(function (note) { note.remove(); });
        var existing = page.__ptPanel;
        // A playlist seen before: the stock head line still holds the old count ("1 tracks") until the plugin has written the right one;
        // it is not painted meanwhile (the space stays, nothing moves).
        var primaryLine = page.querySelector('.itemMiscInfo-primary');
        if (primaryLine && (knownPlaylists[normalize(id)] || (badgeCache[normalize(id)] && badgeCache[normalize(id)].info))) {
            primaryLine.classList.add('pt-head-pending');
            setTimeout(function () { primaryLine.classList.remove('pt-head-pending'); }, 2500);
        }
        if (existing && existing.id === id) {
            currentPanel = existing;
            // The stock page may show a cached copy of the item (an old description): the current one is written in.
            refreshOverview(page, existing);
            if (!existing.classic) {
                existing.loadFresh().catch(function () { });
            }
            return;
        }

        if (existing) {
            // The page element is reused for another item.
            if (existing.root) {
                existing.root.remove();
            }
            existing.stockContainer().classList.remove('pt-hidden');
            page.__ptPanel = null;
            if (currentPanel === existing) {
                currentPanel = null;
            }
        }

        trapStockList(page);
        if (knownPlaylists[normalize(id)] || (badgeCache[normalize(id)] && badgeCache[normalize(id)].info)) {
            prefetchRows(id);
        }
        page.__ptDecision = Promise.all([getConfig(), request('GET', 'Playlists/' + id)]).then(function (results) {
            var config = results[0];
            if (results[1].HiddenFromStock && config.IsAdministrator) {
                // Jellyfin cannot show this page (it keeps loading): the plugin's administrator view of the playlist opens instead.
                openAdmin(id);
                return false;
            }
            if (page.__ptPanel && page.__ptPanel.root) {
                page.__ptPanel.root.remove();
            }
            var panel = new Panel(page, id);
            panel.info = results[1];
            panel.config = config;
            panel.isAudio = panel.info.MediaType === 'Audio';
            panel.tableEnabled = config.EnableTrackTable && panel.isAudio;
            page.__ptPanel = panel;
            currentPanel = panel;
            knownPlaylists[normalize(id)] = true;
            panel.build();
            refreshOverview(page, panel, true);
            if (panel.tableEnabled) {
                panel.stockContainer().classList.add('pt-hidden');
                panel.loadFresh().catch(reportError);
            }
            return panel.tableEnabled;
        }).catch(function (error) {
            // 404: not a playlist (or not visible). Anything else: leave the stock page alone.
            var line = page.querySelector('.itemMiscInfo-primary');
            if (line) {
                line.classList.remove('pt-head-pending');
            }
            if (error.status !== 404) {
                console.warn(LOG, error);
            } else {
                showUnavailable(page, id);
            }
            return false;
        });
    }

    var framePending = false;
    function onScrollOrResize(event) {
        if (!currentPanel || framePending) {
            return;
        }
        framePending = true;
        requestAnimationFrame(function () {
            framePending = false;
            if (!currentPanel) {
                return;
            }
            if (event.type === 'resize') {
                currentPanel.updateView();
            } else {
                currentPanel.updateSticky();
                currentPanel.renderRows();
            }
        });
    }

    // If the script arrives after the first page was shown, pick that page up.
    function bootstrap() {
        if (isPlaylistsHash() && api() && api().getCurrentUserId() && !orderState.loaded) {
            syncOrderState();
        }
        var queuePage = document.querySelector('.nowPlayingPage:not(.hide)');
        if (queuePage && /#\/queue/.test(window.location.hash) && !queuePage.__ptQueue) {
            setupQueuePage(queuePage);
        }
        if (api() && api().getCurrentUserId()) {
            loadArticles();
        }
        var page = document.querySelector('.itemDetailPage:not(.hide)');
        var match = /[?&]id=([0-9a-fA-F-]+)/.exec(window.location.hash);
        if (page && match && !page.__ptPanel && !page.__ptDecision) {
            onViewShow({ target: page, detail: { params: { id: match[1] } } });
        }
    }

    // ------------------------------------------------------------------ custom order of the playlist cards
    //
    // The Playlists library page (#/playlists) is a React page that asks the server for its cards (GET Items, one page at a time).
    // With "Custom order" on, that request is changed in the browser to ask for all playlists, and the answer is cut into the page
    // the stock page asked for after the playlists were put into the user's order (kept on the server, per user: GET/POST
    // PlaylistOrder). The page itself is not touched, so paging, the count, the letter picker and filters keep working.
    // Edit mode: the cards get a handle and a position number and can be dragged; the card menu has entries for exact moves.

    var ORDER_HINT_PREFIX = 'pt-order-on-';
    var orderState = { seen: [], userId: null, loaded: false, promise: null, enabled: false, order: [], view: null, editing: false, flashId: null };
    var orderSaveChain = Promise.resolve();
    var queryClientCache = null;
    var orderDrag = null;
    var lastCardMenu = { id: null, at: 0 };
    var lastHeaderClick = { index: -1, at: 0 };

    function isPlaylistsHash() {
        return /^#\/playlists(\?|$)/.test(window.location.hash || '');
    }

    function orderUserId() {
        return api() && api().getCurrentUserId ? api().getCurrentUserId() : null;
    }

    // What this browser last knew about the switch: the request of the page is built before the server answers, so this decides
    // (it only chooses the form of the request; the server's answer decides how the page is cut).
    function orderHint() {
        try {
            return window.localStorage.getItem(ORDER_HINT_PREFIX + orderUserId()) === '1';
        } catch (error) {
            return false;
        }
    }

    function setOrderHint(on) {
        try {
            window.localStorage.setItem(ORDER_HINT_PREFIX + orderUserId(), on ? '1' : '0');
        } catch (error) {
            // without storage the page is built once more when the server's answer differs
        }
    }

    // Reads the user's order from the server (after pending saves). Never rejects.
    function loadOrderState(force) {
        var userId = orderUserId();
        if (!userId) {
            return Promise.resolve(orderState);
        }
        if (!force && orderState.promise && orderState.userId === userId) {
            return orderState.promise;
        }
        orderState.userId = userId;
        orderState.loaded = false;
        var promise = orderSaveChain.then(function () { return request('GET', 'PlaylistOrder'); }).then(function (dto) {
            if (orderState.userId === userId) {
                orderState.enabled = !!dto.Enabled;
                orderState.order = dto.Order || [];
                setOrderHint(orderState.enabled);
            }
        }).catch(function (error) {
            console.warn(LOG, error);
        }).then(function () {
            if (orderState.userId === userId) {
                orderState.loaded = true;
            }
            return orderState;
        });
        orderState.promise = promise;
        return promise;
    }

    function saveOrder(patch) {
        orderSaveChain = orderSaveChain.then(function () { return request('POST', 'PlaylistOrder', { json: patch }); }).catch(function (error) {
            console.warn(LOG, error);
            toast(t('orderSaveFailed'));
        });
        return orderSaveChain;
    }

    // The web client's data cache (react-query). Found once by walking the React tree from the root.
    function queryClient() {
        if (queryClientCache) {
            return queryClientCache;
        }
        var root = document.getElementById('reactRoot');
        var key = root && Object.keys(root).filter(function (k) { return k.indexOf('__reactContainer') === 0; })[0];
        var stack = [key ? root[key] : null];
        for (var n = 0; stack.length && n < 20000; n++) {
            var fiber = stack.pop();
            if (!fiber) {
                continue;
            }
            var props = fiber.memoizedProps;
            if (props && props.client && typeof props.client.invalidateQueries === 'function') {
                queryClientCache = props.client;
                return queryClientCache;
            }
            stack.push(fiber.sibling, fiber.child);
        }
        return null;
    }

    // Makes the Playlists page ask the server again (new order, switch changed).
    function refreshPlaylistsView() {
        var client = queryClient();
        if (client) {
            client.invalidateQueries({ predicate: function (query) { return query.queryKey.indexOf('ViewByType') >= 0; } });
        } else {
            window.location.reload();
        }
    }

    // The request of the Playlists page for its cards is rewritten when it is sent, and its answer is put into the custom order.
    (function () {
        var proto = window.XMLHttpRequest && window.XMLHttpRequest.prototype;
        if (!proto) {
            return;
        }
        var nativeOpen = proto.open;
        var nativeSend = proto.send;
        var nativeResponse = Object.getOwnPropertyDescriptor(proto, 'response');
        var nativeText = Object.getOwnPropertyDescriptor(proto, 'responseText');

        function shadowResponse(xhr) {
            var done = false;
            var data = null;
            var text = null;
            function compute() {
                if (done) {
                    return data;
                }
                if (xhr.readyState !== 4) {
                    return null;
                }
                done = true;
                try {
                    var raw = xhr.responseType === 'json' ? nativeResponse.get.call(xhr) : JSON.parse(nativeText.get.call(xhr));
                    if (raw && Array.isArray(raw.Items)) {
                        var plan = xhr.__ptOrder;
                        var result = core.applyPlaylistsOrder(raw, plan, orderState.enabled, orderState.order);
                        noteOrderView(raw, result, plan);
                        data = result.data;
                    }
                } catch (error) {
                    data = null;
                    console.warn(LOG, error);
                }
                return data;
            }
            Object.defineProperty(xhr, 'response', {
                configurable: true,
                get: function () {
                    var changed = compute();
                    if (!changed) {
                        return nativeResponse.get.call(xhr);
                    }
                    if (xhr.responseType === 'json') {
                        return changed;
                    }
                    text = text || JSON.stringify(changed);
                    return text;
                }
            });
            Object.defineProperty(xhr, 'responseText', {
                configurable: true,
                get: function () {
                    var changed = compute();
                    if (!changed) {
                        return nativeText.get.call(xhr);
                    }
                    text = text || JSON.stringify(changed);
                    return text;
                }
            });
        }

        proto.open = function (method, url) {
            this.__ptOrder = null;
            try {
                if (String(method).toUpperCase() === 'GET') {
                    var plan = core.planPlaylistsQuery(String(url), window.location.hash, window.location.href);
                    if (plan) {
                        // What the page is built with; the server's answer about the switch is compared with it (see syncOrderState).
                        orderState.builtWith = orderHint();
                        // A page behind the first is always read this way (also with the switch off), so a page that lies behind the
                        // end can be caught (see applyPlaylistsOrder).
                        if (orderState.builtWith || plan.start > 0) {
                            arguments[1] = plan.url;
                            this.__ptOrder = plan;
                            shadowResponse(this);
                        }
                    }
                }
            } catch (error) {
                this.__ptOrder = null;
            }
            return nativeOpen.apply(this, arguments);
        };

        // The answer is cut with the user's order, so the request waits until the order is known (a moment, once per page load).
        proto.send = function () {
            var xhr = this;
            var args = arguments;
            if (!xhr.__ptOrder || (orderState.loaded && orderState.userId === orderUserId())) {
                return nativeSend.apply(xhr, args);
            }
            loadOrderState().then(function () {
                try {
                    nativeSend.apply(xhr, args);
                } catch (error) {
                    // aborted meanwhile
                }
            });
            return undefined;
        };
    })();

    // Remembers what the page shows (which playlists, from which place) and brings the stored order up to date with the playlists
    // that exist: new ones go to the end, deleted ones drop out.
    function noteOrderView(raw, result, plan) {
        var names = {};
        raw.Items.forEach(function (item) { names[normalize(item.Id)] = item.Name; });
        orderState.view = {
            ids: result.ids, all: result.all, start: plan.start, total: result.all.length, filtered: plan.filtered, names: names
        };
        rememberOrderView(orderState.view);
        if (orderState.wantEdit && orderState.enabled) {
            orderState.wantEdit = false;
            setTimeout(function () { setEditing(true); }, 0);
        }
        if (orderState.enabled && !plan.filtered) {
            var reconciled = core.reconcileOrder(orderState.order, core.creationOrder(raw.Items).map(function (item) { return item.Id; }));
            if (reconciled.changed) {
                orderState.order = reconciled.order;
                saveOrder({ Order: reconciled.order });
            }
        }
    }

    // The views seen lately, newest first. The web client shows a page from its data cache without asking the server when a filter
    // or the letter picker is cleared again (no request, so nothing new is seen of the answer): the view that belongs to the cards
    // on the screen is then taken from here (see syncOrderView).
    function rememberOrderView(view) {
        orderState.seen = core.rememberView(orderState.seen, view, 8);
    }
    var lastViewRefresh = { key: null, at: 0 };
    // Makes orderState.view the view of the cards that are on the screen. Unknown cards (a page that was never seen): the page is asked again once.
    function syncOrderView() {
        if (!orderState.enabled || !isPlaylistsHash()) {
            return;
        }
        var shown = orderCards().map(function (card) { return card.getAttribute('data-id'); });
        if (!shown.length || (orderState.view && orderState.view.key === core.viewKey(shown))) {
            return;
        }
        var key = core.viewKey(shown);
        var match = core.viewForCards(orderState.seen, shown);
        if (match) {
            orderState.view = match;
            return;
        }
        if (orderState.view) {
            orderState.view = null;
        }
        if (lastViewRefresh.key !== key || Date.now() - lastViewRefresh.at > 5000) {
            lastViewRefresh = { key: key, at: Date.now() };
            setTimeout(refreshPlaylistsView, 300);
        }
    }

    function setCustomOrder(on) {
        orderState.enabled = on;
        setOrderHint(on);
        if (!on) {
            orderState.wantEdit = false;
            setEditing(false);
        }
        saveOrder({ Enabled: on });
        refreshPlaylistsView();
        updateOrderControls();
    }

    function setEditing(on) {
        var view = orderState.view;
        if (on && (!orderState.enabled || !view)) {
            return;
        }
        if (on && view.filtered) {
            toast(t('orderFiltered'));
            return;
        }
        if (on === orderState.editing) {
            return;
        }
        ensureStyle();
        orderState.editing = on;
        var page = document.getElementById('playlistsPage');
        if (page) {
            if (on) {
                page.setAttribute('data-pt-edit', '');
            } else {
                page.removeAttribute('data-pt-edit');
            }
        }
        updateOrderControls();
    }

    // The hint of the edit mode is a line above the cards for as long as the mode lasts (a message over the page covered the sort
    // and edit buttons and, on a phone, the heading).
    function syncEditBanner() {
        var page = document.getElementById('playlistsPage');
        var banner = page ? page.querySelector('.pt-edit-banner') : null;
        if (!page || !orderState.editing) {
            if (banner) {
                banner.remove();
            }
            return;
        }
        // With a filter or a letter chosen the cards cannot be moved: no handles, and the hint says what to do (the mode itself stays).
        var blocked = !!(orderState.view && orderState.view.filtered);
        if (blocked) {
            page.removeAttribute('data-pt-edit');
        } else {
            page.setAttribute('data-pt-edit', '');
        }
        if (banner) {
            var wanted = t(blocked ? 'orderFiltered' : 'orderEditHint');
            if (banner.textContent !== wanted) {
                banner.textContent = wanted;
            }
        }
        var container = page.querySelector('.itemsContainer');
        if (banner || !container || !container.parentNode) {
            return;
        }
        banner = document.createElement('div');
        banner.className = 'pt-edit-banner';
        banner.setAttribute('role', 'note');
        banner.textContent = t(orderState.view && orderState.view.filtered ? 'orderFiltered' : 'orderEditHint');
        container.parentNode.insertBefore(banner, container);
    }

    // Puts a playlist at a place of the full order (where: 'front', 'back' or a 0-based index) and shows the result.
    function moveCard(id, where, announce) {
        var view = orderState.view;
        if (!view || view.filtered) {
            return;
        }
        var order = core.moveId(view.all, id, where);
        var position = order.findIndex(function (entry) { return normalize(entry) === normalize(id); }) + 1;
        orderState.order = order;
        orderState.flashId = normalize(id);
        saveOrder({ Enabled: true, Order: order });
        refreshPlaylistsView();
        if (announce) {
            toast(t('moveToDone', view.names[normalize(id)] || '', position));
        }
        setTimeout(function () { orderState.flashId = null; }, 4000);
    }

    function askCardPosition(id) {
        var view = orderState.view;
        if (!view) {
            return;
        }
        var count = view.all.length;
        var current = view.all.findIndex(function (entry) { return normalize(entry) === normalize(id); });
        openDialog(t('orderMoveTo'), function (dialog, close) {
            var intro = document.createElement('p');
            intro.className = 'pt-hint';
            intro.textContent = t('moveToIntro', view.names[normalize(id)] || '', count);
            var input = document.createElement('input');
            input.type = 'number';
            input.className = 'pt-input';
            input.min = '1';
            input.max = String(count);
            input.step = '1';
            input.value = String(current + 1);
            input.setAttribute('aria-label', t('orderMoveTo'));
            var invalid = document.createElement('p');
            invalid.className = 'pt-hint pt-hidden';
            invalid.setAttribute('role', 'alert');
            invalid.textContent = t('moveToInvalid', count);
            dialog.appendChild(intro);
            dialog.appendChild(input);
            dialog.appendChild(invalid);
            var row = actions(dialog);
            var cancel = button(t('cancel'));
            var go = button(t('moveToGo'), 'pt-primary');
            row.appendChild(cancel);
            row.appendChild(go);
            cancel.addEventListener('click', function () { close(false); });
            input.addEventListener('input', function () { invalid.classList.add('pt-hidden'); });
            var submit = function () {
                var index = core.positionToIndex(input.value, count);
                if (index < 0) {
                    invalid.classList.remove('pt-hidden');
                    input.focus();
                    return;
                }
                close(true);
                moveCard(id, index, true);
            };
            go.addEventListener('click', submit);
            input.addEventListener('keydown', function (event) {
                if (event.key === 'Enter') {
                    event.preventDefault();
                    submit();
                }
            });
            input.select();
        });
    }

    // ---- controls in the page head: the switch lives in the stock sort menu, a button next to the sort button edits the order

    function headerGroup() {
        var groups = document.querySelectorAll('header .MuiButtonGroup-root');
        for (var i = 0; i < groups.length; i++) {
            var buttons = [].filter.call(groups[i].children, function (child) { return child.tagName === 'BUTTON' && !child.hasAttribute('data-pt-order'); });
            if (buttons.length === 3) {
                return { group: groups[i], sort: buttons[1] };
            }
        }
        return null;
    }

    var SWAP_PATH = 'M16 17.01V10h-2v7.01h-3L15 21l4-3.99zM9 3 5 6.99h3V14h2V6.99h3z';

    function ensureOrderControls() {
        if (!isPlaylistsHash()) {
            return;
        }
        var found = headerGroup();
        if (!found) {
            return;
        }
        var edit = found.group.querySelector('[data-pt-order]');
        if (!edit) {
            ensureStyle();
            edit = found.sort.cloneNode(true);
            edit.setAttribute('data-pt-order', '1');
            edit.classList.add('pt-order-btn');
            edit.removeAttribute('id');
            var path = edit.querySelector('svg path');
            if (path) {
                path.setAttribute('d', SWAP_PATH);
            }
            edit.addEventListener('click', function (event) {
                event.preventDefault();
                event.stopPropagation();
                if (orderState.enabled) {
                    setEditing(!orderState.editing);
                } else {
                    // The button is always there (the head does not move when the custom order is switched): it switches the order on first.
                    orderState.wantEdit = true;
                    setCustomOrder(true);
                }
            });
            found.group.insertBefore(edit, found.sort.nextSibling);
        }
        var label = t(orderState.editing ? 'orderDone' : 'orderEdit');
        edit.title = label;
        edit.setAttribute('aria-label', label);
        edit.setAttribute('aria-pressed', orderState.editing ? 'true' : 'false');
        edit.classList.toggle('pt-on', orderState.editing);
    }

    function updateOrderControls() {
        syncOrderView();
        ensureOrderControls();
        decorateOrderCards();
        syncEditBanner();
    }

    var CHECK_PATH = 'M9 16.17 4.83 12l-1.42 1.41L9 19 21 7l-1.41-1.41z';

    // An entry "Custom order" (and "Edit order" while it is on) at the end of the stock sort menu.
    function augmentSortMenu(node) {
        if (!isPlaylistsHash() || Date.now() - lastHeaderClick.at > 1000 || lastHeaderClick.index !== 1) {
            return;
        }
        var popover = node.matches && node.matches('.MuiPopover-root') ? node : (node.querySelector && node.querySelector('.MuiPopover-root'));
        var list = popover && popover.querySelector('ul[role="menu"], ul.MuiList-root');
        var items = list ? list.querySelectorAll(':scope > li') : [];
        if (!list || list.__ptOrder || items.length < 3 || list.querySelector('[data-pt-order-item]')) {
            return;
        }
        list.__ptOrder = true;
        var template = items[items.length - 1];
        function close() {
            var backdrop = popover.querySelector('.MuiBackdrop-root');
            if (backdrop) {
                backdrop.click();
            } else {
                document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
            }
        }
        function entry(label, checked, run, first) {
            var li = template.cloneNode(true);
            li.setAttribute('data-pt-order-item', '1');
            li.removeAttribute('tabindex');
            li.tabIndex = -1;
            var text = li.querySelector('.MuiListItemText-root');
            if (text) {
                text.textContent = label;
            }
            var icon = li.querySelector('.MuiListItemIcon-root');
            if (icon) {
                icon.innerHTML = checked ? '<svg class="MuiSvgIcon-root MuiSvgIcon-fontSizeMedium" focusable="false" aria-hidden="true" viewBox="0 0 24 24"><path d="' + CHECK_PATH + '"></path></svg>' : '';
            }
            if (first) {
                li.style.borderTop = '1px solid rgba(128,128,128,.35)';
            }
            li.addEventListener('click', function (event) {
                event.stopPropagation();
                close();
                run();
            });
            li.addEventListener('keydown', function (event) {
                if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault();
                    li.click();
                }
            });
            list.appendChild(li);
        }
        entry(t('orderCustom'), orderState.enabled, function () { setCustomOrder(!orderState.enabled); }, true);
        if (orderState.enabled) {
            entry(t('orderEdit'), false, function () { setEditing(true); }, false);
        }
        // The own order is the one that counts: the stock sort entry that was marked before (with its direction arrow) is not.
        if (orderState.enabled) {
            list.querySelectorAll(':scope > li:not([data-pt-order-item]) svg[data-testid^="Arrow"]').forEach(function (arrow) { arrow.style.visibility = 'hidden'; });
        }
        // Any stock sort entry takes the custom order off (the stock page then sorts as asked).
        list.addEventListener('click', function (event) {
            var li = event.target.closest && event.target.closest('li');
            if (li && !li.hasAttribute('data-pt-order-item') && orderState.enabled) {
                orderState.enabled = false;
                setOrderHint(false);
                setEditing(false);
                saveOrder({ Enabled: false });
                updateOrderControls();
                setTimeout(refreshPlaylistsView, 300);
            }
        }, true);
    }

    // The card menu (stock action sheet) gets the entries for exact moves while the custom order is on.
    // The stock action sheet of a card is placed before the plugin adds its entries and is not made to fit a low window: it
    // reaches below the window edge and cannot be scrolled. Here it is kept inside the window (moved up, and when it is taller than
    // the window scrollable), and the focus goes into it, so Escape and Tab act on the sheet.
    // A sheet opened by the ⋮ button of a card or of the page head (the stock ones too, not only those with entries of the plugin):
    // it is kept inside the window, takes the focus, and Escape closes it. Without that a stock sheet stays open on Escape and the next
    // click on a ⋮ button only closes it ("the first click does nothing").
    function ownSheet(sheet) {
        return !!(sheet && (sheet.__ptCard || sheet.__ptSettings || sheet.__ptOwn));
    }
    function fitSheet(node) {
        var sheet = node.matches && node.matches('.actionSheet') ? node : (node.querySelector && node.querySelector('.actionSheet'));
        if (!sheet) {
            return;
        }
        if (!sheet.__ptOwn && sheetTrigger && sheetTrigger.isConnected && Date.now() - Math.max(lastCardMenu.at, headMenuOpenedAt) < 1500) {
            sheet.__ptOwn = true;
        }
        var fit = function () {
            // Only sheets this plugin added entries to (the stock ones are the stock page's business).
            if (!sheet.isConnected || !ownSheet(sheet)) {
                return;
            }
            var margin = 8;
            var height = window.innerHeight;
            sheet.style.maxHeight = (height - 2 * margin) + 'px';
            sheet.style.overflowY = 'auto';
            // Layout sizes and the place the stock script set, not the drawn rectangle: the stock sheet grows from half size while it
            // opens, and a measure taken then would move it.
            var rect = sheet.getBoundingClientRect();
            var top0 = parseFloat(sheet.style.top);
            var left0 = parseFloat(sheet.style.left);
            top0 = isNaN(top0) ? rect.top : top0;
            left0 = isNaN(left0) ? rect.left : left0;
            var top = core.sheetTop(top0, sheet.offsetHeight, height, margin);
            if (Math.abs(top - top0) > 0.5) {
                sheet.style.top = top + 'px';
            }
            var left = core.sheetTop(left0, sheet.offsetWidth, window.innerWidth, margin);
            if (Math.abs(left - left0) > 0.5) {
                sheet.style.left = left + 'px';
            }
            if (!sheet.contains(document.activeElement)) {
                var first = sheet.querySelector('button, [role="menuitem"], .actionSheetMenuItem');
                if (first && first.focus) {
                    first.focus({ preventScroll: true });
                }
            }
        };
        fit();
        requestAnimationFrame(fit);
        setTimeout(fit, 250);
    }

    // Escape closes a sheet this plugin added entries to (the stock page closes a sheet on its own "back" command, which a
    // focus inside the sheet or a synthetic key press does not always reach).
    // Arrow keys, Home and End move through the entries of such a sheet.
    document.addEventListener('keydown', function (event) {
        var sheet = [].slice.call(document.querySelectorAll('.actionSheet.opened')).pop();
        if (sheet && ownSheet(sheet) && event.key !== 'Escape') {
            arrowFocus(event, [].slice.call(sheet.querySelectorAll('.actionSheetMenuItem')));
        }
    }, true);

    // When such a sheet is gone (Escape, a click outside or a chosen entry) the focus would be on the page body: it goes back to
    // the button that opened the sheet (a dialog an entry opens then returns there when it closes).
    new MutationObserver(function (mutations) {
        mutations.forEach(function (mutation) {
            mutation.removedNodes.forEach(function (node) {
                if (node.nodeType !== 1) {
                    return;
                }
                var gone = node.matches && node.matches('.actionSheet') ? node : (node.querySelector && node.querySelector('.actionSheet'));
                if (gone && ownSheet(gone) && sheetTrigger) {
                    setTimeout(function () {
                        var active = document.activeElement;
                        if ((!active || active === document.body) && sheetTrigger.isConnected) {
                            sheetTrigger.focus();
                        }
                    }, 0);
                }
            });
        });
    }).observe(document.body || document.documentElement, { childList: true, subtree: true });

    document.addEventListener('keydown', function (event) {
        if (event.key !== 'Escape') {
            return;
        }
        var sheet = document.querySelector('.actionSheet.opened');
        if (sheet && ownSheet(sheet)) {
            event.preventDefault();
            event.stopPropagation();
            window.history.back();
        }
    }, true);

    function augmentCardSheet(node) {
        var sheet = node.matches && node.matches('.actionSheet') ? node : (node.querySelector && node.querySelector('.actionSheet'));
        var view = orderState.view;
        if (!sheet || sheet.__ptCard || !lastCardMenu.id || Date.now() - lastCardMenu.at > 1500 || !isPlaylistsHash()
            || !orderState.enabled || !view || view.filtered || view.all.length < 2) {
            return;
        }
        var anchors = sheet.querySelectorAll('.actionSheetMenuItem');
        if (!anchors.length) {
            return;
        }
        sheet.__ptCard = true;
        var id = lastCardMenu.id;
        var index = view.all.findIndex(function (entry) { return normalize(entry) === normalize(id); });
        if (index < 0) {
            return;
        }
        var entries = [];
        if (index > 0) {
            entries.push({ key: 'front', label: t('orderMoveFront'), icon: 'vertical_align_top', run: function () { moveCard(id, 'front', true); } });
        }
        if (index < view.all.length - 1) {
            entries.push({ key: 'back', label: t('orderMoveBack'), icon: 'vertical_align_bottom', run: function () { moveCard(id, 'back', true); } });
        }
        entries.push({ key: 'position', label: t('orderMoveTo'), icon: 'swap_vert', run: function () { askCardPosition(id); } });
        var after = anchors[anchors.length - 1];
        entries.forEach(function (item) {
            var entryNode = after.cloneNode(true);
            entryNode.setAttribute('data-id', 'pt-order-' + item.key);
            entryNode.querySelector('.actionSheetItemText').textContent = item.label;
            var icon = entryNode.querySelector('.actionsheetMenuItemIcon');
            if (icon) {
                icon.className = 'actionsheetMenuItemIcon listItemIcon listItemIcon-transparent material-icons ' + item.icon;
            }
            entryNode.addEventListener('click', function () { setTimeout(item.run, 200); });
            after.parentNode.insertBefore(entryNode, after.nextSibling);
            after = entryNode;
        });
    }

    document.addEventListener('click', function (event) {
        var target = event.target;
        if (!target || !target.closest) {
            return;
        }
        var headerButton = target.closest('header .MuiButtonGroup-root > button');
        if (headerButton && !headerButton.hasAttribute('data-pt-order')) {
            var siblings = [].filter.call(headerButton.parentNode.children, function (child) { return !child.hasAttribute('data-pt-order'); });
            lastHeaderClick = { index: siblings.indexOf(headerButton), at: Date.now() };
        }
        var card = target.closest('#playlistsPage .card[data-type="Playlist"]');
        if (card && target.closest('[data-action="menu"]')) {
            lastCardMenu = { id: card.getAttribute('data-id'), at: Date.now() };
            sheetTrigger = target.closest('[data-action="menu"]');
        }
        // In edit mode a click on the card itself does nothing (it opens the playlist otherwise); its buttons keep working.
        if (orderState.editing && card && !target.closest('[data-action="menu"]') && !target.closest('.pt-order-btn')) {
            event.preventDefault();
            event.stopPropagation();
        }
    }, true);
    document.addEventListener('contextmenu', function (event) {
        var card = event.target && event.target.closest && event.target.closest('#playlistsPage .card[data-type="Playlist"]');
        if (card) {
            lastCardMenu = { id: card.getAttribute('data-id'), at: Date.now() };
        }
    }, true);
    document.addEventListener('dragstart', function (event) {
        if (orderState.editing && event.target && event.target.closest && event.target.closest('#playlistsPage .card')) {
            event.preventDefault();
        }
    }, true);
    new MutationObserver(function (mutations) {
        mutations.forEach(function (mutation) {
            mutation.addedNodes.forEach(function (node) {
                if (node.nodeType === 1) {
                    augmentSortMenu(node);
                    augmentCardSheet(node);
                    fitSheet(node);
                }
            });
        });
        queueOrderScan();
    }).observe(document.body || document.documentElement, { childList: true, subtree: true });

    // ---- handles, position numbers and dragging

    var orderScanTimer = null;
    function queueOrderScan() {
        if (orderScanTimer || (!isPlaylistsHash() && !orderState.editing)) {
            return;
        }
        orderScanTimer = setTimeout(function () {
            orderScanTimer = null;
            try {
                updateOrderControls();
            } catch (error) {
                console.warn(LOG, error);
            }
        }, 80);
    }

    // The cards of the page in the order shown.
    function orderCards() {
        return [].slice.call(document.querySelectorAll('#playlistsPage .card[data-type="Playlist"][data-id]'));
    }

    function decorateOrderCards() {
        var view = orderState.view;
        orderCards().forEach(function (card) {
            var host = card.querySelector('.cardScalable') || card;
            var handle = host.querySelector(':scope > .pt-handle');
            var number = host.querySelector(':scope > .pt-pos');
            var id = normalize(card.getAttribute('data-id'));
            if (!orderState.editing || !view || view.filtered) {
                if (handle) {
                    handle.remove();
                }
                if (number) {
                    number.remove();
                }
            } else {
                if (!handle) {
                    handle = document.createElement('span');
                    handle.className = 'pt-handle material-icons drag_indicator';
                    handle.setAttribute('aria-hidden', 'true');
                    handle.title = t('dragHandle');
                    host.appendChild(handle);
                }
                if (!number) {
                    number = document.createElement('span');
                    number.className = 'pt-pos';
                    host.appendChild(number);
                }
                var text = core.positionText(view, orderState.order, id);
                if (number.textContent !== text) {
                    number.textContent = text;
                }
            }
            var flash = !!orderState.flashId && orderState.flashId === id;
            if (flash !== card.classList.contains('pt-flash')) {
                card.classList.toggle('pt-flash', flash);
            }
        });
    }

    function placeOrderDrag() {
        var drag = orderDrag;
        var cards = orderCards();
        var rects = cards.map(function (card) { return card.getBoundingClientRect(); });
        var slot = core.nearestSlot(rects, drag.x, drag.y);
        drag.target = core.slotToIndex(drag.from, slot);
        drag.ghost.style.left = (drag.x - drag.offsetX) + 'px';
        drag.ghost.style.top = (drag.y - drag.offsetY) + 'px';
        if (!rects.length) {
            return;
        }
        var rect = slot < rects.length ? rects[slot] : rects[rects.length - 1];
        var x = slot < rects.length ? rect.left - 4 : rect.right + 4;
        drag.line.style.left = x + 'px';
        drag.line.style.top = rect.top + 'px';
        drag.line.style.height = rect.height + 'px';
        drag.label.textContent = t('dropTo', orderState.view.start + drag.target + 1);
        drag.label.style.left = Math.max(30, Math.min(window.innerWidth - 30, x)) + 'px';
        drag.label.style.top = (rect.top + 6) + 'px';
    }

    function endOrderDrag(drop) {
        var drag = orderDrag;
        if (!drag) {
            return;
        }
        orderDrag = null;
        cancelAnimationFrame(drag.frame);
        document.removeEventListener('pointermove', drag.onMove, true);
        document.removeEventListener('pointerup', drag.onEnd, true);
        document.removeEventListener('pointercancel', drag.onEnd, true);
        document.removeEventListener('keydown', drag.onKey, true);
        if (drag.started) {
            drag.ghost.remove();
            drag.line.remove();
            drag.label.remove();
            drag.card.classList.remove('pt-lifted');
            if (drop && drag.target !== drag.from) {
                moveCard(drag.id, orderState.view.start + drag.target, false);
            }
        }
    }

    function startOrderDrag(event, card) {
        var view = orderState.view;
        if (!view || orderDrag || view.filtered) {
            return;
        }
        var id = card.getAttribute('data-id');
        var from = view.ids.findIndex(function (entry) { return normalize(entry) === normalize(id); });
        if (from < 0) {
            return;
        }
        var rect = card.getBoundingClientRect();
        var drag = orderDrag = {
            id: id, card: card, from: from, target: from, pointerId: event.pointerId, started: false, frame: 0,
            startX: event.clientX, startY: event.clientY, x: event.clientX, y: event.clientY,
            offsetX: event.clientX - rect.left, offsetY: event.clientY - rect.top, width: rect.width, height: rect.height
        };
        drag.onMove = function (move) {
            if (move.pointerId !== drag.pointerId) {
                return;
            }
            drag.x = move.clientX;
            drag.y = move.clientY;
            if (!drag.started) {
                if (Math.abs(drag.x - drag.startX) + Math.abs(drag.y - drag.startY) < 8) {
                    return;
                }
                beginOrderDrag(drag);
            }
            move.preventDefault();
            placeOrderDrag();
        };
        drag.onEnd = function (end) {
            if (end.pointerId === drag.pointerId) {
                endOrderDrag(end.type === 'pointerup');
            }
        };
        drag.onKey = function (key) {
            if (key.key === 'Escape') {
                endOrderDrag(false);
            }
        };
        document.addEventListener('pointermove', drag.onMove, true);
        document.addEventListener('pointerup', drag.onEnd, true);
        document.addEventListener('pointercancel', drag.onEnd, true);
        document.addEventListener('keydown', drag.onKey, true);
    }

    function beginOrderDrag(drag) {
        drag.started = true;
        ensureStyle();
        var ghost = drag.card.cloneNode(true);
        ghost.classList.add('pt-ghost', 'pt-ghost-card');
        ghost.classList.remove('pt-lifted', 'pt-flash');
        ghost.style.width = drag.width + 'px';
        [].forEach.call(ghost.querySelectorAll('.pt-handle, .pt-pos'), function (node) { node.remove(); });
        var line = document.createElement('div');
        line.className = 'pt-ordline';
        var label = document.createElement('div');
        label.className = 'pt-ordlabel';
        document.body.appendChild(ghost);
        document.body.appendChild(line);
        document.body.appendChild(label);
        drag.ghost = ghost;
        drag.line = line;
        drag.label = label;
        drag.card.classList.add('pt-lifted');
        var tick = function () {
            if (orderDrag !== drag) {
                return;
            }
            var bar = document.querySelector('.MuiAppBar-root');
            var top = bar ? bar.getBoundingClientRect().bottom : 0;
            var step = core.edgeScroll(drag.y, top, window.innerHeight, 70, 26);
            if (step) {
                var container = document.querySelector('#playlistsPage .itemsContainer');
                var scroller = container ? scrollParentOf(container) : null;
                if (scroller) {
                    scroller.scrollTop += step;
                } else {
                    window.scrollBy(0, step);
                }
                placeOrderDrag();
            }
            drag.frame = requestAnimationFrame(tick);
        };
        drag.frame = requestAnimationFrame(tick);
    }

    document.addEventListener('pointerdown', function (event) {
        if (!orderState.editing || event.button > 0 || !event.target || !event.target.closest) {
            return;
        }
        var card = event.target.closest('#playlistsPage .card[data-type="Playlist"]');
        if (!card) {
            return;
        }
        var onHandle = !!event.target.closest('.pt-handle');
        // A mouse drags a card anywhere on it; a finger only by the handle (the rest of the card scrolls the page).
        if (!onHandle && (event.pointerType !== 'mouse' || event.target.closest('[data-action="menu"]'))) {
            return;
        }
        if (event.pointerType === 'mouse') {
            event.preventDefault();
        }
        startOrderDrag(event, card);
    }, true);

    // Reads the order afresh (it may have been changed in another browser or on another day) and compares the switch with what the
    // page was built with: when they differ, the page asks again.
    function syncOrderState() {
        orderState.view = null;
        orderState.seen = [];
        loadOrderState(true).then(function () {
            // The web client may show the cards from its data cache without asking the server: then nothing has been seen of the
            // answer (which playlists, which place), so the page is asked once more.
            if (orderState.enabled) {
                setTimeout(function () {
                    if (isPlaylistsHash() && orderState.enabled && !orderState.view) {
                        refreshPlaylistsView();
                    }
                }, 900);
            }
            if (orderState.builtWith !== undefined && orderState.enabled !== orderState.builtWith) {
                orderState.builtWith = orderState.enabled;
                refreshPlaylistsView();
            }
            updateOrderControls();
        });
    }

    document.addEventListener('viewshow', function () {
        if (orderState.editing) {
            setEditing(false);
        }
        if (isPlaylistsHash()) {
            syncOrderState();
        }
    }, true);

    hookRatings();
    document.addEventListener('viewshow', function () { hookRatings(); if (api() && api().getCurrentUserId()) { loadArticles(); } }, true);
    new MutationObserver(queueArtistLabels).observe(document.body || document.documentElement, { childList: true, subtree: true });
    new MutationObserver(queueBadges).observe(document.body || document.documentElement, { childList: true, subtree: true });
    document.addEventListener('viewshow', function () { invalidateBadges(); }, true);
    document.addEventListener('viewshow', onViewShow, true);
    setTimeout(bootstrap, 1500);
    setTimeout(bootstrap, 5000);
    setInterval(function () { if (!document.hidden) { refreshSmart(); } }, 2000);
    window.addEventListener('scroll', onScrollOrResize, { capture: true, passive: true });
    window.addEventListener('resize', onScrollOrResize, { passive: true });

    window.__playlistToolkit = { orderState: orderState, columns: COLUMNS, getPanel: function () { return currentPanel; }, getPlayer: getPlayer, openAdmin: openAdmin };
    console.debug(LOG, 'client script loaded');
})();
