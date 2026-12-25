import tailwind from "bun-plugin-tailwind";

const outfile = process.env.OUTFILE || "dist/sub-ok";

const result = await Bun.build({
  entrypoints: ["./index.ts"],
  plugins: [tailwind],
  minify: true,
  compile: {
    outfile,
    aot: true,
    trim: true,
  } as Parameters<typeof Bun.build>[0]["compile"],
});

if (!result.success) {
  for (const log of result.logs) {
    console.error(log);
  }
  process.exit(1);
}

console.log(`==> Built with Tailwind CSS: ${outfile}`);
