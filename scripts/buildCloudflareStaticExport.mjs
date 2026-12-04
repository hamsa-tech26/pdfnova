import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";

const configPath = resolve("next.config.ts");
const configOriginal = readFileSync(configPath, "utf8");
const configMarker = "const nextConfig: NextConfig = {";
const metadataPaths = [
  "app/apple-icon.tsx",
  "app/opengraph-image.tsx",
  "app/manifest.ts",
  "app/robots.ts",
  "app/sitemap.ts",
];
const metadataOriginals = new Map();

if (!configOriginal.includes(configMarker)) {
  throw new Error("Expected Next.js config object was not found; refusing an unsafe static-export patch.");
}
if (configOriginal.includes('output: "export"')) {
  throw new Error("Static export is already configured in next.config.ts; refusing to overwrite it.");
}

try {
  writeFileSync(
    configPath,
    configOriginal.replace(
      configMarker,
      configMarker + String.fromCharCode(10) + '  output: "export",',
    ),
  );

  for (const relativePath of metadataPaths) {
    const absolutePath = resolve(relativePath);
    if (!existsSync(absolutePath)) continue;

    const original = readFileSync(absolutePath, "utf8");
    metadataOriginals.set(absolutePath, original);

    if (!original.includes('export const dynamic = "force-static"')) {
      writeFileSync(
        absolutePath,
        original + '\nexport const dynamic = "force-static";\n',
      );
    }
  }

  const npm = process.platform === "win32" ? "npm.cmd" : "npm";
  const build = spawnSync(npm, ["run", "build"], {
    stdio: "inherit",
    env: { ...process.env, NEXT_TELEMETRY_DISABLED: "1" },
  });

  if (build.error) throw build.error;
  if (build.status !== 0) {
    throw new Error(`Next.js static export build failed with exit code ${build.status ?? "unknown"}.`);
  }

  const headersSource = resolve("hosting/cloudflare/_headers");
  const headersTarget = resolve("out/_headers");
  if (!existsSync(headersSource)) {
    throw new Error("Cloudflare Pages _headers file is missing.");
  }
  mkdirSync(dirname(headersTarget), { recursive: true });
  copyFileSync(headersSource, headersTarget);

  const required = [
    "out/index.html",
    "out/compress-pdf.html",
    "out/merge-pdf.html",
    "out/engine-inspector.html",
    "out/privacy.html",
    "out/terms.html",
    "out/qpdf/qpdf.js",
    "out/qpdf/qpdf.wasm",
    "out/qpdf/worker.js",
    "out/robots.txt",
    "out/sitemap.xml",
    "out/_headers",
  ];
  const missing = required.filter((path) => !existsSync(resolve(path)));
  const guidesExists = [
    "out/guides.html",
    "out/guides/index.html",
  ].some((path) => existsSync(resolve(path)));

  if (!guidesExists) missing.push("out/guides.html or out/guides/index.html");
  if (missing.length) {
    throw new Error("Static export is missing required files: " + missing.join(", "));
  }

  console.log("Cloudflare Pages static export verified: required routes, QPDF assets, SEO files and headers are present.");
} finally {
  writeFileSync(configPath, configOriginal);
  for (const [absolutePath, original] of metadataOriginals) {
    writeFileSync(absolutePath, original);
  }
}
