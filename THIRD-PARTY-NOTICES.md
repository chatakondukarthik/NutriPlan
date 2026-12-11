# Third-party notices

NutriPlan is MIT-licensed (see [`LICENSE`](LICENSE)). It uses or redistributes
the following third-party works, each under its own license.

## Development-only tooling

Agent skills under `.agents/`, their lockfile, and the local Graphify graph are
development aids. They are not part of this repository, are not required to
build, test or run the app, and are not redistributed here.

## Runtime and build dependencies

Node dependencies are declared in [`package.json`](package.json) with their
licenses resolved from [`package-lock.json`](package-lock.json). Notable
runtime libraries:

| Package | License |
|---|---|
| [next](https://github.com/vercel/next.js) | MIT |
| [react](https://github.com/facebook/react) / [react-dom](https://github.com/facebook/react) | MIT |
| [@xyflow/react](https://github.com/xyflow/xyflow) | MIT |
| [@dagrejs/dagre](https://github.com/dagrejs/dagre) | MIT |
| [gsap](https://github.com/greensock/GSAP) | Standard ("no-charge") license — see [greensock.com/license](https://gsap.com/licensing/) |
| [motion](https://github.com/motiondivision/motion) | MIT |
| [tailwindcss](https://github.com/tailwindlabs/tailwindcss) | MIT |

`gsap` is under GreenSock's standard license: free for most uses, but not
under the "no-charge" terms if you distribute it as part of a competing
toolkit or sell it as a product. Complying with NutriPlan's MIT license
does not relicense GSAP.

## Data sources

Food composition data is not bundled in this repository. At runtime the app
may query:

- **USDA FoodData Central** — public domain (CC0-equivalent); attribution
  appreciated, not required.
- **Open Food Facts** — database under ODbL 1.0; product photographs may be
  under their own licenses. See [openfoodfacts.org/terms-of-use](https://world.openfoodfacts.org/terms-of-use).
- **Indian Nutrient Databank (INDB)** — recorded as CC BY 4.0 in
  [`docs/research/RESEARCH.md`](docs/research/RESEARCH.md); attribution is
  required for any data actually imported from it.

If you redistribute a database built from these sources, keep the upstream
license terms with it.
