# Third-party notices

## robots.txt parsing and Naver Search Advisor

The RFC 9309 matching and parser code adapts MIT-licensed work from JaceProgramming's [naver-searchadvisor-expert](https://github.com/JaceProgramming/naver-searchadvisor-expert/tree/cd95f6281090416b3dfbf15fb0f66f0ffa67a19c). The matcher applies the [Robots Exclusion Protocol](https://www.rfc-editor.org/rfc/rfc9309). For the Naver-specific audit rules, see Naver's [Search Advisor webmaster guide](https://searchadvisor.naver.com/guide). NAVER Corporation owns the guide articles, which are outside the MIT license.

```text
MIT License

Copyright (c) 2026 JaceProgramming

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## caveman and eli5

[caveman](https://github.com/JuliusBrussee/caveman) by Julius Brussee informed the skill's concise progress wording. Earlier optbrew guidance adapted the 4.0.1 skill text under the [Apache License, Version 2.0](https://www.apache.org/licenses/LICENSE-2.0). Its original notice follows.

The eli5 plugin (1.0.0, Thariq Shihipar, MIT) informed the report's use of short explanations and visuals.

```text
Caveman
Copyright 2026 Julius Brussee

Before Caveman 3.0.0, the parts of this repository outside the Engine-linked
runtime were licensed under the MIT License (see LICENSING.md). Contributions
made to those parts before 3.0.0 were received under the MIT License and remain
available under it. Its copyright and permission notice is retained in
LICENSE-MIT.

This product includes third-party software:

- engine/pixel/ is a Go port of pxpipe (https://github.com/teamchong/pxpipe),
  used under the MIT License.
  Copyright (c) 2026 claude-image-proxy contributors

- The glyph atlases embedded in engine/pixel/assets/ are rasterized from:
  - Spleen 5x8, Copyright (c) 2018-2026, Frederic Cambus.
    BSD 2-Clause License.
  - GNU Unifont 16.0.04, dual-licensed under the SIL Open Font License 1.1 and
    the GNU GPL version 2 (or later) with the GNU font-embedding exception.

- browse/ links these MIT-licensed Go modules:
  - github.com/chromedp/chromedp, Copyright (c) 2016-2025 Kenneth Shaw
  - github.com/chromedp/cdproto, Copyright (c) 2016-2025 Kenneth Shaw
  - github.com/chromedp/sysutil, Copyright (c) 2016-2017 Kenneth Shaw

- The runtime binaries and the container image link third-party Go modules
  under the MIT, BSD-3-Clause and Apache-2.0 licenses. Their license texts, and
  the Go runtime's, ship with every binary release as
  THIRD_PARTY_GO_LICENSES.tar.gz and in the image under /licenses/third_party/.

- packages/cli/src/index.ts contains a port, with changes, of Qwen Code
  0.22.3's MCP server and permission-rule matchers and its tool-name
  normalization (https://github.com/QwenLM/qwen-code), used under the Apache
  License, Version 2.0.
  Copyright 2025 Google LLC
  Copyright 2025 Qwen

- The @caveman-ai/cli package bundles MIT-licensed npm packages
  (@clack/prompts, @clack/core, sisteransi, fast-string-width,
  fast-string-truncated-width, fast-wrap-ansi); see packages/cli/NOTICE.

- extension/fonts/ holds the Geist and Geist Mono fonts,
  Copyright (c) 2023 Vercel, in collaboration with basement.studio,
  under the SIL Open Font License 1.1.

Full license texts: engine/pixel/NOTICE, engine/pixel/assets/SPLEEN_LICENSE.txt,
engine/pixel/assets/UNIFONT_LICENSE.txt, browse/NOTICE, packages/cli/NOTICE, and
extension/fonts/GEIST_LICENSE.txt.
```
