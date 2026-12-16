/*
 * MIT License
 *
 * Copyright (c) 2025-2026  Yurii Yakubin (yurii.yakubin@gmail.com)
 *
 * Permission is granted to use, copy, modify, and distribute this software
 * under the MIT License. See LICENSE file for details.
 */

import fs from "node:fs";
import crypto from "node:crypto";

import { CMakeProcess } from "@/cmake";
import { Path } from "@/utils/Path";
import { makePatch } from "@/utils/MakePatch";
import { saveIfDifferent, directoryExists, fileExists, FileSystem } from "@/utils/FileSystem";
import { SettingsStorage } from "@/utils/SettingsStorage";
import { arrayWrapper, assignObject } from "@/utils/Primitives";
import { USER_CONFIG, BUILD_SETTINGS_FILE, REQUEST_ATTEMPTS } from "@/Constants";
import { DEBUG_BUILD_TYPE, RELEASE_BUILD_TYPE } from "@/core/Types";
import { IMPORT_SCHEME } from "@/utils/UrlScheme";
import { requireResolve } from "@/utils/Module";
import { downloadFile } from "@/utils/HttpRequest";
import { CommandOptions } from "@/core/CommandOptions";
import { Logger } from "@/utils/Logger";
import { loadJSValue } from "@/utils/JSValue";
import { importModule } from "@/utils/Module";
import { Locator } from "@/utils/Locator";
import { deepCopy } from "@/utils/Primitives";

import actions from "@/actions";

const logger = Logger.create(import.meta.url);

interface IGeneralConfig {
  workDir: Locator;
  buildType: string;
  config?: string | Record<string, unknown>;
  argv?: string[];
  target?: string;
};

interface BmkNode {
  name: string;
  root: BmkRoot;
  originConfig: any;
  workConfig: any;
};

class BmkRoot {
  private _children = new Map<string, BmkNode>;
  private _buildType: string;
  private _sourceRoot: Locator;
  private _binaryRoot: Locator;

  public constructor(buildType: string, sourceRoot: Locator, binaryRoot: Locator) {
    this._buildType = buildType;
    this._sourceRoot = sourceRoot;
    this._binaryRoot = binaryRoot;
  }

  public static create(buildType: string, sourceRoot: Locator, binaryRoot: Locator, config: any): BmkRoot {
    const root = new BmkRoot(buildType, sourceRoot, binaryRoot);

    for (const [name, originConfig] of Object.entries(config) as any) {
      const workConfig = deepCopy(originConfig);
      root._children.set(name, { name, root, originConfig, workConfig });
    }

    return root;
  }

  public get buildType(): string {
    return this._buildType;
  }

  public get sourceRoot(): Locator {
    return this._sourceRoot;
  }

  public get binaryRoot(): Locator {
    return this._binaryRoot;
  }

  public getNode(name: string) {
    return this._children.get(name);
  }

  public hasNode(name: string) {
    return this._children.has(name);
  }

  public nodeEntries() {
    return this._children.entries();
  }

  public rebaseNodes() {
    const baseConfig: any = {};
    const otherConfig: any = {};

    for (const [key, entry] of this._children) {
      (entry.workConfig.base ? otherConfig : baseConfig)[key] = entry.workConfig;
    }

    while (true) {
      const keys = Object.keys(otherConfig);
      if (keys.length == 0)
        break;
      const doneKeys = [];
      for (const key of keys) {
        const otherIter = otherConfig[key];
        const baseList = [];
        for (const iter of arrayWrapper(otherIter.base)) {
          const baseEntry = baseConfig[iter];
          if (!baseEntry) {
            baseList.length = 0;
            break;
          }
          baseList.push(baseEntry);
        }
        if (baseList.length) {
          baseList.push(otherIter);
          let newEntry = {};
          for (const iter of baseList) {
            assignObject(newEntry, iter);
          }
          baseConfig[key] = newEntry;
          doneKeys.push(key);
        }
      }
      if (doneKeys.length == 0) {
        for (const key of keys)
          throw `Can't set base config for "${key}`;
      }
      for (const key of doneKeys) {
        delete baseConfig[key].base;
        delete otherConfig[key];
      }
    }

    for (const [name, config] of Object.entries(baseConfig)) {
      const entry = this._children.get(name) as BmkNode;
      entry.workConfig = config;
    }
  }
};

