/** Something worth flying over; degrees. */
export interface Sight {
  name: string;
  /** Five letters for the screens of the cockpit, as pilots know them. */
  id: string;
  lat: number;
  lon: number;
}

export const SIGHTS: readonly Sight[] = [
  { name: 'Golden Gate Bridge', id: 'GGATE', lat: 37.8199, lon: -122.4783 },
  { name: 'Alcatraz', id: 'ALCAT', lat: 37.8267, lon: -122.423 },
  { name: 'Angel Island', id: 'ANGEL', lat: 37.8609, lon: -122.4326 },
  { name: 'Bay Bridge', id: 'BAYBR', lat: 37.7983, lon: -122.3778 },
  { name: 'Downtown San Francisco', id: 'DTOWN', lat: 37.7946, lon: -122.4 },
  { name: 'Sutro Tower', id: 'SUTRO', lat: 37.7552, lon: -122.4528 },
  { name: 'Point Bonita', id: 'BONIT', lat: 37.8156, lon: -122.5295 },
  { name: 'Mount Tamalpais', id: 'TAMAL', lat: 37.9293, lon: -122.5777 },
  { name: 'Point Reyes', id: 'REYES', lat: 37.9956, lon: -123.0231 },
  { name: 'Mount Diablo', id: 'DIABL', lat: 37.8816, lon: -121.9142 },
  { name: 'San Mateo Bridge', id: 'MATEO', lat: 37.5925, lon: -122.2275 },
  { name: 'Crystal Springs', id: 'CRYST', lat: 37.5283, lon: -122.3612 },
  { name: "Devil's Slide", id: 'DEVIL', lat: 37.5747, lon: -122.5199 },
  { name: 'Pigeon Point', id: 'PIGEO', lat: 37.1818, lon: -122.3942 },
  { name: 'Stanford', id: 'STANF', lat: 37.4277, lon: -122.167 },
  { name: 'Lick Observatory', id: 'LICKO', lat: 37.3414, lon: -121.6429 },
];
