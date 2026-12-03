import { copyFileSync, mkdirSync } from "node:fs";
import { resolve } from "path";

const root = import.meta.dirname;
const dist = resolve(root, "../dist");

mkdirSync(resolve(dist, "i18n"), { recursive: true });

copyFileSync(resolve(root, "../plugin.json"), resolve(dist, "plugin.json"));
copyFileSync(resolve(root, "../README.md"), resolve(dist, "README.md"));
copyFileSync(resolve(root, "../icon.png"), resolve(dist, "icon.png"));
copyFileSync(resolve(root, "../src/i18n/zh_CN.json"), resolve(dist, "i18n/zh_CN.json"));
copyFileSync(resolve(root, "../src/i18n/en_US.json"), resolve(dist, "i18n/en_US.json"));

console.log("dist files copied.");
