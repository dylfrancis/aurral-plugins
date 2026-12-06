import assert from "node:assert/strict";
import { test } from "node:test";
import plugin from "./index.js";

const mbid = "00000000-0000-4000-8000-000000000001";

// Synthetic HTTP boundary only: no native servers, credentials or downloads.
function harness(t, { monitor = "all", future = "all", existingArtist = false,
  existingAlbum = false, complete = false, delayed = false, scanOnArtistRead = false, roots,
  queue = [{ trackedDownloadState: "downloading" }], commands = [], history = [], files = [{ id: 1 }] } = {}) {
  const calls = [];
  const artist = { id: existingArtist ? 7 : 0, artistName: "Fixture Artist" };
  const album = { id: 11, artistId: 7, foreignAlbumId: mbid, title: "Fixture Album",
    artist, monitored: existingAlbum ? false : true,
    statistics: { trackCount: 1, trackFileCount: complete ? 1 : 0 } };
  const root = { path: "/music", defaultQualityProfileId: 2,
    defaultMetadataProfileId: 3, defaultMonitorOption: monitor,
    defaultNewItemMonitorOption: future };
  let added;
  let otherMonitored = false;
  function finishScan() {
    if (!added?.artist.addOptions) return;
    const options = added.artist.addOptions;
    if (options.albumsToMonitor?.length) {
      album.monitored = options.albumsToMonitor.includes(mbid);
      otherMonitored = false;
    } else {
      album.monitored = options.monitor === "all" || options.monitor === "missing";
      otherMonitored = options.monitor === "all" || options.monitor === "future";
    }
    artist.addOptions = null;
  }
  t.mock.method(globalThis, "fetch", async (url, options) => {
    assert.equal(new URL(url).origin, "https://lidarr.example");
    const path = new URL(url).pathname.replace("/api/v1", "") + new URL(url).search;
    const body = options.body && JSON.parse(options.body);
    calls.push({ path, method: options.method, body });
    let response;
    if (path.startsWith("/album?")) response = existingAlbum ? [album] : [];
    else if (path.startsWith("/album/lookup?")) response = [album];
    else if (path === "/rootfolder") response = roots ?? [root];
    else if (path === "/tag") response = [{ id: 5, label: "aurral-plugin" }];
    else if (path === "/album" && options.method === "POST") {
      added = structuredClone(body);
      if (!existingArtist) { artist.id = 7; artist.addOptions = body.artist.addOptions; }
      response = album;
    } else if (path === "/album/monitor" && options.method === "PUT") {
      assert.deepEqual(body, { albumIds: [11], monitored: true });
      album.monitored = true;
      response = [];
    } else if (path === "/command" && options.method === "POST") {
      assert.deepEqual(body, { name: "AlbumSearch", albumIds: [11] });
      if (!delayed) finishScan();
      response = { queued: "2026-01-01T00:00:00Z" };
    } else if (path === "/album/11") response = album;
    else if (path === "/artist/7") {
      if (scanOnArtistRead) finishScan();
      response = artist;
    }
    else if (path === "/trackfile?albumId=11") response = files;
    else if (path === "/queue/details?albumIds=11") response = queue;
    else if (path === "/command" && options.method === "GET") response = commands;
    else if (path.startsWith("/history?albumId=11&")) response = { records: history };
    else throw new Error(`Unexpected HTTP call: ${options.method} ${path}`);
    return new Response(JSON.stringify(response), { headers: { "Content-Type": "application/json" } });
  });
  return { calls, album, artist, root, finishScan, commands,
    get added() { return added; }, get otherMonitored() { return otherMonitored; } };
}
const settings = { url: "https://lidarr.example", apiKey: "synthetic-test-key" };
const request = (extra = {}) => plugin.downloadSource.downloadAlbum({
  settings: { ...settings, ...extra }, result: { id: mbid },
});

