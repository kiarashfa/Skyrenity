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
| OpenStreetMap | Taxiways, aprons, stands, jet bridges and airport fences | [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/); © OpenStreetMap contributors; turned into distance maps, which are offered under the same license |
| [CTrees](https://ctrees.org), tree heights of California 2020 | Places, heights and widths of the trees | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/); single trees worked out from the height map, those on roads, in buildings and in water left out |
| [Overture Maps](https://overturemaps.org), release 2026-12-16 | Outlines and heights of buildings, roads, railways, bridges and piers, joined from OpenStreetMap, Microsoft and Esri community maps | [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/); © OpenStreetMap contributors, Overture Maps Foundation, Microsoft, Esri; simplified and packed into files that are offered under the same license |

## Ground materials and sky

| Name | Used for | Terms |
| --- | --- | --- |
| [Poly Haven](https://polyhaven.com): Withered Grass, Grass Ground, Forest Leaves 02, Dry Ground Rocks, Aerial Beach 01, Aerial Rocks 02, Aerial Asphalt 01, Gravel Concrete | The ground seen from close by | [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/); recolored and joined into larger pieces |
| [Bright Star Catalogue, 5th Revised Ed.](http://tdc-www.harvard.edu/catalogs/bsc5.html) (Hoffleit and Warren, 1991) | The stars of the night sky | Places, brightness and colors of the stars, packed |

## Models

| Name | Used for | Terms |
| --- | --- | --- |
| ["Cessna 177 Cardinal"](https://sketchfab.com/3d-models/rainy-night-cessna-177-cardinal-0e04e712643041c3be6cdae51d1e3bba) by Escou | The aircraft from outside and its cabin | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/); modified: scene removed, simplified, resized, split into moving parts, repainted; panel, instruments and radios built new |
| [Microsoft Rocketbox avatars](https://github.com/microsoft/Microsoft-Rocketbox), Copyright (c) 2020 Microsoft | The people on board | MIT, text below; modified: seated, heads and clothes taken apart, reduced, resized; headsets and glasses built new |

## License texts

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
