/*
 * MIT License
 *
 * Copyright (c) 2025  Yurii Yakubin (yurii.yakubin@gmail.com)
 *
 * Permission is granted to use, copy, modify, and distribute this software
 * under the MIT License. See LICENSE file for details.
 */

/// <reference path="global.d.ts" />

import * as cxx from "@/cxx";
import { CMakeProcess, CTestProcess, ScriptModeOptions, getProjectInfo, CMakeCompressOptions } from "@/cmake";

import { spawnAsync } from "@/utils/ChildProcess";
import { Locator } from "@/utils/Locator";
import { requestGet, downloadFile } from "@/utils/HttpRequest";
import { Path } from "@/utils/Path";
import { FileSystem } from "@/utils/FileSystem";
import { runScript, runCommand } from "@/app/RunScript";

const cmake = {
  scriptMode: (scriptFile: string, variables: object, options?: ScriptModeOptions) => CMakeProcess.getInstance().scriptMode(scriptFile, variables, options),
  configure: (args: any) => CMakeProcess.getInstance().configure(args),
  build: (args: any) => CMakeProcess.getInstance().build(args),
  install: (args: any) => CMakeProcess.getInstance().install(args),
  extract: (args: any) => CMakeProcess.getInstance().extract(args),
  compress: (options: CMakeCompressOptions) => CMakeProcess.getInstance().compress(options),
  ctest: (args: any) => CTestProcess.getInstance().ctest(args),
  getProjectInfo,
};

const process = {
  spawn: spawnAsync,
};

const utils = {
  requestGet,
  downloadFile,
};

const fs = {
  glob: FileSystem.glob,
};

const run = runCommand;

export {
  cxx,
  cmake,
  process,
  utils,
  Locator,
  run,
  fs,
};

export default {
  cxx,
  cmake,
  process,
  utils,
  Locator,
  run,
  fs,

  path: Path, // Remove me
};

exports.cxx = cxx;
exports.cmake = cmake;
exports.process = process;
exports.utils = utils;
exports.Locator = Locator;
exports.fs = fs;

runScript();
