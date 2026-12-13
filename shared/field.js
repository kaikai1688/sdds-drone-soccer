// Field geometry and shared constants. Used by the server simulation and by
// every screen that draws the game, so they always agree.

export const FIELD = {
  W: 1600,        // playing area width (world units)
  H: 900,         // playing area height
  GOAL_H: 290,    // goal mouth height
  GOAL_D: 80,     // goal depth (behind the goal line)
  CORNER_R: 90,   // rounded corners, so the ball never gets stuck
  POST_R: 8,
};

export const DRONE_R = 26;
export const BALL_R = 30;
export const TEAM_SIZE = 5;

export const MOUTH_T = FIELD.H / 2 - FIELD.GOAL_H / 2;
export const MOUTH_B = FIELD.H / 2 + FIELD.GOAL_H / 2;

// Team 0 defends the LEFT goal, team 1 defends the RIGHT goal.
export const TEAMS = [
  { key: 'g', name: 'GREEN', color: '#1E9E45', dark: '#0C5A22', light: '#8BE36B', ink: '#FFFFFF' },
  { key: 'r', name: 'RED', color: '#D8283F', dark: '#8A0F21', light: '#FF9AA6', ink: '#FFFFFF' },
];

export const PHASE = { LOBBY: 0, COUNTDOWN: 1, PLAY: 2, GOAL: 3, END: 4 };

// Snapshot drone flags
export const F_BOOST = 1, F_STUN = 2, F_BOT = 4, F_READY = 8;