function mergeEnvironment(...args: any) {
  const environment: any = {};
  for (const env of args) {
    const list: any = Object.entries(env || {});
    while (list.length) {
      let [key,val] = list.pop();
      let delimiter;
      let joinAfter = true;
      switch (key) {
      case "Path":
      case "PATH":
        delimiter = Path.delimiter;
        joinAfter = false;
        break;
      case "CFLAGS":
      case "CXXFLAGS":
      case "LDFLAGS":
        delimiter = " ";
        break;
      }
      if (typeof val === 'number')
        val = val.toString();
      else if (Array.isArray(val))
        val = val.join(delimiter);
      if (!delimiter || !environment[key])
        environment[key] = val;
      else if (joinAfter)
        environment[key] = val + delimiter + environment[key];
      else
        environment[key] = environment[key] + delimiter + val;
    }
  }
  return environment;
}

interface Environment {
  [name: string]: boolean | number | string | string[];
};

async function resolveEnvironment(environment: Environment | string): Promise<Environment> {
  if (typeof environment !== "string")
    return environment;

  const envFile = Locator.create(environment);
  return loadJSValue(envFile);
}

function resolveStringWithVariable(val: string, parentConfigs: any[]) {
  return val.replace(/\$\{([^}]+)\}/g, (match: string, value: string) => {
    let sel;
    for (const name of value.split(".")) {
      if (sel === undefined) {
        for (const iter of parentConfigs) {
          if (iter.hasOwnProperty(name)) {
            sel = iter[name];
            break;
          }
        }
        if (sel === undefined) {
          try {
            const mainFile = requireResolve(name);
            if (mainFile) {
              sel = { mainFile, mainDir: Path.dirname(mainFile), };
            }
         } catch(e) {}
        }
        if (sel === undefined)
          break;
      }
      else if (sel.hasOwnProperty(name)) {
        sel = sel[name];
      }
      else {
        sel = undefined;
        break;
      }
    }
    if (sel === undefined)
      throw new Error(`The ${value} variable does not exist"`);
    return sel;
  });
}

function resolveConfigStringsImpl(config: any, parentConfigs: any[]) {
  let count = 0;
  parentConfigs = [ config, ...parentConfigs ];
  for (const [key, val] of Object.entries(config)) {
    if (val && typeof val === "object")
      count += resolveConfigStringsImpl(val, parentConfigs);
    else if (typeof val === "string") {
      const v = resolveStringWithVariable(val, parentConfigs);
      if (val !== v) {
        config[key] = v;
        count++;
      }
    }
  }
  return count;
}

function resolveConfigStrings(config: any, parentConfigs: any[]) {
  while (resolveConfigStringsImpl(config, parentConfigs) != 0)
    /* */;
}

