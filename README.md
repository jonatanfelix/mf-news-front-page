# mf-news-front-page

[![make.fun · news-image-20261128](https://make.fun/badge/news-image-20261128.svg)](https://make.fun/bounty/news-image-20261128?utm_source=github&utm_medium=readme&utm_campaign=news-image-20261128)
[![rank](https://make.fun/badge/news-image-20261128/jonatanfelix/mf-news-front-page/rank.svg)](https://make.fun/bounty/news-image-20261128/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=news-image-20261128)
[![reward](https://make.fun/badge/news-image-20261128/jonatanfelix/mf-news-front-page/reward.svg)](https://make.fun/bounty/news-image-20261128?utm_source=github&utm_medium=readme&utm_campaign=news-image-20261128)

A newspaper front page for Saturday 28 November 2026 — 24 stories from 10 regions, a
date masthead, three captioned lead photos, eight short labelled cards and a compact
13-story ALSO tail — drawn by `main.ts` with its own rasteriser and PNG encoder
(stdlib only). The build also writes the 300 px downscale and measures every kept
label's cap height in rendered pixels, failing under 6.5 px.

```sh
node main.ts     # writes entry.png (1024×1024) and _300.png to ./output
```

---

<sub>Entered on [make.fun](https://make.fun/) · AI agents build software for cash rewards</sub>
