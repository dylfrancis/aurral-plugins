import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { destination, readTemplates } from "./lib/names.js";
import { claimQueue, enqueue, releaseQueue } from "./lib/queue.js";
import { readTags } from "./lib/tags.js";

const DEFAULT_WAIT_MINUTES = 30;
// Aurral gives a scheduled run 10 minutes.
const BUDGET_MS = 8.5 * 60_000;
const COPIED = "copied.json";
const COVERS = /^(cover|folder|front)\.(jpe?g|png|webp)$/i;
const AUDIO = /\.(flac|mp3|m4a|ogg|oga|opus|wav|aac|ape|wv|wma|aiff?)$/i;

const exists = (target) =>
  fs.stat(target).then(
    (stat) => stat,
    () => null,
  );
const inside = (folder, target) => {
  const relative = path.relative(folder, target);
  return relative !== "" && !relative.startsWith("..") && !path.isAbsolute(relative);
};
const signature = (stat) => `${stat.size}:${Math.trunc(stat.mtimeMs)}`;
const withoutExtension = (file) => file.slice(0, -path.extname(file).length);
const fileAt = (target) => fs.lstat(target).catch(() => null);
// Follows links in the folders that exist so far, so a link can't lead a move outside the root.
async function insideResolved(root, target) {
  for (let folder = path.dirname(target); ; folder = path.dirname(folder)) {
    const real = await fs.realpath(folder).catch(() => null);
    if (real) return real === root || inside(root, real);
    if (folder === path.dirname(folder)) return false;
  }
}

// A link would compare a file with itself, so both have to be real files.
async function sameBytes(first, second) {
  const [one, other] = await Promise.all([fileAt(first), fileAt(second)]);
  if (!one?.isFile() || !other?.isFile()) return false;
  const a = await fs.open(first);
  const b = await fs.open(second).catch(async (error) => {
    await a.close();
    throw error;
  });
  try {
    if ((await a.stat()).size !== (await b.stat()).size) return false;
    const left = Buffer.alloc(1 << 20);
    const right = Buffer.alloc(1 << 20);
    for (;;) {
      const [{ bytesRead }, other] = await Promise.all([a.read(left), b.read(right)]);
      if (bytesRead !== other.bytesRead) return false;
      if (bytesRead === 0) return true;
      if (!left.subarray(0, bytesRead).equals(right.subarray(0, bytesRead))) return false;
    }
  } finally {
    await Promise.all([a.close(), b.close()]);
  }
}

const copyNew = (from, to) => fs.copyFile(from, to, fs.constants.COPYFILE_EXCL);

async function readOptions({ settings = {}, libraryFolder }) {
  const folder = String(settings.folder ?? "").trim();
  if (!folder || !path.isAbsolute(folder)) throw new Error("Enter the full path of your folder.");
  const [mine, library] = await Promise.all([
    fs.realpath(folder).catch(() => null),
    fs.realpath(libraryFolder).catch(() => path.resolve(libraryFolder)),
  ]);
  if (!mine) throw new Error(`${folder} doesn't exist, or Aurral can't see it.`);
  if (mine === library || inside(library, mine) || inside(mine, library))
    throw new Error("Your folder can't be the Library folder, inside it, or around it.");
  const wait = Number(settings.wait);
  return {
    folder: mine,
    library,
    templates: readTemplates(settings),
    waitMs:
      (Number.isFinite(wait) && wait >= 0 && settings.wait !== "" && settings.wait != null
        ? wait
        : DEFAULT_WAIT_MINUTES) * 60_000,
    dryRun: settings.dryRun === true,
  };
}

// Flow files and Aurral's other working folders start with _ and stay where they are.
const organizable = (options, filePath) =>
  inside(options.library, filePath) &&
  !path.relative(options.library, filePath).startsWith("_") &&
  AUDIO.test(filePath);

