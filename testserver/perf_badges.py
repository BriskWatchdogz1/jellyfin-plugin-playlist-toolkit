#!/usr/bin/env python3
"""Timing of the playlist cards' server call (GET PlaylistToolkit/Badges) with many and long playlists.

    python3 testserver/perf_badges.py [playlists] [long playlists] [entries per long playlist]

Creates playlists as "alice" (named perf-*), times the call for all of them, and removes them again.
"""
import statistics
import sys
import time

import jf

count = int(sys.argv[1]) if len(sys.argv) > 1 else 23
long_count = int(sys.argv[2]) if len(sys.argv) > 2 else 6
entries = int(sys.argv[3]) if len(sys.argv) > 3 else 2300

me = jf.login("alice")
tracks = me.get("/Items", params={"IncludeItemTypes": "Audio", "Recursive": "true", "UserId": me.user_id, "Limit": "5000", "SortBy": "SortName"}).json()["Items"]
ids = [t["Id"] for t in tracks]
made = []
try:
    for n in range(count):
        size = entries if n < long_count else 40
        chosen = [ids[(n * 97 + i) % len(ids)] for i in range(size)]
        resp = me.post("/Playlists", {"Name": f"perf-{n:02d}", "Ids": chosen[:200], "UserId": me.user_id, "MediaType": "Audio", "IsPublic": False})
        assert resp.status == 200, resp.text()
        pid = resp.json()["Id"]
        made.append(pid)
        for start in range(200, size, 200):
            r = me.post(f"/Playlists/{pid}/Items", params={"Ids": ",".join(chosen[start:start + 200]), "UserId": me.user_id})
            assert r.status in (200, 204), r.text()
    for label, wanted in (("all", made), ("one long", made[:1]), ("one short", made[-1:])):
        times = []
        for _ in range(5):
            began = time.perf_counter()
            r = me.get("/PlaylistToolkit/Badges", params={"ids": ",".join(wanted)})
            times.append(time.perf_counter() - began)
            assert r.status == 200, r.text()
        print(f"Badges {label}: {len(r.json())} playlists, median {statistics.median(times):.3f} s, first {times[0]:.3f} s, all {[round(x, 3) for x in times]}")
finally:
    for pid in made:
        me.delete(f"/Items/{pid}")
