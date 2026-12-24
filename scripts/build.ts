import { mkdir } from "node:fs/promises";
import { dirname } from "node:path";
import tailwind from "bun-plugin-tailwind";

const outfile = process.env.OUT_FILE || "dist/sub-ok";
const target = process.env.TARGET as Bun.Build.CompileTarget | undefined;

await mkdir(dirname(outfile), { recursive: true });

console.log(
  target
    ? `==> Compiling single executable for target: ${target}`
    : "==> Compiling single executable for current platform",
);

const result = await Bun.build({
  entrypoints: ["./index.ts"],
  target: "bun",
  minify: true,
  plugins: [tailwind],
  compile: {
    outfile,
    ...(target ? { target } : {}),
  },
});

if (!result.success) {
  for (const log of result.logs) {
    console.error(log);
  }
  process.exit(1);
}

console.log(`==> Built: ${outfile}`);
