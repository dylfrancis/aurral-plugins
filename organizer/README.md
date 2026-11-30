# Organizer

An [Aurral](https://github.com/lklynet/aurral) plugin that moves finished downloads out of the Library folder into a folder of your own, named the way you name your music.

Aurral names its files `Artist/Album/07 - Title` and that isn't a setting. If you already keep a collection with your own layout, like `Artist/(1997) Album/02 Title`, this plugin files Aurral's downloads into it. Aurral keeps playing them from there.

## Install

Needs an Aurral nightly that includes [#2365](https://github.com/lklynet/aurral/pull/2365). On an older one, Aurral can download a moved track again.

1. In **Settings > Library**, add your folder under **Read-only folders**. Aurral plays music in a read-only folder and never changes it.
2. In **Settings > Plugins**, select **use the official plugins** under **Install from a link**, and choose **Organizer**.
3. Open **Organizer**, enter the same folder, and set your names.
4. Select **Test**. It shows where a track would go. Then turn the plugin on.

In Docker, mount your folder in the Aurral container so Aurral can write to it. The read-only folder only means Aurral itself leaves it alone.

## Settings

| Setting | What it does |
| --- | --- |
| **Your folder** | The full path of the folder to move music into. It has to be one of Aurral's read-only folders, and it can't be the Library folder or inside it. |
| **Album folder** | The folder for each album. Empty means `{artist}/{album} ({year})`. Use `/` for a folder inside a folder. |
| **Track file** | The name of each track. Empty means `{track:00} {title}`. The file keeps its extension. |
| **Track file on albums with several discs** | Used instead of **Track file** when an album has more than one disc. Empty means `{disc:00}-{track:00} {title}`. |
| **Minutes to wait after an album's last download** | Empty means 30. The plugin leaves an album alone until its downloads have stopped arriving for this long, so Aurral and other plugins, like Metadata, finish with the files first. |
| **Dry run** | Logs where each file would go, under `plugin:organizer` in Aurral's log, without moving anything. Turn it off and those downloads move. |

### Fields

| Field | Value |
| --- | --- |
| `{artist}` | The album artist |
| `{trackartist}` | The track's own artist |
| `{album}` | The album title |
| `{year}` | The year in the file's tags |
| `{disc}` | The disc number |
| `{track}` | The track number |
| `{title}` | The track title |

Add zeros to pad a number: `{track:00}` gives `07`, and `{disc}{track:00}` gives `207`.

A field the file doesn't have leaves nothing behind. `({year}) {album}` becomes `OK Computer` for an album with no year, with no empty brackets. Characters a folder or file name can't hold, like `/` and `:`, become `_`.

Some layouts:

| You want | Album folder | Track file |
| --- | --- | --- |
| `Radiohead/(1997) OK Computer/02 Paranoid Android.flac` | `{artist}/({year}) {album}` | `{track:00} {title}` |
| `Radiohead/1997 - OK Computer/02 Paranoid Android.flac` | `{artist}/{year} - {album}` | `{track:00} {title}` |
| `Radiohead/OK Computer (1997)/01-02 - Paranoid Android.flac` | `{artist}/{album} ({year})` | `{disc:00}-{track:00} - {title}` |

## Use

Download as usual. Every 15 minutes the plugin looks at the albums whose downloads have settled, and moves them in two steps:

1. It copies each track into your folder under its new name, with the album's cover.
2. On its next run, it checks the copy against the original byte for byte, then deletes the original from the Library folder, moves the track's `.lrc` lyrics file over, and removes the album and artist folders it emptied.

So a track reaches your folder about 15 minutes after the wait ends, and leaves the Library folder about 15 minutes after that. Playlists and requests follow the file. For those minutes the track takes its space twice.

- It moves only what Aurral downloads while the plugin is on. Music already in the Library folder stays there. Flow tracks stay too, since flows rotate.
- When your folder already has a different file with that name, the download stays in the Library folder and the log says so.
- It never replaces or deletes a file it didn't put in your folder. If you change a copy between the two steps, both files stay.
- When a file changes between the two steps, for example because the Metadata plugin tagged it, the plugin copies it again and waits one more run.
- Once music is in your folder it is yours. Aurral no longer renames, retags, upgrades, or deletes it, and **Delete track file** isn't offered for it.
- It reads the names from each file's tags. For a file whose tags it can't read, it uses the names Aurral gave the file and folder.
- An album counts as having several discs when one of the tracks being moved is on disc 2 or later, or its tags say how many discs there are. Aurral doesn't write that count, but the Metadata plugin's **Add release details** does.
- Each move gets a line in Aurral's log under `plugin:organizer`.

To stop, turn the plugin off. Music it already moved stays in your folder.

## Privacy

The plugin connects to nothing. It reads and writes files in the Library folder and in your folder.

## Development

`index.js` and `lib/` are the plugin. `vendor/taglib.js` is [node-taglib-sharp](https://github.com/benrr101/node-taglib-sharp), bundled because Aurral installs no packages. `pnpm build` at the root of this repo writes it. See `vendor/NOTICE.md` for its license.

## License

MIT. `vendor/taglib.js` is LGPL-2.1-or-later.
