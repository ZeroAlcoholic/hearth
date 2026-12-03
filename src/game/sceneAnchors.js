/**
 * Scene coordinates that both the JavaScript side and the shaders need. They are written here once:
 * JavaScript imports the values, and the renderer injects the same values into every shader as
 * #define lines (see anchorDefines). A coordinate typed into a shader by hand would drift from the
 * hit test and the particle origin without any error.
 *
 * Coordinates are screen UV: x from the left, y from the BOTTOM, both 0..1.
 */

/** The moon sits at the same place in all three scenes. Tapping it switches the scene. */
export const MOON = { x: 0.68, y: 0.75 };

/** Fire centre per scene: 0 fireplace, 1 aurora campfire, 2 beach bonfire. */
export const FIRE = [
  { x: 0.50, y: 0.218 },
  { x: 0.54, y: 0.132 },
  { x: 0.53, y: 0.125 }
];

function glslFloat(v) {
  if (!Number.isFinite(v)) throw new Error(`scene anchor is not a finite number: ${v}`);
  const s = String(v);
  return s.indexOf('.') >= 0 || s.indexOf('e') >= 0 ? s : `${s}.0`;
}

function glslVec2(p) {
  return `vec2(${glslFloat(p.x)}, ${glslFloat(p.y)})`;
}

/** #define lines for the shaders: MOON_POS, FIRE_POS_0, FIRE_POS_1, FIRE_POS_2. */
export function anchorDefines() {
  let out = `#define MOON_POS ${glslVec2(MOON)}\n`;
  for (let i = 0; i < FIRE.length; i++) out += `#define FIRE_POS_${i} ${glslVec2(FIRE[i])}\n`;
  return out;
}
