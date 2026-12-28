/** The skies as the pages show them; `world/weather.ts` holds what they are made of. */
export const SKY_LIST = [
  { id: 'clear', name: 'Clear morning', text: 'No clouds, hardly any wind' },
  { id: 'fair', name: 'Fair', text: 'Small clouds, a fresh breeze down the runway' },
  { id: 'high', name: 'High clouds', text: 'Thin sheets far above, calm air below' },
  { id: 'broken', name: 'Broken clouds', text: 'Gaps of blue between gray' },
  { id: 'overcast', name: 'Overcast', text: 'A closed gray ceiling at 3,200 ft' },
  { id: 'towers', name: 'Growing clouds', text: 'Tall clouds with strong lift and bumps' },
  { id: 'showers', name: 'Showers', text: 'Rain out of single clouds, gusts around them' },
  { id: 'fog', name: 'Ocean fog', text: 'Pours through the Golden Gate, gone by midday' },
  { id: 'rain', name: 'Rain', text: 'Low clouds, wet runways, wind from the side' },
  { id: 'storm', name: 'Thunderstorm', text: 'Lightning, hard gusts, air that rises and falls' },
  { id: 'snow', name: 'Snow', text: 'White ground, short sight, dense cold air' },
  { id: 'crosswind', name: 'Crosswind day', text: '15 knots across the runway, gusts to 23' },
] as const;