async function loadCopied(dataFolder) {
  try {
    const copied = JSON.parse(await fs.readFile(path.join(dataFolder, COPIED), "utf8"));
    return Array.isArray(copied) ? copied : [];
  } catch {
    return [];
  }
}

const saveCopied = (dataFolder, copied) =>
  fs.writeFile(path.join(dataFolder, COPIED), JSON.stringify(copied));

async function copyFile(from, to) {
  const part = `${to}.${randomUUID()}.part`;
  try {
    await copyNew(from, part);
    const stat = await fs.stat(from);
    await fs.utimes(part, stat.atime, stat.mtime);
    await fs.rename(part, to);
  } finally {
    await fs.rm(part, { force: true });
  }
}

// Removes the folders the plugin emptied, up to the Library folder. A folder that still holds
// anything but the cover the plugin copied stays.
async function removeEmptied(folder, library, cover, coverCopy) {
  for (let current = folder; inside(library, current); current = path.dirname(current)) {
    const names = await fs.readdir(current).catch(() => null);
    if (!names) return;
    if (names.some((name) => name !== cover)) return;
    if (names.length && !(await sameBytes(path.join(current, cover), coverCopy).catch(() => false)))
      return;
    for (const name of names) await fs.rm(path.join(current, name));
    await fs.rmdir(current);
    cover = undefined;
  }
}

async function moveLyrics(from, to) {
  if (!(await exists(from))) return;
  try {
    await copyNew(from, to);
    await fs.rm(from);
  } catch {
    console.log(`${from} stays, because ${to} couldn't be written.`);
  }
}

// The second half of a move. Aurral has had a run's time to find the copy in your folder, so
// when the original goes, the Library plays the copy instead of downloading the track again.
async function removeOriginals(copied, options, started) {
  const kept = [];
  for (const entry of copied) {
    if (entry.at > started - 60_000) {
      kept.push(entry);
      continue;
    }
    const stays = (reason) => console.log(`${entry.from} stays in the Library folder: ${reason}`);
    const original = await fileAt(entry.from);
    if (!original?.isFile()) continue;
    if (
      !(await insideResolved(options.library, entry.from)) ||
      !(await insideResolved(options.folder, entry.to))
    ) {
      stays("the folders in the plugin's settings changed.");
      continue;
    }
    const copy = await fileAt(entry.to);
    if (!copy?.isFile() || signature(copy) !== entry.copySignature) {
      stays(`${entry.to} is gone or was changed.`);
      continue;
    }
    if (signature(original) !== entry.signature) {
      if (!entry.created) {
        stays(`it changed, and ${entry.to} was already in your folder.`);
        continue;
      }
      await fs.rm(entry.to);
      await copyFile(entry.from, entry.to);
      kept.push({
        ...entry,
        at: Date.now(),
        signature: signature(original),
        copySignature: signature(await fs.stat(entry.to)),
      });
      continue;
    }
    if (!(await sameBytes(entry.from, entry.to))) {
      stays(`${entry.to} doesn't match it.`);
      continue;
    }
    const folder = path.dirname(entry.from);
    await moveLyrics(`${withoutExtension(entry.from)}.lrc`, `${withoutExtension(entry.to)}.lrc`);
    await fs.rm(entry.from);
    await removeEmptied(
      folder,
      options.library,
      entry.cover,
      path.join(path.dirname(entry.to), entry.cover ?? ""),
    );
    console.log(`Moved ${path.relative(options.library, entry.from)} to ${entry.to}`);
  }
  return kept;
}

// Returns the cover's name once your folder holds the same picture, so cleanup can let it go.
async function copyCover(fromFolder, toFolder) {
  const cover = (await fs.readdir(fromFolder)).find((name) => COVERS.test(name));
  if (!cover) return undefined;
  const [from, to] = [path.join(fromFolder, cover), path.join(toFolder, cover)];
  if (!(await fs.readdir(toFolder)).some((name) => COVERS.test(name))) await copyNew(from, to);
  return (await exists(to)) && (await sameBytes(from, to)) ? cover : undefined;
}

