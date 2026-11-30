import path from "node:path";

export const DEFAULTS = {
  albumFolder: "{artist}/{album} ({year})",
  trackFile: "{track:00} {title}",
  multiDiscTrackFile: "{disc:00}-{track:00} {title}",
};
const FIELDS = ["artist", "album", "year", "disc", "track", "title", "trackartist"];
const TOKEN = /\{([a-z]+)(?::(0+))?\}/g;

export function readTemplates(settings = {}) {
  const templates = {};
  for (const [key, fallback] of Object.entries(DEFAULTS)) {
    const template = String(settings[key] ?? "").trim() || fallback;
    for (const [, field] of template.matchAll(TOKEN))
      if (!FIELDS.includes(field))
        throw new Error(
          `{${field}} isn't a field. Use ${FIELDS.map((name) => `{${name}}`).join(", ")}.`,
        );
    if (template.replace(TOKEN, "").match(/[{}]/))
      throw new Error(`"${template}" has a { or } that isn't part of a field.`);
    templates[key] = template;
  }
  if (!/\{(track|title)/.test(templates.trackFile + templates.multiDiscTrackFile))
    throw new Error("The track file needs {track} or {title}, or every track gets the same name.");
  return templates;
}

// Characters no file system this is likely to run on refuses, and no dots or spaces at the ends,
// which Windows shares drop.
const safe = (text) =>
  String(text)
    .replace(/[/\\:*?"<>|\u0000-\u001f]/g, "_")
    .trim();

// A field the file doesn't have leaves nothing behind: not its brackets, and not the dash or
// space that set it apart.
const tidy = (segment) =>
  segment
    .replace(/\(\s*\)|\[\s*\]/g, "")
    .replace(/\s{2,}/g, " ")
    .replace(/^[\s\-_.]+|[\s\-_.]+$/g, "");

function render(template, tags) {
  return template
    .split("/")
    .map((segment) =>
      tidy(
        segment.replace(TOKEN, (_, field, zeros) => {
          const value = tags[field];
          if (value == null || value === "" || value === 0) return "";
          return safe(zeros ? String(value).padStart(zeros.length, "0") : value);
        }),
      ),
    )
    .filter(Boolean);
}

export function destination(folder, templates, tags, extension, multiDisc) {
  const album = render(templates.albumFolder, tags);
  const track = render(multiDisc ? templates.multiDiscTrackFile : templates.trackFile, tags);
  if (!track.length) return null;
  const name = track.pop();
  return path.join(folder, ...album, ...track, `${name}${extension}`);
}
