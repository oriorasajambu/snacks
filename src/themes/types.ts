/**
 * A theme pack: everything about how Snacks looks (and a little of how it
 * sounds), with no effect on the rules. Add a folder under src/themes/<id>/
 * with a theme.ts that exports a ThemeManifest, and register it in
 * src/themes/index.ts.
 */

/**
 * An 8x8 pixel sprite as rows of characters. '.' is transparent; any other
 * character is looked up in the theme's palette.
 */
export type PixelSprite = readonly string[];

export const SPRITE_SIZE = 8;

/**
 * Head sprites are bigger than a cell: 12x12 with the cell in the middle 8x8,
 * so big eyes and open jaws can reach 2 px past the cell on every side.
 */
export const HEAD_SIZE = 12;

export interface ThemeColors {
  /** Page background behind everything. */
  readonly page: string;
  /** Floor checker tiles. */
  readonly floorA: string;
  readonly floorB: string;
  /** Snake body: outline, main fill, highlight stripe. */
  readonly snakeOutline: string;
  readonly snakeBody: string;
  readonly snakeHighlight: string;
  /** UI accent (buttons, score). */
  readonly accent: string;
  readonly accentDark: string;
  readonly text: string;
  readonly textDim: string;
  readonly panel: string;
  readonly danger: string;
  /** Colours for crash flashes. */
  readonly flash: string;
}

export interface ThemeSounds {
  /** Multiplies every effect's pitch. 1 is unchanged. */
  readonly pitch?: number;
  /** Oscillator shape for melodic effects. */
  readonly wave?: OscillatorType;
}

export interface ThemeManifest {
  readonly id: string;
  readonly name: string;
  /** Character to CSS colour, used by every sprite. */
  readonly palette: Readonly<Record<string, string>>;
  readonly colors: ThemeColors;
  readonly sprites: {
    /** Head facing up, HEAD_SIZE square; the renderer rotates it for the other directions. */
    readonly head: PixelSprite;
    /** Head facing up after a crash. */
    readonly headDead: PixelSprite;
    /** Optional: head facing up with its mouth open, shown when food is right ahead. */
    readonly headOpen?: PixelSprite;
    /** Optional: head facing up with its eyes shut, shown for a blink now and then. */
    readonly headBlink?: PixelSprite;
    /** Wall tile, drawn around the board. */
    readonly wall: PixelSprite;
    /** Food looks. Which one appears is cosmetic and never touches the game. */
    readonly food: readonly PixelSprite[];
    /**
     * Optional: Arcade power-up sprites (8x8), by kind: coffee, ice, mushroom,
     * cloak, steak. Any left out use the built-in ones in src/render/items.ts,
     * drawn with their own colours.
     */
    readonly items?: Readonly<Partial<Record<string, PixelSprite>>>;
  };
  /** Particle colours for eating. */
  readonly particles: readonly string[];
  readonly sounds?: ThemeSounds;
}
