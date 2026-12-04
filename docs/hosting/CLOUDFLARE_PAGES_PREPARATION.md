# Kukureku Cloudflare Pages Preparation

Status: PREPARATION ONLY — no Cloudflare project, custom domain, DNS record, registrar transfer, or production deployment has been created.

## Audited build configuration

- Git repository: `hamsa-tech26/pdfnova`
- Preparation branch: `research/cloudflare-zero-cost-hosting-audit`
- Build command: `npm run build:cloudflare:static`
- Build output directory: `out`
- Node.js: `24`
- Telemetry: `NEXT_TELEMETRY_DISABLED=1`
- Required secrets: none for the static build
- Custom domain: leave blank during the test
- Production website: keep on its existing Vercel deployment during all tests

The build helper temporarily enables Next.js static export, builds the application, stages Cloudflare Pages response headers, verifies key pages and QPDF assets, and restores the original source files in a `finally` block. It does not permanently rewrite the Next.js configuration.

## Safe temporary Cloudflare Pages test

Only after the owner is ready to connect GitHub to Cloudflare:

1. In Cloudflare, open Workers & Pages and create a Pages project using the Git integration.
2. Select the existing `hamsa-tech26/pdfnova` repository.
3. Use `research/cloudflare-zero-cost-hosting-audit` as the temporary production branch for this isolated test project.
4. Set the build command to `npm run build:cloudflare:static`.
5. Set the build output directory to `out`.
6. Set Node.js to `24` and `NEXT_TELEMETRY_DISABLED=1`.
7. Do not add `kukureku.com` or `www.kukureku.com`; use only the generated `.pages.dev` test URL.
8. Do not enable paid features or upgrade the account.
9. Keep the existing Vercel deployment and domain DNS unchanged.

The GitHub-to-Cloudflare authorization and project creation require the account owner to sign in and approve the connection in Cloudflare's UI. No API token or password should be shared in chat.

## Acceptance tests required before any production cutover

- Verify the homepage, navigation, all registered tool routes, guides, privacy and terms pages.
- Test PDF merge, split, compression, rotation, watermark, metadata, protect/unlock, OCR, PDF-to-Word and Word-to-PDF.
- Verify PDF.js worker, Tesseract worker/language assets, QPDF WASM and worker loading.
- Test browser-local processing and confirm source documents are not uploaded.
- Test mobile Safari/Chrome, desktop Chrome/Firefox and large files.
- Verify response headers, MIME types, caching, redirects, canonical URLs, robots.txt and sitemap.xml.
- Confirm no production domain is attached and the current Vercel site remains healthy.

## Known findings and blockers

1. GitHub Actions Cloudflare static-export probe passed on 4 December 2026. The build generated 69 static pages and verified the key HTML pages, QPDF JavaScript/WASM/worker files, robots.txt, sitemap.xml and `_headers`.
2. The Next.js build warns that `headers()` in `next.config.ts` is ignored by static export. The Cloudflare-specific `_headers` file is copied into `out/_headers` to provide those headers on Pages. Actual response headers still need verification on a live `.pages.dev` test deployment.
3. The full Validate workflow is failing because the locked Next.js 16.4.2 and development dependency tree currently report security advisories (including Next.js, cross-spawn and minimatch). Do not suppress the audit or force a major dependency change. Resolve and retest dependencies before production release.
4. Browser reliability smoke is still running at the time of this document's creation; record its final result before treating the test suite as complete.
5. The static build is not proof that all browser tools work on Cloudflare's edge. Live `.pages.dev` acceptance testing remains mandatory.
6. The existing Vercel Analytics component is still present in the application layout. Decide whether to retain, conditionally disable, or replace it before final hosting cutover, taking Kukureku's privacy positioning into account.

## Explicitly out of scope without separate approval

- GitHub repository ownership transfer.
- Vercel project transfer or cancellation.
- Cloudflare Pages project creation or GitHub OAuth connection.
- Adding either production domain to Cloudflare.
- Nameserver or DNS changes.
- Domain registrar transfer.
- Paid plan upgrades, add-ons, or API usage.
- Production deployment or traffic cutover.
