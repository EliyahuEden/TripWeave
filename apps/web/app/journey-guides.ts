import { destinationPresets } from "./destination-presets";
import coordinates from "./guide-coordinates.json";

type GuideDay = { area: string; visits: [string, string]; lunch: string; dinner: string };
type Guide = { slug: (typeof destinationPresets)[number]["slug"]; title: string; description: string; article: string; days: GuideDay[] };
const day = (area: string, first: string, second: string, lunch: string, dinner: string): GuideDay =>
  ({ area, visits: [first, second], lunch, dinner });

export const journeyGuides: Guide[] = [
  { slug: "rome", title: "Rome through the ages", description: "Ancient ruins, Renaissance squares, and long Roman dinners.", article: "Rome", days: [
    day("Ancient Rome", "Colosseum", "Roman Forum", "Pizza al taglio in Monti", "Roman pasta in Monti"),
    day("Vatican and Prati", "Vatican Museums", "St. Peter's Square", "Pinsa in Prati", "Dinner in Borgo Pio"),
    day("The historic centre", "Pantheon", "Piazza Navona", "Supplì around Campo de' Fiori", "Trattoria dinner in Trastevere"),
  ] },
  { slug: "bucharest", title: "A weekend in Bucharest", description: "Concert halls, park paths, and a market morning.", article: "Bucharest", days: [
    day("Old Town", "Stavropoleos Monastery", "National Museum of Romanian History", "Romanian lunch in Lipscani", "Traditional dinner at Caru' cu Bere"),
    day("Calea Victoriei", "Romanian Athenaeum", "Cișmigiu Gardens", "Café lunch near Revolution Square", "Dinner around Amzei Market"),
    day("Parks and markets", "Dimitrie Gusti National Village Museum", "King Michael I Park", "Mici and market food at Obor Market", "Dinner in Dorobanți"),
  ] },
  { slug: "lisbon", title: "Lisbon along the Tagus", description: "Riverside stonework, steep lanes, and tiled squares.", article: "Lisbon", days: [
    day("Belém", "Jerónimos Monastery", "Belém Tower", "Pastéis de Belém and a café lunch", "Seafood dinner near Belém's waterfront"),
    day("Alfama and Baixa", "São Jorge Castle", "Praça do Comércio", "Petiscos in Alfama", "Portuguese dinner in Mouraria"),
    day("Gardens and the modern riverfront", "Gulbenkian Museum", "Parque das Nações", "Lunch near Praça de Espanha", "Dinner by the marina"),
  ] },
  { slug: "paris", title: "Paris, one neighbourhood at a time", description: "The Seine, a museum morning, and Montmartre after lunch.", article: "Paris", days: [
    day("The Seine and the Louvre", "Louvre Museum", "Tuileries Garden", "Café lunch near Palais-Royal", "Bistro dinner in the Marais"),
    day("West of the Seine", "Eiffel Tower", "Musée d'Orsay", "Bakery lunch on Rue Cler", "Dinner in Saint-Germain-des-Prés"),
    day("Montmartre and Canal Saint-Martin", "Sacré-Cœur", "Canal Saint-Martin", "Crêpes in Montmartre", "Dinner near the canal"),
  ] },
  { slug: "london", title: "London on both banks", description: "Westminster, the South Bank, and Greenwich by the river.", article: "London", days: [
    day("Westminster and the West End", "Westminster Abbey", "National Gallery", "Lunch around Covent Garden", "Dinner in Soho"),
    day("South Bank and the City", "Tate Modern", "Tower Bridge", "Lunch at Borough Market", "Dinner near London Bridge"),
    day("Greenwich", "Cutty Sark", "Royal Observatory Greenwich", "Street food at Greenwich Market", "Riverside pub dinner in Greenwich"),
  ] },
  { slug: "new-york", title: "New York, park to waterfront", description: "Museum Mile, downtown streets, and a walk into Brooklyn.", article: "New York City", days: [
    day("Upper East Side", "Metropolitan Museum of Art", "Central Park", "Deli lunch on the Upper East Side", "Dinner on the Upper West Side"),
    day("West Side", "High Line", "Whitney Museum of American Art", "Lunch at Chelsea Market", "Dinner in the West Village"),
    day("Lower Manhattan and Brooklyn", "Brooklyn Bridge", "Brooklyn Bridge Park", "Lunch in Dumbo", "Dinner in Chinatown"),
  ] },
  { slug: "tokyo", title: "Tokyo from shrines to skylines", description: "Temple streets, museums, and modern neighbourhoods.", article: "Tokyo", days: [
    day("Asakusa and Ueno", "Sensō-ji", "Tokyo National Museum", "Soba in Asakusa", "Izakaya dinner around Ameyoko"),
    day("Harajuku and Shibuya", "Meiji Shrine", "Shibuya Crossing", "Lunch in Harajuku", "Ramen dinner in Shibuya"),
    day("Tsukiji and the city centre", "Hamarikyu Gardens", "Imperial Palace East Gardens", "Seafood lunch at Tsukiji Outer Market", "Dinner around Yurakucho"),
  ] },
  { slug: "sydney", title: "Sydney from harbour to coast", description: "Harbour icons, sea air, and a ferry day.", article: "Sydney", days: [
    day("Circular Quay and The Rocks", "Sydney Opera House", "Royal Botanic Garden Sydney", "Lunch around Circular Quay", "Dinner in The Rocks"),
    day("The eastern beaches", "Bondi Beach", "Bondi to Coogee Walk", "Lunch in Bronte", "Dinner in Coogee"),
    day("Manly", "Manly Beach", "Shelly Beach", "Lunch near Manly Wharf", "Dinner along Manly Corso"),
  ] },
  { slug: "cape-town", title: "Cape Town between mountain and sea", description: "A mountain day, waterfront galleries, and botanical gardens.", article: "Cape Town", days: [
    day("Table Mountain and the City Bowl", "Table Mountain Aerial Cableway", "Company's Garden", "Lunch in the City Bowl", "Cape Malay dinner around Bo-Kaap"),
    day("The waterfront", "Zeitz Museum of Contemporary Art Africa", "Two Oceans Aquarium", "Lunch at the V&A Waterfront", "Seafood dinner at the harbour"),
    day("The southern slopes", "Kirstenbosch National Botanical Garden", "Constantia", "Lunch at Kirstenbosch", "Dinner around Constantia"),
  ] },
  { slug: "rio", title: "Rio from peak to beach", description: "Two iconic peaks, golden beaches, and the old city.", article: "Rio de Janeiro", days: [
    day("Corcovado and the gardens", "Christ the Redeemer", "Rio de Janeiro Botanical Garden", "Lunch in Jardim Botânico", "Dinner in Botafogo"),
    day("Urca and the beaches", "Sugarloaf Mountain", "Copacabana Beach", "Lunch in Urca", "Dinner in Ipanema"),
    day("Centro and Santa Teresa", "Museum of Tomorrow", "Escadaria Selarón", "Lunch in Centro", "Dinner in Santa Teresa"),
  ] },
];

