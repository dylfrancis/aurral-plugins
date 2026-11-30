import path from "node:path";
import taglib from "../vendor/taglib.js";

const { File } = taglib;

// Aurral names a file "07 - Title" or "2-07 - Title" in Artist/Album, which fills in for a file
// whose tags can't be read.
function fromPath(filePath, track = {}) {
  const name = path.basename(filePath, path.extname(filePath));
  const position = /^(?:(\d+)-)?(\d{2,3}) - (.+)$/.exec(name);
  const album = path.basename(path.dirname(filePath));
  return {
    artist: path.basename(path.dirname(path.dirname(filePath))),
    trackartist: track.artist || "",
    album: track.album || album,
    year: /\((\d{4})\)$/.exec(album)?.[1] ?? "",
    disc: Number(position?.[1] ?? 1),
    discCount: 0,
    track: Number(position?.[2] ?? 0),
    title: track.title || position?.[3] || name,
  };
}

export function readTags(filePath, track) {
  const fallback = fromPath(filePath, track);
  let file;
  try {
    file = File.createFromPath(filePath);
    const tag = file.tag;
    return {
      artist: tag.firstAlbumArtist || tag.firstPerformer || fallback.artist,
      trackartist: tag.firstPerformer || fallback.trackartist || tag.firstAlbumArtist || "",
      album: tag.album || fallback.album,
      year: tag.year || fallback.year,
      disc: tag.disc || fallback.disc,
      discCount: tag.discCount || 0,
      track: tag.track || fallback.track,
      title: tag.title || fallback.title,
    };
  } catch {
    return fallback;
  } finally {
    file?.dispose();
  }
}
