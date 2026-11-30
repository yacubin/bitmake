import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import url from "node:url";

import { fetchBuffer, FileSystem } from "@/utils/FileSystem";
import { Locator } from "@/utils/Locator";
import { USER_CONFIG } from "@/Constants";
import init from "@/commands/init";

function mockFetch(body: string, status: number, statusText: string) {
  return jest.spyOn(global, "fetch").mockResolvedValue(new Response(body, { status, statusText }));
}

describe("FileSystem", () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "bitmake-test-"));
  });

  afterEach(() => {
    jest.restoreAllMocks();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  describe("fetchBuffer", () => {
    it("returns the body of a successful https response", async () => {
      const spy = mockFetch("preset content", 200, "OK");
      const data = await fetchBuffer("https://example.com/preset.mjs");
      expect(spy).toHaveBeenCalledWith("https://example.com/preset.mjs");
      expect(data.toString("utf8")).toBe("preset content");
    });

    it("returns the body of a successful http response", async () => {
      mockFetch("preset content", 200, "OK");
      const data = await fetchBuffer("http://example.com/preset.mjs");
      expect(data.toString("utf8")).toBe("preset content");
    });

    it("throws for a 404 response", async () => {
      mockFetch("<html>Not Found</html>", 404, "Not Found");
      await expect(fetchBuffer("https://example.com/missing.mjs"))
        .rejects.toThrow("Failed to fetch 'https://example.com/missing.mjs': 404 Not Found");
    });

    it("throws for a 500 response", async () => {
      mockFetch("Internal Server Error", 500, "Internal Server Error");
      await expect(fetchBuffer("https://example.com/preset.mjs"))
        .rejects.toThrow("Failed to fetch 'https://example.com/preset.mjs': 500 Internal Server Error");
    });

    it("propagates network errors", async () => {
      jest.spyOn(global, "fetch").mockRejectedValue(new TypeError("fetch failed"));
      await expect(fetchBuffer("https://example.com/preset.mjs")).rejects.toThrow("fetch failed");
    });

    it("reads a local file without fetching", async () => {
      const spy = jest.spyOn(global, "fetch");
      const file = path.join(tmpDir, "preset.mjs");
      fs.writeFileSync(file, "local content");
      const data = await fetchBuffer(file);
      expect(spy).not.toHaveBeenCalled();
      expect(data.toString("utf8")).toBe("local content");
    });
  });

  describe("init", () => {
    function options(preset: string) {
      return {
        argv: [],
        nodePath: "",
        handler: "init",
        workDir: Locator.create(tmpDir),
        env: { preset },
      };
    }

    it("installs a preset from a successful response", async () => {
      mockFetch("export default {};", 200, "OK");
      await init(options("https://example.com/preset.mjs"));
      expect(fs.readFileSync(path.join(tmpDir, USER_CONFIG), "utf8")).toBe("export default {};");
    });

    it("keeps the existing config when the preset is not found", async () => {
      const configPath = path.join(tmpDir, USER_CONFIG);
      fs.writeFileSync(configPath, "existing config");
      mockFetch("<html>Not Found</html>", 404, "Not Found");

      await expect(init(options("https://example.com/missing.mjs"))).rejects.toThrow("404 Not Found");
      expect(fs.readFileSync(configPath, "utf8")).toBe("existing config");
    });

    it("does not create a config when the preset is not found", async () => {
      mockFetch("<html>Not Found</html>", 404, "Not Found");

      await expect(init(options("https://example.com/missing.mjs"))).rejects.toThrow("404 Not Found");
      expect(fs.existsSync(path.join(tmpDir, USER_CONFIG))).toBe(false);
    });
  });
  describe("glob", () => {
    const nativeGlob = fs.promises.glob;

    beforeEach(() => {
      for (const dir of ["src/a/b", "src/.hid", ".dot"])
        fs.mkdirSync(path.join(tmpDir, dir), { recursive: true });
      for (const file of ["src/x.ts", "src/a/y.ts", "src/a/b/z.ts", "src/a/b/w.js", "src/.hid/h.ts", ".dot/d", "top.js", "f1.txt", "f2.txt"])
        fs.writeFileSync(path.join(tmpDir, file), "");
      fs.symlinkSync(path.join(tmpDir, "src"), path.join(tmpDir, "src/a/link"));
    });

    async function collect(iter: AsyncIterable<string | fs.Dirent>) {
      const list: string[] = [];
      for await (const entry of iter)
        list.push(typeof entry === "string" ? entry : path.join(entry.parentPath, entry.name));
      return list.sort();
    }

    async function compare(pattern: string | string[], options: fs.GlobOptions = {}) {
      const opts = { cwd: tmpDir, ...options };
      const expected = await collect(nativeGlob(pattern, opts));
      (fs.promises as any).glob = undefined;
      try {
        expect(await collect(FileSystem.glob(pattern, opts))).toEqual(expected);
      } finally {
        fs.promises.glob = nativeGlob;
      }
      return expected;
    }

    it("delegates to fs.promises.glob when available", async () => {
      const spy = jest.spyOn(fs.promises, "glob");
      await collect(FileSystem.glob("*", { cwd: tmpDir }));
      expect(spy).toHaveBeenCalledWith("*", { cwd: tmpDir });
    });

    it.each([
      "*", "**", "src/**", "src/**/*.ts", "**/*.{ts,js}", "src/*/", "**/", "./src/*",
      "src/x.ts", "src/a/../x.ts", "src//x.ts", "src/a/link", "src/a/link/*",
      "**/.hid/*", ".*", ".*/*", "src/[ax]*", "src/[!a]*", "f?.txt", "f{1..2}.txt", "nope/*",
      ".", "..", "src/a/b/../y.ts", "src/a/link/", "src/a/link/**", "**/x.ts", "*/*/*/*", "src/a/*/a/*",
      "**/link/*", "**/link/a/**",
    ])("matches native implementation for '%s'", async (pattern) => {
      await compare(pattern);
    });

    it("does not traverse symlinked directories with wildcards", async () => {
      // Native fs.promises.glob is inconsistent here: '**/*' enters 'src/a/link' one level.
      (fs.promises as any).glob = undefined;
      try {
        const result = await collect(FileSystem.glob("**/*", { cwd: tmpDir }));
        expect(result).toContain(path.join("src", "a", "link"));
        expect(result.filter((f) => f.startsWith(path.join("src", "a", "link") + path.sep))).toEqual([]);
      } finally {
        fs.promises.glob = nativeGlob;
      }
    });

    it("matches native implementation for multiple patterns", async () => {
      await compare(["src/*.ts", "**/*.ts", "top.js"]);
    });

    it("matches native implementation for absolute patterns", async () => {
      const result = await compare(path.join(tmpDir, "src", "**", "*.ts"));
      expect(result).toContain(path.join(tmpDir, "src", "x.ts"));
    });

    it("matches native implementation with withFileTypes", async () => {
      await compare("**", { withFileTypes: true });
    });

    it("matches native implementation with exclude patterns", async () => {
      await compare("**", { exclude: ["src/a"] });
      await compare("**", { exclude: ["**/*.ts"] });
      await compare("**", { exclude: ["a", "*.ts"] });
    });

    it("matches native implementation with exclude function", async () => {
      await compare("**", { exclude: (f: string | fs.Dirent) => f === "a" });
      await compare("**", { exclude: (f: string | fs.Dirent) => f === "src/a/b" });
      await compare("**", { withFileTypes: true, exclude: (d: string | fs.Dirent) => (d as fs.Dirent).name === "b" });
    });

    it("accepts cwd as URL", async () => {
      await compare("src/*", { cwd: url.pathToFileURL(tmpDir) });
    });
  });
});