test("new artists optionally inherit both selected root monitoring defaults", async (t) => {
  const h = harness(t);
  await request({ inheritMonitoringDefaults: true });
  assert.equal(h.added.artist.monitorNewItems, "all");
  assert.deepEqual(h.added.artist.addOptions, { monitor: "all", searchForMissingAlbums: false });
  assert.equal(h.added.artist.qualityProfileId, 2);
  assert.equal(h.added.artist.metadataProfileId, 3);
  assert.deepEqual(h.added.artist.tags, [5]);
  assert.equal(h.otherMonitored, true);
});

for (const monitor of ["none", "future"]) {
  test(`requested album stays monitored after ${monitor} post-add scan`, async (t) => {
    const h = harness(t, { monitor, delayed: true });
    const pending = await request({ inheritMonitoringDefaults: true });
    // Native Lidarr applies addOptions after its asynchronous initial scan.
    await plugin.downloadSource.status({ settings, id: pending.pending });
    h.finishScan();
    assert.equal(h.album.monitored, false);
    await plugin.downloadSource.status({ settings, id: pending.pending });
    assert.equal(h.album.monitored, true);
    assert.equal(h.otherMonitored, monitor === "future");
    assert.equal(h.calls.filter((c) => c.path === "/command").length, 1);
  });
}

for (const value of [undefined, false, "false", "true"]) {
  test(`album-only default is preserved for ${String(value)}`, async (t) => {
    const h = harness(t);
    const pending = await request({ inheritMonitoringDefaults: value });
    assert.equal(h.added.artist.monitorNewItems, "none");
    assert.deepEqual(h.added.artist.addOptions, {
      monitor: "missing", albumsToMonitor: [mbid], searchForMissingAlbums: true,
    });
    assert.equal(h.otherMonitored, false);
    assert.match(pending.pending, /^11@.+@new$/);
  });
}

test("new artists leave the search to Lidarr until it has added them", async (t) => {
  const h = harness(t);
  const pending = await request();
  assert.equal(h.calls.some((c) => c.path === "/command"), false);
  assert.deepEqual(await plugin.downloadSource.status({ settings, id: pending.pending }), { done: false });
  assert.equal(h.calls.some((c) => c.path.startsWith("/queue")), false);
  h.finishScan();
  assert.deepEqual(await plugin.downloadSource.status({ settings, id: pending.pending }), { done: false });
  assert.equal(h.calls.some((c) => c.path.startsWith("/queue")), true);
  assert.equal(h.calls.some((c) => c.method === "POST" && c.path === "/command"), false);
});

for (const body of [{ artistId: 7 }, { artistIds: [7] }, { albumIds: [11] }]) {
  test(`nothing found waits while Lidarr still runs ${JSON.stringify(body)}`, async (t) => {
    const h = harness(t, { queue: [], files: [],
      commands: [{ name: "Any", status: "started", body }] });
    const id = "11@2026-01-01T00:00:00Z";
    assert.deepEqual(await plugin.downloadSource.status({ settings, id }), { done: false });
    h.commands.length = 0;
    await assert.rejects(plugin.downloadSource.status({ settings, id }), /found nothing/);
  });
}

test("commands for other artists or finished commands don't hold a failed search", async (t) => {
  harness(t, { queue: [], files: [], commands: [
    { status: "started", body: { artistId: 8 } },
    { status: "completed", body: { albumIds: [11] } },
  ] });
  await assert.rejects(
    plugin.downloadSource.status({ settings, id: "11@2026-01-01T00:00:00Z" }), /found nothing/);
});

test("a grab after the request keeps waiting for the import", async (t) => {
  harness(t, { queue: [], files: [],
    history: [{ date: "2026-01-01T00:00:05Z", eventType: "grabbed" }] });
  assert.deepEqual(
    await plugin.downloadSource.status({ settings, id: "11@2026-01-01T00:00:00Z" }), { done: false });
});

test("existing artists do not inherit monitoring or change unrelated albums", async (t) => {
  const h = harness(t, { existingArtist: true });
  const pending = await request({ inheritMonitoringDefaults: true });
  assert.equal(h.calls.some((c) => c.path === "/rootfolder" || c.path === "/tag"), false);
  assert.equal(h.added.artist.addOptions, undefined);
  assert.equal(pending.pending.split("@").length, 2);
  assert.equal(h.otherMonitored, false);
});