function makeBuildConfig(bmkRoot: BmkRoot) {
  const sourceRootNode = bmkRoot.getNode("sourceRoot");
  if (sourceRootNode) {
    throw new Error(`Variable "sourceRoot" cannot be changed to "${sourceRootNode}"`);
  }

  bmkRoot.rebaseNodes();

  const rootConfig: any = {};
  for (const [name, entry] of bmkRoot.nodeEntries()) {
    rootConfig[name] = entry.workConfig;
  }

  rootConfig.buildType = rootConfig.buildType || bmkRoot.buildType;
  rootConfig.sourceRoot = rootConfig.sourceRoot || bmkRoot.sourceRoot.toPath();
  rootConfig.binaryRoot = rootConfig.binaryRoot || bmkRoot.binaryRoot.toPath();

  for (const [key, entry] of Object.entries(rootConfig) as any) {
    if (entry && typeof entry === "object" && entry.action) {
      entry.buildType = entry.buildType || rootConfig.buildType;
      const folder = key.replace(":", Path.sep);
      const workDir = Path.join(rootConfig.binaryRoot, folder);
      if (entry.sourceUrl) {
        if (typeof entry.sourceUrl === "string" && entry.sourceUrl.startsWith(IMPORT_SCHEME)) {
          const filename = requireResolve(entry.sourceUrl.slice(IMPORT_SCHEME.length));
          entry.sourceDir = Path.dirname(filename);
        }
        else {
          entry.bitmakeDir = entry.bitmakeDir || Path.join(rootConfig.binaryRoot, ".bitmake");
          entry.extractDir = entry.extractDir || Path.join(workDir, "src");
          if (!entry.sourceDir)
            entry.sourceDir = entry.extractDir;
          else if (!Path.isAbsolute(entry.sourceDir))
            entry.sourceDir = Path.join(entry.extractDir, entry.sourceDir);
        }
      }
      else if (!entry.sourceDir) {
        throw new Error(`Missing sourceDir for ${key} action"`);
      }
      if (entry.binaryDir === null)
        entry.binaryDir = entry.sourceDir;
      else if (entry.binaryDir === undefined)
        entry.binaryDir = Path.join(workDir, "bin");
    }
  }

  resolveConfigStrings(rootConfig, []);
  return rootConfig;
}

class BuildContext {
  private _gconfig: IGeneralConfig;
  private _buildTreeConfig: any = {};
  private _workDir: Locator;
  private _config?: string | Record<string, unknown>;
  private _argv?: string[];
  private _target?: string;

  constructor(gconfig: IGeneralConfig) {
    this._gconfig = gconfig;
    this._workDir = gconfig.workDir;
    this._config = gconfig.config;
    this._argv = gconfig.argv;
    this._target = gconfig.target;
  }

  public get gconfig() {
    return this._gconfig;
  }

