# Skyrenity

A free, non-commercial flight simulator that runs in a web browser. In this early version you take off, fly and land a Cessna 177B Cardinal over San Francisco Bay, at any hour and in any weather: real terrain, cities, twelve airports, volumetric clouds, wind and storms, and sound made live from the flight itself. The cockpit works: cold start by checklist, radio navigation with real stations, autopilot, moving map and failures to practice. A flight school with 21 lessons teaches flying from the first look around, and challenges, a route planner, replays, shared flights with ghosts, a logbook and licenses give a reason for one more flight.

**Site:** https://kiarashfa.github.io/Skyrenity/

## Run it

Needs Node 26 or later.

```sh
npm install
npm run dev
```

Useful commands: `npm run check` (types and formatting), `npm test` (unit tests), `npm run build`, `npm run test:e2e` (browser tests on the built site).

World data can be rebuilt with the scripts in [`scripts/pipeline`](scripts/pipeline/README.md).

## License

Source-available under the terms in [LICENSE](LICENSE). Material from others keeps its own license and is listed in [THIRD_PARTY.md](THIRD_PARTY.md).
