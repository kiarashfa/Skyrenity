/** Where every switch, valve and lever of the systems stands. */
export interface PanelState {
  battery: boolean;
  alternator: boolean;
  magnetos: 'off' | 'right' | 'left' | 'both';
  /** The key is held at its last position. */
  starter: boolean;
  fuelPump: boolean;
  selector: 'both' | 'left' | 'right';
  /** The shutoff valve is open while its knob is pushed in. */
  fuelOpen: boolean;
  /** 1 is full rich, 0 cuts the fuel off. */
  mixture: number;
  /** 0 to 1. */
  carbHeat: number;
  defrost: number;
  cabinHeat: number;
  pitotHeat: boolean;
  alternateStatic: boolean;
  navLights: boolean;
  beacon: boolean;
  strobes: boolean;
  taxiLight: boolean;
  landingLight: boolean;
  parkingBrake: boolean;
  /** Knobs that dim the lamps of the panel and those inside the radios, 0 to 1. */
  panelLights: number;
  radioLights: number;
}

/** Everything set for flying. */
export const flyingPanel = (): PanelState => ({
  battery: true,
  alternator: true,
  magnetos: 'both',
  starter: false,
  fuelPump: false,
  selector: 'both',
  fuelOpen: true,
  mixture: 1,
  carbHeat: 0,
  defrost: 0,
  cabinHeat: 0,
  pitotHeat: false,
  alternateStatic: false,
  navLights: true,
  beacon: true,
  strobes: true,
  taxiLight: false,
  landingLight: false,
  parkingBrake: false,
  panelLights: 1,
  radioLights: 1,
});

/** Left as after the last flight: everything off, brakes set. */
export const darkPanel = (): PanelState => ({
  ...flyingPanel(),
  battery: false,
  alternator: false,
  magnetos: 'off',
  selector: 'right',
  mixture: 0,
  navLights: false,
  beacon: false,
  strobes: false,
  parkingBrake: true,
});