  async doExtractArchive(environment: Environment, config: any) {
    if (!config.sourceUrl)
      throw new Error("Unknown sourceUrl");
    if (!config.bitmakeDir)
      throw new Error("Unknown bitmakeDir");
    if (!config.extractDir)
      throw new Error("Unknown extractDir");

    if (!await directoryExists(config.bitmakeDir)) {
      await FileSystem.mkdir(config.bitmakeDir, { recursive: true });
    }

    /*
     * sourceUrl is a URL, an array of alternative URLs (mirrors), or an object
     * mapping subdirectories to either of those.
     */
    const toUrlList = (value: any): string[] => {
      const urls = Array.isArray(value) ? value : [value];
      if (urls.length === 0 || !urls.every((url) => typeof url === "string"))
        throw new Error(`Invalid sourceUrl ${JSON.stringify(value)}`);
      return urls;
    };
    const items: any[] = [];
    if (typeof config.sourceUrl === "string" || Array.isArray(config.sourceUrl))
      items.push({ extractDir: config.extractDir, sourceUrls: toUrlList(config.sourceUrl), extractMtime: 0});
    else {
      for (const [pathName, sourceUrl] of Object.entries(config.sourceUrl))
        items.push({ extractDir: Path.join(config.extractDir, pathName), sourceUrls: toUrlList(sourceUrl), extractMtime: 0});
    }

    const archiveOf = (sourceUrl: string) => {
      const arcName = Path.basename((new URL(sourceUrl)).pathname);
      const arcHash = crypto.createHash("md5").update(sourceUrl).digest("hex");
      const arcDir = Path.join(config.bitmakeDir, arcHash);
      return { sourceUrl, arcName, arcHash, arcDir, arcFile: Path.join(arcDir, arcName) };
    };

    for (const iter of items) {
      // An archive downloaded earlier from any of the mirrors is used first.
      let archive: any;
      let arcMtime = 0;
      for (const sourceUrl of iter.sourceUrls) {
        const candidate = archiveOf(sourceUrl);
        try { arcMtime = (await FileSystem.stat(candidate.arcFile)).mtimeMs; } catch (_e) {}
        if (arcMtime) {
          archive = candidate;
          break;
        }
      }

      // Otherwise the mirrors are tried in order until one download succeeds.
      const errors: string[] = [];
      for (let i = 0; !archive && i < iter.sourceUrls.length; ++i) {
        const candidate = archiveOf(iter.sourceUrls[i]);
        if (!await directoryExists(candidate.arcDir))
          await FileSystem.mkdir(candidate.arcDir, { recursive: true });
        logger.notice("Downloading:", candidate.sourceUrl); // ? wget url
        const tmpFile = candidate.arcFile + ".tmp";
        try {
          await downloadFile(candidate.sourceUrl, tmpFile, { attempts: REQUEST_ATTEMPTS });
        } catch (e) {
          await FileSystem.rm(tmpFile, { force: true });
          errors.push(`${candidate.sourceUrl}: ${e}`);
          if (i + 1 < iter.sourceUrls.length)
            logger.notice(`Download failed, trying next URL: ${candidate.sourceUrl}: ${e}`);
          continue;
        }
        await FileSystem.rename(tmpFile, candidate.arcFile);
        arcMtime = (await FileSystem.stat(candidate.arcFile)).mtimeMs;
        archive = candidate;
      }
      if (!archive)
        throw new Error(`Failed to download ${iter.extractDir} from any URL:\n  ${errors.join("\n  ")}`);

      const { arcName, arcHash, arcFile } = archive;
      iter.sourceUrl = archive.sourceUrl;

      const extractHash = crypto.createHash("md5").update(iter.extractDir).digest("hex");
      const extractHashDir = Path.join(config.bitmakeDir, extractHash);
      const extractStamp = Path.join(extractHashDir, arcHash + ".txt");

      if (!await directoryExists(extractHashDir))
        await FileSystem.mkdir(extractHashDir, { recursive: true });

      let extractMtime = 0;
      try { extractMtime = (await FileSystem.stat(extractStamp)).mtimeMs; } catch (_e) {}

      if (!await directoryExists(iter.extractDir) || arcMtime > extractMtime) {
        const tempDir = await fs.promises.mkdtemp(Path.join(extractHashDir, arcName + '.'));
        let contentDir = Path.join(tempDir, "content");

      if (!await directoryExists(contentDir))
        await FileSystem.mkdir(contentDir, { recursive: true });

        await CMakeProcess.getInstance().extract({
          environment,
          filename: arcFile,
          workDir: contentDir,
          logFile:  Path.join(tempDir, "extract.log"),
        });

        const extractList = await FileSystem.readdir(contentDir);
        if (extractList.length === 1) {
          contentDir = Path.resolve(contentDir, extractList[0]);
          if (!await directoryExists(contentDir)) {
            await FileSystem.rm(contentDir, { recursive: true });
            throw new Error(`Support only directory for archive`);
          }
        }

        if (await directoryExists(iter.extractDir)) {
          // TODO: Marge extractDir with output
          await FileSystem.rm(iter.extractDir, { recursive: true });
        }
        else {
          const parentDir = Path.dirname(iter.extractDir);
          if (!await directoryExists(parentDir)) {
            await FileSystem.mkdir(parentDir, { recursive: true }); 
          }
        }

        await FileSystem.rename(contentDir, iter.extractDir);
        await FileSystem.writeFile(extractStamp, iter.sourceUrl);
        extractMtime = (await FileSystem.stat(extractStamp)).mtimeMs;
      }
      iter.extractMtime = extractMtime;
    }

    if (config.patchDir) {
      const extractHash = crypto.createHash("md5").update(config.extractDir).digest("hex");
      const extractHashDir = Path.join(config.bitmakeDir, extractHash);

      if (!await directoryExists(extractHashDir))
        await FileSystem.mkdir(extractHashDir, { recursive: true });

      const patchHash = crypto.createHash("md5").update(config.patchDir).digest("hex");
      const patchStamp = Path.join(extractHashDir, patchHash + ".txt");
      let patchMtime = 0;
      try { patchMtime = (await FileSystem.stat(patchStamp)).mtimeMs; } catch (_e) {}
      for (const iter of items) {
        if (iter.extractMtime > patchMtime) {
          await makePatch(config.patchDir, config.extractDir);
          await FileSystem.writeFile(patchStamp, config.patchDir);
          break;
        }
      }
    }
  }

