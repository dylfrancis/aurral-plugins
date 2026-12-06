# Lidarr

An [Aurral](https://github.com/lklynet/aurral) plugin that downloads albums through [Lidarr](https://lidarr.audio).

When Aurral wants an album, the plugin asks Lidarr for it. Lidarr grabs it with its own indexers and download clients and files it in its own folder. Aurral finds the album in that folder and plays it from there, and never moves, renames, or deletes it. The plugin sends no file paths, so Lidarr and Aurral can mount the music wherever they like.

## Install

Needs Aurral 3.0, currently nightly.

1. In **Settings > Library**, add each of Lidarr's root folders as a read-only folder.
2. In **Settings > Plugins**, select **use the official plugins** under **Install from a link**, and choose **Lidarr**.
3. Open **Lidarr** and enter Lidarr's URL and API key. The key is in Lidarr under **Settings > General**.
4. Select **Test**, then turn the plugin on.

Turn on tags in Lidarr under **Settings > Metadata > Tag Audio Files with Metadata**. Aurral finds an album by its MusicBrainz tags, and only by artist and album name without them.

## Use

Lidarr joins your other download sources, and its priority decides when Aurral tries it. Request an album as usual. The plugin handles only album requests: single tracks, playlist tracks, and flow tracks come from your other download sources, because Lidarr would keep and monitor a whole album for one track.

- If the artist isn't in Lidarr, the plugin adds it to Lidarr's first root folder, or the one you name in the settings, with that folder's default profiles and the tag `aurral-plugin`. By default, it monitors only the album you asked for, and Lidarr searches for it once it has finished adding the artist. Searching any earlier tends to find nothing, because Lidarr is still loading the artist's albums.
- Optionally turn on **Use root folder monitoring defaults for new artists** to also inherit that folder's album and future-release monitoring defaults. **Lidarr may automatically download other albums for that artist** through its normal background acquisition. The plugin does not start a whole-artist search. The requested album stays monitored even if the folder defaults to `none` or `future`; the plugin waits for Lidarr's initial scan before restoring that album's monitoring if needed. Missing monitoring defaults fall back to `none`, while the requested album remains monitored.
- This option applies only when adding a new artist. It does not change existing artists or their excluded albums, and does not continuously synchronize monitoring with Aurral.
- If the artist is already in Lidarr, the plugin monitors the album and starts a search.
- When Lidarr finds nothing, or its download fails or needs a manual import, Aurral moves on to your next source. The album stays monitored in Lidarr, so Lidarr may still get it later.

The plugin only adds to Lidarr. It never unmonitors, removes, or deletes anything there, and cancelling a download in Aurral leaves Lidarr's download running.

Quality profiles, metadata profiles, and upgrades stay in Lidarr. Aurral doesn't upgrade or retag files in Lidarr's folders.

## Privacy

The plugin talks only to your Lidarr server. It sends the IDs of the albums you request.

## License

MIT
