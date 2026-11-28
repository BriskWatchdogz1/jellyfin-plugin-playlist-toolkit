using System;
using System.Threading;
using System.Threading.Channels;
using System.Threading.Tasks;
using MediaBrowser.Controller.Library;
using MediaBrowser.Controller.Playlists;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;

namespace Jellyfin.Plugin.PlaylistToolkit.Services;

/// <summary>
/// Listens for changes of playlists that are kept sorted (from any app) and puts them in order after a short quiet time, so several
/// songs added one after the other cause 1 pass. The handler only checks and notes; the work runs in a loop.
/// </summary>
public sealed class PlaylistSortWorker : IHostedService, IDisposable
{
    private readonly ILibraryManager _libraryManager;
    private readonly PlaylistSortService _service;
    private readonly ILogger<PlaylistSortWorker> _logger;
    private readonly Channel<bool> _signal = Channel.CreateBounded<bool>(new BoundedChannelOptions(1) { FullMode = BoundedChannelFullMode.DropWrite });
    private readonly Debouncer<Guid> _debouncer = new(() => PlaylistSorts.Delay(Plugin.Instance?.Configuration ?? new Configuration.PluginConfiguration()));
    private CancellationTokenSource? _cts;
    private Task? _loop;

    /// <summary>
    /// Initializes a new instance of the <see cref="PlaylistSortWorker"/> class.
    /// </summary>
    /// <param name="libraryManager">Library manager.</param>
    /// <param name="service">Sort service.</param>
    /// <param name="logger">Logger.</param>
    public PlaylistSortWorker(ILibraryManager libraryManager, PlaylistSortService service, ILogger<PlaylistSortWorker> logger)
    {
        _libraryManager = libraryManager;
        _service = service;
        _logger = logger;
    }

    /// <inheritdoc />
    public Task StartAsync(CancellationToken cancellationToken)
    {
        _cts = new CancellationTokenSource();
        _libraryManager.ItemUpdated += OnItemChanged;
        _libraryManager.ItemRemoved += OnItemRemoved;
        _loop = Task.Run(() => RunAsync(_cts.Token), CancellationToken.None);
        return Task.CompletedTask;
    }

    /// <inheritdoc />
    public async Task StopAsync(CancellationToken cancellationToken)
    {
        Unsubscribe();
        if (_cts is not null)
        {
            await _cts.CancelAsync().ConfigureAwait(false);
        }

        if (_loop is not null)
        {
            try
            {
                await _loop.WaitAsync(TimeSpan.FromSeconds(5), cancellationToken).ConfigureAwait(false);
            }
            catch (Exception ex) when (ex is OperationCanceledException or TimeoutException)
            {
                // The loop ends with the process.
            }
        }
    }

    /// <inheritdoc />
    public void Dispose()
    {
        Unsubscribe();
        _cts?.Dispose();
    }

    private void Unsubscribe()
    {
        _libraryManager.ItemUpdated -= OnItemChanged;
        _libraryManager.ItemRemoved -= OnItemRemoved;
    }

    private void OnItemChanged(object? sender, ItemChangeEventArgs e)
    {
        try
        {
            var config = Plugin.Instance?.Configuration;
            if (config is null || config.PlaylistSorts.Count == 0 || e.Item is not Playlist playlist
                || PlaylistSorts.Get(config, playlist.Id) is null || _service.IsSaving(playlist.Id))
            {
                return;
            }

            _debouncer.Touch(playlist.Id, DateTime.UtcNow);
            _signal.Writer.TryWrite(true);
        }
        catch (Exception ex)
        {
            _logger.LogWarning(ex, "A change of a sorted playlist could not be noted");
        }
    }

    private void OnItemRemoved(object? sender, ItemChangeEventArgs e)
    {
        try
        {
            if (e.Item is Playlist playlist && Plugin.Instance is { } plugin && PlaylistSorts.Forget(plugin.Configuration, playlist.Id))
            {
                plugin.SaveConfiguration();
            }
        }
        catch (Exception ex)
        {
            _logger.LogWarning(ex, "The sort setting of a removed playlist could not be dropped");
        }
    }

    private async Task RunAsync(CancellationToken token)
    {
        while (!token.IsCancellationRequested)
        {
            try
            {
                await _signal.Reader.ReadAsync(token).ConfigureAwait(false);
                while (_debouncer.NextDue is { } next)
                {
                    var wait = next - DateTime.UtcNow;
                    if (wait > TimeSpan.Zero)
                    {
                        await Task.Delay(wait, token).ConfigureAwait(false);
                    }

                    foreach (var id in _debouncer.TakeDue(DateTime.UtcNow))
                    {
                        await _service.ReapplyAsync(id).ConfigureAwait(false);
                    }
                }
            }
            catch (OperationCanceledException)
            {
                return;
            }
            catch (Exception ex)
            {
                _logger.LogError(ex, "Putting a sorted playlist in order failed");
            }
        }
    }
}
