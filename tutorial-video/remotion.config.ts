import { Config } from "@remotion/cli/config";
import fs from "fs";

// Use the headless Chromium already in the container when it exists.
const localShell = "/opt/pw-browsers/chromium_headless_shell-1243/chrome-headless-shell-linux64/chrome-headless-shell";
if (fs.existsSync(localShell)) Config.setBrowserExecutable(localShell);

Config.setVideoImageFormat("jpeg");
Config.setJpegQuality(90);
Config.setConcurrency(4);
Config.setPixelFormat("yuv420p");
Config.setCodec("h264");
Config.setCrf(23);
Config.setEntryPoint("src/index.ts");
