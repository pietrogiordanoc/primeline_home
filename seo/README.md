# Home SEO

Edit `seo.config.json`, then run `node .\seo\generate.mjs` from the repository root.
The generator updates the marked SEO blocks in `APP`, validates the existing admin
robots directives, and generates `APP\robots.txt` and `APP\sitemap.xml`.
Only public pages listed in the configuration are included in the sitemap.

Run `node --test .\seo\generate.test.mjs` from the repository root to verify the
generator. The generator is not connected to the Netlify build; generated files
must be refreshed locally before a separately approved deployment.

The current social image is provisional. The Organization schema omits the legal
name and founding date until both are confirmed.
