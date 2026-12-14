// Arena geometry and shared constants. Used by the server simulation and by
// every screen that draws the game, so they always agree.
//
// World units are roughly centimetres. x runs along the arena (green defends
// x = 0, red defends x = L), y runs across it, z is height above the floor.

export const ARENA = {
  L: 1600,        // length (x)
  W: 900,         // width (y)
  H: 560,         // height of the net ceiling (z)
  CORNER_R: 120,  // rounded corners in plan view
};

export const DRONE_R = 28;     // radius of the round safety cage around each drone
export const STAR_R = 22;      // the Star that the striker carries
export const TEAM_SIZE = 5;

// Each team defends a hoop that hangs in the air near its end of the arena.
export const RING = {
  INSET: 170,     // distance of the hoop from the end net
  Z: 270,         // height of the hoop's centre
  R: 96,          // radius of the hoop tube's centre line
  TUBE: 11,       // tube thickness (radius)
};
export const HOLE_R = RING.R - RING.TUBE;   // open radius a striker must fly through

// x position of the hoop that `side` defends (side 0 = green, on the left).
export const ringX = (side) => (side === 0 ? RING.INSET : ARENA.L - RING.INSET);

// Team 0 defends the LEFT hoop and attacks the RIGHT one; team 1 the opposite.
export const TEAMS = [
  { key: 'g', name: 'GREEN', color: '#1E9E45', dark: '#0C5A22', light: '#8BE36B', ink: '#FFFFFF' },
  { key: 'r', name: 'RED', color: '#D8283F', dark: '#8A0F21', light: '#FF9AA6', ink: '#FFFFFF' },
];

export const PHASE = { LOBBY: 0, COUNTDOWN: 1, PLAY: 2, GOAL: 3, END: 4 };

// Snapshot drone flags
export const F_BOOST = 1, F_CRASH = 2, F_BOT = 4, F_READY = 8, F_STAR = 16, F_CREASE = 32, F_SHIELD = 64;
