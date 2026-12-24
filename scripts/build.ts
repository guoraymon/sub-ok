import tailwind from "bun-plugin-tailwind";

const outfile = process.env.OUTFILE || "dist/sub-ok";
const target = process.env.TARGET as
  | "bun-linux-x64"
  | "bun-linux-arm64"
  | "bun-darwin-arm64"
  | "bun-darwin-x64"
  | "bun-windows-x64"
  | undefined;

const result = await Bun.build({
  entrypoints: ["./index.ts"],
  plugins: [tailwind],
  minify: true,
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

console.log(`==> Built with Tailwind CSS: ${outfile}`);
