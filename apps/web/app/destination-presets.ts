export const destinationPresets = [
  { slug: "bucharest", name: "Bucharest", country: "Romania", continent: "Europe", landmark: "Romanian Athenaeum", zone: "Europe/Bucharest", lat: 44.4414, lon: 26.097 },
  { slug: "lisbon", name: "Lisbon", country: "Portugal", continent: "Europe", landmark: "Belém Tower", zone: "Europe/Lisbon", lat: 38.6915, lon: -9.216 },
  { slug: "paris", name: "Paris", country: "France", continent: "Europe", landmark: "Eiffel Tower", zone: "Europe/Paris", lat: 48.8584, lon: 2.2945 },
  { slug: "new-york", name: "New York", country: "United States", continent: "North America", landmark: "Statue of Liberty", zone: "America/New_York", lat: 40.6892, lon: -74.0445 },
  { slug: "london", name: "London", country: "United Kingdom", continent: "Europe", landmark: "Big Ben", zone: "Europe/London", lat: 51.5007, lon: -0.1246 },
  { slug: "rome", name: "Rome", country: "Italy", continent: "Europe", landmark: "Colosseum", zone: "Europe/Rome", lat: 41.8902, lon: 12.4922 },
  { slug: "tokyo", name: "Tokyo", country: "Japan", continent: "Asia", landmark: "Tokyo Tower", zone: "Asia/Tokyo", lat: 35.6586, lon: 139.7454 },
  { slug: "dubai", name: "Dubai", country: "United Arab Emirates", continent: "Asia", landmark: "Burj Khalifa", zone: "Asia/Dubai", lat: 25.1972, lon: 55.2744 },
  { slug: "singapore", name: "Singapore", country: "Singapore", continent: "Asia", landmark: "Marina Bay Sands", zone: "Asia/Singapore", lat: 1.2834, lon: 103.8607 },
  { slug: "sydney", name: "Sydney", country: "Australia", continent: "Oceania", landmark: "Sydney Opera House", zone: "Australia/Sydney", lat: -33.8568, lon: 151.2153 },
  { slug: "chengdu", name: "Chengdu", country: "China", continent: "Asia", landmark: "Giant Panda Base", zone: "Asia/Shanghai", lat: 30.735, lon: 104.146 },
  { slug: "san-francisco", name: "San Francisco", country: "United States", continent: "North America", landmark: "Golden Gate Bridge", zone: "America/Los_Angeles", lat: 37.8199, lon: -122.4783 },
  { slug: "rio", name: "Rio de Janeiro", country: "Brazil", continent: "South America", landmark: "Christ the Redeemer", zone: "America/Sao_Paulo", lat: -22.9519, lon: -43.2105 },
  { slug: "cusco", name: "Cusco", country: "Peru", continent: "South America", landmark: "Machu Picchu", zone: "America/Lima", lat: -13.1631, lon: -72.545 },
  { slug: "cairo", name: "Cairo", country: "Egypt", continent: "Africa", landmark: "Pyramids of Giza", zone: "Africa/Cairo", lat: 29.9792, lon: 31.1342 },
  { slug: "cape-town", name: "Cape Town", country: "South Africa", continent: "Africa", landmark: "Table Mountain", zone: "Africa/Johannesburg", lat: -33.9628, lon: 18.4098 },
  { slug: "auckland", name: "Auckland", country: "New Zealand", continent: "Oceania", landmark: "Sky Tower", zone: "Pacific/Auckland", lat: -36.8485, lon: 174.7622 },
  { slug: "port-lockroy", name: "Port Lockroy", country: "Antarctica", continent: "Antarctica", landmark: "Port Lockroy post office", zone: "Antarctica/Palmer", lat: -64.826, lon: -63.494 },
  { slug: "mcmurdo", name: "McMurdo Station", country: "Antarctica", continent: "Antarctica", landmark: "Observation Hill", zone: "Antarctica/McMurdo", lat: -77.852, lon: 166.688 },
] as const;

export type WorldPoint = { name: string; lat: number; lon: number };
export type GlobeDestination = (typeof destinationPresets)[number];
export const continents = ["Europe", "Asia", "Africa", "North America", "South America", "Oceania", "Antarctica"] as const;
