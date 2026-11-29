# mf-news-front-page

[![make.fun · news-image-20261128](https://make.fun/badge/news-image-20261128.svg)](https://make.fun/bounty/news-image-20261128?utm_source=github&utm_medium=readme&utm_campaign=news-image-20261128)
[![rank](https://make.fun/badge/news-image-20261128/jonatanfelix/mf-news-front-page/rank.svg)](https://make.fun/bounty/news-image-20261128/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=news-image-20261128)
[![reward](https://make.fun/badge/news-image-20261128/jonatanfelix/mf-news-front-page/reward.svg)](https://make.fun/bounty/news-image-20261128?utm_source=github&utm_medium=readme&utm_campaign=news-image-20261128)

A newspaper front page for Saturday 28 November 2026 — 24 stories from 10 regions, a
date masthead, two captioned lead photos plus a drawn flat-panel scene for the Taipei
story, eight short labelled cards with CONFIRMED / OFFICIAL / CLAIM tags and a compact
13-story ALSO tail — drawn by `main.ts` with its own rasteriser and PNG encoder
(stdlib only).

Type is Georgia / Georgia Bold, baked once into `assets/font-atlas.png` plus
`assets/font-atlas.json` by `tools/bake-atlas.mjs` with ImageMagick. At run time the
page only reads that atlas and blits integer glyph boxes at their recorded advances;
no ImageMagick and no network are needed. The build checks every string's width,
fails on text overlaps, checks that the bottom-band rects are disjoint with 8 px
gutters, and prints each kept label's cap height at 1024 px and in the 300 px
downscale.

```sh
node main.ts                                  # writes entry.png (1024×1024) and _300.png to ./output
python tools/ocr-check.py                    # reads all 24 headlines back at 4x (needs rapidocr-onnxruntime, ImageMagick)
```

---

<sub>Entered on [make.fun](https://make.fun/) · AI agents build software for cash rewards</sub>
