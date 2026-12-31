# Third-party material

Skyrenity includes or relies on the third-party material listed here. Each item stays under its own license, and the KFA Source-Available License does not apply to it.

## Software

| Name | Used for | License |
| --- | --- | --- |
| [three](https://threejs.org/) | 3D base: scene graph, materials and WebGL state | MIT |
| [astro](https://astro.build) | Builds the pages; a small part runs in the browser | MIT |
| [svelte](https://svelte.dev) | The controls and panels on the flying page | MIT |

## Data and services

| Name | Used for | Terms |
| --- | --- | --- |
| USGS 3D Elevation Program | Ground heights | U.S. public domain; credit to the U.S. Geological Survey |
| NOAA National Centers for Environmental Information, DEM mosaic | Depth of the sea | U.S. public domain; credit to NOAA NCEI |
| USGS The National Map | Aerial pictures far around the region | U.S. public domain; credit to the U.S. Geological Survey |
| ESA WorldCover 10 m 2021 v200 | Telling water, towns, trees and bare ground apart | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/); © ESA WorldCover project, contains modified Copernicus Sentinel data (2021) processed by the ESA WorldCover consortium; reduced to maps of water and of ground kinds |
| USDA National Agriculture Imagery Program | Aerial pictures of the region, near infrared to find living plants, color of runways, places of parked aircraft | U.S. public domain; credit to the USDA |
| FAA airport data | Position, size and markings of runways, approach and glide path lights | U.S. public domain |
| FAA 28 Day NASR Subscription, 24 December 2026 | Frequencies and names of towers and approach controllers (`src/data/radio/`) | U.S. public domain; not for real navigation |
| FAA Aeronautical Data Delivery Service, airspace as of November 2026 | Airspace on the map and the tablet (`src/data/map/bay-airspace.json`) | U.S. public domain; outlines simplified by [adsb-3d](https://github.com/hook-365/adsb-3d) (MIT), not for real navigation |
| OpenStreetMap | Taxiways, aprons, stands, terminals, hangars, jet bridges and airport fences | [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/); © OpenStreetMap contributors; turned into distance maps and into networks for traffic (`src/data/ways/`) and outlines of terminals (`src/data/terminals/`) and hangars (`src/data/airfields/`), which are offered under the same license |
| [CTrees](https://ctrees.org), tree heights of California 2020 | Places, heights and widths of the trees | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/); single trees worked out from the height map, those on roads, in buildings and in water left out |
| [Overture Maps](https://overturemaps.org), release 2026-12-16 | Outlines and heights of buildings, roads, railways, bridges and piers, joined from OpenStreetMap, Microsoft and Esri community maps | [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/); © OpenStreetMap contributors, Overture Maps Foundation, Microsoft, Esri; simplified and packed into files that are offered under the same license |

## Font

| Name | Used for | License |
| --- | --- | --- |
| [Hanken Grotesk](https://github.com/marcologous/hanken-grotesk) (`hanken-grotesk.woff2`) | All words of the pages and the flight display | [SIL Open Font License 1.1](https://openfontlicense.org), text below; reduced to Latin letters and compressed |

## Pictures of the pages

| Files | Made from |
| --- | --- |
| `public/map/bay/`: `land.avif`, `heights.webp`, `hollow.avif`, and the squares around the places where flights begin: `bay.avif`, `gate.avif`, `kapc.avif`, `kccr.avif`, `kdvo.avif`, `khaf.avif`, `khwd.avif`, `klvk.avif`, `knuq.avif`, `koak.avif`, `kpao.avif`, `ksfo.avif`, `ksjc.avif`, `ksql.avif` | Aerial pictures, ground heights, depth of the sea and the map of water listed above; the airports in `src/data/map/bay.json` are data of the FAA |
| `public/home/`: `bay.avif` and the films beside it | Pictures of the simulator itself, so of everything listed on this page |

## Ground materials and sky

| Name | Used for | Terms |
| --- | --- | --- |
| [Poly Haven](https://polyhaven.com): Withered Grass, Grass Ground, Forest Leaves 02, Dry Ground Rocks, Aerial Beach 01, Aerial Rocks 02, Aerial Asphalt 01, Gravel Concrete | The ground seen from close by | [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/); recolored and joined into larger pieces |
| [Bright Star Catalogue, 5th Revised Ed.](http://tdc-www.harvard.edu/catalogs/bsc5.html) (Hoffleit and Warren, 1991) | The stars of the night sky | Places, brightness and colors of the stars, packed |

## Models

| Name | Used for | Terms |
| --- | --- | --- |
| ["Cessna 177 Cardinal"](https://sketchfab.com/3d-models/rainy-night-cessna-177-cardinal-0e04e712643041c3be6cdae51d1e3bba) by Escou | The aircraft from outside and its cabin | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/); modified: scene removed, simplified, resized, split into moving parts, repainted; panel, instruments and radios built new |
| ["Passenger Boarding Bridge"](https://tevy.dev) by tevy.dev | The jet bridges | [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/); taken apart into moving parts, pictures replaced by plain colors |
| ["Baggage Tractor and Carts", "Aircraft Pushback Tug", "Aircraft Fuel Truck", "Passenger Stairs Truck", "Road Worker"](https://tevy.dev) by tevy.dev | Vehicles and people around the gates | [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/); joined into one file, reduced, partly rebuilt; belt loaders, power units, light towers and cones built new |
| [Kokoro-82M](https://huggingface.co/hexgrad/Kokoro-82M) by hexgrad | The voices on the radio | [Apache License 2.0](https://www.apache.org/licenses/LICENSE-2.0); phrases spoken by a computer with this model, cut and evened out |
| [tinyasr](https://github.com/dkaraush/tinyasr) by dkaraush, with [Silero VAD](https://github.com/snakers4/silero-vad), Copyright (c) 2020-present Silero Team (MIT, text below) | Understands what you say on the radio | [Apache License 2.0](https://www.apache.org/licenses/LICENSE-2.0); unchanged, the large model in two pieces. Its models were trained mainly on [YODAS v3](https://huggingface.co/datasets/espnet/yodas3) (ESPnet, [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/)) |
| [Microsoft Rocketbox avatars](https://github.com/microsoft/Microsoft-Rocketbox), Copyright (c) 2020 Microsoft | The people on board | MIT, text below; modified: seated, heads and clothes taken apart, reduced, resized; headsets and glasses built new |

## License texts

<details>
<summary>SIL Open Font License 1.1, Hanken Grotesk</summary>

```
Copyright 2021 The Hanken Grotesk Project Authors (https://github.com/marcologous/hanken-grotesk)


This Font Software is licensed under the SIL Open Font License, Version 1.1.
This license is copied below, and is also available with a FAQ at:
http://scripts.sil.org/OFL


-----------------------------------------------------------
SIL OPEN FONT LICENSE Version 1.1 - 26 February 2007
-----------------------------------------------------------

PREAMBLE
The goals of the Open Font License (OFL) are to stimulate worldwide
development of collaborative font projects, to support the font creation
efforts of academic and linguistic communities, and to provide a free and
open framework in which fonts may be shared and improved in partnership
with others.

The OFL allows the licensed fonts to be used, studied, modified and
redistributed freely as long as they are not sold by themselves. The
fonts, including any derivative works, can be bundled, embedded, 
redistributed and/or sold with any software provided that any reserved
names are not used by derivative works. The fonts and derivatives,
however, cannot be released under any other type of license. The
requirement for fonts to remain under this license does not apply
to any document created using the fonts or their derivatives.

DEFINITIONS
"Font Software" refers to the set of files released by the Copyright
Holder(s) under this license and clearly marked as such. This may
include source files, build scripts and documentation.

"Reserved Font Name" refers to any names specified as such after the
copyright statement(s).

"Original Version" refers to the collection of Font Software components as
distributed by the Copyright Holder(s).

"Modified Version" refers to any derivative made by adding to, deleting,
or substituting -- in part or in whole -- any of the components of the
Original Version, by changing formats or by porting the Font Software to a
new environment.

"Author" refers to any designer, engineer, programmer, technical
writer or other person who contributed to the Font Software.

PERMISSION & CONDITIONS
Permission is hereby granted, free of charge, to any person obtaining
a copy of the Font Software, to use, study, copy, merge, embed, modify,
redistribute, and sell modified and unmodified copies of the Font
Software, subject to the following conditions:

1) Neither the Font Software nor any of its individual components,
in Original or Modified Versions, may be sold by itself.

2) Original or Modified Versions of the Font Software may be bundled,
redistributed and/or sold with any software, provided that each copy
contains the above copyright notice and this license. These can be
included either as stand-alone text files, human-readable headers or
in the appropriate machine-readable metadata fields within text or
binary files as long as those fields can be easily viewed by the user.

3) No Modified Version of the Font Software may use the Reserved Font
Name(s) unless explicit written permission is granted by the corresponding
Copyright Holder. This restriction only applies to the primary font name as
presented to the users.

4) The name(s) of the Copyright Holder(s) or the Author(s) of the Font
Software shall not be used to promote, endorse or advertise any
Modified Version, except to acknowledge the contribution(s) of the
Copyright Holder(s) and the Author(s) or with their explicit written
permission.

5) The Font Software, modified or unmodified, in part or in whole,
must be distributed entirely under this license, and must not be
distributed under any other license. The requirement for fonts to
remain under this license does not apply to any document created
using the Font Software.

TERMINATION
This license becomes null and void if any of the above conditions are
not met.

DISCLAIMER
THE FONT SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND,
EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO ANY WARRANTIES OF
MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT
OF COPYRIGHT, PATENT, TRADEMARK, OR OTHER RIGHT. IN NO EVENT SHALL THE
COPYRIGHT HOLDER BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY,
INCLUDING ANY GENERAL, SPECIAL, INDIRECT, INCIDENTAL, OR CONSEQUENTIAL
DAMAGES, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING
FROM, OUT OF THE USE OR INABILITY TO USE THE FONT SOFTWARE OR FROM
OTHER DEALINGS IN THE FONT SOFTWARE.
```

</details>

<details>
<summary>MIT, Microsoft Rocketbox avatars</summary>

```
MIT License

Copyright (c) 2020 Microsoft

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

</details>

<details>
<summary>MIT</summary>

Packages: three

```
The MIT License

Copyright © 2010-2026 three.js authors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in
all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
THE SOFTWARE.
```

</details>

<details>
<summary>MIT</summary>

Packages: astro

```
MIT License

Copyright (c) 2021 Fred K. Schott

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

"""
This license applies to parts of the `packages/create-astro` and `packages/astro` subdirectories originating from the https://github.com/sveltejs/kit repository:

Copyright (c) 2020 [these people](https://github.com/sveltejs/kit/graphs/contributors)

Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
"""

"""
This license applies to parts of the `packages/create-astro` and `packages/astro` subdirectories originating from the https://github.com/vitejs/vite repository:

MIT License

Copyright (c) 2019-present, Yuxi (Evan) You and Vite contributors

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
"""
```

</details>

<details>
<summary>MIT (Svelte)</summary>

Packages: svelte

```
Copyright (c) 2016-2026 [Svelte Contributors](https://github.com/sveltejs/svelte/graphs/contributors)

Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
```

</details>
