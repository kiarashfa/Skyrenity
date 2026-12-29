/** Where every switch, valve and lever of the systems stands. */
export interface PanelState {
  battery: boolean;
  alternator: boolean;
  magnetos: 'off' | 'right' | 'left' | 'both';
  fuelPump: boolean;
  selector: 'both' | 'left' | 'right';
  /** The shutoff valve is open while its knob is pushed in. */
  fuelOpen: boolean;
  /** 1 is full rich, 0 cuts the fuel off. */
  mixture: number;
  /** 0 to 1. */
  carbHeat: number;
  defrost: number;
  pitotHeat: boolean;
  alternateStatic: boolean;
  navLights: boolean;
  beacon: boolean;
  strobes: boolean;
  landingLight: boolean;
  /** Knobs that dim the lamps of the panel and those inside the radios, 0 to 1. */
  panelLights: number;
  radioLights: number;
}

/** Everything set for flying. */
export const flyingPanel = (): PanelState => ({
  battery: true,
  alternator: true,
  magnetos: 'both',
  fuelPump: false,
  selector: 'both',
  fuelOpen: true,
  mixture: 1,
  carbHeat: 0,
  defrost: 0,
  pitotHeat: false,
  alternateStatic: false,
  navLights: true,
  beacon: true,
  strobes: true,
  landingLight: false,
  panelLights: 1,
  radioLights: 1,
});
