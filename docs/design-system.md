# Optbrew product design system

The original Optbrew audit report is the visual reference, not any individual customer's website. This applies to product setup, onboarding, results, evidence, performance and public product documentation.

- **One theme:** `src/report/report-theme.mjs` supplies color, typography, borders, focus and semantic status tokens. Report HTML, evidence and performance already import it; `src/report/product-style.mjs` imports the same source for product and public documentation. Use semantic token names instead of inventing a parallel palette.
- **Editorial hierarchy:** display typography for titles, sans-serif for explanatory copy, monospace for technical metadata and tabular numerals for values. Use quiet rules, 2px corners, compact but readable cards, and primary-color actions. The product is not a copy of an audited site's colors, logo or type.
- **Status:** confirmed problems, partial/unknown, intentionally excluded, and pass stay distinct. Use visible text, not color alone. Amber does not mean confirmed error or pass; no data is not zero.
- **Interaction:** start with a clear next step, then details and evidence. Use inline guidance and explicitly requested walkthroughs, not unsolicited overlays. Keep actions and viewing distinct; approval and validation are separate.
- **Accessibility:** visible keyboard focus, target size at least 44px for primary controls, responsive 320/390/1280 layouts, no hidden overflow, meaningful labels, print-friendly reports. No network font dependencies for local reports. Prefer native controls.
- **Publication:** public product pages are a separate repository. Export the stylesheet from the exact reviewed Optbrew commit, rather than editing color values in the published pages. Confirm content and routes are unchanged for a visual-only update, and verify mobile and desktop before publishing.

Export from repository root (stdout, UTF-8):
```sh
node --input-type=module -e "import {productStyleCss} from './src/report/product-style.mjs'; process.stdout.write(productStyleCss)"
```

The design reference is independent of the customer site, even when that site is used in a real integration or an audit.