  /*
   * The config a step of `config` runs with: the target's own fields, less
   * its actions, plus the step's. A step is an object (with its own `action`)
   * or a function, which becomes the step's action.
   */
  makeStepConfig(config: any, step: any) {
    const newConfig: any = {};
    assignObject(newConfig, config);
    delete newConfig.action;
    delete newConfig.preAction;
    delete newConfig.postAction;
    if (typeof step === "function")
      newConfig.action = step;
    else
      assignObject(newConfig, step);
    return newConfig;
  }

  async doTargetStep(gconfig: IGeneralConfig, environment: any, config: any, step: any, settings: SettingsStorage) {
    const newConfig = this.makeStepConfig(config, step);
    const stepEnvironment = typeof step === "function" ? undefined : step.environment;
    const newEnvironment = mergeEnvironment(await resolveEnvironment(stepEnvironment), environment);
    await this.doTargetBuild(gconfig, newEnvironment, newConfig, settings);
  }

  async doTargetBuild(gconfig: IGeneralConfig, environment: any, config: any, settings: SettingsStorage) {
    if (config.preAction) {
      await settings.push("preAction");
      await this.doTargetStep(gconfig, environment, config, config.preAction, settings);
      await settings.pop();
    }

    if (Array.isArray(config.action)) {
      await settings.push("action");
      for (var i = 0; i < config.action.length; ++i) {
        await settings.push(i.toString());
        await this.doTargetStep(gconfig, environment, config, config.action[i], settings);
        await settings.pop();
      }
      await settings.pop();
    }
    else {
      if (!await directoryExists(config.binaryDir)) {
        await FileSystem.mkdir(config.binaryDir, { recursive: true });
      }
      config.description && logger.notice(config.description);
      let { action } = config;
      if (typeof action === "string")
        action = actions[action];
      if (typeof action === "function") {
        const res = action(config, environment, settings);
        if (res instanceof Promise)
          await res;
      }
    }

    if (config.postAction) {
      await settings.push("postAction");
      await this.doTargetStep(gconfig, environment, config, config.postAction, settings);
      await settings.pop();
    }
  }

  async loadTreeConfig() {
    if (typeof this._config === "object")
      return this._config;

    if (this._argv === undefined)
      throw new Error(`Unknown ${this._config} configuration type`);

    let configPath: Locator | undefined;
    if (this._config) {
      configPath = this._workDir.resolve(this._config);
      if (!await fileExists(configPath))
        throw `Configuration '${this._config}' file does not exist`;
    }
    else {
      configPath = this._workDir.join(USER_CONFIG);
      if (!await fileExists(configPath)) {
        logger.warn(`Config file '${USER_CONFIG}' is not available`);
        return {
          "bundle:output": {
            action: "bitmake",
            variables: {
              INSTALL_PREFIX: "/usr",
            },
            sourceDir: "${sourceRoot}",
            destDir: "${binaryRoot}/output",
          }
        };
      }
    }

    const { default: configModule } = await importModule(configPath.toURLString());
    return configModule;
  }