test("existing incomplete albums use the unchanged targeted monitor/search path", async (t) => {
  const h = harness(t, { existingAlbum: true, existingArtist: true });
  const pending = await request({ inheritMonitoringDefaults: true });
  assert.equal(h.added, undefined);
  assert.equal(h.album.monitored, true);
  assert.equal(h.calls.filter((c) => c.path === "/album/monitor").length, 1);
  assert.equal(pending.pending.split("@").length, 2);
});

test("existing complete albums do not acquire new monitor writes or searches", async (t) => {
  const h = harness(t, { existingAlbum: true, existingArtist: true, complete: true });
  const pending = await request({ inheritMonitoringDefaults: true });
  assert.equal(pending.pending, "11@");
  assert.deepEqual(await plugin.downloadSource.status({ settings, id: pending.pending }), { done: true, filed: 1 });
  assert.equal(h.calls.some((c) => c.method !== "GET"), false);
  assert.equal(h.album.monitored, false);
});

test("new complete album still gets monitoring restored after initial none scan", async (t) => {
  const h = harness(t, { monitor: "none", complete: true });
  const pending = await request({ inheritMonitoringDefaults: true });
  assert.equal(pending.pending, "11@@root");
  assert.deepEqual(await plugin.downloadSource.status({ settings, id: pending.pending }), { done: false });
  h.finishScan();
  assert.deepEqual(await plugin.downloadSource.status({ settings, id: pending.pending }), { done: true, filed: 1 });
  assert.equal(h.album.monitored, true);
  assert.equal(h.calls.some((c) => c.path === "/command"), false);
});

test("selected root uses normalized path and its own defaults", async (t) => {
  const h = harness(t, { roots: [
    { path: "/first", defaultMonitorOption: "all" },
    { path: "/selected/", defaultMonitorOption: "future", defaultNewItemMonitorOption: "new",
      defaultQualityProfileId: 8, defaultMetadataProfileId: 9 },
  ] });
  await request({ rootFolder: "/selected\\", inheritMonitoringDefaults: true });
  assert.equal(h.added.artist.rootFolderPath, "/selected/");
  assert.equal(h.added.artist.addOptions.monitor, "future");
  assert.equal(h.added.artist.monitorNewItems, "new");
  assert.equal(h.added.artist.qualityProfileId, 8);
  assert.equal(h.added.artist.metadataProfileId, 9);
});

test("missing defaults never silently broaden monitoring", async (t) => {
  const h = harness(t, { roots: [{ path: "/music" }] });
  await request({ inheritMonitoringDefaults: true });
  assert.equal(h.added.artist.addOptions.monitor, "none");
  assert.equal(h.added.artist.monitorNewItems, "none");
});

test("unavailable root fails before any mutation", async (t) => {
  const h = harness(t, { roots: [] });
  await assert.rejects(request({ inheritMonitoringDefaults: true }), /no root folder/);
  assert.equal(h.calls.some((c) => c.method !== "GET"), false);
});

test("discard remains a no-op", (t) => {
  const h = harness(t);
  plugin.downloadSource.discard({ settings, id: "11@date@root" });
  assert.equal(h.calls.length, 0);
});

for (const monitor of ["none", "future"]) {
  test(`complete ${monitor} request restores monitoring when scan finishes within status`, async (t) => {
    const h = harness(t, { monitor, complete: true, delayed: true, scanOnArtistRead: true });
    const pending = await request({ inheritMonitoringDefaults: true });
    assert.equal(h.album.monitored, true);
    const result = await plugin.downloadSource.status({ settings, id: pending.pending });
    assert.deepEqual(result, { done: true, filed: 1 });
    assert.equal(h.album.monitored, true);
    const paths = h.calls.map((c) => c.path);
    const monitorIndex = paths.indexOf("/album/monitor");
    assert.ok(monitorIndex > paths.indexOf("/artist/7"));
    assert.ok(monitorIndex < paths.indexOf("/trackfile?albumId=11"));
    assert.equal(h.otherMonitored, monitor === "future");
  });
}
