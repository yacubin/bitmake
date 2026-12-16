/*
 * MIT License
 *
 * Copyright (c) 2025  Yurii Yakubin (yurii.yakubin@gmail.com)
 *
 * Permission is granted to use, copy, modify, and distribute this software
 * under the MIT License. See LICENSE file for details.
 */

import { Locator } from "@/utils/Locator";

export interface CommandOptions {
  argv?: string[];
  env: {
    buildType?: string;
    config?: string | Record<string, unknown>;
    preset?: string;
    webui?: boolean;
  };
  handler: string;
  /* Set when the command line names a recipe target instead of a command. */
  target?: string;
  workDir: Locator;
};
