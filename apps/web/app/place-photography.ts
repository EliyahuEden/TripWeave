export const placePhotographs = [
  {
    "name": "Belém Tower",
    "src": "/places/lisbon-tower.webp",
    "file": "https://commons.wikimedia.org/wiki/File:Torre_Bel%C3%A9m_April_2009-4a.jpg",
    "author": "Alvesgaspar",
    "license": "CC BY-SA 3.0",
    "url": "https://creativecommons.org/licenses/by-sa/3.0"
  },
  {
    "name": "Jerónimos Monastery",
    "src": "/places/lisbon-monastery.webp",
    "file": "https://commons.wikimedia.org/wiki/File:1502_legte_K%C3%B6nig_Manuel_I._den_Grundstein_f%C3%BCr_das_Hieronymus_Kloster_in_Lissabon._06.jpg",
    "author": "Holger Uwe Schmitt",
    "license": "CC BY-SA 4.0",
    "url": "https://creativecommons.org/licenses/by-sa/4.0"
  },
  {
    "name": "Chengdu Panda Base",
    "src": "/places/pandas.webp",
    "file": "https://commons.wikimedia.org/wiki/File:Chengdu_Research_Base_Eingang.jpg",
    "author": "Kreisverkehrsampel",
    "license": "CC BY-SA 3.0",
    "url": "https://creativecommons.org/licenses/by-sa/3.0"
  },
  {
    "name": "People’s Park",
    "src": "/places/park.webp",
    "file": "https://commons.wikimedia.org/wiki/File:Monument_to_the_Martyrs_of_the_Railway_Protection_Movement_-_Chengdu,_China_-_DSC05329.jpg",
    "author": "Daderot",
    "license": "CC0",
    "url": "http://creativecommons.org/publicdomain/zero/1.0/deed.en"
  }
];

export function placePhoto(name: string) {
  return placePhotographs.find(photo => photo.name === name);
}
