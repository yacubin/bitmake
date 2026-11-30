/*
 * MIT License
 *
 * Copyright (c) 2025-2026  Yurii Yakubin (yurii.yakubin@gmail.com)
 *
 * Permission is granted to use, copy, modify, and distribute this software
 * under the MIT License. See LICENSE file for details.
 */

import fs from "node:fs";
import type { Dirent, GlobOptions, GlobOptionsWithFileTypes, GlobOptionsWithoutFileTypes, MakeDirectoryOptions, ObjectEncodingOptions, PathLike, RmOptions, Stats } from "node:fs";
import path from "node:path";
import url from "node:url";

import { FILE_SCHEME, IMPORT_SCHEME, HTTP_SCHEME, HTTPS_SCHEME } from "@/utils/UrlScheme";
import { requireResolve } from "@/utils/Module";
import { Locator } from "@/utils/Locator";
import { Logger } from "@/utils/Logger";

const logger = Logger.create(import.meta.url);

export async function pathExists(path: string) {
  try {
    return !!(await fs.promises.stat(path));
  } catch {
    return false;
  }
}

export function pathExistsSync(path: string) {
  try {
    return !!fs.statSync(path);
  } catch {
    return false;
  }
}

export async function fileExists(file: fs.PathLike | Locator): Promise<boolean> {
  const path = (file instanceof Locator) ? file.toPath() : file;
  try {
    const stat = await fs.promises.stat(path);
    if (stat.isFile())
      return true;
    logger.warn(`Mode ${stat.mode} for ${file} is not a file`);
  } catch { }
  return false;
}

export function fileExistsSync(path: string) {
  try {
    return fs.statSync(path).isFile();
  } catch {
    return false;
  } 
}

export async function directoryExists(file: fs.PathLike | Locator): Promise<boolean> {
  const path = (file instanceof Locator) ? file.toPath() : file;
  try {
    const stat = await fs.promises.stat(path);
    if (stat.isDirectory())
      return true;
    logger.warn(`Mode ${stat.mode} for ${file} is not a directory`);
  } catch { }
  return false;
}

export function directoryExistsSync(path: string) {
  try {
   return fs.statSync(path).isDirectory();
  } catch {
    return false;
  }
}

export function extname(fullpath: string, options: any) {
  if (options?.longest) {
    const filename = path.basename(fullpath);
    const index = filename.indexOf('.');
    return index != -1 ? filename.substring(index) : '';
  }

  return path.extname(fullpath);
}

export async function fileList(dirname: string, options: any): Promise<Array<string>> {
  const list = new Array<string>;
  if (await directoryExists(dirname)) {
    for (const iter of await fs.promises.readdir(dirname)) {
      const filepath = path.resolve(dirname, iter);
      const stat = await fs.promises.stat(filepath);
      if (stat.isFile()) {
        list.push(options.relative ? path.relative(options.relative, filepath) : filepath);
      }
      else if (options.recursive && stat.isDirectory()) {
        for (const fname of await fileList(filepath, options))
          list.push(fname);
      }
    }
  }
  return list;
}

export async function saveIfDifferent(filename: string, content: string) {
  if (await fileExists(filename)) {
    const oldContent = await fs.promises.readFile(filename, { encoding: "utf8" });
    if (content == oldContent)
      return false;
  }

  await fs.promises.mkdir(path.dirname(filename), { recursive: true });
  await fs.promises.writeFile(filename, content, { encoding: "utf8" });

  return true;
}

export function getPathString(str: string) {
  if (str.startsWith(IMPORT_SCHEME))
    str = requireResolve(str.slice(IMPORT_SCHEME.length));
  if (str.startsWith(FILE_SCHEME))
    return url.fileURLToPath(str);
  return str;
}

export function isURL(str: string) {
  try {
    new URL(str);
    return true;
  } catch {
    return false;
  }
}