  /*
   * The targets to build, in order. With no target named, every enabled
   * target runs in recipe order and `depends` is ignored. With a target
   * named, its dependencies run first (depth-first, each once), then the
   * target itself, which is always rebuilt.
   */
  selectTargets(): { key: string, entry: any, forceRebuild: boolean }[] {
    const config = this._buildTreeConfig;
    const isTarget = (entry: any) => entry && typeof entry === "object" && entry.action;

    if (!this._target) {
      return Object.entries(config)
        .filter(([_key, entry]: any) => isTarget(entry) && !entry.disabled)
        .map(([key, entry]) => ({ key, entry, forceRebuild: false }));
    }

    if (!isTarget(config[this._target])) {
      const known = Object.keys(config).filter((key) => isTarget(config[key]));
      const source = this._config ? `"${this._config}"` : `"${USER_CONFIG}" (use --config to choose another file)`;
      throw new Error(`Unknown target "${this._target}" in ${source}. Available targets: ${known.join(", ") || "none"}`);
    }

    const result: { key: string, entry: any, forceRebuild: boolean }[] = [];
    const done = new Set<string>();
    const visiting: string[] = [];

    const visit = (key: string) => {
      if (done.has(key))
        return;
      if (visiting.includes(key))
        throw new Error(`Circular dependency: ${[...visiting.slice(visiting.indexOf(key)), key].join(" -> ")}`);
      const entry = config[key];
      if (!isTarget(entry))
        throw new Error(`Target "${visiting[visiting.length - 1]}" depends on unknown target "${key}"`);
      visiting.push(key);
      for (const dep of arrayWrapper(entry.depends) || [])
        visit(dep);
      visiting.pop();
      done.add(key);
      if (key === this._target)
        result.push({ key, entry, forceRebuild: true });
      else if (entry.disabled)
        logger.warn(`Skipped disabled dependency: ${key}`);
      else
        result.push({ key, entry, forceRebuild: false });
    };

    visit(this._target);
    return result;
  }

  public async run(): Promise<void> {
    let originConfig = await this.loadTreeConfig();
    switch (typeof originConfig) {
    case "function":
      originConfig = originConfig();
      if (originConfig instanceof Promise)
        originConfig = await originConfig;
      break;
    case "object":
      break;

    default:
      throw new Error(`Unknown ${originConfig} configuration type`);
    }

    const bmkRoot = BmkRoot.create(this._gconfig.buildType, this._gconfig.workDir, this._gconfig.workDir.join("build"), originConfig);

    this._buildTreeConfig = makeBuildConfig(bmkRoot);

    if (this._buildTreeConfig.RECIPE_CONTENT_FILE) {
      const recipeJson = JSON.stringify(this._buildTreeConfig, (_key, value) => typeof value === "function" ? value.toString() : value, 2);
      await saveIfDifferent(this._buildTreeConfig.RECIPE_CONTENT_FILE, recipeJson);
    }

    const settingsFilename = Path.resolve(this._buildTreeConfig.binaryRoot, BUILD_SETTINGS_FILE);
    const settings = new SettingsStorage(settingsFilename);

    for (const { key, entry, forceRebuild } of this.selectTargets()) {
      await settings.push(key);
      const startOver = forceRebuild || entry.rebuild || !(await directoryExists(entry.binaryDir));
      if (startOver || !(await settings.get("completed"))) {
        // Actions such as configure and meson save their progress so that an
        // interrupted build resumes; a rebuild must start from the beginning.
        if (startOver)
          await settings.clear();
        logger.info(`Started action: ${key}`);
        const environment = mergeEnvironment(await resolveEnvironment(entry.environment), process.env);
        if (entry.sourceUrl && !(typeof entry.sourceUrl === "string" && entry.sourceUrl.startsWith(IMPORT_SCHEME))) {
          await this.doExtractArchive(environment, entry);
        }
        await this.doTargetBuild(this._gconfig, environment, entry, settings);
        await settings.set("completed", true);
        logger.info(`Completed action: ${key}`);
      }
      await settings.pop();
    }
  }
};

export default async (options: CommandOptions) => {
  const buildContext = new BuildContext({
    buildType: options.env.buildType == DEBUG_BUILD_TYPE ? options.env.buildType : RELEASE_BUILD_TYPE,
    workDir: options.workDir,
    argv: options.argv,
    config: options.env.config,
    target: options.target,
  });
  await buildContext.run();
}
