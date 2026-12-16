/*
 * MIT License
 *
 * Copyright (c) 2026  Yurii Yakubin (yurii.yakubin@gmail.com)
 *
 * Permission is granted to use, copy, modify, and distribute this software
 * under the MIT License. See LICENSE file for details.
 */

import fs from "node:fs";
import path from "node:path";

import { getPathString } from "@/utils/FileSystem";
import { SettingsStorage } from "@/utils/SettingsStorage";
import { Environment } from "@/utils/Environment";
import { Logger } from "@/utils/Logger";

const logger = Logger.create(import.meta.url);

/*
 * Copies a file or a directory with fs.promises.cp. Relative `src` and
 * `dest` are resolved against the step's binaryDir; `options` is passed
 * to fs.promises.cp as is.
 */
export default async function(config: any, environment: Environment, settings: SettingsStorage) {
  if (!config.src || !config.dest)
    throw new Error("Required src and dest fields for cp action");
  const binaryDir = getPathString(config.binaryDir);
  const src = path.resolve(binaryDir, getPathString(config.src));
  const dest = path.resolve(binaryDir, getPathString(config.dest));
  logger.info(`Copy ${src} to ${dest}`);
  await fs.promises.cp(src, dest, config.options);
}
