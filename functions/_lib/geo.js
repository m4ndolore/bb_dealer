// Subset of US zip → lat/lng for proximity sorting in store lookups.
// Mirrors lib/geo.js as ESM. Same dataset; trimmed comments.
const ZIP_COORDINATES = {
  '90001': { lat: 33.9425, lng: -118.2551 },
  '90210': { lat: 34.0901, lng: -118.4065 },
  '92780': { lat: 33.7379, lng: -117.8311 },
  '95050': { lat: 37.3496, lng: -121.9574 },
  '94102': { lat: 37.7813, lng: -122.4167 },
  '75001': { lat: 32.9537, lng: -96.8389 },
  '75243': { lat: 32.9185, lng: -96.7711 },
  '77001': { lat: 29.7544, lng: -95.3532 },
  '77081': { lat: 29.7372, lng: -95.4741 },
  '78727': { lat: 30.4418, lng: -97.6961 },
  '80201': { lat: 39.7392, lng: -104.9903 },
  '80237': { lat: 39.6426, lng: -104.9037 },
  '33101': { lat: 25.7617, lng: -80.1918 },
  '33144': { lat: 25.7679, lng: -80.3231 },
  '30096': { lat: 34.0054, lng: -84.1396 },
  '30067': { lat: 33.9324, lng: -84.4685 },
  '30301': { lat: 33.7490, lng: -84.3880 },
  '60601': { lat: 41.8781, lng: -87.6298 },
  '60647': { lat: 41.9209, lng: -87.7011 },
  '60559': { lat: 41.8029, lng: -87.9745 },
  '46250': { lat: 39.9116, lng: -86.0565 },
  '66212': { lat: 38.9556, lng: -94.6708 },
  '02139': { lat: 42.3656, lng: -71.1040 },
  '02101': { lat: 42.3601, lng: -71.0589 },
  '20852': { lat: 39.0510, lng: -77.1191 },
  '21234': { lat: 39.3943, lng: -76.5455 },
  '48071': { lat: 42.5087, lng: -83.1055 },
  '55416': { lat: 44.9293, lng: -93.3501 },
  '63144': { lat: 38.6285, lng: -90.3459 },
  '28217': { lat: 35.1687, lng: -80.8808 },
  '07504': { lat: 40.9068, lng: -74.1324 },
  '10001': { lat: 40.7484, lng: -73.9967 },
  '11590': { lat: 40.7587, lng: -73.5898 },
  '11232': { lat: 40.6572, lng: -74.0063 },
  '11367': { lat: 40.7302, lng: -73.8188 },
  '10704': { lat: 40.9156, lng: -73.8541 },
  '43214': { lat: 40.0546, lng: -83.0220 },
  '44124': { lat: 41.5101, lng: -81.4401 },
  '45241': { lat: 39.2706, lng: -84.4138 },
  '19087': { lat: 40.0453, lng: -75.3618 },
  '22031': { lat: 38.8596, lng: -77.2730 },
  '85018': { lat: 33.4780, lng: -111.9911 },
  '96813': { lat: 21.3069, lng: -157.8583 },
  '96817': { lat: 21.3339, lng: -157.8656 },
  '98101': { lat: 47.6062, lng: -122.3321 },
};

const toRad = (deg) => deg * (Math.PI / 180);

export function haversineDistance(lat1, lng1, lat2, lng2) {
  const R = 3959;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) *
      Math.sin(dLng / 2) * Math.sin(dLng / 2);
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export function getZipCoordinates(zipCode) {
  const zip = String(zipCode || '').substring(0, 5);
  if (ZIP_COORDINATES[zip]) return ZIP_COORDINATES[zip];
  const prefix = zip.substring(0, 3);
  for (const [code, coords] of Object.entries(ZIP_COORDINATES)) {
    if (code.startsWith(prefix)) return coords;
  }
  return null;
}

export function sortStoresByDistance(zipCode, stores) {
  const coords = getZipCoordinates(zipCode);
  return stores
    .map((store) => {
      const distance =
        coords && store.lat && store.lng
          ? haversineDistance(coords.lat, coords.lng, store.lat, store.lng)
          : null;
      return { ...store, distance };
    })
    .sort((a, b) => {
      if (a.distance === null) return 1;
      if (b.distance === null) return -1;
      return a.distance - b.distance;
    });
}
