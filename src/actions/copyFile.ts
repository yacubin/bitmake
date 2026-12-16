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
 * Copies one file with fs.promises.copyFile. Relative `src` and `dest`
 * are resolved against the step's binaryDir; `mode` is passed to
 * fs.promises.copyFile as is. The parent directory of `dest` is created.
 */
export default async function(config: any, environment: Environment, settings: SettingsStorage) {
  if (!config.src || !config.dest)
    throw new Error("Required src and dest fields for copyFile action");
  const binaryDir = getPathString(config.binaryDir);
  const src = path.resolve(binaryDir, getPathString(config.src));
  const dest = path.resolve(binaryDir, getPathString(config.dest));
  logger.info(`Copy file ${src} to ${dest}`);
  await fs.promises.mkdir(path.dirname(dest), { recursive: true });
  await fs.promises.copyFile(src, dest, config.mode);
}
