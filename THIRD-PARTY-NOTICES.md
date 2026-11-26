# Third-party notices

Fire Charts itself (everything in `src/`, `docs/`, `examples/`, `test/`) is released
under MIT-0 — see [LICENSE](LICENSE). No attribution is required.

The repository also ships one third-party file so that the examples work out of the box:

## KLineChart

- File: `vendor/klinecharts.min.js` — the unmodified build of the npm package
  `klinecharts@10.1.1`.
- Project: https://github.com/klinecharts/KLineChart
- Copyright (c) 2019 lihu
- License: Apache License 2.0 — full text and the upstream NOTICE are in
  [`vendor/klinecharts.LICENSE.txt`](vendor/klinecharts.LICENSE.txt).

KLineChart is the chart engine: it draws candles, axes, the crosshair, its built-in
indicators and basic line tools. If you redistribute `vendor/klinecharts.min.js`,
keep its license file next to it (that is all Apache-2.0 asks for here; it does not
require a link or a logo on your page). You can also load the engine from npm
(`klinecharts`) or a CDN instead of the bundled copy.