export function getURLString(str: string) {
  if (str.startsWith(IMPORT_SCHEME))
    return requireResolve(str.slice(IMPORT_SCHEME.length));
  if (isURL(str))
    return url.fileURLToPath(str);
  return str;
}

export function resolveURLString(str: string) {
  if (str.startsWith(IMPORT_SCHEME))
    return requireResolve(str.slice(IMPORT_SCHEME.length));
  return isURL(str) ? str : url.pathToFileURL(str);
}

export async function fetchBuffer(str: string): Promise<Buffer> {
  if (str.startsWith(HTTP_SCHEME) || str.startsWith(HTTPS_SCHEME)) {
    const response = await fetch(str);
    if (!response.ok)
      throw new Error(`Failed to fetch '${str}': ${response.status} ${response.statusText}`);
    return Buffer.from(await response.arrayBuffer());
  }
  return await fs.promises.readFile(getURLString(str));
}

export async function saveAsJSON(filename: string, value: any, options?: { pretty: boolean }) {
  const content = JSON.stringify(value, null, options && options.pretty ? 2 : 0);
  await fs.promises.mkdir(path.dirname(filename), { recursive: true });
  await fs.promises.writeFile(filename, content, { encoding: "utf8" });
}

// ---------------------------------------------------------------------------
// glob fallback for Node.js versions without fs.promises.glob (< 22)
// ---------------------------------------------------------------------------

const GLOBSTAR = Symbol("globstar");
type GlobSegment = string | RegExp | typeof GLOBSTAR;

const GLOB_IS_WINDOWS = process.platform === "win32";
const GLOB_NOCASE = GLOB_IS_WINDOWS || process.platform === "darwin";

function escapeRegExp(str: string) {
  return str.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
}

