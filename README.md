# BitMake

BitMake is a JavaScript-based build system, originally developed as part of the
[WASMUX](https://github.com/yacubin/wasmux) project. It does two things:

- **Recipes** – a `bitmake.config.mjs` file describes how to fetch, patch, configure
  and build a project with CMake, Meson, GNU configure, Make or any custom command.
- **Make scripts** – a `MakeScript.mjs` file describes C/C++ targets directly in
  JavaScript, without an external build system.

## Installation

```sh
npm install bitmake --save-dev
```

Or use it through a toolchain package that ships BitMake, such as `wasmux`.

## Quick start

Build [dbc](https://github.com/yacubin/dbc) for wasm32 with a ready-made CMake preset:

```sh
export PATH=/opt/apps/llvm-project-llvmorg-19.1.3/bin:$PATH      # Path to the clang compiler
wget https://github.com/yacubin/dbc/archive/refs/tags/v0.0.1.tar.gz
tar -xvf ./v0.0.1.tar.gz
cd dbc-0.0.1/
npm init -y
npm install wasmux --save-dev                                    # Standard libraries and toolchain
npx bitmake init --preset import://wasmux/preset/cmake           # Recipe for CMake and wasm32
npx bitmake build
```

Build GNU sed with the `configure` preset:

```sh
export PATH=/opt/apps/llvm-project-llvmorg-19.1.3/bin:$PATH
wget https://ftp.gnu.org/gnu/sed/sed-4.9.tar.gz
tar -xvf ./sed-4.9.tar.gz
cd sed-4.9/
npm init -y
npm install wasmux --save-dev
npx bitmake init --preset import://wasmux/preset/gnu-configure   # Recipe for configure and wasm32
npx bitmake build
```

## Command line

```sh
npx bitmake [command] [--option value ...]
npx bitmake <target> [--option value ...]
```

Running `npx bitmake <target>` builds one recipe target: first the targets it
`depends` on (recursively, each once, skipped if already built), then the target
itself, which is always rebuilt. `npx bitmake build` ignores `depends` and runs every
target in recipe order.

| Command | Description |
| ------- | ----------- |
| `build` | Runs the recipe in `bitmake.config.mjs`. This is the default command. |
| `init`  | Installs a preset as `bitmake.config.mjs`, replacing any existing one. |
| `webui` | Starts the web UI. |

| Option | Command | Description |
| ------ | ------- | ----------- |
| `--preset <url>` | `init` | Preset location: a local path, `file://`, `http(s)://`, or `import://<package>/<path>` for a file inside an installed npm package. |
| `--build-type <type>` | `build` | `Debug` or `Release` (default). |
| `--config <file>` | `build` | Use a different config file instead of `bitmake.config.mjs`. |

Options are written in kebab-case and passed to commands in camelCase (`--build-type` → `buildType`).

## Recipes (`bitmake.config.mjs`)

A recipe is an ES module whose default export is an object, or a function (sync or
async) that returns one. Each key with an `action` is a build step. Steps run in
order, and a finished step is skipped on the next build unless `rebuild: true` is set.

```js
// bitmake.config.mjs
export default {
  "zlib": {
    action: "cmake",
    sourceUrl: "https://github.com/madler/zlib/releases/download/v1.3.1/zlib-1.3.1.tar.gz",
    destDir: "${binaryRoot}/sysroot",
    cacheVariables: {
      BUILD_SHARED_LIBS: "OFF",
    },
  },

  "app": {
    action: "cmake",
    sourceDir: "${sourceRoot}",
    destDir: "${binaryRoot}/sysroot",
    environment: {
      PKG_CONFIG_PATH: "${binaryRoot}/sysroot/lib/pkgconfig",
    },
  },
};
```

### Actions

| Action | What it runs | Step-specific fields |
| ------ | ------------ | -------------------- |
| `cmake` | CMake configure, build, install | `generator`, `variables`, `cacheVariables` |
| `meson` | Meson setup, compile, install | `options`, `variables`, `runInstall` |
| `configure` | GNU `./configure`, then `make` | `variables`, `features`, `runMake`, `runMakeInstall` |
| `make` | `make` | `args` |
| `process` | Any program | `command`, `args` |
| `bitmake` | A BitMake make script (`MakeScript.mjs`) | `variables` |
| `none` | Nothing; useful with `preAction` / `postAction` only | |
| `cp` | `fs.promises.cp`: copies a file or a directory | `src`, `dest`, `options` |
| `copyFile` | `fs.promises.copyFile`: copies one file, creating the parent directory of `dest` | `src`, `dest`, `mode` |

Relative `src` and `dest` paths are resolved against `binaryDir`. `options` and `mode` are passed
to Node.js unchanged (e.g. `{ recursive: true }` to copy a directory with `cp`).

`action` can also be a function `(config, environment, settings) => void | Promise<void>`,
or an array of steps that run one after another.

### Common fields

| Field | Description |
| ----- | ----------- |
| `sourceUrl` | Archive to download and extract. A string; an array of alternative URLs (mirrors), tried in order until one downloads; or an object mapping subdirectories to either of those to unpack several archives. An archive already downloaded from any of the URLs is reused. `import://<package>/<file>` uses the directory of a file in an installed package instead. |
| `sourceDir` | Source directory. Relative paths are resolved against the extracted archive. Required when there is no `sourceUrl`. |
| `binaryDir` | Build directory. Defaults to `build/<step>/bin`; `null` builds in the source directory. |
| `destDir` | Install destination. |
| `patchDir` | Directory of patches applied after extraction. |
| `buildType` | Overrides the build type for this step. |
| `depends` | A target name or a list of them, built first when this target is named on the command line (`npx bitmake <target>`). Ignored by `npx bitmake build`. |
| `environment` | Extra environment variables: an object, or a path to a file that exports one. |
| `preAction`, `postAction` | Steps run before and after `action`. Each is a step object or a function, and inherits the parent step's fields. |
| `description` | Message printed when the step starts. |
| `rebuild` | Run the step on every build. |
| `disabled` | Skip the step. |

### Variables

String values can reference other values with `${name}` or `${step.field}`. The
built-in values are:

- `sourceRoot` – the project directory (the current working directory)
- `binaryRoot` – the build output root, `<sourceRoot>/build`
- `buildType` – `Release` or `Debug`

Step keys containing `:` map to nested directories, so `"bundle:output"` builds in
`build/bundle/output`.

## Make scripts (`MakeScript.mjs`)

```js
// MakeScript.mjs
export default (mk) => {
  const sources = [
    "waeditor.cpp",
  ];

  const includes = [
    mk.BINARY_DIR.join("include"),
    mk.SOURCE_DIR.join("include"),
  ];

  const libraries = [
    mk.target("wasmux"),
  ];

  const waeditor = mk.addExecutable("waeditor", sources);
  waeditor.addIncludes(includes);
  waeditor.addLibraries(libraries);

  mk.install(waeditor, "bin");
};
```

The `bitmake` action looks for `MakeScript.js` or `MakeScript.mjs` in `sourceDir` and
reads the project name and version from the `package.json` next to it. Without a
`bitmake.config.mjs`, `npx bitmake build` builds the make script in the current
directory and installs it to `build/output`.

## JavaScript API

BitMake can also be imported, for example inside recipe functions:

```js
import { fs } from "bitmake";

export default {
  "dump_syms": {
    action: "make",
    sourceDir: "${sourceRoot}/dump_syms",
    async postAction(config) {
      for await (const header of fs.glob("include/*.h", { cwd: config.sourceDir }))
        console.log(header);
    },
  },
};
```

| Export | Contents |
| ------ | -------- |
| `cmake` | `configure`, `build`, `install`, `ctest`, `scriptMode`, `extract`, `compress`, `getProjectInfo` |
| `process` | `spawn(command, args, options)` |
| `fs` | `glob(pattern, options)` – same as `fs.promises.glob`, with a fallback for Node.js versions that lack it. Returns an async iterator: use `for await`. |
| `utils` | `requestGet(url)`, `downloadFile(url, file)` |
| `Locator` | Path/URL helper class |
| `cxx` | C/C++ toolchain helpers |
| `run` | `run(command, options)` runs a BitMake command such as `"build"` |

## Example recipes

- [nlohmann](https://github.com/yacubin/PkgExtras/blob/develop/MakeRecipes/nlohmann.mjs)
- [libhv-static](https://github.com/yacubin/PkgExtras/blob/develop/MakeRecipes/libhv-static.mjs)
- [Thunder-R2](https://github.com/yacubin/PkgExtras/blob/develop/MakeRecipes/Thunder-R2.mjs)

## Development

```sh
npm install
npm run build:debug      # or build:release
npm test
```

## License

[MIT](LICENSE)