/** The nine trips shown on Explore (three rows of three). Bucharest stays in the list above for the planner's duration tip. */
export const exploreGuides = journeyGuides.filter(guide => guide.slug !== "bucharest");

export function guideCity(guide: Guide) {
  return destinationPresets.find(city => city.slug === guide.slug)!;
}

export const guideSource = (guide: Guide) => "https://en.wikivoyage.org/wiki/" + encodeURIComponent(guide.article.replaceAll(" ", "_"));

type Coordinates = { latitude: number; longitude: number; article_id: number };
const guideCoordinates: Record<string, Record<string, Coordinates>> = coordinates;
export const guideReference = (guide: Guide, name: string): Coordinates | undefined => guideCoordinates[guide.slug]?.[name];

const extraDays: Record<string, GuideDay[]> = {
  rome: [
    day("Borghese and the Spanish Steps", "Borghese Gallery", "Spanish Steps", "Lunch near Villa Borghese", "Dinner around Piazza del Popolo"),
    day("Testaccio and Aventine", "Aventine Hill", "Baths of Caracalla", "Lunch at Testaccio Market", "Roman dinner in Testaccio"),
    day("Capitoline Hill and the river", "Capitoline Museums", "Tiber Island", "Lunch in the Jewish Quarter", "Dinner near Ponte Sisto"),
  ],
  bucharest: [
    day("Parliament and the river", "Palace of Parliament", "Izvor Park", "Lunch near Piața Unirii", "Dinner in the Old Town"),
    day("Natural history and Kiseleff", "Grigore Antipa National Museum of Natural History", "Kiseleff Park", "Lunch around Piața Victoriei", "Dinner near Piața Romană"),
    day("Cotroceni", "Dimitrie Brândză Botanical Garden", "Cotroceni National Museum", "Lunch in Cotroceni", "Dinner around Eroilor"),
  ],
};

export function guideForDestination(name: string, timezone: string) {
  const clean = (text: string) => text.normalize("NFKD").replace(/\p{M}/gu, "").trim().toLowerCase();
  const [city, ...qualifiers] = name.split(",").map(clean);
  return journeyGuides.find(guide => {
    const preset = guideCity(guide);
    return preset.zone === timezone && clean(preset.name) === city &&
      (!qualifiers.length || qualifiers.includes(clean(preset.country)));
  });
}

export const planningDays = (guide: Guide) => [...guide.days, ...(extraDays[guide.slug] ?? [])];
