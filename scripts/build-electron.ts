import { build } from "esbuild";
import { buildPrintNative } from "./build-print-native";
await build({
  tsconfig: 'tsconfig.electron.json',
  entryPoints: {
    main: "electron/main.ts",
    preload: "electron/preload.ts",
    sourceProviders: "electron/files/sourceProviders.ts",
    winSpooler: "electron/printing/winSpooler.ts",
  },
  outdir: "electron-dist",
  bundle: true,
  platform: "node",
  format: "cjs",
  target: "node22",
  minify: true,
  keepNames: true,
  external: ["electron", "electron-updater", "builder-util-runtime", "./sourceProviders.cjs", "./winSpooler.cjs"],
  outExtension: { ".js": ".cjs" },
});
await buildPrintNative();
