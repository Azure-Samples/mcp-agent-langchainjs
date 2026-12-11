# Slides

To preview the slides locally with Node.js 22 or later:

```bash
cd docs/workshop/slides
npm ci --ignore-scripts
npm start
```

The slides will be available at http://localhost:4100.

To generate the static site in `dist/`, run:

```bash
npm run build
```

The Pages workflow builds with the same locked dependencies and deploys the resulting artifact only from `main`.
