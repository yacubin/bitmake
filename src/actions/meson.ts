/*
 * MIT License
 *
 * Copyright (c) 2026  Yurii Yakubin (yurii.yakubin@gmail.com)
 *
 * Permission is granted to use, copy, modify, and distribute this software
 * under the MIT License. See LICENSE file for details.
 */

import path from "node:path";

import { ensureBoolean } from "@/utils/StrictType";
import { getPathString, fileExists, saveIfDifferent } from "@/utils/FileSystem";
import { SettingsStorage } from "@/utils/SettingsStorage";
import { Environment } from "@/utils/Environment";
import { spawnAsync } from "@/utils/ChildProcess";
import { Args } from "@/utils/Args";

function formatValue(val: any): string {
  if (Array.isArray(val))
    return val.map(formatValue).join(",");
  return String(val);
}

function formatIniValue(val: any, key: string): string {
  if (Array.isArray(val))
    return `[${val.map((v) => formatIniValue(v, key)).join(", ")}]`;
  if (typeof val === "boolean" || typeof val === "number")
    return String(val);
  if (typeof val === "string")
    return `'${val.replace(/\\/g, "\\\\").replace(/'/g, "\\'")}'`;
  throw new Error(`Unsupported value for meson machine file key "${key}": ${JSON.stringify(val)}`);
}

function formatMachineFile(sections: Record<string, any>): string {
  const lines: string[] = [];
  for (const [section, entries] of Object.entries(sections)) {
    if (!entries || typeof entries !== "object" || Array.isArray(entries))
      throw new Error(`Meson machine file section "${section}" must be an object`);
    if (lines.length)
      lines.push("");
    lines.push(`[${section}]`);
    for (const [key, val] of Object.entries(entries)) {
      if (val === undefined || val === null)
        continue;
      lines.push(`${key} = ${formatIniValue(val, `${section}.${key}`)}`);
    }
  }
  lines.push("");
  return lines.join("\n");
}

// Objects are serialized into ${binaryDir}/.bitmake/<name>.ini and replaced by the file path.
async function resolveMachineFile(val: any, name: string, binaryDir: string): Promise<any> {
  if (!val || typeof val !== "object" || Array.isArray(val))
    return val;
  const filename = path.join(binaryDir, ".bitmake", `${name}.ini`);
  await saveIfDifferent(filename, formatMachineFile(val));
  return filename;
}

async function runMeson(args: string[], cwd: string, environment: Environment, step: string) {
  const res = await spawnAsync("meson", args, {
    cwd,
    env: environment,
    extra: {
      output: `meson-${step}.log`,
    },
  });
  if (res.status !== 0) {
    throw new Error(`meson ${args[0]} returned status ${res.status}`);
  }
}

export default async function(config: any, environment: Environment, settings: SettingsStorage) {
  const sourceDir = getPathString(config.sourceDir);
  const binaryDir = getPathString(config.binaryDir);
  let step = await settings.get("meson") || "setup";
  if (step === "setup") {
    const params = [ "setup" ];
    const variables: Record<string, any> = {};
    for (const [name,val] of Object.entries(config.variables || {})) {
      if (val !== undefined)
        variables[Args.toOptionName(name)] = val;
    }
    if (!Object.hasOwn(variables, "buildtype") && config.buildType) {
      params.push(`--buildtype=${String(config.buildType).toLowerCase()}`);
    }
    for (let [key,val] of Object.entries(variables)) {
      if (key === "cross-file")
        val = await resolveMachineFile(val, key, binaryDir);
      if (val === null)
        params.push(`--${key}`);
      else
        params.push(`--${key}=${formatValue(val)}`);
    }
    if (config.options) {
      for (const [key,val] of Object.entries(config.options)) {
        if (val !== undefined)
          params.push(`-D${key}=${formatValue(val)}`);
      }
    }
    if (await fileExists(path.join(binaryDir, "meson-private", "coredata.dat"))) {
      params.push("--reconfigure");
    }
    params.push(binaryDir, sourceDir);
    await runMeson(params, binaryDir, environment, step);
    step = "compile";
    await settings.set("meson", step);
  }
  if (step === "compile") {
    await runMeson([ "compile", "-C", binaryDir ], binaryDir, environment, step);
    step = "install";
    await settings.set("meson", step);
  }
  if (step === "install") {
    let runInstall = true;
    if (Object.hasOwn(config, "runInstall"))
      runInstall = ensureBoolean(config.runInstall);
    if (runInstall) {
      const args = [ "install", "-C", binaryDir ];
      if (config.destDir) {
        args.push(`--destdir=${config.destDir}`);
      }
      await runMeson(args, binaryDir, environment, step);
    }
    step = "done";
    await settings.set("meson", step);
  }
}