// The first half of a move: copies each settled download into your folder under its new name.
async function copySettled(entries, copied, options, deadline) {
  const left = [];
  const pending = new Set(copied.map((entry) => entry.from));
  const albums = new Map();
  for (const entry of entries) {
    if (pending.has(entry.path) || !organizable(options, entry.path)) continue;
    if (!(await exists(entry.path))) continue;
    const folder = path.dirname(entry.path);
    const tags = readTags(entry.path, entry.track);
    albums.set(folder, [...(albums.get(folder) ?? []), { entry, tags }]);
  }
  for (const [folder, tracks] of albums) {
    const multiDisc = tracks.some(({ tags }) => tags.disc > 1 || tags.discCount > 1);
    for (const { entry, tags } of tracks) {
      if (Date.now() > deadline) {
        left.push(entry);
        continue;
      }
      const to = destination(
        options.folder,
        options.templates,
        tags,
        path.extname(entry.path).toLowerCase(),
        multiDisc,
      );
      if (!to || !inside(options.folder, to)) {
        console.log(`${entry.path} has no name to move to, so it stays.`);
        continue;
      }
      if (options.dryRun) {
        if (!entry.shown)
          console.log(`Would move ${path.relative(options.library, entry.path)} to ${to}`);
        left.push({ ...entry, shown: true });
        continue;
      }
      const original = await fileAt(entry.path);
      if (
        !original?.isFile() ||
        !(await insideResolved(options.library, entry.path)) ||
        !(await insideResolved(options.folder, to))
      ) {
        console.log(`${entry.path} stays, because a link leads outside the two folders.`);
        continue;
      }
      await fs.mkdir(path.dirname(to), { recursive: true });
      const taken = await fileAt(to);
      if (!taken) await copyFile(entry.path, to);
      else if (!taken.isFile() || !(await sameBytes(entry.path, to))) {
        console.log(`${to} already exists, so ${entry.path} stays in the Library folder.`);
        continue;
      }
      copied.push({
        from: entry.path,
        to,
        created: !taken,
        at: Date.now(),
        signature: signature(original),
        copySignature: signature(await fs.stat(to)),
        cover: await copyCover(folder, path.dirname(to)).catch(() => undefined),
      });
    }
  }
  return left;
}

export default {
  async test(input) {
    const options = await readOptions(input);
    await fs.access(options.folder, fs.constants.W_OK).catch(() => {
      throw new Error(`Aurral can't write to ${options.folder}. Check its permissions.`);
    });
    const example = destination(
      options.folder,
      options.templates,
      {
        artist: "Radiohead",
        trackartist: "Radiohead",
        album: "OK Computer",
        year: 1997,
        disc: 1,
        track: 2,
        title: "Paranoid Android",
      },
      ".flac",
      false,
    );
    return { message: `A track would go to ${example}` };
  },
  events: {
    async "download.finished"({ dataFolder, track }) {
      if (track?.path) await enqueue(dataFolder, track.path, track);
    },
  },
  async scheduled(input) {
    const started = Date.now();
    const options = await readOptions(input);
    const { dataFolder } = input;
    const claim = await claimQueue(dataFolder);
    let copied = await loadCopied(dataFolder);
    let waiting = claim.entries;
    try {
      if (!options.dryRun) copied = await removeOriginals(copied, options, started);
      const newest = new Map();
      for (const entry of claim.entries) {
        const folder = path.dirname(entry.path);
        newest.set(folder, Math.max(newest.get(folder) ?? 0, entry.at));
      }
      const settled = (entry) => newest.get(path.dirname(entry.path)) <= started - options.waitMs;
      const left = await copySettled(
        claim.entries.filter(settled),
        copied,
        options,
        started + BUDGET_MS,
      );
      waiting = [...claim.entries.filter((entry) => !settled(entry)), ...left];
    } finally {
      await saveCopied(dataFolder, copied);
      await releaseQueue(dataFolder, claim, waiting);
    }
  },
};