function splitBraceBody(body: string): string[] | null {
  const parts: string[] = [];
  let depth = 0, start = 0;
  for (let i = 0; i < body.length; i++) {
    const c = body[i];
    if (c === "\\" && !GLOB_IS_WINDOWS) { i++; continue; }
    if (c === "{") depth++;
    else if (c === "}") depth--;
    else if (c === "," && depth === 0) {
      parts.push(body.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(body.slice(start));
  if (parts.length > 1)
    return parts;

  const numeric = /^(-?\d+)\.\.(-?\d+)$/.exec(body);
  if (numeric) {
    const from = parseInt(numeric[1]), to = parseInt(numeric[2]);
    const step = from <= to ? 1 : -1;
    const list: string[] = [];
    for (let n = from; n !== to + step; n += step)
      list.push(String(n));
    return list;
  }

  const alpha = /^([a-zA-Z])\.\.([a-zA-Z])$/.exec(body);
  if (alpha) {
    const from = alpha[1].charCodeAt(0), to = alpha[2].charCodeAt(0);
    const step = from <= to ? 1 : -1;
    const list: string[] = [];
    for (let n = from; n !== to + step; n += step)
      list.push(String.fromCharCode(n));
    return list;
  }

  return null;
}

function expandBraces(pattern: string): string[] {
  let depth = 0, start = -1;
  for (let i = 0; i < pattern.length; i++) {
    const c = pattern[i];
    if (c === "\\" && !GLOB_IS_WINDOWS) { i++; continue; }
    if (c === "{") {
      if (depth++ === 0)
        start = i;
    } else if (c === "}" && depth > 0 && --depth === 0) {
      const prefix = pattern.slice(0, start);
      const body = pattern.slice(start + 1, i);
      const suffixes = expandBraces(pattern.slice(i + 1));
      const alternatives = splitBraceBody(body);
      const bodies = alternatives
        ? alternatives.flatMap(expandBraces)
        : expandBraces(body).map((b) => `{${b}}`);
      return bodies.flatMap((b) => suffixes.map((s) => prefix + b + s));
    }
  }
  return [pattern];
}

function compileGlobSegment(seg: string): GlobSegment {
  if (seg === "**")
    return GLOBSTAR;

  let re = "", literal = "", magic = false;
  for (let i = 0; i < seg.length; i++) {
    const c = seg[i];
    if (c === "\\" && !GLOB_IS_WINDOWS && i + 1 < seg.length) {
      literal += seg[++i];
      re += escapeRegExp(seg[i]);
    } else if (c === "*") {
      magic = true;
      re += "[^/]*";
      while (seg[i + 1] === "*")
        i++;
    } else if (c === "?") {
      magic = true;
      re += "[^/]";
    } else if (c === "[") {
      let j = i + 1;
      if (seg[j] === "!" || seg[j] === "^") j++;
      if (seg[j] === "]") j++;
      const end = seg.indexOf("]", j);
      if (end < 0) {
        literal += c;
        re += "\\[";
        continue;
      }
      magic = true;
      let body = seg.slice(i + 1, end);
      const negate = body[0] === "!" || body[0] === "^";
      if (negate)
        body = body.slice(1);
      body = GLOB_IS_WINDOWS ? body.replace(/\\/g, "\\\\") : body;
      body = body.replace(/^\]/, "\\]");
      re += `[${negate ? "^" : ""}${body}]`;
      i = end;
    } else {
      literal += c;
      re += escapeRegExp(c);
    }
  }

  if (!magic)
    return literal;

  // Wildcards never match a leading dot unless the pattern starts with one.
  const dot = seg.startsWith(".") ? "" : "(?!\\.)";
  return new RegExp(`^${dot}${re}$`, GLOB_NOCASE ? "i" : "");
}

interface CompiledGlob {
  root: string;               // "" for relative patterns, filesystem root otherwise
  segments: GlobSegment[];
  dirOnly: boolean;           // pattern ends with a separator
}

function compileGlob(pattern: string): CompiledGlob {
  let root = "";
  if (path.isAbsolute(pattern)) {
    root = path.parse(pattern).root;
    pattern = pattern.slice(root.length);
  }

  const parts = pattern.split(GLOB_IS_WINDOWS ? /[\\/]/ : "/");
  const dirOnly = parts.length > 1 && parts[parts.length - 1] === "";
  const segments: GlobSegment[] = [];
  for (const part of parts) {
    if (part === "" || part === ".")
      continue;
    // Collapse consecutive globstars, they are equivalent to a single one.
    const seg = compileGlobSegment(part);
    if (seg === GLOBSTAR && segments[segments.length - 1] === GLOBSTAR)
      continue;
    segments.push(seg);
  }
  return { root, segments, dirOnly };
}

function segmentMatches(seg: string | RegExp, name: string) {
  if (typeof seg === "string")
    return GLOB_NOCASE ? seg.toLowerCase() === name.toLowerCase() : seg === name;
  return name !== "." && name !== ".." && seg.test(name);
}

function globMatchParts(segments: GlobSegment[], parts: string[], si = 0, pi = 0): boolean {
  for (; si < segments.length; si++, pi++) {
    const seg = segments[si];
    if (seg === GLOBSTAR) {
      for (let k = pi; k <= parts.length; k++) {
        if (globMatchParts(segments, parts, si + 1, k))
          return true;
        if (k < parts.length && parts[k].startsWith("."))
          return false;
      }
      return false;
    }
    if (pi >= parts.length || !segmentMatches(seg, parts[pi]))
      return false;
  }
  return pi === parts.length;
}

function globMatchPath(glob: CompiledGlob, file: string) {
  if (glob.root) {
    if (!path.isAbsolute(file))
      return false;
    const root = path.parse(file).root;
    if (GLOB_NOCASE ? root.toLowerCase() !== glob.root.toLowerCase() : root !== glob.root)
      return false;
    file = file.slice(root.length);
  }
  const parts = file.split(path.sep).filter((p) => p !== "" && p !== ".");
  return globMatchParts(glob.segments, parts);
}

async function readdirSafe(dir: string): Promise<fs.Dirent[]> {
  try {
    return await fs.promises.readdir(dir, { withFileTypes: true });
  } catch {
    return [];
  }
}

async function lstatSafe(file: string): Promise<fs.Stats | undefined> {
  try {
    return await fs.promises.lstat(file);
  } catch {
    return undefined;
  }
}

async function statSafe(file: string): Promise<fs.Stats | undefined> {
  try {
    return await fs.promises.stat(file);
  } catch {
    return undefined;
  }
}

async function direntFor(file: string): Promise<fs.Dirent | undefined> {
  const name = path.basename(file);
  return (await readdirSafe(path.dirname(file))).find((e) => e.name === name);
}

async function* globFallback(
  pattern: string | readonly string[],
  options: fs.GlobOptions = {},
): AsyncGenerator<string | fs.Dirent> {
  const cwd = options.cwd instanceof URL
    ? url.fileURLToPath(options.cwd)
    : path.resolve((options.cwd as string | undefined) ?? process.cwd());
  const withFileTypes = !!options.withFileTypes;
  const excludeFn = typeof options.exclude === "function"
    ? options.exclude as (file: string | fs.Dirent) => boolean
    : undefined;
  const excludeGlobs = Array.isArray(options.exclude)
    ? (options.exclude as readonly string[]).flatMap(expandBraces).map(compileGlob)
    : [];

  const isExcluded = async (abs: string, rel: string, dirent?: fs.Dirent) => {
    if (excludeFn) {
      if (withFileTypes) {
        dirent ??= await direntFor(abs);
        if (dirent && excludeFn(dirent))
          return true;
      } else if (excludeFn(path.basename(rel)) || excludeFn(rel)) {
        return true;
      }
    }
    return excludeGlobs.some((g) => globMatchPath(g, g.root ? abs : rel));
  };

  const seen = new Set<string>();
  const patterns = (typeof pattern === "string" ? [pattern] : pattern).flatMap(expandBraces);

  for (const compiled of patterns.map(compileGlob)) {
    const { segments, dirOnly } = compiled;
    const last = segments[segments.length - 1];
    if (segments.length === 0 || last === "." || last === "..")
      continue;

    // Symlinks are followed only while the path is a literal prefix of the pattern.
    async function* walk(i: number, abs: string, rel: string, dirent?: fs.Dirent, follow = true): AsyncGenerator<string | fs.Dirent> {
      if (i === segments.length) {
        const key = rel || ".";
        if (seen.has(key))
          return;
        if (dirOnly) {
          const isDir = follow
            ? (await statSafe(abs))?.isDirectory()
            : dirent ? dirent.isDirectory() : (await lstatSafe(abs))?.isDirectory();
          if (!isDir)
            return;
        }
        if (withFileTypes) {
          dirent ??= await direntFor(abs);
          if (!dirent)
            return;
        }
        seen.add(key);
        yield withFileTypes ? dirent! : key;
        return;
      }

      const seg = segments[i];
      const isLast = i === segments.length - 1;

      if (seg === GLOBSTAR) {
        // Zero directories.
        yield* walk(i + 1, abs, rel, dirent, false);
        // One or more path segments. Dot-entries are never matched and
        // symlinked directories are not traversed.
        for (const entry of await readdirSafe(abs)) {
          if (entry.name.startsWith("."))
            continue;
          const isDir = entry.isDirectory();
          if (!isLast && !isDir)
            continue;
          const childAbs = path.join(abs, entry.name);
          const childRel = path.join(rel, entry.name);
          if (await isExcluded(childAbs, childRel, entry))
            continue;
          if (isDir)
            yield* walk(i, childAbs, childRel, entry, false);
          else
            yield* walk(i + 1, childAbs, childRel, entry, false);
        }
        return;
      }

      if (typeof seg === "string") {
        const childAbs = path.join(abs, seg);
        const childRel = rel ? path.join(rel, seg) : seg === ".." ? seg : path.normalize(seg);
        if (seg !== "..") {
          const stat = isLast || !follow ? await lstatSafe(childAbs) : await statSafe(childAbs);
          if (!stat || (!isLast && !stat.isDirectory()))
            return;
        }
        if (await isExcluded(childAbs, childRel))
          return;
        yield* walk(i + 1, childAbs, childRel, undefined, follow);
        return;
      }

      for (const entry of await readdirSafe(abs)) {
        if (!segmentMatches(seg, entry.name))
          continue;
        if (!isLast && !entry.isDirectory())
          continue;
        const childAbs = path.join(abs, entry.name);
        const childRel = path.join(rel, entry.name);
        if (await isExcluded(childAbs, childRel, entry))
          continue;
        yield* walk(i + 1, childAbs, childRel, entry, false);
      }
    }

    if (compiled.root)
      yield* walk(0, compiled.root, compiled.root);
    else
      yield* walk(0, cwd, "");
  }
}

export namespace FileSystem {

/**
 * Same as `fs.promises.glob`. Delegates to the native implementation when
 * available (Node.js >= 22) and falls back to an internal one otherwise.
 */
export function glob(pattern: string | readonly string[]): NodeJS.AsyncIterator<string>;
export function glob(pattern: string | readonly string[], options: GlobOptionsWithFileTypes): NodeJS.AsyncIterator<Dirent>;
export function glob(pattern: string | readonly string[], options: GlobOptionsWithoutFileTypes): NodeJS.AsyncIterator<string>;
export function glob(pattern: string | readonly string[], options: GlobOptions): NodeJS.AsyncIterator<Dirent | string>;
export function glob(pattern: string | readonly string[], options?: GlobOptions | GlobOptionsWithFileTypes | GlobOptionsWithoutFileTypes): NodeJS.AsyncIterator<Dirent | string> {
  const opts = (options ?? {}) as GlobOptions;
  if (typeof fs.promises.glob === "function")
    return fs.promises.glob(pattern, opts);
  return globFallback(pattern, opts) as NodeJS.AsyncIterator<Dirent | string>;
}

export function rm(path: PathLike | Locator, options?: RmOptions): Promise<void> {
  logger.info(`rm -f${options?.recursive ? "r" : ""} ${path}`);
  if (path instanceof Locator)
    path = path.toPath();
  return fs.promises.rm(path, options);
}

export function mkdir(path: PathLike | Locator, options: MakeDirectoryOptions): Promise<string | undefined> {
  logger.info(`mkdir ${options?.recursive ? "-p " : ""}${path}`);
  if (path instanceof Locator)
    path = path.toPath();
  return fs.promises.mkdir(path, options); 
}

export function rename(oldPath: PathLike, newPath: PathLike): Promise<void> {
  logger.info(`mv ${oldPath} ${newPath}`);
  if (oldPath instanceof Locator)
    oldPath = oldPath.toPath();
  if (newPath instanceof Locator)
    newPath = newPath.toPath();
  return fs.promises.rename(oldPath, newPath);
}

export function readdir(path: PathLike | Locator, options?: ObjectEncodingOptions | BufferEncoding | null): Promise<string[]> {
  if (path instanceof Locator)
    path = path.toPath();
  return fs.promises.readdir(path, options);
}

export function writeFile(file: PathLike | Locator, data: | string | NodeJS.ArrayBufferView, options?: ObjectEncodingOptions | BufferEncoding | null): Promise<void> {
  logger.info(`echo [Buffer object] > ${file}`);
  if (file instanceof Locator)
    file = file.toPath();
  return fs.promises.writeFile(file, data, options);
}

export function stat(path: PathLike | Locator): Promise<Stats> {
  if (path instanceof Locator)
    path = path.toPath();
  return fs.promises.stat(path);
}

} // namespace FileSystem
