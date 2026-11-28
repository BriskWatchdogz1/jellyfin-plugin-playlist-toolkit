# Playlist Toolkit — Frequently asked questions

State: plugin 1.8.0.0, Jellyfin 12.4.0. Menu names are those of the English web client. The plugin's own labels follow
the language of the web client (English or German). The full feature list is in the [README](../README.md), the
technical background in [architecture.md](architecture.md).

## Finding the playlist settings

### Where are image, description, badge colours and sharing?

Open the playlist page. The plugin's settings are in three places, all with the same entries (**Image and description**,
**Badge colours**, **Share with users…**), shown according to your rights on the playlist (see "Who may do what"):

1. The **`…` button next to the filter field** above the table (its tooltip and screen-reader name are **More for this playlist**;
   the **⋮** at the end of a track row is called **Options for "<title>"**, so the two can be told apart). It also holds **Export as M3U**, **Import M3U**, the
   article switch for artist names and **Classic list view**.

   ![The … menu next to the filter field of a playlist page, with Image and description, Badge colours, Share with users…, Articles behind artist names, Export as M3U, Import M3U and Classic list view](images/01-panel-menu.png)

2. The **⋮ button in the page head** (right of the title), under Jellyfin's own **Add to playlist**, **Delete** and **Edit**:

   ![The page head's ⋮ menu with the entries Image and description, Badge colours and Share with users… below Edit](images/02-head-menu.png)

   Depending on the browser, Jellyfin's own page head menu can have a **Share** entry of its own. The plugin's entry, which gives
   other users access to the playlist, is called **Share with users…**. While something is playing, the menu also has Jellyfin's
   own **Add to play queue** and **Play next** entries at the top (they act on the whole playlist).

3. Jellyfin's own **Edit Playlist** dialog (⋮ in the page head → **Edit**) has a section below its fields with the same three
   buttons. Name and public access in that dialog are Jellyfin's, not the plugin's.

   ![Jellyfin's Edit Playlist dialog with a section of three buttons: Image and description, Badge colours, Share with users…](images/03-edit-playlist-dialog.png)

## Playing

### How do I play a playlist in its own order?

On the playlist page, press the **▶ Play** button in the page head. Since 1.6.0.1 it queues the whole playlist in its
stored order, from the first song, whatever sort or filter the table shows. It leaves out the songs you disliked
(except on the playlist "Dislikes") and it ends a running Smart shuffle.

The same works from the table: open the `⋮` menu of the first row and choose **Play from here**. That plays the table
in the order shown, so the table must show the playlist order (see "Why is there no drag handle?").

Before 1.6.0.1 the stock ▶ button played the stored order too, but only the first 300 entries, and it also played
disliked songs. For playlists longer than 300 entries use **Play from here** on the first row.

The ▶ button only takes over on music playlists. Video playlists keep the stock behaviour.

### What are Smart shuffle and Endless?

**Smart shuffle** (button on the playlist page, also the shuffle button in the page head) queues the whole playlist
in a shuffled order: never the same artist twice in a row, recently played songs last. It leaves out songs you
disliked and, unless the song has a heart, songs of albums and artists you disliked (a server setting, on by default).

**Endless** (checkbox next to the buttons, on by default, kept on the server per user: every browser and device shows and uses the same value; a tab that comes back to the front, and every playlist page that is opened again after 10 seconds, reads it again) shuffles the playlist again when it is
through and keeps playing. A short playlist is filled up right at the start ("N tracks queued"); "Shuffled again" appears only for the later rounds.

Endless works only while the browser you pressed **Smart shuffle** in plays the music itself (since 1.7.0.1). When you start a Smart shuffle on another
device (the cast symbol), the page sends the shuffled list once ("N tracks sent to the device") and says "Endless only runs while this browser
plays itself. On another device the list ends after these songs." The page cannot refill another device's queue reliably (Jellyfin 12.4 learns a
device's queue only when a song ends, so a second delivery could double songs). The Wholphin TV app appends similar songs by itself when its list runs out.
The number in "N tracks sent" is what the page sent: a Jellyfin web device drops songs that are in its queue twice, so it can end up with fewer.

### I reloaded the page and the device I was controlling is not selected any more.

That is how Jellyfin's web client behaves: the choice of the device to control is kept only until the page is reloaded (the plugin does not touch it). Pick the device again from the cast button in the header. (Checked on 26.11.2026 on the test server: the choice was gone after a reload; compared by the plugin's code, not against a server without the plugin.)

### The button says "Smart shuffle on". Why does a click on a row keep shuffling?

![The playlist toolbar while a smart shuffle runs: the button reads Smart shuffle on](images/08-smart-shuffle-on.png)

While **Smart shuffle on** is shown, a click on a row plays that song first and keeps the rest shuffled. That is
meant so you can pick a song inside a shuffle. When no smart shuffle is running, a click plays from that row on in the
order shown.

### How do I get back to the playlist order from a Smart shuffle?

Press **▶** in the page head (1.6.0.1 or newer), or use the `⋮` menu of the first row → **Play from here**. Both start a new
queue that is not a smart shuffle, so the shuffle and Endless mode end. A click on a row does not do this while
"Smart shuffle on" is shown.

Switching on the web player's own shuffle button in the playback bar is a different thing: it reorders the queue
randomly, turns "Smart shuffle on" off and stops Endless mode.

### I chose Instant mix for the song that is playing. Does it start over?

Not since 1.7.0.3. When you choose **Instant mix** for the song that plays right now in this browser (from the **⋮** of the playback bar, from the **⋮** of a song row in an album or list view, or with the **Instant Mix** button next to **Play** on the song's own page), that song keeps playing from where it is. After a few seconds the songs of the mix appear under **Up next**, in the mix's order, and the toast says how many songs of the mix follow. Songs that were in **Up next** before are replaced by the mix; **Recently played** stays as it was. A Smart shuffle or Endless session ends with it, so Endless does not refill the old playlist.

**Instant mix** for any other song works as in Jellyfin (the queue starts with that song). The same is true when this page controls another device. The song page's own **⋮** menu, the playlist table menu of the Toolkit and the menu of a **Recently played** row have no **Instant mix** entry. If the mix cannot be loaded or brings no other song, the queue stays as it was and a toast says so.

### Why is a song I disliked skipped?

A song you disliked stays in the playlist, but it is skipped in your own queue: Smart shuffle, Endless rounds and a
click start leave it out, and it leaves a running queue at once, whichever client set the dislike. Other users
listening to the same playlist are not affected. The playlist "Dislikes" is exempt.

## Order, sorting and filtering

### How do I change the order of a playlist?

You need the right to edit the playlist (see "Who may do what").

- **Drag and drop:** use the handle (≡) at the front of a row (left of the **#** column) and drop the row at its new
  place. It works with the mouse and with a finger. A blue line shows where the row lands, and the floating row carries
  the target position ("→ 5").

  ![A row being dragged: the floating copy carries the target position, a blue line marks where it lands](images/05-drag-in-progress.png) The table scrolls by itself while you hold the row near its upper or lower edge, so long playlists work.
- **Exact position:** `⋮` of the row → **Move to position…**, type a number from 1 to the length of the playlist
  (for example the song at 18 to position 5) and press Enter. The row is scrolled into view and lit up.
- **Row menu:** **Move to top**, **Move up**, **Move down**, **Move to bottom**.

  ![The row menu of a playlist row with Move to top, Move up, Move down, Move to bottom, Move to position… and Remove from playlist](images/04-row-menu-move-to-position.png)
- **Classic list view:** the `…` button next to the filter field → **Classic list view** shows Jellyfin's own list with its own
  drag and drop. **Table view** brings the plugin's table back.

The move is stored on the server; after it the playlist is read again, so what the table shows is the stored order.

### As an administrator I open a playlist and nothing loads

Jellyfin hides private playlists of other users from administrators; its own page for such a playlist keeps loading. With the plugin, opening that page shows the plugin's administrator view of the playlist instead (tracks, image, description, sharing). **All playlists (admin)** in the `…` menu next to the filter field lists every playlist on the server and opens the same view. Inside it the browser's Back button (or the Back key of a phone) goes from a playlist to the list, like **Back to the list**; a second step closes the window (since 1.7.0.1). When the view was opened through the address of a hidden playlist, closing it (Esc, **Close** or Back) leads to the page you came from; if there is none in this tab (the address was opened directly), it leads to the start page. Going back from a playlist to the list keeps the old list on screen until the new one has arrived.

### Why is a playlist that I never saw in my list there?

A playlist that someone creates through Jellyfin's API without saying that it is private is public in Jellyfin: every user sees it in the library, and only its owner may delete it. That is Jellyfin's default, not the plugin's; the plugin shows no playlist that Jellyfin would hide from you.

### Why is there no drag handle?

The handle appears only when all of these are true:

- the table shows the playlist order: no column sort (click the column header until **#** is back) and an empty filter.
  Otherwise a short hint says so;
- you may edit the playlist (a user with "can listen" cannot);
- it is not an automatic playlist ("Favoriten", "Dislikes"). Those are read-only for everybody;
- the playlist is not kept sorted (see "How do I keep a playlist sorted?"). In such a playlist the handles and the move
  entries of the row menu are off, because the server puts every row back where the sort rule says.

**Move to position…** and the other move entries of the row menu are available in any view, as long as you may edit
the playlist and it is not kept sorted.

### What does the # column show?

The position of every row in the playlist, counting from 1. It is blank while the table is sorted by another column or
filtered, because the numbers would not mean a position then. The columns depend on the width the table has, and more width never shows fewer columns. Up to a window width of 1040 px the page head gives the title the whole width (it wraps instead of being cut) and the cover column is left out, so the table has nearly the full window width. In a window of about 460 px (a table 420 px wide) the **Duration** column appears, from about 520 px (480 px) **#** and **Artist**, from about 690 px (640 px) **Album**; narrower than that the duration moves under the title together with the artist, so the heart, thumb-down and `⋮` buttons of a row stay within the window. From 1041 px the cover column is back and the table is still wide enough for all columns.

The line above the table that counts tracks is only there while a filter is active ("6 of 15 tracks · 1m", the length in the same style as Jellyfin's header); without a filter Jellyfin's own header already says how many songs the playlist has and how long it runs.

### How do I keep a playlist sorted?

Since 1.8.0.0. Click a column header (**Title**, **Artist**, **Album** or **Duration**, ascending or descending) and clear
the filter: **Keep this order** appears in the line above the table, and the text next to it says: "Keep this order makes this sort the playlist's own order. Drag and drop: take off the sort and clear the filter." After you confirm ("Keep sorted"), the server puts
the whole playlist in that order at once and keeps it so: songs added later, from this plugin, from Jellyfin's own
**Add to playlist** menu or from another app, are sorted in a moment after they arrive (the server waits about 1.5 seconds,
so several songs added one after the other cause one pass). Songs added with this plugin's own **Add to playlist** window or import are in place before its answer returns, so the playlist is right when you open it at once. The message "Sorted by Title (A–Z)" has an **Undo** button
(about 9 seconds): it brings back the order from before and switches the sorting off; songs added meanwhile stay, at the end.

A playlist that is kept sorted shows "Always sorted by Title (A–Z)" and **Stop sorting** above the table. Drag handles and
the move entries of the row menu are off there. A click on a column header there only changes the view; the line then adds
"The table shows another sort for now.", and the stored order stays the one the line names (click the header until **#** is back to see it). **Stop sorting** leaves the order as it is; the handles and move entries
come back. The same rule as the table is used (case and accents do not count, hiragana and katakana count as the same, the apostrophe and the typographic apostrophe count as the same, numbers inside a text count by value, equal
values keep their order; Chinese characters are ordered by their code, which can differ slightly from the table); all entries are sorted, also songs you cannot see. Only users who may edit the playlist can keep
it sorted or stop it, and the automatic playlists ("Favoriten", "Dislikes") cannot be kept sorted. A playlist that a script
deletes and creates again is a new playlist and loses the setting.

### Does sorting or filtering change the playlist?

Not by itself. Clicking a column header sorts the table (second click descending, third click back to the playlist order) and the
**Filter this playlist** box narrows it by title, artist and album. Both only change what you see; nothing is stored unless you choose **Keep this order**.

### How do hearts and dislikes work in the table?

The table has a heart column and a thumb-down column. They set and take back your favourite and your dislike of the
song at once; they are the same ratings Jellyfin itself uses, so every client sees them. A heart and a dislike exclude
each other. A heart on the playlist itself (page head) only marks the playlist, not its songs.

The thumb-down button in other places of the web client (the queue page, the playback bar) comes from the separate
[Dislike](https://github.com/BriskWatchdogz1/jellyfin-plugin-dislike) plugin, which is optional. The thumb-down
column of the table and the automatic playlist "Dislikes" work without it.

Jellyfin 12.4 can wipe a heart or rating that is set while a song plays when the next playback report of that song
arrives. The plugin remembers every explicit change and writes it back.

## Automatic playlists

### What are "Favoriten" and "Dislikes"?

Every user gets two read-only playlists: one with all songs marked as favourite ("Favoriten") and one with all songs
disliked ("Dislikes"). The names are settings (Dashboard → Plugins → Playlist Toolkit). They exist from the start,
also while empty, and are real playlists, so every client lists them and the stock shuffle works on them. A heart or
thumb-down changes the list within a few seconds, from any client; new songs go to the top.

To take a song out, take back its heart or dislike (heart button, or the row's `⋮` menu → **Remove from favourites** / **Remove
dislike** in the table). Songs only: favourite albums and artists add nothing. A user restricted to "allowed tags" does
not see them. An administrator can switch each kind off in the settings; that deletes the playlists of all users.

## Adding songs

### How do I add a song to several playlists at once?

In the context menu of a song anywhere in the web client (or the table's row menu), choose **Add to playlist**. One
window lists every playlist you can edit, ticked where the song already is. Ticking and unticking changes nothing
until you press **Confirm**; then all additions and removals are applied together. At the bottom you can create a new
playlist with the song. Automatic playlists are not offered. For albums and for several songs at once the stock window
stays.

### What does the duplicate warning say?

When you add tracks that are already in a playlist, a window says "Already in …" and lets you tick the ones to add
anyway. A track counts as a duplicate when the same item is in the playlist ("already in the playlist") or the same
song (title and first artist) from another album ("same song from another album"). In the **Add to playlist** window
of a single song a playlist with the same song from another album says so on its row.

## Playlist details and sharing

### How do I set an image and a description?

On the playlist page, in any of the three places described under "Where are image, description, badge colours and sharing?":
**Image and description**. The owner and administrators can set, replace and remove the
image and edit the description (stock Jellyfin: administrators only for images). Users with "can edit" may do this only
when the administrator turned on the setting "Users with edit permission may change image and description". A description
that is longer than the limit the administrator set is refused at the description field, a file that is not a valid image is refused at once when you choose it (the message stands at the image field and the choice is dropped), a refusal of the server at the image (the window stays open and keeps your text). After **Save** the playlist page shows the new image and description by itself, you do not need to reload it (since 1.7.0.1). Image and
description are stored in Jellyfin itself and show up in every client.

### How do I share a playlist, and who may do what?

**Share with users…** (in the same three places): choose users and for each "Can listen" or "Can edit", or make the playlist visible to all users
(listen only).

| Action | Owner | "Can edit" | "Can listen" | Administrator |
|--------|-------|------------|--------------|---------------|
| See table, filter, sort, smart shuffle, export | yes | yes | yes | yes |
| Add, remove, move tracks | yes | yes | no | yes |
| Image, description, badge colours | yes | only if the setting allows | no | yes |
| Change sharing (plugin's **Share with users…**) | yes | no | no | yes |

That is what the plugin offers. Jellyfin itself is looser: **everyone who has the "Can edit" right may also rename the
playlist and switch its public access on or off** (Jellyfin's own **Edit** entry in the page head menu), and Jellyfin's API
even lets such a user replace the list of shared users. Since 1.7.0.0 the web client locks the **Allow public access**
switch in Jellyfin's Edit Playlist dialog for everybody but the owner and administrators (the dialog says "Only the owner and administrators can change public access."), so it
cannot be changed by accident. The server still accepts the change from another client or from a hand-made request,
because the plugin does not stand between Jellyfin and its own API. Renaming stays possible for users with "Can edit".
Give "Can edit" only to people you trust with the playlist as a whole.

A private playlist stays invisible to every other user it is not shared with. Songs from a library a user has no access
to stay hidden from that user, also inside a shared playlist. Administrators can open every playlist, including
private ones of other users (`…` next to the filter field → **All playlists (admin)**).

## Playlist cards

### Can I put my playlists in my own order?

Yes, since 1.7.0.0, on the **Playlists** page of the web client (the grid of cards). The order is yours: it is stored on
the server for your user, so it is the same in every browser and on every device, and other users keep their own.

- **Switch it on:** the sort button (**AZ**) above the cards → **Custom order** at the bottom of the menu (a check mark
  shows that it is on; the arrow of Jellyfin's own sort entry is hidden then). Choosing any other entry of that menu
  switches it off again; Jellyfin's normal sorting is back. The choice is remembered.

  ![The sort menu of the Playlists page with the entries Custom order (checked) and Edit order below Jellyfin's own sort entries](images/10-sort-menu-custom-order.png)
- **Edit the order:** the button with the two arrows next to the sort button (or **Edit order** in the sort menu). While
  you edit, a line with the hint stays above the cards, every card has a handle at the top left and its position number
  at the bottom left, and a click on a card does not open it, so it cannot happen by accident. Press the button again
  when you are done. While a filter or a letter of the letter picker is active the handles disappear and the line says
  **Clear the filter and the letter picker to change the order.** (the mode stays on; the handles are back when you clear
  the filter or the letter). Short messages of the plugin (for example "… is now at position 5") appear above the player bar at
  the bottom and let clicks through, so they never cover the buttons at the top.

  ![The Playlists page while the order is edited: a handle and a position number on every card, the edit button is highlighted](images/11-edit-order-handles.png)
- **Drag and drop:** pull a card by its handle (with the mouse also anywhere on the card) to its new place. A blue line
  shows where it lands and the floating card says the new position ("→ 6"). The page scrolls by itself when you
  hold the card near the upper or lower edge. A finger works by the handle; the rest of the card still scrolls the page.
  **Esc** cancels a drag.

  ![A card being dragged: a blue line between two cards and the target position at its top](images/12-drag-card-target-position.png)
- **Exact moves:** the `⋮` menu of a card has **Move to front**, **Move to back** and **Move to position…** (a number
  from 1 to the number of playlists). They also work across the pages of a long list. If the window is low, the menu
  moves up into the window and scrolls inside; **Tab**, the arrow keys, **Home** and **End** reach every entry, and **Esc** closes it and puts the focus back on the button
  that opened the menu (the same for the `⋮` menu in the page head and the `…` menu on the playlist page).

  ![The menu of a playlist card with Move to front, Move to back and Move to position… below Edit](images/13-card-menu-move-entries.png)

Playlists you create later are put at the end of your order, in the order you created them (the oldest of them first). A deleted playlist drops out. Playlists that were shared
with you are part of the order like your own. With a filter or the letter picker active the cards show your order, but
it cannot be changed then (clear the filter first). Paging works as before: the pages are cut from your order.

This is a feature of the web client only. Other apps (Finamp, Wholphin, Jellyfin's mobile apps) list the playlists in
their own order and know nothing about it.

### What is the number on a playlist card?

Since 1.6.0.0 every playlist card of the web client (library, home screen, search) shows the number of entries at the
top right, in the place of Jellyfin's own count indicator, which it replaces. It is exact up to 9999 and shows "9999+"
above that. It is shown for all playlists, music and video, and for the automatic playlists. The number updates when
the plugin changes a playlist and when you open a page; counts are cached for 30 seconds.

### How do I change the colour of that badge?

**Badge colours** in the playlist's menus (same right as **Image and description**; see "Where are image, description, badge colours
and sharing?"). Choose the colour of the
badge and the colour of the number, each from a palette of 12 colours or as a code `#RRGGBB`.

- **Suggest from cover** takes a colour from the playlist image.
- **Reset to default** brings back Jellyfin's blue with an automatic number colour.
- **Automatic** makes the number black or white, whichever reads better. If your own pair has a contrast below 4.5:1, a
  live preview shows it with the warning "hard to read" in the line of the preview (the dialog keeps its height); you can still save it.

A code that is not valid is reported right under the field it was typed into (the badge field or the number field).
The colours are stored per playlist on the server; everyone who sees the playlist sees them.

![The Badge colours dialog with a preview of the badge, a palette for the badge, a colour code field, Suggest from cover, Reset to default and the number colour](images/07-badge-colours-dialog.png)

![Playlist cards with count badges in different colours, from 35 to 2237 entries](images/06-playlist-cards-badges.png)

## Queue page

### What does the queue page show?

Press **Queue** on the playlist page (or click the title of the playing song in the playback bar at the bottom of the web client). The player stays fixed at the top and the
page itself does not scroll. Two framed areas below have their own scroll bars (side by side on wide windows, one above
the other on narrow ones):

- **Recently played:** the newest song on top, right under the player. First what this page saw play (a song skipped
  because of a dislike is included; each row shows the time the song started, also for the song that plays now once it has ended), below it the last played songs Jellyfin remembers for you; 50 more load each
  time you scroll to the bottom.
- **Up next:** Jellyfin's queue list with remove, heart, the `⋮` menu, and a handle for drag and drop (the thumb-down button of the optional Dislike plugin joins the heart when that plugin is installed). It lists only what comes after the
  running song, because the player on top shows that one. Songs that already played are not listed there.

In a low window (for example 718 px high) the two areas keep a usable height of at least 220 px each and the page
scrolls instead.

**Recently played** starts loading as soon as the page opens (since 1.7.0.2); it no longer waits for the queue list
first, and the parts of the history that may be needed are requested at the same time, so the list is there after one
round trip to the server instead of several.

A frame with nothing in it says so: "Nothing played yet." in **Recently played** and "The queue is empty." under **Up next** (since 1.7.0.2).

### I updated the plugin and my browser tab still behaves the old way.

A tab that stays open keeps the plugin script it loaded. Since 1.7.0.2 the page asks the server for its version when
you come back to the tab (and when the network is back). If the server has a newer plugin version, a notice appears at
the bottom: "Playlist Toolkit … was installed on the server. This page still runs an older version. Reloading stops the
music in this tab." with a **Reload** and a **Later** button. The notice itself never reloads the page and never stops
the music; press **Reload** when it suits you, or **Later** to hide the notice until this page is loaded anew. Installing
an update restarts the Jellyfin server, which interrupts playback anyway (a tab that was playing can show Jellyfin's
"Playback Error" window when you come back). When a page is loaded with an outdated script, the plugin reloads it once
by itself (before anything plays). After a reload the player on the queue page can show the pause symbol although nothing
plays; that is how Jellyfin's own page looks when nothing has been started (the same without the plugin).

### Can I reach "Up next" with the keyboard without tabbing through every row?

Yes (since 1.7.0.1). **Recently played** is one stop for the **Tab** key: **Tab** enters the list at the control you left
last (the first one at the start) and the next **Tab** leaves it towards **Up next**. Inside the list the arrow keys move:
**Up** and **Down** to the same control (artist, album, heart, playlist button, `⋮`) of the row above or below, **Left**
and **Right** along the controls of the row. **Enter** and **Space** work as on any button or link.

### What can I do with a row of Recently played?

- Click the row: **Replay now**. The song is put as a new entry right behind the running song and the player skips to
  it; the queue goes on after it.
- A double click on a row, or a second click on the same spot within 1.5 seconds, counts as one click: the list re-orders a moment after a replay (the song that ran moves in on top, the clicked row leaves), so for 1.5 seconds after a **Replay now** every further click on a row is ignored (since 1.7.0.2; before, a second click after about half a second played another song).
- `⋮` on the row: **Replay now**, **Play next** (the song is added as a new entry right behind the running song and
  nothing else changes; the message says **Plays next: "<title>"**) and **Add to playlist**.
  ![A history row's ⋮ menu with Replay now, Play next and Add to playlist](images/09-queue-history-menu.png)

- The playlist button on the row opens the **Add to playlist** window for that song. A click on it does not play the
  row. In a window narrower than 480 px the button is left out (and the cover is smaller) so the title keeps its room; the
  `⋮` menu of the row has **Add to playlist** then. Dates in the row follow the language of the web client.

### The queue page controls another device. Why does "Up next" say "waiting for the device to report its queue"?

When the page controls a player on another device (for example a TV app), the list comes from the queue that device
reported to the server. Jellyfin 12.4 takes the device's running entry at once but its queue only from stop reports
(when a song ends), so the list can be older than the running entry. Whatever this page did itself is known to it:
songs you put behind the running one with **Play next** show at once as the first rows of "Up next" with the small blue
note "queued" until the device reports them (each new one goes right behind the running song, so the newest is first),
and after **Replay now** or a click on a row the page knows where the device is. When you start something on the
device from this page (the play button of a playlist, **Play from here**), the page knows the queue it sent: "Up next"
shows it at once behind the running song, but these rows cannot be clicked until the device has reported its queue.

When the device changes its queue by itself (for example **Play next** in the browser or app on the device), Jellyfin does not learn
it before the next song change, so this page shows the old list until then, without a note. After a jump from this page followed by **Play next**,
a click on another row of "Up next" says "The device has not reported its queue since the last change here, so this entry cannot be jumped to yet. It works
again after the next song change." and sends nothing; after the next song change the clicks work again.

When the device changes its queue by itself (for example in the app on the TV), the running entry is unknown to the page
until the device reports (at the latest at the next song change): "Up next" is dimmed and says "waiting for the device
to report its queue", and nothing is hidden. After 3 seconds the page takes the row of the running song's id, but only
when exactly one row has that song; the list is then shown normally and says "may be out of date" in small letters.
In both states a click on a row sends nothing and says so ("The device has not confirmed this list yet ..."): a jump built on
a queue the device has not confirmed could replace the queue the device really has. A song that is in the queue twice is
told apart by its entry (every entry of the queue has an id of its own).

For such a device **Replay now** sends **Play next** to its session, waits a second (the app takes the two commands one
after the other and has to insert the song first; administrators can change the time in the plugin settings), then
sends the skip and checks that the device reports the song as running. If it does not within about 4 seconds the
page says "Queued next … The device did not switch to it", so it never looks as if the right song plays when it does
not. Two quick clicks on different rows are handled one after the other; a double click (or a second click on the same row
within 1.5 seconds) counts as one **Replay now** (since 1.7.0.1), so the song is not put in twice. The same holds for **Play next**: pressing it 3 times
quickly on the same history row adds the song once.

A click on a row of **Up next** (jump on the device) reads the device's queue from the server right before it sends the
jump, and sends that queue unchanged (every entry, in the same order) with the position of the clicked row. A player that
takes this as its new queue (the web client) therefore keeps all of its songs, and an app that takes it as a window of
its own queue (the Wholphin TV app) finds its place in it. The row says "starting …" at once; clicking the same row again
meanwhile sends nothing more. If the device's queue has changed so that the row is not in it any more, the page says so
and sends nothing. The request line the server accepts is about 8 KB: a queue of more than 200 songs is sent as the window
of 200 songs around the clicked one, which is the only case in which the device ends up with fewer songs than it had.
The jump is the one case in which the plugin sends a play-now; **Replay now** and **Play next** never do.

Limit (since 1.7.0.1): the web client of Jellyfin cannot take a play-now whose queue has a song twice (it does not jump, or it
keeps one of the two). For a device that is not the Wholphin app and has a song twice in its queue, the click therefore sends
"next track" once per entry in between, each step only after the device reports the previous entry as running, and only up
to 6 entries ahead; for a row further away the page says so and sends nothing (use **Play next** or click a nearer row).
The Wholphin app keeps the window jump described above. The list of names of such clients is `WINDOW_CLIENTS` in `client.js`.

### Why can the "Up next" list be empty when I open the queue page again?

Jellyfin's remote player hands its list to the page once and answers the next time with an empty one as long as nothing
changed. Since 1.7.0.0 the plugin does not use that list itself, gives it back to the page when the page is shown again
and asks again when the page shows no rows although the device has a queue.

## Artists, import and export

### Why are artist names shown as "Pretty Reckless, The"?

Since 1.4.2.0 an artist name that starts with an article is shown with it moved behind the name ("The Pretty Reckless"
as "Pretty Reckless, The", "Die Antwoord" as "Antwoord, Die") on the artist tiles and lists of the web client and in
the artist column of the table, which also sorts without the article. Only a whole first word from the list of articles
counts (default "The, Die"; "Diesel" and "Theory" stay). The server also gives such artists a sort name without the
article, so they sort under P and A; a sort name set by hand is never overwritten.

To switch the display off for yourself: the `…` button next to the filter field → **Articles behind artist names: on** (click to turn it
off, the entry then reads "off"). Administrators can change the list of articles or turn the whole feature off in the
settings.

### How do I export or import a playlist as M3U?

On the playlist page: the `…` button next to the filter field → **Export as M3U** (available to everyone who can see the playlist) or **Import M3U**. An
import can create a new private playlist or append to the one you are on (you need the right to edit it). Entries
are matched by path, then by file name if it is unique, then by title and artist; only songs you can see are matched.
The window lists what was not found. The name of the new playlist is taken from the file's `#PLAYLIST:` line, or from the file
name when there is none; a name you typed yourself stays. If you empty the name field yourself, the import uses the file name and shows it in the field.

## Compatibility

### Does it work in other apps?

The table, dialogs, badges, the queue page changes and the duplicate warning exist in the web client (the browser, and
apps that show the web client). Image, description and sharing are stored in Jellyfin itself and show up in every
client. The automatic playlists are real playlists, so other clients list them too. Moving songs, the custom order of the playlist cards, badge colours and the
other additions of the plugin's own UI are available only in the web client.

### Do I need the Dislike plugin?

No. It is an optional companion: it adds the thumb-down button in more places of the web client, and both plugins are
tested together. The thumb-down column of the table and the automatic playlist "Dislikes" work without it.

## Jellyfin behaviours that are not the plugin's

- **A direct address of a playlist you may not see** shows only a loading spinner in Jellyfin's own page. With the plugin a
  short note replaces it ("This item does not exist, or you are not allowed to see it.").
- **Every window of the plugin has its own step in the browser history.** One step back (or the Back button of a phone) closes
  exactly the top window and you stay on the page; Esc and the window's own buttons close it the same way. This holds on every
  way to a window: from the `…` menu, from the page head's `⋮` menu, from Jellyfin's Edit Playlist dialog (which Jellyfin closes
  first), from a card or row menu and from Jellyfin's Add to Playlist window. A window opened above a Jellyfin dialog leaves that
  dialog open; when the window cancels what the dialog was about to do (the duplicate warning), Jellyfin closes its dialog
  itself right after. A second step back leaves the page, as it does without a window. Changing to another page closes all windows.
- **Keyboard:** a window takes the keyboard focus on its first field or button when it opens, Esc closes it at once, and the
  focus goes back to the button that opened it. The same holds for the menu of a card or of the page head (Esc closes it, the
  focus returns to its `⋮`).

- **Esc does not close Jellyfin's "Edit Playlist" dialog** (also not the "New Playlist" dialog): use **Cancel** or the
  back arrow. It is Jellyfin's own dialog; the plugin does not touch its keys.
- **"Nothing here" on a library page after the list got shorter.** Jellyfin remembers the page you were on. When the
  number of playlists drops below the start of that page (for example after deleting many playlists), Jellyfin's own page
  shows no card. On the **Playlists** page the plugin catches this (since 1.7.0.1): the first page is shown instead, and
  the arrows work from there. Other library pages (albums, artists) are still Jellyfin's own behaviour; there, change the
  sorting once to get out.
