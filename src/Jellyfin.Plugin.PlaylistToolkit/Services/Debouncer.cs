using System;
using System.Collections.Generic;
using System.Linq;

namespace Jellyfin.Plugin.PlaylistToolkit.Services;

/// <summary>
/// Collects touches per key; a key is due when no touch came for the waiting time (so several changes in a row give one hit).
/// The clock is passed in, so the logic is testable.
/// </summary>
/// <typeparam name="TKey">Key type.</typeparam>
public sealed class Debouncer<TKey>
    where TKey : notnull
{
    private readonly object _lock = new();
    private readonly Dictionary<TKey, DateTime> _due = [];
    private readonly Func<TimeSpan> _wait;

    /// <summary>
    /// Initializes a new instance of the <see cref="Debouncer{TKey}"/> class.
    /// </summary>
    /// <param name="wait">Quiet time after the last touch.</param>
    public Debouncer(TimeSpan wait)
        : this(() => wait)
    {
    }

    /// <summary>
    /// Initializes a new instance of the <see cref="Debouncer{TKey}"/> class with a waiting time that is read at every touch.
    /// </summary>
    /// <param name="wait">Gives the quiet time after the last touch.</param>
    public Debouncer(Func<TimeSpan> wait)
    {
        _wait = wait;
    }

    /// <summary>Gets the time the earliest key is due, or null when nothing waits.</summary>
    public DateTime? NextDue
    {
        get
        {
            lock (_lock)
            {
                return _due.Count == 0 ? null : _due.Values.Min();
            }
        }
    }

    /// <summary>
    /// Notes a change of a key.
    /// </summary>
    /// <param name="key">Key.</param>
    /// <param name="now">Current time.</param>
    public void Touch(TKey key, DateTime now)
    {
        lock (_lock)
        {
            _due[key] = now + _wait();
        }
    }

    /// <summary>
    /// Takes the keys that are due and forgets them.
    /// </summary>
    /// <param name="now">Current time.</param>
    /// <returns>The due keys.</returns>
    public List<TKey> TakeDue(DateTime now)
    {
        lock (_lock)
        {
            var due = _due.Where(p => p.Value <= now).Select(p => p.Key).ToList();
            foreach (var key in due)
            {
                _due.Remove(key);
            }

            return due;
        }
    }
}
