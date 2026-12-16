/*
 * MIT License
 *
 * Copyright (c) 2025-2026  Yurii Yakubin (yurii.yakubin@gmail.com)
 *
 * Permission is granted to use, copy, modify, and distribute this software
 * under the MIT License. See LICENSE file for details.
 */

import { SettingsStorage } from "@/utils/SettingsStorage";
import { Environment } from "@/utils/Environment";

import none from "@/actions/none";
import process from "@/actions/process";
import configure from "@/actions/configure";
import make from "@/actions/make";
import cmake from "@/actions/cmake";
import meson from "@/actions/meson";
import bitmake from "@/actions/bitmake";
import cp from "@/actions/cp";
import copyFile from "@/actions/copyFile";

interface ActionHandlers {
  [name: string]: (config: any, environment: Environment, settings: SettingsStorage) => Promise<void>;
}

export default <ActionHandlers> {
  none,
  process,
  configure,
  make,
  cmake,
  meson,
  bitmake,
  cp,
  copyFile,
};
