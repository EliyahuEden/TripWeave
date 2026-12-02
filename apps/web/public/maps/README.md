# Bundled basemaps

The Belém map geometry in `belem.json` comes from [OpenStreetMap and its contributors](https://www.openstreetmap.org/copyright). The derivative data is available under the [Open Database License 1.0](https://opendatacommons.org/licenses/odbl/1-0/).

The extract covers -9.222, 38.688 to -9.193, 38.709, downloaded as a one-time [bounding box export](https://api.openstreetmap.org/api/0.6/map?bbox=-9.222,38.688,-9.193,38.709). It includes selected roads, paths, green spaces and water. TripWeave uses this geometry only for map context. It makes no routing requests and derives no travel times or opening hours from the map.

The Chengdu files were extracted on December 2, 2026. They include selected roads, paths, parks, and waterways from [central Chengdu](https://api.openstreetmap.org/api/0.6/map?bbox=104.037,30.651,104.075,30.682) and the [Panda Base](https://api.openstreetmap.org/api/0.6/map?bbox=104.135,30.728,104.157,30.752). The JSON stores rounded longitude and latitude pairs grouped by feature type. Those files also come from OpenStreetMap contributors and are available under the [Open Database License 1.0](https://opendatacommons.org/licenses/odbl/1-0/).
